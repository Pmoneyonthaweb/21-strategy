import { describe, expect, it } from 'vitest';
import { classifyHold, splitHoldActions, type HoldActionRow } from '../../lab/research/holdValue';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget } from '../../src/engine/compactGame';
import { columnToCode } from '../../src/engine/columnTable';
import { rankIndex } from '../../src/engine/cards';

function row(partial: Partial<HoldActionRow> & { move: number; mean: number }): HoldActionRow {
  return {
    hold: -1,
    target: 0,
    postHolds: 2,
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

  it('shows that the Hold arm continues with exactly one fewer Hold', () => {
    const split = splitHoldActions([
      row({ move: 0, mean: 9_000, postHolds: 2 }),
      row({ move: 8 | 1, hold: 0, target: 1, mean: 9_100, postHolds: 1 }),
    ]);
    expect(split.plainPostHolds).toBe(2);
    expect(split.holdPostHolds).toBe(1);
    expect(split.resourceAccountingOk).toBe(true);
  });

  it('flags a Hold arm that did not spend a Hold as a resource mismatch', () => {
    const split = splitHoldActions([
      row({ move: 0, mean: 9_000, postHolds: 2 }),
      row({ move: 8 | 1, hold: 0, target: 1, mean: 9_100, postHolds: 2 }),
    ]);
    expect(split.resourceAccountingOk).toBe(false);
  });

  it('spends exactly one Hold in the real compact apply before any continuation', () => {
    const cr = getCompactRules();
    const s = createCompactState(4);
    s.cols[0] = columnToCode(['5']);
    s.holds = 2;
    s.holdsUsed = 0;
    s.deck[rankIndex('T')] = 4;
    s.n = 4;
    const r = rankIndex('6');
    const buf = new Int32Array(64);
    const k = enumerateMoves(s, r, 1, cr, buf);
    const holdMove = Array.from(buf.subarray(0, k)).find((m) => moveHold(m) >= 0);
    expect(holdMove).toBeDefined();
    const work = createCompactState(4);
    work.cols.set(s.cols);
    work.deck.set(s.deck);
    work.n = s.n;
    work.holds = s.holds;
    work.streak = s.streak;
    work.score = s.score;
    compactApply(work, r, moveHold(holdMove!), moveTarget(holdMove!), cr);
    expect(work.holds).toBe(1);
    expect(work.holdsUsed).toBe(1);
  });

  it('classifies from the advantage interval alone, without double-charging the Hold', () => {
    // A clearly positive advantage is a missed Hold even though the option value
    // would also be positive: the advantage already paid for the Hold.
    expect(classifyHold(300, 120, 480, false)).toEqual({ classification: 'hold-now', mistake: 'hold-missed' });
    expect(classifyHold(300, 120, 480, true)).toEqual({ classification: 'hold-now', mistake: null });
    expect(classifyHold(-300, -480, -120, true)).toEqual({ classification: 'save', mistake: 'hold-premature' });
    expect(classifyHold(-300, -480, -120, false)).toEqual({ classification: 'save', mistake: null });
    // A clearly positive point estimate whose interval crosses zero is inconclusive.
    expect(classifyHold(200, -50, 450, false)).toEqual({ classification: 'close', mistake: null });
    expect(classifyHold(40, 10, 70, false)).toEqual({ classification: 'close', mistake: null });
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
