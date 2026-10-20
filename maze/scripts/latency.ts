/**
 * APP-FACING LATENCY of a value model inside the app's own live recommendation path (recommendMoveV2 with
 * OPTIMAL_LIVE_SEARCH: 28 ms budget, 49 ms in tactical positions, NO background pre-search – the worst case the
 * player can wait for). Positions come from games the engine plays on the given decks.
 *   npx tsx maze/scripts/latency.ts --model streak-full-v2 --decks maze/decks/dev-400.json --games 20
 * Also reports the one-time cost of loading the model and building its searcher (first recommendation).
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { rankAt } from '../../src/engine/cards';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { recommendMoveV2 } from '../../src/engine/strategyEngineV2Live';
import { OPTIMAL_LIVE_SEARCH } from '../../src/engine/strategyEngineV2';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import type { GameState, Rank } from '../../src/types/game';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const model = STRATEGY_MODELS[arg('model', 'streak-full-v2')]!;
const decks = JSON.parse(readFileSync(arg('decks', 'maze/decks/dev-400.json'), 'utf8')).decks;
const games = Number(arg('games', '20'));
const opts = { model, rules: GAME_RULES, search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: 28 };
const ms: number[] = [];
let first = -1;
const rss0 = process.memoryUsage().rss;
for (let g = 0; g < games; g++) {
  let state: GameState = createInitialState(GAME_RULES);
  for (const r of decks[g].ranks as number[]) {
    if (state.gameOver) break;
    const card = rankAt(r) as Rank;
    const t0 = performance.now();
    const rec = recommendMoveV2(state, card, opts);
    const t = performance.now() - t0;
    if (first < 0) first = t;
    else ms.push(t);
    const res = applyCard(state, card, rec.move, {}, GAME_RULES);
    if (!res.ok) throw new Error(res.error.message);
    state = res.state;
  }
}
const q = (p: number) => [...ms].sort((a, b) => a - b)[Math.min(ms.length - 1, Math.floor(p * (ms.length - 1)))]!;
console.log(`${model.name}: first recommendation (load + build) ${first.toFixed(1)} ms · ${ms.length} decisions: mean ${(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1)} · p50 ${q(0.5).toFixed(1)} · p95 ${q(0.95).toFixed(1)} · p99 ${q(0.99).toFixed(1)} · max ${Math.max(...ms).toFixed(1)} ms · RSS +${((process.memoryUsage().rss - rss0) / 2 ** 20).toFixed(0)} MiB · ${process.version}`);
