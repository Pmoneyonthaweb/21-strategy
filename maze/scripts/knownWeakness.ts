/**
 * The app's one expected-failing test (src/tests/strategy.test.ts "KNOWN WEAKNESS", it.fails) targets the LEGACY V1
 * heuristic engine. This script plays the same position with the engines the maze project compares (SearchV2 +
 * production model / maze model, live settings) to show whether the weakness affects them.
 *   npx tsx maze/scripts/knownWeakness.ts
 */
import { recommendMove } from '../../src/engine/strategyEngine';
import { recommendMoveV2 } from '../../src/engine/strategyEngineV2Live';
import { OPTIMAL_LIVE_SEARCH, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { GAME_RULES } from '../../src/config/gameRules';
import { syntheticState } from '../../src/tests/testUtils';

const state = syntheticState(['2,3,4,2', 'A']);
const show = (label: string, r: { move: unknown; outcome: { scores: readonly string[] } }) => console.log(`${label.padEnd(44)} ${JSON.stringify(r.move)} ${r.outcome.scores.join('+') || '-'}`);
show('V1 heuristic (the it.fails test)', recommendMove(state, 'T'));
for (const m of ['streak-full-v2', 'maze-lin-v1c'])
  for (const [n, search] of [['live', OPTIMAL_LIVE_SEARCH], ['sim', OPTIMAL_SIM_SEARCH]] as const)
    show(`SearchV2 ${m} (${n})`, recommendMoveV2(state, 'T', { model: STRATEGY_MODELS[m]!, rules: GAME_RULES, search, timeBudgetMs: 2000 } as never));
