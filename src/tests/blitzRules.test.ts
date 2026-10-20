/**
 * 21 BLITZ RULES – the rule table itself (independent of the engine): deck inventory, award values, additive stacking,
 * the streak table, the time award formula, and the guarantee that adding the preset left the Triumph rules version
 * untouched.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES, rulesVersion, streakTableBonus, totalDeckSize } from '../config/gameRules';
import { BLITZ_CALIBRATION_CHECKLIST, BLITZ_RULE_EVIDENCE, BLITZ_RULES, BLITZ_WILD_RANK, assertTriumphRulesUntouched, blitzRulesVersion, blitzTimeAward, isBlitzRules, withBlitzRules } from '../config/blitzRules';
import { resolveColumnSummary } from '../engine/scoringEngine';

describe('21 Blitz rules table', () => {
  it('deck inventory: 4×(A..9) + 14 ordinary ten-value cards + 2 wild black Jacks = 52', () => {
    const d = BLITZ_RULES.deckComposition;
    expect(d).toHaveLength(11);
    for (let r = 0; r < 9; r++) expect(d[r]).toBe(4);
    expect(d[9]).toBe(14); // 4 tens + 4 queens + 4 kings + 2 red jacks – never 16
    expect(d[BLITZ_WILD_RANK]).toBe(2);
    expect(totalDeckSize(BLITZ_RULES)).toBe(52);
    expect(BLITZ_RULES.blitz!.wildRank).toBe(BLITZ_WILD_RANK);
  });

  it('awards: 21 = 400, five cards ≤ 21 = 600, five-card 21 = 400 + 600 (additive), 7-7-7 = 400 only, wild = 200', () => {
    expect(BLITZ_RULES.score21).toBe(400);
    expect(BLITZ_RULES.scoreFiveCard).toBe(600);
    expect(BLITZ_RULES.stacking.mode).toBe('ADDITIVE');
    expect(BLITZ_RULES.blitz!.scoreWildClear).toBe(200);
    // five-card 21: total 21 with 5 cards → TWENTY_ONE + FIVE_CARD (+ FIVE_CARD_21 at 0) = 1,000
    const five21 = resolveColumnSummary({ cardCount: 5, hardTotal: 21, hasAce: false, allSevens: false }, BLITZ_RULES);
    expect(five21.clears).toBe(true);
    expect(five21.points).toBe(1000);
    // five cards under 21
    const five = resolveColumnSummary({ cardCount: 5, hardTotal: 17, hasAce: false, allSevens: false }, BLITZ_RULES);
    expect(five.points).toBe(600);
    // 7-7-7 is a plain 21 (no three-sevens award)
    const sevens = resolveColumnSummary({ cardCount: 3, hardTotal: 21, hasAce: false, allSevens: true }, BLITZ_RULES);
    expect(sevens.points).toBe(400);
    // soft 21 (A + T) clears for 400
    const soft = resolveColumnSummary({ cardCount: 2, hardTotal: 11, hasAce: true, allSevens: false }, BLITZ_RULES);
    expect(soft.points).toBe(400);
    expect(soft.clears).toBe(true);
    // a bust
    const bust = resolveColumnSummary({ cardCount: 3, hardTotal: 25, hasAce: false, allSevens: false }, BLITZ_RULES);
    expect(bust.busted).toBe(true);
    expect(bust.points).toBe(0);
  });

  it('streak: 2nd..6th consecutive clear +250 / +500 / +750 / +1000 / +1250; the 1st pays 0', () => {
    const t = BLITZ_RULES.streakBonusTable;
    expect(t).toEqual([0, 250, 500, 750, 1000, 1250]);
    for (let s = 1; s <= 6; s++) expect(streakTableBonus(s, t, BLITZ_RULES.streakBeyondTable)).toBe(t[s - 1]);
  });

  it('no Holds, 3 lives, 4 columns; terminal awards no-bust 100 and Perfect 1,000 with the board-empty condition', () => {
    expect(BLITZ_RULES.maxHolds).toBe(0);
    expect(BLITZ_RULES.maxLives).toBe(3);
    expect(BLITZ_RULES.columnCount).toBe(4);
    expect(BLITZ_RULES.blitz!.noBustBonus).toBe(100);
    expect(BLITZ_RULES.perfectDeckBonus).toBe(1000);
    expect(BLITZ_RULES.blitz!.perfectRequiresEmptyBoard).toBe(true);
  });

  it('time award: 10 points per second left; a completed deck pays all of it, an early end is scaled by deck progress (provisional)', () => {
    expect(blitzTimeAward(BLITZ_RULES, 60, 52, true)).toBe(600);
    expect(blitzTimeAward(BLITZ_RULES, 60.9, 52, true)).toBe(609);
    expect(blitzTimeAward(BLITZ_RULES, -3, 52, true)).toBe(0);
    expect(blitzTimeAward(BLITZ_RULES, 100, 26, false)).toBe(500); // 1,000 × 26/52
    expect(blitzTimeAward(withBlitzRules({ blitz: { time: { earlyEndScaling: 'none' } } }), 100, 26, false)).toBe(1000);
    expect(blitzTimeAward(GAME_RULES, 100, 52, true)).toBe(0); // Triumph has no clock award
  });

  it('the Triumph production rules did not gain the blitz key and keep their pinned version', () => {
    assertTriumphRulesUntouched();
    expect(isBlitzRules(GAME_RULES)).toBe(false);
    expect(isBlitzRules(BLITZ_RULES)).toBe(true);
    expect(rulesVersion(GAME_RULES)).toBe('r130489e2');
    expect(blitzRulesVersion()).not.toBe(rulesVersion(GAME_RULES));
    expect(blitzRulesVersion()).toMatch(/^r[0-9a-f]{8}$/);
    // a variant with a changed provisional field has its own version
    expect(rulesVersion(withBlitzRules({ blitz: { wildCountsTowardsTotal: true } }))).not.toBe(blitzRulesVersion());
    expect(withBlitzRules({}).blitz).toEqual(BLITZ_RULES.blitz);
  });

  it('every rule has an evidence record and every provisional one a calibration question', () => {
    const ids = new Set(BLITZ_RULE_EVIDENCE.map((r) => r.id));
    expect(ids.size).toBe(BLITZ_RULE_EVIDENCE.length);
    const provisional = BLITZ_RULE_EVIDENCE.filter((r) => r.evidence === 'PROVISIONAL');
    expect(provisional.length).toBeGreaterThanOrEqual(5);
    expect(BLITZ_RULE_EVIDENCE.some((r) => r.evidence === 'INFERRED' && r.setting.includes('wildClearsEmptyColumn'))).toBe(true);
    expect(BLITZ_CALIBRATION_CHECKLIST.length).toBeGreaterThanOrEqual(10);
    for (const c of BLITZ_CALIBRATION_CHECKLIST) expect(c.question.endsWith('?') || c.question.endsWith('.')).toBe(true);
  });
});
