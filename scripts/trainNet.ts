/**
 * PHASE 5: train the non-linear value correction (src/engine/valueNet.ts) on the rows written by
 * scripts/genReturns.ts and register it as a new value model.
 *
 *   npx tsx scripts/trainNet.ts --name optimal-net-v1 --data training-data/gen1 --base streak-full-v2 --hidden 48,24
 *
 *   target(row) = exact endgame value when the row has one, otherwise the Monte-Carlo return
 *   residual    = target − V_base(row)            (V_base = the frozen piecewise-linear base model)
 *   the network learns residual / outScale; the deployed value is V_base + outScale · net
 *
 * Whole GAMES are held out (every 10th game index), never single rows: consecutive states of a game
 * share their return, so a row-level split would leak. The hold-out report compares the base model,
 * and the new model, against the same held-out targets, overall and per cards-remaining bucket, and –
 * for rows with an exact value – against the noise-free truth.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { evaluateMlp, mlpParamCount, trainMlp, type TrainSet } from '../src/engine/mlp';
import { NF, NUM_PHASES, phaseOf } from '../src/engine/features';
import { loadValueModel, type ValueModelData } from '../src/engine/valueModel';
import { NET_BASE_FEATURES, NET_INPUTS, NET_INPUT_LAYOUT, type NetModelData } from '../src/engine/valueNet';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { arg, gitCommit } from './simulate';
import { COL_EXACT, COL_FLAGS, COL_GAME, COL_N, COL_Y, ROW_SIZE } from './genReturns';

const name = arg('name');
if (!name) throw new Error('--name is required');
const dataDirs = (arg('data') ?? '').split(',').filter(Boolean);
if (dataDirs.length === 0) throw new Error('--data <dir[,dir…]> is required');
const baseName = arg('base', 'streak-full-v2')!;
const base = STRATEGY_MODELS[baseName];
if (!base) throw new Error(`Unknown base model "${baseName}"`);
if (base.net) throw new Error('the base must be a plain linear model');
const hidden = (arg('hidden', '48,24') ?? '48,24').split(',').map(Number);
const epochs = Number(arg('epochs', '30'));
const lr = Number(arg('lr', '0.002'));
const weightDecay = Number(arg('wd', '0.00002'));
const huberPts = Number(arg('huber', '1500'));
const seed = Number(arg('seed', '1'));
const maxRows = Number(arg('max-rows', 'Infinity'));
const minCards = Number(arg('min-cards', '1'));
const holdoutMod = Number(arg('holdout-mod', '10'));
const exactWeight = Number(arg('exact-weight', '3'));
const patience = Number(arg('patience', '6'));

// ---- load ---------------------------------------------------------------------------------------
const metas: unknown[] = [];
const parts: Float32Array[] = [];
let total = 0;
for (const dir of dataDirs) {
  for (const f of readdirSync(dir).sort()) {
    if (f.startsWith('meta-') && f.endsWith('.json')) {
      const meta = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { layout: string; rowSize: number; rulesVersion: string };
      if (meta.layout !== NET_INPUT_LAYOUT || meta.rowSize !== ROW_SIZE) throw new Error(`${dir}/${f}: data layout ${meta.layout}/${meta.rowSize} does not match this build`);
      if (meta.rulesVersion !== rulesVersion(GAME_RULES)) throw new Error(`${dir}/${f}: generated under rules ${meta.rulesVersion}, current rules are ${rulesVersion(GAME_RULES)}`);
      metas.push({ dir, ...meta, shards: undefined });
    }
    if (!f.endsWith('.f32')) continue;
    const buf = readFileSync(`${dir}/${f}`);
    const arr = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    parts.push(arr);
    total += arr.length / ROW_SIZE;
  }
}
if (metas.length === 0) throw new Error('no meta-*.json found next to the shards');
console.log(`\n=== trainNet "${name}" · base ${baseName} · hidden ${hidden.join('-')} (${mlpParamCount([NET_INPUTS, ...hidden, 1]).toLocaleString()} parameters) · ${total.toLocaleString()} rows from ${dataDirs.join(', ')}`);

// ---- targets and the train / hold-out split (by game) --------------------------------------------
const vm = loadValueModel(base);
const baseValue = (row: Float32Array, o: number): number => {
  const off = phaseOf(row[o + COL_N]!) * NF;
  let v = 0;
  for (let i = 0; i < NET_BASE_FEATURES; i++) v += vm.w[off + i]! * row[o + i]!;
  return v;
};

let nTrain = 0;
let nVal = 0;
for (const p of parts) {
  for (let o = 0; o < p.length; o += ROW_SIZE) {
    if (p[o + COL_N]! < minCards) continue;
    if (p[o + COL_GAME]! % holdoutMod === 0) nVal++;
    else nTrain++;
  }
}
const keepTrain = Math.min(1, maxRows / Math.max(1, nTrain));
let rndState = (seed * 2654435761) >>> 0 || 1;
const rnd = () => ((rndState = (Math.imul(rndState, 1664525) + 1013904223) >>> 0) / 4294967296);

// input scale = root mean square over the training rows (no centring: zeros stay zeros)
const sq = new Float64Array(NET_INPUTS);
let sqN = 0;
for (const p of parts) {
  for (let o = 0; o < p.length; o += ROW_SIZE) {
    if (p[o + COL_N]! < minCards || p[o + COL_GAME]! % holdoutMod === 0) continue;
    for (let i = 0; i < NET_INPUTS; i++) sq[i]! += p[o + i]! * p[o + i]!;
    sqN++;
  }
}
const inputScale = Array.from(sq, (v) => {
  const rms = Math.sqrt(v / Math.max(1, sqN));
  return rms > 1e-6 ? Number(rms.toPrecision(6)) : 1;
});

interface Built extends TrainSet {
  readonly n: Uint8Array;
  readonly target: Float32Array;
  readonly baseV: Float32Array;
  readonly exact: Float32Array;
  readonly explored: Uint8Array;
}
function build(isVal: boolean, capacity: number): Built {
  const x = new Float32Array(capacity * NET_INPUTS);
  const y = new Float32Array(capacity);
  const w = new Float32Array(capacity);
  const n = new Uint8Array(capacity);
  const target = new Float32Array(capacity);
  const baseV = new Float32Array(capacity);
  const exact = new Float32Array(capacity);
  const explored = new Uint8Array(capacity);
  let k = 0;
  for (const p of parts) {
    for (let o = 0; o < p.length; o += ROW_SIZE) {
      if (p[o + COL_N]! < minCards) continue;
      if ((p[o + COL_GAME]! % holdoutMod === 0) !== isVal) continue;
      if (!isVal && keepTrain < 1 && rnd() >= keepTrain) continue;
      if (k >= capacity) break;
      for (let i = 0; i < NET_INPUTS; i++) x[k * NET_INPUTS + i] = p[o + i]! / inputScale[i]!;
      const ex = p[o + COL_EXACT]!;
      const hasExact = ex === ex;
      const t = hasExact ? ex : p[o + COL_Y]!;
      const b = baseValue(p, o);
      target[k] = t;
      baseV[k] = b;
      exact[k] = ex;
      n[k] = p[o + COL_N]!;
      explored[k] = p[o + COL_FLAGS]! ? 1 : 0;
      y[k] = t - b;
      w[k] = hasExact ? exactWeight : 1;
      k++;
    }
  }
  return { x: x.subarray(0, k * NET_INPUTS), y: y.subarray(0, k), w: w.subarray(0, k), rows: k, dim: NET_INPUTS, n: n.subarray(0, k), target: target.subarray(0, k), baseV: baseV.subarray(0, k), exact: exact.subarray(0, k), explored: explored.subarray(0, k) };
}
const train = build(false, Math.ceil(nTrain * keepTrain) + 1024);
const val = build(true, nVal);
parts.length = 0; // free the raw shards

// residual scale → the network works in roughly unit-variance targets
let s2 = 0;
for (let i = 0; i < train.rows; i++) s2 += train.y[i]! * train.y[i]!;
const outScale = Number(Math.sqrt(s2 / Math.max(1, train.rows)).toPrecision(4));
for (let i = 0; i < train.rows; i++) train.y[i] = train.y[i]! / outScale;
for (let i = 0; i < val.rows; i++) val.y[i] = val.y[i]! / outScale;
console.log(`train ${train.rows.toLocaleString()} rows · hold-out ${val.rows.toLocaleString()} rows (whole games, every ${holdoutMod}th) · residual RMS vs base ${outScale} points`);

// ---- fit ------------------------------------------------------------------------------------------
const t0 = performance.now();
const fit = trainMlp(train, val, {
  hidden,
  epochs,
  lr,
  weightDecay,
  huber: huberPts / outScale,
  seed,
  patience,
  onEpoch: (e) => console.log(`  epoch ${String(e.epoch).padStart(2)} · train loss ${e.trainLoss.toFixed(4)} · hold-out RMSE ${(e.valRmse * outScale).toFixed(1)} pts${e.best ? ' *' : ''} · ${e.seconds.toFixed(0)} s`),
});
const minutes = (performance.now() - t0) / 60000;
const model = fit.model;

// ---- hold-out report ---------------------------------------------------------------------------------
const BUCKETS: readonly [number, number][] = [
  [1, 6],
  [7, 10],
  [11, 16],
  [17, 24],
  [25, 36],
  [37, 51],
];
const evalAll = evaluateMlp(model, val);
const acts = model.sizes.slice(1).map((k) => new Float64Array(k));
const { mlpForward } = await import('../src/engine/mlp');
interface Acc { rows: number; seBase: number; seNet: number; exRows: number; exSeBase: number; exSeNet: number; biasBase: number; biasNet: number }
const accs = BUCKETS.map<Acc>(() => ({ rows: 0, seBase: 0, seNet: 0, exRows: 0, exSeBase: 0, exSeNet: 0, biasBase: 0, biasNet: 0 }));
const offPolicy: Acc = { rows: 0, seBase: 0, seNet: 0, exRows: 0, exSeBase: 0, exSeNet: 0, biasBase: 0, biasNet: 0 };
for (let i = 0; i < val.rows; i++) {
  const pred = val.baseV[i]! + outScale * mlpForward(model, val.x, i * NET_INPUTS, acts);
  const eb = val.baseV[i]! - val.target[i]!;
  const en = pred - val.target[i]!;
  const bi = BUCKETS.findIndex(([lo, hi]) => val.n[i]! >= lo && val.n[i]! <= hi);
  for (const a of [accs[bi]!, ...(val.explored[i] ? [offPolicy] : [])]) {
    a.rows++;
    a.seBase += eb * eb;
    a.seNet += en * en;
    a.biasBase += eb;
    a.biasNet += en;
    if (val.exact[i] === val.exact[i]) {
      a.exRows++;
      a.exSeBase += eb * eb;
      a.exSeNet += en * en;
    }
  }
}
const rm = (se: number, k: number) => (k > 0 ? Math.sqrt(se / k) : NaN);
console.log(`\nhold-out (games never trained on) – RMSE against the target (Monte-Carlo return: includes ≈ irreducible return noise; exact rows: noise-free)`);
console.log('cards left      rows   base RMSE   net RMSE   base bias   net bias   | exact rows  base RMSE  net RMSE');
const report: Record<string, unknown>[] = [];
BUCKETS.forEach(([lo, hi], b) => {
  const a = accs[b]!;
  console.log(`${`${lo}-${hi}`.padEnd(10)} ${String(a.rows).padStart(9)} ${rm(a.seBase, a.rows).toFixed(1).padStart(11)} ${rm(a.seNet, a.rows).toFixed(1).padStart(10)} ${(a.biasBase / Math.max(1, a.rows)).toFixed(1).padStart(11)} ${(a.biasNet / Math.max(1, a.rows)).toFixed(1).padStart(10)}   | ${String(a.exRows).padStart(10)} ${rm(a.exSeBase, a.exRows).toFixed(1).padStart(10)} ${rm(a.exSeNet, a.exRows).toFixed(1).padStart(9)}`);
  report.push({ cards: `${lo}-${hi}`, rows: a.rows, baseRmse: rm(a.seBase, a.rows), netRmse: rm(a.seNet, a.rows), baseBias: a.biasBase / Math.max(1, a.rows), netBias: a.biasNet / Math.max(1, a.rows), exactRows: a.exRows, exactBaseRmse: rm(a.exSeBase, a.exRows), exactNetRmse: rm(a.exSeNet, a.exRows) });
});
console.log(`off-policy rows (after a random burst): ${offPolicy.rows} · base RMSE ${rm(offPolicy.seBase, offPolicy.rows).toFixed(1)} · net RMSE ${rm(offPolicy.seNet, offPolicy.rows).toFixed(1)} · base bias ${(offPolicy.biasBase / Math.max(1, offPolicy.rows)).toFixed(1)} · net bias ${(offPolicy.biasNet / Math.max(1, offPolicy.rows)).toFixed(1)}`);
console.log(`overall hold-out residual RMSE ${(evalAll.rmse * outScale).toFixed(1)} pts (base model alone: ${rm(accs.reduce((s, a) => s + a.seBase, 0), val.rows).toFixed(1)}) · ${fit.epochsRun} epochs · ${minutes.toFixed(1)} min`);

// ---- write the model ----------------------------------------------------------------------------------
const round = (v: number) => Number(v.toPrecision(6));
const net: NetModelData = {
  layout: NET_INPUT_LAYOUT,
  sizes: model.sizes,
  inputScale,
  W: model.W.map((w) => Array.from(w, round)),
  b: model.b.map((b) => Array.from(b, round)),
  outScale,
};
const data: ValueModelData = {
  name,
  version: 1,
  profileId: base.profileId,
  profileKey: base.profileKey,
  featureCount: base.featureCount,
  phases: NUM_PHASES,
  weights: base.weights,
  net,
  rulesVersion: rulesVersion(GAME_RULES),
  provenance: {
    trainedAt: new Date().toISOString(),
    trainSet: `TRAIN · ${dataDirs.join(', ')} · ${train.rows} rows fitted, ${val.rows} held out (whole games)`,
    states: train.rows,
    rolloutsPerState: 1,
    rolloutPolicy: `Monte-Carlo returns of the search policy (see meta-*.json next to the shards) + exact endgame values; linear base ${baseName}`,
    iteration: base.provenance.iteration + 1,
    streakFormula: GAME_RULES.streakFormula,
    stackingMode: GAME_RULES.stacking.mode,
    notes: `value net ${model.sizes.join('-')} · hold-out residual RMSE ${(evalAll.rmse * outScale).toFixed(1)} · lr ${lr} wd ${weightDecay} huber ${huberPts} seed ${seed} · commit ${gitCommit()}`,
  },
};
const dir = 'src/strategies/generated';
writeFileSync(`${dir}/${name}.ts`, `// GENERATED by scripts/trainNet.ts – do not edit. ${data.provenance.trainedAt}\nimport type { ValueModelData } from '../../engine/valueModel';\n\nexport const MODEL: ValueModelData = ${JSON.stringify(data)};\n`);
const names = readdirSync(dir)
  .filter((f) => f.endsWith('.ts') && f !== 'index.ts' && f !== 'perfectModel.ts')
  .map((f) => f.replace(/\.ts$/, ''))
  .sort();
writeFileSync(
  `${dir}/index.ts`,
  `// GENERATED by scripts/train.ts – lists every model in this folder. Do not edit by hand.\nimport type { ValueModelData } from '../../engine/valueModel';\n${names.map((n, i) => `import { MODEL as m${i} } from './${n}';`).join('\n')}\n\nexport const GENERATED_MODELS: Readonly<Record<string, ValueModelData>> = {\n${names.map((n, i) => `  '${n}': m${i},`).join('\n')}\n};\n`,
);
mkdirSync('sim-results/training', { recursive: true });
writeFileSync(`sim-results/training/${name}.json`, JSON.stringify({ name, base: baseName, sizes: model.sizes, outScale, rows: { train: train.rows, holdout: val.rows }, holdout: report, overallHoldoutRmse: evalAll.rmse * outScale, epochs: fit.epochsRun, minutes, options: { hidden, epochs, lr, weightDecay, huberPts, seed, exactWeight, minCards }, data: metas }, null, 1));
console.log(`\nSaved model → ${dir}/${name}.ts · registry: ${names.length} models`);
