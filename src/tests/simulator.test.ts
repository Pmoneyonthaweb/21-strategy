import { describe, expect, it } from 'vitest';
import { createRng } from '../engine/cards';
import {
  accumulate,
  finalizeStats,
  histQuantile,
  mergeAccumulators,
  newAccumulator,
  runSimulation,
  SCORE_HIST_BINS,
  type GameResult,
  type PolicyId,
} from '../engine/simulator';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { mutateWeights, TUNABLE_PARAMS, getParam } from '../engine/tuning';

function fakeGame(score: number): GameResult {
  return {
    score,
    busts: 0,
    holdsUsed: 0,
    cardsProcessed: 52,
    completed: true,
    perfect: true,
    twentyOnes: 0,
    threeSevens: 0,
    fiveCards: 0,
    fiveCard21s: 0,
    longestStreak: 0,
    pts21: score,
    pts777: 0,
    ptsFive: 0,
    ptsFive21: 0,
    ptsStreak: 0,
    ptsPerfect: 0,
    scoringEvents: 0,
    isolatedScores: 0,
    chains2: 0,
    chains3: 0,
    chains4plus: 0,
    chains4: 0,
    chains5plus: 0,
    handsByType: [0, 0, 0, 0],
    bonusByType: [0, 0, 0, 0],
    isolatedByType: [0, 0, 0, 0],
    holdCardsRemainingSum: 0,
    cardsScored: 0,
    cardsBusted: 0,
    cardsHeld: 0,
    cardsStranded: 0,
    avoidableBusts: 0,
    unavoidableBusts: 0,
    firstBustCard: 0,
    decisionUs: 0,
    maxDecisionUs: 0,
    fallbacks: 0,
    failed: false,
  };
}

describe('simulation statistics', () => {
  it('histogram quantiles equal nearest-rank quantiles of the raw scores', () => {
    const rng = createRng(11);
    for (let trial = 0; trial < 25; trial++) {
      const n = 1 + Math.floor(rng() * 400);
      const scores: number[] = [];
      for (let i = 0; i < n; i++) scores.push(Math.floor(rng() * 120) * 100 + (rng() < 0.1 ? 50 : 0));
      const acc = newAccumulator();
      for (const s of scores) accumulate(acc, fakeGame(s));
      const stats = finalizeStats(acc);
      const sorted = [...scores].sort((a, b) => a - b);
      const nearest = (p: number) => sorted[Math.max(1, Math.ceil(p * n)) - 1]!;
      expect(stats.medianScore).toBe(nearest(0.5));
      expect(stats.p10Score).toBe(nearest(0.1));
      expect(stats.p90Score).toBe(nearest(0.9));
      expect(stats.minScore).toBe(sorted[0]);
      expect(stats.maxScore).toBe(sorted[n - 1]);
      expect(stats.meanScore).toBeCloseTo(scores.reduce((a, b) => a + b, 0) / n, 9);
    }
  });

  it('scores beyond the histogram range are clamped, not lost', () => {
    const acc = newAccumulator();
    accumulate(acc, fakeGame(SCORE_HIST_BINS + 5000));
    accumulate(acc, fakeGame(100));
    expect(acc.hist.reduce((a, b) => a + b, 0)).toBe(2);
    expect(histQuantile(acc.hist, 2, 0.9)).toBe(SCORE_HIST_BINS - 1);
    expect(finalizeStats(acc).maxScore).toBe(SCORE_HIST_BINS + 5000); // exact max is tracked separately
  });

  it('results are independent of how a run is split across workers (every policy incl. random)', () => {
    for (const policy of ['fast', 'greedy', 'random'] as PolicyId[]) {
      const whole = runSimulation({ games: 120, seed: 4242, policy, weights: STRATEGY_WEIGHTS });
      const parts = [0, 30, 60, 90].map((startIndex) => runSimulation({ games: 30, seed: 4242, policy, startIndex, weights: STRATEGY_WEIGHTS }));
      const merged = mergeAccumulators(parts);
      expect(merged.games).toBe(whole.games);
      expect(merged.sumScore).toBe(whole.sumScore);
      expect(merged.perfect).toBe(whole.perfect);
      expect(merged.sumHolds).toBe(whole.sumHolds);
      expect(Array.from(merged.hist)).toEqual(Array.from(whole.hist));
    }
  });
});

describe('tuning parameters', () => {
  it('mutations stay inside each parameter\'s bounds', () => {
    const rng = createRng(3);
    let w = STRATEGY_WEIGHTS;
    for (let i = 0; i < 300; i++) w = mutateWeights(w, rng, 3).weights;
    for (const p of TUNABLE_PARAMS) {
      const v = getParam(w, p);
      expect(Number.isFinite(v)).toBe(true);
      if (p.min !== undefined) expect(v).toBeGreaterThanOrEqual(p.min);
      if (p.max !== undefined) expect(v).toBeLessThanOrEqual(p.max);
    }
    expect(w.holdReserveMinFraction).toBeLessThanOrEqual(1);
    expect(w.nextBestScore).toBeLessThanOrEqual(1);
    expect(w.bust).toBeLessThanOrEqual(0);
  });

  it('never touches the presentation weights', () => {
    const rng = createRng(9);
    let w = STRATEGY_WEIGHTS;
    for (let i = 0; i < 200; i++) w = mutateWeights(w, rng, 3).weights;
    expect(w.confidenceScale).toBe(STRATEGY_WEIGHTS.confidenceScale);
    expect(w.floorSoftness).toBe(STRATEGY_WEIGHTS.floorSoftness);
  });
});
