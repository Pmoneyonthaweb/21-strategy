/**
 * Mined regression positions (regressions/generated/*.json, written by
 * `npx tsx scripts/regret.ts --mine regressions/generated`). Each fixture holds
 * a late-game position with the EXACT expected final score of every move
 * (oracle = full-depth expectimax), plus the move a policy got wrong.
 *
 * Fixtures are mined from the mistakes of the engines themselves, so the guard
 * is a NO-REGRESSION rule: the deployed Optimal engine must never do worse on a
 * position than the mistake that was mined there (regret ≤ mined regret), and
 * never blunder beyond 600 points anywhere. The number of fixtures it now
 * solves exactly is printed, so improvements are visible generation to
 * generation.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GAME_RULES } from '../config/gameRules';
import { createCompactState, enumerateMoves, getCompactRules } from '../engine/compactGame';
import { createSearchV2, DEFAULT_SIM_SEARCH, OPTIMAL_PONDER_SEARCH } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { OPTIMAL_ENGINE, optimalModel } from '../config/optimalEngine';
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
  /** Streak formula the oracle values were computed under (older fixtures: 'NONE'). */
  streakFormula?: string;
}

const DIR = join(process.cwd(), 'regressions', 'generated');
// Oracle values are only valid under the rules they were solved with.
const fixtures: { file: string; fx: Fixture }[] = (
  existsSync(DIR)
    ? readdirSync(DIR)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((file) => ({ file, fx: JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Fixture }))
    : []
).filter(({ fx }) => (fx.streakFormula ?? 'NONE') === GAME_RULES.streakFormula);

describe('mined regression positions (oracle-verified)', () => {
  const model = optimalModel();
  it.skipIf(fixtures.length === 0)(`deployed ${OPTIMAL_ENGINE.label} engine (${OPTIMAL_ENGINE.modelName}) stays close to the oracle on ${fixtures.length} positions`, () => {
    const cr = getCompactRules(GAME_RULES);
    // exactly the shipped configuration as benchmarked (engine `optimal` = `p4safe`): the pre-search + the sim endgame
    const searcher = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_PONDER_SEARCH, endgame: DEFAULT_SIM_SEARCH.endgame });
    const s = createCompactState(4);
    const buf = new Int32Array(64);
    const regrets: { file: string; regret: number; mined: number; chosen: string; best: string }[] = [];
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
      regrets.push({
        file,
        regret: best - (qChosen ?? -Infinity),
        mined: fx.regret,
        chosen: fx.oracle.find((o) => o.encoded === chosen)!.move,
        best: fx.oracle.find((o) => o.exactExpectedFinalScore === best)!.move,
      });
    }
    const avg = regrets.reduce((a, r) => a + r.regret, 0) / regrets.length;
    const worst = regrets.reduce((a, r) => Math.max(a, r.regret), 0);
    const clean = regrets.filter((r) => r.regret <= 0.5).length;
    const worseThanMined = regrets.filter((r) => r.regret > r.mined + 0.5);
    console.log(`[regressions] ${regrets.length} positions · avg regret ${avg.toFixed(1)} · worst ${worst.toFixed(1)} · exact-optimal on ${clean}/${regrets.length} · worse than the mined mistake on ${worseThanMined.length}`);
    for (const r of regrets.filter((x) => x.regret > 0.5)) console.log(`  ${r.file}: regret ${r.regret.toFixed(1)} (mined ${r.mined.toFixed(1)}; chose ${r.chosen}, oracle ${r.best})`);
    expect(worseThanMined.map((r) => r.file)).toEqual([]);
    expect(worst).toBeLessThan(600);
  });
});
