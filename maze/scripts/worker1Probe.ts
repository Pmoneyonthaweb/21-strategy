import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { deriveSeed } from '../../src/engine/cards';
import { createCompactState, getCompactRules } from '../../src/engine/compactGame';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { loadValueModel } from '../../src/engine/valueModel';
import { readSamples, splitOf } from '../src/dataset';
import { makeContPolicy, rolloutReturnsCV } from '../src/labels';

const source = 'maze/data/gen-worker1-k64';
const out = 'maze/results/worker1/probe';
const salt = 742020;
const K = 64;
const dirHash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
// Git checkouts may use CRLF on Windows; checkpoint the canonical LF form of text.
const cfgHash = createHash('sha256').update(readFileSync(`${source}/config.json`, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
const doneFiles = readdirSync(source).filter((f) => /^unit-\d{5}\.done\.json$/.test(f)).sort();
if (doneFiles.length !== 16) throw new Error('all 16 predeclared units must be complete');
const shards = doneFiles.map((f, i) => {
  if (f !== `unit-${String(i).padStart(5, '0')}.done.json`) throw new Error(`missing unit ${i}`);
  const done = JSON.parse(readFileSync(`${source}/${f}`, 'utf8'));
  const h = dirHash(`${source}/${f.replace('.done.json', '.jsonl.gz')}`);
  if (done.sha256 !== h || done.configHash !== '6b472f0005f25c50') throw new Error(`invalid shard ${f}`);
  return h;
});
const shardsHash = createHash('sha256').update(shards.join('\n')).digest('hex');
const candidates = [...readSamples([source])].filter((s) => splitOf(s.game) === 'val' && s.labels.some((l) => l.kind === 'trunc-cv'))
  .sort((a, b) => a.game - b.game || a.cardIndex - b.cardIndex);
const counts = new Map<number, number>();
const selected = candidates.filter((s) => { const n = counts.get(s.game) ?? 0; counts.set(s.game, n + 1); return n < 2; }).slice(0, 8);
if (selected.length !== 8) throw new Error(`expected eight independent diagnostic decisions, got ${selected.length}`);
mkdirSync(out, { recursive: true });
const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(STRATEGY_MODELS['maze-lin-v1c']!);
const cont = makeContPolicy(vm, cr, 800);
const seeds = JSON.parse(readFileSync('maze/config/seeds.json', 'utf8'));
const results = [];
for (const sample of selected) {
  const name = `${out}/g${sample.game}-c${sample.cardIndex}.json`;
  const seed = deriveSeed(seeds.rolloutSeed.seed ^ salt, sample.game * 64 + sample.cardIndex);
  if (existsSync(name)) {
    const prior = JSON.parse(readFileSync(name, 'utf8'));
    if (prior.id !== sample.id || prior.configSha256 !== cfgHash || prior.shardsSha256 !== shardsHash || prior.seed !== seed || prior.K !== K) throw new Error(`checkpoint differs: ${name}`);
    results.push(prior);
    continue;
  }
  const s = createCompactState(4);
  for (let i = 0; i < 4; i++) s.cols[i] = sample.state.cols[i]!;
  for (let i = 0; i < 10; i++) s.deck[i] = sample.state.deck[i]!;
  for (const field of ['n', 'holds', 'holdsUsed', 'busts', 'streak', 'score'] as const) s[field] = sample.state[field];
  const moves = Int32Array.from(sample.actions.map((a) => a.move));
  const existing = sample.labels.find((l) => l.kind === 'trunc-cv')!.returns!;
  const t0 = performance.now();
  const reference = rolloutReturnsCV(s, sample.state.card, moves, K, seed, cont, vm, cr, 6, vm).cv;
  const means = (rows: number[][], n: number) => rows.map((row) => row.slice(0, n).reduce((a, b) => a + b, 0) / n);
  const best = (xs: number[]) => xs.indexOf(Math.max(...xs));
  const pilotMeans = means(existing, 16), originalMeans = means(existing, 64), refMeans = means(reference, K);
  const record = { id: sample.id, game: sample.game, cardIndex: sample.cardIndex, configSha256: cfgHash, shardsSha256: shardsHash, K, salt, seed,
    actions: Array.from(moves), pilotK: 16, pilotReturns: existing.map((x) => x.slice(0, 16)), pilotMeans, pilotBest: best(pilotMeans),
    originalK64Returns: existing, originalMeans, originalBest: best(originalMeans),
    referenceReturns: reference, referenceMeans: refMeans, referenceBest: best(refMeans), ms: performance.now() - t0 };
  writeFileSync(name + '.tmp', JSON.stringify(record, null, 2) + '\n');
  renameSync(name + '.tmp', name);
  results.push(record);
  console.log(`checkpoint ${sample.id}`);
}
const summary = { decisions: results.length, pilotK16Disagreements: results.filter((r) => r.pilotBest !== r.referenceBest).length,
  originalK64Disagreements: results.filter((r) => r.originalBest !== r.referenceBest).length,
  description: 'K64 independently sampled H6 estimates are a noisy reference, not ground truth.', ids: results.map((r) => r.id),
  sumMs: results.reduce((sum, r) => sum + r.ms, 0), configSha256: cfgHash, shardsSha256: shardsHash, salt };
writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
