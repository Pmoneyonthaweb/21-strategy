import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { GAME_RULES, withRules } from '../config/gameRules';
import { evaluateColumn, updateStreak } from '../engine/scoringEngine';

const h = (s: string): Rank[] => (s ? s.split(',').map((x) => x.trim() as Rank) : []);

describe('evaluateColumn – scoring & clearing', () => {
  it('exact 21 scores 400 and clears', () => {
    expect(evaluateColumn(h('T,A'))).toMatchObject({ total: 21, cardCount: 2, scores: ['TWENTY_ONE'], points: 400, clears: true });
    expect(evaluateColumn(h('9,5,7'))).toMatchObject({ total: 21, scores: ['TWENTY_ONE'], points: 400, clears: true });
    expect(evaluateColumn(h('A,A,9'))).toMatchObject({ total: 21, scores: ['TWENTY_ONE'], points: 400, clears: true });
  });

  it('non-scoring columns do not clear', () => {
    expect(evaluateColumn(h('T,9'))).toMatchObject({ total: 19, scores: [], points: 0, clears: false, busted: false });
    expect(evaluateColumn(h('A,2,3,4'))).toMatchObject({ total: 20, scores: [], clears: false });
    expect(evaluateColumn([])).toMatchObject({ total: 0, clears: false, points: 0 });
  });

  it('three 7s scores 600 (exclusive – replaces the 21)', () => {
    expect(evaluateColumn(h('7,7,7'))).toMatchObject({ total: 21, scores: ['THREE_SEVENS'], points: 600, clears: true });
  });

  it('two 7s + 7-value non-seven is only a 21', () => {
    expect(evaluateColumn(h('7,7,4,3'))).toMatchObject({ total: 21, scores: ['TWENTY_ONE'], points: 400 });
  });

  it('any legal five-card column scores 800 and clears', () => {
    expect(evaluateColumn(h('A,2,3,4,5'))).toMatchObject({ total: 15, cardCount: 5, scores: ['FIVE_CARD'], points: 800, clears: true });
    expect(evaluateColumn(h('2,2,2,2,2'))).toMatchObject({ total: 10, scores: ['FIVE_CARD'], points: 800 });
    expect(evaluateColumn(h('2,3,4,5,6'))).toMatchObject({ total: 20, scores: ['FIVE_CARD'], points: 800 });
  });

  it('five-card 21 scores 1000 (exclusive)', () => {
    expect(evaluateColumn(h('A,2,3,5,T'))).toMatchObject({ total: 21, cardCount: 5, scores: ['FIVE_CARD_21'], points: 1000, clears: true });
    expect(evaluateColumn(h('3,3,5,5,5'))).toMatchObject({ total: 21, scores: ['FIVE_CARD_21'], points: 1000 });
  });

  it('bust: no points, column clears (per bustClearsColumn)', () => {
    expect(evaluateColumn(h('T,T,2'))).toMatchObject({ total: 22, busted: true, points: 0, scores: [], clears: true });
    expect(evaluateColumn(h('A,A,T,T'))).toMatchObject({ busted: true, clears: true });
    const noClear = withRules({ bustClearsColumn: false });
    expect(evaluateColumn(h('T,T,2'), noClear)).toMatchObject({ busted: true, clears: false });
  });

  it('five-card bust is a bust, not a five-card', () => {
    expect(evaluateColumn(h('2,3,4,5,T'))).toMatchObject({ busted: true, points: 0, cardCount: 5 });
  });

  it('ADDITIVE stacking sums every matching combination', () => {
    const additive = withRules({ stacking: { mode: 'ADDITIVE' } });
    expect(evaluateColumn(h('7,7,7'), additive)).toMatchObject({ scores: ['TWENTY_ONE', 'THREE_SEVENS'], points: 1000 });
    expect(evaluateColumn(h('A,2,3,5,T'), additive)).toMatchObject({
      scores: ['TWENTY_ONE', 'FIVE_CARD', 'FIVE_CARD_21'],
      points: 400 + 800 + 1000,
    });
    expect(evaluateColumn(h('A,2,3,4,5'), additive)).toMatchObject({ scores: ['FIVE_CARD'], points: 800 });
  });

  it('CUSTOM stacking follows the per-pair flags', () => {
    const c1 = withRules({ stacking: { mode: 'CUSTOM', threeSevensPlus21: true } });
    expect(evaluateColumn(h('7,7,7'), c1)).toMatchObject({ scores: ['TWENTY_ONE', 'THREE_SEVENS'], points: 1000 });
    expect(evaluateColumn(h('A,2,3,5,T'), c1)).toMatchObject({ scores: ['FIVE_CARD_21'], points: 1000 });
    const c2 = withRules({ stacking: { mode: 'CUSTOM', fiveCard21PlusFiveCard: true, fiveCard21Plus21: true } });
    expect(evaluateColumn(h('A,2,3,5,T'), c2)).toMatchObject({ scores: ['TWENTY_ONE', 'FIVE_CARD', 'FIVE_CARD_21'], points: 2200 });
    expect(evaluateColumn(h('7,7,7'), c2)).toMatchObject({ scores: ['THREE_SEVENS'], points: 600 });
    expect(evaluateColumn(h('T,A'), c2)).toMatchObject({ scores: ['TWENTY_ONE'], points: 400 });
    expect(evaluateColumn(h('2,2,2,2,2'), c2)).toMatchObject({ scores: ['FIVE_CARD'], points: 800 });
  });

  it('point values come from GAME_RULES', () => {
    const custom = withRules({ score21: 123, scoreFiveCard: 7 });
    expect(evaluateColumn(h('T,A'), custom).points).toBe(123);
    expect(evaluateColumn(h('A,2,3,4,5'), custom).points).toBe(7);
    expect(GAME_RULES.score21).toBe(400);
  });
});

describe('updateStreak', () => {
  it('increments on scoring, resets on non-scoring and bust (default assumptions)', () => {
    const none = withRules({ streakFormula: 'NONE' });
    expect(updateStreak(0, { scored: true, busted: false, basePoints: 400, scores: ['TWENTY_ONE'] }, none)).toEqual({ streak: 1, bonus: 0 });
    expect(updateStreak(3, { scored: true, busted: false, basePoints: 400, scores: ['TWENTY_ONE'] }, none)).toEqual({ streak: 4, bonus: 0 });
    expect(updateStreak(3, { scored: false, busted: false, basePoints: 0, scores: [] }).streak).toBe(0);
    expect(updateStreak(3, { scored: false, busted: true, basePoints: 0, scores: [] }).streak).toBe(0);
  });

  it('OBSERVED formula: 1st +0, 2nd "ON A ROLL" +250, 3rd "ON FIRE" +500, 4th "CRAZY RUN" +1,000 (configurable table)', () => {
    const score = { scored: true, busted: false, basePoints: 400, scores: ['TWENTY_ONE'] as const };
    expect(GAME_RULES.streakFormula).toBe('ON_A_ROLL');
    expect(updateStreak(0, score)).toEqual({ streak: 1, bonus: 0 });
    expect(updateStreak(1, score)).toEqual({ streak: 2, bonus: 250 });
    expect(updateStreak(2, score)).toEqual({ streak: 3, bonus: 500 });
    // Three consecutive 21s = 400 + (400+250) + (400+500) = 1,950 vs 1,200 isolated.
    expect(400 + (400 + 250) + (400 + 500)).toBe(1950);
    // The 4th consecutive clear was OBSERVED (recorded 11,000 game): +1,000.
    expect(updateStreak(3, score)).toEqual({ streak: 4, bonus: 1000 });
    // The former hypotheses stay expressible as rule variants (a 3-entry table + what comes after it).
    const three = [0, 250, 500];
    expect(updateStreak(3, score, withRules({ streakBonusTable: three, streakBeyondTable: 'REPEAT_LAST' })).bonus).toBe(500);
    expect(updateStreak(3, score, withRules({ streakBonusTable: three, streakBeyondTable: 'ZERO' })).bonus).toBe(0);
    expect(updateStreak(3, score, withRules({ streakBonusTable: three, streakBeyondTable: 'RESTART' })).bonus).toBe(0);
    expect(updateStreak(4, score, withRules({ streakBonusTable: three, streakBeyondTable: 'RESTART' })).bonus).toBe(250);
    // Constants are configurable in one place.
    expect(updateStreak(1, score, withRules({ streakBonusTable: [0, 300, 700] })).bonus).toBe(300);
    // Premium hands take part in chains with the same bonus.
    expect(updateStreak(2, { scored: true, busted: false, basePoints: 1000, scores: ['FIVE_CARD_21'] }).bonus).toBe(500);
  });

  it('streak bonus formula is pluggable', () => {
    const rules = withRules({ streakFormula: 'HYPOTHETICAL_FLAT_100' });
    expect(updateStreak(0, { scored: true, busted: false, basePoints: 400, scores: ['TWENTY_ONE'] }, rules).bonus).toBe(0);
    expect(updateStreak(2, { scored: true, busted: false, basePoints: 400, scores: ['TWENTY_ONE'] }, rules).bonus).toBe(200);
  });
});
