/**
 * PHASE 5 control experiment: the SAME piecewise-linear model class as phases 2–4 (103 features, six
 * cards-remaining phases, ridge regression), refitted on the phase-5 targets – Monte-Carlo returns of the
 * search policy + exact endgame values (scripts/genReturns.ts) – instead of rollouts of the V1 heuristic.
 *
 *   npx tsx scripts/trainLinearReturns.ts --name optimal-lin-v1 --data training-data/gen1
 *
 * It separates the two possible sources of a better value function: BETTER TARGETS (this model – free at
 * inference, identical leaf cost) versus a NON-LINEAR model class (scripts/trainNet.ts – slower leaves).
 * Normal equations are accumulated while streaming over the shards, so memory stays small.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { FEATURE_NAMES, NF, NUM_PHASES, PHASE_BOUNDS, phaseOf } from '../src/engine/features';
import { loadValueModel, type ValueModelData } from '../src/engine/valueModel';
import { NET_BASE_FEATURES, NET_INPUT_LAYOUT } from '../src/engine/valueNet';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { arg, gitCommit } from './simulate';
import { COL_EXACT, COL_GAME, COL_N, COL_Y, ROW_SIZE } from './genReturns';

const name = arg('name');
if (!name) throw new Error('--name is required');
const dataDirs = (arg('data') ?? '').split(',').filter(Boolean);
if (dataDirs.length === 0) throw new Error('--data <dir[,dir…]> is required');
const baseName = arg('base', 'streak-full-v2')!;
const base = STRATEGY_MODELS[baseName];
if (!base || base.net) throw new Error(`Unknown or non-linear base model "${baseName}"`);
const lambda = Number(arg('lambda', '1e-3'));
const holdoutMod = Number(arg('holdout-mod', '10'));
const exactWeight = Number(arg('exact-weight', '3'));
const F = NET_BASE_FEATURES;

function* shards(): Generator<Float32Array> {
  for (const dir of dataDirs) {
    for (const f of readdirSync(dir).sort()) {
      if (f.startsWith('meta-') && f.endsWith('.json')) {
        const meta = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { layout: string; rowSize: number; rulesVersion: string };
        if (meta.layout !== NET_INPUT_LAYOUT || meta.rowSize !== ROW_SIZE) throw new Error(`${dir}/${f}: unexpected data layout`);
        if (meta.rulesVersion !== rulesVersion(GAME_RULES)) throw new Error(`${dir}/${f}: generated under other rules (${meta.rulesVersion})`);
      }
      if (!f.endsWith('.f32')) continue;
      const buf = readFileSync(`${dir}/${f}`);
      yield new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    }
  }
}
const isHoldout = (p: Float32Array, o: number) => p[o + COL_GAME]! % holdoutMod === 0;
const targetOf = (p: Float32Array, o: number) => (p[o + COL_EXACT]! === p[o + COL_EXACT]! ? p[o + COL_EXACT]! : p[o + COL_Y]!);
const weightOf = (p: Float32Array, o: number) => (p[o + COL_EXACT]! === p[o + COL_EXACT]! ? exactWeight : 1);

// pass 1: per-phase means / standard deviations of the features and the target (training rows only)
const cnt = new Float64Array(NUM_PHASES);
const mean = Array.from({ length: NUM_PHASES }, () => new Float64Array(F));
const sq = Array.from({ length: NUM_PHASES }, () => new Float64Array(F));
const yMean = new Float64Array(NUM_PHASES);
let rows = 0;
for (const p of shards()) {
  for (let o = 0; o < p.length; o += ROW_SIZE) {
    rows++;
    if (isHoldout(p, o)) continue;
    const ph = phaseOf(p[o + COL_N]!);
    const w = weightOf(p, o);
    cnt[ph]! += w;
    yMean[ph]! += w * targetOf(p, o);
    const m = mean[ph]!;
    const s = sq[ph]!;
    for (let f = 0; f < F; f++) {
      const v = p[o + f]!;
      m[f]! += w * v;
      s[f]! += w * v * v;
    }
  }
}
const sd = Array.from({ length: NUM_PHASES }, () => new Float64Array(F));
const active: number[][] = [];
for (let ph = 0; ph < NUM_PHASES; ph++) {
  const c = Math.max(cnt[ph]!, 1e-12);
  yMean[ph]! /= c;
  const a: number[] = [];
  for (let f = 0; f < F; f++) {
    mean[ph]![f]! /= c;
    sd[ph]![f] = Math.sqrt(Math.max(0, sq[ph]![f]! / c - mean[ph]![f]! ** 2));
    if (f > 0 && sd[ph]![f]! > 1e-9) a.push(f);
  }
  active.push(a);
}
console.log(`\n=== trainLinearReturns "${name}" · ${rows.toLocaleString()} rows · λ ${lambda} · exact rows weighted ×${exactWeight}`);

// pass 2: normal equations per phase
const A = active.map((a) => new Float64Array(a.length * a.length));
const B = active.map((a) => new Float64Array(a.length));
const z = new Float64Array(F);
for (const p of shards()) {
  for (let o = 0; o < p.length; o += ROW_SIZE) {
    if (isHoldout(p, o)) continue;
    const ph = phaseOf(p[o + COL_N]!);
    const a = active[ph]!;
    const m = a.length;
    const w = weightOf(p, o);
    for (let i = 0; i < m; i++) z[i] = (p[o + a[i]!]! - mean[ph]![a[i]!]!) / sd[ph]![a[i]!]!;
    const yc = targetOf(p, o) - yMean[ph]!;
    const Ap = A[ph]!;
    const Bp = B[ph]!;
    for (let i = 0; i < m; i++) {
      const zi = w * z[i]!;
      Bp[i]! += zi * yc;
      const row = i * m;
      for (let j = i; j < m; j++) Ap[row + j]! += zi * z[j]!;
    }
  }
}

function solveSpd(M: Float64Array, b: Float64Array, n: number): Float64Array {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = M[i * n + j]!;
      for (let k = 0; k < j; k++) sum -= L[i * n + k]! * L[j * n + k]!;
      if (i === j) L[i * n + i] = Math.sqrt(Math.max(sum, 1e-12));
      else L[i * n + j] = sum / L[j * n + j]!;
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

const weights = new Float64Array(NUM_PHASES * F);
const baseVm = loadValueModel(base);
for (let ph = 0; ph < NUM_PHASES; ph++) {
  const a = active[ph]!;
  const m = a.length;
  if (cnt[ph]! < m * 20) {
    // too few rows: keep the base model's phase
    for (let f = 0; f < F; f++) weights[ph * F + f] = baseVm.w[ph * NF + f]!;
    console.log(`  phase ${ph}: only ${cnt[ph]} weighted rows – kept ${baseName}`);
    continue;
  }
  const Ap = A[ph]!;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < i; j++) Ap[i * m + j] = Ap[j * m + i]!;
    Ap[i * m + i]! += lambda * cnt[ph]!;
  }
  const wz = solveSpd(Ap, B[ph]!, m);
  let bias = yMean[ph]!;
  for (let i = 0; i < m; i++) {
    const f = a[i]!;
    const wr = wz[i]! / sd[ph]![f]!;
    weights[ph * F + f] = wr;
    bias -= wr * mean[ph]![f]!;
  }
  weights[ph * F] = bias;
}

// pass 3: hold-out comparison, new linear model vs base linear model (same rows, same targets)
interface Acc { rows: number; seNew: number; seBase: number; biasNew: number; biasBase: number; exRows: number; exSeNew: number; exSeBase: number }
const accs = Array.from({ length: NUM_PHASES }, (): Acc => ({ rows: 0, seNew: 0, seBase: 0, biasNew: 0, biasBase: 0, exRows: 0, exSeNew: 0, exSeBase: 0 }));
for (const p of shards()) {
  for (let o = 0; o < p.length; o += ROW_SIZE) {
    if (!isHoldout(p, o)) continue;
    const ph = phaseOf(p[o + COL_N]!);
    let vn = 0;
    let vb = 0;
    for (let f = 0; f < F; f++) {
      vn += weights[ph * F + f]! * p[o + f]!;
      vb += baseVm.w[ph * NF + f]! * p[o + f]!;
    }
    const t = targetOf(p, o);
    const a = accs[ph]!;
    a.rows++;
    a.seNew += (vn - t) ** 2;
    a.seBase += (vb - t) ** 2;
    a.biasNew += vn - t;
    a.biasBase += vb - t;
    if (p[o + COL_EXACT]! === p[o + COL_EXACT]!) {
      a.exRows++;
      a.exSeNew += (vn - t) ** 2;
      a.exSeBase += (vb - t) ** 2;
    }
  }
}
console.log('\nhold-out games (every 10th game index) – RMSE against the target');
console.log('phase (cards ≤)      rows   base RMSE   new RMSE   base bias   new bias  | exact rows  base RMSE  new RMSE');
const report = accs.map((a, ph) => {
  const r = (se: number, k: number) => (k > 0 ? Math.sqrt(se / k) : NaN);
  console.log(`${String(ph)} (≤ ${String(PHASE_BOUNDS[ph]).padStart(2)})    ${String(a.rows).padStart(10)} ${r(a.seBase, a.rows).toFixed(1).padStart(11)} ${r(a.seNew, a.rows).toFixed(1).padStart(10)} ${(a.biasBase / Math.max(1, a.rows)).toFixed(1).padStart(11)} ${(a.biasNew / Math.max(1, a.rows)).toFixed(1).padStart(10)}  | ${String(a.exRows).padStart(10)} ${r(a.exSeBase, a.exRows).toFixed(1).padStart(10)} ${r(a.exSeNew, a.exRows).toFixed(1).padStart(9)}`);
  return { phase: ph, rows: a.rows, baseRmse: r(a.seBase, a.rows), newRmse: r(a.seNew, a.rows), baseBias: a.biasBase / Math.max(1, a.rows), newBias: a.biasNew / Math.max(1, a.rows), exactRows: a.exRows, exactBaseRmse: r(a.exSeBase, a.exRows), exactNewRmse: r(a.exSeNew, a.exRows) };
});

const model: ValueModelData = {
  name,
  version: 1,
  profileId: base.profileId,
  profileKey: base.profileKey,
  featureCount: F,
  phases: NUM_PHASES,
  weights: Array.from(weights, (w) => Math.round(w * 1e6) / 1e6),
  canonicalLanes: true,
  rulesVersion: rulesVersion(GAME_RULES),
  provenance: {
    trainedAt: new Date().toISOString(),
    trainSet: `TRAIN · ${dataDirs.join(', ')} · ${rows} rows (every ${holdoutMod}th game held out)`,
    states: rows,
    rolloutsPerState: 1,
    rolloutPolicy: 'Monte-Carlo returns of the search policy (see meta-*.json next to the shards) + exact endgame values',
    iteration: base.provenance.iteration + 1,
    streakFormula: GAME_RULES.streakFormula,
    stackingMode: GAME_RULES.stacking.mode,
    notes: `linear refit of ${baseName}'s model class on phase-5 targets · λ ${lambda} · commit ${gitCommit()}`,
  },
};
const dir = 'src/strategies/generated';
writeFileSync(`${dir}/${name}.ts`, `// GENERATED by scripts/trainLinearReturns.ts – do not edit. ${model.provenance.trainedAt}\nimport type { ValueModelData } from '../../engine/valueModel';\n\nexport const MODEL: ValueModelData = ${JSON.stringify(model, null, 1)};\n`);
const names = readdirSync(dir)
  .filter((f) => f.endsWith('.ts') && f !== 'index.ts' && f !== 'perfectModel.ts')
  .map((f) => f.replace(/\.ts$/, ''))
  .sort();
writeFileSync(
  `${dir}/index.ts`,
  `// GENERATED by scripts/train.ts – lists every model in this folder. Do not edit by hand.\nimport type { ValueModelData } from '../../engine/valueModel';\n${names.map((n, i) => `import { MODEL as m${i} } from './${n}';`).join('\n')}\n\nexport const GENERATED_MODELS: Readonly<Record<string, ValueModelData>> = {\n${names.map((n, i) => `  '${n}': m${i},`).join('\n')}\n};\n`,
);
mkdirSync('sim-results/training', { recursive: true });
writeFileSync(`sim-results/training/${name}.json`, JSON.stringify({ name, base: baseName, rows, lambda, exactWeight, holdout: report, featureNames: FEATURE_NAMES.slice(0, F) }, null, 1));
console.log(`\nSaved model → ${dir}/${name}.ts`);
