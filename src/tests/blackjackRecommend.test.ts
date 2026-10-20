/** BLACKJACK ARENA – the recommended stake: maximum expected chips, floored so a lost double never leaves less than the minimum bet. */
import { describe, expect, it } from 'vitest';
import { ARENA_RULES } from '../blackjack/rules';
import { evaluateBet } from '../blackjack/engine';
import { fullShoe, groupCounts } from '../blackjack/cards';
import { explainBet, recommendedStake, requestFor } from '../blackjack/recommend';
import { replayEvents } from '../blackjack/match';

function betFor(bankroll: number) {
  const u = fullShoe(1);
  u[0] -= 1; // first card A
  u[5] -= 1; // dealer 6
  const res = evaluateBet({ rules: ARENA_RULES, groups: groupCounts(u), unseen: u, reserved: 2, dealerUp: 5, firstGroup: 0, firstRank: 0, bankroll, nodeBudget: 1e9 });
  return res;
}

describe('recommended stake with the bankroll floor', () => {
  it('with plenty of chips the floor changes nothing: the maximum stake on a positive hand', () => {
    const res = betFor(3000);
    expect(res.best).toBe(500);
    expect(recommendedStake(res, 3000, ARENA_RULES)).toEqual({ stake: 500, floored: false });
  });

  it('with 1,000 chips a lost double at 500 would leave 0: the floor picks 350 (1,000 − 700 = 300 ≥ 200)', () => {
    const res = betFor(1000);
    expect(res.best).toBe(500);
    expect(recommendedStake(res, 1000, ARENA_RULES)).toEqual({ stake: 350, floored: true });
    expect(recommendedStake(betFor(1200), 1200, ARENA_RULES)).toEqual({ stake: 500, floored: false });
    expect(recommendedStake(betFor(700), 700, ARENA_RULES)).toEqual({ stake: 200, floored: true });
  });

  it('when no stake is safe (599 or 400 chips) it falls back to the smallest legal stake, as benchmarked', () => {
    const r599 = betFor(599);
    expect(r599.best).toBe(500);
    expect(recommendedStake(r599, 599, ARENA_RULES)).toEqual({ stake: 200, floored: true });
    const r400 = betFor(400);
    expect(recommendedStake(r400, 400, ARENA_RULES).stake).toBe(200);
  });

  it('the explanation names the floor when it changed the stake', () => {
    const s = replayEvents([{ type: 'MATCH_START', rules: { ...ARENA_RULES, startingBankroll: 1000 }, at: null }, { type: 'FIRST_CARD', rank: 0, at: null }, { type: 'UPCARD', rank: 5, at: null }]);
    const req = requestFor(s, { decision: 1e9, bet: 1e9 });
    if (req?.kind !== 'bet') throw new Error();
    const res = evaluateBet(req.input);
    const ex = explainBet(res, req);
    expect(ex.headline).toBe('BET 350');
    expect(ex.warnings.some((w) => w.includes('minimum bet'))).toBe(true);
  });
});
