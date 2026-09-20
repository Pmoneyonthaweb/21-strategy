/**
 * Monte-Carlo simulation from the command line (multi-threaded).
 *
 *   npm run sim -- --games 10000 --policy fast
 *   npm run sim -- --games 2000 --policy expectimax --depth 2
 *   npm run sim -- --games 10000 --policy greedy
 *   npm run sim -- --weights my-weights.json
 *
 * Deck i always uses deriveSeed(seed, i), so different policies/weights run
 * with the same seed face identical decks (paired comparison).
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { finalizeStats, mergeAccumulators, runSimulation, type PolicyId, type SimAccumulator, type SimConfig } from '../src/engine/simulator';
import { parseWeights, STRATEGY_WEIGHTS, type StrategyWeights } from '../src/config/strategyWeights';

interface Job {
  config: Omit<SimConfig, 'weights'> & { weights?: StrategyWeights };
}

function arg(name: string, def?: string): string | undefined {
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

if (!isMainThread && parentPort) {
  const job = workerData as Job;
  parentPort.postMessage(runSimulation(job.config));
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const games = Number(arg('games', '10000'));
  const policy = (arg('policy', 'fast') as PolicyId) ?? 'fast';
  const depth = Number(arg('depth', '2'));
  const seed = Number(arg('seed', '20260919'));
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const wfile = arg('weights');
  const weights = wfile ? parseWeights(JSON.parse(readFileSync(wfile, 'utf8'))) : STRATEGY_WEIGHTS;
  const t0 = performance.now();
  const acc = await runParallel({ games, policy, depth, seed, weights }, threads);
  const wall = performance.now() - t0;
  const s = finalizeStats(acc);
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  console.log(`\nPolicy: ${policy}${policy === 'expectimax' ? ` (depth ${depth})` : ''}   games: ${s.games}   seed: ${seed}   threads: ${threads}`);
  console.log(`Wall time: ${(wall / 1000).toFixed(2)}s   (${((s.games * 1000) / wall).toFixed(0)} games/s, ${((acc.decisions * 1000) / wall).toFixed(0)} decisions/s)`);
  console.log('----------------------------------------------------------');
  console.log(`Average final score   ${s.meanScore.toFixed(1)}  (±${s.meanCi95.toFixed(1)} 95% CI)`);
  console.log(`Median score          ${s.medianScore}`);
  console.log(`Highest / lowest      ${s.maxScore} / ${s.minScore}`);
  console.log(`P10 / P90             ${s.p10Score} / ${s.p90Score}`);
  console.log(`Std dev               ${s.stdDevScore.toFixed(1)}`);
  console.log(`Perfect runs          ${pct(s.perfectRate)}`);
  console.log(`Games with a bust     ${pct(s.bustRate)}   (avg busts ${s.avgBusts.toFixed(3)})`);
  console.log(`Deck completed        ${pct(s.completionRate)}   (avg deck processed ${pct(s.avgDeckProcessed)})`);
  console.log(`Avg Holds used        ${s.avgHoldsUsed.toFixed(3)}`);
  console.log(`Avg 21s               ${s.avg21s.toFixed(3)}`);
  console.log(`Avg five-card         ${s.avgFiveCards.toFixed(3)}`);
  console.log(`Avg five-card 21      ${s.avgFiveCard21s.toFixed(3)}`);
  console.log(`Avg three-7s          ${s.avgThreeSevens.toFixed(3)}`);
  console.log(`Avg longest streak    ${s.avgLongestStreak.toFixed(2)}`);
}
