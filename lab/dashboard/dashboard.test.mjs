import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { CampaignReader } from './data.mjs';
import { createDashboardServer } from './server.mjs';

const arm = score => ({ score, busts: 0, holdsUsed: 1, completed: true, perfect: true,
  twentyOnes: 12, fiveCards: 1, fiveCard21s: 1, longestStreak: 2,
  decisionMs: [1, 2, 5], nodes: 100 });
const pair = index => ({ type: 'pair', index, deckHash: `deck-${index}`,
  base: arm(8000), cand: arm(8100), elapsedMs: 20 });

async function fixture(t, phase = 'screen') {
  const directory = await mkdtemp(join(tmpdir(), 'observatory-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'runs'));
  const state = { schema: 'decision-lab-discovery-v1', id: 'test-campaign',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), status: 'running', phase,
    config: {}, identity: {}, spent: { games: 0, nodes: 0 }, events: [], jobs: {},
    generations: [{ index: 1, genomes: [{ id: 'candidate', generation: 1 }] }] };
  const manifest = { type: 'manifest', schema: 'decision-lab-paired-v1',
    experimentId: `test-campaign-g1-${phase}`, candidateId: 'candidate', candidateHash: 'c',
    baselineHash: 'b', source: { filesHash: 's' }, rulesVersion: 'r', deckHashRoot: 'd',
    purpose: phase === 'confirm' ? 'holdout' : phase, shards: 1, shard: 0,
    decks: { count: 2, seed: 1, startIndex: 0, role: phase } };
  const path = join(directory, 'runs', 'shard.jsonl');
  await writeFile(join(directory, 'campaign.json'), JSON.stringify(state));
  await writeFile(path, `${JSON.stringify(manifest)}\n${JSON.stringify(pair(0))}\n`);
  return { directory, state, manifest, path, reader: new CampaignReader(directory) };
}

test('completed pair counts advance after an append without changing the campaign state', async t => {
  const { reader, path } = await fixture(t);
  const first = await reader.load();
  assert.equal(first.runs[0].completedPairs, 1);
  await appendFile(path, JSON.stringify(pair(1)).slice(0, 30));
  assert.equal((await reader.load()).runs[0].completedPairs, 1);
  await appendFile(path, JSON.stringify(pair(1)).slice(30) + '\n');
  const second = await reader.load();
  assert.equal(second.runs[0].completedPairs, 2);
  assert.equal(second.runs[0].mean, 100);
  assert.equal(second.runs[0].ci, null);
  const detail = await reader.detail(second.runs[0].id);
  assert.equal(detail.base.mean, 8000);
  assert.equal(detail.candidate.mean, 8100);
  assert.equal(detail.wins, 2);
});

test('incomplete confirmation exposes progress while withholding outcomes', async t => {
  const { reader } = await fixture(t, 'confirm');
  const snapshot = await reader.load();
  const run = snapshot.runs[0];
  assert.equal(run.completedPairs, 1);
  assert.equal(run.mean, null);
  assert.equal(run.locked, true);
  const detail = await reader.detail(run.id);
  assert.deepEqual(detail.pairs, []);
  assert.equal(detail.base.mean, null);
});

test('completed confirmation uses the authoritative committed campaign result', async t => {
  const fixtureData = await fixture(t, 'confirm');
  fixtureData.state.jobs.confirm = { genomeId: 'candidate', generation: 1,
    phase: 'confirm', complete: true, mean: 100, ci: [50, 150], alpha: .025 };
  await appendFile(fixtureData.path, JSON.stringify(pair(1)) + '\n');
  await writeFile(join(fixtureData.directory, 'campaign.json'), JSON.stringify(fixtureData.state));
  const snapshot = await fixtureData.reader.load();
  assert.equal(snapshot.runs[0].locked, false);
  assert.deepEqual(snapshot.runs[0].ci, [50, 150]);
  assert.equal((await fixtureData.reader.detail(snapshot.runs[0].id)).pairs.length, 2);
});

test('duplicate pair indices invalidate the comparison', async t => {
  const { reader, path } = await fixture(t);
  await appendFile(path, JSON.stringify(pair(0)) + '\n');
  const snapshot = await reader.load();
  assert.equal(snapshot.runs[0].invalid, true);
  assert.equal(snapshot.runs[0].mean, null);
  assert.match(snapshot.warnings[0], /Duplicate/);
});

test('identity conflicts across shards are reported and hide the result', async t => {
  const { reader, directory, manifest } = await fixture(t);
  await writeFile(join(directory, 'runs', 'foreign.jsonl'), JSON.stringify({ ...manifest, candidateHash: 'foreign', shard: 1 }) + '\n' + JSON.stringify(pair(1)) + '\n');
  const snapshot = await reader.load();
  assert.equal(snapshot.runs[0].invalid, true);
  assert.equal(snapshot.runs[0].mean, null);
});

test('HTTP serving allows observation and rejects writes and foreign origins', async t => {
  const { reader } = await fixture(t);
  const server = createDashboardServer(reader);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  async function get(path, options = {}) {
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, ...options }, response => {
        let body = '';
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body }));
      });
      req.on('error', reject); req.end();
    });
  }
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/api/snapshot')).status, 200);
  assert.equal((await get('/api/snapshot', { method: 'POST' })).status, 405);
  assert.equal((await get('/api/snapshot', { headers: { Origin: 'https://foreign.example' } })).status, 403);
  assert.equal((await get('/api/snapshot', { headers: { Host: 'foreign.example' } })).status, 403);
  assert.equal((await get('/api/run?id=unknown')).status, 404);
  assert.equal((await get('/../../campaign.json')).status, 404);
});
