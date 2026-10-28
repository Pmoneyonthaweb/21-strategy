import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { deriveSeed } from '../../src/engine/cards';
import { createCompactState, getCompactRules } from '../../src/engine/compactGame';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { loadValueModel } from '../../src/engine/valueModel';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy, rolloutReturnsCV } from '../src/labels';
import type { Sample } from '../src/dataset';

const OUT = 'maze/results/worker2';
const DATA = 'maze/data/gen-v4';
const COUNT = 12, PILOT_K = 16, CHECK_K = 64, SALT = 742021, LIMIT_MS = 1_200_000;
const modelName = 'maze-lin-v1c';
const sha = (x: string | Buffer) => createHash('sha256').update(x).digest('hex');
const textHash = (p: string) => sha(readFileSync(p, 'utf8').replace(/\r\n/g, '\n'));
const jsonHash = (x: unknown) => sha(JSON.stringify(x));
const atomic = (p: string, value: unknown) => { const t = `${p}.tmp`; writeFileSync(t, JSON.stringify(value, null, 2) + '\n'); renameSync(t, p); };
const note = (s: string) => { const msg = `${new Date().toISOString()} ${s}`; appendFileSync(`${OUT}/progress.txt`, msg + '\n'); console.log(msg); };
const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(STRATEGY_MODELS[modelName]!);
const cont = makeContPolicy(vm, cr, 800);
const seedConfig = JSON.parse(readFileSync('maze/config/seeds.json', 'utf8')) as { rolloutSeed: { seed: number } };
if (seedConfig.rolloutSeed.seed !== 6100001 || rulesVersion(GAME_RULES) !== 'r130489e2') throw new Error('seed/rules mismatch');

type Pick = { sample: Sample; shard: string; shardSha256: string; screenSeed: number; checkSeed: number; sampleSha256: string };
const selected: Pick[] = [];
const seenGames = new Set<number>();
for (const f of readdirSync(DATA).filter((f) => /^unit-\d{5}\.jsonl\.gz$/.test(f)).sort()) {
  const bytes = readFileSync(`${DATA}/${f}`);
  const done = JSON.parse(readFileSync(`${DATA}/${f.replace('.jsonl.gz', '.done.json')}`, 'utf8')) as { sha256: string; configHash: string };
  if (sha(bytes) !== done.sha256) throw new Error(`input shard mismatch: ${f}`);
  const samples = gunzipSync(bytes).toString('utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Sample)
    .sort((a, b) => a.game - b.game || a.cardIndex - b.cardIndex);
  for (const sample of samples) {
    if (sample.game % 10 !== 7 || seenGames.has(sample.game) || sample.state.n < 13 || sample.actions.length < 2) continue;
    const label = sample.labels.find((l) => l.kind === 'trunc-cv');
    if (!label || label.K !== PILOT_K || (label as { H?: number }).H !== 6) continue;
    seenGames.add(sample.game);
    const key = sample.game * 64 + sample.cardIndex;
    selected.push({ sample, shard: f, shardSha256: done.sha256, screenSeed: deriveSeed(seedConfig.rolloutSeed.seed, key),
      checkSeed: deriveSeed(seedConfig.rolloutSeed.seed ^ SALT, key), sampleSha256: jsonHash(sample) });
    if (selected.length === COUNT) break;
  }
  if (selected.length === COUNT) break;
}
if (selected.length !== COUNT) throw new Error(`insufficient selected samples: ${selected.length}`);
const code = ['maze/scripts/WORKER-2-PLAN.md', 'maze/scripts/worker2TailDiagnostic.ts', 'maze/src/labels.ts', 'maze/src/dataset.ts',
  'src/engine/cards.ts', 'src/engine/compactGame.ts', 'src/engine/strategyEngineV2.ts', 'src/engine/endgameSolver.ts',
  'src/engine/valueModel.ts', 'src/engine/features.ts', 'src/config/gameRules.ts', 'src/strategies/generated/maze-lin-v1c.ts',
  'maze/config/seeds.json', 'maze/config/gen-v4.json', 'package-lock.json'];
const manifest = { schema: 'maze-worker2/1', plan: '4917308', base: 'd57c3bb', node: process.version,
  tsx: JSON.parse(readFileSync('node_modules/tsx/package.json', 'utf8')).version, limitMs: LIMIT_MS, rolloutSeed: seedConfig.rolloutSeed.seed,
  screenK: PILOT_K, recheckK: CHECK_K, independentXorSalt: SALT, selection: 'gen-v4 source game %10==7; first H6/K16 sample with >=13 remaining and >=2 actions, one per game, first 12 games',
  hashes: Object.fromEntries(code.map((p) => [p, textHash(p)])),
  decisions: selected.map(({ sample: s, shard, shardSha256, screenSeed, checkSeed, sampleSha256 }) => ({ id: s.id, game: s.game, cardIndex: s.cardIndex, remaining: s.state.n, moves: s.actions.map((a) => a.move), shard, shardSha256, sampleSha256, screenSeed, checkSeed })) };
mkdirSync(OUT, { recursive: true });
const mf = `${OUT}/manifest.json`;
if (existsSync(mf)) {
  if (jsonHash(JSON.parse(readFileSync(mf, 'utf8'))) !== jsonHash(manifest)) throw new Error('manifest/input/code mismatch: refusing resume');
} else { atomic(mf, manifest); note('locked manifest and seed ledger before rollouts'); }
const manifestHash = jsonHash(manifest);
const lockPath = `${OUT}/running.json`;
if (existsSync(lockPath)) throw new Error('running marker exists: inspect the recorded process; interrupted run requires manual review, never silently reset budget');

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const means = (rows: number[][]) => rows.map(mean);
const best = (values: number[]) => values.indexOf(Math.max(...values));
function pair(rows: number[][], a: number, b: number) {
  const d = rows[a]!.map((x, k) => x - rows[b]![k]!);
  const m = mean(d); const se = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / (d.length - 1) / d.length);
  return { a, b, mean: m, se, normal95: [m - 1.96 * se, m + 1.96 * se] };
}
const pairwise = (rows: number[][]) => rows.flatMap((_, i) => rows.slice(i + 1).map((__, j) => pair(rows, i, i + j + 1)));
type Result = ReturnType<typeof calculate>;
function calculate(p: Pick, k: number, seed: number, screen: boolean) {
  const s = createCompactState(4);
  for (let i = 0; i < 4; i++) s.cols[i] = p.sample.state.cols[i]!;
  for (let i = 0; i < 10; i++) s.deck[i] = p.sample.state.deck[i]!;
  for (const field of ['n', 'holds', 'holdsUsed', 'busts', 'streak', 'score'] as const) s[field] = p.sample.state[field];
  const moves = Int32Array.from(p.sample.actions.map((a) => a.move));
  const root = new Int32Array(64); const n = cont.search.rootMoveList(s, p.sample.state.card, root);
  if (JSON.stringify(Array.from(root.subarray(0, n))) !== JSON.stringify(Array.from(moves))) throw new Error(`production move list differs: ${p.sample.id}`);
  const t = performance.now();
  const h6 = rolloutReturnsCV(s, p.sample.state.card, moves, k, seed, cont, vm, cr, 6, vm);
  const h6Ms = performance.now() - t;
  let maxStoredDifference: number | null = null;
  if (screen) {
    const stored = p.sample.labels.find((l) => l.kind === 'trunc-cv')?.returns;
    if (!stored || stored.length !== h6.cv.length || stored.some((row) => row.length !== k)) throw new Error('stored H6 shape mismatch');
    maxStoredDifference = Math.max(...h6.cv.flatMap((row, i) => row.map((v, j) => Math.abs(v - stored[i]![j]!))));
    if (maxStoredDifference > 1e-7) throw new Error(`stored H6 mismatch ${p.sample.id}: ${maxStoredDifference}`);
  }
  const t2 = performance.now();
  const full = rolloutReturnsCV(s, p.sample.state.card, moves, k, seed, cont, vm, cr);
  const fullMs = performance.now() - t2;
  return { h6: { ...h6, means: means(h6.cv), best: best(means(h6.cv)), pairs: pairwise(h6.cv), ms: h6Ms },
    full: { ...full, means: means(full.cv), best: best(means(full.cv)), pairs: pairwise(full.cv), ms: fullMs }, maxStoredDifference };
}
type Checkpoint = { id: string; phase: 'screen' | 'recheck'; seed: number; k: number; manifestHash: string; result: Result; elapsedMs: number; completedAt: string };
function load(p: string, entry: Pick, phase: 'screen' | 'recheck'): Checkpoint | null {
  if (!existsSync(p)) return null;
  const x = JSON.parse(readFileSync(p, 'utf8')) as Checkpoint;
  if (x.id !== entry.sample.id || x.phase !== phase || x.seed !== (phase === 'screen' ? entry.screenSeed : entry.checkSeed) || x.k !== (phase === 'screen' ? PILOT_K : CHECK_K) || x.manifestHash !== manifestHash) throw new Error(`invalid checkpoint ${p}`);
  return x;
}
const name = (i: number, phase: string) => `${OUT}/${phase}-${String(i).padStart(2, '0')}.json`;
let elapsed = 0;
for (const [i, p] of selected.entries()) for (const phase of ['screen', 'recheck'] as const) elapsed += load(name(i, phase), p, phase)?.elapsedMs ?? 0;
function run(i: number, phase: 'screen' | 'recheck'): Checkpoint | null {
  const p = selected[i]!, f = name(i, phase), old = load(f, p, phase);
  if (old) return old;
  if (elapsed >= LIMIT_MS) { note(`CAP ${Math.round(elapsed)}ms; ${phase} ${i} not started`); return null; }
  const seed = phase === 'screen' ? p.screenSeed : p.checkSeed, k = phase === 'screen' ? PILOT_K : CHECK_K;
  atomic(lockPath, { pid: process.pid, id: p.sample.id, phase, seed, startedAt: new Date().toISOString(), manifestHash, elapsedBeforeMs: elapsed });
  note(`START ${phase} ${i} ${p.sample.id} seed ${seed} K${k}`);
  const t = performance.now();
  const result = calculate(p, k, seed, phase === 'screen');
  const elapsedMs = performance.now() - t;
  const record: Checkpoint = { id: p.sample.id, phase, seed, k, manifestHash, result, elapsedMs, completedAt: new Date().toISOString() };
  atomic(f, record); elapsed += elapsedMs; unlinkSync(lockPath);
  note(`END ${phase} ${i} ${p.sample.id} ${Math.round(elapsedMs)}ms cumulative=${Math.round(elapsed)}ms`);
  return record;
}
const screens = selected.map((p, i) => load(name(i, 'screen'), p, 'screen'));
for (let i = 0; i < COUNT; i++) { if (!screens[i]) screens[i] = run(i, 'screen'); if (!screens[i]) break; }
const allScreened = screens.every(Boolean);
const disagreements = screens.flatMap((x, i) => x && x.result.h6.best !== x.result.full.best ? [i] : []);
if (allScreened) for (const i of disagreements) if (!run(i, 'recheck')) break;
const checks = disagreements.map((i) => {
  const s = screens[i]!, c = load(name(i, 'recheck'), selected[i]!, 'recheck');
  if (!c) return { index: i, id: s.id, complete: false };
  const a = s.result.full.best, b = s.result.h6.best;
  const full = pair(c.result.full.cv, a, b), h6 = pair(c.result.h6.cv, a, b);
  const residual = c.result.full.cv.map((row, action) => row.map((v, j) => v - c.result.h6.cv[action]![j]!));
  const tailResidual = pair(residual, a, b);
  return { index: i, id: s.id, complete: true, selectedFullMove: a, selectedH6Move: b, full, h6, tailResidual,
    replicated: full.mean >= 50 && full.normal95[0]! > 0 };
});
const completedChecks = checks.filter((c) => c.complete);
const replicated = completedChecks.filter((c) => c.complete && c.replicated);
const meanReplicated = replicated.length ? mean(replicated.map((c) => c.full!.mean)) : null;
const complete = allScreened && completedChecks.length === disagreements.length;
const evidenceGate = complete && replicated.length >= 3 && replicated.length >= disagreements.length / 2 && meanReplicated !== null && meanReplicated >= 50;
const summary = { schema: 'maze-worker2-summary/1', manifestHash, screenRequested: COUNT, screenCompleted: screens.filter(Boolean).length,
  disagreementCount: disagreements.length, recheckCompleted: completedChecks.length, recheckReplicated: replicated.length, meanReplicatedFullAdvantage: meanReplicated,
  complete, evidenceGate, elapsedMs: elapsed, capMs: LIMIT_MS, checks,
  caveat: 'B 800-node continuation is a noisy policy-dependent reference, not optimal; selected-game sample and multiple testing limit inference.' };
atomic(`${OUT}/summary.json`, summary);
note(`SUMMARY screen=${summary.screenCompleted}/${COUNT} disagreement=${disagreements.length} rechecked=${completedChecks.length} replicated=${replicated.length} complete=${complete}`);
console.log(JSON.stringify(summary, null, 2));
