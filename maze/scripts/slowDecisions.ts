/**
 * Which decisions are slow? Plays dev decks through the app recommender (live search, 28 ms budget) and lists every
 * decision above --ms (default 60) with game, card index, cards left and the engine's search statistics, so a latency
 * outlier can be told apart from machine jitter (a position that is slow every time vs a one-off).
 *   npx tsx maze/scripts/slowDecisions.ts --model maze-lin-v2a --games 20 --repeat 3
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { GAME_RULES } from '../../src/config/gameRules';
import { PRESETS } from '../../src/config/presets';
import { rankAt } from '../../src/engine/cards';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { createSession, enterCard } from '../../src/engine/session';
import { STRATEGY_MODELS } from '../../src/strategies/index';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const model = STRATEGY_MODELS[arg('model', 'maze-lin-v2a')]!;
const decks = JSON.parse(readFileSync(arg('decks', 'maze/decks/dev-400.json'), 'utf8')).decks;
const games = Number(arg('games', '20'));
const limit = Number(arg('ms', '60'));
const preset = PRESETS['triumph-maze'];
for (let rep = 0; rep < Number(arg('repeat', '3')); rep++) {
  const recommend = createOptimalRecommender({ model, rules: preset.rules, search: preset.liveSearch, timeBudgetMs: preset.timeBudgetMs });
  const slow: string[] = [];
  let n = 0;
  for (let g = 0; g < games; g++) {
    let s = createSession(GAME_RULES);
    for (const [i, r] of (decks[g].ranks as number[]).entries()) {
      if (s.game.gameOver) break;
      let rec: ReturnType<typeof recommend> | null = null;
      const t0 = performance.now();
      s = enterCard(s, rankAt(r as never), (st, c, ctx) => (rec = recommend(st, c, ctx)), {}, GAME_RULES);
      const dt = performance.now() - t0;
      n++;
      if (dt > limit) slow.push(`g${g} card ${i} (${52 - i} left) ${dt.toFixed(0)} ms ${JSON.stringify((rec as unknown as { debug?: unknown })?.debug ?? '').slice(0, 160)}`);
    }
  }
  console.log(`${model.name} repeat ${rep}: ${n} decisions, ${slow.length} above ${limit} ms${slow.length ? '\n  ' + slow.join('\n  ') : ''}`);
}
