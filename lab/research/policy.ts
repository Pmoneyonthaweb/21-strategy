/**
 * Policy construction and the decision-lab switches.
 *
 * The baseline path is the production search, unchanged. A switch may only
 * replace the ROOT pick with another root move when that move is within
 * `epsilon` points of the search's own choice, so:
 *  - the search values, safety filter, exact endgame and scoring are shared;
 *  - a switch can never rescue a move the search considers clearly worse;
 *  - turning the switch off reproduces the baseline move stream exactly.
 */
import {
  createSearchV2,
  DEEP_DEPTH_SCHEDULE,
  type SearchConfig,
  type SearchTelemetry,
} from '../../src/engine/strategyEngineV2';
import {
  compactApply,
  copyCompact,
  createCompactState,
  enumerateMoves,
  getCompactRules,
  moveHold,
  moveTarget,
  STEP,
  type CompactRules,
  type CompactState,
} from '../../src/engine/compactGame';
import { F_BUST, F_SCORED, F_T21, F_T5, F_T521, NUM_RANKS } from '../../src/engine/columnTable';
import { loadValueModel, stateValue, type ValueModelData } from '../../src/engine/valueModel';
import { engineSpec } from '../../scripts/engines';
import type { CandidateSpec, SwitchId } from './candidates';
import { LAB_MODELS } from './candidates';
import { isWeakLane } from './lanes';
import { setupFlexPick } from './setupFlex';
import { setupInteractionPick } from './setupInteraction';

export interface EngineBundle {
  readonly model: ValueModelData;
  readonly search: SearchConfig;
  readonly label: string;
}

/** Build the exact engine configuration named by a candidate. */
export function engineFor(spec: CandidateSpec): EngineBundle {
  const base = engineSpec(spec.engine);
  if (!base.search) throw new Error(`Candidate ${spec.id} needs a search engine`);
  let model: ValueModelData;
  if (spec.model === 'streak-full-v2') model = base.model!;
  else {
    const labModel = LAB_MODELS[spec.model];
    if (!labModel) throw new Error(`Unknown lab model ${spec.model}`);
    model = labModel;
  }
  let search: SearchConfig = base.search;
  if (spec.switch === 'pure-mean-endgame') search = { ...search, endgameTarget: undefined };
  // Close-decision compute increment over the production confidence settings.
  if (spec.switch === 'close-boost') {
    const boost = spec.params.boost ?? 4;
    const gap = spec.params.closeGap;
    search = {
      ...search,
      confidence: search.confidence
        ? { ...search.confidence, closeBoost: boost, closeGap: gap ?? search.confidence.closeGap }
        : undefined,
    };
  }
  // Fixed-allocation control: one uniform budget, no close-decision boost.
  if (spec.switch === 'fixed-nodes') {
    search = {
      ...search,
      nodeBudget: spec.params.nodeBudget ?? search.nodeBudget,
      confidence: search.confidence ? { ...search.confidence, closeBoost: 1 } : undefined,
    };
  }
  if (spec.switch === 'deep-search') {
    search = {
      ...search,
      nodeBudget: 32_000,
      depthSchedule: DEEP_DEPTH_SCHEDULE,
      confidence: search.confidence ? { ...search.confidence, closeBoost: 4 } : undefined,
    };
  }
  return { model, search, label: base.label };
}

export interface RootAction {
  readonly move: number;
  readonly value: number;
  readonly hold: number;
  readonly target: number;
  readonly scored: boolean;
  readonly bust: boolean;
  readonly twentyOne: boolean;
  readonly fiveCard: boolean;
  readonly fiveCard21: boolean;
  readonly gameOver: boolean;
  readonly reward: number;
}

export interface RootAnalysis {
  readonly card: number;
  readonly moves: readonly RootAction[];
  readonly values: readonly number[];
  readonly exact: boolean;
  readonly telemetry: SearchTelemetry | null;
  readonly chosen: number;
  readonly switchedFrom: number | null;
  readonly switchFired: SwitchId | null;
}

export interface PolicyTelemetry {
  decisions: number;
  /** Search nodes used by the policy (excludes exact-endgame expansions). */
  nodes: number;
  /** Lifetime close-decision boosts reported by the searcher. */
  closeBoosts: number;
  switches: number;
  holdDefers: number;
  holdResets: number;
  streakGuards: number;
  fiveChases: number;
  setupCompletions: number;
  setupReRanks: number;
  setupInteractions: number;
  nearTies: number;
}

export interface LabPolicy {
  readonly spec: CandidateSpec;
  readonly cr: CompactRules;
  readonly engine: EngineBundle;
  choose(s: CompactState, r: number): number;
  /** Root analysis of the most recent decision; diagnosis/replay only. */
  last: RootAnalysis | null;
  readonly telemetry: PolicyTelemetry;
}

const MOVE_BUF = new Int32Array(64);

/**
 * Fixed continuation policy used by every sampled estimate.
 *
 * It is the safe one-ply greedy projection of the baseline value model: no
 * model search, no random tie-breaking, and the production no-avoidable-bust
 * filter. The same policy is used for every action and every replay, so action
 * comparisons differ only in their first move.
 */
export function makeGreedyContinuation(model: ValueModelData, cr: CompactRules) {
  const vm = loadValueModel(model);
  const work = createCompactState(cr.rules.columnCount);
  return (s: CompactState, r: number): number => {
    const k = enumerateSafe(s, r, cr, MOVE_BUF);
    let best = MOVE_BUF[0]!;
    let bestValue = -Infinity;
    for (let i = 0; i < k; i++) {
      const move = MOVE_BUF[i]!;
      copyCompact(s, work);
      compactApply(work, r, moveHold(move), moveTarget(move), cr);
      const value = stateValue(vm, work, cr, STEP.gameOver);
      if (value > bestValue) {
        bestValue = value;
        best = move;
      }
    }
    return best;
  };
}

/**
 * Stronger continuation for the estimator audit: the production search at a
 * reduced node budget, without the exact endgame (the audit sample is outside
 * the endgame window, and an exact solve per rollout would make the run
 * unbounded). This is still a policy, not an oracle: it is used only to compare
 * greedy vs search continuation on the same positions.
 */
export function makeSearchContinuation(
  model: ValueModelData,
  cr: CompactRules,
  search: SearchConfig,
  nodeBudget: number,
) {
  const searcher = createSearchV2(loadValueModel(model), cr, {
    ...search,
    nodeBudget,
    endgame: undefined,
  });
  return (s: CompactState, r: number): number => searcher.chooseForSimulation(s, r);
}

/** Legal moves, with the production rule that a bust is dropped when anything safer exists. */
export function enumerateSafe(s: CompactState, r: number, cr: CompactRules, out: Int32Array): number {
  const k = enumerateRoot(s, r, cr, out);
  const T = cr.table;
  let safe = 0;
  for (let i = 0; i < k; i++) {
    const m = out[i]!;
    const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    if (!(T.flags[code * NUM_RANKS + r]! & F_BUST)) safe++;
  }
  if (safe === 0 || safe === k) return k;
  let j = 0;
  for (let i = 0; i < k; i++) {
    const m = out[i]!;
    const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    if (!(T.flags[code * NUM_RANKS + r]! & F_BUST)) out[j++] = m;
  }
  return j;
}

function enumerateRoot(s: CompactState, r: number, cr: CompactRules, out: Int32Array): number {
  return enumerateMoves(s, r, 1, cr, out);
}

export function makeLabPolicy(spec: CandidateSpec, recordRoot = false): LabPolicy {
  const engine = engineFor(spec);
  const cr = getCompactRules();
  const vm = loadValueModel(engine.model);
  const searcher = createSearchV2(vm, cr, engine.search);
  const telemetry: PolicyTelemetry = {
    decisions: 0,
    nodes: 0,
    closeBoosts: 0,
    switches: 0,
    holdDefers: 0,
    holdResets: 0,
    streakGuards: 0,
    fiveChases: 0,
    setupCompletions: 0,
    setupReRanks: 0,
    setupInteractions: 0,
    nearTies: 0,
  };
  const policy: LabPolicy = {
    spec,
    cr,
    engine,
    telemetry,
    last: null,
    choose(s: CompactState, r: number): number {
      telemetry.decisions++;
      if (
        spec.switch === 'baseline' ||
        spec.switch === 'pure-mean-endgame' ||
        spec.switch === 'deep-search' ||
        spec.switch === 'close-boost' ||
        spec.switch === 'fixed-nodes'
      ) {
        const move = searcher.chooseForSimulation(s, r);
        telemetry.nodes += searcher.lastSearchNodes;
        telemetry.closeBoosts = searcher.closeBoosts;
        policy.last = recordRoot ? recordRootAnalysis(s, r, move, searcher) : null;
        return move;
      }
      const k = searcher.rootMoveList(s, r, MOVE_BUF);
      if (k <= 1) {
        const move = MOVE_BUF[0]!;
        policy.last = recordRoot ? recordRootAnalysis(s, r, move, searcher) : null;
        return searcher.ponderMove(s, r, move);
      }
      const moves = MOVE_BUF.subarray(0, k);
      const exact = searcher.solveEndgame(s, r, moves, Infinity);
      let values: Float64Array;
      let tele: SearchTelemetry | null = null;
      if (exact) values = exact;
      else {
        const result = searcher.search(s, r, moves, Infinity);
        values = result.values;
        tele = result.telemetry;
      }
      telemetry.nodes += tele?.nodes ?? 0;
      telemetry.closeBoosts = searcher.closeBoosts;
      const base = searcher.pickBest(s, r, moves, values);
      const { pick, fired } = applySwitch(spec, s, r, cr, moves, values, base, telemetry);
      if (fired !== null && pick !== base) telemetry.switches++;
      policy.last = analyseRoot(s, r, moves, pick, values, tele, exact !== null, base, fired);
      return searcher.ponderMove(s, r, moves[pick]!);
    },
  };
  return policy;
}

function postState(s: CompactState, r: number, move: number, cr: CompactRules): RootAction {
  const work = createCompactState(s.cols.length);
  copyCompact(s, work);
  const reward = compactApply(work, r, moveHold(move), moveTarget(move), cr);
  const flags = STEP.flags;
  return {
    move,
    value: NaN,
    hold: moveHold(move),
    target: moveTarget(move),
    scored: (flags & F_SCORED) !== 0,
    bust: (flags & F_BUST) !== 0,
    twentyOne: (flags & F_T21) !== 0,
    fiveCard: (flags & F_T5) !== 0,
    fiveCard21: (flags & F_T521) !== 0,
    gameOver: STEP.gameOver,
    reward,
  };
}

function applySwitch(
  spec: CandidateSpec,
  s: CompactState,
  r: number,
  cr: CompactRules,
  moves: ArrayLike<number>,
  values: ArrayLike<number>,
  base: number,
  telemetry: PolicyTelemetry,
): { pick: number; fired: SwitchId | null } {
  const epsilon = spec.params.epsilon ?? 0;
  if (!(epsilon > 0)) return { pick: base, fired: null };
  if (spec.switch === 'setup-flex') {
    const picked = setupFlexPick(s, r, moves, values, base, epsilon, cr);
    if (picked.index !== base) {
      telemetry.setupReRanks++;
      return { pick: picked.index, fired: 'setup-flex' };
    }
    return { pick: base, fired: null };
  }
  if (spec.switch === 'setup-streak') {
    const picked = setupInteractionPick(s, r, moves, values, base, cr, {
      epsilon,
      scoredBoost: spec.params.scoredBoost ?? 0,
      holdValue: spec.params.holdValue ?? 0,
      clogPenalty: spec.params.clogPenalty ?? 0,
    });
    if (picked.index !== base) {
      telemetry.setupInteractions++;
      return { pick: picked.index, fired: 'setup-streak' };
    }
    return { pick: base, fired: null };
  }
  const baseValue = values[base]!;
  const chosen = postState(s, r, moves[base]!, cr);
  const chosenTarget = chosen.twentyOne || chosen.fiveCard21;
  let best: number | null = null;
  let bestValue = -Infinity;
  for (let i = 0; i < moves.length; i++) {
    if (i === base) continue;
    if (baseValue - values[i]! > epsilon) continue;
    telemetry.nearTies++;
    const action = postState(s, r, moves[i]!, cr);
    let eligible = false;
    if (spec.switch === 'hold-defer') {
      eligible = chosen.hold >= 0 && action.hold < 0 && !action.bust;
    } else if (spec.switch === 'streak-guard') {
      const minStreak = spec.params.minStreak ?? 2;
      eligible = s.streak >= minStreak && !chosen.scored && action.scored;
    } else if (spec.switch === 'five-chase') {
      eligible = !chosen.fiveCard && action.fiveCard && !action.bust;
    } else if (spec.switch === 'setup-completion') {
      eligible = !chosenTarget && (action.twentyOne || action.fiveCard21) && !action.bust;
    } else if (spec.switch === 'hold-reset') {
      // Never a busting placement, never when the search already chose a Hold.
      // `anyLane=1` drops the weak-lane restriction and tests the broader
      // "the search under-uses Holds as a reset" hypothesis.
      const anyLane = (spec.params.anyLane ?? 0) === 1;
      eligible =
        chosen.hold < 0 &&
        action.hold >= 0 &&
        !action.bust &&
        s.cols[action.hold] !== 0 &&
        (anyLane || isWeakLane(s.cols[action.hold]!));
    }
    if (!eligible) continue;
    if (values[i]! > bestValue) {
      bestValue = values[i]!;
      best = i;
    }
  }
  if (best === null) return { pick: base, fired: null };
  if (spec.switch === 'hold-defer') telemetry.holdDefers++;
  else if (spec.switch === 'streak-guard') telemetry.streakGuards++;
  else if (spec.switch === 'five-chase') telemetry.fiveChases++;
  else if (spec.switch === 'setup-completion') telemetry.setupCompletions++;
  else if (spec.switch === 'hold-reset') telemetry.holdResets++;
  return { pick: best, fired: spec.switch };
}

/**
 * Recompute the root values of the move the production search already chose.
 * Diagnosis only: the chosen move is returned untouched, so recording estimates
 * can never change a game. It is deliberately not used on the benchmark path.
 */
function recordRootAnalysis(
  s: CompactState,
  r: number,
  move: number,
  searcher: ReturnType<typeof createSearchV2>,
): RootAnalysis {
  const k = searcher.rootMoveList(s, r, MOVE_BUF);
  const moves = MOVE_BUF.subarray(0, k);
  if (k <= 1) {
    return analyseRoot(s, r, moves, 0, null, null, false, null, null);
  }
  const exact = searcher.solveEndgame(s, r, moves, Infinity);
  if (exact) {
    let picked = 0;
    for (let i = 0; i < k; i++) if (moves[i] === move) picked = i;
    return analyseRoot(s, r, moves, picked, exact, null, true, null, null);
  }
  const res = searcher.search(s, r, moves, Infinity);
  let picked = 0;
  for (let i = 0; i < k; i++) if (moves[i] === move) picked = i;
  return analyseRoot(s, r, moves, picked, res.values, res.telemetry, false, null, null);
}

function analyseRoot(
  s: CompactState,
  r: number,
  moves: ArrayLike<number> | null,
  picked: number,
  values: ArrayLike<number> | null,
  tele: SearchTelemetry | null = null,
  exact = false,
  base: number | null = null,
  fired: SwitchId | null = null,
): RootAnalysis {
  const list = moves ? Array.from(moves) : [];
  const actionList = list.map((m, i) => {
    const p = postState(s, r, m, getCompactRules());
    return { ...p, value: values ? values[i]! : NaN };
  });
  return {
    card: r,
    moves: actionList,
    values: values ? Array.from(values) : [],
    exact,
    telemetry: tele,
    chosen: picked,
    switchedFrom: base !== null && fired !== null && base !== picked ? base : null,
    switchFired: base !== null && base !== picked ? fired : null,
  };
}

/** Action descriptor for a move that was not returned by the current search (diagnosis). */
export function describeAction(s: CompactState, r: number, move: number): RootAction {
  return postState(s, r, move, getCompactRules());
}
