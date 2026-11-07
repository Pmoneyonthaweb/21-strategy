/**
 * Forced-action analysis of one decision.
 *
 * Every plausible legal action is played from the SAME visible state and then
 * continued with the SAME fixed safe-greedy policy. Sampled continuations use
 * one shared set of without-replacement rank orders per decision, so action
 * differences are not contaminated by different future cards (common random
 * numbers). When the decision is inside the exact endgame window, the exact
 * expected final score is computed instead, and the sampled estimate is checked
 * against it for calibration.
 *
 * The real deck suffix is evaluated in a separately labelled `hindsight` field.
 * It is never used for live decisions, screening or holdout estimates.
 */
import {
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
import { F_BUST, F_T5, F_T521, NUM_RANKS, unpackCode } from '../../src/engine/columnTable';
import { cloggedLanes, deadLaneCount, isWeakLane } from './lanes';
import { createRng, rankAt } from '../../src/engine/cards';
import { endgameSolverFor } from '../../src/engine/endgameSolver';
import { applyMove, type Decision } from './play';
import { makeGreedyContinuation } from './policy';
import { BASELINE, type CandidateSpec } from './candidates';
import { engineFor } from './policy';
import { hash } from './hash';

export interface ActionEstimate {
  readonly move: number;
  readonly hold: number;
  readonly target: number;
  readonly reward: number;
  readonly scored: boolean;
  readonly bust: boolean;
  readonly twentyOne: boolean;
  readonly fiveCard: boolean;
  readonly fiveCard21: boolean;
  readonly gameOver: boolean;
  readonly safe: boolean;
  /** Holds left for the continuation after this action (a Hold+placement spends one). */
  readonly postHolds: number;
  readonly mean: number;
  readonly se: number;
  readonly exact: boolean;
  /** Fraction of remaining rank copies that have a safe landing after this move. */
  readonly cover: number;
  /** Lanes with >=3 cards and a hard total >= 18 after this move. */
  readonly clogged: number;
  /** Lanes that can only still take an ace after this move (2+ cards, hard total 20). */
  readonly deadLanes: number;
  /** For a Hold move: the held lane is short on useful futures (clogged high, or dead). */
  readonly heldWeak: boolean;
  readonly hindsight: number | null;
  /** Per-rollout final scores, aligned across actions (diagnosis only). */
  readonly samples: readonly number[];
}

export interface DecisionAnalysis {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly rank: number;
  readonly cardsLeft: number;
  readonly streak: number;
  readonly holds: number;
  readonly lives: number;
  readonly score: number;
  readonly chosen: number;
  readonly chosenValue: number;
  readonly best: number;
  readonly bestValue: number;
  readonly regret: number;
  readonly regretSe: number;
  readonly regretLower: number;
  readonly exact: boolean;
  readonly sampleCount: number;
  readonly actions: readonly ActionEstimate[];
  readonly features: DecisionFeatures;
  readonly engine: {
    readonly chosen: number;
    readonly best: number;
    readonly gap: number;
    readonly exact: boolean;
    readonly depth: number;
    readonly nodes: number;
  };
  /** Best move under the production endgame objective (E[score] + 1,500 × P(>=9,000)). */
  readonly targetBest: number | null;
  readonly hindsightChosen: number | null;
  readonly hindsightBest: number | null;
}

export interface DecisionFeatures {
  readonly forcedBust: boolean;
  readonly chosenBust: boolean;
  readonly chosenScored: boolean;
  readonly scoringAvailable: boolean;
  readonly fiveCardAvailable: boolean;
  readonly fiveCardChosen: boolean;
  readonly holdChosen: boolean;
  readonly holdAlternative: boolean;
  readonly bestHold: boolean;
  readonly bestScored: boolean;
  readonly bestFive: boolean;
  readonly streakBefore: number;
  readonly complementAvailable: boolean;
  readonly tenComplementAvailable: boolean;
  readonly coverChosen: number;
  readonly coverBest: number;
  readonly cloggedChosen: number;
  readonly cloggedBest: number;
  readonly deadLanesChosen: number;
  readonly deadLanesBest: number;
  /** Some safe Hold+placement clears a weak lane. */
  readonly weakHoldAvailable: boolean;
  /** The estimated-best action is a Hold that clears a weak lane. */
  readonly bestHoldWeak: boolean;
  readonly late: boolean;
  readonly targetTradeoff: boolean;
}

export interface AnalysisOptions {
  readonly rollouts: number;
  readonly sampleSeed: number;
  /** Include the real-suffix hindsight estimate (replay command only). */
  readonly hindsight?: readonly number[];
  /**
   * Verification only: use the shared sampled continuations even inside the
   * exact window, so the sample can be compared with the exact answer. Never
   * set on a benchmark, replay ranking or live path.
   */
  readonly forceSample?: boolean;
  /**
   * Continuation policy for the sampled arms. Defaults to the fixed safe-greedy
   * projection; audit runs may pass a stronger policy to measure how much of an
   * estimated gain is policy error rather than a property of the position.
   */
  readonly continuation?: (s: CompactState, r: number) => number;
  /**
   * Audit only: draw a separate set of without-replacement rank orders for each
   * action instead of sharing one set (removes common random numbers).
   * Action estimates are then independent, so the paired standard error is not
   * available and the unpaired `sqrt(se_best^2 + se_chosen^2)` is reported.
   */
  readonly independentOrders?: boolean;
}

const exactSolverCache: {
  pure: ReturnType<typeof endgameSolverFor> | null;
  target: ReturnType<typeof endgameSolverFor> | null;
  cr: CompactRules | null;
} = { pure: null, target: null, cr: null };

function exactSolvers(cr: CompactRules) {
  if (!exactSolverCache.pure || exactSolverCache.cr !== cr) {
    exactSolverCache.pure = endgameSolverFor(cr, 20, 0, false, { safeOnly: true });
    exactSolverCache.target = endgameSolverFor(cr, 20, 0, false, {
      safeOnly: true,
      target: { score: 9000, bonus: 1500 },
    });
    exactSolverCache.cr = cr;
  }
  return { pure: exactSolverCache.pure, target: exactSolverCache.target };
}

/** All legal moves, with safe ones marked. Never returns an empty list. */
export function legalActions(s: CompactState, r: number, cr: CompactRules): number[] {
  const buf = new Int32Array(64);
  const k = enumerateMoves(s, r, 1, cr, buf);
  return Array.from(buf.subarray(0, k));
}

export function actionIsSafe(s: CompactState, r: number, move: number, cr: CompactRules): boolean {
  const hold = moveHold(move);
  const target = moveTarget(move);
  const code = hold === target ? 0 : s.cols[target]!;
  return (cr.table.flags[code * NUM_RANKS + r]! & F_BUST) === 0;
}

export function rankOrder(deck: Int32Array, rng: () => number): Uint8Array {
  let n = 0;
  for (let r = 0; r < NUM_RANKS; r++) n += deck[r]!;
  const out = new Uint8Array(n);
  let k = 0;
  for (let r = 0; r < NUM_RANKS; r++) for (let i = 0; i < deck[r]!; i++) out[k++] = r;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = out[i]!;
    out[i] = out[j]!;
    out[j] = t;
  }
  return out;
}

/** One continuation with an explicitly supplied rank order. */
export function rolloutWithOrder(
  root: CompactState,
  choose: (s: CompactState, r: number) => number,
  cr: CompactRules,
  order: Uint8Array,
  work: CompactState,
): number {
  copyCompact(root, work);
  for (const r of order) {
    work.deck[r]!--;
    work.n--;
    const m = choose(work, r);
    const out = applyMoveInPlace(work, r, m, cr);
    if (out === 'over') break;
  }
  return work.score;
}

function applyMoveInPlace(work: CompactState, r: number, move: number, cr: CompactRules): 'over' | 'continue' {
  // compactApply mutates the state and sets STEP; that is the simulator's path.
  const gameOver = compactApplyLocal(work, r, move, cr);
  return gameOver ? 'over' : 'continue';
}

import { compactApply } from '../../src/engine/compactGame';
function compactApplyLocal(work: CompactState, r: number, move: number, cr: CompactRules): boolean {
  compactApply(work, r, moveHold(move), moveTarget(move), cr);
  return STEP.gameOver;
}

function cover(s: CompactState, cr: CompactRules): number {
  const T = cr.table;
  let safeCopies = 0;
  let total = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const copies = s.deck[r]!;
    if (!copies) continue;
    total += copies;
    let safe = false;
    for (let c = 0; c < s.cols.length && !safe; c++) {
      if (!(T.flags[s.cols[c]! * NUM_RANKS + r]! & F_BUST)) safe = true;
    }
    if (!safe && s.holds > 0 && s.cols.some((code) => code !== 0)) safe = true;
    if (safe) safeCopies += copies;
  }
  return total === 0 ? 1 : safeCopies / total;
}



function neededRank(s: CompactState): boolean {
  for (const code of s.cols) {
    if (code === 0) continue;
    const u = unpackCode(code);
    const total = u.hardTotal + (u.hasAce && u.hardTotal + 10 <= 21 ? 10 : 0);
    const need = 21 - total;
    if (need >= 1 && need <= 10 && s.deck[need - 1]! > 0) return true;
  }
  return false;
}

function tenComplement(s: CompactState): boolean {
  // a lane at exactly 11 with tens left: any ten-value card completes 21
  if (s.deck[9]! <= 0) return false;
  for (const code of s.cols) {
    if (code === 0) continue;
    const u = unpackCode(code);
    const hard = u.hardTotal;
    const soft = hard + 10;
    if (hard === 11 || (u.hasAce && soft === 11 && hard === 1)) return true;
  }
  return false;
}

export function analyseDecision(
  decision: Decision,
  seed: number,
  index: number,
  candidate: CandidateSpec,
  options: AnalysisOptions,
): DecisionAnalysis {
  const cr = getCompactRules();
  const spec = candidate.switch === 'baseline' ? BASELINE : candidate;
  const engine = engineFor(spec);
  const greedy = options.continuation ?? makeGreedyContinuation(engine.model, cr);
  const s = decision.state;
  const r = decision.rank;
  const moves = legalActions(s, r, cr);
  const rollouts = options.rollouts;
  if (!Number.isInteger(rollouts) || rollouts < 2 || rollouts > 256) throw new Error('Invalid rollout count');
  const rng = createRng(parseInt(hash(['decision-analysis-v1', options.sampleSeed, seed, index, decision.turn]).slice(0, 8), 16));

  const exact = !options.forceSample && s.n + 1 <= 12;
  const safeMoves = moves.filter((m) => actionIsSafe(s, r, m, cr));
  const evaluationMoves = safeMoves.length ? safeMoves : moves;
  let exactValues: Float64Array | null = null;
  let targetBest: number | null = null;
  if (exact) {
    const solvers = exactSolvers(cr);
    if (solvers.pure) {
      const res = solvers.pure.solve(s, r, evaluationMoves, Infinity);
      if (res.telemetry.complete) {
        exactValues = new Float64Array(evaluationMoves.length);
        for (let i = 0; i < evaluationMoves.length; i++) exactValues[i] = res.values[i]! + s.score;
        if (solvers.target) {
          const t = solvers.target.solve(s, r, evaluationMoves, Infinity);
          if (t.telemetry.complete) {
            let bestIdx = 0;
            for (let i = 1; i < t.values.length; i++) if (t.values[i]! > t.values[bestIdx]!) bestIdx = i;
            targetBest = evaluationMoves[bestIdx]!;
          }
        }
      }
    }
  }

  // Shared without-replacement orders for every action.
  const postStates = new Map<number, CompactState>();
  for (const m of moves) postStates.set(m, applyMove(s, r, m).state);
  const orders: Uint8Array[] = [];
  if (!exactValues && !options.independentOrders) {
    for (let k = 0; k < rollouts; k++) {
      const base = postStates.get(moves[0]!)!;
      orders.push(rankOrder(base.deck, rng));
    }
  }
  // Independent arm: each action draws its own orders, so a shared lucky or
  // unlucky continuation cannot create a spurious action difference.
  const ordersByMove = new Map<number, Uint8Array[]>();
  if (!exactValues && options.independentOrders) {
    for (const m of moves) {
      const base = postStates.get(m)!;
      const own = createRng(
        parseInt(hash(['decision-analysis-independent-v1', options.sampleSeed, seed, index, decision.turn, m]).slice(0, 8), 16),
      );
      const list: Uint8Array[] = [];
      for (let k = 0; k < rollouts; k++) list.push(rankOrder(base.deck, own));
      ordersByMove.set(m, list);
    }
  }

  const estimates: ActionEstimate[] = moves.map((m) => {
    const applied = applyMove(s, r, m);
    const post = applied.state;
    const actionExact = exactValues ? exactValues[evaluationMoves.indexOf(m)] ?? NaN : NaN;
    let mean = actionExact;
    let se = 0;
    let samples: number[] = [];
    if (!Number.isFinite(mean)) {
      if (applied.gameOver) {
        mean = post.score;
        samples = Array.from({ length: rollouts }, () => post.score);
      } else {
        const work = createCompactState(post.cols.length);
        let sum = 0;
        let sumSq = 0;
        const orderList = options.independentOrders ? ordersByMove.get(m)! : orders;
        for (const order of orderList) {
          const value = rolloutWithOrder(post, greedy, cr, order, work);
          samples.push(value);
          sum += value;
          sumSq += value * value;
        }
        mean = sum / samples.length;
        if (samples.length > 1) {
          const variance = (sumSq - (sum * sum) / samples.length) / (samples.length - 1);
          se = Math.sqrt(Math.max(0, variance) / samples.length);
        }
      }
    } else {
      samples = Array.from({ length: rollouts }, () => mean);
    }
    return {
      move: m,
      hold: moveHold(m),
      target: moveTarget(m),
      reward: applied.reward,
      scored: (applied.flags & 2) !== 0,
      bust: (applied.flags & 1) !== 0,
      twentyOne: (applied.flags & 8) !== 0,
      fiveCard: (applied.flags & F_T5) !== 0,
      fiveCard21: (applied.flags & F_T521) !== 0,
      gameOver: applied.gameOver,
      safe: actionIsSafe(s, r, m, cr),
      postHolds: post.holds,
      mean,
      se,
      exact: exactValues !== null,
      cover: cover(post, cr),
      clogged: cloggedLanes(post.cols),
      deadLanes: deadLaneCount(post.cols),
      heldWeak: moveHold(m) >= 0 ? isWeakLane(s.cols[moveHold(m)]!) : false,
      hindsight: options.hindsight ? hindsightValue(post, greedy, cr, options.hindsight) : null,
      samples,
    };
  });

  const chosenEstimate = estimates.find((a) => a.move === decision.move);
  if (!chosenEstimate) throw new Error(`Recorded move ${decision.move} is not in the legal action list`);
  // Compare only against actions the production policy may take.
  const allowed = estimates.filter((a) => a.safe);
  const pool = allowed.length ? allowed : estimates;
  const best = pool.reduce((a, b) => (b.mean > a.mean ? b : a));
  const chosen = chosenEstimate;
  const diffMean = best.mean - chosen.mean;
  let regretSe = 0;
  if (!exactValues && options.independentOrders) {
    // Estimates come from different card draws, so they cannot be paired.
    regretSe = Math.sqrt(best.se * best.se + chosen.se * chosen.se);
  } else if (!exactValues) {
    const diffs = best.samples.map((v, k) => v - (chosen.samples[k] ?? v));
    const dMean = diffs.reduce((a, b) => a + b, 0) / Math.max(1, diffs.length);
    const dVar = diffs.length > 1
      ? diffs.reduce((acc, d) => acc + (d - dMean) ** 2, 0) / (diffs.length - 1)
      : 0;
    regretSe = Math.sqrt(Math.max(0, dVar) / Math.max(1, diffs.length));
  }
  const regretLower = diffMean - 1.96 * regretSe;

  const engineRoot = decision.root;
  const engineBest = engineRoot && engineRoot.values.length ? Math.max(...engineRoot.values) : NaN;
  const engineChosen = engineRoot && engineRoot.values.length
    ? engineRoot.values[engineRoot.moves.findIndex((a) => a.move === decision.move)] ?? NaN
    : NaN;

  const features: DecisionFeatures = {
    forcedBust: !moves.some((m) => actionIsSafe(s, r, m, cr)),
    chosenBust: chosen.bust,
    chosenScored: chosen.scored,
    scoringAvailable: estimates.some((a) => a.scored),
    fiveCardAvailable: estimates.some((a) => a.fiveCard && !a.bust),
    fiveCardChosen: chosen.fiveCard,
    holdChosen: chosen.hold >= 0,
    holdAlternative: pool.some((a) => a.hold < 0 && a.mean >= chosen.mean - 1e-9),
    bestHold: best.hold >= 0,
    bestScored: best.scored,
    bestFive: best.fiveCard,
    streakBefore: s.streak,
    complementAvailable: neededRank(s),
    tenComplementAvailable: tenComplement(s),
    coverChosen: chosen.cover,
    coverBest: best.cover,
    cloggedChosen: chosen.clogged,
    cloggedBest: best.clogged,
    deadLanesChosen: chosen.deadLanes,
    deadLanesBest: best.deadLanes,
    weakHoldAvailable: pool.some((a) => a.hold >= 0 && a.heldWeak && !a.bust),
    bestHoldWeak: best.hold >= 0 && best.heldWeak,
    late: exact,
    targetTradeoff: targetBest !== null && targetBest === chosen.move && best.move !== chosen.move,
  };

  return {
    seed,
    index,
    turn: decision.turn,
    rank: r,
    cardsLeft: s.n,
    streak: s.streak,
    holds: s.holds,
    lives: s.busts,
    score: s.score,
    chosen: chosen.move,
    chosenValue: chosen.mean,
    best: best.move,
    bestValue: best.mean,
    regret: diffMean,
    regretSe,
    regretLower,
    exact: exactValues !== null,
    sampleCount: exactValues ? 0 : rollouts,
    actions: estimates,
    features,
    engine: {
      chosen: engineChosen,
      best: engineBest,
      gap: engineBest - engineChosen,
      exact: engineRoot?.exact ?? false,
      depth: engineRoot?.telemetry?.depth ?? 0,
      nodes: engineRoot?.telemetry?.nodes ?? 0,
    },
    targetBest,
    hindsightChosen: chosen.hindsight,
    hindsightBest: options.hindsight ? best.hindsight : null,
  };
}

function hindsightValue(
  post: CompactState,
  greedy: (s: CompactState, r: number) => number,
  cr: CompactRules,
  suffix: readonly number[],
): number {
  const work = createCompactState(post.cols.length);
  copyCompact(post, work);
  for (const r of suffix) {
    if (work.deck[r]! <= 0) continue;
    work.deck[r]!--;
    work.n--;
    const m = greedy(work, r);
    compactApply(work, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
  return work.score;
}

/** A human-readable line for a move, using the visible state before the action. */
export function moveLabel(_s: CompactState, rank: number, move: number): string {
  const hold = moveHold(move);
  const target = moveTarget(move);
  const card = rankAt(rank);
  return hold < 0 ? `${card} → col ${target + 1}` : `STAY col ${hold + 1}, ${card} → col ${target + 1}`;
}

