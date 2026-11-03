import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { RANKS } from '../types/game';
import { bestTotal, evaluateHand, summarizeColumn } from '../engine/handEvaluator';

const h = (s: string): Rank[] => s.split(',').map((x) => x.trim() as Rank);

describe('evaluateHand – Blackjack Ace rule', () => {
  const cases: [string, number, boolean, boolean][] = [
    // cards, total, soft, busted
    ['A', 11, true, false],
    ['A,T', 21, true, false],
    ['A,5', 16, true, false],
    ['A,5,T', 16, false, false],
    ['A,A', 12, true, false],
    ['A,A,9', 21, true, false],
    ['A,9,A', 21, true, false],
    ['A,9,A,T', 21, false, false],
    ['A,A,A,8', 21, true, false],
    ['A,A,T,T', 22, false, true],
    ['A,A,A,A', 14, true, false],
    ['A,A,A,A,7', 21, true, false],
    ['A,A,A,A,T', 14, false, false],
    ['T', 10, false, false],
    ['T,T', 20, false, false],
    ['T,T,A', 21, false, false],
    ['T,T,2', 22, false, true],
    ['7,7,7', 21, false, false],
    ['A,6', 17, true, false],
    ['A,6,5', 12, false, false],
    ['A,6,4', 21, true, false],
    ['2,3,4,5,6', 20, false, false],
    ['A,2,3,4,5', 15, false, false],
    ['A,2,3,4,T', 20, false, false],
    ['A,2,3,5', 21, true, false],
    ['9,9,4', 22, false, true],
    ['5,6', 11, false, false],
  ];

  for (const [cards, total, soft, busted] of cases) {
    it(`[${cards}] = ${total}${soft ? ' soft' : ''}${busted ? ' BUST' : ''}`, () => {
      const v = evaluateHand(h(cards));
      expect(v.total).toBe(total);
      expect(v.soft).toBe(soft);
      expect(v.busted).toBe(busted);
      expect(v.cardCount).toBe(h(cards).length);
    });
  }

  it('empty hand is 0', () => {
    expect(evaluateHand([])).toMatchObject({ total: 0, hardTotal: 0, soft: false, busted: false });
  });

  it('never reports a soft total above 21 and never counts two Aces as 11', () => {
    // Exhaustive over all multisets of up to 4 ranks.
    const ranks = RANKS.slice(0, 10); // the ten Triumph ranks (W is a Blitz wild with no hand value)
    const rec = (hand: Rank[], start: number) => {
      if (hand.length > 0) {
        const v = evaluateHand(hand);
        const hard = hand.reduce((s, c) => s + (c === 'A' ? 1 : c === 'T' ? 10 : Number(c)), 0);
        expect(v.hardTotal).toBe(hard);
        if (v.soft) {
          expect(v.total).toBe(hard + 10);
          expect(v.total).toBeLessThanOrEqual(21);
          expect(hand).toContain('A');
        } else {
          expect(v.total).toBe(hard);
        }
        expect(v.busted).toBe(hard > 21);
        // Brute force: best legal assignment of Aces as 1 or 11.
        const aces = hand.filter((c) => c === 'A').length;
        let best = hard;
        for (let k = 1; k <= aces; k++) if (hard + 10 * k <= 21) best = hard + 10 * k;
        expect(v.total).toBe(best);
      }
      if (hand.length === 4) return;
      for (let i = start; i < ranks.length; i++) rec([...hand, ranks[i]!], i);
    };
    rec([], 0);
  });

  it('bestTotal agrees with evaluateHand', () => {
    expect(bestTotal(11, true)).toBe(21);
    expect(bestTotal(12, true)).toBe(12);
    expect(bestTotal(5, false)).toBe(5);
  });

  it('summarizeColumn tracks Ace / all-sevens flags', () => {
    expect(summarizeColumn(h('7,7'))).toEqual({ cardCount: 2, hardTotal: 14, hasAce: false, allSevens: true });
    expect(summarizeColumn(h('7,A'))).toEqual({ cardCount: 2, hardTotal: 8, hasAce: true, allSevens: false });
    expect(summarizeColumn([])).toEqual({ cardCount: 0, hardTotal: 0, hasAce: false, allSevens: false });
  });
});
