/**
 * Session = current game + full undo history. Pure functions only; the React
 * store (hooks/useGame.ts) is a thin wrapper around these.
 *
 * Fast confirmation model: entering a card immediately asks the strategy for
 * a move AND applies it. If the player actually used a different column,
 * `correctLastCard` rewinds to the snapshot taken before that card and
 * re-applies the same card to the new column – so every consequence (score,
 * clears, lives, streak, perfect-run flag…) is recomputed exactly.
 */

import type { CardMove, GameState, Rank, RecommendContext, Recommendation } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import {
  applyCard,
  applyStandaloneHold,
  checkInvariants,
  createInitialState,
  describeMove,
  isRankAvailable,
  rankExhaustedMessage,
  type GameError,
} from './gameEngine';

export interface SessionState {
  readonly game: GameState;
  /** Snapshots BEFORE each action, oldest first. Undo pops from the end. */
  readonly past: readonly GameState[];
  /** Full recommendation for the most recent card (debug panel). Null after undo/hold. */
  readonly lastRecommendation: Recommendation | null;
  readonly lastError: GameError | null;
  /** Monotonic counter so the UI can re-trigger error/flash animations. */
  readonly revision: number;
}

export type Recommender = (state: GameState, card: Rank, context?: RecommendContext) => Recommendation;

export function createSession(rules: GameRules = GAME_RULES): SessionState {
  return { game: createInitialState(rules), past: [], lastRecommendation: null, lastError: null, revision: 0 };
}

function withError(session: SessionState, error: GameError): SessionState {
  return { ...session, lastError: error, revision: session.revision + 1 };
}

function invariantError(state: GameState, rules: GameRules): GameError | null {
  const problems = checkInvariants(state, rules);
  if (problems.length === 0) return null;
  return { code: 'INVALID_STATE', message: `Impossible state detected – move rejected: ${problems[0]}` };
}

export interface EnterCardOptions {
  readonly now?: number;
  /** Run full invariant checks after the move (on in dev + tests; cheap). */
  readonly verify?: boolean;
  /** 21 Blitz: the next card, when the player has looked at it (the recommendation is conditioned on it). */
  readonly knownNext?: Rank | null;
}

/** Enter an incoming card: recommend → auto-apply the recommendation. */
export function enterCard(
  session: SessionState,
  card: Rank,
  recommend: Recommender,
  options: EnterCardOptions = {},
  rules: GameRules = GAME_RULES,
): SessionState {
  const { game } = session;
  if (game.gameOver) {
    return withError(session, { code: 'GAME_OVER', message: 'GAME OVER – tap NEW GAME or UNDO' });
  }
  // Validate before running the strategy so an exhausted rank never touches state.
  if (!isRankAvailable(game, card)) {
    return withError(session, { code: 'RANK_EXHAUSTED', message: rankExhaustedMessage(card) });
  }

  const rec = recommend(game, card, { knownNext: options.knownNext ?? null });
  const result = applyCard(
    game,
    card,
    rec.move,
    {
      recommendedMove: rec.move,
      reason: rec.reasons[0] ?? describeMove(rec.move),
      decisionTimeMs: rec.decisionMs,
      timestamp: options.now ?? Date.now(),
    },
    rules,
  );
  if (!result.ok) return withError(session, result.error);
  if (options.verify) {
    const bad = invariantError(result.state, rules);
    if (bad) return withError(session, bad);
  }
  return {
    game: result.state,
    past: [...session.past, game],
    lastRecommendation: rec,
    lastError: null,
    revision: session.revision + 1,
  };
}

/** The most recent action, if it was a card entry that can still be corrected. */
export function lastCardAction(session: SessionState) {
  const hist = session.game.actionHistory;
  const last = hist[hist.length - 1];
  if (!last || last.kind !== 'CARD' || !last.incomingCard) return null;
  const before = session.past[session.past.length - 1];
  if (!before) return null;
  return { record: last, before };
}

/**
 * What tapping `column` means for the most recent card (null = nothing to do):
 *
 *   last move            tap      meaning
 *   PLAY Cx              Cx       already there → null
 *   PLAY Cx              Cy       the card went to Cy → PLAY Cy
 *   HOLD Ch → PLAY Cx    Cx       "I played here WITHOUT holding" → PLAY Cx (a bust is recomputed if that is what happened)
 *   HOLD Ch → PLAY Cx    Cy       "I held Ch as told, but the card went to Cy" → HOLD Ch → PLAY Cy (always legal:
 *                                 the pre-card snapshot still has the Hold and Ch is still non-empty)
 */
export function correctionForTap(session: SessionState, column: number): CardMove | null {
  const last = lastCardAction(session);
  if (!last) return null;
  const mv = last.record.actualMove;
  if (mv.type === 'HOLD') return null;
  if (mv.type === 'HOLD_AND_PLAY') {
    return mv.column === column ? { type: 'PLAY', column } : { type: 'HOLD_AND_PLAY', holdColumn: mv.holdColumn, column };
  }
  return mv.column === column ? null : { type: 'PLAY', column };
}

/**
 * The player put the most recent card somewhere else. Re-apply that card as
 * `move` from the pre-card snapshot. This is NOT a new card.
 */
export function correctLastCard(
  session: SessionState,
  move: CardMove,
  options: EnterCardOptions = {},
  rules: GameRules = GAME_RULES,
): SessionState {
  const last = lastCardAction(session);
  if (!last) return withError(session, { code: 'INVALID_STATE', message: 'NO CARD TO MOVE' });
  const { record, before } = last;
  const card = record.incomingCard!;
  const result = applyCard(
    before,
    card,
    move,
    {
      recommendedMove: record.recommendedMove,
      reason: `Corrected: ${describeMove(move)} (recommended ${record.recommendedMove ? describeMove(record.recommendedMove) : '—'})`,
      decisionTimeMs: record.decisionTimeMs,
      timestamp: record.timestamp,
    },
    rules,
  );
  if (!result.ok) return withError(session, result.error);
  if (options.verify) {
    const bad = invariantError(result.state, rules);
    if (bad) return withError(session, bad);
  }
  return {
    ...session,
    game: result.state,
    lastError: null,
    revision: session.revision + 1,
  };
}

/** Standalone Hold (e.g. the player pressed Hold in the real game). */
export function holdColumn(session: SessionState, column: number, options: EnterCardOptions = {}, rules: GameRules = GAME_RULES): SessionState {
  const result = applyStandaloneHold(session.game, column, { timestamp: options.now ?? Date.now() }, rules);
  if (!result.ok) return withError(session, result.error);
  return {
    game: result.state,
    past: [...session.past, session.game],
    lastRecommendation: null,
    lastError: null,
    revision: session.revision + 1,
  };
}

/** Restore the COMPLETE previous game state. */
export function undo(session: SessionState): SessionState {
  const prev = session.past[session.past.length - 1];
  if (!prev) return withError(session, { code: 'INVALID_STATE', message: 'NOTHING TO UNDO' });
  return {
    game: prev,
    past: session.past.slice(0, -1),
    lastRecommendation: null,
    lastError: null,
    revision: session.revision + 1,
  };
}

export function newGame(session: SessionState, rules: GameRules = GAME_RULES): SessionState {
  return { ...createSession(rules), revision: session.revision + 1 };
}

export function clearError(session: SessionState): SessionState {
  return session.lastError ? { ...session, lastError: null } : session;
}

// ---------------------------------------------------------------------------
// Persistence (localStorage recovery). Lossless and compact: every undo
// snapshot's actionHistory is exactly game.actionHistory.slice(0, k), so it is
// stored once instead of once per snapshot (which grew quadratically).
// ---------------------------------------------------------------------------

export interface SerializedSession {
  readonly v: 1;
  readonly game: GameState;
  /** past[k] without its actionHistory (rebuilt on restore). */
  readonly past: readonly Omit<GameState, 'actionHistory'>[];
}

function stripHistory(g: GameState): Omit<GameState, 'actionHistory'> {
  const { actionHistory, ...rest } = g;
  void actionHistory;
  return rest;
}

export function serializeSession(session: SessionState): SerializedSession {
  return { v: 1, game: session.game, past: session.past.map(stripHistory) };
}

/** Rebuild a session from `serializeSession` output. Returns null for anything inconsistent. */
export function deserializeSession(data: unknown, rules: GameRules = GAME_RULES): SessionState | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Partial<SerializedSession>;
  if (d.v !== 1 || typeof d.game !== 'object' || d.game === null || !Array.isArray(d.past)) return null;
  const game = d.game as GameState;
  if (!Array.isArray(game.actionHistory) || game.actionHistory.length < d.past.length) return null;
  if (checkInvariants(game, rules).length > 0) return null;
  const past: GameState[] = [];
  for (let k = 0; k < d.past.length; k++) {
    const snap = d.past[k];
    if (typeof snap !== 'object' || snap === null) return null;
    const full: GameState = { ...(snap as Omit<GameState, 'actionHistory'>), actionHistory: game.actionHistory.slice(0, k) };
    if (full.cardsProcessed > game.cardsProcessed || checkInvariants(full, rules).length > 0) return null;
    past.push(full);
  }
  return { game, past, lastRecommendation: null, lastError: null, revision: 0 };
}
