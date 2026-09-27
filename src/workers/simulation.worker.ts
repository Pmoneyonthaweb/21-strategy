/**
 * Heavy computation off the UI thread: Monte-Carlo batches, position
 * rollouts ("deep check"), latency benchmarks and the Coach's side work
 * (engine replays of a recorded deck, the perfect-foresight DP, paired practice).
 */
import { GAME_RULES, withRules, type GameRules } from '../config/gameRules';
import { rolloutEvaluate, runSimulation, type SimConfig } from '../engine/simulator';
import { OPTIMAL_SIM_SEARCH } from '../engine/strategyEngineV2';
import { optimalModel } from '../config/optimalEngine';
import { generateBenchPositions, runDecisionBenchmark } from '../engine/benchmark';
import { playDeck, runPracticeJob } from '../engine/engineLine';
import { solveForesight } from '../engine/clairvoyant';
import type { RuleOverrides, WorkerRequest, WorkerResponse } from './protocol';

const ctx = self as unknown as { postMessage(msg: WorkerResponse): void; onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null };

const rulesCache = new Map<string, GameRules>();
function rulesFor(o?: RuleOverrides): GameRules {
  if (!o || (!o.stackingMode && !o.streakFormula)) return GAME_RULES;
  const key = `${o.stackingMode ?? ''}|${o.streakFormula ?? ''}`;
  let r = rulesCache.get(key);
  if (!r) {
    r = withRules({
      ...(o.stackingMode ? { stacking: { mode: o.stackingMode } } : {}),
      ...(o.streakFormula ? { streakFormula: o.streakFormula } : {}),
    });
    rulesCache.set(key, r);
  }
  return r;
}

ctx.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === 'sim') {
      const { job } = msg;
      const base = { games: job.games, seed: job.seed, startIndex: job.startIndex, rules: rulesFor(job.rules) };
      // the production Optimal engine, exactly as benchmarked (engine `optimal` in scripts/engines.ts)
      const config: SimConfig =
        job.engine === 'optimal'
          ? { ...base, policy: 'value-search', model: optimalModel(), search: OPTIMAL_SIM_SEARCH }
          : { ...base, policy: job.policy, depth: job.depth, weights: job.weights };
      const acc = runSimulation(
        config,
        (done) => ctx.postMessage({ type: 'progress', id: msg.id, done }),
        msg.progressEvery,
      );
      ctx.postMessage({ type: 'sim-done', id: msg.id, acc });
    } else if (msg.type === 'rollout') {
      const results = rolloutEvaluate(msg.state, msg.card, msg.moves, msg.samples, { policy: msg.policy, weights: msg.weights });
      ctx.postMessage({ type: 'rollout-done', id: msg.id, results });
    } else if (msg.type === 'bench') {
      const { job } = msg;
      const positions = generateBenchPositions(job.decisions, job.seed);
      const samples = runDecisionBenchmark(positions, {
        engine: job.engine,
        maxDepth: job.depth,
        timeBudgetMs: job.budgetMs,
        weights: job.weights,
      });
      ctx.postMessage({ type: 'bench-done', id: msg.id, result: { samples } });
    } else if (msg.type === 'deck-replay') {
      // the same builder as engineLine.playDeck (one source of truth for how a Coach engine is configured)
      const line = playDeck(msg.job.engine, msg.job.deck, GAME_RULES);
      ctx.postMessage({ type: 'deck-replay-done', id: msg.id, line });
    } else if (msg.type === 'foresight') {
      const result = solveForesight(msg.deck, msg.budget, GAME_RULES);
      ctx.postMessage({ type: 'foresight-done', id: msg.id, result });
    } else if (msg.type === 'practice') {
      const every = Math.max(1, msg.progressEvery);
      const result = runPracticeJob(
        msg.job,
        (done, total) => {
          if (done % every === 0 || done === total) ctx.postMessage({ type: 'progress', id: msg.id, done });
        },
        GAME_RULES,
      );
      ctx.postMessage({ type: 'practice-done', id: msg.id, result });
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
