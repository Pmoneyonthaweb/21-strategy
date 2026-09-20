/**
 * The strategic discovery: 14 well-timed scoring hands beat 15 badly timed ones.
 * The engine must be able to DELAY an immediate 21 when keeping the board armed
 * has a higher expected final score. Nothing here hard-codes the answer – the
 * positions are constructed and the search derives the move; an exact oracle
 * (full-depth expectimax) confirms the claim about each position.
 */
import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { GAME_RULES, withRules } from '../config/gameRules';
import { recommendMove } from '../engine/strategyEngine';
import { compactFromGame, enumerateMoves, getCompactRules, moveHold, moveTarget } from '../engine/compactGame';
import { createSearchV2, DEFAULT_LIVE_SEARCH, DEFAULT_SIM_SEARCH } from '../engine/strategyEngineV2';
import { loadValueModel, type ValueModelData } from '../engine/valueModel';
import { NF, NUM_PHASES } from '../engine/features';
import { computeChainStats } from '../engine/chainReadiness';
import { createRng, shuffledDeckIndices } from '../engine/cards';
import { makeChooser, simulateGame } from '../engine/simulator';
import { makeEvalContext } from '../engine/boardEvaluator';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { replayWithTimeline } from '../engine/replayTimeline';
import { syntheticState } from './testUtils';

/** A value model with all-zero weights: in exact (full-depth) search the leaves are never used. */
const ZERO_MODEL: ValueModelData = {
  name: 'zero',
  version: 0,
  profileId: 'SCORE',
  profileKey: 'SCORE',
  featureCount: NF,
  phases: NUM_PHASES,
  weights: new Array<number>(NF * NUM_PHASES).fill(0),
  provenance: { trainedAt: '', trainSet: '', states: 0, rolloutsPerState: 0, rolloutPolicy: '', iteration: 0, streakFormula: 'ON_A_ROLL', stackingMode: 'HIGHEST_ONLY' },
};

function exactValues(cols: string[], remaining: Partial<Record<Rank, number>>, card: Rank, rules = GAME_RULES) {
  const cr = getCompactRules(rules);
  // Oracle = full-depth expectimax, every Hold searched at every ply, NO root pruning (pruned root
  // moves only carry an estimate, and here every root value must be exact).
  const oracle = createSearchV2(loadValueModel(ZERO_MODEL), cr, { ...DEFAULT_SIM_SEARCH, endgameExactMaxCards: 99, innerHolds: 'ALL', innerHoldsMaxPly: 99, nodeBudget: Infinity, ttSizeLog2: 18, rootPruneKeep: 99 });
  const st = syntheticState(cols, { remaining }, rules);
  const s = compactFromGame(st, card, rules);
  const buf = new Int32Array(64);
  const r = (['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as Rank[]).indexOf(card);
  const k = enumerateMoves(s, r, 1, cr, buf);
  const res = oracle.search(s, r, buf.subarray(0, k), Infinity, Infinity);
  expect(res.telemetry.exact).toBe(true);
  const byMove = new Map<string, number>();
  for (let i = 0; i < k; i++) byMove.set(`${moveHold(buf[i]!)}:${moveTarget(buf[i]!)}`, res.values[i]!);
  return { st, byMove };
}

const ONLY = (counts: Partial<Record<Rank, number>>): Partial<Record<Rank, number>> => ({ A: 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0, '7': 0, '8': 0, '9': 0, T: 0, ...counts });

describe('delayed scoring beats immediate gratification when chains pay', () => {
  // Board 6 | 10 | – | –, Ace incoming; exactly one more Ace and one 10 remain (any order).
  //   Ace on the 10 now : 21 (+400) … then an isolated 21 (+400)                = 800
  //   Ace to an empty lane: two CONSECUTIVE 21s in either order (+400, +400 +250) = 1,050
  const cols = ['6', 'T'];
  const remaining = ONLY({ A: 2, T: 1 });

  it('the exact oracle confirms the constructed position (delay = +250)', () => {
    const { byMove } = exactValues(cols, remaining, 'A');
    const immediate = byMove.get('-1:1')!; // play C2 (the 10)
    const delayed = Math.max(byMove.get('-1:2')!, byMove.get('-1:0')!);
    expect(byMove.get('-1:2')! - immediate).toBe(250);
    expect(delayed).toBeGreaterThan(immediate);
  });

  it('under the OLD scoring belief (no streak bonus) the immediate 21 is NOT worse – the delay is purely a streak effect', () => {
    const { byMove } = exactValues(cols, remaining, 'A', withRules({ streakFormula: 'NONE' }));
    expect(byMove.get('-1:1')!).toBeGreaterThanOrEqual(byMove.get('-1:2')!);
  });

  it('V2 engine (search) derives the delayed move', () => {
    const { st } = exactValues(cols, remaining, 'A');
    // 1) the shipped live configuration picks the delayed move and explains it
    const live = recommendMove(st, 'A', { engine: 'v2', model: ZERO_MODEL, timeBudgetMs: 60_000 });
    expect(live.move.type).toBe('PLAY');
    expect([2, 3]).toContain(live.columnIndex); // an empty lane, not the 10
    expect(live.outcome.scores).toEqual([]); // it did NOT score now
    expect(live.search?.exact).toBe(true);
    expect(live.reasons.join(' ')).toMatch(/Delays the immediate \+400/);
    // 2) with root pruning off every alternative carries its exact value: the gap is the ON A ROLL bonus
    const rec = recommendMove(st, 'A', { engine: 'v2', model: ZERO_MODEL, timeBudgetMs: 60_000, search: { ...DEFAULT_LIVE_SEARCH, rootPruneKeep: 99 } });
    const immediate = rec.alternatives.find((a) => a.move.type === 'PLAY' && a.move.column === 1)!;
    expect(immediate.outcome.points).toBe(400);
    expect(rec.value - immediate.value).toBe(250);
  });

  it('Classic engine (V1 expectimax) derives it too once it can see the chain', () => {
    const { st } = exactValues(cols, remaining, 'A');
    const rec = recommendMove(st, 'A', { engine: 'expectimax', maxDepth: 2, fixedDepth: true });
    expect([2, 3]).toContain(rec.columnIndex);
  });

  it('with 6 cards of UNKNOWN order still to come, delaying is optimal in EXPECTATION and the engine finds it', () => {
    // Position found by an exact-oracle sweep over random small decks (not hand-tuned): after the
    // incoming Ace the deck holds 3 5 7 8 10 10 in unknown order. Exact values: immediate 21 = 2,359.7,
    // Ace to an empty lane = 2,604.2 (+244.4): the armed 10 + Ace keep two lanes live for the two 10s.
    const rem = ONLY({ A: 1, '3': 1, '5': 1, '7': 1, '8': 1, T: 2 });
    const { st, byMove } = exactValues(cols, rem, 'A');
    const immediate = byMove.get('-1:1')!;
    const best = Math.max(...byMove.values());
    expect(best - immediate).toBeGreaterThan(200); // the immediate 21 is a real mistake here
    expect(best).toBe(byMove.get('-1:2')!); // the best move is an empty lane (C3; C4 is the same move)
    const rec = recommendMove(st, 'A', { engine: 'v2', model: ZERO_MODEL, timeBudgetMs: 120_000 });
    expect(rec.search?.exact).toBe(true);
    expect(rec.outcome.scores).toEqual([]);
    expect([2, 3]).toContain(rec.columnIndex);
  }, 120_000);
});

describe('chain readiness model', () => {
  const cr = getCompactRules(GAME_RULES);

  it('counts UNIQUE scoring outs (a card that scores in two lanes is one outcome)', () => {
    // Two lanes both waiting for a 10-value card (11 and 11): outs = the tens once, placements = twice.
    const st = syntheticState(['5,6', '9,2', '4'], {});
    const s = compactFromGame(st, null);
    const C = computeChainStats(s.cols, s.deck, s.n, 0, cr, 3);
    expect(C.scoringOutCards).toBe(16); // sixteen ten-value cards, counted once
    expect(C.scoringPlacements).toBe(32); // but two lanes can take each of them
    expect(C.scoringRanks).toBe(1);
    expect(C.armedLanes).toBe(2);
    expect(C.redundancy).toBe(1); // two lanes need the same rank
    expect(C.p1).toBeCloseTo(16 / s.n, 12);
    // After the first 10 scores in one lane, the other 11 is still armed → a real 2-card chain.
    expect(C.p2).toBeCloseTo((16 / s.n) * (15 / (s.n - 1)), 12);
    expect(C.p3).toBe(0); // only two armed lanes and the third lane (4) cannot score in one card
  });

  it('armed boards beat clogged boards: 11 | 19 | 16 | 8 vs 18 | 6 | 7 | 9', () => {
    const armed = compactFromGame(syntheticState(['5,6', 'T,9', 'T,6', '8'], {}), null);
    const clogged = compactFromGame(syntheticState(['T,8', '6', '7', '9'], {}), null);
    const a = { ...computeChainStats(armed.cols, armed.deck, armed.n, 0, cr, 3) };
    const c = { ...computeChainStats(clogged.cols, clogged.deck, clogged.n, 0, cr, 3) };
    expect(a.armedLanes).toBe(3);
    expect(a.scoringRanks).toBe(3); // 10-value, 2 and 5
    expect(a.p2).toBeGreaterThan(c.p2);
    expect(a.p3).toBeGreaterThan(0);
    expect(a.eBonus2).toBeGreaterThan(0); // expected ON A ROLL money
  });

  it('expected streak bonus depends on the live streak (FIRE)', () => {
    const s = compactFromGame(syntheticState(['5,6', 'T,9'], {}), null);
    const cold = { ...computeChainStats(s.cols, s.deck, s.n, 0, cr, 3) };
    const hot = { ...computeChainStats(s.cols, s.deck, s.n, 1, cr, 3) };
    expect(cold.eBonus1).toBe(0); // first score of a chain pays no bonus
    expect(hot.eBonus1).toBeCloseTo(hot.p1 * 250, 9); // next score would be ON A ROLL
    expect(hot.eBonus2).toBeCloseTo(hot.p2 * 500, 9); // and the one after ON FIRE
  });

  it('dead lanes: a hard 20 with no Ace left can never score', () => {
    const s = compactFromGame(syntheticState(['T,T', '5'], { remaining: { A: 0 } }), null);
    const C = computeChainStats(s.cols, s.deck, s.n, 0, cr, 1);
    expect(C.deadLanes).toBe(1);
  });
});

describe('chain metrics and timeline', () => {
  it('timeline totals reconcile exactly with the simulator score, event by event', () => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const choose = makeChooser('fast', ctx);
    for (let g = 0; g < 25; g++) {
      const order = shuffledDeckIndices(createRng(3100 + g));
      const sim = simulateGame(order, choose, ctx);
      const { timeline, finalScore } = replayWithTimeline(order, choose, ctx.cr);
      expect(finalScore).toBe(sim.score);
      const sum = timeline.reduce((a, e) => a + e.basePoints + e.streakBonus + e.perfectBonus, 0);
      expect(sum).toBe(sim.score);
      expect(timeline.reduce((a, e) => a + e.streakBonus, 0)).toBe(sim.ptsStreak);
      // chain bookkeeping: every scoring event is either isolated or part of a counted chain
      const chained = sim.scoringEvents - sim.isolatedScores;
      expect(chained).toBeGreaterThanOrEqual(sim.chains2 * 2 + sim.chains3 * 3 + sim.chains4plus * 4);
      for (const e of timeline) if (e.scored && e.streakAfter === 2) expect(e.streakBonus).toBe(250);
      for (const e of timeline) if (e.scored && e.streakAfter >= 3) expect(e.streakBonus).toBe(500);
    }
  });
});
