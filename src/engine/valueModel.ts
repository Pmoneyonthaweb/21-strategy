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
import { canonicalLanes, laneInputs, loadValueNet, netCorrection, NET_BASE_FEATURES, type NetModelData } from './valueNet';
import type { ValueNet } from './valueNet';
import { laneTableValue, loadLaneTables, type LaneTableData, type LaneTables } from './laneTables';
import { noFurtherBustProbabilityFromFeatures } from './perfectModel';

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
  /**
   * Optional NON-LINEAR correction (phase 5, valueNet.ts): V = linear(weights) + net. Models without it are
   * the plain piecewise-linear models of phases 2–4 and evaluate exactly as before.
   */
  readonly net?: NetModelData;
  /** Optional LANE-TABLE correction (phase 5, laneTables.ts): per-lane-shape and lane-pair values, a few array reads per leaf. */
  readonly laneTables?: LaneTableData;
  /**
   * Evaluate on canonically ordered lanes (exact lane-permutation invariance). Always on for models with a
   * `net`; off for the models of phases 2–4, whose published results must stay reproducible bit for bit.
   */
  readonly canonicalLanes?: boolean;
  /** Hash of the rules the model was trained under (gameRules.rulesVersion); absent on models older than phase 5. */
  readonly rulesVersion?: string;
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
  /** Non-linear correction, or null for a plain linear model. */
  readonly net: ValueNet | null;
  /** Lane-table correction, or null. */
  readonly tables: LaneTables | null;
  /** Features are computed on canonically ordered lanes (every phase-5 model). */
  readonly canonical: boolean;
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
  let net: ValueNet | null = null;
  if (data.net) {
    if (!profile.linear) throw new Error(`Model "${data.name}": the non-linear correction is only defined for the linear SCORE objective`);
    if (data.featureCount !== NET_BASE_FEATURES) throw new Error(`Model "${data.name}": a value net needs a base model with ${NET_BASE_FEATURES} features`);
    net = loadValueNet(data.net);
  }
  let tables: LaneTables | null = null;
  if (data.laneTables) {
    if (!profile.linear) throw new Error(`Model "${data.name}": lane tables are only defined for the linear SCORE objective`);
    tables = loadLaneTables(data.laneTables);
  }
  return { data, profile, w, featureCount: data.featureCount, disabledGroups: data.disabledGroups ?? 0, net, tables, canonical: net !== null || tables !== null || data.canonicalLanes === true };
}

const feat = new Float64Array(NF);
const lanes = new Int32Array(8);

/**
 * Phase-5 models: the lanes are put into a canonical order BEFORE any feature is computed, so the value
 * is EXACTLY invariant to the lane order (features.ts breaks a few ties by lane index), then the linear
 * base is evaluated and – when the model has one – the network correction is added.
 */
function canonicalFuture(m: ValueModel, cols: Int32Array, deck: Int32Array, n: number, holds: number, busts: number, streak: number, cr: CompactRules): number {
  const sorted = cols.length === 4 ? LANES4 : lanes.subarray(0, cols.length);
  canonicalLanes(cols, cr.table, sorted);
  extractFeatures(sorted, deck, n, holds, busts, streak, 0, false, cr, feat, m.disabledGroups, m.featureCount);
  const off = phaseOf(n) * NF;
  const w = m.w;
  const count = m.featureCount;
  let v = 0;
  for (let i = 0; i < count; i++) v += w[off + i]! * feat[i]!;
  if (m.tables !== null) v += laneTableValue(m.tables, phaseOf(n), sorted, deck, n, cr.table);
  const net = m.net;
  if (net === null) return v;
  const x = net.input;
  for (let i = 0; i < NET_BASE_FEATURES; i++) x[i] = feat[i]!;
  laneInputs(sorted, deck, n, streak, cr, x);
  return v + netCorrection(net);
}
const LANES4 = new Int32Array(4);

const featAll = new Float64Array(NF);
/** Output of modelFutureAndHazard (module-level to stay allocation-free). */
export const LEAF = { value: 0, hazard: 0 };

/**
 * SAFETY-FIRST leaf: the value model's expected future points AND the estimated risk of at least one further
 * bust (1 − P(no further bust), calibrated model – perfectModel.ts), from ONE feature extraction of the full
 * feature set. Writes LEAF and returns LEAF.value.
 */
export function modelFutureAndHazard(m: ValueModel, cols: Int32Array, deck: Int32Array, n: number, holds: number, busts: number, streak: number, banked: number, cr: CompactRules): number {
  if (n <= 0) {
    LEAF.value = 0;
    LEAF.hazard = 0;
    return 0;
  }
  if (m.canonical) {
    // canonical models evaluate on sorted lanes; the hazard is a lane-order invariant quantity either way
    LEAF.value = modelFuture(m, cols, deck, n, holds, busts, streak, banked, cr);
    const sorted = cols.length === 4 ? LANES4 : lanes.subarray(0, cols.length);
    canonicalLanes(cols, cr.table, sorted);
    extractFeatures(sorted, deck, n, holds, busts, streak, 0, false, cr, featAll);
  } else {
    extractFeatures(cols, deck, n, holds, busts, streak, banked, m.profile.usesBankedScore, cr, featAll, m.disabledGroups, NF);
    const off = phaseOf(n) * NF;
    const w = m.w;
    let v = 0;
    for (let i = 0; i < m.featureCount; i++) v += w[off + i]! * featAll[i]!;
    LEAF.value = v;
  }
  LEAF.hazard = 1 - noFurtherBustProbabilityFromFeatures(featAll, n);
  return LEAF.value;
}

/** Expected future utility contribution F(state) (without the banked score for linear profiles). */
export function modelFuture(m: ValueModel, cols: Int32Array, deck: Int32Array, n: number, holds: number, busts: number, streak: number, banked: number, cr: CompactRules): number {
  if (n <= 0) return 0;
  if (m.canonical) return canonicalFuture(m, cols, deck, n, holds, busts, streak, cr);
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
