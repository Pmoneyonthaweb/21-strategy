/**
 * PHASE 5: fit the LANE-TABLE correction (src/engine/laneTables.ts) on the residuals of a linear base
 * model, from the rows written by scripts/genReturns.ts.
 *
 *   npx tsx scripts/trainTables.ts --name optimal-tab-v1 --data training-data/gen1 --base optimal-lin-v1
 *
 * The model is linear in its parameters (indicator features per lane class and per unordered pair of lane
 * classes, per cards-remaining phase), fitted by AdaGrad SGD as a RIDGE regression whose penalty does not
 * depend on how often a parameter occurs: a lane pair seen 30 times is shrunk towards 0 much harder than
 * one seen 30,000 times (penalty λ per parameter, i.e. a prior on the size of the effect, not per row).
 * Whole games are held out (every 10th game index), as in trainNet.ts.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { getColumnTable } from '../src/engine/columnTable';
import { NF, NUM_PHASES, phaseOf } from '../src/engine/features';
import { laneClassKey, LANE_TABLE_LAYOUT, type LaneTableData } from '../src/engine/laneTables';
import { loadValueModel, type ValueModelData } from '../src/engine/valueModel';
import { NET_BASE_FEATURES, NET_INPUT_LAYOUT, NET_MAX_LANES, NET_SLOT_FEATURES } from '../src/engine/valueNet';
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
if (!base || base.net || base.laneTables) throw new Error(`Unknown or non-linear base model "${baseName}"`);
const epochs = Number(arg('epochs', '10'));
const lr = Number(arg('lr', '0.1'));
const l2Lane = Number(arg('l2-lane', '10'));
const l2Pair = Number(arg('l2-pair', '150'));
const holdoutMod = Number(arg('holdout-mod', '10'));
const exactWeight = Number(arg('exact-weight', '3'));
const usePairs = arg('pairs', '1') !== '0';
const seed = Number(arg('seed', '1'));

// ---- lane classes -------------------------------------------------------------------------------
const T = getColumnTable(GAME_RULES);
const keySet = new Set<number>();
for (const code of T.reachable) keySet.add(laneClassKey(T.count[code]!, T.hard[code]!, T.soft[code] === 1, T.allSevens[code] === 1));
keySet.delete(0);
const classKeys = [0, ...[...keySet].sort((a, b) => a - b)];
const K = classKeys.length;
const classOfKey = new Map<number, number>();
classKeys.forEach((k, i) => classOfKey.set(k, i));

// ---- load ----------------------------------------------------------------------------------------
const vm = loadValueModel(base);
const L = NET_MAX_LANES;
let cap = 0;
const files: string[] = [];
for (const dir of dataDirs) {
  for (const f of readdirSync(dir).sort()) {
    if (f.startsWith('meta-') && f.endsWith('.json')) {
      const meta = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { layout: string; rowSize: number; rulesVersion: string };
      if (meta.layout !== NET_INPUT_LAYOUT || meta.rowSize !== ROW_SIZE) throw new Error(`${dir}/${f}: unexpected data layout`);
      if (meta.rulesVersion !== rulesVersion(GAME_RULES)) throw new Error(`${dir}/${f}: generated under other rules`);
    }
    if (f.endsWith('.f32')) files.push(`${dir}/${f}`);
  }
}
for (const f of files) cap += readFileSync(f).byteLength / 4 / ROW_SIZE;
const phase = new Uint8Array(cap);
const nCards = new Uint8Array(cap);
const klass = new Int16Array(cap * L);
const pScore = new Float32Array(cap * L);
const pBust = new Float32Array(cap * L);
const resid = new Float32Array(cap);
const weight = new Float32Array(cap);
const isVal = new Uint8Array(cap);
const isExact = new Uint8Array(cap);
let rows = 0;
let unknownShapes = 0;
for (const f of files) {
  const buf = readFileSync(f);
  const p = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  for (let o = 0; o < p.length; o += ROW_SIZE) {
    const n = p[o + COL_N]!;
    const ph = phaseOf(n);
    let b = 0;
    for (let i = 0; i < NET_BASE_FEATURES; i++) b += vm.w[ph * NF + i]! * p[o + i]!;
    const ex = p[o + COL_EXACT]!;
    const hasExact = ex === ex;
    phase[rows] = ph;
    nCards[rows] = n;
    resid[rows] = (hasExact ? ex : p[o + COL_Y]!) - b;
    weight[rows] = hasExact ? exactWeight : 1;
    isExact[rows] = hasExact ? 1 : 0;
    isVal[rows] = p[o + COL_GAME]! % holdoutMod === 0 ? 1 : 0;
    for (let c = 0; c < L; c++) {
      const s = o + NET_BASE_FEATURES + c * NET_SLOT_FEATURES;
      let k = 0;
      if (p[s]! < 0.5) {
        const key = laneClassKey(Math.round(p[s + 4]! * 4), Math.round(p[s + 2]! * 21), p[s + 3]! > 0.5, p[s + 7]! > 0);
        const idx = classOfKey.get(key);
        if (idx === undefined) {
          unknownShapes++;
          k = -1;
        } else k = idx;
      }
      klass[rows * L + c] = k;
      pBust[rows * L + c] = p[s + 8]!;
      pScore[rows * L + c] = p[s + 9]!;
    }
    rows++;
  }
}
let s2 = 0;
let sw = 0;
for (let i = 0; i < rows; i++) {
  if (isVal[i]) continue;
  s2 += weight[i]! * resid[i]! * resid[i]!;
  sw += weight[i]!;
}
const scale = Math.sqrt(s2 / Math.max(1, sw));
console.log(`\n=== trainTables "${name}" · base ${baseName} · ${rows.toLocaleString()} rows · ${K} lane classes · pairs ${usePairs ? 'on' : 'off'} · residual RMS ${scale.toFixed(1)} · unknown lane shapes ${unknownShapes}`);

// ---- parameters (normalised units: residual / scale) ------------------------------------------------
const A = Array.from({ length: NUM_PHASES }, () => new Float64Array(K));
const B = Array.from({ length: NUM_PHASES }, () => new Float64Array(K));
const D = Array.from({ length: NUM_PHASES }, () => new Float64Array(K));
const P2 = Array.from({ length: NUM_PHASES }, () => new Float64Array(K * K));
const gA = A.map((x) => new Float64Array(x.length));
const gB = B.map((x) => new Float64Array(x.length));
const gD = D.map((x) => new Float64Array(x.length));
const gP = P2.map((x) => new Float64Array(x.length));
// occurrences per parameter in the training rows → penalty per occurrence = λ / occurrences  (ridge with a per-PARAMETER λ)
const mLane = Array.from({ length: NUM_PHASES }, () => new Float64Array(K));
const mPair = Array.from({ length: NUM_PHASES }, () => new Float64Array(K * K));
const pairIndex = (a: number, b: number) => (a <= b ? a * K + b : b * K + a);
for (let i = 0; i < rows; i++) {
  if (isVal[i]) continue;
  const ph = phase[i]!;
  for (let c = 0; c < L; c++) {
    const k = klass[i * L + c]!;
    if (k < 0) continue;
    mLane[ph]![k]!++;
    for (let d = c + 1; d < L; d++) {
      const k2 = klass[i * L + d]!;
      if (k2 >= 0) mPair[ph]![pairIndex(k, k2)]!++;
    }
  }
}

function predict(i: number): number {
  const ph = phase[i]!;
  let v = 0;
  for (let c = 0; c < L; c++) {
    const k = klass[i * L + c]!;
    if (k < 0) continue;
    v += A[ph]![k]!;
    if (k > 0) v += B[ph]![k]! * pScore[i * L + c]! + D[ph]![k]! * pBust[i * L + c]!;
    if (usePairs) {
      for (let d = c + 1; d < L; d++) {
        const k2 = klass[i * L + d]!;
        if (k2 >= 0) v += P2[ph]![pairIndex(k, k2)]!;
      }
    }
  }
  return v;
}

function holdoutRmse(): number {
  let se = 0;
  let w = 0;
  for (let i = 0; i < rows; i++) {
    if (!isVal[i]) continue;
    const e = predict(i) - resid[i]! / scale;
    se += weight[i]! * e * e;
    w += weight[i]!;
  }
  return Math.sqrt(se / Math.max(1, w)) * scale;
}

let rnd = (seed * 2654435761) >>> 0 || 1;
const next = () => ((rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0) / 4294967296);
const trainIdx: number[] = [];
for (let i = 0; i < rows; i++) if (!isVal[i]) trainIdx.push(i);
const order = Int32Array.from(trainIdx);
const EPS = 1e-8;
const step = (theta: Float64Array, acc: Float64Array, k: number, g: number) => {
  acc[k]! += g * g;
  theta[k]! -= (lr * g) / (Math.sqrt(acc[k]!) + EPS);
};
console.log(`hold-out RMSE before: ${holdoutRmse().toFixed(1)} pts`);
let best = Infinity;
let bestSnap: { A: Float64Array[]; B: Float64Array[]; D: Float64Array[]; P2: Float64Array[] } | null = null;
for (let e = 0; e < epochs; e++) {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    const t = order[i]!;
    order[i] = order[j]!;
    order[j] = t;
  }
  for (let q = 0; q < order.length; q++) {
    const i = order[q]!;
    const ph = phase[i]!;
    const err = (predict(i) - resid[i]! / scale) * weight[i]!;
    for (let c = 0; c < L; c++) {
      const k = klass[i * L + c]!;
      if (k < 0) continue;
      const m = mLane[ph]![k]!;
      step(A[ph]!, gA[ph]!, k, err + (l2Lane / m) * A[ph]![k]!);
      if (k > 0) {
        step(B[ph]!, gB[ph]!, k, err * pScore[i * L + c]! + (l2Lane / m) * B[ph]![k]!);
        step(D[ph]!, gD[ph]!, k, err * pBust[i * L + c]! + (l2Lane / m) * D[ph]![k]!);
      }
      if (usePairs) {
        for (let d = c + 1; d < L; d++) {
          const k2 = klass[i * L + d]!;
          if (k2 < 0) continue;
          const pi = pairIndex(k, k2);
          step(P2[ph]!, gP[ph]!, pi, err + (l2Pair / mPair[ph]![pi]!) * P2[ph]![pi]!);
        }
      }
    }
  }
  const r = holdoutRmse();
  const improved = r < best - 1e-6;
  if (improved) {
    best = r;
    bestSnap = { A: A.map((x) => Float64Array.from(x)), B: B.map((x) => Float64Array.from(x)), D: D.map((x) => Float64Array.from(x)), P2: P2.map((x) => Float64Array.from(x)) };
  }
  console.log(`  epoch ${String(e + 1).padStart(2)} · hold-out RMSE ${r.toFixed(1)} pts${improved ? ' *' : ''}`);
}
if (bestSnap) {
  for (let ph = 0; ph < NUM_PHASES; ph++) {
    A[ph]!.set(bestSnap.A[ph]!);
    B[ph]!.set(bestSnap.B[ph]!);
    D[ph]!.set(bestSnap.D[ph]!);
    P2[ph]!.set(bestSnap.P2[ph]!);
  }
}

// ---- hold-out report -------------------------------------------------------------------------------
const BUCKETS: readonly [number, number][] = [
  [1, 6],
  [7, 10],
  [11, 16],
  [17, 24],
  [25, 36],
  [37, 51],
];
console.log('\ncards left      rows   base RMSE   +tables RMSE  | exact rows  base RMSE  +tables RMSE');
const report = BUCKETS.map(([lo, hi]) => {
  let k = 0;
  let seB = 0;
  let seT = 0;
  let ke = 0;
  let seBe = 0;
  let seTe = 0;
  for (let i = 0; i < rows; i++) {
    if (!isVal[i] || nCards[i]! < lo || nCards[i]! > hi) continue;
    const eB = resid[i]!;
    const eT = resid[i]! - predict(i) * scale;
    k++;
    seB += eB * eB;
    seT += eT * eT;
    if (isExact[i]) {
      ke++;
      seBe += eB * eB;
      seTe += eT * eT;
    }
  }
  const r = (se: number, c: number) => (c > 0 ? Math.sqrt(se / c) : NaN);
  console.log(`${`${lo}-${hi}`.padEnd(10)} ${String(k).padStart(9)} ${r(seB, k).toFixed(1).padStart(11)} ${r(seT, k).toFixed(1).padStart(14)}  | ${String(ke).padStart(10)} ${r(seBe, ke).toFixed(1).padStart(10)} ${r(seTe, ke).toFixed(1).padStart(13)}`);
  return { cards: `${lo}-${hi}`, rows: k, baseRmse: r(seB, k), tablesRmse: r(seT, k), exactRows: ke, exactBaseRmse: r(seBe, ke), exactTablesRmse: r(seTe, ke) };
});

// ---- write the model ---------------------------------------------------------------------------------
const pts = (x: Float64Array) => Array.from(x, (v) => Math.round(v * scale * 100) / 100);
const laneTables: LaneTableData = { layout: LANE_TABLE_LAYOUT, classKeys, A: A.map(pts), B: B.map(pts), D: D.map(pts), P2: P2.map((x) => (usePairs ? pts(x) : Array.from(x, () => 0))) };
const model: ValueModelData = {
  name,
  version: 1,
  profileId: base.profileId,
  profileKey: base.profileKey,
  featureCount: base.featureCount,
  phases: NUM_PHASES,
  weights: base.weights,
  canonicalLanes: true,
  laneTables,
  rulesVersion: rulesVersion(GAME_RULES),
  provenance: {
    trainedAt: new Date().toISOString(),
    trainSet: `TRAIN · ${dataDirs.join(', ')} · ${rows} rows (every ${holdoutMod}th game held out)`,
    states: rows,
    rolloutsPerState: 1,
    rolloutPolicy: `Monte-Carlo returns of the search policy + exact endgame values; linear base ${baseName}`,
    iteration: base.provenance.iteration + 1,
    streakFormula: GAME_RULES.streakFormula,
    stackingMode: GAME_RULES.stacking.mode,
    notes: `lane tables (${K} classes${usePairs ? ' + pairs' : ''}) · λ lane ${l2Lane} pair ${l2Pair} · hold-out RMSE ${best.toFixed(1)} · commit ${gitCommit()}`,
  },
};
const dir = 'src/strategies/generated';
writeFileSync(`${dir}/${name}.ts`, `// GENERATED by scripts/trainTables.ts – do not edit. ${model.provenance.trainedAt}\nimport type { ValueModelData } from '../../engine/valueModel';\n\nexport const MODEL: ValueModelData = ${JSON.stringify(model)};\n`);
const names = readdirSync(dir)
  .filter((f) => f.endsWith('.ts') && f !== 'index.ts' && f !== 'perfectModel.ts')
  .map((f) => f.replace(/\.ts$/, ''))
  .sort();
writeFileSync(
  `${dir}/index.ts`,
  `// GENERATED by scripts/train.ts – lists every model in this folder. Do not edit by hand.\nimport type { ValueModelData } from '../../engine/valueModel';\n${names.map((n, i) => `import { MODEL as m${i} } from './${n}';`).join('\n')}\n\nexport const GENERATED_MODELS: Readonly<Record<string, ValueModelData>> = {\n${names.map((n, i) => `  '${n}': m${i},`).join('\n')}\n};\n`,
);
mkdirSync('sim-results/training', { recursive: true });
writeFileSync(`sim-results/training/${name}.json`, JSON.stringify({ name, base: baseName, classes: K, pairs: usePairs, l2Lane, l2Pair, epochs, holdoutRmse: best, holdout: report }, null, 1));
console.log(`\nSaved model → ${dir}/${name}.ts`);
