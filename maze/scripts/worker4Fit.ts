/**
 * WORKER 4 — fit a small, state-dependent correction to B's tail estimate on NEW training states.
 *
 *   node --import tsx maze/scripts/worker4Fit.ts --part 0 --of 4      (run parts 0..3 in parallel)
 *   node --import tsx maze/scripts/worker4Fit.ts --summarize          (after every part is complete)
 *
 * States: source seed 6600001, games [0,160), fixed post-action card indices 8/20/32, reached by B's 800-node
 * continuation policy. One state per (game,index) while non-terminal, in source order, up to 480.
 * Target: K=48 complete continuations of the same B policy, futures from the visible counts only,
 * deriveSeed(6700001, stateIndex). Every raw return is checkpointed atomically and reused byte for byte.
 *
 * Fits residual = mean(complete return) - modelFuture(B, state) on two centred features
 * (83 p_forcedBust, 87 armedLanes): OLS slopes, source-game-cluster bootstrap, then the predeclared 0.5
 * shrinkage and the 300-point smallness guard. Also reports the one-step Bellman gap V1 - modelFuture.
 *
 * PR #12's states (seed 6000001, games 200007+10j) are never generated here.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../../src/engine/compactGame';
import { extractFeatures, NF } from '../../src/engine/features';
import { modelFuture, loadValueModel, valueAfterMove } from '../../src/engine/valueModel';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy, sampleFuture } from '../src/labels';

const OUT = 'maze/results/worker4';
const MODEL = 'maze-lin-v1c';
const SRC_SEED = 6_600_001;
const ROLL_SEED = 6_700_001;
const GAMES = 160;
const IDX = [8, 20, 32] as const;
const MAX_STATES = 480;
const K = 48;
const CAP_MS = 45 * 60 * 1000;
const BOOT_SEED = 20261028;
const BOOT_REPS = 10_000;
const KAPPA0 = 0.5;
const MAX_DELTA = 300;
const F1 = 83; // p_forcedBust
const F2 = 87; // armedLanes

const argv = process.argv;
const arg = (k: string, d?: string) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const part = Number(arg('part', '0'));
const of = Number(arg('of', '1'));
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const normHash = (p: string) => sha(readFileSync(p, 'utf8').replace(/\r\n/g, '\n'));
const jsonHash = (v: unknown) => sha(JSON.stringify(v));
const atomic = (p: string, v: unknown) => { const t = `${p}.tmp`; writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); renameSync(t, p); };
const logPath = `${OUT}/fit-progress.txt`;
const log = (t: string) => { const line = `${new Date().toISOString()} p${part}/${of} ${t}`; appendFileSync(logPath, `${line}\n`); console.log(line); };

mkdirSync(OUT, { recursive: true });
if (rulesVersion(GAME_RULES) !== 'r130489e2') throw new Error('unexpected rules version');
const seedCfg = JSON.parse(readFileSync('maze/config/seeds.json', 'utf8')) as { train: { seed: number }; rolloutSeed: { seed: number } };
if (seedCfg.train.seed !== 6000001 || seedCfg.rolloutSeed.seed !== 6100001) throw new Error('seed configuration changed');
const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(STRATEGY_MODELS[MODEL]!);

interface Snap { cols: number[]; deck: number[]; n: number; holds: number; holdsUsed: number; busts: number; streak: number; score: number }
interface State { index: number; game: number; cardIndex: number; remaining: number; stateSha256: string; state: Snap }
const stateHash = (s: CompactState) => jsonHash({ cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n,
  holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score });
const load = (x: State): CompactState => {
  const s = createCompactState(4);
  s.cols.set(x.state.cols); s.deck.set(x.state.deck); s.n = x.state.n; s.holds = x.state.holds;
  s.holdsUsed = x.state.holdsUsed; s.busts = x.state.busts; s.streak = x.state.streak; s.score = x.state.score;
  if (stateHash(s) !== x.stateSha256) throw new Error(`state hash mismatch ${x.index}`);
  return s;
};

/** Deterministic state selection: B-policy replay of the predeclared source games. */
function selectStates(): { states: State[]; ledger: { game: number; deckSha256: string; reached: Record<string, boolean> }[] } {
  const policy = makeContPolicy(vm, cr, 800);
  const states: State[] = [];
  const ledger: { game: number; deckSha256: string; reached: Record<string, boolean> }[] = [];
  for (let game = 0; game < GAMES && states.length < MAX_STATES; game++) {
    const order = shuffledDeckIndices(createRng(deriveSeed(SRC_SEED, game)), GAME_RULES);
    const reached: Record<string, boolean> = {};
    const s = createCompactState(4);
    for (let r = 0; r < 10; r++) { s.deck[r] = GAME_RULES.deckComposition[r]!; s.n += s.deck[r]!; }
    s.holds = GAME_RULES.maxHolds;
    policy.reset();
    for (let cardIndex = 0; cardIndex <= IDX[2] && states.length < MAX_STATES; cardIndex++) {
      const card = order[cardIndex]!;
      s.deck[card]!--; s.n--;
      const mv = policy.search.chooseForSimulation(s, card);
      compactApply(s, card, moveHold(mv), moveTarget(mv), cr);
      const at = IDX.indexOf(cardIndex as (typeof IDX)[number]);
      if (at >= 0) {
        reached[`c${cardIndex}`] = !STEP.gameOver;
        if (!STEP.gameOver) {
          const snap: Snap = { cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n, holds: s.holds,
            holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score };
          states.push({ index: states.length, game, cardIndex, remaining: s.n, stateSha256: jsonHash(snap), state: snap });
        }
      }
      if (STEP.gameOver) break;
    }
    ledger.push({ game, deckSha256: sha(Array.from(order).join(',')), reached });
  }
  return { states, ledger };
}

const { states, ledger } = selectStates();
if (states.length !== MAX_STATES) throw new Error(`expected ${MAX_STATES} states, got ${states.length}`);
for (let i = 0; i < states.length; i++) if (states[i]!.index !== i) throw new Error('state index mismatch');

const MANIFEST = `${OUT}/fit-manifest.json`;
const INPUTS = ['src/strategies/generated/maze-lin-v1c.ts', 'maze/src/labels.ts', 'src/engine/compactGame.ts',
  'src/engine/strategyEngineV2.ts', 'src/engine/valueModel.ts', 'src/engine/features.ts', 'src/engine/endgameSolver.ts',
  'src/config/gameRules.ts', 'maze/config/seeds.json', 'package-lock.json'];
const manifest = {
  schema: 'maze-worker4-fit/1', planCommit: arg('planCommit', '97602d9'), planSha256: normHash('maze/scripts/WORKER-4-PLAN.md'),
  node: process.version, rulesVersion: rulesVersion(GAME_RULES), model: MODEL,
  sourceSeed: SRC_SEED, rolloutSeed: ROLL_SEED, games: GAMES, cardIndices: IDX, maxStates: MAX_STATES, K,
  features: { f1: F1, f2: F2, names: ['p_forcedBust', 'armedLanes'] }, kappa0: KAPPA0, maxDelta: MAX_DELTA,
  capMs: CAP_MS, bootstrap: { seed: BOOT_SEED, reps: BOOT_REPS, unit: 'source game', interval: '90% percentile' },
  states, sourceGames: ledger, hashes: Object.fromEntries(INPUTS.map((p) => [p, normHash(p)])) as Record<string, string>,
  // informational: the runner that produced the checkpoints (a later edit must be disclosed in the report)
  runnerSha256: normHash('maze/scripts/worker4Fit.ts'),
};
if (existsSync(MANIFEST)) {
  const saved = JSON.parse(readFileSync(MANIFEST, 'utf8')) as typeof manifest;
  for (const p of INPUTS) if (saved.hashes[p] !== manifest.hashes[p]) throw new Error(`input changed since lock: ${p}`);
  if (saved.sourceSeed !== SRC_SEED || saved.K !== K || jsonHash(saved.states) !== jsonHash(states)) throw new Error('fit manifest/state selection mismatch');
  if (saved.runnerSha256 !== manifest.runnerSha256) log(`WARN runner changed since lock: ${saved.runnerSha256} -> ${manifest.runnerSha256}`);
} else {
  atomic(MANIFEST, manifest);
  log(`locked fit manifest: ${states.length} states, K=${K}, bootstrap seed ${BOOT_SEED}`);
}
const manifestHash = jsonHash(manifest);

interface Ck { index: number; stateSha256: string; seed: number; k: number; modelEstimate: number; returns: number[];
  residuals: number[]; elapsedMs: number; manifestBasis: string; completedAt: string }
const ckPath = (i: number) => `${OUT}/fit-state-${String(i).padStart(3, '0')}.json`;
function readCk(x: State): Ck | null {
  const p = ckPath(x.index);
  if (!existsSync(p)) return null;
  const c = JSON.parse(readFileSync(p, 'utf8')) as Ck;
  if (c.index !== x.index || c.stateSha256 !== x.stateSha256 || c.k !== K || c.returns.length !== K || c.residuals.length !== K) throw new Error(`invalid checkpoint ${p}`);
  return c;
}
const totalElapsed = () => {
  let t = 0;
  for (const x of states) t += readCk(x)?.elapsedMs ?? 0;
  return t;
};

function modelEstimateOf(x: State): number {
  const s = load(x);
  return modelFuture(vm, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, cr);
}
/** One-step Bellman value: E over the next rank of the best post-move value under the same model. */
function bellmanV1(x: State): number {
  const s = load(x);
  const buf = new Int32Array(64);
  let sum = 0;
  const n = s.n;
  for (let r = 0; r < 10; r++) {
    const c = s.deck[r]!;
    if (c === 0) continue;
    s.deck[r] = c - 1; s.n = n - 1;
    const k = enumerateMoves(s, r, 2, cr, buf);
    let best = -Infinity;
    for (let i = 0; i < k; i++) { const v = valueAfterMove(s, r, buf[i]!, vm, cr); if (v > best) best = v; }
    s.deck[r] = c; s.n = n;
    sum += c * best;
  }
  return sum / n - s.score;
}

const mine = states.filter((x) => x.index % of === part);
log(`part has ${mine.length} states (cap used so far ${Math.round(totalElapsed())}ms / ${CAP_MS}ms)`);
for (const x of mine) {
  if (readCk(x)) continue;
  const used = totalElapsed();
  if (used >= CAP_MS) { log(`CAP reached at state ${x.index}; stopping`); break; }
  const t0 = performance.now();
  const seed = deriveSeed(ROLL_SEED, x.index);
  const base = load(x);
  const modelEstimate = modelEstimateOf(x);
  const v1 = bellmanV1(x);
  const policy = makeContPolicy(vm, cr, 800);
  const rng = createRng(seed);
  const returns: number[] = [];
  for (let k = 0; k < K; k++) {
    const future = sampleFuture(base.deck, rng);
    policy.reset();
    const w = createCompactState(4);
    // copyCompact is not needed: construct from the frozen snapshot each sample
    w.cols.set(base.cols); w.deck.set(base.deck); w.n = base.n; w.holds = base.holds;
    w.holdsUsed = base.holdsUsed; w.busts = base.busts; w.streak = base.streak; w.score = base.score;
    let ended = false;
    for (const card of future) {
      w.deck[card]!--; w.n--;
      const mv = policy.search.chooseForSimulation(w, card);
      compactApply(w, card, moveHold(mv), moveTarget(mv), cr);
      if (STEP.gameOver) { ended = true; break; }
    }
    if (!ended && w.n !== 0) throw new Error(`incomplete continuation ${x.index}`);
    returns.push(w.score - base.score);
  }
  const elapsedMs = performance.now() - t0;
  atomic(ckPath(x.index), { index: x.index, stateSha256: x.stateSha256, seed, k: K, modelEstimate,
    bellmanV1: v1, returns, residuals: returns.map((v) => v - modelEstimate), elapsedMs,
    manifestBasis: `${SRC_SEED}/${ROLL_SEED}/${K}`, completedAt: new Date().toISOString() } satisfies Ck & { bellmanV1: number });
  log(`state ${x.index} g${x.game} n=${x.remaining} est=${modelEstimate.toFixed(1)} mean=${(returns.reduce((a, b) => a + b, 0) / K).toFixed(1)} ${Math.round(elapsedMs)}ms`);
}

if (arg('summarize') !== undefined || arg('summarize') === '' || argv.includes('--summarize')) {
  const missing = states.filter((x) => !readCk(x)).map((x) => x.index);
  if (missing.length) throw new Error(`cannot summarize: ${missing.length} states missing (first ${missing.slice(0, 5).join(',')})`);
  const cks = states.map((x) => readCk(x)!);
  const feat = new Float64Array(NF);
  const rows = states.map((x, i) => {
    const s = load(x);
    extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, false, cr, feat, 0, 103);
    const c = cks[i]!;
    return { index: x.index, game: x.game, remaining: x.remaining, estimate: c.modelEstimate,
      bellmanV1: (c as Ck & { bellmanV1: number }).bellmanV1, x1: feat[F1]!, x2: feat[F2]!,
      meanReturn: c.returns.reduce((a, b) => a + b, 0) / K, meanResidual: c.residuals.reduce((a, b) => a + b, 0) / K };
  });
  // ---- OLS on centred features (intercept = mean residual by construction) ----
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const mu1 = mean(rows.map((r) => r.x1)), mu2 = mean(rows.map((r) => r.x2)), muR = mean(rows.map((r) => r.meanResidual));
  const solve2 = (xs: { x1: number; x2: number; meanResidual: number }[]) => {
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    for (const r of xs) { const d1 = r.x1 - mu1, d2 = r.x2 - mu2, y = r.meanResidual - muR;
      a11 += d1 * d1; a12 += d1 * d2; a22 += d2 * d2; b1 += d1 * y; b2 += d2 * y; }
    const det = a11 * a22 - a12 * a12;
    if (!(Math.abs(det) > 1e-12)) return { b1: NaN, b2: NaN };
    return { b1: (b1 * a22 - b2 * a12) / det, b2: (a11 * b2 - a12 * b1) / det };
  };
  const ols = solve2(rows);
  const byGame = new Map<number, typeof rows>();
  for (const r of rows) { const a = byGame.get(r.game) ?? []; a.push(r); byGame.set(r.game, a); }
  const games = [...byGame.keys()];
  const rng = createRng(BOOT_SEED);
  const bs: { b1: number; b2: number }[] = [];
  for (let b = 0; b < BOOT_REPS; b++) {
    const pick: typeof rows = [];
    for (let i = 0; i < games.length; i++) pick.push(...byGame.get(games[Math.floor(rng() * games.length)]!)!);
    const s = solve2(pick);
    if (Number.isFinite(s.b1) && Number.isFinite(s.b2)) bs.push(s);
  }
  const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); const i = (s.length - 1) * p; const lo = Math.floor(i);
    return s[lo]! + (s[Math.min(s.length - 1, lo + 1)]! - s[lo]!) * (i - lo); };
  const ci = (key: 'b1' | 'b2') => [q(bs.map((x) => x[key]), 0.05), q(bs.map((x) => x[key]), 0.95)] as [number, number];
  const [lo1, hi1] = ci('b1'), [lo2, hi2] = ci('b2');
  const supported = (lo1 > 0 && hi1 > 0) || (lo1 < 0 && hi1 < 0) || (lo2 > 0 && hi2 > 0) || (lo2 < 0 && hi2 < 0);
  // ---- predeclared shrinkage + smallness guard ----
  let kappa = KAPPA0;
  const deltaOf = (x1: number, x2: number) => kappa * (ols.b1 * (x1 - mu1) + ols.b2 * (x2 - mu2));
  const maxAbs = () => Math.max(...rows.map((r) => Math.abs(deltaOf(r.x1, r.x2))));
  while (maxAbs() > MAX_DELTA && kappa > 1e-6) kappa /= 2;
  const deltas = rows.map((r) => deltaOf(r.x1, r.x2));
  const dsd = Math.sqrt(mean(deltas.map((d) => (d - mean(deltas)) ** 2)));
  const summary = {
    schema: 'maze-worker4-fit-summary/1', manifestHash, states: rows.length, games: games.length, K,
    residual: { mean: muR, median: q(rows.map((r) => r.meanResidual), 0.5), sd: Math.sqrt(mean(rows.map((r) => (r.meanResidual - muR) ** 2))),
      positiveShare: rows.filter((r) => r.meanResidual > 0).length / rows.length },
    bellman: { meanGap: mean(rows.map((r) => r.bellmanV1 - r.estimate)),
      shareV1AboveEstimate: rows.filter((r) => r.bellmanV1 > r.estimate).length / rows.length },
    features: { names: ['p_forcedBust', 'armedLanes'], indices: [F1, F2], mean: [mu1, mu2],
      sd: [Math.sqrt(mean(rows.map((r) => (r.x1 - mu1) ** 2))), Math.sqrt(mean(rows.map((r) => (r.x2 - mu2) ** 2)))] },
    ols: { b1: ols.b1, b2: ols.b2, intercept: muR },
    bootstrap: { reps: bs.length, seed: BOOT_SEED, b1: ci('b1'), b2: ci('b2'), supported },
    kappa, maxAbsDelta: maxAbs(), deltaSd: dsd,
    appliedDeltas: { f1: kappa * ols.b1, f2: kappa * ols.b2 },
    capMs: CAP_MS, elapsedMs: totalElapsed(),
    rows: rows.map((r, i) => ({ ...r, delta: deltas[i] })),
  };
  atomic(`${OUT}/fit-summary.json`, summary);
  log(`FIT DONE states=${rows.length} meanResidual=${muR.toFixed(1)} b1=${ols.b1.toFixed(3)} [${lo1.toFixed(3)},${hi1.toFixed(3)}] b2=${ols.b2.toFixed(3)} [${lo2.toFixed(3)},${hi2.toFixed(3)}] supported=${supported} kappa=${kappa} maxAbsDelta=${maxAbs().toFixed(1)} deltaSd=${dsd.toFixed(1)} bellmanGap=${mean(rows.map((r) => r.bellmanV1 - r.estimate)).toFixed(1)} elapsed=${Math.round(totalElapsed())}ms`);
}
