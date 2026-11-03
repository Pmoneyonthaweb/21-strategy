/**
 * Phase 4 – search-side changes: dominated STAYs, root confidence, exact endgame inside the engine,
 * replay oracle. (The exact solver itself is covered by endgameSolver.test.ts.)
 */
import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { GAME_RULES, LONGEST_VERIFIED_STREAK, rulesForStreakHypothesis, STREAK_HYPOTHESES, streakTableBonus, withRules } from '../config/gameRules';
import { createRng, rankAt, shuffledDeckIndices } from '../engine/cards';

import { compactApply, compactFromGame, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../engine/compactGame';
import { createSearchV2, DEFAULT_SIM_SEARCH, type SearchConfig } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { STRATEGY_MODELS } from '../strategies/index';
import { createSession, enterCard } from '../engine/session';
import { recommendMove } from '../engine/strategyEngine';
import { oracleCheck } from '../engine/replayOracle';
import { pickExpert, REGIMES, stateVars } from '../engine/dynamicMode';
import { referenceValues } from './endgameReference';
import { syntheticState } from './testUtils';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const cr = getCompactRules(GAME_RULES);
const MODEL = STRATEGY_MODELS['streak-full-v2']!;

describe('dominated STAYs', () => {
  it('mode 3 lists only "STAY t, play t", and no STAY at all while a lane is empty', () => {
    const buf = new Int32Array(64);
    const full = compactFromGame(syntheticState(['T,6', 'T,5', '9,4', '8,3'], {}), '9');
    const k = enumerateMoves(full, 8, 3, cr, buf);
    const stays = Array.from(buf.subarray(0, k)).filter((m) => moveHold(m) >= 0);
    expect(stays.length).toBe(4);
    for (const m of stays) expect(moveHold(m)).toBe(moveTarget(m));
    const withEmpty = compactFromGame(syntheticState(['T,6', 'T,5', '9,4'], {}), '9');
    const k2 = enumerateMoves(withEmpty, 8, 3, cr, buf);
    expect(Array.from(buf.subarray(0, k2)).every((m) => moveHold(m) < 0)).toBe(true);
    // mode 1 still lists everything (UI corrections, brute-force references)
    expect(enumerateMoves(full, 8, 1, cr, buf)).toBeGreaterThan(k);
  });

  it('when a STAY resets the streak its timing matters – nothing is pruned', () => {
    const rules = withRules({ streak: { resetOnHold: true } });
    const c2 = getCompactRules(rules);
    const buf = new Int32Array(64);
    const s = compactFromGame(syntheticState(['T,6', 'T,5', '9,4', '8,3'], {}, rules), '9', rules);
    expect(enumerateMoves(s, 8, 3, c2, buf)).toBe(enumerateMoves(s, 8, 1, c2, buf));
  });

  it('pruning them never lowers the exact value of the position (brute force, random positions)', () => {
    const rng = createRng(909);
    const buf = new Int32Array(64);
    const T = cr.table;
    const codes = [0, ...T.reachable.filter((c) => T.count[c]! <= 4)];
    for (let t = 0; t < 60; t++) {
      const s = createCompactState(4);
      for (let c = 0; c < 4; c++) s.cols[c] = codes[Math.floor(rng() * codes.length)]!;
      const pool: number[] = [];
      for (let r = 0; r < NR; r++) for (let i = 0; i < GAME_RULES.deckComposition[r]!; i++) pool.push(r);
      for (let i = 0; i < 4; i++) s.deck[pool.splice(Math.floor(rng() * pool.length), 1)[0]!]!++;
      s.holds = 1 + Math.floor(rng() * 2);
      s.holdsUsed = 2 - s.holds;
      s.streak = Math.floor(rng() * 3);
      let r = 0;
      do r = Math.floor(rng() * NR);
      while (s.deck[r] === 0);
      s.deck[r]!--;
      s.n = 3;
      const kAll = enumerateMoves(s, r, 1, cr, buf);
      const all = referenceValues(s, r, Array.from(buf.subarray(0, kAll)), cr, false);
      const kUseful = enumerateMoves(s, r, 3, cr, buf);
      const useful = referenceValues(s, r, Array.from(buf.subarray(0, kUseful)), cr, false);
      expect(Math.max(...useful)).toBeCloseTo(Math.max(...all), 9);
    }
  }, 120_000);
});

describe('root confidence and the exact endgame inside the engine', () => {
  const base: SearchConfig = { ...DEFAULT_SIM_SEARCH, relativeValues: true, endgame: undefined, nodeBudget: 6000 };

  it('an obvious decision stops after the first depth; the move is the same as without the early stop', () => {
    // a 6 that completes a five-card 21 (+1,000) – nothing else on the board comes close
    const st = syntheticState(['2,3,4,6', '9', 'T,4'], {});
    const s = compactFromGame(st, '6');
    const buf = new Int32Array(64);
    const k = enumerateMoves(s, 5, 1, cr, buf);
    const roomy = { ...base, nodeBudget: 80_000 }; // enough for the plain search to go a depth deeper
    const plain = createSearchV2(loadValueModel(MODEL), cr, roomy);
    const confident = createSearchV2(loadValueModel(MODEL), cr, { ...roomy, confidence: { easyGap: 200, closeGap: 100, closeBoost: 2 } }); // lead after depth 1 here: 262
    const a = plain.search(s, 5, buf.subarray(0, k), Infinity, 80_000);
    const b = confident.search(s, 5, buf.subarray(0, k), Infinity, 80_000);
    const arg = (v: Float64Array) => v.indexOf(Math.max(...v));
    expect(arg(b.values)).toBe(arg(a.values));
    expect(b.telemetry.nodes).toBeLessThan(a.telemetry.nodes / 3);
    expect(confident.easyStops).toBe(1);
  });

  it('inside its range the engine plays the exact solver move (and it is never worse than the search move)', () => {
    const withEndgame = createSearchV2(loadValueModel(MODEL), cr, { ...base, endgame: { maxCards: 8, maxExpanded: Infinity } });
    const searchOnly = createSearchV2(loadValueModel(MODEL), cr, base);
    const buf = new Int32Array(64);
    let better = 0;
    for (let g = 0; g < 12; g++) {
      const order = shuffledDeckIndices(createRng(7000 + g));
      const s = createCompactState(4);
      s.holds = 2;
      for (let r = 0; r < NR; r++) s.deck[r] = GAME_RULES.deckComposition[r]!;
      s.n = 52;
      // put the first 45 cards somewhere safe-ish with the search engine, then compare on card 46
      let idx = 0;
      for (; idx < 45; idx++) {
        const r = order[idx]!;
        s.deck[r]!--;
        s.n--;
        const m = searchOnly.chooseForSimulation(s, r);
        compactApply(s, r, moveHold(m), moveTarget(m), cr);
        if (STEP.gameOver) break;
      }
      if (idx < 45) continue;
      const r = order[45]!;
      s.deck[r]!--;
      s.n--;
      const k = enumerateMoves(s, r, 1, cr, buf);
      const moves = Array.from(buf.subarray(0, k));
      const exact = referenceValues(s, r, moves, cr, true);
      const vExact = exact[moves.indexOf(withEndgame.chooseForSimulation(s, r))]!;
      const vSearch = exact[moves.indexOf(searchOnly.chooseForSimulation(s, r))]!;
      expect(vExact).toBeCloseTo(Math.max(...exact), 6);
      expect(vExact).toBeGreaterThanOrEqual(vSearch - 1e-9);
      if (vExact > vSearch + 0.5) better++;
    }
    expect(withEndgame.endgameStats.solved).toBeGreaterThan(0);
    expect(better).toBeGreaterThanOrEqual(0);
  }, 240_000);
});

describe('4th+ streak hypotheses are configuration only', () => {
  it('each hypothesis pays what it says for the 4th and 5th consecutive score', () => {
    const pay = (id: keyof typeof STREAK_HYPOTHESES, k: number) => streakTableBonus(k, STREAK_HYPOTHESES[id].streakBonusTable, STREAK_HYPOTHESES[id].streakBeyondTable);
    expect([2, 3, 4, 5].map((k) => pay('A_REPEAT_500', k))).toEqual([250, 500, 500, 500]);
    expect([2, 3, 4, 5, 6].map((k) => pay('B_INCREASING', k))).toEqual([250, 500, 750, 1000, 1000]);
    expect([2, 3, 4, 5].map((k) => pay('C_CAPPED_AT_3', k))).toEqual([250, 500, 0, 0]);
    expect([2, 3, 4, 5, 6].map((k) => pay('D_RESTART', k))).toEqual([250, 500, 0, 250, 500]);
    expect(rulesForStreakHypothesis('C_CAPPED_AT_3').streakBeyondTable).toBe('ZERO');
    // since phase 6 the 4th consecutive clear is OBSERVED (+1,000, recorded 11,000 game) – none of the old hypotheses
    expect(LONGEST_VERIFIED_STREAK).toBe(4);
    expect(GAME_RULES.streakBonusTable).toEqual([0, 250, 500, 1000]);
    expect(streakTableBonus(4, GAME_RULES.streakBonusTable, GAME_RULES.streakBeyondTable)).toBe(1000);
  });
});

describe('replay oracle', () => {
  it('replays a recorded game and prices every move of the last cards exactly', () => {
    const order = shuffledDeckIndices(createRng(20260920));
    let session = createSession();
    for (const r of order) {
      if (session.game.gameOver) break;
      session = enterCard(session, rankAt(r) as Rank, (state, card) => recommendMove(state, card, { engine: 'fast' }));
    }
    const check = oracleCheck(session.game.actionHistory, { maxCards: 7, budgetMs: 60_000 });
    expect(check.skipped).toBe(0);
    expect(check.analysed).toBeGreaterThan(0);
    expect(check.lossActual).toBeGreaterThanOrEqual(0);
    // the moves played WERE the recommendations, so both losses agree
    expect(check.lossRecommended).toBeCloseTo(check.lossActual, 6);
    for (const row of check.rows) {
      expect(row.bestValue).toBeGreaterThanOrEqual(row.actualValue);
      expect(row.cardsRemaining).toBeLessThanOrEqual(7);
    }
  }, 120_000);
});

describe('dynamic mode: regimes come from measurable state variables', () => {
  it('state variables and regimes on hand-built boards', () => {
    // three armed lanes, streak alive, everything in hand
    const armed = compactFromGame(syntheticState(['5,6', 'T,9', 'T,6', '8'], { streak: 1 }), null);
    const v = stateVars(armed, cr);
    expect(v.armedLanes).toBe(3);
    expect(v.streak).toBe(1);
    expect(v.perfectAlive).toBe(true);
    expect(v.holdsRemaining).toBe(2);
    expect(v.p2).toBeGreaterThan(0);
    expect(REGIMES.ACTIVE_STREAK(v)).toBe(true);
    expect(REGIMES.CHAIN_READY(v)).toBe(true);
    expect(REGIMES.BUILDING(v)).toBe(false);
    expect(REGIMES.LOW_RESOURCES(v)).toBe(false);
    // four high lanes, no STAY left: the next card is likely to have no safe lane → Perfect in danger
    const clogged = compactFromGame(syntheticState(['T,9', 'T,8', 'T,7', '9,8'], { holds: 0 }), null);
    const w = stateVars(clogged, cr);
    expect(w.pStuck).toBeGreaterThan(0.5);
    expect(REGIMES.PERFECT_IN_DANGER(w)).toBe(true);
    expect(REGIMES.LOW_RESOURCES(w)).toBe(true);
    expect(REGIMES.HIGH_RESOURCES(w)).toBe(false);
    // the rule list picks the first matching regime, otherwise expert 0
    expect(pickExpert([['PERFECT_IN_DANGER', 2], ['LOW_RESOURCES', 1]], clogged, cr)).toBe(2);
    expect(pickExpert([['PERFECT_IN_DANGER', 2], ['LOW_RESOURCES', 1]], armed, cr)).toBe(0);
    expect(pickExpert([], clogged, cr)).toBe(0);
  });
});
