/**
 * Train a learned value model (one policy-iteration step) and validate it.
 *
 *   npm run train -- --name score-v2 --profile SCORE --games 3000 --rollouts 32
 *   npm run train -- --name score-v3 --base score-v2 --profile SCORE --games 3000
 *   npm run train -- --name highroll-a-v1 --profile HIGH_ROLL_A --base score-v3
 *   options: --sample 0.25  --epsilon 0.1  --lambda 1e-3  --validate 20000  --streak F  --stacking M  --notes "…"
 *
 * Steps: (1) play TRAIN-set games with the base policy (V1 heuristic when no
 * base model), sampling chance-node states with ε-exploration; (2) estimate
 * each state's value with K rollouts of the same policy; (3) fit the
 * piecewise-linear model; (4) write src/strategies/generated/<name>.ts with
 * full provenance; (5) validate the ONE-PLY greedy policy on VALIDATION decks
 * against the V1 fast heuristic and the base model (paired). Search-based
 * evaluation is done separately with `npm run sim -- --policy value-search`.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { deriveSeed } from '../src/engine/cards';
import { generateDataset, mergeDatasets, type Dataset, type GenerationConfig } from '../src/training/rollouts';
import { fitValueModel } from '../src/training/fit';
import { NF, NUM_PHASES, FEATURE_NAMES, PHASE_BOUNDS, parseFeatureGroups } from '../src/engine/features';
import type { ValueModelData } from '../src/engine/valueModel';
import { profileByName } from '../src/config/strategyProfiles';
import { GAME_RULES, rulesVersion, withRules, type GameRules, type StackingMode, type StreakRuleId } from '../src/config/gameRules';
import { BLITZ_RULES } from '../src/config/blitzRules';
import { PERSISTENT_STREAK_RULES } from '../src/config/persistentStreakRules';
import { DECK_SETS } from '../src/training/seeds';
import { finalizeStats, type SimAccumulator } from '../src/engine/simulator';
import { formatPaired, formatStats, pairedComparison } from '../src/training/report';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { DEFAULT_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { arg, gitCommit, runParallel } from './simulate';

const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
const WORKER_BOOT = `import(${JSON.stringify(TSX_API)}).then(({ register }) => { register(); return import(${JSON.stringify(import.meta.url)}); })`;

interface GenJob {
  readonly kind: 'gen';
  readonly seed: number;
  readonly games: number;
  readonly sampleRate: number;
  readonly rolloutsPerState: number;
  readonly epsilon: number;
  readonly model: ValueModelData | null;
  readonly rolloutPolicy: 'v1' | 'greedy' | 'd1' | 'search';
  readonly rolloutNodes: number;
  readonly behaviourPolicy: 'v1' | 'search' | 'same';
  readonly behaviourNodes: number;
  readonly disabledGroups: number;
  readonly profileKey: string;
  readonly streak?: string;
  readonly stacking?: string;
  readonly rulesId?: string;
}

function rulesFor(streak?: string, stacking?: string, rulesId?: string): GameRules {
  if (rulesId === 'persistent') {
    if (streak || stacking) throw new Error('--rules persistent cannot be combined with --streak / --stacking');
    return PERSISTENT_STREAK_RULES;
  }
  // --rules blitz: the 21 Blitz preset (config/blitzRules.ts); streak / stacking overrides are Triumph-only knobs
  if (rulesId === 'blitz') {
    if (streak || stacking) throw new Error('--rules blitz cannot be combined with --streak / --stacking');
    return BLITZ_RULES;
  }
  if (rulesId && rulesId !== 'triumph') throw new Error(`Unknown --rules "${rulesId}" (triumph | blitz | persistent)`);
  if (!streak && !stacking) return GAME_RULES;
  return withRules({
    ...(streak ? { streakFormula: streak as StreakRuleId } : {}),
    ...(stacking ? { stacking: { mode: stacking as StackingMode } } : {}),
  });
}

if (!isMainThread && parentPort && (workerData as { kind?: string })?.kind === 'gen') {
  const job = workerData as GenJob;
  const cfg: GenerationConfig = {
    seed: job.seed,
    games: job.games,
    sampleRate: job.sampleRate,
    rolloutsPerState: job.rolloutsPerState,
    epsilon: job.epsilon,
    model: job.model,
    rolloutPolicy: job.rolloutPolicy,
    rolloutNodes: job.rolloutNodes,
    behaviourPolicy: job.behaviourPolicy,
    behaviourNodes: job.behaviourNodes,
    disabledGroups: job.disabledGroups,
    profile: profileByName(job.profileKey),
    rules: rulesFor(job.streak, job.stacking, job.rulesId),
  };
  const ds = generateDataset(cfg);
  parentPort.postMessage(ds);
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const name = arg('name');
  if (!name) throw new Error('--name is required');
  const profileKey = (arg('profile', 'SCORE') ?? 'SCORE').toUpperCase();
  const profile = profileByName(profileKey);
  const games = Number(arg('games', '3000'));
  const sampleRate = Number(arg('sample', '0.25'));
  const rollouts = Number(arg('rollouts', '32'));
  const epsilon = Number(arg('epsilon', '0.1'));
  const lambda = Number(arg('lambda', '1e-3'));
  const validateGames = Number(arg('validate', '20000'));
  const baseName = arg('base');
  const streak = arg('streak');
  const stacking = arg('stacking');
  const rulesId = arg('rules');
  const sourceBase = baseName ? STRATEGY_MODELS[baseName] : null;
  if (baseName && !sourceBase) throw new Error(`Unknown base model "${baseName}"`);
  // Explicit research transplant: the source model supplies behavior / rollout weights, while all rewards
  // and labels use the persistent game. The produced model is tagged with the NEW rules version below.
  const base = rulesId === 'persistent' && sourceBase && sourceBase.rulesVersion !== rulesVersion(PERSISTENT_STREAK_RULES)
    ? { ...sourceBase, rulesVersion: undefined }
    : sourceBase;
  if (base !== sourceBase) console.warn(`Training with transplanted ${baseName} behavior; its old weights are unvalidated under persistent streaks.`);
  const rp = arg('rollout-policy', 'v1');
  const rolloutPolicy: 'v1' | 'greedy' | 'd1' | 'search' = rp === 'd1' ? 'd1' : rp === 'greedy' ? 'greedy' : rp === 'search' ? 'search' : 'v1';
  const rolloutNodes = Number(arg('rollout-nodes', '400'));
  const bp = arg('behaviour', baseName ? 'search' : 'v1');
  const behaviourPolicy: 'v1' | 'search' | 'same' = bp === 'search' ? 'search' : bp === 'same' ? 'same' : 'v1';
  const behaviourNodes = Number(arg('behaviour-nodes', '2000'));
  const disabledGroups = parseFeatureGroups(arg('disable'));
  const rules = rulesFor(streak, stacking, rulesId);
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const trainSeed = Number(arg('seed', String(DECK_SETS.TRAIN.seed)));
  const iteration = base ? base.provenance.iteration + 1 : 1;

  console.log(`\n=== train "${name}" · profile ${profile.label} · base ${baseName ?? 'V1 heuristic'} · iteration ${iteration}`);
  console.log(
    `games ${games} · sample ${sampleRate} · rollouts/state ${rollouts} · ε ${epsilon} · rollout policy ${base ? rolloutPolicy : 'V1'} · behaviour ${base ? behaviourPolicy : 'V1'} · threads ${threads} · rules streak=${rules.streakFormula} stacking=${rules.stacking.mode}`,
  );

  // ---- 1+2. Generate ---------------------------------------------------------
  const t0 = performance.now();
  const per = Math.ceil(games / threads);
  const parts = await Promise.all(
    Array.from({ length: threads }, (_, t) => {
      const g = Math.min(per, games - t * per);
      if (g <= 0) return Promise.resolve(null);
      const job: GenJob = {
        kind: 'gen',
        seed: deriveSeed(trainSeed ^ (iteration * 7919), t),
        games: g,
        sampleRate,
        rolloutsPerState: rollouts,
        epsilon,
        model: base ?? null,
        rolloutPolicy,
        rolloutNodes,
        behaviourPolicy,
        behaviourNodes,
        disabledGroups,
        profileKey,
        streak,
        stacking,
        rulesId,
      };
      return new Promise<Dataset>((resolve, reject) => {
        // same bootstrap as scripts/simulate.ts: the worker registers tsx itself (Node 22 needs this for extensionless imports)
        const w = new Worker(WORKER_BOOT, { eval: true, workerData: job });
        w.once('message', (ds: Dataset) => resolve(ds));
        w.once('error', reject);
      });
    }),
  );
  const data = mergeDatasets(parts.filter((p): p is Dataset => p !== null));
  const genSec = (performance.now() - t0) / 1000;
  console.log(`dataset: ${data.rows.toLocaleString()} states × ${NF} features in ${genSec.toFixed(0)}s  (${((data.rows * rollouts) / genSec).toFixed(0)} rollouts/s)`);

  // ---- 3. Fit ------------------------------------------------------------------
  const fit = fitValueModel(data, { lambda });
  console.log(`fit: hold-out R² ${fit.holdoutR2.toFixed(4)} · RMSE ${fit.holdoutRmse.toFixed(1)} points`);
  for (const p of fit.perPhase) {
    console.log(`  phase ${p.phase} (≤${PHASE_BOUNDS[p.phase]} cards): rows ${p.rows}  train R² ${p.trainR2.toFixed(3)}  hold-out R² ${p.holdoutR2.toFixed(3)}  RMSE ${p.holdoutRmse.toFixed(0)}`);
  }

  // ---- 4. Write model -----------------------------------------------------------
  const model: ValueModelData = {
    name,
    version: iteration,
    profileId: profile.id,
    profileKey,
    featureCount: NF,
    phases: NUM_PHASES,
    rulesVersion: rulesVersion(rules),
    ...(disabledGroups ? { disabledGroups } : {}),
    weights: Array.from(fit.weights, (w) => Math.round(w * 1e6) / 1e6),
    provenance: {
      trainedAt: new Date().toISOString(),
      trainSet: `TRAIN seed ${trainSeed} · ${games} games · sample ${sampleRate} · ε ${epsilon}`,
      states: data.rows,
      rolloutsPerState: rollouts,
      rolloutPolicy: `${rolloutPolicy === 'v1' || !baseName ? 'V1 fast heuristic' : `value-${rolloutPolicy}${rolloutPolicy === 'search' ? ` n${rolloutNodes}` : ''}(${baseName})`} · behaviour ${baseName ? `${behaviourPolicy}${behaviourPolicy === 'search' ? ` n${behaviourNodes}` : ''}(${baseName})` : 'V1'}`,
      iteration,
      streakFormula: rules.streakFormula,
      stackingMode: rules.stacking.mode,
      notes: `${arg('notes', '') ?? ''}${rulesId ? ` · rules ${rulesId} (${rulesVersion(rules)})` : ''} · hold-out R² ${fit.holdoutR2.toFixed(4)} · commit ${gitCommit()}`,
    },
  };

  // ---- 5. Validate (one-ply greedy) ---------------------------------------------
  const vSeed = DECK_SETS.VALIDATION.seed;
  console.log(`\nvalidation on ${validateGames.toLocaleString()} VALIDATION decks (one-ply greedy over the new model)…`);
  const newAcc = await runParallel({ games: validateGames, seed: vSeed, policy: 'value-greedy', model, rules, keepRecords: true }, threads);
  const newStats = finalizeStats(newAcc);
  for (const line of formatStats(newStats)) console.log('  ' + line);
  const v1Acc: SimAccumulator = await runParallel({ games: validateGames, seed: vSeed, policy: 'fast', rules, keepRecords: true }, threads);
  console.log('\n  ' + formatPaired(`${name} greedy vs V1 fast heuristic`, pairedComparison(v1Acc, newAcc)));
  let baseLine = '';
  if (base) {
    const baseAcc = await runParallel({ games: validateGames, seed: vSeed, policy: 'value-greedy', model: base, rules, keepRecords: true }, threads);
    baseLine = formatPaired(`${name} greedy vs ${baseName} greedy`, pairedComparison(baseAcc, newAcc));
    console.log('  ' + baseLine);
  }

  // Search-based validation: what actually gets deployed (value-search under the simulation node budget).
  const searchGames = Number(arg('validate-search', '0'));
  let searchValidation: ValueModelData['validation'] | undefined;
  if (searchGames > 0) {
    const nodes = Number(arg('nodes', '8000'));
    console.log(`\nsearch validation on ${searchGames.toLocaleString()} VALIDATION decks (value-search, node budget ${nodes})…`);
    const searchAcc = await runParallel(
      { games: searchGames, seed: vSeed, policy: 'value-search', model, rules, search: { ...DEFAULT_SIM_SEARCH, nodeBudget: nodes }, keepRecords: true },
      threads,
    );
    const st = finalizeStats(searchAcc);
    for (const line of formatStats(st)) console.log('  ' + line);
    const refAcc = await runParallel({ games: searchGames, seed: vSeed, policy: 'expectimax-live', depth: 2, rules, keepRecords: true }, threads);
    console.log('  ' + formatPaired(`${name} search vs V1 expectimax d2 (old live)`, pairedComparison(refAcc, searchAcc)));
    if (base) {
      const baseSearchAcc = await runParallel(
        { games: searchGames, seed: vSeed, policy: 'value-search', model: base, rules, search: { ...DEFAULT_SIM_SEARCH, nodeBudget: nodes }, keepRecords: true },
        threads,
      );
      console.log('  ' + formatPaired(`${name} search vs ${baseName} search`, pairedComparison(baseSearchAcc, searchAcc)));
    }
    searchValidation = { set: `VALIDATION seed ${vSeed} · value-search n${nodes}`, games: searchGames, meanScore: st.meanScore, medianScore: st.medianScore, perfectRate: st.perfectRate };
  }

  const finalModel: ValueModelData = {
    ...model,
    validation: { set: `VALIDATION seed ${vSeed} · greedy`, games: validateGames, meanScore: newStats.meanScore, medianScore: newStats.medianScore, perfectRate: newStats.perfectRate },
    ...(searchValidation ? { searchValidation } : {}),
  };
  const dir = 'src/strategies/generated';
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/${name}.ts`;
  writeFileSync(
    file,
    `// GENERATED by scripts/train.ts – do not edit. ${finalModel.provenance.trainedAt}\nimport type { ValueModelData } from '../../engine/valueModel';\n\nexport const MODEL: ValueModelData = ${JSON.stringify(finalModel, null, 1)};\n`,
  );
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && f !== 'index.ts' && f !== 'perfectModel.ts' && f !== 'reranker-v1.ts') // perfectModel.ts / reranker-v1.ts export other things, not MODEL
    .map((f) => f.replace(/\.ts$/, ''))
    .sort();
  writeFileSync(
    `${dir}/index.ts`,
    `// GENERATED by scripts/train.ts – lists every model in this folder. Do not edit by hand.\nimport type { ValueModelData } from '../../engine/valueModel';\n${names
      .map((n, i) => `import { MODEL as m${i} } from './${n}';`)
      .join('\n')}\n\nexport const GENERATED_MODELS: Readonly<Record<string, ValueModelData>> = {\n${names.map((n, i) => `  '${n}': m${i},`).join('\n')}\n};\n`,
  );
  mkdirSync('sim-results/training', { recursive: true });
  writeFileSync(
    `sim-results/training/${name}.json`,
    JSON.stringify({ model: finalModel, fit: { holdoutR2: fit.holdoutR2, holdoutRmse: fit.holdoutRmse, perPhase: fit.perPhase }, validation: newStats, featureNames: FEATURE_NAMES }, null, 1),
  );
  console.log(`\nSaved model → ${file}   (registry updated: ${names.join(', ')})`);
}

