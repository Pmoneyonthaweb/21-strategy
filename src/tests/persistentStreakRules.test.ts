import { describe, expect, it } from 'vitest';
import { PERSISTENT_STREAK_RULES as rules } from '../config/persistentStreakRules';
import { applyCard, applyStandaloneHold, createInitialState } from '../engine/gameEngine';
import { compactApply, compactFromGame, getCompactRules } from '../engine/compactGame';
import { rankIndex } from '../engine/cards';

describe('persistent streak game', () => {
  it('keeps a streak through setup cards, caps the bonus, then resets it on Hold', () => {
    let state = createInitialState(rules);
    const play = (card: Parameters<typeof applyCard>[1], column: number) => {
      const cr = getCompactRules(rules);
      const compact = compactFromGame(state, card, rules);
      compactApply(compact, rankIndex(card), -1, column, cr);
      const result = applyCard(state, card, { type: 'PLAY', column }, {}, rules);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
      expect(compact.score).toBe(state.currentScore);
      expect(compact.streak).toBe(state.currentStreak);
    };
    play('A', 0); play('T', 0); // first 21
    expect(state.currentScore).toBe(400);
    play('A', 0); // a non-scoring placement must preserve the streak
    expect(state.currentStreak).toBe(1);
    play('T', 0); // second 21
    expect(state.currentScore).toBe(1050);
    play('2', 1);
    const held = applyStandaloneHold(state, 1, {}, rules);
    expect(held.ok).toBe(true);
    if (!held.ok) throw new Error(held.error.message);
    state = held.state;
    expect(state.currentStreak).toBe(0);
    play('A', 0); play('T', 0);
    expect(state.currentScore).toBe(1450);
  });

  it('resets after bust, then awards +1000 on every clear from the fourth onward', () => {
    let state = createInitialState(rules);
    const play = (card: Parameters<typeof applyCard>[1], column: number) => {
      const result = applyCard(state, card, { type: 'PLAY', column }, {}, rules);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    };
    for (let i = 0; i < 4; i++) { play('A', 0); play('T', 0); }
    play('T', 0); play('9', 0); play('2', 0);
    expect(state.currentStreak).toBe(5);
    expect(state.currentScore).toBe(400 * 5 + 250 + 500 + 1000 * 2);
    play('T', 1); play('T', 1); play('2', 1);
    expect(state.currentStreak).toBe(0);
  });
});
