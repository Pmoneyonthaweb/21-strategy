/**
 * Is a changed move after Undo + re-entry a bug or the wall-clock budget? Plays dev decks through the app recommender
 * (live search, 28 ms budget) and, at every Undo-check position of appPath.ts (cards 5 and 30), asks the SAME
 * recommender for the same (position, card) --repeat more times, recording move and completed search depth. Then asks
 * the deterministic node-budget configuration (OPTIMAL_SIM_SEARCH, no clock) twice per position: it must never differ.
 *   npx tsx maze/scripts/undoRepeatProbe.ts --model maze-lin-v2a --games 20 --repeat 8
 * Development decks only (dev-400).
 */
import { readFileSync } from 'node:fs';
import { GAME_RULES } from '../../src/config/gameRules';
import { PRESETS } from '../../src/config/presets';
import { mazeEvaluator } from '../../src/config/mazeEngine';
import { optimalModel } from '../../src/config/optimalEngine';
import { rankAt } from '../../src/engine/cards';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { createSession, enterCard, type SessionState } from '../../src/engine/session';
import { OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import type { Rank } from '../../src/types/game';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const name = arg('model', 'maze-lin-v2a');
const games = Number(arg('games', '20'));
const repeat = Number(arg('repeat', '8'));
const decks = JSON.parse(readFileSync(arg('decks', 'maze/decks/dev-400.json'), 'utf8')).decks;
const model = STRATEGY_MODELS[name]!;
const isA = model === optimalModel();
const preset = PRESETS[isA ? 'triumph' : 'triumph-maze'];
const ev = isA ? { model: preset.model } : mazeEvaluator(model);
const live = createOptimalRecommender({ model: ev.model, rules: preset.rules, search: preset.liveSearch, timeBudgetMs: preset.timeBudgetMs, engineLabel: `probe · ${name}` });
const fixed = createOptimalRecommender({ model: ev.model, rules: preset.rules, search: OPTIMAL_SIM_SEARCH, timeBudgetMs: 600_000, engineLabel: `probe-fixed · ${name}` });
const mv = (m: unknown) => JSON.stringify(m);

let positions = 0, liveUnstable = 0, liveFlips = 0, liveCalls = 0, fixedUnstable = 0;
const examples: string[] = [];
for (let g = 0; g < games; g++) {
  let s: SessionState = createSession(GAME_RULES);
  const order: Rank[] = (decks[g].ranks as number[]).map((r) => rankAt(r as never));
  for (let i = 0; i < order.length && !s.game.gameOver; i++) {
    if (i === 5 || i === 30) {
      positions++;
      const rs = Array.from({ length: repeat + 1 }, () => live(s.game, order[i]!));
      const first = mv(rs[0]!.move);
      const flips = rs.filter((r) => mv(r.move) !== first).length;
      liveCalls += repeat;
      liveFlips += flips;
      if (flips) {
        liveUnstable++;
        examples.push(`game ${g} card ${i}: ${rs.map((r) => `${mv(r.move)}@d${r.depth}/${r.decisionMs?.toFixed(0)}ms`).join(' ')}`);
      }
      const f1 = fixed(s.game, order[i]!), f2 = fixed(s.game, order[i]!);
      if (mv(f1.move) !== mv(f2.move) || f1.value !== f2.value) { fixedUnstable++; examples.push(`FIXED-BUDGET MISMATCH game ${g} card ${i}`); }
    }
    s = enterCard(s, order[i]!, live, { verify: true }, GAME_RULES);
  }
}
console.log(`${name}: ${positions} undo-check positions · live 28 ms: ${liveUnstable} positions gave a different move on re-search (${liveFlips}/${liveCalls} repeat calls) · node budget: ${fixedUnstable} mismatches`);
for (const e of examples) console.log('  ' + e);
process.exit(fixedUnstable ? 1 : 0);
