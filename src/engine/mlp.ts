/**
 * A small dependency-free multilayer perceptron (scalar output) – forward pass, back-propagation and
 * Adam – for the non-linear value model. Pure TypeScript on typed arrays so that training runs in Node
 * (no numpy / torch on the training machine) and inference runs unchanged in the browser.
 *
 * Layout: every layer stores its weights COLUMN-major, `W[i * out + o]` = weight from input i to unit o.
 * Feature vectors are sparse (one-hot total / card-count bins), and the inputs are only SCALED, never
 * mean-centred (the bias absorbs the mean), so zeros stay zeros and the first layer skips them.
 * Hidden activations are leaky ReLUs; the output is linear.
 */

export interface MlpWeights {
  /** Layer sizes including input and output: [inputs, h1, …, 1]. */
  readonly sizes: readonly number[];
  /** Per layer l (0-based): Float32Array(sizes[l] * sizes[l+1]), column-major (see above). */
  readonly W: Float32Array[];
  /** Per layer: Float32Array(sizes[l+1]). */
  readonly b: Float32Array[];
}

export const LEAK = 0.01;

/** Deterministic LCG in [0, 1). */
export function lcg(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function gaussian(rnd: () => number): number {
  let u = 0;
  while (u === 0) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
}

/** He initialisation; the output layer starts at zero so a residual model starts exactly at its base model. */
export function initMlp(sizes: readonly number[], seed: number): MlpWeights {
  if (sizes.length < 2 || sizes[sizes.length - 1] !== 1) throw new Error('MLP needs sizes [inputs, …, 1]');
  const rnd = lcg(seed);
  const W: Float32Array[] = [];
  const b: Float32Array[] = [];
  for (let l = 0; l + 1 < sizes.length; l++) {
    const nin = sizes[l]!;
    const nout = sizes[l + 1]!;
    const w = new Float32Array(nin * nout);
    if (l + 2 < sizes.length) {
      const sd = Math.sqrt(2 / nin);
      for (let i = 0; i < w.length; i++) w[i] = gaussian(rnd) * sd;
    }
    W.push(w);
    b.push(new Float32Array(nout));
  }
  return { sizes: [...sizes], W, b };
}

export function cloneMlp(m: MlpWeights): MlpWeights {
  return { sizes: [...m.sizes], W: m.W.map((w) => Float32Array.from(w)), b: m.b.map((x) => Float32Array.from(x)) };
}

export function mlpParamCount(sizes: readonly number[]): number {
  let k = 0;
  for (let l = 0; l + 1 < sizes.length; l++) k += sizes[l]! * sizes[l + 1]! + sizes[l + 1]!;
  return k;
}

/** Scratch activations for one forward pass (reuse across calls – the hot path allocates nothing). */
export function mlpScratch(sizes: readonly number[]): Float64Array[] {
  return sizes.slice(1).map((n) => new Float64Array(n));
}

/**
 * Forward pass. `x` holds the (already scaled) inputs at [xOff, xOff + sizes[0]).
 * `acts[l]` receives the activations of layer l + 1. Returns the scalar output.
 */
export function mlpForward(m: MlpWeights, x: ArrayLike<number>, xOff: number, acts: Float64Array[]): number {
  const L = m.W.length;
  // first layer: sparse over the inputs
  {
    const nin = m.sizes[0]!;
    const nout = m.sizes[1]!;
    const w = m.W[0]!;
    const a = acts[0]!;
    const bias = m.b[0]!;
    for (let o = 0; o < nout; o++) a[o] = bias[o]!;
    for (let i = 0; i < nin; i++) {
      const xi = x[xOff + i]!;
      if (xi === 0) continue;
      const base = i * nout;
      for (let o = 0; o < nout; o++) a[o]! += xi * w[base + o]!;
    }
    if (L > 1) for (let o = 0; o < nout; o++) if (a[o]! < 0) a[o]! *= LEAK;
  }
  for (let l = 1; l < L; l++) {
    const nin = m.sizes[l]!;
    const nout = m.sizes[l + 1]!;
    const w = m.W[l]!;
    const prev = acts[l - 1]!;
    const a = acts[l]!;
    const bias = m.b[l]!;
    for (let o = 0; o < nout; o++) a[o] = bias[o]!;
    for (let i = 0; i < nin; i++) {
      const pi = prev[i]!;
      if (pi === 0) continue;
      const base = i * nout;
      for (let o = 0; o < nout; o++) a[o]! += pi * w[base + o]!;
    }
    if (l < L - 1) for (let o = 0; o < nout; o++) if (a[o]! < 0) a[o]! *= LEAK;
  }
  return acts[L - 1]![0]!;
}

export interface TrainSet {
  /** Row-major scaled inputs, rows × dim. */
  readonly x: Float32Array;
  /** Targets (already in the units the network should output). */
  readonly y: Float32Array;
  /** Optional per-row weights. */
  readonly w?: Float32Array;
  readonly rows: number;
  readonly dim: number;
}

export interface TrainOptions {
  readonly hidden: readonly number[];
  readonly epochs: number;
  readonly batch?: number;
  readonly lr?: number;
  /** Final learning rate as a fraction of `lr` (cosine decay). */
  readonly lrFinal?: number;
  readonly weightDecay?: number;
  /** Huber threshold in target units (Infinity = plain squared error). */
  readonly huber?: number;
  readonly seed?: number;
  /** Rows used per epoch (a random subset each epoch; default all). */
  readonly rowsPerEpoch?: number;
  readonly onEpoch?: (e: { epoch: number; trainLoss: number; valRmse: number; valMae: number; seconds: number; best: boolean }) => void;
  /** Stop when the validation RMSE has not improved for this many epochs. */
  readonly patience?: number;
  /** Continue training from these weights instead of a fresh initialisation. */
  readonly init?: MlpWeights;
}

export function evaluateMlp(m: MlpWeights, data: TrainSet): { rmse: number; mae: number; bias: number } {
  const acts = mlpScratch(m.sizes);
  let sse = 0;
  let sae = 0;
  let sb = 0;
  let sw = 0;
  for (let i = 0; i < data.rows; i++) {
    const p = mlpForward(m, data.x, i * data.dim, acts);
    const e = p - data.y[i]!;
    const wt = data.w ? data.w[i]! : 1;
    sse += wt * e * e;
    sae += wt * Math.abs(e);
    sb += wt * e;
    sw += wt;
  }
  sw = Math.max(sw, 1e-12);
  return { rmse: Math.sqrt(sse / sw), mae: sae / sw, bias: sb / sw };
}

/** Mini-batch Adam with decoupled weight decay. Keeps (and returns) the weights with the best validation RMSE. */
export function trainMlp(train: TrainSet, val: TrainSet, opt: TrainOptions): { model: MlpWeights; bestValRmse: number; epochsRun: number } {
  const sizes = [train.dim, ...opt.hidden, 1];
  const m = opt.init ? cloneMlp(opt.init) : initMlp(sizes, opt.seed ?? 1);
  if (m.sizes.join() !== sizes.join()) throw new Error(`init weights have sizes ${m.sizes.join('-')}, expected ${sizes.join('-')}`);
  const L = m.W.length;
  const batch = opt.batch ?? 256;
  const lr0 = opt.lr ?? 1e-3;
  const lrFinal = opt.lrFinal ?? 0.05;
  const wd = opt.weightDecay ?? 0;
  const huber = opt.huber ?? Infinity;
  const rnd = lcg((opt.seed ?? 1) ^ 0x9e3779b9);
  const rowsPerEpoch = Math.min(train.rows, opt.rowsPerEpoch ?? train.rows);

  const gW = m.W.map((w) => new Float32Array(w.length));
  const gB = m.b.map((b) => new Float32Array(b.length));
  const mW = m.W.map((w) => new Float32Array(w.length));
  const vW = m.W.map((w) => new Float32Array(w.length));
  const mB = m.b.map((b) => new Float32Array(b.length));
  const vB = m.b.map((b) => new Float32Array(b.length));
  const acts = mlpScratch(sizes);
  const deltas = sizes.slice(1).map((n) => new Float64Array(n));
  const order = new Int32Array(train.rows);
  for (let i = 0; i < train.rows; i++) order[i] = i;

  const B1 = 0.9;
  const B2 = 0.999;
  const EPS = 1e-8;
  let step = 0;
  let best = cloneMlp(m);
  let bestVal = Infinity;
  let sinceBest = 0;
  let epochsRun = 0;
  const totalSteps = Math.ceil(rowsPerEpoch / batch) * opt.epochs;

  for (let epoch = 0; epoch < opt.epochs; epoch++) {
    const t0 = performance.now();
    // partial Fisher–Yates: the first rowsPerEpoch entries become a uniform random subset in random order
    for (let i = 0; i < rowsPerEpoch; i++) {
      const j = i + Math.floor(rnd() * (train.rows - i));
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    let lossSum = 0;
    let lossW = 0;
    for (let start = 0; start < rowsPerEpoch; start += batch) {
      const end = Math.min(rowsPerEpoch, start + batch);
      for (let l = 0; l < L; l++) {
        gW[l]!.fill(0);
        gB[l]!.fill(0);
      }
      let bw = 0;
      for (let q = start; q < end; q++) {
        const row = order[q]!;
        const xOff = row * train.dim;
        const pred = mlpForward(m, train.x, xOff, acts);
        const err = pred - train.y[row]!;
        const wt = train.w ? train.w[row]! : 1;
        bw += wt;
        const ae = Math.abs(err);
        let g: number;
        if (ae <= huber) {
          lossSum += wt * 0.5 * err * err;
          g = err;
        } else {
          lossSum += wt * huber * (ae - 0.5 * huber);
          g = err > 0 ? huber : -huber;
        }
        lossW += wt;
        // backward
        deltas[L - 1]![0] = g * wt;
        for (let l = L - 1; l >= 0; l--) {
          const nin = sizes[l]!;
          const nout = sizes[l + 1]!;
          const d = deltas[l]!;
          const gw = gW[l]!;
          const gb = gB[l]!;
          for (let o = 0; o < nout; o++) gb[o]! += d[o]!;
          if (l === 0) {
            for (let i = 0; i < nin; i++) {
              const xi = train.x[xOff + i]!;
              if (xi === 0) continue;
              const base = i * nout;
              for (let o = 0; o < nout; o++) gw[base + o]! += xi * d[o]!;
            }
          } else {
            const prev = acts[l - 1]!;
            const dPrev = deltas[l - 1]!;
            const w = m.W[l]!;
            for (let i = 0; i < nin; i++) {
              const pi = prev[i]!;
              const base = i * nout;
              let s = 0;
              for (let o = 0; o < nout; o++) {
                const dv = d[o]!;
                gw[base + o]! += pi * dv;
                s += w[base + o]! * dv;
              }
              // leaky-ReLU derivative (activations keep the sign of the pre-activation)
              dPrev[i] = pi > 0 ? s : pi < 0 ? s * LEAK : 0;
            }
          }
        }
      }
      // Adam step
      step++;
      const progress = step / totalSteps;
      const lr = lr0 * (lrFinal + (1 - lrFinal) * 0.5 * (1 + Math.cos(Math.PI * Math.min(1, progress))));
      const c1 = 1 - Math.pow(B1, step);
      const c2 = 1 - Math.pow(B2, step);
      const inv = 1 / Math.max(bw, 1e-12);
      for (let l = 0; l < L; l++) {
        const w = m.W[l]!;
        const g = gW[l]!;
        const m1 = mW[l]!;
        const v1 = vW[l]!;
        for (let i = 0; i < w.length; i++) {
          const gi = g[i]! * inv;
          const a = (m1[i] = B1 * m1[i]! + (1 - B1) * gi);
          const v = (v1[i] = B2 * v1[i]! + (1 - B2) * gi * gi);
          w[i] = w[i]! - lr * (a / c1 / (Math.sqrt(v / c2) + EPS) + wd * w[i]!);
        }
        const bb = m.b[l]!;
        const gb = gB[l]!;
        const m2 = mB[l]!;
        const v2 = vB[l]!;
        for (let i = 0; i < bb.length; i++) {
          const gi = gb[i]! * inv;
          const a = (m2[i] = B1 * m2[i]! + (1 - B1) * gi);
          const v = (v2[i] = B2 * v2[i]! + (1 - B2) * gi * gi);
          bb[i] = bb[i]! - lr * (a / c1 / (Math.sqrt(v / c2) + EPS));
        }
      }
    }
    const ev = evaluateMlp(m, val);
    epochsRun = epoch + 1;
    const improved = ev.rmse < bestVal - 1e-9;
    if (improved) {
      bestVal = ev.rmse;
      best = cloneMlp(m);
      sinceBest = 0;
    } else sinceBest++;
    opt.onEpoch?.({ epoch: epoch + 1, trainLoss: lossSum / Math.max(lossW, 1e-12), valRmse: ev.rmse, valMae: ev.mae, seconds: (performance.now() - t0) / 1000, best: improved });
    if (opt.patience !== undefined && sinceBest >= opt.patience) break;
  }
  return { model: best, bestValRmse: bestVal, epochsRun };
}
