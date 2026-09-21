/**
 * Learned value function V(state) = expected future utility, as a
 * piecewise-linear model over the features in features.ts (one weight vector
 * per cards-remaining phase). Evaluates in a few microseconds.
 *
 * Models are produced by the training pipeline (src/training) and stored as
 * generated TypeScript in src/strategies/, together with their provenance.
 */
import type { ProfileId } from '../config/strategyProfiles';
import { PROFILE_CANDIDATES, type StrategyProfile } from '../config/strategyProfiles';
import type { CompactRules, CompactState } from './compactGame';
import { extractFeatures, NF, NF_V1, NF_V2, NUM_PHASES, phaseOf } from './features';
import { compactApply, enumerateMoves, moveHold, moveTarget, STEP } from './compactGame';
import { NUM_RANKS } from './columnTable';

export interface ValueModelData {
  readonly name: string;
  readonly version: number;
  readonly profileId: ProfileId;
  /** Which PROFILE_CANDIDATES entry produced the training targets. */
  readonly profileKey: string;
  readonly featureCount: number;
  readonly phases: number;
  /** FEATURE_GROUP bitmask of feature groups that were disabled in training (ablation models). */
  readonly disabledGroups?: number;
  /** Row-major [phase][feature] weights. */
  readonly weights: readonly number[];
  readonly provenance: {
    readonly trainedAt: string;
    readonly trainSet: string;
    readonly states: number;
    readonly rolloutsPerState: number;
    readonly rolloutPolicy: string;
    readonly iteration: number;
    readonly streakFormula: string;
    readonly stackingMode: string;
    readonly notes?: string;
  };
  readonly validation?: {
    readonly set: string;
    readonly games: number;
    readonly meanScore: number;
    readonly medianScore: number;
    readonly perfectRate: number;
  };
  /** Validation of the SEARCH policy (what the live engine runs). */
  readonly searchValidation?: {
    readonly set: string;
    readonly games: number;
    readonly meanScore: number;
    readonly medianScore: number;
    readonly perfectRate: number;
  };
}

export interface ValueModel {
  readonly data: ValueModelData;
  readonly profile: StrategyProfile;
  /** Row-major [phase][NF] weights (older, shorter models are zero-padded). */
  readonly w: Float64Array;
  /** How many leading features this model actually uses. */
  readonly featureCount: number;
  readonly disabledGroups: number;
}

export function loadValueModel(data: ValueModelData): ValueModel {
  // Feature sets are append-only: a model trained on the first k features is evaluated on exactly those.
  // Feature sets are append-only: a model trained on an earlier set uses a prefix of the current one.
  if (data.featureCount !== NF && data.featureCount !== NF_V2 && data.featureCount !== NF_V1) {
    throw new Error(`Model "${data.name}" was trained with ${data.featureCount} features; this build supports ${NF_V1}, ${NF_V2} or ${NF}. Retrain.`);
  }
  if (data.phases !== NUM_PHASES || data.weights.length !== NUM_PHASES * data.featureCount) throw new Error(`Model "${data.name}" has the wrong shape`);
  const profile = PROFILE_CANDIDATES[data.profileKey];
  if (!profile) throw new Error(`Model "${data.name}" refers to unknown profile ${data.profileKey}`);
  const w = new Float64Array(NUM_PHASES * NF);
  for (let p = 0; p < NUM_PHASES; p++) for (let f = 0; f < data.featureCount; f++) w[p * NF + f] = data.weights[p * data.featureCount + f]!;
  return { data, profile, w, featureCount: data.featureCount, disabledGroups: data.disabledGroups ?? 0 };
}

const feat = new Float64Array(NF);

/** Expected future utility contribution F(state) (without the banked score for linear profiles). */
export function modelFuture(m: ValueModel, cols: Int32Array, deck: Int32Array, n: number, holds: number, busts: number, streak: number, banked: number, cr: CompactRules): number {
  if (n <= 0) return 0;
  extractFeatures(cols, deck, n, holds, busts, streak, banked, m.profile.usesBankedScore, cr, feat, m.disabledGroups, m.featureCount);
  const off = phaseOf(n) * NF;
  const w = m.w;
  const count = m.featureCount;
  let v = 0;
  for (let i = 0; i < count; i++) v += w[off + i]! * feat[i]!;
  return v;
}

/**
 * Value of a chance-node state in utility units:
 *   linear profile : banked + F(state)          (terminal: banked)
 *   non-linear     : F(state, banked)           (terminal: utility(banked))
 */
export function stateValue(m: ValueModel, s: CompactState, cr: CompactRules, gameOver: boolean): number {
  if (gameOver || s.n <= 0) return m.profile.utility(s.score);
  const f = modelFuture(m, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, cr);
  return m.profile.linear ? s.score + f : f;
}

const MOVE_BUF = new Int32Array(64);

/**
 * One-ply greedy policy over the value model: argmax over legal moves of
 * V(state after the move). Used as the rollout policy in training and as
 * the instant fallback of the V2 engine. Allocation-free.
 */
export function chooseMoveValueGreedy(s: CompactState, r: number, m: ValueModel, cr: CompactRules): number {
  const k = enumerateMoves(s, r, 1, cr, MOVE_BUF);
  if (k === 1) return MOVE_BUF[0]!;
  let best = MOVE_BUF[0]!;
  let bestV = -Infinity;
  for (let i = 0; i < k; i++) {
    const mv = MOVE_BUF[i]!;
    const v = valueAfterMove(s, r, mv, m, cr);
    if (v > bestV) {
      bestV = v;
      best = mv;
    }
  }
  return best;
}

const D1_MOVES = new Int32Array(64);

/**
 * Depth-1 expectimax over the value model: for each root move, average over
 * every possible next rank (exact deck probabilities) of the best one-ply
 * greedy reply. ~250 leaf evaluations per decision; used as the rollout /
 * behaviour policy in training because it is far less myopic than the greedy
 * policy while staying cheap. Allocation-free.
 */
export function chooseMoveValueD1(s: CompactState, r: number, m: ValueModel, cr: CompactRules): number {
  const k = enumerateMoves(s, r, 1, cr, MOVE_BUF);
  if (k === 1) return MOVE_BUF[0]!;
  let best = MOVE_BUF[0]!;
  let bestV = -Infinity;
  for (let i = 0; i < k; i++) {
    const mv = MOVE_BUF[i]!;
    const hold = moveHold(mv);
    const target = moveTarget(mv);
    const savedHold = hold >= 0 ? s.cols[hold]! : 0;
    const savedTarget = s.cols[target]!;
    const holds = s.holds;
    const holdsUsed = s.holdsUsed;
    const busts = s.busts;
    const streak = s.streak;
    const score = s.score;
    compactApply(s, r, hold, target, cr);
    let v: number;
    if (STEP.gameOver || s.n <= 0) {
      v = m.profile.utility(s.score);
    } else {
      // Chance node over the next card.
      let sum = 0;
      const n = s.n;
      for (let r2 = 0; r2 < NUM_RANKS; r2++) {
        const c = s.deck[r2]!;
        if (c === 0) continue;
        s.deck[r2] = c - 1;
        s.n = n - 1;
        const k2 = enumerateMoves(s, r2, 2, cr, D1_MOVES);
        let bestReply = -Infinity;
        for (let j = 0; j < k2; j++) {
          const vv = valueAfterMove(s, r2, D1_MOVES[j]!, m, cr);
          if (vv > bestReply) bestReply = vv;
        }
        s.deck[r2] = c;
        s.n = n;
        sum += c * bestReply;
      }
      v = sum / n;
    }
    if (hold >= 0) s.cols[hold] = savedHold;
    s.cols[target] = savedTarget;
    s.holds = holds;
    s.holdsUsed = holdsUsed;
    s.busts = busts;
    s.streak = streak;
    s.score = score;
    if (v > bestV) {
      bestV = v;
      best = mv;
    }
  }
  return best;
}

/** V(state after applying move) with make/unmake; `s` is restored before returning. */
export function valueAfterMove(s: CompactState, r: number, mv: number, m: ValueModel, cr: CompactRules): number {
  const hold = moveHold(mv);
  const target = moveTarget(mv);
  const savedHold = hold >= 0 ? s.cols[hold]! : 0;
  const savedTarget = s.cols[target]!;
  const holds = s.holds;
  const holdsUsed = s.holdsUsed;
  const busts = s.busts;
  const streak = s.streak;
  const score = s.score;
  compactApply(s, r, hold, target, cr);
  const v = stateValue(m, s, cr, STEP.gameOver);
  if (hold >= 0) s.cols[hold] = savedHold;
  s.cols[target] = savedTarget;
  s.holds = holds;
  s.holdsUsed = holdsUsed;
  s.busts = busts;
  s.streak = streak;
  s.score = score;
  return v;
}
