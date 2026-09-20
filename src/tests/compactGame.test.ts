/**
 * The compact model (used by strategy search + simulator) must behave EXACTLY
 * like the real game engine. These tests replay thousands of random games,
 * with random moves including Holds and deliberate busts, through both.
 */
import { describe, expect, it } from 'vitest';
import type { CardMove, GameState } from '../types/game';
import { GAME_RULES, withRules, type GameRules } from '../config/gameRules';
import { applyCard, checkInvariants, createInitialState } from '../engine/gameEngine';
import { createRng, rankAt, shuffledDeckIndices } from '../engine/cards';
import { columnToCode } from '../engine/columnTable';
import {
  STEP,
  compactApply,
  compactFromGame,
  createCompactState,
  enumerateMoves,
  getCompactRules,
  moveHold,
  moveTarget,
} from '../engine/compactGame';
import { resetCompactForNewGame } from '../engine/simulator';
import { makeEvalContext } from '../engine/boardEvaluator';
import { chooseMoveFast } from '../engine/strategyEngineFast';
import { recommendMove } from '../engine/strategyEngine';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';

function toMove(m: number): CardMove {
  const h = moveHold(m);
  return h >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: h, column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) };
}

function crossCheck(rules: GameRules, games: number, seed0: number) {
  const cr = getCompactRules(rules);
  const buf = new Int32Array(64);
  const s = createCompactState(rules.columnCount);
  let steps = 0;
  for (let g = 0; g < games; g++) {
    const rng = createRng(seed0 + g);
    const order = shuffledDeckIndices(rng, rules);
    let full: GameState = createInitialState(rules);
    resetCompactForNewGame(s, rules);
    for (let i = 0; i < order.length; i++) {
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      const k = enumerateMoves(s, r, 1, cr, buf);
      // Bias toward plain plays so games last; still exercises holds and busts.
      const pick = rng() < 0.85 ? Math.floor(rng() * Math.min(k, 4)) : Math.floor(rng() * k);
      const m = buf[pick]!;
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      const res = applyCard(full, rankAt(r), toMove(m), {}, rules);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      full = res.state;
      steps++;
      expect(s.score).toBe(full.currentScore);
      expect(s.busts).toBe(full.bustsUsed);
      expect(s.holds).toBe(full.holdsRemaining);
      expect(s.streak).toBe(full.currentStreak);
      expect(STEP.gameOver).toBe(full.gameOver);
      for (let c = 0; c < rules.columnCount; c++) expect(s.cols[c]).toBe(columnToCode(full.columns[c]!));
      // Round-trip: compact state rebuilt from the full state matches.
      const back = compactFromGame(full, null, rules);
      expect(Array.from(back.deck)).toEqual(Array.from(s.deck));
      expect(back.n).toBe(s.n);
      if (full.gameOver) break;
    }
    expect(checkInvariants(full, rules)).toEqual([]);
  }
  return steps;
}

describe('compact model ≡ game engine', () => {
  it('default rules, 400 random games', () => {
    expect(crossCheck(GAME_RULES, 400, 1)).toBeGreaterThan(5000);
  });
  it('ADDITIVE and CUSTOM stacking', () => {
    crossCheck(withRules({ stacking: { mode: 'ADDITIVE' } }), 150, 1000);
    crossCheck(withRules({ stacking: { mode: 'CUSTOM', threeSevensPlus21: true, fiveCard21Plus21: true } }), 100, 1500);
  });
  it('hypothetical streak rules (pluggable)', () => {
    crossCheck(withRules({ streakFormula: 'HYPOTHETICAL_FLAT_100' }), 150, 2000);
    crossCheck(withRules({ streakFormula: 'HYPOTHETICAL_MULTIPLIER_25', streak: { resetOnHold: true } }), 150, 3000);
    crossCheck(withRules({ streakFormula: 'HYPOTHETICAL_ESCALATING_200' }), 100, 3500);
  });
  it('perfect bonus requiring no holds', () => {
    crossCheck(withRules({ perfectBonusRequiresNoHolds: true }), 150, 4000);
  });
  it('non-clearing busts', () => {
    crossCheck(withRules({ bustClearsColumn: false, maxLives: 6 }), 150, 5000);
  });
});

describe('fast chooser ≡ recommendMove (same engine, same tie-breaks)', () => {
  it('agrees on every decision of 60 games', () => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    let decisions = 0;
    for (let g = 0; g < 60; g++) {
      const order = shuffledDeckIndices(createRng(900 + g));
      let full = createInitialState();
      for (let i = 0; i < order.length && !full.gameOver; i++) {
        const card = rankAt(order[i]!);
        const rec = recommendMove(full, card);
        const s = compactFromGame(full, card);
        const m = chooseMoveFast(s, order[i]!, ctx);
        expect(rec.move).toEqual(toMove(m));
        const res = applyCard(full, card, rec.move);
        expect(res.ok).toBe(true);
        if (res.ok) full = res.state;
        decisions++;
      }
    }
    expect(decisions).toBeGreaterThan(1000);
  });
});
