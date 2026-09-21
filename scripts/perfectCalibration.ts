/**
 * PERFECT-BONUS PROBABILITY (phase 4, part 13): fit and CALIBRATE an estimate of
 *     P(the rest of the deck is completed without losing the Perfect bonus | state)
 * for the deployed engine, from measurable state variables (the value model's feature vector:
 * deck composition, lives, Holds, board flexibility, dangerous ranks, capacity two cards ahead, …).
 *
 *   npx tsx scripts/perfectCalibration.ts --engine p4s --train-games 3000 --val-games 3000 [--write]
 *
 * TRAIN decks: one logistic regression per cards-remaining phase, label = did THIS game end Perfect
 * (the policy's own continuation – exactly the quantity wanted). VALIDATION decks (never seen by the
 * fit): reliability table – in the bucket "predicted 80 %", did ≈ 80 % of the games end Perfect? –
 * plus the Brier score against the naive predictor (the phase's base rate).
 * `--write` stores the weights in src/strategies/generated/perfectModel.ts (used for the explanation
 * line and as a dynamic-mode variable; it is NOT part of the move choice unless a benchmark says so).
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compactApply, createCompactState, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { extractFeatures, NF, NUM_PHASES, phaseOf, PHASE_BOUNDS } from '../src/engine/features';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, REAL_RULES } from './engines';

interface Job {
  readonly kind: 'perfectgen';
  readonly engine: string;
  readonly setSeed: number;
  readonly start: number;
  readonly games: number;
}
interface Rows {
  x: Float32Array;
  y: Uint8Array;
  n: Uint8Array;
  rows: number;
}

function generate(job: Job): Rows {
  const { choose, ctx } = chooserFor(engineSpec(job.engine));
  const cr = ctx.cr;
  const s = createCompactState(4);
  const feat = new Float64Array(NF);
  const xs: number[] = [];
  const ys: number[] = [];
  const ns: number[] = [];
  for (let g = 0; g < job.games; g++) {
    const order = deckOf(job.setSeed, job.start + g);
    resetCompactForNewGame(s, REAL_RULES);
    const first = ys.length;
    for (let i = 0; i < order.length; i++) {
      // only states where the bonus is still alive are interesting (otherwise P = 0 by definition)
      if (i > 0 && s.busts === 0 && i % 2 === 0) {
        extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, false, cr, feat);
        for (let f = 0; f < NF; f++) xs.push(feat[f]!);
        ys.push(0);
        ns.push(s.n);
      }
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      const m = choose(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    const perfect = s.busts === 0 && s.n === 0 ? 1 : 0;
    for (let k = first; k < ys.length; k++) ys[k] = perfect;
  }
  return { x: Float32Array.from(xs), y: Uint8Array.from(ys), n: Uint8Array.from(ns), rows: ys.length };
}

async function gather(engine: string, setSeed: number, start: number, games: number, threads: number): Promise<Rows> {
  const per = Math.ceil(games / threads);
  const parts = await Promise.all(
    Array.from({ length: threads }, (_, t) => {
      const g = Math.min(per, games - t * per);
      if (g <= 0) return Promise.resolve(null);
      const job: Job = { kind: 'perfectgen', engine, setSeed, start: start + t * per, games: g };
      return new Promise<Rows>((resolve, reject) => {
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: job, execArgv: ['--import', 'tsx'] });
        w.once('message', resolve);
        w.once('error', reject);
      });
    }),
  );
  const ok = parts.filter((p): p is Rows => p !== null);
  const rows = ok.reduce((a, p) => a + p.rows, 0);
  const out: Rows = { x: new Float32Array(rows * NF), y: new Uint8Array(rows), n: new Uint8Array(rows), rows };
  let o = 0;
  for (const p of ok) {
    out.x.set(p.x, o * NF);
    out.y.set(p.y, o);
    out.n.set(p.n, o);
    o += p.rows;
  }
  return out;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** L2-regularised logistic regression by full-batch gradient descent on standardised features. */
function fitLogistic(data: Rows, idx: number[], lambda = 1e-3, iters = 400): Float64Array {
  const mean = new Float64Array(NF);
  const sd = new Float64Array(NF);
  for (const i of idx) for (let f = 0; f < NF; f++) mean[f]! += data.x[i * NF + f]!;
  for (let f = 0; f < NF; f++) mean[f]! /= idx.length;
  for (const i of idx) for (let f = 0; f < NF; f++) sd[f]! += (data.x[i * NF + f]! - mean[f]!) ** 2;
  for (let f = 0; f < NF; f++) sd[f] = Math.sqrt(sd[f]! / idx.length);
  const active: number[] = [];
  for (let f = 1; f < NF; f++) if (sd[f]! > 1e-9) active.push(f);
  const m = active.length;
  const w = new Float64Array(m);
  let b = 0;
  const grad = new Float64Array(m);
  const z = new Float64Array(m);
  let lr = 0.5;
  for (let it = 0; it < iters; it++) {
    grad.fill(0);
    let gb = 0;
    for (const i of idx) {
      let a = b;
      for (let k = 0; k < m; k++) {
        z[k] = (data.x[i * NF + active[k]!]! - mean[active[k]!]!) / sd[active[k]!]!;
        a += w[k]! * z[k]!;
      }
      const e = sigmoid(a) - data.y[i]!;
      gb += e;
      for (let k = 0; k < m; k++) grad[k]! += e * z[k]!;
    }
    b -= (lr * gb) / idx.length;
    for (let k = 0; k < m; k++) w[k]! -= lr * (grad[k]! / idx.length + lambda * w[k]!);
    if (it === 200) lr = 0.25;
  }
  // fold back to raw feature space: weights[0] = bias
  const raw = new Float64Array(NF);
  let bias = b;
  for (let k = 0; k < m; k++) {
    const f = active[k]!;
    raw[f] = w[k]! / sd[f]!;
    bias -= raw[f]! * mean[f]!;
  }
  raw[0] = bias;
  return raw;
}

if (!isMainThread && parentPort && (workerData as { kind?: string })?.kind === 'perfectgen') {
  parentPort.postMessage(generate(workerData as Job));
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const engine = arg('engine', 'p4s')!;
  const trainGames = Number(arg('train-games', '3000'));
  const valGames = Number(arg('val-games', '3000'));
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  console.log(`\nPerfect-probability model · engine ${engine} · ${trainGames} TRAIN games → fit · ${valGames} VALIDATION games → calibration`);
  const train = await gather(engine, DECK_SETS.TRAIN.seed ^ 0x9e11, 0, trainGames, threads);
  const val = await gather(engine, DECK_SETS.VALIDATION.seed, 40_000, valGames, threads);
  console.log(`  states with the bonus still alive: train ${train.rows.toLocaleString('en-US')} · validation ${val.rows.toLocaleString('en-US')}`);

  const weights = new Float64Array(NUM_PHASES * NF);
  const baseRate = new Float64Array(NUM_PHASES);
  for (let ph = 0; ph < NUM_PHASES; ph++) {
    const idx: number[] = [];
    for (let i = 0; i < train.rows; i++) if (phaseOf(train.n[i]!) === ph) idx.push(i);
    if (idx.length < NF * 5) continue;
    baseRate[ph] = idx.reduce((a, i) => a + train.y[i]!, 0) / idx.length;
    weights.set(fitLogistic(train, idx), ph * NF);
  }
  const predict = (d: Rows, i: number): number => {
    const ph = phaseOf(d.n[i]!);
    let a = 0;
    for (let f = 0; f < NF; f++) a += weights[ph * NF + f]! * d.x[i * NF + f]!;
    return sigmoid(a);
  };

  // ---- calibration on VALIDATION ----
  const buckets = Array.from({ length: 10 }, () => ({ n: 0, pred: 0, actual: 0 }));
  let brier = 0;
  let brierBase = 0;
  for (let i = 0; i < val.rows; i++) {
    const p = predict(val, i);
    const b = buckets[Math.min(9, Math.floor(p * 10))]!;
    b.n++;
    b.pred += p;
    b.actual += val.y[i]!;
    brier += (p - val.y[i]!) ** 2;
    brierBase += (baseRate[phaseOf(val.n[i]!)]! - val.y[i]!) ** 2;
  }
  console.log('\n  RELIABILITY on unseen VALIDATION games (states with the bonus alive)');
  console.log('   predicted bucket     states    mean predicted    actually Perfect');
  for (let k = 0; k < 10; k++) {
    const b = buckets[k]!;
    if (b.n === 0) continue;
    console.log(`     ${String(k * 10).padStart(3)}–${String(k * 10 + 10).padStart(3)} %    ${String(b.n).padStart(8)}    ${((100 * b.pred) / b.n).toFixed(1).padStart(12)} %    ${((100 * b.actual) / b.n).toFixed(1).padStart(14)} %`);
  }
  let ece = 0;
  for (const b of buckets) if (b.n > 0) ece += (b.n / val.rows) * Math.abs(b.pred / b.n - b.actual / b.n);
  console.log(`\n  expected calibration error ${(100 * ece).toFixed(2)} pp · Brier ${(brier / val.rows).toFixed(4)} vs ${(brierBase / val.rows).toFixed(4)} for the phase base rate (skill ${(100 * (1 - brier / brierBase)).toFixed(1)} %)`);
  for (let ph = 0; ph < NUM_PHASES; ph++) if (baseRate[ph]! > 0) console.log(`    phase ≤${PHASE_BOUNDS[ph]} cards: base rate ${(100 * baseRate[ph]!).toFixed(1)} %`);

  if (process.argv.includes('--write')) {
    mkdirSync('src/strategies/generated', { recursive: true });
    writeFileSync(
      'src/strategies/generated/perfectModel.json',
      JSON.stringify({ engine, trainedAt: new Date().toISOString(), trainGames, featureCount: NF, phases: NUM_PHASES, calibrationErrorPp: 100 * ece, weights: Array.from(weights, (x) => Math.round(x * 1e6) / 1e6) }),
    );
    console.log('\n  saved → src/strategies/generated/perfectModel.json');
  }
}
