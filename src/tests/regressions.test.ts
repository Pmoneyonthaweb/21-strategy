/**
 * Mined regression positions (regressions/generated/*.json, written by
 * `npx tsx scripts/regret.ts --mine regressions/generated`). Each fixture holds
 * a late-game position with the EXACT expected final score of every move
 * (oracle = full-depth expectimax), plus the move a policy got wrong.
 *
 * The deployed SCORE engine (value model + deterministic node-budget search)
 * must not blunder on them: bounded average and maximum regret. The per-fixture
 * regrets are printed so any drift is visible.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GAME_RULES } from '../config/gameRules';
import { createCompactState, enumerateMoves, getCompactRules } from '../engine/compactGame';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { LIVE_STRATEGIES, liveModelFor } from '../config/liveStrategies';
import { rankIndex } from '../engine/cards';
import type { Rank } from '../types/game';

interface Fixture {
  description: string;
  category: string;
  cardsRemainingIncludingIncoming: number;
  incomingCard: Rank;
  columnCodes: number[];
  deckAfterIncoming: number[];
  holdsRemaining: number;
  bustsUsed: number;
  streak: number;
  bankedScore: number;
  oracle: { move: string; encoded: number; exactExpectedFinalScore: number }[];
  policy: string;
  regret: number;
}

const DIR = join(process.cwd(), 'regressions', 'generated');
const fixtures: { file: string; fx: Fixture }[] = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((file) => ({ file, fx: JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Fixture }))
  : [];

describe('mined regression positions (oracle-verified)', () => {
  const model = liveModelFor('SCORE');
  it.skipIf(fixtures.length === 0 || !model)(`deployed SCORE engine (${LIVE_STRATEGIES.SCORE.modelName}) stays close to the oracle on ${fixtures.length} positions`, () => {
    const cr = getCompactRules(GAME_RULES);
    const searcher = createSearchV2(loadValueModel(model!), cr, DEFAULT_SIM_SEARCH);
    const s = createCompactState(4);
    const buf = new Int32Array(64);
    const regrets: { file: string; regret: number; chosen: string; best: string }[] = [];
    for (const { file, fx } of fixtures) {
      for (let c = 0; c < 4; c++) s.cols[c] = fx.columnCodes[c]!;
      for (let r = 0; r < 10; r++) s.deck[r] = fx.deckAfterIncoming[r]!;
      s.n = fx.deckAfterIncoming.reduce((a, b) => a + b, 0);
      s.holds = fx.holdsRemaining;
      s.holdsUsed = GAME_RULES.maxHolds - fx.holdsRemaining;
      s.busts = fx.bustsUsed;
      s.streak = fx.streak;
      s.score = fx.bankedScore;
      const r = rankIndex(fx.incomingCard);
      const k = enumerateMoves(s, r, 1, cr, buf);
      const moves = Array.from(buf.subarray(0, k));
      const chosen = searcher.chooseForSimulation(s, r);
      const q = new Map(fx.oracle.map((o) => [o.encoded, o.exactExpectedFinalScore]));
      const best = Math.max(...fx.oracle.map((o) => o.exactExpectedFinalScore));
      const qChosen = q.get(chosen);
      expect(moves).toContain(chosen);
      expect(qChosen).toBeDefined();
      regrets.push({ file, regret: best - (qChosen ?? -Infinity), chosen: fx.oracle.find((o) => o.encoded === chosen)!.move, best: fx.oracle.find((o) => o.exactExpectedFinalScore === best)!.move });
    }
    const avg = regrets.reduce((a, r) => a + r.regret, 0) / regrets.length;
    const worst = regrets.reduce((a, r) => Math.max(a, r.regret), 0);
    const clean = regrets.filter((r) => r.regret <= 0.5).length;
    console.log(`[regressions] ${regrets.length} positions · avg regret ${avg.toFixed(1)} · worst ${worst.toFixed(1)} · exact-optimal on ${clean}/${regrets.length}`);
    for (const r of regrets.filter((x) => x.regret > 0.5)) console.log(`  ${r.file}: regret ${r.regret.toFixed(1)} (chose ${r.chosen}, oracle ${r.best})`);
    expect(avg).toBeLessThan(40);
    expect(worst).toBeLessThan(400);
  });
});
