import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { deriveSeed, createRng, shuffledDeckIndices } from '../../src/engine/cards';
import { compactApply, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../../src/engine/compactGame';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { modelFuture, loadValueModel } from '../../src/engine/valueModel';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy, sampleFuture } from '../src/labels';

const OUT = 'maze/results/worker3';
const MODEL = 'maze-lin-v1c';
const FIRST_GAME = 200007;
const CANDIDATES = 64;
const PER_STAGE = 16;
const BOOT_SEED = 20261027;
const BOOT_REPS = 20_000;
const CAP_MS = 20 * 60 * 1000;
const stages = [
  { name: 'early', cardIndex: 8, minN: 36, maxN: 51 },
  { name: 'middle', cardIndex: 24, minN: 20, maxN: 35 },
  { name: 'late', cardIndex: 35, minN: 13, maxN: 19 },
] as const;
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const normHash = (p: string) => sha(readFileSync(p, 'utf8').replace(/\r\n/g, '\n'));
const jsonHash = (v: unknown) => sha(JSON.stringify(v));
const atomic = (p: string, v: unknown) => { const t = `${p}.tmp`; writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); renameSync(t, p); };
const log = (text: string) => { const line = `${new Date().toISOString()} ${text}`; appendFileSync(`${OUT}/progress.txt`, `${line}\n`); console.log(line); };

if (rulesVersion(GAME_RULES) !== 'r130489e2') throw new Error('unexpected rules version');
const seedConfig = JSON.parse(readFileSync('maze/config/seeds.json', 'utf8')) as { train: { seed: number }; rolloutSeed: { seed: number } };
if (seedConfig.train.seed !== 6000001 || seedConfig.rolloutSeed.seed !== 6100001) throw new Error('seed configuration changed');
const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(STRATEGY_MODELS[MODEL]!);
const policy = makeContPolicy(vm, cr, 800);

interface LockedState {
  id: string;
  stage: typeof stages[number]['name'];
  game: number;
  cardIndex: number;
  remaining: number;
  sourceDeckSha256: string;
  stateSha256: string;
  state: { cols: number[]; deck: number[]; n: number; holds: number; holdsUsed: number; busts: number; streak: number; score: number };
  modelEstimate?: number;
  screenSeed: number;
  recheckSeed: number;
}
const stateHash = (s: CompactState) => jsonHash({ cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n,
  holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score });

// Generate only the predeclared source-game trajectories and freeze the selected states before any Monte Carlo return.
const selected: Record<typeof stages[number]['name'], LockedState[]> = { early: [], middle: [], late: [] };
const sourceSeedLedger: Array<{ game: number; deckSha256: string; reached: Record<string, boolean> }> = [];
for (let offset = 0; offset < CANDIDATES; offset++) {
  const game = FIRST_GAME + 10 * offset;
  const order = shuffledDeckIndices(createRng(deriveSeed(seedConfig.train.seed, game)), GAME_RULES);
  const deckSha256 = sha(Array.from(order).join(','));
  const reached: Record<string, boolean> = { early: false, middle: false, late: false };
  const s = createCompactState(4);
  for (let r = 0; r < 10; r++) { s.deck[r] = GAME_RULES.deckComposition[r]!; s.n += s.deck[r]!; }
  s.holds = GAME_RULES.maxHolds;
  policy.reset(); // one memo reset per source-game trajectory, then persistent policy state across its decisions
  for (let cardIndex = 0; cardIndex <= stages[2].cardIndex; cardIndex++) {
    const card = order[cardIndex]!;
    s.deck[card]!--;
    s.n--;
    const move = policy.search.chooseForSimulation(s, card);
    compactApply(s, card, moveHold(move), moveTarget(move), cr);
    const stage = stages.find((x) => x.cardIndex === cardIndex);
    if (stage) {
      const eligible = !STEP.gameOver && s.n >= stage.minN && s.n <= stage.maxN;
      reached[stage.name] = eligible;
      if (eligible && selected[stage.name].length < PER_STAGE) {
        const snapshot = { cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n, holds: s.holds,
          holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score };
        const id = `${stage.name}/g${game}/c${cardIndex}`;
        const stateSha256 = jsonHash(snapshot);
        const seedKey = game * 64 + cardIndex;
        selected[stage.name].push({ id, stage: stage.name, game, cardIndex, remaining: s.n, sourceDeckSha256: deckSha256,
          stateSha256, state: snapshot,
          screenSeed: deriveSeed(seedConfig.rolloutSeed.seed ^ 0x4d415a31, seedKey),
          recheckSeed: deriveSeed(seedConfig.rolloutSeed.seed ^ 0x4d415a32, seedKey) });
      }
    }
    if (STEP.gameOver) break;
  }
  sourceSeedLedger.push({ game, deckSha256, reached });
  if (Object.values(selected).every((list) => list.length === PER_STAGE)) break;
}

const files = [
  'maze/scripts/WORKER-3-PLAN.md', 'maze/scripts/worker3AbsoluteTailDiagnostic.ts', 'maze/scripts/summarizeWorker3.cjs', 'maze/src/labels.ts',
  'src/engine/cards.ts', 'src/engine/compactGame.ts', 'src/engine/strategyEngineV2.ts', 'src/engine/endgameSolver.ts',
  'src/engine/valueModel.ts', 'src/engine/features.ts', 'src/config/gameRules.ts',
  'src/strategies/generated/maze-lin-v1c.ts', 'maze/config/seeds.json', 'maze/config/gen-v4.json', 'package-lock.json',
];
const manifest = {
  schema: 'maze-worker3-absolute-tail/1', planCommit: 'c26022d', baseCommit: 'd57c3bb6078efe1b3ee48f0d48e01f31934a042f',
  node: process.version, tsx: JSON.parse(readFileSync('node_modules/tsx/package.json', 'utf8')).version,
  rulesVersion: rulesVersion(GAME_RULES), model: MODEL, sourcePolicy: 'B/maze-lin-v1c makeContPolicy, 800 nodes, exact <=9, reset before each decision',
  sourceSeed: seedConfig.train.seed, rolloutSeed: seedConfig.rolloutSeed.seed, candidateFirstGame: FIRST_GAME, candidateStride: 10,
  candidateCount: CANDIDATES, perStage: PER_STAGE, stages, screenK: 64, recheckK: 128,
  screenXor: 0x4d415a31, recheckXor: 0x4d415a32, bootstrapSeed: BOOT_SEED, bootstrapReplicates: BOOT_REPS,
  capMs: CAP_MS, sourceGames: sourceSeedLedger, selected, hashes: Object.fromEntries(files.map((p) => [p, normHash(p)])),
};
mkdirSync(OUT, { recursive: true });
const manifestPath = `${OUT}/manifest.json`;
if (existsSync(manifestPath)) {
  if (jsonHash(JSON.parse(readFileSync(manifestPath, 'utf8'))) !== jsonHash(manifest)) throw new Error('manifest/source/code mismatch: refusing resume');
} else {
  atomic(manifestPath, manifest);
  log(`locked manifest and ${Object.values(selected).reduce((n, x) => n + x.length, 0)} state selections before rollouts`);
}
const manifestHash = jsonHash(manifest);
const estimatesPath = `${OUT}/estimates.json`;
let estimates: { id: string; stateSha256: string; modelEstimate: number }[];
if (existsSync(estimatesPath)) {
  const saved = JSON.parse(readFileSync(estimatesPath, 'utf8')) as { manifestHash: string; estimates: typeof estimates; estimatesSha256: string; elapsedMs: number };
  if (saved.manifestHash !== manifestHash || saved.estimatesSha256 !== jsonHash(saved.estimates)) throw new Error('model-estimate ledger hash mismatch');
  estimates = saved.estimates;
} else {
  const start = performance.now();
  estimates = Object.values(selected).flat().map((x) => {
    const s = createCompactState(4);
    s.cols.set(x.state.cols); s.deck.set(x.state.deck); s.n = x.state.n; s.holds = x.state.holds;
    s.holdsUsed = x.state.holdsUsed; s.busts = x.state.busts; s.streak = x.state.streak; s.score = x.state.score;
    return { id: x.id, stateSha256: x.stateSha256, modelEstimate: modelFuture(vm, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, cr) };
  });
  for (const x of Object.values(selected).flat()) {
    const value = estimates.find((e) => e.id === x.id);
    if (!value || value.stateSha256 !== x.stateSha256) throw new Error(`missing estimate for ${x.id}`);
    x.modelEstimate = value.modelEstimate;
  }
  const elapsedEstimateMs = performance.now() - start;
  atomic(estimatesPath, { manifestHash, estimates, estimatesSha256: jsonHash(estimates), elapsedMs: elapsedEstimateMs });
  log(`locked model estimates for ${estimates.length} states (${elapsedEstimateMs.toFixed(2)}ms); rollout outcomes not started`);
}
if (!estimates) throw new Error('missing estimate ledger');
for (const x of Object.values(selected).flat()) {
  const value = estimates.find((e) => e.id === x.id);
  if (!value || value.stateSha256 !== x.stateSha256) throw new Error(`estimate/state ledger mismatch ${x.id}`);
  x.modelEstimate = value.modelEstimate;
}
const estimatesFile = JSON.parse(readFileSync(estimatesPath, 'utf8')) as { elapsedMs: number };
const lockPath = `${OUT}/running.json`;
if (existsSync(lockPath)) throw new Error('running marker exists; verify no process is active, then manually review before resume');

function loadState(x: LockedState): CompactState {
  const s = createCompactState(4);
  s.cols.set(x.state.cols); s.deck.set(x.state.deck); s.n = x.state.n; s.holds = x.state.holds;
  s.holdsUsed = x.state.holdsUsed; s.busts = x.state.busts; s.streak = x.state.streak; s.score = x.state.score;
  if (stateHash(s) !== x.stateSha256) throw new Error(`state hash mismatch: ${x.id}`);
  return s;
}
interface Checkpoint { id: string; stage: string; phase: 'screen' | 'recheck'; k: number; seed: number; manifestHash: string;
  modelEstimate: number; stateSha256: string; returns: number[]; residuals: number[]; elapsedMs: number; completedAt: string; }
function checkpointPath(stage: string, game: number, phase: string) { return `${OUT}/${stage}-g${game}-${phase}.json`; }
function readCheckpoint(x: LockedState, phase: 'screen' | 'recheck'): Checkpoint | null {
  const p = checkpointPath(x.stage, x.game, phase);
  if (!existsSync(p)) return null;
  const c = JSON.parse(readFileSync(p, 'utf8')) as Checkpoint;
  const k = phase === 'screen' ? 64 : 128;
  const seed = phase === 'screen' ? x.screenSeed : x.recheckSeed;
  if (c.id !== x.id || c.stage !== x.stage || c.phase !== phase || c.k !== k || c.seed !== seed || c.manifestHash !== manifestHash || c.stateSha256 !== x.stateSha256 || c.modelEstimate !== x.modelEstimate || c.returns.length !== k || c.residuals.length !== k) throw new Error(`invalid checkpoint ${p}`);
  return c;
}

let elapsedMs = estimatesFile.elapsedMs;
for (const list of Object.values(selected)) for (const x of list) for (const phase of ['screen', 'recheck'] as const) elapsedMs += readCheckpoint(x, phase)?.elapsedMs ?? 0;
function runCell(x: LockedState, phase: 'screen' | 'recheck'): Checkpoint | null {
  const old = readCheckpoint(x, phase);
  if (old) return old;
  if (elapsedMs >= CAP_MS) return null;
  const k = phase === 'screen' ? 64 : 128;
  const seed = phase === 'screen' ? x.screenSeed : x.recheckSeed;
  atomic(lockPath, { pid: process.pid, state: x.id, phase, seed, k, startedAt: new Date().toISOString(), elapsedBeforeMs: elapsedMs, manifestHash });
  log(`START ${phase} ${x.id} K=${k} seed=${seed}`);
  const t = performance.now();
  const s = loadState(x);
  const initialScore = s.score;
  const modelEstimate = x.modelEstimate;
  if (modelEstimate === undefined) throw new Error(`missing model estimate ${x.id}`);
  const rng = createRng(seed);
  const returns: number[] = [];
  // Generate sampled futures from visible counts only, then run complete B-policy continuations.
  for (let sample = 0; sample < k; sample++) {
    const future = sampleFuture(s.deck, rng);
    policy.reset();
    const w = createCompactState(4);
    copyCompact(s, w);
    let ended = false;
    for (const card of future) {
      w.deck[card]!--;
      w.n--;
      const move = policy.search.chooseForSimulation(w, card);
      compactApply(w, card, moveHold(move), moveTarget(move), cr);
      if (STEP.gameOver) { ended = true; break; }
    }
    if (!ended && w.n !== 0) throw new Error(`incomplete continuation ${x.id}`);
    returns.push(w.score - initialScore);
  }
  const duration = performance.now() - t;
  const record: Checkpoint = { id: x.id, stage: x.stage, phase, k, seed, manifestHash, modelEstimate,
    stateSha256: x.stateSha256, returns, residuals: returns.map((v) => v - modelEstimate), elapsedMs: duration,
    completedAt: new Date().toISOString() };
  atomic(checkpointPath(x.stage, x.game, phase), record);
  elapsedMs += duration;
  unlinkSync(lockPath);
  log(`END ${phase} ${x.id} ${Math.round(duration)}ms cumulative=${Math.round(elapsedMs)}ms`);
  return record;
}

const allStates = stages.flatMap((stage) => selected[stage.name]);
for (const x of allStates) if (!runCell(x, 'screen')) break;
if (allStates.every((x) => Boolean(readCheckpoint(x, 'screen')))) {
  for (const x of allStates) if (!runCell(x, 'recheck')) break;
}
const completed = (Object.fromEntries(stages.map((stage) => [stage.name, selected[stage.name].map((x) => ({
  id: x.id, screen: Boolean(readCheckpoint(x, 'screen')), recheck: Boolean(readCheckpoint(x, 'recheck')),
}))])));
atomic(`${OUT}/run-status.json`, { schema: 'maze-worker3-status/1', manifestHash, elapsedMs, capMs: CAP_MS, completed,
  complete: Object.values(completed).flat().every((x: any) => x.screen && x.recheck), updatedAt: new Date().toISOString() });
if (existsSync(lockPath)) unlinkSync(lockPath);
log(`STOP elapsed=${Math.round(elapsedMs)}ms cap=${CAP_MS}ms`);
