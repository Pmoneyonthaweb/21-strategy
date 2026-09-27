/**
 * PHASE 9 – "use all the cards". Guards the three research additions:
 *
 *  · CARD FLOW: every card the simulator processes ends up in exactly one of scored / busted / held /
 *    stranded, so the benchmark's "where did the deck go" rows add up to the cards dealt.
 *  · CHOICE-AWARE CHAIN: picking the lane that maximises now + continuation can never be worse than the
 *    greedy "highest payer" policy on the same objective, and the next-card probability is identical
 *    (the first card scores on exactly the same ranks either way). Off by default – production unchanged.
 *  · FIVE-CARD SINK: a shaping term that is 0 unless configured.
 */
import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { getCompactRules } from '../engine/compactGame';
import { CHAIN_POLICY, computeChainStats } from '../engine/chainReadiness';
import { packSummary } from '../engine/columnTable';
import { summarizeColumn } from '../engine/handEvaluator';
import { finalizeStats, runSimulation } from '../engine/simulator';
import { OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_SIM_SEARCH, OPTIMAL_WORKER_SEARCH } from '../engine/strategyEngineV2';

const cr = getCompactRules(GAME_RULES);
const code = (cards: Rank[]) => (cards.length ? packSummary(summarizeColumn(cards)) : 0);
const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];

function chainValue(cols: Int32Array, deck: Int32Array, streak: number, choice: boolean) {
  const n = deck.reduce((a, b) => a + b, 0);
  const before = CHAIN_POLICY.choice;
  CHAIN_POLICY.choice = choice;
  try {
    const C = computeChainStats(cols, deck, n, streak, cr, 3);
    return { p1: C.p1, p2: C.p2, value: C.ePts1 + C.ePts2 + C.ePts3 + C.eBonus1 + C.eBonus2 + C.eBonus3 };
  } finally {
    CHAIN_POLICY.choice = before;
  }
}

describe('card flow', () => {
  it('scored + busted + held + stranded is exactly the number of cards processed, game after game', () => {
    const acc = runSimulation({ games: 12, seed: 909_001, policy: 'fast', rules: GAME_RULES });
    const s = finalizeStats(acc);
    const flow = s.avgCardsScored + s.avgCardsBusted + s.avgCardsHeld + s.avgCardsStranded;
    expect(flow).toBeCloseTo(s.avgDeckProcessed * 52, 9);
    expect(s.avgCardsScored).toBeGreaterThan(20);
  });
});

describe('choice-aware chain readiness', () => {
  it('is off by default in both production configurations (the shipped engine is unchanged)', () => {
    expect(CHAIN_POLICY.choice).toBe(false);
    expect(OPTIMAL_LIVE_SEARCH.chainChoice ?? false).toBe(false);
    expect(OPTIMAL_PONDER_SEARCH.chainChoice ?? false).toBe(false);
    expect(OPTIMAL_LIVE_SEARCH.sinkBonus ?? 0).toBe(0);
    expect(OPTIMAL_PONDER_SEARCH.sinkBonus ?? 0).toBe(0);
    // phase-14 leaf-value knobs: ABSENT (not merely 0 / 1) from every production configuration – the live input path,
    // the background pre-search, the worker and the simulation; research only
    for (const cfg of [OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_WORKER_SEARCH, OPTIMAL_SIM_SEARCH]) {
      expect(cfg.fourLowBonus ?? 0).toBe(0);
      expect(cfg.fourMidBonus ?? 0).toBe(0);
      expect(cfg.leafFutureScale ?? 1).toBe(1);
      expect('fourLowBonus' in cfg || 'fourMidBonus' in cfg || 'leafFutureScale' in cfg).toBe(false);
    }
    // phase 14 research: the deterministic root rules are off in production (the key is absent, not merely empty)
    expect('laneRules' in OPTIMAL_LIVE_SEARCH).toBe(false);
    expect('laneRules' in OPTIMAL_PONDER_SEARCH).toBe(false);
  });

  it('sees the flexible-finisher line on the research brief board: C1 = 5,6 (needs a ten) and C2 = 2,2,3,4 (scores on anything)', () => {
    const cols = Int32Array.from([code(['5', '6']), code(['2', '2', '3', '4']), 0, 0]);
    const deck = Int32Array.from([4, 2, 3, 3, 3, 3, 4, 4, 4, 16]);
    const greedy = chainValue(cols, deck, 2, false);
    const choice = chainValue(cols, deck, 2, true);
    // spending the ten on C1 keeps C2 for whatever comes next
    expect(choice.p2).toBeGreaterThan(greedy.p2 + 0.1);
    expect(choice.value).toBeGreaterThan(greedy.value);
    expect(choice.p1).toBeCloseTo(greedy.p1, 12);
  });

  it('is never worse than greedy on the same objective, over thousands of random boards', () => {
    let seed = 20_260_926;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff;
    let better = 0;
    for (let t = 0; t < 3000; t++) {
      const deck = Int32Array.from([4, 4, 4, 4, 4, 4, 4, 4, 4, 16]);
      const cols = new Int32Array(4);
      for (let l = 0; l < 4; l++) {
        const cards: Rank[] = [];
        const len = Math.floor(rnd() * 5);
        for (let j = 0; j < len; j++) {
          const r = Math.floor(rnd() * 10);
          if (deck[r]! > 0) {
            deck[r]!--;
            cards.push(RANKS[r]!);
          }
        }
        const s = summarizeColumn(cards);
        if (s.hardTotal <= 21 && cards.length < 5) cols[l] = code(cards);
      }
      const streak = Math.floor(rnd() * 3);
      const g = chainValue(cols, deck, streak, false);
      const c = chainValue(cols, deck, streak, true);
      expect(c.value).toBeGreaterThanOrEqual(g.value - 1e-9);
      expect(c.p1).toBeCloseTo(g.p1, 12);
      if (c.value > g.value + 1e-6) better++;
    }
    // it must actually differ somewhere, or the switch would be a no-op
    expect(better).toBeGreaterThan(50);
  });
});
