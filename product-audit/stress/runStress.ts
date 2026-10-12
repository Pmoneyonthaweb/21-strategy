/**
 * CURATED STRESS-CASE RUNNER (product audit). Runs every audited engine on the awkward positions of ./positions.ts and
 * reports, per position × engine: the legal move list, the engine's root move list, the chosen move, whether it is
 * legal, whether it busts while a non-busting legal action exists (avoidable bust), the top-3 root values and their
 * spread, the decision wall time (and CPU time) and any exception. Plus, for undo mode, the undo-recovery planner on the
 * forced-bust positions and app-level checks of the game's one-step Undo (src/engine/session.ts). Separate from the
 * random-deck benchmark: a few dozen decisions, not games.
 *
 *   npx tsx product-audit/stress/runStress.ts            full run → stress-results.json + STRESS.md (this folder)
 *   npx tsx product-audit/stress/runStress.ts --check    positions, legal-move tables and the session Undo checks only
 *                                                        (no engine search; prints, writes nothing)
 *   npx tsx product-audit/stress/runStress.ts --smoke L1-last-card,S1-one-safe-no-stay [--engines optimal]
 *                                                        a few engine decisions, printed (written only with --out / --md)
 *
 * Engines (bust mode = Triumph rules GAME_RULES, exactly as scripts/engines.ts builds them for the benchmark):
 *   optimal                  Latest        optimal-8 (production)
 *   optimal@m=maze-lin-v1c   Experimental  optimal-8's search with the maze-trained leaf model
 *   optimal6                 Last Gen      HEAD's frozen copy of optimal-6
 * Undo mode (BLITZ_RULES): BLITZ_SIM_SEARCH with blitzEvaluator().model (Latest only) – as product-audit/scripts/blitzRun.ts.
 *
 * DECISION = SearchV2.chooseForSimulation, the call the Triumph benchmark makes per card (scripts → runSimulation →
 * makeChooser 'value-search'), on a searcher whose config differs from the engine's ONLY in endgame.ponderExpanded = 0:
 * chooseForSimulation pre-solves the NEXT position after choosing (the simulated idle time between two cards, up to
 * 2,000,000 solver states); that work cannot change the move and is not decision latency, so it is switched off here.
 * The undo-mode benchmark (simulateBlitzGame, no peek) decides with rootValuesForSimulation + pickBest and never ponders;
 * for configurations without a ponder-miss model (all audited ones) that is the same move as chooseForSimulation – the
 * `consistent` column checks it on every position.
 * The shared exact-endgame memo is CLEARED before every timed call (cold: no background pre-solve has happened).
 * VALUES = the body of rootValuesForSimulation (solveEndgame, else the budgeted search) on the engine's own searcher,
 * again from a cleared memo, then pickBest – which must give the same move as the decision (checked: `consistent`).
 * Inside the 12-card exact window, when the cold 40,000-state solve does not finish, a WARM re-run emulates the bust-mode
 * benchmark's between-cards pre-solve of this position (solver.stateValue on the pre-card position, ponderExpanded
 * states – once per solver instance: optimal and the maze engine share one) and decides again.
 * Before any timed call every engine decides once, untimed, on two warm-up positions (JIT), memos cleared afterwards.
 * LEGALITY is judged independently of the engine code: every (STAY?, column) pair is submitted to gameEngine.applyCard
 * on the pre-card GameState; the accepted ones are the legal moves, with their bust / score outcome. The compact model's
 * outcome of each legal move is cross-checked against it.
 */
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus } from 'node:os';
import type { CardMove, Rank, Recommendation } from '../../src/types/game';
import { GAME_RULES, type GameRules } from '../../src/config/gameRules';
import { BLITZ_EXTENSION, BLITZ_RULES } from '../../src/config/blitzRules';
import { BLITZ_ENGINE, BLITZ_SIM_SEARCH, blitzEvaluator, undoReplaceCostPoints } from '../../src/config/blitzEngine';
import { engineSpec } from '../../scripts/engines';
import { createSearchV2, type SearchConfig, type SearchV2 } from '../../src/engine/strategyEngineV2';
import { loadValueModel, type ValueModelData } from '../../src/engine/valueModel';
import { STEP, compactApply, copyCompact, createCompactState, encodeMove, getCompactRules, moveHold, moveTarget, type CompactRules, type CompactState } from '../../src/engine/compactGame';
import type { EndgameSolver } from '../../src/engine/endgameSolver';
import { applyCard } from '../../src/engine/gameEngine';
import { F_BUST, F_CLEARS, RANK_STRIDE } from '../../src/engine/columnTable';
import { rankIndex } from '../../src/engine/cards';
import { placementReversible, planUndoRecovery } from '../../src/engine/blitzPlanning';
import { createSession, enterCard, gameUndo, gameUndoTarget, setKnownNext, undo, type Recommender, type SessionState } from '../../src/engine/session';
import { nonBustingActionExists } from '../../src/engine/simulator';
import { CATEGORY_LABELS, POSITIONS, buildPosition, countsLabel, moveLabel, type BuiltPosition, type Category, type Mode } from './positions';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (k: string) => argv.includes(`--${k}`);
const arg = (k: string) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const now = () => performance.now();
/** CPU time of THIS thread (ms) – unlike process.cpuUsage it excludes the JIT / GC helper threads. */
const cpuMs = () => {
  const c = process.threadCpuUsage();
  return (c.user + c.system) / 1000;
};
const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

// ---------------------------------------------------------------------------------------------------------------------
// Engines
// ---------------------------------------------------------------------------------------------------------------------

interface Engine {
  readonly key: string;
  readonly tier: string;
  readonly mode: Mode;
  readonly label: string;
  readonly model: string;
  readonly searchSha256: string;
  readonly cr: CompactRules;
  /** The engine exactly as benchmarked (values + pickBest). */
  readonly searcher: SearchV2;
  /** Same config, endgame.ponderExpanded = 0 (the decision call; see header). */
  readonly decider: SearchV2;
  /** The shared exact-endgame solver both searchers use (null: no exact endgame). */
  readonly solver: EndgameSolver | null;
  readonly ponderExpanded: number;
  /** Whether the benchmark of this mode pre-solves between cards (bust mode: chooseForSimulation; undo mode: never). */
  readonly ponders: boolean;
}

function sha(search: SearchConfig): string {
  return createHash('sha256').update(JSON.stringify(search, (_k, v) => (v === Infinity ? 'Infinity' : v))).digest('hex');
}

function solverOf(s: SearchV2): EndgameSolver | null {
  return (s as unknown as { endgameSolver: EndgameSolver | null }).endgameSolver;
}

function makeEngine(key: string, tier: string, mode: Mode, label: string, model: ValueModelData, search: SearchConfig, rules: GameRules, ponders: boolean): Engine {
  const cr = getCompactRules(rules);
  const vm = loadValueModel(model);
  const searcher = createSearchV2(vm, cr, search);
  const quiet: SearchConfig = search.endgame ? { ...search, endgame: { ...search.endgame, ponderExpanded: 0 } } : search;
  const decider = createSearchV2(vm, cr, quiet);
  const solver = solverOf(searcher);
  if (solver !== solverOf(decider)) throw new Error(`${key}: the decision searcher does not share the engine's endgame solver`);
  return { key, tier, mode, label, model: model.name, searchSha256: sha(search), cr, searcher, decider, solver, ponderExpanded: search.endgame?.ponderExpanded ?? 0, ponders };
}

function triumphEngine(key: string, tier: string): Engine {
  const spec = engineSpec(key);
  if (spec.policy !== 'value-search' || !spec.model || !spec.search) throw new Error(`${key} is not a value-search engine`);
  return makeEngine(key, tier, 'bust', spec.label, spec.model, spec.search, spec.policyRules ?? GAME_RULES, true);
}

function blitzEngine(): Engine {
  const ev = blitzEvaluator();
  return makeEngine(BLITZ_ENGINE.id, 'Latest (undo mode)', 'undo', `${BLITZ_ENGINE.label} – BLITZ_SIM_SEARCH + ${ev.model.name} (${ev.status})`, ev.model, BLITZ_SIM_SEARCH, BLITZ_RULES, false);
}

// ---------------------------------------------------------------------------------------------------------------------
// Independent legal-move table (gameEngine.applyCard) + compact cross-check
// ---------------------------------------------------------------------------------------------------------------------

interface LegalMove {
  readonly label: string;
  readonly move: CardMove;
  readonly bust: boolean;
  readonly clears: boolean;
  /** Score change of the move (hand + streak bonus + terminal award). */
  readonly points: number;
  readonly gameOver: boolean;
}

interface LegalTable {
  readonly legal: LegalMove[];
  /** Candidate (STAY?, column) pairs the game engine refused, with its error code. */
  readonly refused: { label: string; code: string }[];
  readonly nonBustingExists: boolean;
  /** Compact-model outcomes that differ from gameEngine's (should be empty). */
  readonly mismatches: string[];
}

function toCardMove(code: number): CardMove {
  const h = moveHold(code);
  const t = moveTarget(code);
  return h < 0 ? { type: 'PLAY', column: t } : { type: 'HOLD_AND_PLAY', holdColumn: h, column: t };
}

function copyOf(s: CompactState): CompactState {
  const d = createCompactState(s.cols.length);
  copyCompact(s, d);
  return d;
}

function legalTable(pos: BuiltPosition): LegalTable {
  const { game, rules } = pos;
  const card = pos.spec.card;
  const nc = rules.columnCount;
  const cands: CardMove[] = [];
  for (let c = 0; c < nc; c++) cands.push({ type: 'PLAY', column: c });
  for (let h = 0; h < nc; h++) for (let c = 0; c < nc; c++) cands.push({ type: 'HOLD_AND_PLAY', holdColumn: h, column: c });
  const legal: LegalMove[] = [];
  const refused: { label: string; code: string }[] = [];
  const mismatches: string[] = [];
  const cr = getCompactRules(rules);
  const r = rankIndex(card);
  for (const mv of cands) {
    const res = applyCard(game, card, mv, {}, rules);
    if (!res.ok) {
      refused.push({ label: moveLabel(mv), code: res.error.code });
      continue;
    }
    const lm: LegalMove = {
      label: moveLabel(mv),
      move: mv,
      bust: res.events.some((e) => e.type === 'BUST'),
      clears: res.events.some((e) => e.type === 'SCORE'),
      points: res.state.currentScore - game.currentScore,
      gameOver: res.state.gameOver,
    };
    legal.push(lm);
    const s = copyOf(pos.compact);
    const hold = mv.type === 'HOLD_AND_PLAY' ? mv.holdColumn : -1;
    compactApply(s, r, hold, mv.column, cr);
    if (STEP.bust !== lm.bust || STEP.points !== lm.points || STEP.gameOver !== lm.gameOver) {
      mismatches.push(`${lm.label}: gameEngine bust=${lm.bust} points=${lm.points} over=${lm.gameOver}; compact bust=${STEP.bust} points=${STEP.points} over=${STEP.gameOver}`);
    }
  }
  const nonBustingExists = legal.some((m) => !m.bust);
  if (nonBustingExists !== nonBustingActionExists(pos.compact, r, cr)) mismatches.push(`nonBustingActionExists disagrees (gameEngine: ${nonBustingExists})`);
  return { legal, refused, nonBustingExists, mismatches };
}

// ---------------------------------------------------------------------------------------------------------------------
// One engine on one position
// ---------------------------------------------------------------------------------------------------------------------

interface ValuesRun {
  values: Float64Array | null;
  source: 'exact' | 'search' | 'exact-incomplete→search' | 'none';
  ms: number;
  pick: number;
  depth: number | null;
  nodes: number | null;
  tactical: boolean | null;
  closeBoost: boolean;
  easyStop: boolean;
  endgame: { attempted: boolean; solved: boolean; expanded: number; ms: number };
}

function valuesRun(e: Engine, s0: CompactState, r: number, moves: number[]): ValuesRun {
  const sr = e.searcher;
  const eg0 = { ...sr.endgameStats };
  const cb0 = sr.closeBoosts;
  const es0 = sr.easyStops;
  const s = copyOf(s0);
  const t0 = now();
  let values = sr.solveEndgame(s, r, moves, Infinity);
  let source: ValuesRun['source'] = 'exact';
  let depth: number | null = null;
  let nodes: number | null = null;
  let tactical: boolean | null = null;
  const attempted = sr.endgameStats.decisions > eg0.decisions;
  if (!values) {
    const res = sr.search(s, r, moves, Infinity, sr.cfg.nodeBudget, Infinity, -1);
    depth = res.telemetry.depth;
    nodes = res.telemetry.nodes;
    tactical = res.telemetry.tactical;
    values = res.telemetry.depth >= 1 ? res.values : null;
    source = values ? (attempted ? 'exact-incomplete→search' : 'search') : 'none';
  }
  const pick = values ? sr.pickBest(s, r, moves, values) : -1;
  const ms = now() - t0;
  return {
    values,
    source,
    ms,
    pick,
    depth,
    nodes,
    tactical,
    closeBoost: sr.closeBoosts > cb0,
    easyStop: sr.easyStops > es0,
    endgame: { attempted, solved: sr.endgameStats.solved > eg0.solved, expanded: sr.endgameStats.expanded - eg0.expanded, ms: round(sr.endgameStats.ms - eg0.ms, 2) },
  };
}

interface EngineResult {
  engine: string;
  tier: string;
  rootMoves: string[];
  chosen: string | null;
  legal: boolean | null;
  busts: boolean | null;
  avoidableBust: boolean | null;
  forcedBust: boolean | null;
  points: number | null;
  gameOver: boolean | null;
  top3: { move: string; value: number }[];
  /** best − 2nd best root value (null with a single root move). */
  spreadTop2: number | null;
  /** best − worst root value. */
  spreadAll: number | null;
  valueSource: string;
  search: { depth: number | null; nodes: number | null; tactical: boolean | null; closeBoost: boolean; easyStop: boolean } | null;
  endgame: { attempted: boolean; solved: boolean; expanded: number; ms: number } | null;
  decisionMs: number | null;
  decisionCpuMs: number | null;
  valuesMs: number | null;
  /** pickBest over the values run = the decision's move. */
  consistent: boolean | null;
  /** Root list contains a busting move although a non-busting legal action exists (safety filter not applied). */
  rootListHasAvoidableBust: boolean | null;
  warm: { ponderMs: number; ponderComplete: boolean; sharedPresolve: string | null; source: string; chosen: string | null; decisionMs: number; sameAsCold: boolean; top3: { move: string; value: number }[] } | null;
  error: string | null;
  /** Internal: the cold exact solve did not finish → a warm re-run is due (bust mode only). Not reported. */
  needsWarm?: boolean;
}

function topOf(values: Float64Array, labels: string[]): { order: number[]; top3: { move: string; value: number }[] } {
  const order = labels.map((_, i) => i).sort((a, b) => values[b]! - values[a]!);
  return { order, top3: order.slice(0, 3).map((i) => ({ move: labels[i]!, value: round(values[i]!, 1) })) };
}

function runEngine(pos: BuiltPosition, table: LegalTable, e: Engine): EngineResult {
  const r = rankIndex(pos.spec.card);
  const out: EngineResult = {
    engine: e.key,
    tier: e.tier,
    rootMoves: [],
    chosen: null,
    legal: null,
    busts: null,
    avoidableBust: null,
    forcedBust: null,
    points: null,
    gameOver: null,
    top3: [],
    spreadTop2: null,
    spreadAll: null,
    valueSource: 'none',
    search: null,
    endgame: null,
    decisionMs: null,
    decisionCpuMs: null,
    valuesMs: null,
    consistent: null,
    rootListHasAvoidableBust: null,
    warm: null,
    error: null,
  };
  const stage = { at: 'rootMoveList' };
  try {
    const buf = new Int32Array(64);
    const k = e.searcher.rootMoveList(copyOf(pos.compact), r, buf);
    const moves = Array.from(buf.subarray(0, k));
    const labels = moves.map((m) => moveLabel(toCardMove(m)));
    out.rootMoves = labels;
    const byLabel = new Map(table.legal.map((m) => [m.label, m]));
    out.rootListHasAvoidableBust = table.nonBustingExists && labels.some((l) => byLabel.get(l)?.bust === true);
    // --- the decision (timed, cold memo) ---
    stage.at = 'chooseForSimulation';
    e.solver?.clearMemo();
    const c0 = cpuMs();
    const t0 = now();
    const m = e.decider.chooseForSimulation(copyOf(pos.compact), r);
    out.decisionMs = round(now() - t0, 2);
    out.decisionCpuMs = round(cpuMs() - c0, 2);
    const mv = toCardMove(m);
    out.chosen = moveLabel(mv);
    const lm = byLabel.get(out.chosen);
    out.legal = lm !== undefined;
    if (lm) {
      out.busts = lm.bust;
      out.avoidableBust = lm.bust && table.nonBustingExists;
      out.forcedBust = lm.bust && !table.nonBustingExists;
      out.points = lm.points;
      out.gameOver = lm.gameOver;
    }
    // --- the values (timed, cold memo) ---
    stage.at = 'root values';
    e.solver?.clearMemo();
    const v = valuesRun(e, pos.compact, r, moves);
    out.valuesMs = round(v.ms, 2);
    out.valueSource = v.source;
    out.endgame = v.endgame.attempted ? v.endgame : null;
    out.search = v.depth !== null ? { depth: v.depth, nodes: v.nodes, tactical: v.tactical, closeBoost: v.closeBoost, easyStop: v.easyStop } : null;
    if (v.values) {
      const vals = v.values;
      const { order, top3 } = topOf(vals, labels);
      out.top3 = top3;
      out.spreadTop2 = order.length > 1 ? round(vals[order[0]!]! - vals[order[1]!]!, 1) : null;
      out.spreadAll = order.length > 1 ? round(vals[order[0]!]! - vals[order[order.length - 1]!]!, 1) : null;
      out.consistent = moves[v.pick] === m;
    }
    // a warm re-run is due in the exact window when the cold solve did not finish (bust mode only: undo mode never ponders)
    out.needsWarm = v.endgame.attempted && !v.endgame.solved && e.solver !== null && e.ponders && e.ponderExpanded > 0;
  } catch (err) {
    out.error = `${stage.at}: ${errText(err)}`;
  }
  return out;
}

/**
 * WARM re-runs of one position: the benchmark pre-solves the position before each card (chooseForSimulation → ponder,
 * up to ponderExpanded states) – emulated once PER SOLVER (optimal and the maze engine share one exact solver and memo,
 * and the pre-solve is a function of the solver and the position only), then every engine of that solver decides again
 * and recomputes its values on the warm memo.
 */
function runWarm(pos: BuiltPosition, pairs: { e: Engine; res: EngineResult }[]): void {
  const r = rankIndex(pos.spec.card);
  const bySolver = new Map<EndgameSolver, { e: Engine; res: EngineResult }[]>();
  for (const x of pairs) {
    if (!x.res.needsWarm || x.res.error) continue;
    const g = bySolver.get(x.e.solver!) ?? [];
    g.push(x);
    bySolver.set(x.e.solver!, g);
  }
  for (const [solver, group] of bySolver) {
    const first = group[0]!.e;
    let ponderMs = 0;
    let complete = false;
    try {
      solver.clearMemo();
      const pre = copyOf(pos.compact);
      pre.deck[r]!++;
      pre.n++;
      const tp = now();
      const sv = solver.stateValue(pre, Infinity, first.ponderExpanded);
      ponderMs = round(now() - tp, 1);
      complete = sv === sv;
    } catch (err) {
      for (const { res } of group) res.error = `warm pre-solve: ${errText(err)}`;
      continue;
    }
    group.forEach(({ e, res }, i) => {
      try {
        const buf = new Int32Array(64);
        const k = e.searcher.rootMoveList(copyOf(pos.compact), r, buf);
        const moves = Array.from(buf.subarray(0, k));
        const labels = moves.map((m) => moveLabel(toCardMove(m)));
        const t1 = now();
        const wm = e.decider.chooseForSimulation(copyOf(pos.compact), r);
        const wms = round(now() - t1, 2);
        const w2 = valuesRun(e, pos.compact, r, moves); // memo still warm
        res.warm = {
          ponderMs: i === 0 ? ponderMs : 0,
          ponderComplete: complete,
          sharedPresolve: i === 0 ? null : first.key,
          source: w2.source,
          chosen: moveLabel(toCardMove(wm)),
          decisionMs: wms,
          sameAsCold: moveLabel(toCardMove(wm)) === res.chosen,
          top3: w2.values ? topOf(w2.values, labels).top3 : [],
        };
      } catch (err) {
        res.error = `warm re-run: ${errText(err)}`;
      }
    });
  }
  for (const { res } of pairs) delete res.needsWarm;
}

// ---------------------------------------------------------------------------------------------------------------------
// Undo mode: recovery planning (blitzPlanning.ts) on the positions with a previous placement
// ---------------------------------------------------------------------------------------------------------------------

interface RecoveryResult {
  position: string;
  prevMove: string;
  prevCard: Rank;
  /** placementReversible(cr, prev.cols, p, column, nAfter, bustsBefore) for every plain column of the previous card. */
  prevPlacements: { move: string; outcome: string; reversible: boolean }[];
  /** The engine's root list for the previous card (what planUndoRecovery chooses from, minus the move taken). */
  prevRootMoves: string[];
  everyPlacementBusts: boolean;
  acceptValue: number | null;
  costPoints: number;
  plan: { replaceMove: string; replaceValue: number; gain: number } | null;
  bestAlternative: { replaceMove: string; replaceValue: number; netOfCost: number } | null;
  afterReplace: { board: string; move: string; busts: boolean } | null;
  ms: number;
  error: string | null;
}

function boardLabel(cols: readonly (readonly string[])[]): string {
  return cols.map((c, i) => `C${i + 1}[${c.join(',')}]`).join(' ');
}

function bustsOn(cr: CompactRules, s: CompactState, r: number, m: number): boolean {
  return (cr.table.flags[(moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!) * RANK_STRIDE + r]! & F_BUST) !== 0;
}

function runRecovery(pos: BuiltPosition, e: Engine): RecoveryResult {
  const spec = pos.spec;
  const prev = spec.prev!;
  const p = rankIndex(prev.card);
  const x = rankIndex(spec.card);
  const prevMove = encodeMove(-1, prev.column);
  const cost = undoReplaceCostPoints();
  const out: RecoveryResult = {
    position: spec.id,
    prevMove: `C${prev.column + 1}`,
    prevCard: prev.card,
    prevPlacements: [],
    prevRootMoves: [],
    everyPlacementBusts: false,
    acceptValue: null,
    costPoints: cost,
    plan: null,
    bestAlternative: null,
    afterReplace: null,
    ms: 0,
    error: null,
  };
  const t0 = now();
  try {
    const pc = pos.prevCompact!;
    const T = e.cr.table;
    for (let c = 0; c < pc.cols.length; c++) {
      const f = T.flags[pc.cols[c]! * RANK_STRIDE + p]!;
      const outcome = f & F_BUST ? 'bust' : f & F_CLEARS ? 'clear' : 'plain';
      out.prevPlacements.push({ move: `C${c + 1}`, outcome, reversible: placementReversible(e.cr, pc.cols, p, c, pc.n, pc.busts) });
    }
    const buf = new Int32Array(64);
    const kp = e.searcher.rootMoveList(copyOf(pc), p, buf);
    out.prevRootMoves = Array.from(buf.subarray(0, kp)).map((m) => moveLabel(toCardMove(m)));
    // exactly the simulateBlitzGame path: allBust over the root list → accept value = best root value → planUndoRecovery
    const k = e.searcher.rootMoveList(copyOf(pos.compact), x, buf);
    const moves = Array.from(buf.subarray(0, k));
    out.everyPlacementBusts = moves.every((m) => bustsOn(e.cr, pos.compact, x, m));
    e.solver?.clearMemo();
    const accept = e.searcher.rootValuesForSimulation(copyOf(pos.compact), x, moves);
    let acceptValue = -Infinity;
    if (accept) for (let j = 0; j < k; j++) if (accept[j]! > acceptValue) acceptValue = accept[j]!;
    out.acceptValue = acceptValue > -Infinity ? round(acceptValue, 1) : null;
    const plan = acceptValue > -Infinity ? planUndoRecovery(e.searcher, copyOf(pc), p, prevMove, x, acceptValue, cost) : null;
    if (plan) out.plan = { replaceMove: moveLabel(toCardMove(plan.replaceMove)), replaceValue: round(plan.replaceValue, 1), gain: round(plan.gain, 1) };
    const alt = plan ?? planUndoRecovery(e.searcher, copyOf(pc), p, prevMove, x, -Infinity, cost);
    if (alt) {
      out.bestAlternative = { replaceMove: moveLabel(toCardMove(alt.replaceMove)), replaceValue: round(alt.replaceValue, 1), netOfCost: round(alt.replaceValue - cost - acceptValue, 1) };
      // play the line: the previous card re-placed, then the engine's move for the current card
      const s2 = copyOf(pc);
      compactApply(s2, p, moveHold(alt.replaceMove), moveTarget(alt.replaceMove), e.cr);
      s2.deck[x]!--;
      s2.n--;
      const res = applyCard(pos.prevGame!, prev.card, toCardMove(alt.replaceMove), {}, pos.rules);
      const m2 = e.decider.chooseForSimulation(s2, x);
      out.afterReplace = { board: res.ok ? boardLabel(res.state.columns) : `(refused: ${res.error.message})`, move: moveLabel(toCardMove(m2)), busts: bustsOn(e.cr, s2, x, m2) };
    }
  } catch (err) {
    out.error = errText(err);
  }
  out.ms = round(now() - t0, 1);
  return out;
}

/** Structural check behind U4: in 4-lane Blitz a card on an EMPTY lane never busts, and a clear or a bust empties its lane. */
function blitzStructure(): { cardOnEmptyLaneNeverBusts: boolean; bustClearsColumn: boolean; undo: typeof BLITZ_EXTENSION.undo; conclusion: string } {
  const cr = getCompactRules(BLITZ_RULES);
  let safe = true;
  for (let r = 0; r < cr.nr; r++) if (cr.table.flags[0 * RANK_STRIDE + r]! & F_BUST) safe = false;
  return {
    cardOnEmptyLaneNeverBusts: safe,
    bustClearsColumn: BLITZ_RULES.bustClearsColumn,
    undo: BLITZ_EXTENSION.undo,
    conclusion:
      safe && BLITZ_RULES.bustClearsColumn
        ? 'A forced bust (every placement busts) needs four non-empty lanes. A clear (incl. a wild) or a bust leaves an empty lane, so the action right before a forced bust is always a plain placement – reversible under undo.depth 1 (it cannot be the last card). The "previous placement not usable" case can therefore only be "reversible but no non-busting alternative" (U4) or "no previous action on record" (a restored session, or right after a game Undo – see UNDO-3).'
        : 'structural premise does not hold – see fields',
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// App-level game Undo (src/engine/session.ts)
// ---------------------------------------------------------------------------------------------------------------------

interface UndoCheck {
  id: string;
  title: string;
  calls: string[];
  observed: Record<string, unknown>;
  expected: string;
  verdict: 'as expected' | 'UNEXPECTED' | 'error';
}

/** Scripted Recommender: returns the next move of `script` (the moves the test player makes); logs the context it got. */
function scripted(script: CardMove[], rules: GameRules, log: { card: Rank; knownNext: Rank | null }[]): Recommender {
  let i = 0;
  return (state, card, ctx) => {
    const move = script[i++];
    if (!move) throw new Error('scripted recommender: script exhausted');
    log.push({ card, knownNext: ctx?.knownNext ?? null });
    const res = applyCard(state, card, move, {}, rules);
    const busts = res.ok && res.events.some((e) => e.type === 'BUST');
    const rec: Recommendation = {
      action: move.type === 'PLAY' ? 'PLAY' : 'HOLD_AND_PLAY',
      move,
      columnIndex: move.column,
      holdColumnIndex: move.type === 'HOLD_AND_PLAY' ? move.holdColumn : null,
      incomingCard: card,
      value: 0,
      confidence: 1,
      alternatives: [],
      reasons: ['scripted test move'],
      outcome: {
        points: res.ok ? res.state.currentScore - state.currentScore : 0,
        streakBonus: 0,
        scores: [],
        busts,
        usesHold: move.type === 'HOLD_AND_PLAY',
        clearsColumn: res.ok && res.events.some((e) => e.type === 'SCORE'),
        gameOver: res.ok && res.state.gameOver,
      },
      engine: 'v2',
      depth: 0,
      decisionMs: 0,
      fellBack: false,
      bustClass: null,
    };
    return rec;
  };
}

function snap(s: SessionState) {
  return {
    cardsProcessed: s.game.cardsProcessed,
    board: boardLabel(s.game.columns),
    score: s.game.currentScore,
    busts: s.game.bustsUsed,
    past: s.past.length,
    knownNext: s.knownNext ?? null,
    lastError: s.lastError ? `${s.lastError.code}: ${s.lastError.message}` : null,
  };
}

const P = (column: number): CardMove => ({ type: 'PLAY', column });

function sessionUndoChecks(): UndoCheck[] {
  const R = BLITZ_RULES;
  const out: UndoCheck[] = [];
  const run = (id: string, title: string, expected: string, body: (calls: string[], observed: Record<string, unknown>) => boolean) => {
    const calls: string[] = [];
    const observed: Record<string, unknown> = {};
    try {
      const ok = body(calls, observed);
      out.push({ id, title, calls, observed, expected, verdict: ok ? 'as expected' : 'UNEXPECTED' });
    } catch (err) {
      observed.exception = errText(err);
      out.push({ id, title, calls, observed, expected, verdict: 'error' });
    }
  };
  const opts = { verify: true, now: 0 } as const;

  run('UNDO-1', 'Game Undo right after a clear (21)', 'refused: gameUndoTarget null, gameUndo sets lastError and leaves the game unchanged (BLITZ undo.afterClear = false)', (calls, o) => {
    const log: { card: Rank; knownNext: Rank | null }[] = [];
    const rec = scripted([P(0), P(0), P(0)], R, log);
    let s = createSession(R);
    calls.push('s = createSession(BLITZ_RULES)');
    s = enterCard(s, 'T', rec, opts, R);
    s = enterCard(s, '5', rec, opts, R);
    s = enterCard(s, '6', rec, opts, R);
    calls.push("s = enterCard(s,'T',→C1) ; enterCard(s,'5',→C1) ; enterCard(s,'6',→C1)   // T+5+6 = 21: SCORE");
    o.afterClear = snap(s);
    o.lastEvents = s.game.actionHistory.at(-1)!.events.map((e) => e.type);
    const t = gameUndoTarget(s, R);
    calls.push('gameUndoTarget(s, BLITZ_RULES)   // = gameStore.canGameUndo() → the Undo button state');
    o.gameUndoTarget = t ? { card: t.card, move: t.move } : null;
    const u = gameUndo(s, R);
    calls.push('u = gameUndo(s, BLITZ_RULES)');
    o.afterUndo = snap(u);
    o.gameUnchanged = u.game === s.game;
    return t === null && u.lastError !== null && u.game === s.game;
  });

  run('UNDO-1w', 'Game Undo right after a WILD clear on an empty lane', 'refused (a wild clear is a SCORE event, undo.afterClear = false)', (calls, o) => {
    const log: { card: Rank; knownNext: Rank | null }[] = [];
    const rec = scripted([P(1), P(0)], R, log);
    let s = createSession(R);
    s = enterCard(s, '9', rec, opts, R);
    s = enterCard(s, 'W', rec, opts, R);
    calls.push("s = createSession(BLITZ_RULES) ; enterCard(s,'9',→C2) ; enterCard(s,'W',→C1 (empty))");
    o.lastEvents = s.game.actionHistory.at(-1)!.events.map((e) => (e.type === 'SCORE' ? `SCORE ${e.points} ${e.scores.join('+')}` : e.type));
    const t = gameUndoTarget(s, R);
    const u = gameUndo(s, R);
    calls.push('gameUndoTarget(s, BLITZ_RULES) ; u = gameUndo(s, BLITZ_RULES)');
    o.gameUndoTarget = t ? { card: t.card, move: t.move } : null;
    o.afterUndo = snap(u);
    return t === null && u.lastError !== null && u.game === s.game;
  });

  run('UNDO-2', 'Game Undo right after a bust', 'refused (BLITZ undo.afterBust = false)', (calls, o) => {
    const log: { card: Rank; knownNext: Rank | null }[] = [];
    const rec = scripted([P(0), P(0), P(0)], R, log);
    let s = createSession(R);
    s = enterCard(s, 'T', rec, opts, R);
    s = enterCard(s, '9', rec, opts, R);
    s = enterCard(s, '5', rec, opts, R);
    calls.push("s = createSession(BLITZ_RULES) ; enterCard(s,'T',→C1) ; enterCard(s,'9',→C1) ; enterCard(s,'5',→C1)   // 24: BUST");
    o.afterBust = snap(s);
    o.lastEvents = s.game.actionHistory.at(-1)!.events.map((e) => e.type);
    const t = gameUndoTarget(s, R);
    const u = gameUndo(s, R);
    calls.push('gameUndoTarget(s, BLITZ_RULES) ; u = gameUndo(s, BLITZ_RULES)');
    o.gameUndoTarget = t ? { card: t.card, move: t.move } : null;
    o.afterUndo = snap(u);
    return t === null && u.lastError !== null && u.game === s.game;
  });

  run(
    'UNDO-3',
    'TWO consecutive game-Undo presses after two plain placements (next card observed)',
    'per the app\'s own model – BLITZ_EXTENSION.undo.depth = 1 ("only the latest action can be reversed"), calibration item "undo-boundary" ("never a multi-move rewind"), and the planner, which only ever plans one step – the second press should be refused. (Caveat: the TRANSCRIBED rule reads "Undo is unlimited but reverses only the latest action", which could also mean repeated one-step presses; the real client is unverified.)',
    (calls, o) => {
      const log: { card: Rank; knownNext: Rank | null }[] = [];
      const rec = scripted([P(0), P(1), P(0)], R, log);
      let s = createSession(R);
      const s0 = s;
      calls.push('s0 = createSession(BLITZ_RULES)');
      s = enterCard(s, '5', rec, opts, R);
      const s1 = s;
      calls.push("s1 = enterCard(s0,'5',→C1)");
      s = enterCard(s, '8', rec, opts, R);
      calls.push("s2 = enterCard(s1,'8',→C2)");
      s = setKnownNext(s, '9', R);
      calls.push("s2 = setKnownNext(s2,'9',BLITZ_RULES)   // the player looked: the card after the 8 is a 9");
      o.before = snap(s);
      const t1 = gameUndoTarget(s, R);
      const u1 = gameUndo(s, R);
      calls.push('gameUndoTarget(s2) ; u1 = gameUndo(s2, BLITZ_RULES)   // press 1');
      o.press1 = { gameUndoTarget: t1 ? { card: t1.card, move: t1.move } : null, after: snap(u1), restoredToS1: u1.game === s1.game };
      const t2 = gameUndoTarget(u1, R);
      calls.push('gameUndoTarget(u1, BLITZ_RULES)   // = gameStore.canGameUndo() → the Undo button state after press 1');
      const u2 = gameUndo(u1, R);
      calls.push('u2 = gameUndo(u1, BLITZ_RULES)   // press 2');
      o.press2 = { gameUndoTarget: t2 ? { card: t2.card, move: t2.move } : null, after: snap(u2), restoredToS0: u2.game === s0.game };
      const u3 = gameUndo(u2, R);
      calls.push('u3 = gameUndo(u2, BLITZ_RULES)   // press 3');
      o.press3 = { after: snap(u3) };
      // consequence: the card in hand is the 5 again and the next card is the 8 – what does the app condition on?
      const e = enterCard(u2, '5', rec, opts, R);
      calls.push("e = enterCard(u2,'5',rec)   // re-enter the 5; the recommender logs the knownNext it is given");
      o.reenter = { recommenderSaw: log.at(-1), actualNextCard: '8', after: snap(e) };
      o.secondPressAllowed = t2 !== null && u2.lastError === null;
      o.staleKnownNextUsed = log.at(-1)?.knownNext === '9';
      return !(t2 !== null && u2.lastError === null);
    },
  );

  run(
    'UNDO-3k',
    'The observed next card after two game-Undo presses',
    'after press 2 the card in hand is the 5 and the NEXT card is the undone 8, so the observed "9" (two cards ahead now) must be dropped or replaced by the 8 – the recommendation for the 5 must not be conditioned on "next = 9"',
    (calls, o) => {
      const log: { card: Rank; knownNext: Rank | null }[] = [];
      const rec = scripted([P(0), P(1), P(0)], R, log);
      let s = createSession(R);
      s = enterCard(s, '5', rec, opts, R);
      s = enterCard(s, '8', rec, opts, R);
      s = setKnownNext(s, '9', R);
      calls.push("s = createSession(BLITZ_RULES) ; enterCard(s,'5',→C1) ; enterCard(s,'8',→C2) ; setKnownNext(s,'9')");
      const u1 = gameUndo(s, R);
      const u2 = gameUndo(u1, R);
      calls.push('u1 = gameUndo(s) ; u2 = gameUndo(u1)');
      o.knownNextAfterPress1 = u1.knownNext ?? null;
      o.knownNextAfterPress2 = u2.knownNext ?? null;
      const e = enterCard(u2, '5', rec, opts, R);
      calls.push("enterCard(u2,'5',rec)   // the RecommendContext the engine receives is logged");
      o.recommenderSaw = log.at(-1);
      o.lastErrorOnReenter = e.lastError ? `${e.lastError.code}: ${e.lastError.message}` : null;
      return (log.at(-1)?.knownNext ?? null) !== '9';
    },
  );

  run('UNDO-3b', 'Two presses where the earlier action is a clear', 'press 1 allowed (plain placement), press 2 refused (afterClear)', (calls, o) => {
    const log: { card: Rank; knownNext: Rank | null }[] = [];
    const rec = scripted([P(0), P(0), P(0), P(1)], R, log);
    let s = createSession(R);
    s = enterCard(s, 'T', rec, opts, R);
    s = enterCard(s, '5', rec, opts, R);
    s = enterCard(s, '6', rec, opts, R);
    s = enterCard(s, '8', rec, opts, R);
    calls.push("s = createSession(BLITZ_RULES) ; enterCard T→C1, 5→C1, 6→C1 (21 SCORE), 8→C2 (plain)");
    const u1 = gameUndo(s, R);
    calls.push('u1 = gameUndo(s, BLITZ_RULES)');
    const u2 = gameUndo(u1, R);
    calls.push('u2 = gameUndo(u1, BLITZ_RULES)');
    o.press1 = snap(u1);
    o.press2 = snap(u2);
    return u1.lastError === null && u2.lastError !== null && u2.game === u1.game;
  });

  run('UNDO-4', "The app's own input correction `undo` after a clear (not the game's Undo)", 'allowed by design (it rewinds the app to the snapshot before the last entry; it is not a game action) and the observed next card is dropped', (calls, o) => {
    const log: { card: Rank; knownNext: Rank | null }[] = [];
    const rec = scripted([P(0), P(0), P(0)], R, log);
    let s = createSession(R);
    s = enterCard(s, 'T', rec, opts, R);
    s = enterCard(s, '5', rec, opts, R);
    s = enterCard(s, '6', rec, opts, R);
    s = setKnownNext(s, '9', R);
    calls.push("s = createSession(BLITZ_RULES) ; enterCard T→C1, 5→C1, 6→C1 (21 SCORE) ; setKnownNext(s,'9')");
    const u = undo(s);
    calls.push('u = undo(s)');
    o.before = snap(s);
    o.after = snap(u);
    return u.lastError === null && u.game.cardsProcessed === 2 && (u.knownNext ?? null) === null;
  });

  run('UNDO-5', 'Game Undo under the Triumph rules (bust mode)', 'refused: Triumph has no in-game Undo (rules.blitz undefined)', (calls, o) => {
    const log: { card: Rank; knownNext: Rank | null }[] = [];
    const rec = scripted([P(0)], GAME_RULES, log);
    let s = createSession(GAME_RULES);
    s = enterCard(s, '5', rec, opts, GAME_RULES);
    calls.push("s = createSession(GAME_RULES) ; enterCard(s,'5',→C1)");
    const t = gameUndoTarget(s, GAME_RULES);
    const u = gameUndo(s, GAME_RULES);
    calls.push('gameUndoTarget(s, GAME_RULES) ; u = gameUndo(s, GAME_RULES)');
    o.gameUndoTarget = t;
    o.after = snap(u);
    return t === null && u.lastError !== null;
  });

  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------------------------------

interface PositionResult {
  id: string;
  category: Category;
  mode: Mode;
  title: string;
  description: string;
  watch: string;
  board: string;
  card: Rank;
  cardsLeft: number;
  remainingAfter: string;
  outOfPlay: string;
  history: { clears: string[]; busts: string[]; stays: string[]; handPoints: number; bonus: number; bonusRuns: readonly number[] | null };
  holds: number;
  busts: number;
  streak: number;
  score: number;
  problems: string[];
  legalMoves: { move: string; bust: boolean; clears: boolean; points: number; gameOver: boolean }[];
  refusedCandidates: number;
  nonBustingExists: boolean;
  compactMismatches: string[];
  engines: EngineResult[];
  recovery: RecoveryResult | null;
}

function outcomeTag(m: { bust: boolean; clears: boolean; points: number; gameOver: boolean }): string {
  if (m.bust) return m.gameOver ? 'BUST(game over)' : 'bust';
  return m.points > 0 ? `+${m.points}` : '·';
}

function yn(b: boolean | null): string {
  return b === null ? '–' : b ? 'yes' : 'no';
}

function why(e: EngineResult, p: PositionResult): string {
  const parts: string[] = [];
  if (e.endgame) parts.push(e.endgame.solved ? `exact solve (${e.endgame.expanded} states)` : `exact solve stopped at its 40,000-state budget (${e.endgame.expanded}), then the search`);
  if (e.search) {
    parts.push(`search depth ${e.search.depth}, ${e.search.nodes} nodes`);
    if (e.search.tactical) parts.push('tactical ×1.75 budget');
    if (e.search.closeBoost) parts.push('close-decision ×2 boost');
    if (e.search.easyStop) parts.push('easy stop');
  }
  parts.push(`${e.rootMoves.length} root moves`);
  if (p.cardsLeft <= 12) parts.push('12-card exact window');
  return parts.join('; ');
}

function md(results: PositionResult[], engines: Engine[], undoChecks: UndoCheck[], structure: ReturnType<typeof blitzStructure>, meta: Record<string, unknown>): string {
  const L: string[] = [];
  const all = results.flatMap((p) => p.engines.map((e) => ({ p, e })));
  L.push('# Curated stress cases – engine audit');
  L.push('');
  L.push(`Generated ${meta.generatedAt} · commit ${meta.commit} · ${meta.cpu} · node ${meta.node} · run CPU ${meta.cpuSeconds} s · ${results.length} positions, ${all.length} engine decisions.`);
  L.push('');
  L.push(
    '> Timings were taken on a machine running the engine benchmark in the background (all cores busy), so wall-clock figures are INDICATIVE – use them to rank positions, not as latency figures (`cpu ms` = main-thread CPU time of the call, `process.threadCpuUsage`, less affected by contention). Every decision is COLD (shared exact-endgame memo cleared first; no between-cards pre-solve) unless marked warm.',
  );
  L.push('');
  L.push('Reproduce: `npx tsx product-audit/stress/runStress.ts` (positions: `product-audit/stress/positions.ts`; raw data: `stress-results.json`; `--check` validates the positions without any search).');
  L.push('');
  L.push('## Engines');
  L.push('');
  L.push('| key | tier | mode | value model | search config sha256 |');
  L.push('|---|---|---|---|---|');
  for (const e of engines) L.push(`| \`${e.key}\` | ${e.tier} | ${e.mode} | ${e.model} | \`${e.searchSha256.slice(0, 16)}…\` |`);
  L.push('');
  for (const e of engines) L.push(`- \`${e.key}\`: ${e.label}`);
  const solverGroups = new Map<EndgameSolver | null, string[]>();
  for (const e of engines) solverGroups.set(e.solver, [...(solverGroups.get(e.solver) ?? []), `\`${e.key}\``]);
  L.push(`- Exact-endgame solver instances (one memo each): ${[...solverGroups.values()].map((g) => g.join(' + ')).join(' · ')}`);
  L.push('');
  L.push('## Method');
  L.push('');
  L.push("- **Positions** are written out explicitly (`positions.ts`): columns, incoming card, STAYs, busts, streak, score and the full history of the cards out of play lane by lane. The builder replays every history lane with the game's own scoring code, checks deck = board + incoming + history + remaining rank by rank, score = cleared lanes + a reachable streak bonus, streak ≤ empty lanes, and the GameState invariants; the engines' CompactState is built field by field and compared with `compactFromGame`. A run is refused while any position has a problem.");
  L.push("- **Decision** = `SearchV2.chooseForSimulation(state, card)` – the bust-mode benchmark's per-card call – on a searcher whose config equals the engine's except `endgame.ponderExpanded = 0` (the between-cards pre-solve that `chooseForSimulation` runs AFTER choosing cannot change the move). `decision ms` is its wall time. The undo-mode benchmark (`simulateBlitzGame`, no peek) decides with `rootValuesForSimulation` + `pickBest` and never pre-solves; `consistent` confirms it picks the same move.");
  L.push("- **Values** = the body of `rootValuesForSimulation` (exact solver within its window and 40,000-state budget, else the node-budgeted search) + `pickBest`, on the engine's own searcher. `consistent` = pickBest on these values gives the decision's move. Values are expected FINAL scores; for `optimal` / `optimal@m=maze-lin-v1c` exact-window values also carry the 9,000-target planning weight (+1,500 × P(final ≥ 9,000)), so they are not comparable with `optimal6`'s in that window. `optimal` and the maze engine share ONE exact solver (same rules, objective and policy), so whenever the exact solve completes they get identical values.");
  L.push("- **Legal moves** are judged independently of the engines: all 4 plain + 16 STAY-then-play candidates go to `gameEngine.applyCard` on the pre-card GameState; the accepted ones are legal (refused: STAY of an empty lane, no STAY left). Every legal move's outcome is cross-checked against the compact model the engines use (`compactApply`).");
  L.push('- **Avoidable bust** = the chosen move busts while a legal non-busting action (another lane, or a STAY) exists. **Forced bust** = it busts and every legal action busts.');
  L.push('- **Engine root list** = `rootMoveList` (duplicate lanes merged, dominated STAYs pruned, and – with the safety filter – busting moves dropped when a non-busting one exists).');
  L.push("- **Warm** (bust mode, exact window, only when the cold 40,000-state solve did not finish): `solver.stateValue(pre-card position, ponderExpanded)` first – the benchmark's between-cards pre-solve, run once per solver instance – then the decision and the values again.");
  L.push(`- **JIT warm-up**: before any timed call every engine decides, untimed, on ${Object.entries(meta.jitWarmup as Record<string, string[]>).map(([m, ids]) => `${ids.join(' and ')} (${m} mode)`).join('; ')} – memos cleared afterwards – so the first timed decision does not include compiling the search / solver code.`);
  L.push('');

  // ---- per-engine summary
  L.push('## Per-engine summary');
  L.push('');
  L.push('| engine | decisions | illegal | avoidable busts | forced busts (taken) | exceptions | values ≠ decision | root list w/ avoidable bust | median ms | max ms | max cpu ms |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const eng of engines) {
    const rs = all.filter((x) => x.e.engine === eng.key).map((x) => x.e);
    const ms = rs.map((r) => r.decisionMs).filter((x): x is number => x !== null).sort((a, b) => a - b);
    const cms = rs.map((r) => r.decisionCpuMs).filter((x): x is number => x !== null);
    const med = ms.length ? ms[Math.floor((ms.length - 1) / 2)]! : NaN;
    L.push(
      `| \`${eng.key}\` | ${rs.length} | ${rs.filter((r) => r.legal === false).length} | ${rs.filter((r) => r.avoidableBust).length} | ${rs.filter((r) => r.forcedBust).length} | ${rs.filter((r) => r.error).length} | ${rs.filter((r) => r.consistent === false).length} | ${rs.filter((r) => r.rootListHasAvoidableBust).length} | ${round(med, 1)} | ${ms.length ? round(ms[ms.length - 1]!, 1) : '–'} | ${cms.length ? round(Math.max(...cms), 1) : '–'} |`,
    );
  }
  L.push('');
  L.push('### Slowest decisions');
  L.push('');
  L.push('| engine | position | cards left | decision ms | cpu ms | values ms | why |');
  L.push('|---|---|---|---|---|---|---|');
  const slow = [...all].filter((x) => x.e.decisionMs !== null).sort((a, b) => b.e.decisionMs! - a.e.decisionMs!).slice(0, 10);
  for (const { p, e } of slow) L.push(`| \`${e.engine}\` | ${p.id} | ${p.cardsLeft} | ${e.decisionMs} | ${e.decisionCpuMs ?? '–'} | ${e.valuesMs ?? '–'} | ${why(e, p)} |`);
  const warm = all.filter((x) => x.e.warm);
  if (warm.length) {
    L.push('');
    L.push('Warm re-runs (cold solve incomplete): ' + warm.map(({ p, e }) => `${p.id} · \`${e.engine}\`: ${e.warm!.sharedPresolve ? `pre-solve shared with \`${e.warm!.sharedPresolve}\`` : `pre-solve ${e.warm!.ponderMs} ms`}${e.warm!.ponderComplete ? '' : ' (budget hit)'}, then ${e.warm!.decisionMs} ms → ${e.warm!.chosen}${e.warm!.sameAsCold ? ' (= cold)' : ` (cold: ${e.chosen})`}`).join(' · '));
  }
  L.push('');
  // ---- disagreements
  const tri = results.filter((p) => p.mode === 'bust');
  const dis = tri.filter((p) => new Set(p.engines.map((e) => e.chosen)).size > 1);
  L.push(`### Where the bust-mode engines disagree (${dis.length} of ${tri.length} positions)`);
  L.push('');
  for (const p of dis) L.push(`- **${p.id}**: ${p.engines.map((e) => `\`${e.engine}\` ${e.chosen}${e.warm && !e.warm.sameAsCold ? ` (warm ${e.warm.chosen})` : ''}`).join(' · ')}`);
  if (!dis.length) L.push('- none');
  L.push('');
  // ---- flags
  L.push('## Automatic flags');
  L.push('');
  const flags: string[] = [];
  for (const p of results) {
    if (p.problems.length) flags.push(`${p.id}: position problems – ${p.problems.join('; ')}`);
    if (p.compactMismatches.length) flags.push(`${p.id}: compact model ≠ gameEngine – ${p.compactMismatches.join('; ')}`);
    for (const e of p.engines) {
      if (e.error) flags.push(`${p.id} · ${e.engine}: EXCEPTION ${e.error}`);
      if (e.legal === false) flags.push(`${p.id} · ${e.engine}: ILLEGAL move ${e.chosen}`);
      if (e.avoidableBust) flags.push(`${p.id} · ${e.engine}: AVOIDABLE BUST ${e.chosen}`);
      if (e.consistent === false) flags.push(`${p.id} · ${e.engine}: decision ${e.chosen} ≠ pickBest(values) (top: ${e.top3[0]?.move})`);
      if (e.rootListHasAvoidableBust) flags.push(`${p.id} · ${e.engine}: root list keeps a busting move although a non-busting action exists`);
      if (e.warm && !e.warm.sameAsCold) flags.push(`${p.id} · ${e.engine}: cold decision ${e.chosen} ≠ warm (pre-solved) decision ${e.warm.chosen}`);
      if (e.valueSource === 'none' && !e.error) flags.push(`${p.id} · ${e.engine}: no root values (depth-0 fallback)`);
    }
    if (p.recovery?.error) flags.push(`${p.id}: recovery planning EXCEPTION ${p.recovery.error}`);
  }
  for (const u of undoChecks) if (u.verdict !== 'as expected') flags.push(`${u.id}: ${u.verdict} – ${u.title}`);
  for (const f of flags) L.push(`- ${f}`);
  if (!flags.length) L.push('- none');
  L.push('');

  // ---- session undo (short form up front; details at the end)
  L.push('## App-level game Undo – summary');
  L.push('');
  L.push('| check | verdict | what happened |');
  L.push('|---|---|---|');
  for (const u of undoChecks) {
    const o = u.observed as Record<string, { after?: { lastError: string | null; board?: string } } & Record<string, unknown>>;
    let what = '';
    if (u.id === 'UNDO-3') {
      const p2 = o.press2 as unknown as { gameUndoTarget: unknown; after: { lastError: string | null; board: string } };
      const p3 = o.press3 as unknown as { after: { lastError: string | null } };
      what = `press 2 ${p2.after.lastError ? 'refused' : `ALLOWED – both placements rewound (board ${p2.after.board})`}; press 3 ${p3.after.lastError ? 'refused (no history left)' : 'allowed'}`;
    } else if (u.id === 'UNDO-3k') {
      const saw = (u.observed.recommenderSaw as { knownNext: string | null } | undefined)?.knownNext ?? null;
      what = `knownNext after press 1: ${String(u.observed.knownNextAfterPress1)}, after press 2: ${String(u.observed.knownNextAfterPress2)}; re-entering the 5 the engine is told next = ${saw ?? 'unknown'} (actual next: 8)`;
    } else {
      const errs = JSON.stringify(u.observed).match(/"lastError":"([^"]+)"/g);
      what = errs ? `refused: ${errs[errs.length - 1]!.replace(/"lastError":/, '')}` : 'allowed';
    }
    L.push(`| ${u.id} ${u.title} | ${u.verdict} | ${what} |`);
  }
  L.push('');

  // ---- positions
  L.push('## Positions');
  L.push('');
  L.push('Outcome tags in the legal-move lists: `·` plain, `+N` score change (hand + streak bonus + terminal award), `bust`, `BUST(game over)`.');
  L.push('');
  for (const cat of Object.keys(CATEGORY_LABELS) as Category[]) {
    const ps = results.filter((p) => p.category === cat);
    if (!ps.length) continue;
    L.push(`### ${CATEGORY_LABELS[cat]}`);
    L.push('');
    for (const p of ps) {
      L.push(`#### ${p.id} – ${p.title}`);
      L.push('');
      L.push(p.description);
      L.push('');
      L.push(`- Board ${p.board} · incoming **${p.card}** · ${p.cardsLeft} cards left incl. this one · STAYs ${p.holds} · busts ${p.busts} · streak ${p.streak} · score ${p.score} (${p.mode === 'bust' ? 'Triumph rules' : 'Blitz rules'})`);
      L.push(`- To come after this card: ${p.remainingAfter}`);
      const hs = p.history;
      L.push(`- History (${p.outOfPlay}): cleared ${hs.clears.map((c) => `[${c}]`).join(' ')} = ${hs.handPoints}${hs.busts.length ? ` · busted ${hs.busts.map((c) => `[${c}]`).join(' ')}` : ''}${hs.stays.length ? ` · thrown away by a STAY ${hs.stays.map((c) => `[${c}]`).join(' ')}` : ''} · streak bonus ${hs.bonus} (runs ${hs.bonusRuns?.join('+') ?? '–'})`);
      L.push(`- Watch: ${p.watch}`);
      L.push(`- Legal (${p.legalMoves.length}; ${p.refusedCandidates} candidates refused): ${p.legalMoves.map((m) => `${m.move} ${outcomeTag(m)}`).join(', ')}`);
      if (p.problems.length) L.push(`- **Position problems:** ${p.problems.join('; ')}`);
      L.push('');
      L.push('| engine | root list | chosen | legal | busts | avoidable | top-3 root values | best − 2nd | best − worst | source | decision ms | cpu ms |');
      L.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
      for (const e of p.engines) {
        const top = e.top3.map((t) => `${t.move} ${t.value}`).join(' · ');
        const src = e.valueSource + (e.search ? ` d${e.search.depth} ${e.search.nodes}n${e.search.tactical ? ' tact' : ''}${e.search.closeBoost ? ' boost' : ''}${e.search.easyStop ? ' easy' : ''}` : '') + (e.endgame ? ` (exact: ${e.endgame.solved ? 'solved' : 'incomplete'}, ${e.endgame.expanded} st)` : '');
        L.push(
          `| \`${e.engine}\` | ${e.rootMoves.length}: ${e.rootMoves.join(', ')} | **${e.chosen ?? '–'}** | ${yn(e.legal)} | ${yn(e.busts)}${e.forcedBust ? ' (forced)' : ''} | ${yn(e.avoidableBust)} | ${top || '–'} | ${e.spreadTop2 ?? '–'} | ${e.spreadAll ?? '–'} | ${src} | ${e.decisionMs ?? '–'}${e.error ? ` **EXCEPTION** ${e.error}` : ''} | ${e.decisionCpuMs ?? '–'} |`,
        );
        if (e.warm) L.push(`| ↳ warm | ${e.warm.sharedPresolve ? `pre-solve shared with \`${e.warm.sharedPresolve}\`` : `pre-solve ${e.warm.ponderMs} ms`} (${e.warm.ponderComplete ? 'complete' : 'budget hit'}) | **${e.warm.chosen}** | | | | ${e.warm.top3.map((t) => `${t.move} ${t.value}`).join(' · ')} | | | ${e.warm.source} | ${e.warm.decisionMs} | |`);
      }
      L.push('');
      if (p.recovery) {
        const r = p.recovery;
        L.push(`Undo recovery (\`planUndoRecovery\`, as \`simulateBlitzGame\` calls it; time cost ${r.costPoints} points):`);
        L.push('');
        L.push(`- previous card ${r.prevCard} went to ${r.prevMove}; its plain placements: ${r.prevPlacements.map((x) => `${x.move} ${x.outcome}${x.reversible ? ' (reversible)' : ' (not reversible)'}`).join(', ')}`);
        L.push(`- engine root list for the previous card: ${r.prevRootMoves.join(', ')} → alternatives to ${r.prevMove}: ${r.prevRootMoves.filter((m) => m !== r.prevMove).join(', ') || 'none'}`);
        L.push(`- every placement of the current card busts: ${yn(r.everyPlacementBusts)} · value of accepting the bust: ${r.acceptValue ?? '–'}`);
        L.push(`- recovery plan: ${r.plan ? `undo, re-place on **${r.plan.replaceMove}** (value ${r.plan.replaceValue}, gain ${r.plan.gain} after the time cost)` : '**none**'}${!r.plan && r.bestAlternative ? ` (best alternative ${r.bestAlternative.replaceMove}: ${r.bestAlternative.netOfCost} net – not worth it)` : ''}`);
        if (r.afterReplace) L.push(`- line after the re-placement: ${r.afterReplace.board}, then the current card → ${r.afterReplace.move}${r.afterReplace.busts ? ' (still busts)' : ' (no bust)'}`);
        L.push(`- planning time ${r.ms} ms`);
        if (r.error) L.push(`- **EXCEPTION** ${r.error}`);
        L.push('');
      }
    }
  }
  L.push('### Structural check (undo mode)');
  L.push('');
  L.push(`- a card on an empty lane never busts: ${yn(structure.cardOnEmptyLaneNeverBusts)}; bustClearsColumn: ${structure.bustClearsColumn}; undo rule: \`${JSON.stringify(structure.undo)}\``);
  L.push(`- ${structure.conclusion}`);
  L.push('');

  // ---- session undo
  L.push('## App-level game Undo – details (src/engine/session.ts, BLITZ_RULES)');
  L.push('');
  L.push('Cards are entered with `enterCard` and a scripted Recommender (it returns the move listed and logs the `knownNext` it is given) – `gameUndoTarget` / `gameUndo` only read the action history, so no engine plays a part. `gameStore.canGameUndo()` (the Undo button) is `gameUndoTarget(...) !== null`, and `gameStore.gameUndo()` (key Z) calls `gameUndo` with no extra guard.');
  L.push('');
  for (const u of undoChecks) {
    L.push(`### ${u.id} – ${u.title} → ${u.verdict}`);
    L.push('');
    L.push(`Expected: ${u.expected}`);
    L.push('');
    L.push('```');
    for (const c of u.calls) L.push(c);
    L.push('```');
    L.push('');
    L.push('```json');
    L.push(JSON.stringify(u.observed, null, 2));
    L.push('```');
    L.push('');
  }
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------------------------------

const cpu0 = process.cpuUsage();
const built = POSITIONS.map(buildPosition);
const tables = new Map(built.map((b) => [b.spec.id, legalTable(b)]));
const undoChecks = sessionUndoChecks();
const structure = blitzStructure();

if (flag('check')) {
  for (const b of built) {
    const t = tables.get(b.spec.id)!;
    console.log(
      `${b.spec.id.padEnd(32)} left ${String(b.cardsLeft).padStart(2)} out ${b.gone.reduce((a, c) => a + c, 0)} | legal ${t.legal.length}: ${t.legal.map((m) => `${m.label} ${outcomeTag(m)}`).join(', ')}${b.problems.length ? `\n   PROBLEMS: ${b.problems.join('; ')}` : ''}${t.mismatches.length ? `\n   MISMATCH: ${t.mismatches.join('; ')}` : ''}`,
    );
    console.log(`   to come: ${countsLabel(b.remainingAfter)} | out of play: ${countsLabel(b.gone)} | hands ${b.handPoints} + bonus ${b.spec.history.bonus} (runs ${b.bonusRuns?.join('+') ?? '–'}) = ${b.spec.score}`);
  }
  for (const u of undoChecks) console.log(`${u.id}: ${u.verdict}\n${JSON.stringify(u.observed)}`);
  console.log(JSON.stringify(structure));
  console.log(`positions ${built.length}; with problems ${built.filter((b) => b.problems.length).length}`);
  process.exit(built.some((b) => b.problems.length) ? 1 : 0);
}

const bad = built.filter((b) => b.problems.length);
if (bad.length) {
  for (const b of bad) console.error(`${b.spec.id}: ${b.problems.join('; ')}`);
  throw new Error('inconsistent positions – fix positions.ts first (run with --check)');
}

const triumphKeys: [string, string][] = [
  ['optimal', 'Latest (optimal-8)'],
  ['optimal@m=maze-lin-v1c', 'Experimental (maze-lin-v1c leaf model)'],
  ['optimal6', 'Last Gen (optimal-6, HEAD frozen copy)'],
];
const onlyEngines = arg('engines')?.split(',');
const engines: Engine[] = [...triumphKeys.filter(([k]) => !onlyEngines || onlyEngines.includes(k)).map(([k, t]) => triumphEngine(k, t))];
if (!onlyEngines || onlyEngines.includes(BLITZ_ENGINE.id)) engines.push(blitzEngine());

// JIT warm-up (untimed, results discarded): one mid-game search and one exact-window solve per engine, so the first
// timed decision of an engine does not pay for compiling the search / solver code. Memos are cleared before every timed call.
const WARMUP: Record<Mode, string[]> = { bust: ['C2-crowded-small-card', 'L6-low'], undo: ['U1-wild-all-loaded'] };
for (const e of engines) {
  for (const id of WARMUP[e.mode]) {
    const b = built.find((x) => x.spec.id === id)!;
    e.decider.chooseForSimulation(copyOf(b.compact), rankIndex(b.spec.card));
  }
  e.solver?.clearMemo();
}

const smoke = arg('smoke')?.split(',');
const selected = smoke ? built.filter((b) => smoke.includes(b.spec.id)) : built;
const results: PositionResult[] = [];
for (const b of selected) {
  const t = tables.get(b.spec.id)!;
  const engs = engines.filter((e) => e.mode === b.spec.mode);
  const er: EngineResult[] = engs.map((e) => runEngine(b, t, e));
  runWarm(
    b,
    engs.map((e, i) => ({ e, res: er[i]! })),
  );
  for (const res of er) {
    console.log(
      `${b.spec.id.padEnd(32)} ${res.engine.padEnd(24)} ${String(res.chosen).padEnd(12)} legal=${yn(res.legal)} bust=${yn(res.busts)} avoid=${yn(res.avoidableBust)} ${res.valueSource} ${res.decisionMs} ms (cpu ${res.decisionCpuMs})${res.warm ? ` warm→${res.warm.chosen} (${res.warm.sharedPresolve ? 'shared pre-solve' : `pre-solve ${res.warm.ponderMs} ms`})` : ''}${res.error ? ` ERROR ${res.error}` : ''}`,
    );
  }
  const blitz = engs.find((e) => e.mode === 'undo');
  const recovery = b.spec.prev && blitz ? runRecovery(b, blitz) : null;
  if (recovery) console.log(`   recovery: plan ${recovery.plan ? recovery.plan.replaceMove : 'none'}${recovery.error ? ` ERROR ${recovery.error}` : ''}`);
  results.push({
    id: b.spec.id,
    category: b.spec.category,
    mode: b.spec.mode,
    title: b.spec.title,
    description: b.spec.description,
    watch: b.spec.watch,
    board: boardLabel(b.columns),
    card: b.spec.card,
    cardsLeft: b.cardsLeft,
    remainingAfter: countsLabel(b.remainingAfter),
    outOfPlay: `${b.gone.reduce((a, c) => a + c, 0)} cards out of play: ${countsLabel(b.gone)}`,
    history: { clears: [...b.spec.history.clears], busts: [...b.spec.history.busts], stays: [...b.spec.history.stays], handPoints: b.handPoints, bonus: b.spec.history.bonus, bonusRuns: b.bonusRuns },
    holds: b.spec.holds,
    busts: b.spec.busts,
    streak: b.spec.streak,
    score: b.spec.score,
    problems: [...b.problems],
    legalMoves: t.legal.map((m) => ({ move: m.label, bust: m.bust, clears: m.clears, points: m.points, gameOver: m.gameOver })),
    refusedCandidates: t.refused.length,
    nonBustingExists: t.nonBustingExists,
    compactMismatches: t.mismatches,
    engines: er,
    recovery,
  });
}

const c = process.cpuUsage(cpu0);
const meta = {
  generatedAt: new Date().toISOString(),
  commit: (() => {
    try {
      return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    } catch {
      return 'unknown';
    }
  })(),
  cpu: `${cpus()[0]?.model ?? 'cpu'} × ${cpus().length}`,
  node: process.version,
  cpuSeconds: round((c.user + c.system) / 1e6, 1),
  jitWarmup: WARMUP,
};
console.log(`CPU ${meta.cpuSeconds} s`);

const jsonPath = arg('out') ?? (smoke ? undefined : join(HERE, 'stress-results.json'));
const mdPath = arg('md') ?? (smoke ? undefined : join(HERE, 'STRESS.md'));
if (jsonPath) {
  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        meta,
        engines: engines.map((e) => ({ key: e.key, tier: e.tier, mode: e.mode, label: e.label, model: e.model, searchSha256: e.searchSha256, ponderExpanded: e.ponderExpanded, pondersInBenchmark: e.ponders })),
        method:
          'decision = chooseForSimulation (ponderExpanded 0, cold memo); values = solveEndgame || search + pickBest (cold memo); legality = gameEngine.applyCard on the pre-card GameState; warm = solver.stateValue(pre-card, ponderExpanded) then the decision again (bust mode, exact window, cold solve incomplete)',
        positions: results,
        undoModeStructure: structure,
        sessionUndo: undoChecks,
      },
      (_k, v) => (v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v),
      2,
    ),
  );
  console.log(`wrote ${jsonPath}`);
}
if (mdPath) {
  mkdirSync(dirname(mdPath), { recursive: true });
  writeFileSync(mdPath, md(results, engines, undoChecks, structure, meta));
  console.log(`wrote ${mdPath}`);
}
if (smoke) for (const u of undoChecks) console.log(`${u.id}: ${u.verdict}`);
