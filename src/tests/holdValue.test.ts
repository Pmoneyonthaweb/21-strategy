import { describe, expect, it } from 'vitest';
import { splitHoldActions, type HoldActionRow } from '../../lab/research/holdValue';

function row(partial: Partial<HoldActionRow> & { move: number; mean: number }): HoldActionRow {
  return {
    hold: -1,
    target: 0,
    se: 1,
    safe: true,
    reward: 0,
    scored: false,
    bust: false,
    fiveCard: false,
    fiveCard21: false,
    ...partial,
  };
}

describe('hold valuation split', () => {
  it('compares the best safe plain placement with the best safe Hold+placement', () => {
    const split = splitHoldActions([
      row({ move: 0, mean: 9_000 }),
      row({ move: 1, mean: 9_120 }),
      row({ move: 8 | 1, hold: 0, target: 1, mean: 9_200, samples: [9_100, 9_300] }),
      row({ move: 8 | 2, hold: 1, target: 2, mean: 9_050 }),
    ]);
    expect(split.safeBest?.mean).toBe(9_120);
    expect(split.holdBest?.mean).toBe(9_200);
    expect(split.advantage).toBeCloseTo(80, 6);
    expect(split.perColumn.map((c) => c.col)).toEqual([0, 1]);
    expect(split.perColumn[0]!.advantage).toBeCloseTo(80, 6);
  });

  it('ignores unsafe actions even when they have the highest value', () => {
    const split = splitHoldActions([
      row({ move: 0, mean: 8_000 }),
      row({ move: 1, mean: 10_000, safe: false, bust: true }),
      row({ move: 8 | 1, hold: 0, target: 1, mean: 7_900, bust: true, safe: false }),
    ]);
    expect(split.safeBest?.move).toBe(0);
    expect(split.holdBest).toBeNull();
    expect(split.advantage).toBe(0);
  });

  it('uses paired samples for the advantage standard error', () => {
    // paired differences are [2, 4]: mean 3, sample variance 2, SE sqrt(2/2) = 1
    const split = splitHoldActions([
      row({ move: 0, mean: 10, se: 99, samples: [10, 20] }),
      row({ move: 8, hold: 0, target: 0, mean: 13, se: 99, samples: [12, 24] }),
    ]);
    expect(split.advantage).toBeCloseTo(3, 6);
    expect(split.pairedSe).toBeCloseTo(1, 6);
  });

  it('falls back to independent standard errors when samples are unavailable', () => {
    const split = splitHoldActions([
      row({ move: 0, mean: 10, se: 3 }),
      row({ move: 8, hold: 1, target: 0, mean: 12, se: 4 }),
    ]);
    expect(split.pairedSe).toBeCloseTo(5, 6);
  });

  it('keeps the best target for each held column', () => {
    const split = splitHoldActions([
      row({ move: 0, mean: 100 }),
      row({ move: 8 | 1, hold: 0, target: 1, mean: 110 }),
      row({ move: 8 | 2, hold: 0, target: 2, mean: 130 }),
      row({ move: 16 | 1, hold: 1, target: 1, mean: 90 }),
    ]);
    expect(split.perColumn).toHaveLength(2);
    expect(split.perColumn[0]).toMatchObject({ col: 0, target: 2, mean: 130 });
    expect(split.perColumn[1]).toMatchObject({ col: 1, target: 1, mean: 90 });
    expect(split.holdBest?.move).toBe(8 | 2);
  });
});
