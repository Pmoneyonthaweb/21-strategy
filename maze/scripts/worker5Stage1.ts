/**
 * WORKER 5 — Stage 1: decision-quality diagnostic (search budget, allocation, endgame handoff).
 *
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase select
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase search --band main
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm B
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm E160
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase search --band endgame --arm E2.5M
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase value --shard 0 --shards 4   (0..3 in parallel)
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase summary
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase recheck
 *   node --import tsx maze/scripts/worker5Stage1.ts --phase summary   (again: adds the recheck verdicts)
 *
 * Predeclared in maze/scripts/WORKER-5-PLAN.md (commit d05dd71). Decision selection uses the dealt deck and B's own
 * policy only — never a score, feature or future outcome. Every phase is resumable and fail-closed: a stored
 * checkpoint whose state hash / seed / K differs aborts the run instead of regenerating different samples.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { F_BUST, RANK_STRIDE } from '../../src/engine/columnTable';
import {
  compactApply,
  copyCompact,
  createCompactState,
  enumerateMoves,
  getCompactRules,
  moveHold,
  moveTarget,
  STEP,
  type CompactState,
} from '../../src/engine/compactGame';
import { createSearchV2, OPTIMAL_SIM_SEARCH, type SearchConfig, type SearchV2 } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy, type ContPolicy } from '../src/labels';

const OUT = 'maze/results/worker5';
const S1 = `${OUT}/stage1`;
const PLAN = 'maze/scripts/WORKER-5-PLAN.md';
const PLAN_COMMIT = 'd05dd71';
const MODEL = 'maze-lin-v1c';
const SRC_DECKS = 'maze/decks/worker5-src-600.json';
const SRC_SEED = 9_200_001;
const VALUE_SEED_A = 9_210_001;
const VALUE_SEED_B = 9_220_001;
const DECISION_TARGET = 225;
const GAMES_MAX = 600;
const BANDS = [
  { name: 'early', index: 6 },
  { name: 'middle', index: 22 },
  { name: 'late', index: 36 },
  { name: 'endgame', index: 42 },
] as const;
type Band = (typeof BANDS)[number]['name'];
const MAIN_ARMS = ['B', 'D2', 'D4', 'R'] as const;
type MainArm = (typeof MAIN_ARMS)[number];
const END_ARMS = ['B', 'E160', 'E2.5M'] as const;
type EndArm = (typeof END_ARMS)[number];
const SEARCH_CAP_MS = 30 * 60 * 1000;
const VALUE_CAP_MS = 150 * 60 * 1000;
const VALUE_BLOCK = 8;
const VALUE_MAX_K = 32;
const VALUE_HALF_WIDTH = 100;
const END_ROLLOUT_K = 16;
const FLAG_DELTA = 50;
const BOOT_SEED = 20_261_101;
const BOOT_REPS = 10_000;

const argv = process.argv;
const arg = (k: string, d?: string) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const normHash = (p: string) => sha(readFileSync(p, 'utf8').replace(/\r\n/g, '\n'));
const jsonHash = (v: unknown) => sha(JSON.stringify(v));
const atomic = (p: string, v: unknown) => {
  const t = `${p}.tmp`;
  writeFileSync(t, JSON.stringify(v, null, 1) + '\n');
  renameSync(t, p);
};
const log = (t: string) => {
  mkdirSync(OUT, { recursive: true });
  const line = `${new Date().toISOString()} ${t}`;
  appendFileSync(`${OUT}/progress.txt`, `${line}\n`);
  console.log(line);
};

const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(STRATEGY_MODELS[MODEL]!);
type Snap = { cols: number[]; deck: number[]; n: number; holds: number; holdsUsed: number; busts: number; streak: number; score: number };
interface Decision {
  id: number;
  band: Band;
  game: number;
  cardIndex: number;
  remaining: number;
  card: number;
  snap: Snap;
  bMove: number;
  stateSha: string;
}
interface SearchRec {
  id: number;
  band: Band;
  arm: string;
  stateSha: string;
  card: number;
  moves: number[];
  values: (number | null)[];
  chosen: number;
  best: number | null;
  second: number | null;
  gap: number | null;
  close: boolean;
  depth: number;
  nodes: number;
  stoppedBy: string | null;
  exact: boolean;
  endgameExpanded: number;
  ms: number;
  /** Endgame arms only: does this COLD solve pick the move B's warm in-game policy picked at selection time? */
  matchesSelectionPolicy?: boolean;
}
interface ValueRec {
  id: number;
  band: Band;
  game: number;
  stream: 'A' | 'B';
  seed: number;
  K: number;
  moves: number[];
  bMove: number;
  armMoves: Record<string, number>;
  returns: Record<string, number[]>;
  differingArms: string[];
  elapsedMs: number;
}
interface SelectionManifest {
  decisions: Decision[];
  decisionsSha256: string;
  plan: { sha256: string };
  counts: Record<Band, number>;
}

const snapOf = (s: CompactState): Snap => ({
  cols: Array.from(s.cols),
  deck: Array.from(s.deck.subarray(0, 10)),
  n: s.n,
  holds: s.holds,
  holdsUsed: s.holdsUsed,
  busts: s.busts,
  streak: s.streak,
  score: s.score,
});
const stateHash = (s: CompactState) =>
  jsonHash({ cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score });
function loadSnap(x: Snap): CompactState {
  const s = createCompactState(4);
  s.cols.set(x.cols);
  s.deck.set(x.deck);
  s.n = x.n;
  s.holds = x.holds;
  s.holdsUsed = x.holdsUsed;
  s.busts = x.busts;
  s.streak = x.streak;
  s.score = x.score;
  return s;
}
/** The production move list: dominated STAYs pruned, and the immediate-busting moves dropped when a safe one exists. */
function productionMoves(s: CompactState, card: number): number[] {
  const buf = new Int32Array(64);
  let k = enumerateMoves(s, card, 3, cr, buf);
  let safe = 0;
  for (let i = 0; i < k; i++) {
    const m = buf[i]!;
    const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    if (!(cr.table.flags[code * RANK_STRIDE + card]! & F_BUST)) safe++;
  }
  if (safe !== 0 && safe !== k) {
    let j = 0;
    for (let i = 0; i < k; i++) {
      const m = buf[i]!;
      const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
      if (!(cr.table.flags[code * RANK_STRIDE + card]! & F_BUST)) buf[j++] = m;
    }
    k = j;
  }
  return Array.from(buf.subarray(0, k));
}
function valuesOf(
  search: SearchV2,
  s: CompactState,
  card: number,
  moves: number[],
  cfg: SearchConfig,
): { values: number[]; depth: number; nodes: number; stoppedBy: string | null; exact: boolean; expanded: number } {
  const before = search.endgameStats.expanded;
  if (s.n + 1 <= (cfg.endgame?.maxCards ?? 0)) {
    const ex = search.solveEndgame(s, card, moves, Infinity);
    if (ex) return { values: Array.from(ex, (v) => v - s.score), depth: 99, nodes: 0, stoppedBy: null, exact: true, expanded: search.endgameStats.expanded - before };
  }
  const res = search.search(s, card, moves, Infinity);
  return {
    values: Array.from(res.values),
    depth: res.telemetry.depth,
    nodes: res.telemetry.nodes,
    stoppedBy: res.telemetry.stoppedBy ?? null,
    exact: res.telemetry.exact,
    expanded: search.endgameStats.expanded - before,
  };
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
const qtl = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo]! + (s[Math.min(s.length - 1, lo + 1)]! - s[lo]!) * (i - lo);
};

// ---------------------------------------------------------------------------------------------------------------------
// select
// ---------------------------------------------------------------------------------------------------------------------
function phaseSelect(): void {
  mkdirSync(`${S1}/search`, { recursive: true });
  const path = `${S1}/decisions.json`;
  if (existsSync(path)) {
    log('select: decisions already frozen, skipped');
    return;
  }
  const counts: Record<Band, number> = { early: 0, middle: 0, late: 0, endgame: 0 };
  const decisions: Decision[] = [];
  const bSearch = createSearchV2(vm, cr, OPTIMAL_SIM_SEARCH);
  const started = performance.now();
  const full = () => BANDS.every((b) => counts[b.name] >= DECISION_TARGET);
  for (let game = 0; game < GAMES_MAX; game++) {
    if (game === 400 && full()) break;
    const order = shuffledDeckIndices(createRng(deriveSeed(SRC_SEED, game)), GAME_RULES);
    const s = createCompactState(4);
    for (let r = 0; r < 10; r++) {
      s.deck[r] = GAME_RULES.deckComposition[r]!;
      s.n += s.deck[r]!;
    }
    s.holds = GAME_RULES.maxHolds;
    for (let i = 0; i <= BANDS[BANDS.length - 1]!.index; i++) {
      const card = order[i]!;
      s.deck[card]!--;
      s.n--;
      const band = BANDS.find((b) => b.index === i);
      const snap = band && counts[band.name] < DECISION_TARGET ? snapOf(s) : null;
      const mv = bSearch.chooseForSimulation(s, card);
      if (band && snap) {
        counts[band.name]++;
        decisions.push({ id: decisions.length, band: band.name, game, cardIndex: i, remaining: s.n, card, snap, bMove: mv, stateSha: stateHash(s) });
      }
      compactApply(s, card, moveHold(mv), moveTarget(mv), cr);
      if (STEP.gameOver || full()) break;
    }
    if (full()) break;
  }
  if (decisions.length !== DECISION_TARGET * BANDS.length) throw new Error(`selection produced ${decisions.length} decisions, expected ${DECISION_TARGET * BANDS.length}`);
  for (let i = 0; i < decisions.length; i++) if (decisions[i]!.id !== i) throw new Error('decision id mismatch');
  const manifest = {
    schema: 'maze-worker5-stage1-selection/1',
    plan: { path: PLAN, commit: PLAN_COMMIT, sha256: normHash(PLAN) },
    model: MODEL,
    rulesVersion: rulesVersion(GAME_RULES),
    hashes: Object.fromEntries(
      [SRC_DECKS, 'src/engine/strategyEngineV2.ts', 'src/engine/compactGame.ts', 'src/engine/valueModel.ts', 'maze/src/labels.ts', 'src/strategies/generated/maze-lin-v1c.ts', 'package-lock.json'].map((p) => [p, normHash(p)]),
    ),
    sourceSeed: SRC_SEED,
    sourceDecks: JSON.parse(readFileSync(SRC_DECKS, 'utf8')).setHash,
    decisionTarget: DECISION_TARGET,
    bands: BANDS,
    gamesScanned: Math.max(...decisions.map((d) => d.game)) + 1,
    counts,
    decisionsSha256: jsonHash(decisions),
    selectMs: performance.now() - started,
    decisions,
  };
  atomic(path, manifest);
  log(`select: ${decisions.length} decisions (${BANDS.map((b) => `${b.name} ${counts[b.name]}`).join(', ')}) in ${Math.round(manifest.selectMs / 1000)}s`);
}

// ---------------------------------------------------------------------------------------------------------------------
// search
// ---------------------------------------------------------------------------------------------------------------------
function readDecisions(): SelectionManifest {
  const path = `${S1}/decisions.json`;
  if (!existsSync(path)) throw new Error('run --phase select first');
  const m = JSON.parse(readFileSync(path, 'utf8')) as SelectionManifest;
  if (jsonHash(m.decisions) !== m.decisionsSha256) throw new Error('decisions.json hash mismatch');
  if (m.plan.sha256 !== normHash(PLAN)) throw new Error('plan changed since decisions were frozen');
  return m;
}
const searchPath = (band: 'main' | 'endgame', arm: string, id: number) => `${S1}/search/${band}-${arm}-${String(id).padStart(4, '0')}.json`;
const mainCfg = (arm: MainArm): SearchConfig => {
  if (arm === 'B') return { ...OPTIMAL_SIM_SEARCH };
  if (arm === 'D2') return { ...OPTIMAL_SIM_SEARCH, nodeBudget: 16_000 };
  if (arm === 'D4') return { ...OPTIMAL_SIM_SEARCH, nodeBudget: 32_000 };
  return { ...OPTIMAL_SIM_SEARCH, nodeBudget: 4_000, lateBoost: { cards: 18, factor: 4 } };
};
const endCfg = (arm: EndArm): SearchConfig => {
  const states = arm === 'B' ? 40_000 : arm === 'E160' ? 160_000 : 2_500_000;
  return { ...OPTIMAL_SIM_SEARCH, endgame: { ...OPTIMAL_SIM_SEARCH.endgame!, maxExpanded: states } };
};
function record(d: Decision, arm: string, r: ReturnType<typeof valuesOf>, moves: number[], chosen: number): SearchRec {
  const sorted = [...r.values].sort((a, b) => b - a);
  return {
    id: d.id,
    band: d.band,
    arm,
    stateSha: d.stateSha,
    card: d.card,
    moves,
    values: r.values.map((v) => (Number.isFinite(v) ? v : null)),
    chosen,
    best: sorted[0] ?? null,
    second: sorted[1] ?? null,
    gap: sorted.length > 1 ? sorted[0]! - sorted[1]! : null,
    close: sorted.length > 1 ? sorted[0]! - sorted[1]! <= 100 : false,
    depth: r.depth,
    nodes: r.nodes,
    stoppedBy: r.stoppedBy,
    exact: r.exact,
    endgameExpanded: r.expanded,
    ms: 0,
  };
}

function phaseSearch(bandArg: string, armArg: string | undefined): void {
  const { decisions } = readDecisions();
  mkdirSync(`${S1}/search`, { recursive: true });
  const started = performance.now();
  if (bandArg === 'main') {
    const searchers = Object.fromEntries(MAIN_ARMS.map((a) => [a, createSearchV2(vm, cr, mainCfg(a))])) as Record<MainArm, SearchV2>;
    const main = decisions.filter((d) => d.band !== 'endgame');
    for (const d of main) {
      const s = loadSnap(d.snap);
      if (stateHash(s) !== d.stateSha) throw new Error(`state hash mismatch ${d.id}`);
      const moves = productionMoves(s, d.card);
      if (!moves.includes(d.bMove)) throw new Error(`B move ${d.bMove} not in the production list at decision ${d.id}`);
      for (const arm of MAIN_ARMS) {
        const p = searchPath('main', arm, d.id);
        if (existsSync(p)) continue;
        const t0 = performance.now();
        const r = valuesOf(searchers[arm], s, d.card, moves, mainCfg(arm));
        const chosen = moves[searchers[arm].pickBest(s, d.card, moves, r.values)]!;
        if (arm === 'B' && chosen !== d.bMove) throw new Error(`arm B chose ${chosen} but B's policy chose ${d.bMove} at decision ${d.id}`);
        const rec = record(d, arm, r, moves, chosen);
        rec.ms = performance.now() - t0;
        atomic(p, rec);
      }
      if (performance.now() - started > SEARCH_CAP_MS) {
        log(`search main: cap reached at decision ${d.id}`);
        break;
      }
    }
    log(`search main: ${MAIN_ARMS.map((a) => `${a} ${main.filter((d) => existsSync(searchPath('main', a, d.id))).length}`).join(' · ')} of ${main.length} · ${Math.round((performance.now() - started) / 1000)}s`);
    return;
  }
  if (bandArg !== 'endgame' || !armArg) throw new Error('endgame search needs --band endgame --arm B|E160|E2.5M');
  const arm = armArg as EndArm;
  if (!END_ARMS.includes(arm)) throw new Error(`unknown endgame arm ${arm}`);
  const search = createSearchV2(vm, cr, endCfg(arm));
  const end = decisions.filter((d) => d.band === 'endgame');
  for (const d of end) {
    const p = searchPath('endgame', arm, d.id);
    if (existsSync(p)) continue;
    const s = loadSnap(d.snap);
    if (stateHash(s) !== d.stateSha) throw new Error(`state hash mismatch ${d.id}`);
    const moves = productionMoves(s, d.card);
    const t0 = performance.now();
    const r = valuesOf(search, s, d.card, moves, endCfg(arm));
    const chosen = moves[search.pickBest(s, d.card, moves, r.values)]!;
    const rec = record(d, arm, r, moves, chosen);
    rec.ms = performance.now() - t0;
    rec.matchesSelectionPolicy = chosen === d.bMove;
    atomic(p, rec);
    log(`search endgame ${arm}: decision ${d.id} exact=${r.exact} expanded=${r.expanded} ${Math.round(rec.ms)}ms`);
    if (performance.now() - started > SEARCH_CAP_MS) {
      log(`search endgame ${arm}: cap reached at decision ${d.id}`);
      break;
    }
  }
  log(`search endgame ${arm}: ${end.filter((d) => existsSync(searchPath('endgame', arm, d.id))).length}/${end.length} · ${Math.round((performance.now() - started) / 1000)}s`);
}

// ---------------------------------------------------------------------------------------------------------------------
// value (CRN, sequential precision blocks)
// ---------------------------------------------------------------------------------------------------------------------
const readSearch = (band: 'main' | 'endgame', arm: string, id: number): SearchRec | null => {
  const p = searchPath(band, arm, id);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as SearchRec) : null;
};
const valuePath = (stream: 'A' | 'B', id: number) => (stream === 'A' ? `${S1}/value/d-${String(id).padStart(4, '0')}.json` : `${S1}/value-recheck/d-${String(id).padStart(4, '0')}.json`);

function futureFrom(deck: Int32Array, rng: () => number): Uint8Array {
  let count = 0;
  for (let r = 0; r < 10; r++) count += deck[r]!;
  const out = new Uint8Array(count);
  let q = 0;
  for (let r = 0; r < 10; r++) for (let c = 0; c < deck[r]!; c++) out[q++] = r;
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = out[i]!;
    out[i] = out[j]!;
    out[j] = t;
  }
  return out;
}
/** Append `n` futures (indices fromK … fromK+n−1) to every move's return row; state is left untouched. */
function playBlock(state: CompactState, card: number, moves: number[], returns: number[][], fromK: number, n: number, rng: () => number, policy: ContPolicy): void {
  const w = createCompactState(4);
  for (let k = fromK; k < fromK + n; k++) {
    const future = futureFrom(state.deck, rng);
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi]!;
      policy.reset();
      copyCompact(state, w);
      const start = w.score;
      compactApply(w, card, moveHold(m), moveTarget(m), cr);
      if (!STEP.gameOver) {
        for (let j = 0; j < future.length; j++) {
          const c = future[j]!;
          w.deck[c]!--;
          w.n--;
          const mv = policy.search.chooseForSimulation(w, c);
          compactApply(w, c, moveHold(mv), moveTarget(mv), cr);
          if (STEP.gameOver) break;
        }
      }
      returns[mi]![k] = w.score - start;
    }
  }
}
const diffRow = (ret: Record<string, number[]>, a: number, b: number, K: number) => {
  const ra = ret[String(a)];
  const rb = ret[String(b)];
  if (!ra || !rb) return null;
  const d: number[] = [];
  for (let k = 0; k < K; k++) d.push(ra[k]! - rb[k]!);
  return d;
};

function phaseValue(shardArg: string | undefined, shardsArg: string | undefined): void {
  const { decisions } = readDecisions();
  mkdirSync(`${S1}/value`, { recursive: true });
  const shard = Number(shardArg ?? '0');
  const shards = Number(shardsArg ?? '1');
  if (!(shards >= 1 && shards <= 4) || shard < 0 || shard >= shards) throw new Error('bad shard');
  const policy: ContPolicy = makeContPolicy(vm, cr, 800);
  let measured = 0;
  if (existsSync(`${S1}/value`)) for (const f of readdirSync(`${S1}/value`).filter((x) => x.endsWith('.json'))) measured += (JSON.parse(readFileSync(`${S1}/value/${f}`, 'utf8')) as ValueRec).elapsedMs;
  const started = performance.now();
  for (const d of decisions) {
    if (d.id % shards !== shard) continue;
    const p = valuePath('A', d.id);
    if (existsSync(p)) continue;
    if (d.band !== 'endgame') {
      const b = readSearch('main', 'B', d.id);
      if (!b) continue;
      const armMoves: Record<string, number> = {};
      for (const arm of ['D2', 'D4', 'R'] as const) {
        const r = readSearch('main', arm, d.id);
        if (r && r.chosen !== b.chosen) armMoves[arm] = r.chosen;
      }
      const differingArms = Object.keys(armMoves);
      if (!differingArms.length) continue;
      if (measured > VALUE_CAP_MS) {
        log(`value: global cap reached before decision ${d.id}`);
        break;
      }
      const s = loadSnap(d.snap);
      const moves = productionMoves(s, d.card);
      const bIdx = moves.indexOf(d.bMove);
      if (bIdx < 0) throw new Error(`B move missing from the production list at ${d.id}`);
      const returns: number[][] = moves.map(() => []);
      const rng = createRng(deriveSeed(VALUE_SEED_A, d.id));
      const t0 = performance.now();
      let K = 0;
      for (;;) {
        playBlock(s, d.card, moves, returns, K, VALUE_BLOCK, rng, policy);
        K += VALUE_BLOCK;
        const rows = differingArms
          .map((a) => ({ i: moves.indexOf(armMoves[a]!), a }))
          .filter((x) => x.i >= 0)
          .map((x) => {
            const dd = diffRow(Object.fromEntries(moves.map((m, i) => [String(m), returns[i]!])), moves[x.i]!, d.bMove, K)!;
            return 1.96 * (sd(dd) / Math.sqrt(K));
          });
        if (K >= VALUE_MAX_K || Math.max(...rows) <= VALUE_HALF_WIDTH) break;
      }
      const ret = Object.fromEntries(moves.map((m, i) => [String(m), returns[i]!.slice(0, K)]));
      const rec: ValueRec = { id: d.id, band: d.band, game: d.game, stream: 'A', seed: deriveSeed(VALUE_SEED_A, d.id), K, moves, bMove: d.bMove, armMoves, returns: ret, differingArms, elapsedMs: performance.now() - t0 };
      atomic(p, rec);
      measured += rec.elapsedMs;
      log(`value: d${d.id} ${d.band} K=${K} ${Math.round(rec.elapsedMs)}ms ${differingArms.join(',')} · measured ${Math.round(measured / 1000)}s`);
      continue;
    }
    // endgame: only when the largest budget did NOT complete and the larger budget changed the move (plan §2.3)
    const b = readSearch('endgame', 'B', d.id);
    const big = readSearch('endgame', 'E2.5M', d.id);
    if (!b || !big || big.exact || big.chosen === b.chosen) continue;
    const s = loadSnap(d.snap);
    const moves = big.moves;
    const returns: number[][] = moves.map(() => []);
    const rng = createRng(deriveSeed(VALUE_SEED_A, d.id));
    const t0 = performance.now();
    playBlock(s, d.card, moves, returns, 0, END_ROLLOUT_K, rng, policy);
    const rec: ValueRec = {
      id: d.id,
      band: d.band,
      game: d.game,
      stream: 'A',
      seed: deriveSeed(VALUE_SEED_A, d.id),
      K: END_ROLLOUT_K,
      moves,
      bMove: b.chosen,
      armMoves: { 'E2.5M': big.chosen },
      returns: Object.fromEntries(moves.map((m, i) => [String(m), returns[i]!])),
      differingArms: ['E2.5M'],
      elapsedMs: performance.now() - t0,
    };
    atomic(p, rec);
    measured += rec.elapsedMs;
    log(`value endgame: d${d.id} K=${END_ROLLOUT_K} ${Math.round(rec.elapsedMs)}ms`);
  }
  log(`value shard ${shard}/${shards}: done · measured ${Math.round(measured / 1000)}s of ${VALUE_CAP_MS / 1000}s · walked ${Math.round((performance.now() - started) / 1000)}s`);
}

function phaseRecheck(): void {
  const { decisions } = readDecisions();
  mkdirSync(`${S1}/value-recheck`, { recursive: true });
  const summaryPath = `${S1}/summary.json`;
  if (!existsSync(summaryPath)) throw new Error('run --phase summary first (it writes the flagged decisions)');
  const summary = JSON.parse(readFileSync(summaryPath, 'utf8')) as { flags: { id: number; arms: string[] }[] };
  const policy = makeContPolicy(vm, cr, 800);
  for (const flag of summary.flags) {
    const p = valuePath('B', flag.id);
    if (existsSync(p)) continue;
    const a = JSON.parse(readFileSync(valuePath('A', flag.id), 'utf8')) as ValueRec;
    const d = decisions[flag.id]!;
    const s = loadSnap(d.snap);
    const returns: number[][] = a.moves.map(() => []);
    const rng = createRng(deriveSeed(VALUE_SEED_B, flag.id));
    playBlock(s, d.card, a.moves, returns, 0, a.K, rng, policy);
    const rec: ValueRec = { ...a, stream: 'B', seed: deriveSeed(VALUE_SEED_B, flag.id), returns: Object.fromEntries(a.moves.map((m, i) => [String(m), returns[i]!])), differingArms: flag.arms };
    atomic(p, rec);
    log(`recheck: d${flag.id} K=${a.K} ${flag.arms.join(',')}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------------------------------------------------
interface Row { id: number; game: number; band: Band; delta: number }
function phaseSummary(): void {
  const sel = readDecisions();
  const decisions = sel.decisions;
  const search = new Map<string, SearchRec>();
  for (const f of readdirSync(`${S1}/search`).filter((x) => x.endsWith('.json'))) {
    const r = JSON.parse(readFileSync(`${S1}/search/${f}`, 'utf8')) as SearchRec;
    search.set(`${r.id}:${r.arm}`, r);
  }
  const main = decisions.filter((d) => d.band !== 'endgame');
  const end = decisions.filter((d) => d.band === 'endgame');
  const bRec = (d: Decision) => search.get(`${d.id}:B`) ?? null;
  const closeOf = (d: Decision) => bRec(d)?.close ?? false;
  const rate = (arm: string, list: Decision[]) => {
    const withArm = list.filter((d) => search.has(`${d.id}:${arm}`));
    const changed = withArm.filter((d) => search.get(`${d.id}:${arm}`)!.chosen !== bRec(d)!.chosen).length;
    return { n: withArm.length, changed, rate: withArm.length ? changed / withArm.length : 0 };
  };
  const disagreement: Record<string, unknown> = {};
  for (const arm of ['D2', 'D4', 'R'] as const) {
    disagreement[arm] = {
      all: rate(arm, main),
      byBand: Object.fromEntries(['early', 'middle', 'late'].map((b) => [b, rate(arm, main.filter((d) => d.band === b))])),
      close: rate(arm, main.filter(closeOf)),
      ordinary: rate(arm, main.filter((d) => !closeOf(d))),
    };
  }
  const endgame: Record<string, unknown> = {};
  for (const arm of END_ARMS) {
    const withArm = end.filter((d) => search.has(`${d.id}:${arm}`));
    const exact = withArm.filter((d) => search.get(`${d.id}:${arm}`)!.exact).length;
    const changed = withArm.filter((d) => search.get(`${d.id}:${arm}`)!.chosen !== search.get(`${d.id}:B`)!.chosen).length;
    const matchesSelection = withArm.filter((d) => search.get(`${d.id}:${arm}`)!.matchesSelectionPolicy === true).length;
    const expanded = withArm.map((d) => search.get(`${d.id}:${arm}`)!.endgameExpanded);
    const ms = withArm.map((d) => search.get(`${d.id}:${arm}`)!.ms);
    endgame[arm] = {
      n: withArm.length,
      exact,
      exactRate: withArm.length ? exact / withArm.length : 0,
      changedVsB: changed,
      changedRate: withArm.length ? changed / withArm.length : 0,
      matchesSelectionPolicy: matchesSelection,
      matchesSelectionRate: withArm.length ? matchesSelection / withArm.length : 0,
      expanded: { mean: mean(expanded), p50: qtl(expanded, 0.5), max: Math.max(...expanded) },
      ms: { mean: mean(ms), p95: qtl(ms, 0.95), max: Math.max(...ms) },
    };
  }
  const exactMargins: number[] = [];
  for (const d of end) {
    const big = search.get(`${d.id}:E2.5M`);
    const b = search.get(`${d.id}:B`);
    if (!big || !b || !big.exact) continue;
    const bi = big.moves.indexOf(b.chosen);
    const ei = big.moves.indexOf(big.chosen);
    if (bi < 0 || ei < 0) continue;
    const bv = big.values[bi];
    const ev = big.values[ei];
    if (bv !== null && ev !== null) exactMargins.push(ev - bv);
  }
  const bootSimple = (xs: number[]) => {
    const rng = createRng(BOOT_SEED);
    const out: number[] = [];
    for (let b = 0; b < BOOT_REPS; b++) {
      let s = 0;
      for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rng() * xs.length)]!;
      out.push(s / xs.length);
    }
    return [qtl(out, 0.025), qtl(out, 0.975)] as [number, number];
  };
  // ---- valued decisions ----
  const vals: ValueRec[] = [];
  if (existsSync(`${S1}/value`)) for (const f of readdirSync(`${S1}/value`).filter((x) => x.endsWith('.json'))) vals.push(JSON.parse(readFileSync(`${S1}/value/${f}`, 'utf8')) as ValueRec);
  const checks: ValueRec[] = [];
  if (existsSync(`${S1}/value-recheck`)) for (const f of readdirSync(`${S1}/value-recheck`).filter((x) => x.endsWith('.json'))) checks.push(JSON.parse(readFileSync(`${S1}/value-recheck/${f}`, 'utf8')) as ValueRec);
  const deltaRows = (stream: ValueRec[], arm: string, opts: { maxK?: number; band?: Band } = {}): Row[] => {
    const rows: Row[] = [];
    for (const v of stream) {
      if (!v.differingArms.includes(arm)) continue;
      if (opts.band && v.band !== opts.band) continue;
      const a = v.armMoves[arm];
      if (a === undefined) continue;
      const K = opts.maxK ? Math.min(opts.maxK, v.K) : v.K;
      const d = diffRow(v.returns, a, v.bMove, K);
      if (!d) continue;
      rows.push({ id: v.id, game: v.game, band: v.band, delta: mean(d) });
    }
    return rows;
  };
  const clusterCi = (rows: Row[]) => {
    const games = [...new Set(rows.map((r) => r.game))].sort((a, b) => a - b);
    const rng = createRng(BOOT_SEED);
    const means: number[] = [];
    const byGame = new Map<number, Row[]>();
    for (const r of rows) {
      const a = byGame.get(r.game) ?? [];
      a.push(r);
      byGame.set(r.game, a);
    }
    for (let b = 0; b < BOOT_REPS; b++) {
      let s = 0;
      let n = 0;
      for (let i = 0; i < games.length; i++) {
        const g = games[Math.floor(rng() * games.length)]!;
        for (const r of byGame.get(g) ?? []) {
          s += r.delta;
          n++;
        }
      }
      means.push(n ? s / n : 0);
    }
    return {
      decisions: rows.length,
      games: games.length,
      mean: mean(rows.map((r) => r.delta)),
      ci: [qtl(means, 0.025), qtl(means, 0.975)] as [number, number],
      pOneSided: means.filter((m) => m <= 0).length / means.length,
      positiveShare: rows.filter((r) => r.delta > 0).length / Math.max(1, rows.length),
      median: qtl(rows.map((r) => r.delta), 0.5),
    };
  };
  // per-decision flags (apparent corrections) and the recheck rows
  const flags: { id: number; arms: string[] }[] = [];
  for (const v of vals) {
    const arms = (['D2', 'D4', 'R'] as const).filter((a) => {
      const mv = v.armMoves[a];
      if (mv === undefined) return false;
      const d = diffRow(v.returns, mv, v.bMove, v.K);
      if (!d) return false;
      return mean(d) >= FLAG_DELTA && 1.96 * (sd(d) / Math.sqrt(v.K)) < mean(d);
    });
    if (arms.length) flags.push({ id: v.id, arms });
  }
  flags.sort((a, b) => a.id - b.id);
  const value: Record<string, unknown> = {};
  for (const arm of ['D2', 'D4', 'R'] as const) {
    const a = clusterCi(deltaRows(vals, arm));
    const first8 = clusterCi(deltaRows(vals, arm, { maxK: 8 }));
    const late = clusterCi(deltaRows(vals, arm, { band: 'late' }));
    const bRows = deltaRows(checks, arm);
    const b = bRows.length ? clusterCi(bRows) : null;
    value[arm] = { streamA: a, first8, lateBand: late, streamB: b, flaggedDecisions: flags.filter((f) => f.arms.includes(arm)).length };
  }
  const ps = (['D2', 'D4', 'R'] as const).map((a) => ({ a, p: (value[a] as { streamA: { pOneSided: number } }).streamA.pOneSided })).sort((x, y) => x.p - y.p);
  const holm: Record<string, number> = {};
  ps.forEach((x, i) => { holm[x.a] = Math.min(1, x.p * (ps.length - i)); });
  for (const arm of ['D2', 'D4', 'R'] as const) {
    const v = value[arm] as { streamA: { mean: number; ci: [number, number]; decisions: number }; streamB: { mean: number; ci: [number, number] } | null };
    const confirmed = v.streamB !== null && v.streamB.mean > 0 && v.streamB.ci[0] > 0;
    Object.assign(value[arm] as object, { holmP: holm[arm], confirmed });
  }
  const endValues = vals.filter((v) => v.band === 'endgame');
  const endRollout = endValues.length
    ? {
        n: endValues.length,
        rows: endValues.map((v) => {
          const a = v.armMoves['E2.5M'];
          const d = a === undefined ? null : diffRow(v.returns, a, v.bMove, v.K);
          return { id: v.id, k: v.K, delta: d ? mean(d) : null };
        }),
      }
    : null;
  // ---- search cost ----
  const searchMs: Record<string, unknown> = {};
  const nodesUsed: Record<string, unknown> = {};
  for (const arm of MAIN_ARMS) {
    searchMs[arm] = Object.fromEntries(
      (['early', 'middle', 'late'] as Band[]).map((b) => {
        const xs = main.filter((d) => d.band === b).map((d) => search.get(`${d.id}:${arm}`)?.ms).filter((x): x is number => x !== undefined);
        return [b, { mean: xs.length ? mean(xs) : null, p95: xs.length ? qtl(xs, 0.95) : null, max: xs.length ? Math.max(...xs) : null }];
      }),
    );
    const xs = main.map((d) => search.get(`${d.id}:${arm}`)?.nodes).filter((x): x is number => x !== undefined);
    const stops = main.map((d) => String(search.get(`${d.id}:${arm}`)?.stoppedBy ?? 'missing'));
    nodesUsed[arm] = { mean: xs.length ? mean(xs) : null, p50: xs.length ? qtl(xs, 0.5) : null, byStop: Object.fromEntries([...new Set(stops)].map((s) => [s, stops.filter((x) => x === s).length])) };
  }
  // ---- verdicts (plan §2.4) ----
  const binding = (arm: 'D2' | 'D4' | 'R') => {
    const v = value[arm] as { streamA: { mean: number; ci: [number, number] }; confirmed: boolean; holmP: number };
    return rate(arm, main).rate >= 0.05 && v.streamA.mean >= 20 && v.streamA.ci[0] > 0 && v.holmP < 0.05 && v.confirmed;
  };
  const budgetBinding = binding('D2') || binding('D4');
  const allocationBinding = binding('R');
  const endgameIncomplete = (endgame.B as { exactRate: number }).exactRate < 0.95;
  const endgameMoveChange = Math.max((endgame.E160 as { changedRate: number }).changedRate, (endgame['E2.5M'] as { changedRate: number }).changedRate);
  const handoffMaterial = endgameIncomplete && endgameMoveChange >= 0.02;
  const lateV = value.D2 as { lateBand: { mean: number; ci: [number, number] } };
  const handoffLate = rate('D2', main.filter((d) => d.band === 'late')).rate >= 0.05 && (value.D2 as { confirmed: boolean }).confirmed && lateV.lateBand.mean >= 20 && lateV.lateBand.ci[0] > 0;
  const verdict = {
    budgetBinding,
    allocationBinding,
    handoffMaterial,
    handoffLate,
    endgameExactRateB: (endgame.B as { exactRate: number }).exactRate,
    endgameMoveChange,
    lateD2Rate: rate('D2', main.filter((d) => d.band === 'late')).rate,
    lateD2Value: lateV.lateBand,
  };
  const summary = {
    schema: 'maze-worker5-stage1-summary/1',
    plan: { commit: PLAN_COMMIT, sha256: normHash(PLAN) },
    decisions: decisions.length,
    counts: { total: decisions.length, main: main.length, endgame: end.length, close: main.filter(closeOf).length, ordinary: main.filter((d) => !closeOf(d)).length },
    searchConfig: { base: 'OPTIMAL_SIM_SEARCH', nodes: { B: 8000, D2: 16000, D4: 32000, R: 4000 }, lateBoostR: { cards: 18, factor: 4 }, endgameStates: { B: 40000, E160: 160000, 'E2.5M': 2500000 } },
    disagreement,
    endgame,
    exactMargins: exactMargins.length ? { n: exactMargins.length, mean: mean(exactMargins), ci: bootSimple(exactMargins), positiveShare: exactMargins.filter((x) => x > 0).length / exactMargins.length } : null,
    value,
    endgameRollout: endRollout,
    flags,
    searchMs,
    nodesUsed,
    verdict,
    valueCapMs: VALUE_CAP_MS,
    searchCapMs: SEARCH_CAP_MS,
  };
  atomic(`${S1}/summary.json`, summary);
  for (const arm of ['D2', 'D4', 'R'] as const) {
    const v = value[arm] as { streamA: { mean: number; ci: [number, number]; decisions: number; games: number }; first8: { mean: number }; lateBand: { mean: number; ci: [number, number] }; streamB: { mean: number; ci: [number, number] } | null; confirmed: boolean; holmP: number };
    log(
      `summary ${arm}: disagreement ${(rate(arm, main).rate * 100).toFixed(1)}% · Δ ${v.streamA.mean.toFixed(1)} [${v.streamA.ci[0].toFixed(1)},${v.streamA.ci[1].toFixed(1)}] n=${v.streamA.decisions}/${v.streamA.games} games · first8 ${v.first8.mean.toFixed(1)} · late ${v.lateBand.mean.toFixed(1)} [${v.lateBand.ci[0].toFixed(1)},${v.lateBand.ci[1].toFixed(1)}] · recheck ${v.streamB ? `${v.streamB.mean.toFixed(1)} [${v.streamB.ci[0].toFixed(1)},${v.streamB.ci[1].toFixed(1)}]` : '—'} · holm p ${v.holmP.toFixed(4)} · confirmed ${v.confirmed}`,
    );
  }
  log(`summary endgame: exact B ${((endgame.B as { exactRate: number }).exactRate * 100).toFixed(1)}% · change E160 ${((endgame.E160 as { changedRate: number }).changedRate * 100).toFixed(1)}% · E2.5M ${((endgame['E2.5M'] as { changedRate: number }).changedRate * 100).toFixed(1)}% · exact margins ${exactMargins.length} ${exactMargins.length ? mean(exactMargins).toFixed(1) : ''}`);
  log(`summary verdicts: ${JSON.stringify(verdict)}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// verify: re-run a systematic sample of MAIN decisions in a fresh process and require bit-identical values/moves.
// (No games were played in this study, so there are no replays to re-simulate; this is a determinism check.)
// ---------------------------------------------------------------------------------------------------------------------
function phaseVerify(): void {
  const { decisions } = readDecisions();
  const searchers = Object.fromEntries(MAIN_ARMS.map((a) => [a, createSearchV2(vm, cr, mainCfg(a))])) as Record<MainArm, SearchV2>;
  const started = performance.now();
  let checked = 0;
  const mismatches: { id: number; arm: string; field: string }[] = [];
  for (const d of decisions) {
    if (d.band === 'endgame' || d.id % 15 !== 0) continue;
    const s = loadSnap(d.snap);
    if (stateHash(s) !== d.stateSha) throw new Error(`state hash mismatch ${d.id}`);
    const moves = productionMoves(s, d.card);
    for (const arm of MAIN_ARMS) {
      const rec = readSearch('main', arm, d.id);
      if (!rec) continue;
      const r = valuesOf(searchers[arm], s, d.card, moves, mainCfg(arm));
      const chosen = moves[searchers[arm].pickBest(s, d.card, moves, r.values)]!;
      checked++;
      if (chosen !== rec.chosen) mismatches.push({ id: d.id, arm, field: 'chosen' });
      if (r.nodes !== rec.nodes) mismatches.push({ id: d.id, arm, field: 'nodes' });
      if (JSON.stringify(r.values.map((v) => (Number.isFinite(v) ? v : null))) !== JSON.stringify(rec.values)) mismatches.push({ id: d.id, arm, field: 'values' });
    }
  }
  const out = { schema: 'maze-worker5-verify/1', scope: 'every 15th main decision × 4 arms, fresh process', checked, mismatches, elapsedMs: performance.now() - started };
  atomic(`${S1}/verify.json`, out);
  log(`verify: ${checked} re-runs, ${mismatches.length} mismatches · ${Math.round(out.elapsedMs)}ms`);
  if (mismatches.length) throw new Error(`${mismatches.length} determinism mismatches`);
}

mkdirSync(`${S1}/search`, { recursive: true });
const phase = arg('phase');
if (phase === 'select') phaseSelect();
else if (phase === 'search') phaseSearch(arg('band', 'main')!, arg('arm'));
else if (phase === 'value') phaseValue(arg('shard'), arg('shards'));
else if (phase === 'recheck') phaseRecheck();
else if (phase === 'summary') phaseSummary();
else if (phase === 'verify') phaseVerify();
else throw new Error('use --phase select|search|value|recheck|summary|verify');
