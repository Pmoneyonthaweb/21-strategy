/**
 * Monte-Carlo simulation from the command line (multi-threaded).
 *
 *   npm run sim -- --set test --games 100000 --policy fast
 *   npm run sim -- --set validation --games 10000 --policy expectimax-live --depth 2
 *   npm run sim -- --policy greedy --set test --games 100000 --out sim-results/greedy.json
 *   npm run sim -- --streak HYPOTHETICAL_FLAT_100 --stacking ADDITIVE     (streak / stacking research)
 *   npm run sim -- --weights my-weights.json
 *
 * Deck i of a set always uses deriveSeed(set.seed, i), so different policies
 * run on the same set face identical decks (paired comparison).
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import {
  finalizeStats,
  mergeAccumulators,
  RECORD_SIZE,
  runSimulation,
  type PolicyId,
  type SimAccumulator,
  type SimConfig,
} from '../src/engine/simulator';
import { parseWeights, STRATEGY_WEIGHTS, type StrategyWeights } from '../src/config/strategyWeights';
import { GAME_RULES, withRules, type GameRules, type StackingMode, type StreakRuleId, STREAK_RULES } from '../src/config/gameRules';
import { deckSetByName } from '../src/training/seeds';
import { formatStats } from '../src/training/report';

interface Job {
  config: Omit<SimConfig, 'weights' | 'rules'> & { weights?: StrategyWeights; rules?: GameRules };
}

export function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

export async function runParallel(config: SimConfig, threads = Math.max(1, availableParallelism() - 1)): Promise<SimAccumulator> {
  const per = Math.ceil(config.games / threads);
  const jobs: Promise<SimAccumulator>[] = [];
  for (let t = 0; t < threads; t++) {
    const start = (config.startIndex ?? 0) + t * per;
    const games = Math.min(per, config.games - t * per);
    if (games <= 0) break;
    const job: Job = { config: { ...config, startIndex: start, games } };
    jobs.push(
      new Promise((resolve, reject) => {
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: job, execArgv: ['--import', 'tsx'] });
        w.once('message', (acc: SimAccumulator) => resolve(acc));
        w.once('error', reject);
      }),
    );
  }
  return mergeAccumulators(await Promise.all(jobs));
}

export function rulesFromArgs(): GameRules {
  const streak = arg('streak');
  const stacking = arg('stacking');
  if (!streak && !stacking) return GAME_RULES;
  if (streak && !(streak in STREAK_RULES)) throw new Error(`Unknown streak formula "${streak}" (${Object.keys(STREAK_RULES).join(', ')})`);
  return withRules({
    ...(streak ? { streakFormula: streak as StreakRuleId } : {}),
    ...(stacking ? { stacking: { mode: stacking as StackingMode } } : {}),
  });
}

export function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

if (!isMainThread && parentPort) {
  const job = workerData as Job;
  parentPort.postMessage(runSimulation(job.config));
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const games = Number(arg('games', '10000'));
  const policy = (arg('policy', 'fast') as PolicyId) ?? 'fast';
  const depth = Number(arg('depth', '2'));
  const setName = arg('set', 'test')!;
  const set = deckSetByName(setName);
  const seed = Number(arg('seed', String(set.seed)));
  const startIndex = Number(arg('start', '0'));
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const wfile = arg('weights');
  const weights = wfile ? parseWeights(JSON.parse(readFileSync(wfile, 'utf8'))) : STRATEGY_WEIGHTS;
  const rules = rulesFromArgs();
  const out = arg('out');
  const t0 = performance.now();
  const acc = await runParallel({ games, policy, depth, seed, startIndex, weights, rules, keepRecords: !!arg('records') || !!out }, threads);
  const wall = performance.now() - t0;
  const s = finalizeStats(acc);
  console.log(
    `\nPolicy: ${policy}${policy.startsWith('expectimax') ? ` (depth ${depth})` : ''}   set: ${setName.toUpperCase()} (seed ${seed}, decks ${startIndex}…${startIndex + games - 1})   threads: ${threads}` +
      `${rules !== GAME_RULES ? `   rules: streak=${rules.streakFormula} stacking=${rules.stacking.mode}` : ''}`,
  );
  console.log(`Wall time: ${(wall / 1000).toFixed(2)}s   (${((s.games * 1000) / wall).toFixed(0)} games/s, ${((acc.decisions * 1000) / wall).toFixed(0)} decisions/s)`);
  console.log('----------------------------------------------------------');
  for (const line of formatStats(s)) console.log(line);
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    const payload = {
      generatedAt: new Date().toISOString(),
      commit: gitCommit(),
      config: { policy, depth, set: setName.toUpperCase(), seed, startIndex, games, weights: wfile ?? 'built-in', streakFormula: rules.streakFormula, stacking: rules.stacking.mode },
      wallSeconds: wall / 1000,
      stats: s,
      /** Per-game scores (for paired comparisons and top/bottom analysis). */
      scores: acc.records ? Array.from({ length: acc.games }, (_, i) => acc.records![i * RECORD_SIZE]!) : undefined,
    };
    writeFileSync(out, JSON.stringify(payload));
    console.log(`\nSaved → ${out}`);
  }
}
