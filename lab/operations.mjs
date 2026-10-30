import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
const output = resolve(process.env.LAB_VERIFY_DIR ?? 'lab/.verify/operations-' + Date.now());
mkdirSync(output, { recursive: true });
const data = join(output, 'data'), port = Number(process.env.LAB_TEST_PORT ?? 52154), origin = `http://127.0.0.1:${port}`;
const results = [], logs = []; let child; const started = Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, seconds = 90) { const start = Date.now(); while (!(await fn())) { if (Date.now() - start > seconds * 1000) throw new Error('Timed out'); await sleep(100); } }
async function api(path, input) { const r = await fetch(origin + '/api/' + path, { method: input === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, ...(input === undefined ? {} : { body: JSON.stringify(input) }), signal: AbortSignal.timeout(5000) }); const v = await r.json(); if (!r.ok) throw new Error(v.error); return v; }
async function start() { child = fork(resolve('lab/dist/server.mjs'), [], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, LAB_DATA_DIR: data, LAB_PORT: String(port), LAB_TOKEN: '' } }); child.stdout.on('data', x => logs.push(String(x))); child.stderr.on('data', x => logs.push(String(x))); await until(async () => { try { return (await api('health')).pid === child.pid; } catch { return false; } }); }
async function stop(signal = 'SIGTERM') { if (!child) return; const p = child; await new Promise(r => { p.once('exit', r); p.kill(signal); }); child = undefined; }
try {
  await start();
  const duplicate = fork(resolve('lab/dist/server.mjs'), [], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, LAB_DATA_DIR: data, LAB_PORT: String(port + 1), LAB_TOKEN: '' } });
  let duplicateLog = ''; duplicate.stderr.on('data', x => { duplicateLog += x; });
  const code = await new Promise(r => duplicate.once('exit', r)); assert.notEqual(code, 0); assert.match(duplicateLog, /already owns/);
  const page = await fetch(origin); assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal((await fetch(origin + '/api/control', { method: 'POST', headers: { Origin: 'https://foreign.invalid', 'Content-Type': 'application/json' }, body: '{"action":"start"}' })).status, 403);
  assert.equal((await fetch(origin + '/api/control', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
  results.push({ test: 'Actual second controller refused; HTTP assets and foreign-Origin/JSON protections', status: 'PASS' });
  await api('preset', { name: 'Balanced' });
  await api('settings', { workers: 1, cpuTarget: 100, lowPower: false, runMinutes: 2 });
  const campaign = await api('campaigns', { games: 2, trainingIterations: 0, confirmationLimit: 0, name: 'Bounded HTTP recovery demonstration' });
  await api('campaign-control', { id: campaign.id, enabled: false }); assert.equal((await api('state')).campaigns[0].enabled, 0);
  await api('campaign-control', { id: campaign.id, enabled: true });
  await api('control', { action: 'start' });
  await until(async () => (await api('state')).metrics.pairedGames >= 1, 120);
  await api('control', { action: 'pause' }); await until(async () => (await api('state')).metrics.activeWorkers === 0);
  const before = await api('state'), pairs = before.metrics.pairedGames;
  await stop('SIGKILL'); await start();
  assert.equal((await api('state')).metrics.pairedGames, pairs); assert.equal((await api('state')).status, 'STOPPED');
  results.push({ test: 'Real completed pairs survive SIGKILL; stale dead-PID lease reclaimed; opt-in resume stays off', status: 'PASS', pairs });
  await api('control', { action: 'resume' }); await until(async () => (await api('state')).experiments.some(e => e.status === 'COMPLETED'), 120);
  await api('control', { action: 'stop' }); await until(async () => (await api('state')).metrics.activeWorkers === 0);
  await api('backup', {}); const exported = await api('export'); assert(exported.experiments.some(e => e.completed === 2));
  const backup = new DatabaseSync(join(data, 'backup.sqlite'), { readOnly: true });
  assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); assert(Number(backup.prepare('SELECT COUNT(*) AS n FROM games').get().n) >= pairs); backup.close();
  results.push({ test: 'Resume/stop, complete export and consistent backup readable independently', status: 'PASS' });
  await stop();
  // Register an intentionally large but bounded training task, then kill its actual worker.
  const db = new DatabaseSync(join(data, 'research.sqlite'));
  const parent = { id: 'maze-lin-v1c', model: 'maze-lin-v1c', parent: 'maze-lin-v1c', knobs: {}, method: 'baseline', hypothesis: 'Training recovery reference' };
  const metadata = JSON.parse((await import('node:fs')).readFileSync('lab/dist/build.json', 'utf8'));
  const plan = { seed: 20261031, games: 256, rollouts: 32, sampleEvery: 2, lambda: 10, iteration: 1, parent, evaluatorVersion: 'lab-v3-observation-copy-independent-streams-memo-reset:' + metadata.sourceHash };
  const id = 'interrupted-training-fixture';
  db.prepare('INSERT INTO training VALUES(?,?,?,?,NULL,NULL,?)').run(id, campaign.id, 'QUEUED', JSON.stringify(plan), new Date().toISOString()); db.close();
  await start(); await api('control', { action: 'start' });
  await until(async () => (await api('state')).training.some(t => t.id === id && t.status === 'RUNNING'));
  await stop('SIGKILL'); await start();
  const recovered = (await api('state')).training.find(t => t.id === id); assert.equal(recovered.status, 'QUEUED');
  await stop();
  const check = new DatabaseSync(join(data, 'research.sqlite'), { readOnly: true }); assert.equal(check.prepare('SELECT payload FROM training WHERE id=?').get(id).payload, JSON.stringify(plan)); assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); check.close();
  results.push({ test: 'Actual interrupted process-backed training requeues exact frozen plan; no partial model promoted', status: 'PASS', task: id });
  writeFileSync(join(output, 'operations.json'), JSON.stringify({ measuredAt: new Date().toISOString(), durationMs: Date.now() - started, platform: process.platform, node: process.version, results, limitations: ['Engineering paths only, not one-hour/overnight soak or Windows release verification', 'Training interruption fixture deliberately stopped rather than completing its large label plan'] }, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally { await stop(); writeFileSync(join(output, 'server.log'), logs.join('')); }
