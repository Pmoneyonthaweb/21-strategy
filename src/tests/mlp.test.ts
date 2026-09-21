/**
 * engine/mlp.ts – the dependency-free MLP behind the non-linear value model. The public API has no
 * gradient accessor, so a numerical gradient check is not possible; the tests pin BEHAVIOUR instead:
 *
 *  - a fresh network outputs exactly 0 (a residual model starts exactly at its base model);
 *  - the sparse forward pass (zero inputs / zero activations are skipped) equals a naive dense one;
 *  - training learns a non-linear target that a linear model cannot, deterministically.
 */
import { describe, expect, it } from 'vitest';
import { createRng } from '../engine/cards';
import { LEAK, evaluateMlp, initMlp, mlpForward, mlpParamCount, mlpScratch, trainMlp, type MlpWeights, type TrainSet } from '../engine/mlp';

function normal(rng: () => number): number {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** The textbook forward pass: every input, every unit, no shortcuts. Same summation order as mlp.ts (inputs ascending). */
function denseForward(m: MlpWeights, x: ArrayLike<number>, xOff: number): number {
  let prev: number[] = [];
  for (let i = 0; i < m.sizes[0]!; i++) prev.push(x[xOff + i]!);
  const L = m.W.length;
  for (let l = 0; l < L; l++) {
    const nout = m.sizes[l + 1]!;
    const next: number[] = [];
    for (let o = 0; o < nout; o++) {
      let a: number = m.b[l]![o]!;
      for (let i = 0; i < prev.length; i++) a += prev[i]! * m.W[l]![i * nout + o]!;
      next.push(l < L - 1 && a < 0 ? a * LEAK : a);
    }
    prev = next;
  }
  return prev[0]!;
}

/** Random weights in EVERY layer (initMlp leaves the output layer at zero, which would hide everything behind it). */
function randomMlp(sizes: readonly number[], seed: number): MlpWeights {
  const rng = createRng(seed);
  const m = initMlp(sizes, seed);
  for (const w of m.W) for (let i = 0; i < w.length; i++) w[i] = normal(rng) * 0.7;
  for (const b of m.b) for (let i = 0; i < b.length; i++) b[i] = normal(rng) * 0.3;
  return m;
}

describe('initMlp', () => {
  it('starts with an all-zero output layer: the forward output is exactly 0 for any input', () => {
    const sizes = [9, 7, 4, 1];
    const m = initMlp(sizes, 11);
    expect(m.sizes).toEqual(sizes);
    expect(m.W.map((w) => w.length)).toEqual([63, 28, 4]);
    expect(m.b.map((b) => b.length)).toEqual([7, 4, 1]);
    expect(mlpParamCount(sizes)).toBe(63 + 7 + 28 + 4 + 4 + 1);
    expect(m.W[2]!.every((w) => w === 0)).toBe(true);
    for (const b of m.b) expect(b.every((v) => v === 0)).toBe(true);
    // the hidden layers are NOT zero (He initialisation) – otherwise no gradient would ever reach them
    expect(m.W[0]!.filter((w) => w !== 0).length).toBe(63);
    expect(m.W[1]!.filter((w) => w !== 0).length).toBe(28);

    const rng = createRng(12);
    const acts = mlpScratch(sizes);
    const x = new Float64Array(9);
    for (let t = 0; t < 50; t++) {
      for (let i = 0; i < x.length; i++) x[i] = normal(rng) * 10;
      expect(Math.abs(mlpForward(m, x, 0, acts))).toBe(0);
      expect(acts[0]!.some((a) => a !== 0)).toBe(true); // … although the hidden units are active
    }
  });

  it('is deterministic in its seed and rejects networks without a scalar output', () => {
    expect(Array.from(initMlp([5, 6, 1], 3).W[0]!)).toEqual(Array.from(initMlp([5, 6, 1], 3).W[0]!));
    expect(Array.from(initMlp([5, 6, 1], 3).W[0]!)).not.toEqual(Array.from(initMlp([5, 6, 1], 4).W[0]!));
    expect(() => initMlp([5, 6, 2], 1)).toThrow();
    expect(() => initMlp([5], 1)).toThrow();
  });
});

describe('mlpForward', () => {
  it('skipping zero inputs and zero activations does not change the result (vs a naive dense pass)', () => {
    const rng = createRng(21);
    for (const sizes of [[12, 1], [12, 8, 1], [12, 8, 5, 1]]) {
      const m = randomMlp(sizes, 100 + sizes.length);
      if (sizes.length > 2) {
        // one dead hidden unit (activation exactly 0) → the inner layers take their skip path too
        for (let i = 0; i < sizes[0]!; i++) m.W[0]![i * sizes[1]! + 2] = 0;
        m.b[0]![2] = 0;
      }
      const acts = mlpScratch(sizes);
      const rows = 200;
      const dim = sizes[0]!;
      const x = new Float32Array(rows * dim);
      let zeros = 0;
      for (let row = 0; row < rows; row++) {
        // row 0: all zeros (biases only); row 1: dense; the rest: 0 … 100 % zeros, like the one-hot feature vectors
        const pZero = row === 0 ? 1 : row === 1 ? 0 : rng();
        for (let i = 0; i < dim; i++) {
          const zero = rng() < pZero;
          x[row * dim + i] = zero ? 0 : normal(rng) * 3;
          if (zero) zeros++;
        }
      }
      expect(zeros).toBeGreaterThan(rows * dim * 0.3);
      const distinct = new Set<number>();
      for (let row = 0; row < rows; row++) {
        const got = mlpForward(m, x, row * dim, acts); // also covers the row offset
        const want = denseForward(m, x, row * dim);
        expect(Number.isFinite(got)).toBe(true);
        // same terms in the same order – the skipped ones are exact zeros – so the result is bit-identical
        expect(got).toBe(want);
        if (sizes.length > 2) expect(acts[0]![2]).toBe(0);
        distinct.add(got);
      }
      expect(distinct.size).toBeGreaterThan(rows * 0.7); // (the all-zero rows share one output)
    }
  });

  it('hidden units are leaky ReLUs, the output is linear', () => {
    // 1 input → 1 hidden unit (weight 1) → output (weight 1): f(x) = x for x ≥ 0, LEAK · x below
    const m = initMlp([1, 1, 1], 1);
    m.W[0]![0] = 1;
    m.W[1]![0] = 1;
    const acts = mlpScratch(m.sizes);
    expect(mlpForward(m, [2], 0, acts)).toBe(2);
    expect(mlpForward(m, [-2], 0, acts)).toBeCloseTo(-2 * LEAK, 12);
    // no hidden layer: a plain linear model, negative outputs are not squashed
    const lin = initMlp([2, 1], 1);
    lin.W[0]!.set([3, -4]);
    lin.b[0]![0] = 0.5;
    expect(mlpForward(lin, [1, 2], 0, mlpScratch(lin.sizes))).toBe(3 - 8 + 0.5);
  });
});

describe('trainMlp', () => {
  const DIM = 6;
  /** y = max(0, x0) · x1 + 0.5 · |x2|; x3 … x5 are sparse distractors. */
  function synthetic(rows: number, seed: number): TrainSet {
    const rng = createRng(seed);
    const x = new Float32Array(rows * DIM);
    const y = new Float32Array(rows);
    for (let i = 0; i < rows; i++) {
      const o = i * DIM;
      for (let j = 0; j < 3; j++) x[o + j] = normal(rng);
      for (let j = 3; j < DIM; j++) x[o + j] = rng() < 0.7 ? 0 : normal(rng);
      y[i] = Math.max(0, x[o]!) * x[o + 1]! + 0.5 * Math.abs(x[o + 2]!);
    }
    return { x, y, rows, dim: DIM };
  }
  function stats(d: TrainSet): { mean: number; sd: number; rms: number } {
    let s = 0;
    let ss = 0;
    for (let i = 0; i < d.rows; i++) {
      s += d.y[i]!;
      ss += d.y[i]! * d.y[i]!;
    }
    const mean = s / d.rows;
    return { mean, sd: Math.sqrt(ss / d.rows - mean * mean), rms: Math.sqrt(ss / d.rows) };
  }
  const train = synthetic(8000, 1);
  const holdOut = synthetic(2000, 2);
  const target = stats(holdOut);

  it('learns a non-linear target: hold-out RMSE < 40 % of the target spread within a few epochs on 8,000 rows', () => {
    // before training the network predicts 0, so its error is the root mean square of the target itself
    expect(evaluateMlp(initMlp([DIM, 24, 12, 1], 5), holdOut).rmse).toBeCloseTo(target.rms, 9);

    const curve: number[] = [];
    const t0 = performance.now();
    const fit = trainMlp(train, holdOut, { hidden: [24, 12], epochs: 6, batch: 64, lr: 5e-3, seed: 5, onEpoch: (e) => curve.push(e.valRmse) });
    const seconds = (performance.now() - t0) / 1000;
    console.log(
      `[mlp] target sd ${target.sd.toFixed(4)}; hold-out RMSE per epoch ${curve.map((v) => v.toFixed(4)).join(' ')} ` +
        `→ best ${fit.bestValRmse.toFixed(4)} = ${((100 * fit.bestValRmse) / target.sd).toFixed(1)} % of the target sd (${seconds.toFixed(1)} s)`,
    );
    expect(fit.epochsRun).toBe(6);
    expect(curve.length).toBe(6);
    expect(fit.bestValRmse).toBeLessThan(0.4 * target.sd);
    expect(fit.bestValRmse).toBe(Math.min(...curve));
    expect(curve[curve.length - 1]!).toBeLessThan(curve[0]!);
    // the returned weights ARE the best epoch's weights
    const again = evaluateMlp(fit.model, holdOut);
    expect(again.rmse).toBeCloseTo(fit.bestValRmse, 12);
    expect(Math.abs(again.bias)).toBeLessThan(0.1 * target.sd);
    expect(again.mae).toBeLessThan(again.rmse);
  }, 120_000);

  it('the bar needs the hidden layers: the same training without them (a linear model) stays above 70 %', () => {
    const fit = trainMlp(train, holdOut, { hidden: [], epochs: 6, batch: 64, lr: 5e-3, seed: 5 });
    console.log(`[mlp] linear model on the same data: hold-out RMSE ${fit.bestValRmse.toFixed(4)} = ${((100 * fit.bestValRmse) / target.sd).toFixed(1)} % of the target sd`);
    expect(fit.bestValRmse).toBeGreaterThan(0.7 * target.sd);
    expect(fit.bestValRmse).toBeLessThan(target.rms); // … although it does learn the linear part
  }, 120_000);

  it('is deterministic: same data, options and seed → the same weights; `init` continues from given weights', () => {
    const small = synthetic(1000, 3);
    const opt = { hidden: [8], epochs: 2, batch: 50, lr: 3e-3, seed: 9 } as const;
    const a = trainMlp(small, holdOut, opt);
    const b = trainMlp(small, holdOut, opt);
    expect(b.bestValRmse).toBe(a.bestValRmse);
    for (let l = 0; l < a.model.W.length; l++) {
      expect(Array.from(b.model.W[l]!)).toEqual(Array.from(a.model.W[l]!));
      expect(Array.from(b.model.b[l]!)).toEqual(Array.from(a.model.b[l]!));
    }
    const other = trainMlp(small, holdOut, { ...opt, seed: 10 });
    expect(Array.from(other.model.W[0]!)).not.toEqual(Array.from(a.model.W[0]!));

    // two more epochs from those weights: better than where they started, and `init` itself is not touched
    const before = Array.from(a.model.W[0]!);
    const more = trainMlp(small, holdOut, { ...opt, init: a.model });
    expect(Array.from(a.model.W[0]!)).toEqual(before);
    expect(more.bestValRmse).toBeLessThan(a.bestValRmse);
    expect(() => trainMlp(small, holdOut, { ...opt, hidden: [9], init: a.model })).toThrow();
  }, 120_000);
});
