/**
 * LANE TABLES (phase 5): a non-linear value correction that costs almost nothing at a search leaf.
 *
 *   V(state) = V_linear(state)
 *            + Σ over lanes  ( A[phase][class] + B[phase][class] · P(next card scores here) + D[phase][class] · P(next card busts here) )
 *            + Σ over lane pairs  P2[phase][class_i][class_j]
 *
 * WHY. The linear model sees the board through marginal histograms ("one lane has hard 13", "one lane has
 * four cards") and therefore cannot tell a four-card 13 from a two-card 13 next to a four-card 9. A lane's
 * CLASS here is its complete future-relevant state (card count, hard total, soft Ace, all-sevens), so A/B/D
 * give every lane shape its own value as a function of its live outs, and P2 prices how two lanes work
 * together (competing for the same out, one feeding the chain of the other, a premium lane next to a
 * dead one). A small neural network on the same information (valueNet.ts) fits a little better but makes
 * a leaf ≈ 4 × more expensive in plain JavaScript; these tables are a handful of array reads.
 *
 * Exactly invariant to the lane order: sums over lanes and over unordered pairs of a symmetric table.
 * Trained by scripts/trainTables.ts on the phase-5 targets.
 */
import { CODE_SPACE, F_BUST, NUM_RANKS, unpackCode, type ColumnTable } from './columnTable';
import { NUM_PHASES } from './features';

export const LANE_TABLE_LAYOUT = 'lane-class-v1';

/** Future-relevant lane state → class key. An Ace that can no longer count 11 does not matter any more. */
export function laneClassKey(count: number, hard: number, soft: boolean, allSevens: boolean): number {
  return count + 8 * hard + (soft ? 256 : 0) + (allSevens ? 512 : 0);
}

export interface LaneTableData {
  readonly layout: typeof LANE_TABLE_LAYOUT;
  /** Class keys (laneClassKey) in table order; index 0 is reserved for the empty lane. */
  readonly classKeys: readonly number[];
  /** [phase][class] */
  readonly A: readonly (readonly number[])[];
  readonly B: readonly (readonly number[])[];
  readonly D: readonly (readonly number[])[];
  /** [phase][class_i * K + class_j], symmetric. */
  readonly P2: readonly (readonly number[])[];
}

export interface LaneTables {
  readonly K: number;
  /** column code → class index (−1 = unknown shape: contributes nothing). */
  readonly classOfCode: Int16Array;
  readonly A: Float64Array[];
  readonly B: Float64Array[];
  readonly D: Float64Array[];
  readonly P2: Float64Array[];
}

export function loadLaneTables(data: LaneTableData): LaneTables {
  if (data.layout !== LANE_TABLE_LAYOUT) throw new Error(`Lane tables use layout "${data.layout}", this build supports "${LANE_TABLE_LAYOUT}". Retrain.`);
  const K = data.classKeys.length;
  if (K < 1 || data.classKeys[0] !== 0) throw new Error('Lane tables: class 0 must be the empty lane');
  for (const t of [data.A, data.B, data.D]) if (t.length !== NUM_PHASES || t.some((row) => row.length !== K)) throw new Error('Lane tables have the wrong shape');
  if (data.P2.length !== NUM_PHASES || data.P2.some((row) => row.length !== K * K)) throw new Error('Lane tables have the wrong shape');
  const byKey = new Map<number, number>();
  data.classKeys.forEach((key, i) => byKey.set(key, i));
  // a column code IS (card count, hard total, has-Ace, all-sevens) – see columnTable.ts – so the class follows from the code alone
  const classOfCode = new Int16Array(CODE_SPACE).fill(-1);
  classOfCode[0] = 0;
  for (let code = 1; code < CODE_SPACE; code++) {
    const c = unpackCode(code);
    const idx = byKey.get(laneClassKey(c.cardCount, c.hardTotal, c.hasAce && c.hardTotal + 10 <= 21, c.allSevens));
    if (idx !== undefined) classOfCode[code] = idx;
  }
  const f = (rows: readonly (readonly number[])[]) => rows.map((r) => Float64Array.from(r));
  return { K, classOfCode, A: f(data.A), B: f(data.B), D: f(data.D), P2: f(data.P2) };
}

const cls = new Int32Array(8);

/** The correction in points for a chance-node state. Allocation-free. */
export function laneTableValue(L: LaneTables, phase: number, cols: Int32Array, deck: Int32Array, n: number, T: ColumnTable): number {
  const nc = cols.length;
  const invN = n > 0 ? 1 / n : 0;
  const A = L.A[phase]!;
  const B = L.B[phase]!;
  const D = L.D[phase]!;
  const P2 = L.P2[phase]!;
  const K = L.K;
  let v = 0;
  for (let c = 0; c < nc; c++) {
    const code = cols[c]!;
    const k = L.classOfCode[code]!;
    cls[c] = k;
    if (k < 0) continue;
    if (code === 0) {
      v += A[0]!;
      continue;
    }
    const base = code * NUM_RANKS;
    let bust = 0;
    let score = 0;
    for (let r = 0; r < NUM_RANKS; r++) {
      const cnt = deck[r]!;
      if (cnt === 0) continue;
      if (T.flags[base + r]! & F_BUST) bust += cnt;
      else if (T.points[base + r]! > 0) score += cnt;
    }
    v += A[k]! + B[k]! * score * invN + D[k]! * bust * invN;
  }
  for (let i = 0; i < nc; i++) {
    const ki = cls[i]!;
    if (ki < 0) continue;
    for (let j = i + 1; j < nc; j++) {
      const kj = cls[j]!;
      if (kj >= 0) v += P2[ki <= kj ? ki * K + kj : kj * K + ki]!;
    }
  }
  return v;
}
