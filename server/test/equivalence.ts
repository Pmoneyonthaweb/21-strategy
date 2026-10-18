/**
 * Server path vs in-process recommender on whole decks, same model, same live configuration, same budget. The two
 * sides run the SAME function (recommendMoveV2) on the same shared searcher; the only thing that can differ is where
 * a time deadline cuts a search, which depends on the moment of the call. So: a generous budget, a first pass that
 * must agree almost everywhere, and – on a disagreement – both sides are recomputed with the memo warm and must then
 * agree exactly. The first-pass rate is returned for the report.
 */
import type { ValueModelData } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { OPTIMAL_LIVE_SEARCH } from '../../src/engine/strategyEngineV2';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { createRng, shuffledDeck } from '../../src/engine/cards';
import type { GameState, Recommendation } from '../../src/types/game';
import type { EngineId, GameStateDto } from '../../shared/api';
import { compute, type ComputeResult } from '../src/engine/compute';

export function dto(g: GameState): GameStateDto {
  return {
    columns: g.columns,
    remainingDeck: g.remainingDeck,
    cardsProcessed: g.cardsProcessed,
    currentScore: g.currentScore,
    currentStreak: g.currentStreak,
    livesRemaining: g.livesRemaining,
    bustsUsed: g.bustsUsed,
    holdsRemaining: g.holdsRemaining,
    holdsUsed: g.holdsUsed,
    gameOver: g.gameOver,
    perfectRunStillPossible: g.perfectRunStillPossible,
  };
}

function same(ref: Recommendation, srv: ComputeResult): boolean {
  const refHold = ref.move.type === 'HOLD_AND_PLAY' ? ref.move.holdColumn : null;
  return srv.action === (ref.move.type === 'HOLD_AND_PLAY' ? 'HOLD_AND_PLAY' : 'PLAY') && srv.column === ref.move.column && srv.holdColumn === refHold;
}

export interface EquivalenceResult {
  readonly decisions: number;
  readonly firstPassAgreements: number;
  readonly finalAgreements: number;
  readonly retried: number;
}

export function equivalenceOnDecks(engine: EngineId, model: ValueModelData, options: { decks?: number; seed?: number; budgetMs?: number } = {}): EquivalenceResult {
  const decks = options.decks ?? 2;
  const seed = options.seed ?? 777_000;
  const budgetMs = options.budgetMs ?? 4000;
  const reference = createOptimalRecommender({ model, rules: GAME_RULES, search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: budgetMs, precomputed: () => null });
  let decisions = 0;
  let first = 0;
  let final = 0;
  let retried = 0;
  for (let g = 0; g < decks; g++) {
    const deck = shuffledDeck(createRng(seed + g), GAME_RULES);
    let state = createInitialState(GAME_RULES);
    for (const card of deck) {
      if (state.gameOver) break;
      decisions++;
      let ref = reference(state, card);
      let srv = compute({ engine, state: dto(state), card, knownNext: null, recovery: null, timeBudgetMs: budgetMs, endgameBudgetMs: budgetMs });
      if (same(ref, srv)) first++;
      else {
        retried++;
        for (let attempt = 0; attempt < 2 && !same(ref, srv); attempt++) {
          ref = reference(state, card);
          srv = compute({ engine, state: dto(state), card, knownNext: null, recovery: null, timeBudgetMs: budgetMs, endgameBudgetMs: budgetMs });
        }
      }
      if (same(ref, srv)) final++;
      const applied = applyCard(state, card, ref.move, {}, GAME_RULES);
      if (!applied.ok) throw new Error(applied.error.message);
      state = applied.state;
    }
  }
  return { decisions, firstPassAgreements: first, finalAgreements: final, retried };
}
