/**
 * NON-LINEAR value model (phase 5): a small MLP that corrects a piecewise-linear base model.
 *
 *     V(state) = V_linear(state) + outScale · MLP(inputs(state))
 *
 * Inputs = the first NET_BASE_FEATURES order-invariant features of features.ts (the set the base model
 * uses) + a canonical per-lane description. The histogram features ("one lane has hard 13", "one lane
 * has four cards") lose which total belongs to which card count; the per-lane block gives the network
 * the JOINT state of every lane. A lane's compact code is its complete state (card count, hard total,
 * has-Ace, all-sevens), so nothing about the board is hidden from the model.
 *
 * COLUMN-PERMUTATION INVARIANCE is exact by construction: the lanes are sorted into a canonical order
 * BEFORE any feature is computed (features.ts breaks some ties by lane index – e.g. which of two
 * equally paying lanes fires first in the chain model – so the base features alone are only invariant
 * up to such ties).
 *
 * The network was trained on Monte-Carlo returns of the search policy itself and on exact endgame
 * values (scripts/genReturns.ts, scripts/trainNet.ts); see the phase-5 report in the README.
 */
import { F_BUST, F_T5, F_T521, F_T777, NUM_RANKS, type ColumnTable } from './columnTable';
import type { CompactRules } from './compactGame';
import { NF_V2 } from './features';
import { mlpForward, mlpScratch, type MlpWeights } from './mlp';

export const NET_BASE_FEATURES = NF_V2;
export const NET_SLOT_FEATURES = 12;
export const NET_MAX_LANES = 4;
export const NET_INPUTS = NET_BASE_FEATURES + NET_MAX_LANES * NET_SLOT_FEATURES;
export const NET_INPUT_LAYOUT = 'f103+lanes4x12-v1';

export const NET_SLOT_NAMES: readonly string[] = ['empty', 'total', 'hard', 'soft', 'count', 'is4', 'is3', 'sevens', 'pBust', 'pScore', 'ePoints', 'pPremium'];

const PREMIUM = F_T5 | F_T521 | F_T777;

/** Serialised network (generated model files). Weights are column-major per layer, see training/mlp.ts. */
export interface NetModelData {
  readonly layout: typeof NET_INPUT_LAYOUT;
  readonly sizes: readonly number[];
  /** Divisor per input (inputs are scaled, never centred – zeros stay zeros). */
  readonly inputScale: readonly number[];
  readonly W: readonly (readonly number[])[];
  readonly b: readonly (readonly number[])[];
  /** Network output × outScale = points added to the linear base value. */
  readonly outScale: number;
}

export interface ValueNet {
  readonly weights: MlpWeights;
  readonly invScale: Float64Array;
  readonly outScale: number;
  readonly acts: Float64Array[];
  readonly input: Float64Array;
}

export function loadValueNet(data: NetModelData): ValueNet {
  if (data.layout !== NET_INPUT_LAYOUT) throw new Error(`Value net uses input layout "${data.layout}", this build supports "${NET_INPUT_LAYOUT}". Retrain.`);
  if (data.sizes[0] !== NET_INPUTS || data.sizes[data.sizes.length - 1] !== 1) throw new Error('Value net has the wrong shape');
  if (data.inputScale.length !== NET_INPUTS || data.W.length !== data.sizes.length - 1 || data.b.length !== data.W.length) throw new Error('Value net has the wrong shape');
  for (let l = 0; l < data.W.length; l++) {
    if (data.W[l]!.length !== data.sizes[l]! * data.sizes[l + 1]! || data.b[l]!.length !== data.sizes[l + 1]!) throw new Error(`Value net layer ${l} has the wrong shape`);
  }
  const invScale = new Float64Array(NET_INPUTS);
  for (let i = 0; i < NET_INPUTS; i++) {
    const s = data.inputScale[i]!;
    invScale[i] = s > 0 && Number.isFinite(s) ? 1 / s : 0;
  }
  return {
    weights: { sizes: [...data.sizes], W: data.W.map((w) => Float32Array.from(w)), b: data.b.map((x) => Float32Array.from(x)) },
    invScale,
    outScale: data.outScale,
    acts: mlpScratch(data.sizes),
    input: new Float64Array(NET_INPUTS),
  };
}

/**
 * Canonical lane order: non-empty lanes first, higher best total first, then more cards, then the code
 * itself. Any total order on codes gives invariance; this one keeps similar boards in similar slots.
 */
export function canonicalLanes(cols: Int32Array, T: ColumnTable, out: Int32Array): void {
  const nc = cols.length;
  for (let c = 0; c < nc; c++) out[c] = cols[c]!;
  // insertion sort, nc ≤ 4
  for (let i = 1; i < nc; i++) {
    const code = out[i]!;
    const key = laneKey(code, T);
    let j = i - 1;
    while (j >= 0 && laneKey(out[j]!, T) < key) {
      out[j + 1] = out[j]!;
      j--;
    }
    out[j + 1] = code;
  }
}

function laneKey(code: number, T: ColumnTable): number {
  if (code === 0) return -1;
  return (T.total[code]! * 8 + T.count[code]!) * 1024 + code;
}

/**
 * Append the per-lane block to `out` at NET_BASE_FEATURES. `lanes` must already be canonical
 * (canonicalLanes); `out[0 … NET_BASE_FEATURES)` must already hold the base features.
 */
export function laneInputs(lanes: Int32Array, deck: Int32Array, n: number, streak: number, cr: CompactRules, out: Float64Array | Float32Array): void {
  const T = cr.table;
  const invN = n > 0 ? 1 / n : 0;
  const nc = Math.min(lanes.length, NET_MAX_LANES);
  for (let c = 0; c < NET_MAX_LANES; c++) {
    const o = NET_BASE_FEATURES + c * NET_SLOT_FEATURES;
    for (let k = 0; k < NET_SLOT_FEATURES; k++) out[o + k] = 0;
    const code = c < nc ? lanes[c]! : 0;
    if (code === 0) {
      out[o] = 1;
      continue;
    }
    const cnt = T.count[code]!;
    out[o + 1] = T.total[code]! / 21;
    out[o + 2] = T.hard[code]! / 21;
    out[o + 3] = T.soft[code]!;
    out[o + 4] = cnt / 4;
    out[o + 5] = cnt === 4 ? 1 : 0;
    out[o + 6] = cnt === 3 ? 1 : 0;
    out[o + 7] = T.allSevens[code] === 1 ? cnt / 2 : 0;
    const base = code * NUM_RANKS;
    let bust = 0;
    let score = 0;
    let pts = 0;
    let premium = 0;
    for (let r = 0; r < NUM_RANKS; r++) {
      const k = deck[r]!;
      if (k === 0) continue;
      const f = T.flags[base + r]!;
      if (f & F_BUST) {
        bust += k;
        continue;
      }
      const p = T.points[base + r]!;
      if (p > 0) {
        score += k;
        pts += k * (p + cr.streakBonusAt(streak + 1, base + r));
        if (f & PREMIUM) premium += k;
      }
    }
    out[o + 8] = bust * invN;
    out[o + 9] = score * invN;
    out[o + 10] = (pts * invN) / 1000;
    out[o + 11] = premium * invN;
  }
}

/** Network correction in points for inputs already assembled in `net.input` (unscaled). */
export function netCorrection(net: ValueNet): number {
  const x = net.input;
  const s = net.invScale;
  for (let i = 0; i < NET_INPUTS; i++) x[i] = x[i]! * s[i]!;
  return net.outScale * mlpForward(net.weights, x, 0, net.acts);
}
