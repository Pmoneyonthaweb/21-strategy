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

import { RANKS, type CardMove, type GameState, type Rank, type RecommendContext, type Recommendation } from '../types/game';
import { rankIndex } from './cards';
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
  /**
   * 21 Blitz: the NEXT card, when the player has looked at it (information, not physical state). The next card entered
   * is decided with it; entering a card consumes it (the marker never outlives the card it described).
   */
  readonly knownNext?: Rank | null;
  /** 21 Blitz: the undo recovery the last card was entered through (see enterCard's `recovery`), for the UI. */
  readonly lastRecovery?: UndoRecoveryApplied | null;
  /**
   * 21 Blitz: every placement of the last card busted and the game's one-step Undo could have done better. OFFERED,
   * never applied by itself: the board shows what the player did (the bust) until `acceptRecovery` is called.
   */
  readonly recoveryOffer?: UndoRecoveryOffer | null;
  /**
   * 21 Blitz ONE-STEP UNDO GUARD: the history depth (`past.length`) at which the game's Undo was last used, or null.
   * While `past.length` equals it, the player is standing on the position an Undo produced and no new placement has
   * been made since – a second consecutive Undo is refused (`undoSpent`). A new placement changes the depth and makes
   * Undo available again; the app's input correction (`undo`) moves along the history without touching the marker, so
   * correcting a typo made after a game Undo lands back on a spent position. Consecutive-Undo behaviour of the real
   * client is PROVISIONAL (BLITZ_CALIBRATION_CHECKLIST 'undo-consecutive'); the marker encodes the written model.
   */
  readonly undoSpentAt?: number | null;
}

/** What an undo recovery did: the previous card was undone and re-placed, then the current card was placed. */
export interface UndoRecoveryApplied {
  readonly undoneCard: Rank;
  readonly undoneMove: CardMove;
  readonly replaceMove: CardMove;
  readonly card: Rank;
}

/**
 * An undo recovery the player could perform in the game (three actions: UNDO the previous card, place it on
 * `replaceMove`, then place `card` on `thenMove`). `stillBusts`: the card busts even so – the recovery only keeps the
 * previous card on the board (the engine found that worth more than the time it costs).
 */
export interface UndoRecoveryOffer {
  /** The position the previous card was decided on (= session.past[length − 2] once the bust is on the board). */
  readonly before: GameState;
  readonly undoneCard: Rank;
  readonly undoneMove: CardMove;
  readonly replaceMove: CardMove;
  readonly card: Rank;
  readonly thenMove: CardMove;
  readonly stillBusts: boolean;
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
  /** 21 Blitz: the next card, when the player has looked at it (the recommendation is conditioned on it). Defaults to session.knownNext. */
  readonly knownNext?: Rank | null;
  /**
   * 21 Blitz UNDO RECOVERY. Called when the recommendation for `card` is a forced bust (every placement busts) and the
   * previous action was a reversible placement: returns where the previous card should go instead (knowing `card`
   * follows), or null to accept the bust. The session then undoes the previous card, re-places it and enters `card`.
   */
  readonly recovery?: (prevState: GameState, prevCard: Rank, prevMove: CardMove, rec: Recommendation) => CardMove | null;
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

  // the observed next card (if any) describes exactly this card: it is consumed here whatever happens next
  const knownNext = options.knownNext !== undefined ? options.knownNext : (session.knownNext ?? null);
  // the observed card must still be in the deck once the card in hand is removed (the same rank needs a second copy)
  const knownUsable = knownNext !== null && (game.remainingDeck[rankIndex(knownNext)] ?? 0) - (knownNext === card ? 1 : 0) > 0;
  const rec = recommend(game, card, { knownNext: knownUsable ? knownNext : null });

  // 21 Blitz: when every placement of the card busts, the game's one-step Undo may do better – undo the previous
  // placement, put that card elsewhere, then place this one. That is OFFERED, never applied by itself: the board
  // follows what the player actually did (the bust), and acceptRecovery rewrites it only when the player says they
  // performed the three actions in the game. (Until 2026-10-04 the rewrite was automatic: the app's board and the
  // real game silently diverged whenever the player had not been shown the steps.)
  let offer: UndoRecoveryOffer | null = null;
  if (options.recovery && rec.outcome.busts && rec.bustClass === 'locally_forced_bust') {
    const undoable = gameUndoTarget(session, rules);
    const replace = undoable ? options.recovery(undoable.before, undoable.card, undoable.move, rec) : null;
    if (undoable && replace) {
      const line = recoveryLine(undoable.before, undoable.card, replace, card, rec.decisionMs, recommend, options, rules);
      if (line) offer = { before: undoable.before, undoneCard: undoable.card, undoneMove: undoable.move, replaceMove: replace, card, thenMove: line.rec2.move, stillBusts: line.rec2.outcome.busts };
    }
  }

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
    knownNext: null,
    lastRecovery: null,
    recoveryOffer: offer,
    // a new placement: the history is one deeper than any spent-Undo position, so the game's Undo is available again
    undoSpentAt: session.undoSpentAt ?? null,
  };
}

/**
 * The undo-recovery line played out from `before` (the position the previous card was decided on): the previous card
 * re-placed as `replace`, then `card` where the engine then puts it. Null when the line cannot be played (a clear, the
 * end of the game, an invariant failure).
 */
function recoveryLine(
  before: GameState,
  undoneCard: Rank,
  replace: CardMove,
  card: Rank,
  decisionMs: number,
  recommend: Recommender,
  options: EnterCardOptions,
  rules: GameRules,
): { replaced: GameState; rec2: Recommendation; final: GameState } | null {
  const replaced = applyCard(
    before,
    undoneCard,
    replace,
    { recommendedMove: replace, reason: `Undo recovery: ${describeMove(replace)} before the ${card}`, decisionTimeMs: decisionMs, timestamp: options.now ?? Date.now() },
    rules,
  );
  if (!replaced.ok || replaced.state.gameOver) return null;
  const rec2 = recommend(replaced.state, card, { knownNext: null });
  const result2 = applyCard(
    replaced.state,
    card,
    rec2.move,
    { recommendedMove: rec2.move, reason: rec2.reasons[0] ?? describeMove(rec2.move), decisionTimeMs: decisionMs + rec2.decisionMs, timestamp: options.now ?? Date.now() },
    rules,
  );
  if (!result2.ok || (options.verify && invariantError(result2.state, rules))) return null;
  return { replaced: replaced.state, rec2, final: result2.state };
}

/**
 * 21 Blitz: the player performed the offered undo recovery in the game (UNDO the previous card, re-place it, place the
 * card). The last two actions are rewritten to match. Refused when the offer is stale (any other action since).
 */
export function acceptRecovery(session: SessionState, recommend: Recommender, options: EnterCardOptions = {}, rules: GameRules = GAME_RULES): SessionState {
  const offer = session.recoveryOffer;
  const last = lastCardAction(session);
  const before = session.past[session.past.length - 2];
  if (!offer || !last || last.record.incomingCard !== offer.card || before !== offer.before) {
    return withError(session, { code: 'INVALID_STATE', message: 'NO UNDO RECOVERY TO APPLY' });
  }
  const line = recoveryLine(offer.before, offer.undoneCard, offer.replaceMove, offer.card, last.record.decisionTimeMs ?? 0, recommend, options, rules);
  if (!line) return withError(session, { code: 'INVALID_STATE', message: 'THE UNDO RECOVERY CAN NO LONGER BE PLAYED' });
  return {
    game: line.final,
    past: [...session.past.slice(0, -2), offer.before, line.replaced],
    lastRecommendation: { ...line.rec2, reasons: [`UNDO the ${offer.undoneCard} (was ${describeMove(offer.undoneMove)}) → ${describeMove(offer.replaceMove)} · then ${describeMove(line.rec2.move)}`, ...line.rec2.reasons] },
    lastError: null,
    revision: session.revision + 1,
    knownNext: null,
    lastRecovery: { undoneCard: offer.undoneCard, undoneMove: offer.undoneMove, replaceMove: offer.replaceMove, card: offer.card },
    recoveryOffer: null,
    // the recovery's own Undo landed on `offer.before` (depth past.length − 2); the re-placement and the card are new
    // placements on top of it, so the latest placement can be undone again – but a correction back to `before` cannot
    undoSpentAt: session.past.length - 2,
  };
}

/** 21 Blitz: record (or clear) the observed next card. Information only – the board does not change. */
export function setKnownNext(session: SessionState, card: Rank | null, rules: GameRules = GAME_RULES): SessionState {
  if (card !== null) {
    if (!rules.blitz) return withError(session, { code: 'INVALID_STATE', message: 'THIS GAME HAS NO NEXT-CARD PEEK' });
    if (session.game.gameOver) return withError(session, { code: 'GAME_OVER', message: 'GAME OVER' });
    if (!isRankAvailable(session.game, card)) return withError(session, { code: 'RANK_EXHAUSTED', message: rankExhaustedMessage(card) });
  }
  return { ...session, knownNext: card, lastError: null, revision: session.revision + 1 };
}

/**
 * 21 Blitz: the previous action, when the client's one-step Undo could still take it back – the latest action, a plain
 * placement that neither cleared nor busted (rules.blitz.undo), and the game not over. Null otherwise.
 */
export function gameUndoTarget(session: SessionState, rules: GameRules = GAME_RULES): { before: GameState; card: Rank; move: CardMove } | null {
  const bz = rules.blitz;
  if (!bz || bz.undo.depth < 1) return null;
  if (undoSpent(session)) return null; // one step: the position on screen was produced by an Undo and nothing was placed since
  const last = lastCardAction(session);
  if (!last) return null;
  const { record, before } = last;
  if (record.actualMove.type === 'HOLD' || !record.incomingCard) return null;
  if (session.game.gameOver && !bz.undo.afterTerminal) return null;
  const cleared = record.events.some((e) => e.type === 'SCORE');
  const busted = record.events.some((e) => e.type === 'BUST');
  if (cleared && !bz.undo.afterClear) return null;
  if (busted && !bz.undo.afterBust) return null;
  return { before, card: record.incomingCard, move: record.actualMove };
}

/**
 * 21 Blitz IN-GAME UNDO (key Z): the player pressed Undo in the game. Physically the same restoration as the app's
 * input correction, but only when the client allows it (gameUndoTarget) and the observed next card is KEPT – the player
 * still knows it. The undone card is remembered as the next card to enter (it is still the card in hand).
 */
export function gameUndo(session: SessionState, rules: GameRules = GAME_RULES): SessionState {
  if (rules.blitz && undoSpent(session)) {
    return withError(session, { code: 'INVALID_STATE', message: 'UNDO ALREADY USED – place a card before undoing again (one step)' });
  }
  const target = gameUndoTarget(session, rules);
  if (!target) return withError(session, { code: 'INVALID_STATE', message: rules.blitz ? 'THE GAME CANNOT UNDO THAT (only the latest plain placement)' : 'THIS GAME HAS NO UNDO' });
  // The observed next card describes the card after the one in hand. The undone card is back in hand, so the
  // observation still holds – provided the restored deck can still deliver it after the card in hand (a second copy
  // when both have the same rank). Anything else would be stale information: drop it rather than advise on it.
  const known = session.knownNext ?? null;
  const knownStillValid = known !== null && (target.before.remainingDeck[rankIndex(known)] ?? 0) - (known === target.card ? 1 : 0) > 0;
  return {
    game: target.before,
    past: session.past.slice(0, -1),
    lastRecommendation: null,
    lastError: null,
    revision: session.revision + 1,
    knownNext: knownStillValid ? known : null,
    lastRecovery: null,
    recoveryOffer: null,
    undoSpentAt: session.past.length - 1,
  };
}

/** 21 Blitz: true while the position on screen was produced by the game's Undo and nothing has been placed since. */
export function undoSpent(session: SessionState): boolean {
  return session.undoSpentAt !== undefined && session.undoSpentAt !== null && session.undoSpentAt === session.past.length;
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
    recoveryOffer: null,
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
    undoSpentAt: session.undoSpentAt ?? null,
  };
}

/**
 * Restore the COMPLETE previous game state (the app's INPUT CORRECTION: the entry was a typo, the real game never had
 * it). Not a game action: the one-step Undo marker is left where it is, so correcting back onto a position that the
 * game's Undo produced finds it still spent.
 */
export function undo(session: SessionState): SessionState {
  const prev = session.past[session.past.length - 1];
  if (!prev) return withError(session, { code: 'INVALID_STATE', message: 'NOTHING TO UNDO' });
  return {
    game: prev,
    past: session.past.slice(0, -1),
    lastRecommendation: null,
    lastError: null,
    revision: session.revision + 1,
    knownNext: null,
    lastRecovery: null,
    recoveryOffer: null,
    undoSpentAt: session.undoSpentAt ?? null,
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
  /** 21 Blitz: the observed next card (absent / null when unknown). */
  readonly knownNext?: Rank | null;
  /** 21 Blitz: the one-step Undo marker (absent in sessions saved before 2026-10-12 = Undo available). */
  readonly undoSpentAt?: number | null;
}

function stripHistory(g: GameState): Omit<GameState, 'actionHistory'> {
  const { actionHistory, ...rest } = g;
  void actionHistory;
  return rest;
}

export function serializeSession(session: SessionState): SerializedSession {
  return { v: 1, game: session.game, past: session.past.map(stripHistory), knownNext: session.knownNext ?? null, undoSpentAt: session.undoSpentAt ?? null };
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
  const knownNext = typeof d.knownNext === 'string' && (RANKS as readonly string[]).includes(d.knownNext) && isRankAvailable(game, d.knownNext) ? d.knownNext : null;
  // the one-step Undo marker: a history depth within this session (older saves have none → Undo available)
  const undoSpentAt = typeof d.undoSpentAt === 'number' && Number.isInteger(d.undoSpentAt) && d.undoSpentAt >= 0 && d.undoSpentAt <= past.length ? d.undoSpentAt : null;
  return { game, past, lastRecommendation: null, lastError: null, revision: 0, knownNext, lastRecovery: null, recoveryOffer: null, undoSpentAt };
}
