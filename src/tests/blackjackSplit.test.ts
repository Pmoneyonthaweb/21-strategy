import { expect, it } from 'vitest';
import { freshCounts } from '../blackjack/core';
import { splitPairEV } from '../blackjack/splitEV';

it('values the recorded pair of eights using one shared shoe and dealer result', () => {
  const counts = freshCounts();
  for (const rank of Object.keys(counts) as Array<keyof typeof counts>) counts[rank] = 0;
  counts['3'] = 1; counts['4'] = 1; counts['10'] = 7;
  expect(splitPairEV('8', '7', counts)).toBeCloseTo(17 / 18, 8);
});
