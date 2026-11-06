import { describe, expect, it } from 'vitest';
import { packSummary } from '../engine/columnTable';
import { enumerateSetups, targetWithinDraws } from '../../lab/research/setupPaths';

function code(cards: number, hard: number, ace = false, sevens = false): number {
  return packSummary({ cardCount: cards, hardTotal: hard, hasAce: ace, allSevens: sevens });
}

describe('setup path enumeration', () => {
  it('finds any remaining ten as an immediate 21 from a two-card 11', () => {
    // 5 + 6 = 11; remove those two cards, leaving 16 tens among 50 cards.
    const deck = [4, 4, 4, 4, 3, 3, 4, 4, 4, 16];
    const r = enumerateSetups(code(2, 11), deck);
    expect(r.immediate.map((p) => p.kind)).toEqual(['TWENTY_ONE']);
    expect(r.immediateFinishers.map((f) => f.rank)).toEqual([9]);
    expect(r.immediateProbability).toBeCloseTo(16 / 50, 10);
    expect(r.currentCard).toBeNull();
  });

  it('finds a live 3 as a five-card 21 from a four-card 18', () => {
    // 2 + 3 + 4 + 9 = 18; one 2, 3, 4 and 9 are used, leaving 3 threes among 48.
    const deck = [4, 3, 3, 3, 4, 4, 4, 4, 3, 16];
    const r = enumerateSetups(code(4, 18), deck);
    expect(r.immediate.map((p) => p.kind)).toEqual(['FIVE_CARD_21']);
    expect(r.immediateFinishers.map((f) => f.rank)).toEqual([2]);
    expect(r.immediateProbability).toBeCloseTo(3 / 48, 10);
  });

  it('does not report a bust as a clear when the current card is visible', () => {
    const deck = [4, 4, 4, 4, 4, 4, 4, 4, 4, 16];
    const r = enumerateSetups(code(4, 18), deck, { inHand: 3 }); // a 4 makes 22
    expect(r.currentCard).toBeNull();
  });

  it('reports a current five-card 21 separately from future draws', () => {
    const deck = [4, 3, 3, 3, 4, 4, 4, 4, 3, 16];
    const r = enumerateSetups(code(4, 18), deck, { inHand: 2 }); // a 3 makes 21
    expect(r.currentCard?.kind).toBe('FIVE_CARD_21');
    expect(r.currentCard?.points).toBe(1000);
    expect(r.immediateFinishers.map((f) => f.rank)).toEqual([2]);
  });

  it('keeps 7-7-7 distinct from a regular 21', () => {
    const deck = [4, 4, 4, 4, 4, 4, 2, 4, 4, 16];
    const r = enumerateSetups(code(2, 14, false, true), deck, { inHand: 6 });
    expect(r.currentCard?.kind).toBe('THREE_SEVENS');
  });

  it('does not invent five-card targets when the depth cap is three', () => {
    const deck = [4, 4, 4, 4, 4, 4, 4, 4, 4, 16];
    const shallow = enumerateSetups(0, deck, { maxDepth: 3 });
    expect(shallow.targets.every((p) => p.length <= 3)).toBe(true);
    expect(shallow.deeper.length).toBe(0);
    const deep = enumerateSetups(0, deck, { maxDepth: 5 });
    expect(deep.deeper.length).toBeGreaterThan(0);
  });

  it('labels a capped enumeration instead of pretending it is complete', () => {
    const deck = [4, 4, 4, 4, 4, 4, 4, 4, 4, 16];
    const r = enumerateSetups(0, deck, { maxDepth: 5, maxNodes: 100 });
    expect(r.truncated).toBe(true);
    expect(r.nodes).toBeGreaterThan(100);
  });

  it('never assigns more probability than one to the target events', () => {
    const deck = [4, 4, 4, 4, 4, 4, 4, 4, 4, 16];
    const r = enumerateSetups(0, deck, { maxDepth: 5 });
    expect(r.targetProbability + r.fallbackProbability).toBeLessThanOrEqual(1 + 1e-12);
    expect(r.targetProbability).toBeGreaterThan(0);
  });

  it('computes the union of next-draw target finishers without double-counting', () => {
    // A two-card 11 has 16 live tens; a two-card 10 has four live aces.
    // The ace is not a ten finisher, so the union is exactly 16/50.
    const deck = [4, 4, 4, 4, 3, 3, 4, 4, 4, 16];
    const p11 = targetWithinDraws([code(2, 11)], deck, 1);
    expect(p11).toBeCloseTo(16 / 50, 12);
    const p10 = targetWithinDraws([code(1, 10)], deck, 1);
    expect(p10).toBeCloseTo(4 / 50, 12);
    // Two lanes waiting for the same rank are one outcome, not two.
    const both = targetWithinDraws([code(2, 11), code(2, 11)], deck, 1);
    expect(both).toBeCloseTo(16 / 50, 12);
  });

  it('enumerates both draws exactly, including aces and an empty lane', () => {
    // One ten in a lane, with exactly A, 5, 6 unseen (n = 3).
    // A clears immediately; 5 then 6 and 6 then 5 also make 21. The ace drawn
    // after a 5 or 6 counts as 1, so those orders do not reach 21.
    const deck = [1, 0, 0, 0, 1, 1, 0, 0, 0, 0];
    expect(targetWithinDraws([code(1, 10)], deck, 1)).toBeCloseTo(1 / 3, 12);
    expect(targetWithinDraws([code(1, 10)], deck, 2)).toBeCloseTo(2 / 3, 12);
    // An empty lane plus A and T: neither card clears alone, both orders make 21.
    const empty = [1, 0, 0, 0, 0, 0, 0, 0, 0, 1];
    expect(targetWithinDraws([0], empty, 1)).toBe(0);
    expect(targetWithinDraws([0], empty, 2)).toBeCloseTo(1, 12);
  });

  it('does not report a two-draw target when no legal route exists', () => {
    // 10 + 2 + 2 = 14; no target within the two available deuces.
    const deck = [0, 2, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(targetWithinDraws([code(1, 10)], deck, 1)).toBe(0);
    expect(targetWithinDraws([code(1, 10)], deck, 2)).toBe(0);
  });
});
