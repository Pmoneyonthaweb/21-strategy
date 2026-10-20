/**
 * TRAIN a maze value model (the app's own piecewise-linear model class, so inference cost and the search are unchanged).
 *
 *   npx tsx maze/scripts/train.ts --data maze/data/gen-v1 --name maze-lin-v1 --lambda 1 --beta 1 --alpha 0.2
 *
 * Objective per phase (phase = the post-decision position's cards-remaining band, the app's PHASE_BOUNDS):
 *
 *   Σ_rows  α · w_lvl · (w·x_a − y_a)²                              level: future value of each post-position
 * + Σ_samples β · w_dif · Σ_a ((w·(x_a − x̄)) − (y_a − ȳ))²            differences inside one decision (move ranking)
 * + λ · N · Σ_j σ_j² (w_j − w0_j)²                                     prior: stay close to the production model
 *
 * y_a = label(action a) − reward(a) (the FUTURE value; terminal actions have no future and are left out). Weights are
 * inverse variances: w = 1 / (var + τ²) – an exact label has var 0, a rollout label var = sampleVar/K (paired variance
 * for the difference term, which common random numbers make small). Search-estimate labels are diagnostics only.
 * The prior is the key design choice: the phase-5 refit (no prior, observational returns) lost 90 points/game; here
 * the data are COUNTERFACTUAL (every allowed action labelled from the same state) and the model may only move away
 * from the production weights where the data say so.
 *
 * Model selection uses the VALIDATION split (whole source games, game % 10 === 7) and, decisively, dev-deck play.
 * Writes maze/artifacts/models/<name>/{model.json, report.json} with hashes.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { NUM_PHASES, phaseOf } from '../../src/engine/features';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import type { ValueModelData } from '../../src/engine/valueModel';
import { postFeatures, primaryTargets, readSamples, splitOf, type Sample } from '../src/dataset';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const dataDirs = (arg('data', 'maze/data/gen-v1') ?? '').split(',');
const name = arg('name', 'maze-lin-v1')!;
const lambda = Number(arg('lambda', '1'));
const beta = Number(arg('beta', '1'));
const alpha = Number(arg('alpha', '0.2'));
const tau = Number(arg('tau', '150'));
const tauDiff = Number(arg('tauDiff', '60'));
const NFU = Number(arg('nf', '103'));
const baseName = arg('base', 'streak-full-v2')!;
// learning-curve diagnostics: keep only this fraction of TRAINING source games (deterministic by game; val unchanged)
const trainFrac = Number(arg('trainFrac', '1'));
const keepGame = (g: number) => trainFrac >= 1 || ((g * 2654435761) >>> 0) % 1000 < trainFrac * 1000;
const base = STRATEGY_MODELS[baseName]!;
if (!base) throw new Error(`unknown base model ${baseName}`);
if (base.featureCount > NFU) throw new Error('base model has more features than the trained model');
const W0 = new Float64Array(NUM_PHASES * NFU);
for (let p = 0; p < NUM_PHASES; p++) for (let f = 0; f < base.featureCount; f++) W0[p * NFU + f] = base.weights[p * base.featureCount + f]!;

// ---- load ------------------------------------------------------------------------------------------------------
const train: Sample[] = [];
const val: Sample[] = [];
for (const s of readSamples(dataDirs)) {
  if (s.rulesVersion !== rulesVersion(GAME_RULES)) throw new Error(`sample ${s.id} has rules ${s.rulesVersion}`);
  if (splitOf(s.game) === 'val') val.push(s);
  else if (keepGame(s.game)) train.push(s);
}
// duplicate decisions (same canonical key) are counted, and each extra copy gets weight 1/copies so a position that
// recurs often cannot dominate the fit
const keyCount = new Map<string, number>();
for (const s of train) keyCount.set(s.key, (keyCount.get(s.key) ?? 0) + 1);

function rowsOf(s: Sample) {
  const t = primaryTargets(s);
  if (!t) return null;
  const xs: Float64Array[] = [];
  const ys: number[] = [];
  const vs: number[] = [];
  const idx: number[] = [];
  s.actions.forEach((a, i) => {
    if (a.gameOver) return;
    xs.push(postFeatures(a.post, NFU));
    ys.push(t.q[i]! - a.reward);
    vs.push(t.varQ[i]!);
    idx.push(i);
  });
  let pv = 0;
  let np = 0;
  if (t.pairedVar) for (const i of idx) for (const j of idx) if (i < j) (pv += t.pairedVar[i]![j]!), np++;
  return { kind: t.kind, xs, ys, vs, pairedVar: np ? pv / np : 0, phase: phaseOf(s.actions[0]!.post.n) };
}

const m = NFU;
const A = Array.from({ length: NUM_PHASES }, () => new Float64Array(m * m));
const B = Array.from({ length: NUM_PHASES }, () => new Float64Array(m));
const S1 = Array.from({ length: NUM_PHASES }, () => new Float64Array(m));
const S2 = Array.from({ length: NUM_PHASES }, () => new Float64Array(m));
const WN = new Float64Array(NUM_PHASES);
const rowsUsed = new Float64Array(NUM_PHASES);
const byKind: Record<string, number> = {};
function addOuter(Am: Float64Array, Bm: Float64Array, x: Float64Array, y: number, w: number) {
  for (let i = 0; i < m; i++) {
    const xi = x[i]! * w;
    if (xi === 0) continue;
    Bm[i]! += xi * y;
    for (let j = 0; j < m; j++) Am[i * m + j]! += xi * x[j]!;
  }
}
for (const s of train) {
  const r = rowsOf(s);
  if (!r || r.xs.length === 0) continue;
  const dup = 1 / (keyCount.get(s.key) ?? 1);
  byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
  const ph = r.phase;
  for (let i = 0; i < r.xs.length; i++) {
    const w = (alpha * dup) / (r.vs[i]! + tau * tau);
    addOuter(A[ph]!, B[ph]!, r.xs[i]!, r.ys[i]!, w);
    WN[ph]! += w;
    rowsUsed[ph]!++;
    for (let j = 0; j < m; j++) {
      S1[ph]![j]! += r.xs[i]![j]!;
      S2[ph]![j]! += r.xs[i]![j]! ** 2;
    }
  }
  if (r.xs.length >= 2 && beta > 0) {
    const k = r.xs.length;
    const xbar = new Float64Array(m);
    let ybar = 0;
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < m; j++) xbar[j]! += r.xs[i]![j]! / k;
      ybar += r.ys[i]! / k;
    }
    const w = (beta * dup) / (r.pairedVar + tauDiff * tauDiff);
    const d = new Float64Array(m);
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < m; j++) d[j] = r.xs[i]![j]! - xbar[j]!;
      addOuter(A[ph]!, B[ph]!, d, r.ys[i]! - ybar, w);
      WN[ph]! += w;
    }
  }
}

// ---- solve (prior toward W0, scaled by each feature's spread in this phase) --------------------------------------
function solve(Am: Float64Array, b: Float64Array): Float64Array {
  const M = Float64Array.from(Am);
  const x = Float64Array.from(b);
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r * m + c]!) > Math.abs(M[p * m + c]!)) p = r;
    if (Math.abs(M[p * m + c]!) < 1e-300) continue;
    if (p !== c) {
      for (let j = 0; j < m; j++) [M[c * m + j], M[p * m + j]] = [M[p * m + j]!, M[c * m + j]!];
      [x[c], x[p]] = [x[p]!, x[c]!];
    }
    for (let r = c + 1; r < m; r++) {
      const f = M[r * m + c]! / M[c * m + c]!;
      if (f === 0) continue;
      for (let j = c; j < m; j++) M[r * m + j]! -= f * M[c * m + j]!;
      x[r]! -= f * x[c]!;
    }
  }
  for (let c = m - 1; c >= 0; c--) {
    let v = x[c]!;
    for (let j = c + 1; j < m; j++) v -= M[c * m + j]! * x[j]!;
    x[c] = Math.abs(M[c * m + c]!) < 1e-300 ? 0 : v / M[c * m + c]!;
  }
  return x;
}
const W = Float64Array.from(W0);
for (let ph = 0; ph < NUM_PHASES; ph++) {
  if (rowsUsed[ph]! < 50) continue; // too little data: keep the production weights for this phase
  const Am = Float64Array.from(A[ph]!);
  const b = Float64Array.from(B[ph]!);
  const n = rowsUsed[ph]!;
  for (let j = 0; j < m; j++) {
    const mean = S1[ph]![j]! / n;
    const v = Math.max(S2[ph]![j]! / n - mean * mean, 1e-4);
    const pen = lambda * (WN[ph]! / n) * n * (j === 0 ? 1 : v) * 1e-2;
    Am[j * m + j]! += pen;
    b[j]! += pen * W0[ph * m + j]!;
  }
  const w = solve(Am, b);
  for (let j = 0; j < m; j++) W[ph * m + j] = w[j]!;
}

// ---- evaluate on the validation split -----------------------------------------------------------------------------
function evaluate(weights: Float64Array, samples: Sample[]) {
  const per: Record<string, { n: number; regret: number; wrongSig: number; sig: number; se2: number; bias: number; rows: number }> = {};
  const bump = (k: string) => (per[k] ??= { n: 0, regret: 0, wrongSig: 0, sig: 0, se2: 0, bias: 0, rows: 0 });
  for (const s of samples) {
    const t = primaryTargets(s);
    if (!t) continue;
    const qhat = s.actions.map((a) => {
      if (a.gameOver) return a.reward;
      const x = postFeatures(a.post, m);
      const ph = phaseOf(a.post.n);
      let v = 0;
      for (let j = 0; j < m; j++) v += weights[ph * m + j]! * x[j]!;
      return a.reward + v;
    });
    let bestL = 0;
    let bestM = 0;
    for (let i = 1; i < qhat.length; i++) {
      if (t.q[i]! > t.q[bestL]!) bestL = i;
      if (qhat[i]! > qhat[bestM]!) bestM = i;
    }
    const regret = t.q[bestL]! - t.q[bestM]!;
    const sd = t.pairedVar ? Math.sqrt(t.pairedVar[bestL]![bestM]!) : 0;
    const significant = bestL !== bestM && regret > 2 * sd;
    const keys = ['all', `kind:${t.kind}`, `stage:${s.tags.stage}`, ...(s.tags.holdMove ? ['holdMove'] : []), ...(s.tags.forcedBust ? ['forcedBust'] : []), ...(s.tags.fiveCardOpp ? ['fiveCardOpp'] : []), ...(s.tags.crowded ? ['crowded'] : []), ...((s.tags.streak as number) > 0 ? ['streakLive'] : []), `source:${s.source}`];
    for (const k of keys) {
      const e = bump(k);
      e.n++;
      e.regret += regret;
      if (bestL !== bestM && sd > 0 && regret > 2 * sd) e.sig++;
      if (significant) e.wrongSig++;
      s.actions.forEach((a, i) => {
        if (a.gameOver) return;
        const err = qhat[i]! - t.q[i]!;
        e.se2 += err * err;
        e.bias += err;
        e.rows++;
      });
    }
  }
  return Object.fromEntries(
    Object.entries(per).map(([k, e]) => [k, { samples: e.n, meanRegret: e.regret / e.n, significantWrongPct: (100 * e.wrongSig) / e.n, rmse: Math.sqrt(e.se2 / Math.max(1, e.rows)), bias: e.bias / Math.max(1, e.rows) }]),
  );
}
// teacher agreement: where a sample has both a rollout label and a deep-search estimate, how often does the deep search
// pick the rollout-best action, and what does its choice cost by the rollout label (all val + train samples)
function teacherAgreement(samples: Sample[]) {
  let n = 0;
  let agree = 0;
  let regret = 0;
  let sigWrong = 0;
  for (const s of samples) {
    const t = primaryTargets(s);
    const se = s.labels.find((l) => l.kind === 'search');
    if (!t || t.kind !== 'rollout' || !se?.values) continue;
    let bL = 0;
    let bS = 0;
    for (let i = 1; i < t.q.length; i++) {
      if (t.q[i]! > t.q[bL]!) bL = i;
      if (se.values[i]! > se.values[bS]!) bS = i;
    }
    n++;
    if (bL === bS) agree++;
    const r = t.q[bL]! - t.q[bS]!;
    regret += r;
    if (bL !== bS && r > 2 * Math.sqrt(t.pairedVar![bL]![bS]!)) sigWrong++;
  }
  return { samples: n, agreePct: (100 * agree) / Math.max(1, n), meanRegretVsRollout: regret / Math.max(1, n), significantWrongPct: (100 * sigWrong) / Math.max(1, n) };
}
const agreement = teacherAgreement([...train, ...val]);
console.log(`teacher agreement (deep search ${'vs'} rollout label, ${agreement.samples} samples): same best move ${agreement.agreePct.toFixed(1)} % · mean cost of the search's choice by the rollout label ${agreement.meanRegretVsRollout.toFixed(1)} · significantly worse ${agreement.significantWrongPct.toFixed(1)} %`);
/**
 * UNBIASED paired decision metric: the label value of the action each model picks at one ply (validation samples, whose
 * labels the models never saw). A choice does not depend on the label noise, so mean(q[new choice] − q[base choice]) is an
 * unbiased estimate of the per-decision gain BY THE TEACHER (exact = optimal; rollout = continuation policy π_c).
 * "Regret against the label argmax" is biased upward by noise and only kept for reference.
 */
function choiceOf(weights: Float64Array, s: Sample): number {
  let best = 0;
  let bestV = -Infinity;
  s.actions.forEach((a, i) => {
    let v = a.reward;
    if (!a.gameOver) {
      const x = postFeatures(a.post, m);
      const ph = phaseOf(a.post.n);
      for (let j = 0; j < m; j++) v += weights[ph * m + j]! * x[j]!;
    }
    if (v > bestV) (bestV = v), (best = i);
  });
  return best;
}
function pairedGain(wNew: Float64Array, wBase: Float64Array, samples: Sample[]) {
  const out: Record<string, { n: number; mean: number; se: number; differ: number }> = {};
  const acc: Record<string, number[]> = {};
  const differ: Record<string, number> = {};
  for (const s of samples) {
    const t = primaryTargets(s);
    if (!t) continue;
    const a = choiceOf(wNew, s);
    const b = choiceOf(wBase, s);
    const d = t.q[a]! - t.q[b]!;
    for (const k of ['all', `stage:${s.tags.stage}`, `kind:${t.kind}`, ...(s.tags.holdMove ? ['holdMove'] : [])]) {
      (acc[k] ??= []).push(d);
      differ[k] = (differ[k] ?? 0) + (a !== b ? 1 : 0);
    }
  }
  for (const [k, xs] of Object.entries(acc)) {
    const mean = xs.reduce((p, q) => p + q, 0) / xs.length;
    const se = Math.sqrt(xs.reduce((p, q) => p + (q - mean) ** 2, 0) / Math.max(1, xs.length - 1) / xs.length);
    out[k] = { n: xs.length, mean, se, differ: differ[k]! };
  }
  return out;
}
const gainVal = pairedGain(W, W0, val);
const gainTrain = pairedGain(W, W0, train);
for (const [k, g] of Object.entries(gainVal).sort()) console.log(`PAIRED val ${k.padEnd(14)} n ${String(g.n).padStart(5)} · choices differ ${String(g.differ).padStart(4)} · teacher-value gain per decision ${g.mean >= 0 ? '+' : ''}${g.mean.toFixed(1)} ± ${(1.96 * g.se).toFixed(1)}`);
console.log(`PAIRED train all · gain ${gainTrain.all!.mean.toFixed(1)} ± ${(1.96 * gainTrain.all!.se).toFixed(1)} (in-sample, optimistic)`);
const evalBase = evaluate(W0, val);
const evalNew = evaluate(W, val);
const evalTrainNew = evaluate(W, train);

const fmt = (x: number) => x.toFixed(1);
console.log(`train samples ${train.length} (${JSON.stringify(byKind)}) · val samples ${val.length} · rows per phase ${Array.from(rowsUsed).join('/')}`);
console.log(`λ ${lambda} · β ${beta} · α ${alpha} · τ ${tau} · τdiff ${tauDiff} · features ${m} · base ${baseName}`);
console.log(`${'category'.padEnd(18)} ${'n'.padStart(5)}  regret base → new   sig-wrong% base → new   rmse base → new   bias base → new`);
for (const k of Object.keys(evalNew).sort()) {
  const b = evalBase[k]!;
  const n = evalNew[k]!;
  console.log(`${k.padEnd(18)} ${String(n.samples).padStart(5)}  ${fmt(b.meanRegret).padStart(6)} → ${fmt(n.meanRegret).padStart(6)}   ${fmt(b.significantWrongPct).padStart(6)} → ${fmt(n.significantWrongPct).padStart(6)}   ${fmt(b.rmse).padStart(6)} → ${fmt(n.rmse).padStart(6)}   ${fmt(b.bias).padStart(7)} → ${fmt(n.bias).padStart(7)}`);
}
console.log(`(regret = label value of the label-best action − label value of the model's 1-ply choice, in points, RELATIVE TO THE TEACHER: exact = optimal, rollout = continuation policy π_c; train-split regret new ${fmt(evalTrainNew.all!.meanRegret)})`);

// ---- export --------------------------------------------------------------------------------------------------------
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const model: ValueModelData = {
  name,
  version: 1,
  profileId: base.profileId,
  profileKey: base.profileKey,
  featureCount: m,
  phases: NUM_PHASES,
  rulesVersion: rulesVersion(GAME_RULES),
  weights: Array.from(W, (w) => Math.round(w * 1e6) / 1e6),
  provenance: {
    trainedAt: new Date().toISOString(),
    trainSet: `maze datasets ${dataDirs.join(',')} · ${train.length} train samples (split: source game % 10 ≠ 7)`,
    states: train.length,
    rolloutsPerState: 0,
    rolloutPolicy: 'maze labels: exact (endgame solver, safe-only) + CRN rollouts of π_c (Optimal-8 search at small budget) for EVERY allowed action',
    iteration: 1,
    streakFormula: GAME_RULES.streakFormula,
    stackingMode: GAME_RULES.stacking.mode,
    notes: `maze/scripts/train.ts · prior toward ${baseName} λ ${lambda} · β ${beta} · α ${alpha} · τ ${tau}/${tauDiff}`,
  },
} as ValueModelData;
const dir = `${arg('outRoot', 'maze/artifacts/models')}/${name}`;
mkdirSync(dir, { recursive: true });
const modelJson = JSON.stringify(model, null, 1) + '\n';
writeFileSync(`${dir}/model.json`, modelJson);
const report = {
  name,
  modelSha256: sha(modelJson),
  data: dataDirs.map((d) => ({ dir: d, config: existsSync(`${d}/config.json`) ? JSON.parse(readFileSync(`${d}/config.json`, 'utf8')) : null })),
  hyper: { lambda, beta, alpha, tau, tauDiff, features: m, base: baseName },
  trainSamples: train.length,
  valSamples: val.length,
  byKind,
  rowsPerPhase: Array.from(rowsUsed),
  valBase: evalBase,
  valNew: evalNew,
  teacherAgreement: agreement,
  pairedGainVal: gainVal,
  pairedGainTrain: gainTrain.all,
};
writeFileSync(`${dir}/report.json`, JSON.stringify(report, null, 1) + '\n');
console.log(`written ${dir}/model.json (sha256 ${report.modelSha256.slice(0, 16)}…) and report.json`);
