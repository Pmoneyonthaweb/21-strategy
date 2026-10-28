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
