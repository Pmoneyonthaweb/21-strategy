import { expect, it } from 'vitest';
import { freshCounts } from './core';
import { singleHandEV } from './ev';

it('enumerates a tiny shoe without seeing the dealer hole before the action', () => {
  const counts = freshCounts();
  for (const rank of Object.keys(counts) as Array<keyof typeof counts>) counts[rank] = 0;
  counts['10'] = 2;
  counts['2'] = 1;
  // Dealer 6; player 10+7. Hole 10 has probability 2/3:
  // next card 10 busts dealer or 2 makes dealer 18. Hole 2 has probability 1/3:
  // dealer draws 10 and makes 18. Stand = (+1 -1 -1)/3.
  const q = singleHandEV(['10', '7'], '6', counts, { canDouble: true });
  expect(q.STAND).toBeCloseTo(-1 / 3, 12);
  // Hitting: 10 busts with probability 2/3; 2 makes player 19 and the
  // dealer then busts with its forced ten draw. Double pays twice this result.
  expect(q.HIT).toBeCloseTo(-1 / 3, 12);
  expect(q.DOUBLE).toBeCloseTo(-2 / 3, 12);
  expect(() => singleHandEV(['10', '7'], '6', counts, { canDouble: true, maxStates: 1 })).toThrow('state budget exceeded');
});

it('conditions both dealer hole and visible draws on a negative blackjack peek', () => {
  const counts = freshCounts();
  for (const rank of Object.keys(counts) as Array<keyof typeof counts>) counts[rank] = 0;
  counts['10'] = 2; counts['2'] = 1;
  const plain = singleHandEV(['10', '6'], 'A', counts);
  const peeked = singleHandEV(['10', '6'], 'A', counts, { dealerNoBlackjack: true });
  expect(plain.STAND).toBeCloseTo(-1 / 3, 12);
  expect(peeked.STAND).toBeCloseTo(1, 12);
  expect(peeked.HIT).toBeCloseTo(-1, 12); // both physical draw cards are tens
});
