/**
 * BLACKJACK ARENA – the split budget: an aborted enumeration must leave the evaluator exactly as it was, and the
 * approximation must stay close to the exact value.
 */
import { describe, expect, it } from 'vitest';
import { ARENA_RULES } from '../blackjack/rules';
import { evaluateBet, evaluateDecision } from '../blackjack/engine';
import { fullShoe, groupCounts } from '../blackjack/cards';

describe('split enumeration budget', () => {
  const unseen = fullShoe(1);
  unseen[7] -= 2; // 8, 8
  unseen[6] -= 1; // dealer 7
  const groups = groupCounts(unseen);
  const hand = { hard: 16, hasAce: false, ncards: 2, split: false };

  it('stand / hit / double are identical with and without a budget abort, and the approximate split is close to exact', () => {
    const exact = evaluateDecision({ rules: ARENA_RULES, groups, reserved: 1, dealerUp: 6, peekApplied: false, nodeBudget: 1e9, hand, pairGroup: 7, queue: [], finished: [], extraUnits: 3 });
    const capped = evaluateDecision({ rules: ARENA_RULES, groups, reserved: 1, dealerUp: 6, peekApplied: false, nodeBudget: 20_000, hand, pairGroup: 7, queue: [], finished: [], extraUnits: 3 });
    expect(exact.budgetHit).toBe(false);
    expect(capped.budgetHit).toBe(true);
    for (const a of ['STAND', 'HIT', 'DOUBLE'] as const) {
      expect(capped.actions.find((x) => x.action === a)!.ev).toBeCloseTo(exact.actions.find((x) => x.action === a)!.ev, 12);
    }
    const se = exact.actions.find((x) => x.action === 'SPLIT')!;
    const sa = capped.actions.find((x) => x.action === 'SPLIT')!;
    expect(se.quality).toBe('exact');
    expect(sa.quality).toBe('approximate');
    expect(Math.abs(sa.ev - se.ev)).toBeLessThan(0.02);
    console.log(`8,8 vs 7 fresh deck: joint ${se.ev.toFixed(6)} vs independent-hands ${sa.ev.toFixed(6)}`);
  });

  it('a budget abort inside one second card of a bet does not corrupt the other second cards', () => {
    const u = fullShoe(1);
    u[4] -= 1; // first card 5
    u[5] -= 1; // dealer 6
    const g = groupCounts(u);
    const full = evaluateBet({ rules: ARENA_RULES, groups: g, unseen: u, reserved: 2, dealerUp: 5, firstGroup: 4, firstRank: 4, bankroll: 3000, nodeBudget: 1e9 });
    const capped = evaluateBet({ rules: ARENA_RULES, groups: g, unseen: u, reserved: 2, dealerUp: 5, firstGroup: 4, firstRank: 4, bankroll: 3000, nodeBudget: 20_000 });
    expect(full.budgetHit).toBe(false);
    expect(capped.budgetHit).toBe(true);
    for (const b of full.bySecond) {
      const c = capped.bySecond.find((x) => x.group === b.group)!;
      expect(c.p).toBeCloseTo(b.p, 12);
      if (b.group !== 4) expect(c.value).toBeCloseTo(b.value, 12); // every non-pair second card is exact either way
      else expect(Math.abs(c.value - b.value)).toBeLessThan(0.02); // the pair: approximate vs exact split
    }
    expect(Math.abs(capped.unitEv - full.unitEv)).toBeLessThan(0.002);
    expect(capped.best).toBe(full.best);
  });
});
