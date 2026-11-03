import { describe, expect, it } from 'vitest';
import type { GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { recommendMove } from '../engine/strategyEngine';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { createRng, rankAt, rankIndex, shuffledDeckIndices } from '../engine/cards';
import { F_BUST, columnToCode, RANK_STRIDE } from '../engine/columnTable';
import { makeEvalContext, staticEval } from '../engine/boardEvaluator';
import { compactFromGame, getCompactRules } from '../engine/compactGame';
import { syntheticState } from './testUtils';

const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);

function safePlayExists(state: GameState, card: Rank): boolean {
  const T = getCompactRules().table;
  return state.columns.some((col) => !(T.flags[columnToCode(col) * RANK_STRIDE + rankIndex(card)]! & F_BUST));
}

describe('strategy scenarios (spec §33)', () => {
  it('C1=[T], incoming A → PLAY C1 for 21', () => {
    const rec = recommendMove(syntheticState(['T']), 'A');
    expect(rec.action).toBe('PLAY');
    expect(rec.move).toEqual({ type: 'PLAY', column: 0 });
    expect(rec.outcome.scores).toEqual(['TWENTY_ONE']);
    expect(rec.reasons[0]).toMatch(/21/);
  });

  it('C1=[7,7], incoming 7 → three 7s', () => {
    const rec = recommendMove(syntheticState(['7,7', 'T', '5']), '7');
    expect(rec.move).toEqual({ type: 'PLAY', column: 0 });
    expect(rec.outcome.scores).toEqual(['THREE_SEVENS']);
    expect(rec.outcome.points).toBe(600);
  });

  it('C1=[A,2,3,4], incoming 5 → recognises the five-card opportunity', () => {
    const rec = recommendMove(syntheticState(['A,2,3,4']), '5');
    const five = rec.alternatives.find((a) => a.move.type === 'PLAY' && a.move.column === 0)!;
    expect(five.outcome.scores).toEqual(['FIVE_CARD']);
    expect(five.outcome.points).toBe(800);
    expect(five.terms.some((t) => t.key === 'immediate' && t.value === 800)).toBe(true);
    // NOTE: taking it is NOT automatically best. Monte-Carlo rollouts (scripts/referee.ts,
    // 8,000 finishes each with the tuned policy) put "keep the ready 4-card column as
    // insurance, play the 5 elsewhere" at 6,327 vs 6,210 for cashing now, so the engine's
    // choice to keep it is supported by simulation. We only require recognition here.
    expect(rec.outcome.busts).toBe(false);
  });

  // KNOWN WEAKNESS (regression test kept on purpose – remove `.fails` once fixed).
  // C1 = 2,3,4,2 (11, four cards); C2 = A. Incoming T: C1 → five-card 21 (+1,000) or C2 → 21 (+400).
  // Rollouts (8,000 finishes each): C1 6,923 (62.6 % perfect) vs C2 6,155 (39.3 %).
  // The V1 evaluator over-values keeping a "ready" 4-card column (fourCardPotential + nextBest),
  // at every expectimax depth. See the strategy-weakness notes in the README.
  it.fails('KNOWN WEAKNESS: prefers a five-card 21 over an ordinary 21', () => {
    const rec = recommendMove(syntheticState(['2,3,4,2', 'A']), 'T');
    expect(rec.move).toEqual({ type: 'PLAY', column: 0 });
    expect(rec.outcome.scores).toEqual(['FIVE_CARD_21']);
  });

  it('C1=20 C2=19 C3=18 C4=17, incoming T, Holds available → HOLD, never bust', () => {
    const state = syntheticState(['T,T', 'T,9', 'T,8', 'T,7']);
    const rec = recommendMove(state, 'T');
    expect(rec.action).toBe('HOLD_AND_PLAY');
    expect(rec.outcome.busts).toBe(false);
    expect(rec.holdColumnIndex).not.toBeNull();
    // Every Hold alternative is evaluated and every plain play is flagged as a bust.
    const plays = rec.alternatives.filter((a) => a.move.type === 'PLAY');
    expect(plays.length).toBe(4);
    expect(plays.every((a) => a.outcome.busts)).toBe(true);
    expect(rec.reasons.join(' ')).toMatch(/Hold C\d saves a life/);
  });

  it('same locked board with no Holds left → forced bust is reported explicitly', () => {
    const state = syntheticState(['T,T', 'T,9', 'T,8', 'T,7'], { holds: 0 });
    const rec = recommendMove(state, 'T');
    expect(rec.action).toBe('BUST_ACCEPTED');
    expect(rec.outcome.busts).toBe(true);
    expect(rec.reasons[0]).toMatch(/No safe column/);
  });

  it('forced bust clears the least useful column (the 20, which only an Ace can save)', () => {
    const state = syntheticState(['T,T', 'T,9', '9,8', 'T,6'], { holds: 0 });
    const rec = recommendMove(state, 'T');
    expect(rec.action).toBe('BUST_ACCEPTED');
    expect(rec.columnIndex).toBe(0);
  });

  it('does not spend a Hold early when a safe landing exists', () => {
    const state = syntheticState(['T,9', 'T,8', '5']);
    for (const card of ['5', '9', 'T', '2'] as Rank[]) {
      const rec = recommendMove(state, card);
      expect(rec.move.type).toBe('PLAY');
      expect(rec.outcome.busts).toBe(false);
    }
  });

  it('last card: Hold is free and protects the perfect bonus', () => {
    // Only the incoming T remains in the deck.
    const remaining: Partial<Record<Rank, number>> = { A: 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0, '7': 0, '8': 0, '9': 0, T: 1 };
    const state = syntheticState(['T,T', 'T,9', 'T,8', 'T,7'], { remaining });
    const rec = recommendMove(state, 'T');
    expect(rec.action).toBe('HOLD_AND_PLAY');
    expect(rec.outcome.gameOver).toBe(true);
    expect(rec.outcome.points).toBe(1000); // perfect bonus
  });

  it('keeps a lone Ace separate instead of burying it on a 9', () => {
    const rec = recommendMove(syntheticState(['9', '6', '8']), 'A');
    expect(rec.move).toEqual({ type: 'PLAY', column: 3 });
  });

  it('recommendation structure is complete', () => {
    const rec = recommendMove(syntheticState(['T', '7', '5,4']), '6');
    expect(rec.alternatives.length).toBeGreaterThan(1);
    for (let i = 1; i < rec.alternatives.length; i++) {
      expect(rec.alternatives[i - 1]!.value).toBeGreaterThanOrEqual(rec.alternatives[i]!.value);
    }
    expect(rec.alternatives[0]!.move).toEqual(rec.move);
    expect(rec.confidence).toBeGreaterThanOrEqual(0);
    expect(rec.confidence).toBeLessThanOrEqual(1);
    expect(rec.reasons.length).toBeGreaterThan(0);
    expect(rec.decisionMs).toBeGreaterThanOrEqual(0);
    expect(rec.alternatives[0]!.terms.length).toBeGreaterThan(0);
  });
});

describe('deck-composition awareness (the engine really reads the remaining deck)', () => {
  function evalBoard(cols: string[], remaining: Partial<Record<Rank, number>>) {
    const st = syntheticState(cols, { remaining });
    const s = compactFromGame(st, null);
    return staticEval(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, ctx, null);
  }

  it('a 20 is worth less when no Aces remain', () => {
    const withAces = evalBoard(['T,T'], { A: 4 });
    const noAces = evalBoard(['T,T'], { A: 0 });
    expect(noAces).toBeLessThan(withAces);
  });

  it('an 11 is worth more when many ten-value cards remain', () => {
    const rich = evalBoard(['5,6'], { T: 16 });
    const poor = evalBoard(['5,6'], { T: 1 });
    expect(rich).toBeGreaterThan(poor);
  });

  it('a lone Ace is worth more when tens are plentiful', () => {
    const rich = evalBoard(['A'], { T: 16 });
    const poor = evalBoard(['A'], { T: 0 });
    expect(rich).toBeGreaterThan(poor);
  });

  it('a 7-pair is only attractive while 7s remain', () => {
    const live = evalBoard(['7,7'], { '7': 2 });
    const dead = evalBoard(['7,7'], { '7': 0 });
    expect(live).toBeGreaterThan(dead);
  });

  it('the recommendation changes with the deck: T into an empty column vs onto a 10', () => {
    // With plenty of Aces, 10+10=20 keeps an Ace target; the empty column is still preferred for flexibility,
    // but the value gap must shrink when Aces are plentiful vs. absent.
    const a = recommendMove(syntheticState(['T', '5', '6'], { remaining: { A: 4 } }), 'T');
    const b = recommendMove(syntheticState(['T', '5', '6'], { remaining: { A: 0 } }), 'T');
    const onto10 = (r: typeof a) => r.alternatives.find((x) => x.move.type === 'PLAY' && x.move.column === 0)!.value;
    expect(onto10(a)).toBeGreaterThan(onto10(b));
  });
});

describe('safety properties over real game positions', () => {
  function positions(count: number, seed: number): { state: GameState; card: Rank }[] {
    const out: { state: GameState; card: Rank }[] = [];
    let g = 0;
    while (out.length < count) {
      const order = shuffledDeckIndices(createRng(seed + g++));
      let state = createInitialState();
      for (let i = 0; i < order.length && !state.gameOver; i++) {
        const card = rankAt(order[i]!);
        out.push({ state, card });
        const rec = recommendMove(state, card);
        const res = applyCard(state, card, rec.move);
        if (!res.ok) throw new Error(res.error.message);
        state = res.state;
      }
    }
    return out;
  }

  const sample = positions(3000, 777);

  it('every evaluation is finite and every recommended move is legal (fast + expectimax)', () => {
    for (const { state, card } of sample) {
      for (const rec of [recommendMove(state, card), recommendMove(state, card, { engine: 'expectimax', maxDepth: 2, timeBudgetMs: 5 })]) {
        expect(Number.isFinite(rec.value)).toBe(true);
        expect(Number.isFinite(rec.confidence)).toBe(true);
        for (const a of rec.alternatives) {
          expect(Number.isFinite(a.value)).toBe(true);
          for (const t of a.terms) expect(Number.isFinite(t.value)).toBe(true);
        }
        expect(applyCard(state, card, rec.move).ok).toBe(true);
        if (rec.move.type === 'HOLD_AND_PLAY') {
          expect(state.holdsRemaining).toBeGreaterThan(0);
          expect(state.columns[rec.move.holdColumn]!.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('never recommends a bust when a safe plain play exists (fast)', () => {
    for (const { state, card } of sample) {
      const rec = recommendMove(state, card);
      if (safePlayExists(state, card)) expect(rec.outcome.busts).toBe(false);
    }
  });

  it('never recommends a bust when a Hold could prevent it', () => {
    for (const { state, card } of sample) {
      const rec = recommendMove(state, card);
      if (state.holdsRemaining > 0) expect(rec.outcome.busts).toBe(false);
    }
  });

  it('never spends a Hold when an empty column is available', () => {
    for (const { state, card } of sample) {
      if (!state.columns.some((c) => c.length === 0)) continue;
      const rec = recommendMove(state, card);
      expect(rec.move.type).toBe('PLAY');
    }
  });

  it('expectimax depth 2 also never busts when a safe play exists', () => {
    for (const { state, card } of sample.slice(0, 300)) {
      const rec = recommendMove(state, card, { engine: 'expectimax', maxDepth: 2, fixedDepth: true });
      // With a single distinct move there is nothing to search.
      if (rec.alternatives.length > 1) expect(rec.depth).toBe(2);
      if (safePlayExists(state, card)) expect(rec.outcome.busts).toBe(false);
    }
  });
});

describe('expectimax engine', () => {
  it('is deterministic at a fixed depth', () => {
    const state = syntheticState(['T', '7,7', '5,4', 'A']);
    const a = recommendMove(state, '6', { engine: 'expectimax', maxDepth: 2, fixedDepth: true });
    const b = recommendMove(state, '6', { engine: 'expectimax', maxDepth: 2, fixedDepth: true });
    expect(a.move).toEqual(b.move);
    expect(a.value).toBe(b.value);
    expect(a.depth).toBe(2);
    expect(a.alternatives.some((x) => x.terms.some((t) => t.key === 'lookahead'))).toBe(true);
  });

  it('falls back to the fast result when the time budget is exhausted', () => {
    const state = syntheticState(['T', '7,7', '5,4', 'A']);
    const fast = recommendMove(state, '6');
    const slow = recommendMove(state, '6', { engine: 'expectimax', maxDepth: 6, timeBudgetMs: -1 });
    expect(slow.fellBack).toBe(true);
    expect(slow.depth).toBe(0);
    expect(slow.move).toEqual(fast.move);
  });

  it('respects the time budget (returns the deepest completed depth)', () => {
    const state = syntheticState(['T', '7,7', '5,4', 'A']);
    const rec = recommendMove(state, '3', { engine: 'expectimax', maxDepth: 6, timeBudgetMs: 30 });
    expect(rec.decisionMs).toBeLessThan(250); // generous for slow CI machines; typical ≈ budget
    expect(rec.depth).toBeGreaterThanOrEqual(1);
  });

  it('a single distinct move needs no search (empty board)', () => {
    const rec = recommendMove(createInitialState(), '7', { engine: 'expectimax', maxDepth: 3 });
    expect(rec.alternatives).toHaveLength(1);
    expect(rec.depth).toBe(0);
    expect(rec.fellBack).toBe(false);
  });
});
