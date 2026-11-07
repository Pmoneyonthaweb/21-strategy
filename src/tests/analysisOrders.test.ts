/**
 * Guards the audit-only independent-order mode in `analyseDecision`.
 *
 * The mode is never used for a move or a benchmark; it exists to re-estimate a
 * replay claim without common random numbers. If its standard error were still
 * computed from aligned samples, an audit would understate the uncertainty of
 * exactly the comparison it is meant to check.
 */
import { describe, expect, it } from 'vitest';
import { analyseDecision } from '../../lab/research/analysis';
import { BASELINE } from '../../lab/research/candidates';
import { playDeck } from '../../lab/research/play';

const seed = 2111030;
const record = playDeck(BASELINE, seed, 0, true);
const decision = record.decisions.find((d) => d.state.n > 12 && d.root !== null);
if (!decision) throw new Error('Fixture decision not found');

describe('independent continuation orders', () => {
  it('uses the unpaired standard error for the best-vs-chosen regret', () => {
    const analysis = analyseDecision(decision, seed, 0, BASELINE, {
      rollouts: 8,
      sampleSeed: 20261107,
      independentOrders: true,
    });
    const allowed = analysis.actions.filter((a) => a.safe);
    const pool = allowed.length ? allowed : analysis.actions;
    const best = pool.reduce((a, b) => (b.mean > a.mean ? b : a));
    const chosen = analysis.actions.find((a) => a.move === analysis.chosen)!;
    expect(analysis.regretSe).toBeCloseTo(Math.hypot(best.se, chosen.se), 9);
    expect(analysis.regretSe).toBeGreaterThan(0);
  });

  it('reproduces the same means for the same audit seed', () => {
    const options = { rollouts: 8, sampleSeed: 20261107, independentOrders: true } as const;
    const a = analyseDecision(decision, seed, 0, BASELINE, options);
    const b = analyseDecision(decision, seed, 0, BASELINE, options);
    expect(a.actions.map((x) => x.move)).toEqual(b.actions.map((x) => x.move));
    expect(a.actions.map((x) => x.mean)).toEqual(b.actions.map((x) => x.mean));
    expect(a.regretSe).toBe(b.regretSe);
  });

  it('is not the shared-order path by default', () => {
    const shared = analyseDecision(decision, seed, 0, BASELINE, {
      rollouts: 8,
      sampleSeed: 20261107,
    });
    const independent = analyseDecision(decision, seed, 0, BASELINE, {
      rollouts: 8,
      sampleSeed: 20261107,
      independentOrders: true,
    });
    // Shared orders are paired: the paired regret SE differs from the unpaired one.
    expect(independent.regretSe).not.toBe(shared.regretSe);
  });
});
