/**
 * Weighted ridge regression, one weight vector per cards-remaining phase.
 * Pure TypeScript (normal equations + Cholesky) – NF ≈ 85 makes this trivial.
 * Features are standardised for the solve and the weights folded back to raw
 * feature space so evaluation stays a plain dot product.
 */
import { NF, NUM_PHASES, phaseOf } from '../engine/features';
import type { Dataset } from './rollouts';

export interface FitResult {
  /** Row-major [phase][feature]. */
  readonly weights: Float64Array;
  readonly perPhase: readonly { phase: number; rows: number; trainR2: number; holdoutR2: number; holdoutRmse: number }[];
  readonly holdoutR2: number;
  readonly holdoutRmse: number;
}

/** Solve A x = b for symmetric positive-definite A (in place Cholesky). */
function solveSpd(A: Float64Array, b: Float64Array, n: number): Float64Array {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j]!;
      for (let k = 0; k < j; k++) sum -= L[i * n + k]! * L[j * n + k]!;
      if (i === j) {
        L[i * n + i] = Math.sqrt(Math.max(sum, 1e-12));
      } else {
        L[i * n + j] = sum / L[j * n + j]!;
      }
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = b[i]!;
    for (let k = 0; k < i; k++) sum -= L[i * n + k]! * y[k]!;
    y[i] = sum / L[i * n + i]!;
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i]!;
    for (let k = i + 1; k < n; k++) sum -= L[k * n + i]! * x[k]!;
    x[i] = sum / L[i * n + i]!;
  }
  return x;
}

export function fitValueModel(data: Dataset, options: { lambda?: number; holdoutFraction?: number; seed?: number } = {}): FitResult {
  const lambda = options.lambda ?? 1e-3;
  const holdoutFraction = options.holdoutFraction ?? 0.2;
  let seed = (options.seed ?? 1234) >>> 0;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  const weights = new Float64Array(NUM_PHASES * NF);
  const perPhase: { phase: number; rows: number; trainR2: number; holdoutR2: number; holdoutRmse: number }[] = [];
  const holdout = new Uint8Array(data.rows);
  for (let i = 0; i < data.rows; i++) holdout[i] = rnd() < holdoutFraction ? 1 : 0;

  let totalSse = 0;
  let totalSst = 0;
  let totalN = 0;

  for (let ph = 0; ph < NUM_PHASES; ph++) {
    // Rows of this phase.
    const idx: number[] = [];
    for (let i = 0; i < data.rows; i++) if (phaseOf(data.cardsRemaining[i]!) === ph) idx.push(i);
    const train = idx.filter((i) => holdout[i] === 0);
    const test = idx.filter((i) => holdout[i] === 1);
    if (train.length < NF * 2) {
      perPhase.push({ phase: ph, rows: idx.length, trainR2: 0, holdoutR2: 0, holdoutRmse: 0 });
      continue;
    }
    // Standardisation stats (weighted by row weight = 1; variance-based weighting hurt in practice).
    const mean = new Float64Array(NF);
    const sd = new Float64Array(NF);
    for (const i of train) for (let f = 0; f < NF; f++) mean[f]! += data.x[i * NF + f]!;
    for (let f = 0; f < NF; f++) mean[f]! /= train.length;
    for (const i of train) for (let f = 0; f < NF; f++) sd[f]! += (data.x[i * NF + f]! - mean[f]!) ** 2;
    for (let f = 0; f < NF; f++) sd[f] = Math.sqrt(sd[f]! / train.length);
    let yMean = 0;
    for (const i of train) yMean += data.y[i]!;
    yMean /= train.length;

    // Active features: non-constant (the bias is handled through centring).
    const active: number[] = [];
    for (let f = 1; f < NF; f++) if (sd[f]! > 1e-9) active.push(f);
    const m = active.length;
    const A = new Float64Array(m * m);
    const b = new Float64Array(m);
    const z = new Float64Array(m);
    for (const i of train) {
      for (let a = 0; a < m; a++) z[a] = (data.x[i * NF + active[a]!]! - mean[active[a]!]!) / sd[active[a]!]!;
      const yc = data.y[i]! - yMean;
      for (let a = 0; a < m; a++) {
        const za = z[a]!;
        b[a]! += za * yc;
        const row = a * m;
        for (let c = a; c < m; c++) A[row + c]! += za * z[c]!;
      }
    }
    for (let a = 0; a < m; a++) {
      for (let c = 0; c < a; c++) A[a * m + c] = A[c * m + a]!;
      A[a * m + a]! += lambda * train.length;
    }
    const wz = solveSpd(A, b, m);
    // Fold back to raw space: y = yMean + Σ wz_a (x_a − mean_a)/sd_a
    let bias = yMean;
    const off = ph * NF;
    for (let a = 0; a < m; a++) {
      const f = active[a]!;
      const wr = wz[a]! / sd[f]!;
      weights[off + f] = wr;
      bias -= wr * mean[f]!;
    }
    weights[off] = bias;

    const evalRows = (rows: number[]) => {
      let sse = 0;
      let sst = 0;
      let ym = 0;
      for (const i of rows) ym += data.y[i]!;
      ym /= Math.max(1, rows.length);
      for (const i of rows) {
        let pred = 0;
        for (let f = 0; f < NF; f++) pred += weights[off + f]! * data.x[i * NF + f]!;
        sse += (pred - data.y[i]!) ** 2;
        sst += (data.y[i]! - ym) ** 2;
      }
      return { sse, sst, n: rows.length };
    };
    const tr = evalRows(train);
    const te = evalRows(test);
    perPhase.push({
      phase: ph,
      rows: idx.length,
      trainR2: tr.sst > 0 ? 1 - tr.sse / tr.sst : 0,
      holdoutR2: te.sst > 0 ? 1 - te.sse / te.sst : 0,
      holdoutRmse: te.n > 0 ? Math.sqrt(te.sse / te.n) : 0,
    });
    totalSse += te.sse;
    totalSst += te.sst;
    totalN += te.n;
  }
  return {
    weights,
    perPhase,
    holdoutR2: totalSst > 0 ? 1 - totalSse / totalSst : 0,
    holdoutRmse: totalN > 0 ? Math.sqrt(totalSse / totalN) : 0,
  };
}
