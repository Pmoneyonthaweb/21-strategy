/**
 * TARGETED LEARNING (phase 4): refit the LATE phases of a value model on EXACT labels.
 *
 * The value model's targets are Monte-Carlo rollouts of the V1 heuristic – noisy (±200 per state) and
 * the value of a much weaker player. For positions with few cards left the exact endgame solver gives
 * the true optimal value V*(state) at no noise at all. This script
 *   1. plays TRAIN games with the search engine (ε-exploration) and labels every chance node with
 *      ≤ `--max-cards` cards to come with V* (skipping the rare ones the solver cannot finish in time),
 *   2. refits the phases that received enough labels (n ≤ 6 and 7…12) with the same ridge regression,
 *   3. splices them into the base model (all other phases unchanged) and writes it as a new model.
 * The search uses these phases as leaf values for roots with ~11–16 cards left – just above the range
 * the exact solver decides itself. Whether that helps is decided by a paired VALIDATION benchmark.
 *
 *   npx tsx scripts/trainExact.ts --name streak-exact-v1 --base streak-full-v2 --games 4000 --max-cards 9
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { RANK_STRIDE } from '../src/engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { extractFeatures, FEATURE_NAMES, NF, NUM_PHASES, PHASE_BOUNDS } from '../src/engine/features';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { loadValueModel, type ValueModelData } from '../src/engine/valueModel';
import { GAME_RULES } from '../src/config/gameRules';
import { fitValueModel } from '../src/training/fit';
import { mergeDatasets, type Dataset } from '../src/training/rollouts';
import { DECK_SETS } from '../src/training/seeds';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { arg, gitCommit } from './simulate';

interface ExactJob {
  readonly kind: 'exactgen';
  readonly seed: number;
  readonly games: number;
  readonly maxCards: number;
  readonly capMs: number;
  readonly epsilon: number;
  readonly behaviourNodes: number;
  readonly base: ValueModelData;
}

function generate(job: ExactJob): Dataset & { skipped: number } {
  const rules = GAME_RULES;
  const cr = getCompactRules(rules);
  const solver = new EndgameSolver(cr, { memoSizeLog2: 21 });
  const searcher = createSearchV2(loadValueModel(job.base), cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: job.behaviourNodes, relativeValues: true, endgame: undefined });
  const s = createCompactState(rules.columnCount);
  const deck = new Uint8Array(cr.deckSize);
  const feat = new Float64Array(NF);
  const buf = new Int32Array(64);
  const xs: number[] = [];
  const ys: number[] = [];
  const ns: number[] = [];
  let skipped = 0;
  for (let g = 0; g < job.games; g++) {
    const rng = createRng(deriveSeed(job.seed, g));
    shuffledDeckIndices(createRng(deriveSeed(job.seed ^ 0x3c6ef372, g)), rules, deck);
    resetCompactForNewGame(s, rules);
    for (let i = 0; i < deck.length; i++) {
      if (s.n <= job.maxCards && s.n >= 2) {
        const v = solver.stateValue(s, performance.now() + job.capMs);
        if (v === v) {
          extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, false, cr, feat);
          for (let f = 0; f < NF; f++) xs.push(feat[f]!);
          ys.push(v);
          ns.push(s.n);
        } else skipped++;
      }
      const r = deck[i]!;
      s.deck[r]!--;
      s.n--;
      let m: number;
      if (rng() < job.epsilon) {
        // exploration: a random move that does not bust (if any) – the labels stay exact whatever the policy
        const k = enumerateMoves(s, r, 1, cr, buf);
        const safe: number[] = [];
        for (let j = 0; j < k; j++) {
          const mv = buf[j]!;
          const code = moveHold(mv) === moveTarget(mv) ? 0 : s.cols[moveTarget(mv)]!;
          if (!(cr.table.flags[code * RANK_STRIDE + r]! & 1)) safe.push(mv);
        }
        m = safe.length > 0 ? safe[Math.floor(rng() * safe.length)]! : searcher.chooseForSimulation(s, r);
      } else m = searcher.chooseForSimulation(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
  }
  const rows = ys.length;
  return { x: Float32Array.from(xs), y: Float32Array.from(ys), variance: new Float32Array(rows), cardsRemaining: Uint8Array.from(ns), rows, skipped };
}

if (!isMainThread && parentPort && (workerData as { kind?: string })?.kind === 'exactgen') {
  parentPort.postMessage(generate(workerData as ExactJob));
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const name = arg('name');
  if (!name) throw new Error('--name is required');
  const baseName = arg('base', 'streak-full-v2')!;
  const base = STRATEGY_MODELS[baseName];
  if (!base) throw new Error(`Unknown base model "${baseName}"`);
  if (base.featureCount !== NF) console.log(`note: base model has ${base.featureCount} features, the feature set has ${NF} – the refitted phases use all ${NF}.`);
  const games = Number(arg('games', '4000'));
  const maxCards = Number(arg('max-cards', '9'));
  const capMs = Number(arg('cap-ms', '2500'));
  const epsilon = Number(arg('epsilon', '0.15'));
  const behaviourNodes = Number(arg('behaviour-nodes', '1500'));
  const lambda = Number(arg('lambda', '1e-3'));
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const trainSeed = DECK_SETS.TRAIN.seed ^ 0x51a7e; // TRAIN decks only

  console.log(`\n=== exact-label training "${name}" · base ${baseName} · ${games} TRAIN games · labels for ≤ ${maxCards} cards to come · cap ${capMs} ms · ε ${epsilon}`);
  const t0 = performance.now();
  const per = Math.ceil(games / threads);
  const parts = await Promise.all(
    Array.from({ length: threads }, (_, t) => {
      const g = Math.min(per, games - t * per);
      if (g <= 0) return Promise.resolve(null);
      const job: ExactJob = { kind: 'exactgen', seed: deriveSeed(trainSeed, t), games: g, maxCards, capMs, epsilon, behaviourNodes, base };
      return new Promise<Dataset & { skipped: number }>((resolve, reject) => {
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: job, execArgv: ['--import', 'tsx'] });
        w.once('message', resolve);
        w.once('error', reject);
      });
    }),
  );
  const ok = parts.filter((p): p is Dataset & { skipped: number } => p !== null);
  const data = mergeDatasets(ok);
  const skipped = ok.reduce((a, p) => a + p.skipped, 0);
  console.log(`dataset: ${data.rows.toLocaleString()} exactly labelled states (${skipped.toLocaleString()} skipped: solve > ${capMs} ms) in ${((performance.now() - t0) / 1000).toFixed(0)} s`);

  const fit = fitValueModel(data, { lambda });
  const baseW = loadValueModel(base).w; // zero-padded to NF
  const weights = Float64Array.from(baseW);
  const refitted: number[] = [];
  for (const p of fit.perPhase) {
    if (p.rows >= NF * 4 && p.holdoutR2 > 0) {
      for (let f = 0; f < NF; f++) weights[p.phase * NF + f] = fit.weights[p.phase * NF + f]!;
      refitted.push(p.phase);
    }
    if (p.rows > 0) console.log(`  phase ${p.phase} (≤${PHASE_BOUNDS[p.phase]} cards): rows ${p.rows}  train R² ${p.trainR2.toFixed(4)}  hold-out R² ${p.holdoutR2.toFixed(4)}  RMSE ${p.holdoutRmse.toFixed(1)}${refitted.includes(p.phase) ? '   ← refitted on exact labels' : ''}`);
  }
  // For comparison: how well did the BASE model predict the exact values of the same states?
  for (const ph of refitted) {
    let sse = 0;
    let bias = 0;
    let cnt = 0;
    for (let i = 0; i < data.rows; i++) {
      const n = data.cardsRemaining[i]!;
      if ((n <= PHASE_BOUNDS[0]! ? 0 : 1) !== ph) continue;
      let pred = 0;
      for (let f = 0; f < NF; f++) pred += baseW[ph * NF + f]! * data.x[i * NF + f]!;
      sse += (pred - data.y[i]!) ** 2;
      bias += pred - data.y[i]!;
      cnt++;
    }
    console.log(`  base model on the same exact values, phase ${ph}: RMSE ${Math.sqrt(sse / Math.max(1, cnt)).toFixed(1)} · bias ${(bias / Math.max(1, cnt)).toFixed(1)} (negative = the rollout-trained model UNDER-values optimal play)`);
  }

  const model: ValueModelData = {
    ...base,
    name,
    version: base.version + 1,
    featureCount: NF,
    phases: NUM_PHASES,
    weights: Array.from(weights, (w) => Math.round(w * 1e6) / 1e6),
    provenance: {
      ...base.provenance,
      trainedAt: new Date().toISOString(),
      iteration: base.provenance.iteration + 1,
      notes: `phases ${refitted.join(',')} refitted on EXACT endgame values (${data.rows} states, ≤ ${maxCards} cards, TRAIN decks, ε ${epsilon}); other phases = ${baseName} · hold-out R² ${fit.holdoutR2.toFixed(4)} · commit ${gitCommit()}`,
    },
  };
  delete (model as { validation?: unknown }).validation;
  delete (model as { searchValidation?: unknown }).searchValidation;
  const dir = 'src/strategies/generated';
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}.ts`, `// GENERATED by scripts/trainExact.ts – do not edit. ${model.provenance.trainedAt}\nimport type { ValueModelData } from '../../engine/valueModel';\n\nexport const MODEL: ValueModelData = ${JSON.stringify(model, null, 1)};\n`);
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && f !== 'index.ts' && f !== 'perfectModel.ts') // perfectModel.ts exports PERFECT_MODEL, not MODEL
    .map((f) => f.replace(/\.ts$/, ''))
    .sort();
  writeFileSync(
    `${dir}/index.ts`,
    `// GENERATED by scripts/train.ts – lists every model in this folder. Do not edit by hand.\nimport type { ValueModelData } from '../../engine/valueModel';\n${names.map((n, i) => `import { MODEL as m${i} } from './${n}';`).join('\n')}\n\nexport const GENERATED_MODELS: Readonly<Record<string, ValueModelData>> = {\n${names.map((n, i) => `  '${n}': m${i},`).join('\n')}\n};\n`,
  );
  mkdirSync('sim-results/training', { recursive: true });
  writeFileSync(`sim-results/training/${name}.json`, JSON.stringify({ model, fit: { holdoutR2: fit.holdoutR2, holdoutRmse: fit.holdoutRmse, perPhase: fit.perPhase }, refitted, rows: data.rows, skipped, featureNames: FEATURE_NAMES }, null, 1));
  console.log(`\nSaved model → ${dir}/${name}.ts (phases ${refitted.join(', ')} exact, rest ${baseName}). Validate with: npx tsx scripts/pairedBenchmark.ts --engines p4b,p4b --model …`);
}
