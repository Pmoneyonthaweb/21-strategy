/**
 * STREAK RESEARCH: how do scores and the best strategy change under candidate
 * streak formulas? Runs the SAME deck set under every formula in STREAK_RULES
 * for the given policies, so the comparison is paired.
 *
 *   npx tsx scripts/streakResearch.ts --games 5000 [--set validation] [--policies fast,expectimax-live,value-search] [--model score-v2]
 *
 * Note: the V2 value models were trained under one formula (recorded in their
 * provenance); under a different formula they should be retrained
 * (`npm run train -- --streak FORMULA …`). The V1 heuristic and search read the
 * formula live through the rules, so they adapt automatically.
 */
import { availableParallelism } from 'node:os';
import { STREAK_RULES, withRules, type StreakRuleId } from '../src/config/gameRules';
import { finalizeStats, rateAtLeast, type PolicyId } from '../src/engine/simulator';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { deckSetByName } from '../src/training/seeds';
import { DEFAULT_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { arg, runParallel } from './simulate';

const games = Number(arg('games', '5000'));
const set = deckSetByName(arg('set', 'validation')!);
const policies = (arg('policies', 'fast,expectimax-live') ?? '').split(',').filter(Boolean) as PolicyId[];
const modelName = arg('model');
const model = modelName ? STRATEGY_MODELS[modelName] : undefined;
const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

console.log(`\nStreak research · ${games} ${set.name} decks · policies ${policies.join(', ')}${model ? ` · model ${model.name}` : ''}\n`);
console.log('formula                        policy            mean    median  ≥8k     ≥9k     ≥10k    streak pts  perfect');
for (const formula of Object.keys(STREAK_RULES) as StreakRuleId[]) {
  const rules = withRules({ streakFormula: formula });
  for (const policy of policies) {
    const acc = await runParallel({ games, seed: set.seed, policy, depth: 2, rules, model, search: DEFAULT_SIM_SEARCH }, threads);
    const s = finalizeStats(acc);
    console.log(
      `${formula.padEnd(30)} ${policy.padEnd(16)} ${f0(s.meanScore).padStart(7)} ${f0(s.medianScore).padStart(8)}  ${pct(rateAtLeast(s, 8000)).padStart(6)}  ${pct(rateAtLeast(s, 9000)).padStart(6)}  ${pct(rateAtLeast(s, 10000)).padStart(6)}  ${f0(s.composition.streak).padStart(10)}  ${pct(s.perfectRate).padStart(7)}`,
    );
  }
}
