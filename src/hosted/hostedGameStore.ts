/**
 * THE HOSTED GAME STORE. Same shape as the local store (hooks/gameStore.ts) for the components, but the
 * recommendation comes from the server: entering a card marks the input "pending", POSTs the position, and applies
 * the answer through the SAME pure session functions (engine/session.ts) – if, and only if, the board is still the
 * one the request was made for. Every change of the board or the context (undo, correction, new game, engine
 * switch, Blitz undo / next card) bumps a generation counter; an answer for an older generation is dropped.
 *
 * Persistence: the session is cached in localStorage under the ACCOUNT's key for reload recovery; the game record
 * goes to the server through HostedHistoryRecorder. Signing out clears the account's caches.
 */
import { useSyncExternalStore } from 'react';
import type { CardMove, GameEvent, GameState, Rank, Recommendation } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import { BLITZ_RULES } from '../config/blitzRules';
import { rankIndex } from '../engine/cards';
import { applyCard, applyStandaloneHold, checkInvariants, createInitialState, describeMove, isRankAvailable, rankExhaustedMessage } from '../engine/gameEngine';
import {
  acceptRecovery,
  clearError,
  correctLastCard,
  correctionForTap,
  createSession,
  deserializeSession,
  enterCard,
  gameUndo,
  gameUndoTarget,
  holdColumn,
  lastCardAction,
  newGame,
  serializeSession,
  setKnownNext,
  undo,
  type Recommender,
  type SessionState,
} from '../engine/session';
import type { EngineInfo, GameKind, GameStateDto, RecommendRequest, RecommendResponse } from '../../shared/api';
import { normaliseReplay, type ReplayRecord, type ReplaySource } from '../replay/schema';
import { api, ApiError, randomId } from './api';
import { HostedHistoryRecorder, type HistoryStatus } from './hostedHistory';

export interface GameFeatures {
  readonly holds: boolean;
  readonly wild: boolean;
  readonly nextCard: boolean;
  readonly gameUndo: boolean;
}

export interface GameKindInfo {
  readonly kind: GameKind;
  readonly label: string;
  readonly rules: GameRules;
  readonly features: GameFeatures;
  readonly tenLabel: string;
}

export const GAME_KINDS: Readonly<Record<GameKind, GameKindInfo>> = {
  triumph: { kind: 'triumph', label: 'TRIUMPH 21', rules: GAME_RULES, features: { holds: true, wild: false, nextCard: false, gameUndo: false }, tenLabel: '10 / J / Q / K' },
  blitz: { kind: 'blitz', label: '21 BLITZ', rules: BLITZ_RULES, features: { holds: false, wild: true, nextCard: true, gameUndo: true }, tenLabel: '10 / Q / K / red J' },
};

export interface Flash {
  readonly kind: 'score' | 'bust' | 'hold' | 'perfect';
  readonly column: number | null;
  readonly text: string;
  readonly key: number;
}

export interface PendingInput {
  readonly card: Rank;
  readonly requestId: string;
  readonly startedAt: number;
}

export interface HostedSnapshot {
  readonly ready: boolean;
  readonly session: SessionState;
  readonly kindInfo: GameKindInfo;
  readonly engine: EngineInfo | null;
  readonly engines: readonly EngineInfo[];
  readonly holdMode: boolean;
  readonly nextCardMode: boolean;
  readonly pending: PendingInput | null;
  readonly flashes: readonly Flash[];
  readonly error: { readonly message: string; readonly key: number } | null;
  /** Last round-trip time of a recommendation (ms), for a compact status line. */
  readonly lastLatencyMs: number | null;
}

const POINTER_GUARD_MS = 35;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function eventsToFlashes(events: readonly GameEvent[], key: number): Flash[] {
  const out: Flash[] = [];
  for (const e of events) {
    if (e.type === 'SCORE') out.push({ kind: 'score', column: e.column, text: `+${(e.points + e.streakBonus).toLocaleString('en-US')}`, key });
    else if (e.type === 'BUST') out.push({ kind: 'bust', column: e.column, text: 'BUST', key });
    else if (e.type === 'HOLD') out.push({ kind: 'hold', column: e.column, text: 'HELD', key });
    else if (e.type === 'PERFECT_BONUS') out.push({ kind: 'perfect', column: null, text: `PERFECT +${e.points.toLocaleString('en-US')}`, key });
    else if (e.type === 'NO_BUST_BONUS') out.push({ kind: 'perfect', column: null, text: `NO BUSTS +${e.points.toLocaleString('en-US')}`, key });
  }
  return out;
}

export function toDto(g: GameState): GameStateDto {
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

/** A Recommendation the session functions can apply, from the server's reduced answer. */
export function recommendationFrom(res: Pick<RecommendResponse, 'action' | 'column' | 'holdColumn' | 'busts'>, card: Rank, decisionMs: number, knownNext: Rank | null): Recommendation {
  const move: CardMove = res.action === 'HOLD_AND_PLAY' && res.holdColumn !== null ? { type: 'HOLD_AND_PLAY', holdColumn: res.holdColumn, column: res.column } : { type: 'PLAY', column: res.column };
  return {
    action: res.busts ? 'BUST_ACCEPTED' : move.type === 'HOLD_AND_PLAY' ? 'HOLD_AND_PLAY' : 'PLAY',
    move,
    columnIndex: move.column,
    holdColumnIndex: move.type === 'HOLD_AND_PLAY' ? move.holdColumn : null,
    incomingCard: card,
    value: 0,
    confidence: 0,
    alternatives: [],
    reasons: [describeMove(move)],
    outcome: { points: 0, streakBonus: 0, scores: [], busts: res.busts, usesHold: move.type === 'HOLD_AND_PLAY', clearsColumn: false, gameOver: false },
    engine: 'v2',
    depth: 0,
    decisionMs,
    fellBack: false,
    bustClass: res.busts ? 'locally_forced_bust' : null,
    knownNext,
  };
}

/** Rebuild a session from a saved record by replaying its moves through the rules engine. Null if it does not replay. */
export function sessionFromRecord(record: ReplayRecord, rules: GameRules): SessionState | null {
  let game = createInitialState(rules);
  const past: GameState[] = [];
  for (const m of record.moves) {
    past.push(game);
    if (m.kind === 'HOLD') {
      if (m.actualMove.type !== 'HOLD') return null;
      const r = applyStandaloneHold(game, m.actualMove.column, { timestamp: m.timestamp }, rules);
      if (!r.ok) return null;
      game = r.state;
      continue;
    }
    if (!m.incomingCard || m.actualMove.type === 'HOLD') return null;
    const r = applyCard(game, m.incomingCard, m.actualMove, { recommendedMove: m.recommendedMove, reason: m.reason, decisionTimeMs: m.decisionTimeMs, timestamp: m.timestamp }, rules);
    if (!r.ok) return null;
    game = r.state;
  }
  if (checkInvariants(game, rules).length > 0) return null;
  return { game, past, lastRecommendation: null, lastError: null, revision: 0, knownNext: null, lastRecovery: null, recoveryOffer: null };
}

interface LocalCache {
  readonly v: 1;
  readonly gameId: string | null;
  readonly revision: number;
  readonly session: ReturnType<typeof serializeSession>;
  readonly journal: ReplayRecord['journal'];
  readonly decisions: ReplayRecord['decisions'];
  readonly startedAt: number | null;
  readonly source: ReplaySource;
}

const EMPTY_SNAPSHOT = (kind: GameKindInfo): HostedSnapshot => ({
  ready: false,
  session: createSession(kind.rules),
  kindInfo: kind,
  engine: null,
  engines: [],
  holdMode: false,
  nextCardMode: false,
  pending: null,
  flashes: [],
  error: null,
  lastLatencyMs: null,
});

export class HostedGameStore {
  private snap: HostedSnapshot = EMPTY_SNAPSHOT(GAME_KINDS.triumph);
  private readonly listeners = new Set<() => void>();
  private accountId: string | null = null;
  private lastPointerAt = -Infinity;
  private generation = 0;
  private persistPending = false;
  private historyRecorder: HostedHistoryRecorder | null = null;
  private readonly historyListeners = new Set<() => void>();
  private historyStatus: HistoryStatus = { phase: 'idle', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: null };
  private unsubscribeHistory: (() => void) | null = null;
  private configuring = 0;

  readonly getSnapshot = (): HostedSnapshot => this.snap;
  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  readonly getHistoryStatus = (): HistoryStatus => this.historyStatus;
  readonly subscribeHistory = (l: () => void): (() => void) => {
    this.historyListeners.add(l);
    return () => this.historyListeners.delete(l);
  };

  get history(): HostedHistoryRecorder | null {
    return this.historyRecorder;
  }

  private get rules(): GameRules {
    return this.snap.kindInfo.rules;
  }

  private publish(next: HostedSnapshot): void {
    this.snap = next;
    this.listeners.forEach((l) => l());
    this.schedulePersist();
  }

  private bump(): void {
    this.generation++;
  }

  // ---- account lifecycle ------------------------------------------------------------------------------

  /** Sign-in (or a refreshed /me): choose the engine and restore the account's game. */
  async configure(accountId: string, engines: readonly EngineInfo[]): Promise<void> {
    const token = ++this.configuring;
    if (this.accountId !== accountId) {
      this.teardown();
      this.accountId = accountId;
    }
    const preferred = this.readPreferredEngine(accountId);
    const engine = engines.find((e) => e.id === preferred) ?? engines.find((e) => e.game === 'triumph') ?? engines[0] ?? null;
    const kind = GAME_KINDS[engine?.game ?? 'triumph'];
    const sameGame = this.snap.ready && this.snap.kindInfo.kind === kind.kind && this.accountId === accountId;
    if (sameGame) {
      // engines may have changed (the owner edited the grants): keep the board, re-point the engine
      this.publish({ ...this.snap, engines, engine });
      this.historyRecorder?.setEngine(engine);
      return;
    }
    await this.loadGame(accountId, kind, engine, engines, token);
  }

  private async loadGame(accountId: string, kind: GameKindInfo, engine: EngineInfo | null, engines: readonly EngineInfo[], token: number): Promise<void> {
    this.bump();
    this.historyRecorder?.dispose();
    this.unsubscribeHistory?.();
    const recorder = new HostedHistoryRecorder({ accountId, kind: kind.kind, rules: kind.rules, engine });
    this.historyRecorder = recorder;
    this.unsubscribeHistory = recorder.subscribe(() => {
      this.historyStatus = recorder.getStatus();
      this.historyListeners.forEach((l) => l());
    });
    this.historyStatus = recorder.getStatus();
    this.publish({ ...EMPTY_SNAPSHOT(kind), engine, engines, ready: false });

    const local = this.readLocal(accountId, kind.kind);
    let serverRecord: ReplayRecord | null = null;
    let serverRevision = 0;
    try {
      const r = await api.get<{ game: ({ revision: number; record: unknown } & Record<string, unknown>) | null }>(`/api/games/active?kind=${kind.kind}`);
      if (r.game) {
        serverRecord = normaliseReplay(r.game.record);
        serverRevision = r.game.revision;
      }
    } catch {
      serverRecord = null;
    }
    if (token !== this.configuring) return;

    let session: SessionState | null = null;
    if (local && (!serverRecord || local.gameId !== serverRecord.gameId || local.revision >= serverRevision)) {
      session = deserializeSession(local.session, kind.rules);
      if (session && local.gameId) recorder.adopt(session.game, local.gameId, local.revision, local.journal, local.decisions, local.startedAt, local.source);
    }
    if (!session && serverRecord) {
      session = sessionFromRecord(serverRecord, kind.rules);
      if (session) recorder.adopt(session.game, serverRecord.gameId, serverRevision, serverRecord.journal, serverRecord.decisions, serverRecord.startedAt, serverRecord.source === 'imported' ? 'unknown' : serverRecord.source);
    }
    this.publish({ ...this.snap, session: session ?? createSession(kind.rules), ready: true });
  }

  /** Sign-out: flush, stop, and forget this account's caches. */
  signOut(): void {
    const accountId = this.accountId;
    this.flushPersist();
    this.historyRecorder?.saveNow();
    this.teardown();
    if (accountId) this.clearLocal(accountId);
    this.accountId = null;
    this.publish(EMPTY_SNAPSHOT(GAME_KINDS.triumph));
  }

  private teardown(): void {
    this.bump();
    this.historyRecorder?.dispose();
    this.unsubscribeHistory?.();
    this.historyRecorder = null;
    this.unsubscribeHistory = null;
  }

  /** Engine tabs. Switching within one game keeps the board; switching to another game loads that game's session. */
  async selectEngine(id: EngineInfo['id']): Promise<void> {
    const engine = this.snap.engines.find((e) => e.id === id);
    if (!engine || !this.accountId || engine.id === this.snap.engine?.id) return;
    this.writePreferredEngine(this.accountId, engine.id);
    if (engine.game === this.snap.kindInfo.kind) {
      this.bump();
      this.publish({ ...this.snap, engine, pending: null, holdMode: false, nextCardMode: false, error: null });
      this.historyRecorder?.setEngine(engine);
      return;
    }
    this.flushPersist();
    this.historyRecorder?.saveNow();
    await this.loadGame(this.accountId, GAME_KINDS[engine.game], engine, this.snap.engines, ++this.configuring);
  }

  // ---- input ------------------------------------------------------------------------------------------

  private setError(message: string): void {
    this.publish({ ...this.snap, error: { message, key: (this.snap.error?.key ?? 0) + 1 } });
  }

  dismissError(): void {
    if (this.snap.error) this.publish({ ...this.snap, error: null });
  }

  enterCard(rank: Rank, source: 'pointer' | 'key' = 'key'): void {
    const t0 = now();
    if (source === 'pointer') {
      if (t0 - this.lastPointerAt < POINTER_GUARD_MS) return;
      this.lastPointerAt = t0;
    }
    if (!this.snap.ready || !this.accountId) return;
    const { session, engine } = this.snap;
    if (this.snap.pending) return; // the previous card is still being answered
    if (!engine) return this.setError('NO ENGINE AVAILABLE');
    if (this.snap.nextCardMode) {
      const observed = setKnownNext(session, rank, this.rules);
      if (observed.lastError) return this.publish({ ...this.snap, session: clearError(observed), nextCardMode: false, error: { message: observed.lastError.message, key: (this.snap.error?.key ?? 0) + 1 } });
      this.bump();
      this.publish({ ...this.snap, session: observed, nextCardMode: false, error: null });
      this.historyRecorder?.noteObservedNext(observed.game, rank);
      return;
    }
    if (session.game.gameOver) return this.setError('GAME OVER – tap NEW GAME or UNDO');
    if (!isRankAvailable(session.game, rank)) return this.setError(rankExhaustedMessage(rank));

    const gen = this.generation;
    const requestId = randomId('r_');
    const gameId = this.historyRecorder?.activeId() ?? 'g_pending00';
    const knownNext = session.knownNext ?? null;
    const knownUsable = knownNext !== null && (session.game.remainingDeck[rankIndex(knownNext)] ?? 0) - (knownNext === rank ? 1 : 0) > 0;
    const undoable = this.snap.kindInfo.features.gameUndo ? gameUndoTarget(session, this.rules) : null;
    const body: RecommendRequest = {
      engine: engine.id,
      requestId,
      gameId,
      revision: gen,
      card: rank,
      knownNext: knownUsable ? knownNext : null,
      state: toDto(session.game),
      recovery: undoable ? { prevState: toDto(undoable.before), prevCard: undoable.card, prevMove: undoable.move } : null,
    };
    this.publish({ ...this.snap, pending: { card: rank, requestId, startedAt: t0 }, holdMode: false, error: null });

    void api.post<RecommendResponse>('/api/engine/recommend', body, { timeoutMs: 12_000 }).then(
      (res) => this.applyAnswer(res, rank, gen, requestId, t0),
      (error: unknown) => {
        if (gen !== this.generation || this.snap.pending?.requestId !== requestId) return;
        const e = error instanceof ApiError ? error : null;
        const message =
          e?.code === 'ENGINE_FORBIDDEN'
            ? 'THIS ENGINE IS NOT AVAILABLE TO YOUR ACCOUNT'
            : e?.code === 'ENGINE_UNAVAILABLE'
              ? 'ENGINE UNAVAILABLE · TRY AGAIN'
              : e?.code === 'ENGINE_BUSY'
                ? 'ENGINE BUSY · TRY AGAIN IN A MOMENT'
                : e?.code === 'ENGINE_TIMEOUT' || e?.code === 'TIMEOUT'
                  ? 'NO ANSWER IN TIME · TAP THE CARD AGAIN'
                  : e?.code === 'NETWORK'
                    ? 'CONNECTION ERROR · CARD NOT ENTERED'
                    : e?.code === 'ACCESS_EXPIRED'
                      ? 'YOUR ACCESS HAS EXPIRED'
                      : e?.code === 'INVALID_REQUEST'
                        ? 'THE SERVER REJECTED THIS POSITION'
                        : 'ENGINE ERROR · CARD NOT ENTERED';
        this.publish({ ...this.snap, pending: null, error: { message, key: (this.snap.error?.key ?? 0) + 1 } });
      },
    );
  }

  private applyAnswer(res: RecommendResponse, rank: Rank, gen: number, requestId: string, t0: number): void {
    // Dropped unless the board is exactly the one this answer was computed for.
    if (gen !== this.generation || this.snap.pending?.requestId !== requestId || res.requestId !== requestId) return;
    const session = this.snap.session;
    const latency = now() - t0;
    const rec1 = recommendationFrom(res, rank, latency, session.knownNext ?? null);
    let calls = 0;
    const recommender: Recommender = () => {
      calls++;
      if (calls === 1) return rec1;
      // the second call happens only inside the undo-recovery line: the engine's answer for the re-placed board
      if (res.recovery) return recommendationFrom({ action: res.recovery.thenMove.type === 'HOLD_AND_PLAY' ? 'HOLD_AND_PLAY' : 'PLAY', column: res.recovery.thenMove.column, holdColumn: res.recovery.thenMove.type === 'HOLD_AND_PLAY' ? res.recovery.thenMove.holdColumn : null, busts: res.recovery.stillBusts }, rank, latency, null);
      return rec1;
    };
    let next: SessionState;
    try {
      next = enterCard(session, rank, recommender, { verify: true, recovery: res.recovery ? () => res.recovery!.replaceMove : undefined }, this.rules);
    } catch (error) {
      console.error('[52] the answer could not be applied', error);
      this.publish({ ...this.snap, pending: null, error: { message: 'ENGINE ERROR – CARD NOT ENTERED · TRY AGAIN', key: (this.snap.error?.key ?? 0) + 1 } });
      return;
    }
    if (next.lastError) {
      this.publish({ ...this.snap, pending: null, session: clearError(next), error: { message: next.lastError.message, key: (this.snap.error?.key ?? 0) + 1 }, holdMode: false });
      return;
    }
    const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
    this.bump();
    this.publish({ ...this.snap, session: next, pending: null, holdMode: false, error: null, flashes: eventsToFlashes(events, next.revision), lastLatencyMs: latency });
    this.historyRecorder?.noteCard(next.game, next.lastRecommendation, rank);
  }

  tapColumn(column: number, source: 'pointer' | 'key' = 'key'): void {
    const t0 = now();
    if (source === 'pointer') {
      if (t0 - this.lastPointerAt < POINTER_GUARD_MS) return;
      this.lastPointerAt = t0;
    }
    if (this.snap.pending || !this.snap.ready) return;
    const { session, holdMode } = this.snap;
    if (holdMode) {
      const next = holdColumn(session, column, {}, this.rules);
      if (next.lastError) return this.publish({ ...this.snap, holdMode: false, error: { message: next.lastError.message, key: (this.snap.error?.key ?? 0) + 1 } });
      const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
      this.bump();
      this.publish({ ...this.snap, session: next, holdMode: false, error: null, flashes: eventsToFlashes(events, next.revision) });
      this.historyRecorder?.noteHold(next.game);
      return;
    }
    if (!lastCardAction(session)) return this.setError(session.game.cardsProcessed === 0 ? 'ENTER A CARD FIRST' : 'NOTHING TO MOVE');
    const move = correctionForTap(session, column);
    if (move) this.applyCorrection(move);
  }

  playedWithoutHold(): void {
    const last = lastCardAction(this.snap.session);
    if (!last || last.record.actualMove.type !== 'HOLD_AND_PLAY') return;
    this.applyCorrection({ type: 'PLAY', column: last.record.actualMove.column });
  }

  private applyCorrection(move: CardMove): void {
    const next = correctLastCard(this.snap.session, move, { verify: true }, this.rules);
    if (next.lastError) return this.setError(next.lastError.message);
    const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
    this.bump();
    this.publish({ ...this.snap, session: next, holdMode: false, error: null, flashes: eventsToFlashes(events, next.revision) });
    this.historyRecorder?.noteCorrection(next.game, move);
  }

  toggleHoldMode(): void {
    const { session, holdMode } = this.snap;
    if (this.snap.pending) return;
    if (!holdMode) {
      if (!this.snap.kindInfo.features.holds) return this.setError('THIS GAME HAS NO HOLD');
      if (session.game.gameOver) return this.setError('GAME OVER');
      if (session.game.holdsRemaining <= 0) return this.setError('NO HOLDS REMAINING');
      if (session.game.columns.every((c) => c.length === 0)) return this.setError('NOTHING TO HOLD');
    }
    this.publish({ ...this.snap, holdMode: !holdMode, error: null });
  }

  cancelModes(): void {
    if (this.snap.holdMode || this.snap.nextCardMode || this.snap.error) this.publish({ ...this.snap, holdMode: false, nextCardMode: false, error: null });
  }

  undo(): void {
    if (this.snap.pending) {
      // the card has not been entered yet: cancelling the request IS the undo
      this.bump();
      this.publish({ ...this.snap, pending: null, error: null });
      return;
    }
    const next = undo(this.snap.session);
    if (next.lastError) return this.setError(next.lastError.message);
    this.bump();
    this.publish({ ...this.snap, session: next, holdMode: false, nextCardMode: false, error: null, flashes: [] });
    this.historyRecorder?.noteUndo(next.game);
  }

  toggleNextCardMode(): void {
    if (!this.snap.kindInfo.features.nextCard) return this.setError('THIS GAME HAS NO NEXT-CARD PEEK');
    if (this.snap.pending) return;
    const { session, nextCardMode } = this.snap;
    if (!nextCardMode) {
      if (session.game.gameOver) return this.setError('GAME OVER');
      if (session.knownNext) {
        const cleared = setKnownNext(session, null, this.rules);
        this.bump();
        this.publish({ ...this.snap, session: cleared, nextCardMode: false, error: null });
        this.historyRecorder?.noteObservedNext(cleared.game, null);
        return;
      }
    }
    this.publish({ ...this.snap, nextCardMode: !nextCardMode, holdMode: false, error: null });
  }

  gameUndo(): void {
    if (!this.snap.kindInfo.features.gameUndo) return this.setError('THIS GAME HAS NO UNDO · use ⌫ to correct an input');
    if (this.snap.pending) return;
    const next = gameUndo(this.snap.session, this.rules);
    if (next.lastError) return this.setError(next.lastError.message);
    this.bump();
    this.publish({ ...this.snap, session: next, holdMode: false, nextCardMode: false, error: null, flashes: [] });
    this.historyRecorder?.noteGameUndo(next.game);
  }

  /** Blitz: the player performed the offered undo recovery in the game. The answer for the re-placed board was part of the offer. */
  acceptRecovery(): void {
    const session = this.snap.session;
    const offer = session.recoveryOffer;
    if (!offer || this.snap.pending) return;
    const afterPrev = session.past[session.past.length - 1] ?? session.game;
    const rec2 = recommendationFrom({ action: offer.thenMove.type === 'HOLD_AND_PLAY' ? 'HOLD_AND_PLAY' : 'PLAY', column: offer.thenMove.column, holdColumn: offer.thenMove.type === 'HOLD_AND_PLAY' ? offer.thenMove.holdColumn : null, busts: offer.stillBusts }, offer.card, 0, null);
    let next: SessionState;
    try {
      next = acceptRecovery(session, () => rec2, { verify: true }, this.rules);
    } catch {
      return this.setError('THE RECOVERY COULD NOT BE APPLIED');
    }
    if (next.lastError) return this.setError(next.lastError.message);
    const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
    this.bump();
    this.publish({ ...this.snap, session: next, holdMode: false, nextCardMode: false, error: null, flashes: eventsToFlashes(events, next.revision) });
    const h = this.historyRecorder;
    if (h) {
      h.noteGameUndo(afterPrev);
      h.noteGameUndo(offer.before);
      h.noteCorrection(next.past[next.past.length - 1] ?? next.game, offer.replaceMove);
      h.noteCard(next.game, next.lastRecommendation, offer.card);
    }
  }

  canGameUndo(): boolean {
    return this.snap.kindInfo.features.gameUndo && gameUndoTarget(this.snap.session, this.rules) !== null;
  }

  newGame(): void {
    if (!this.snap.ready) return;
    this.historyRecorder?.startNewGame(this.snap.session.game, 'real');
    this.bump();
    this.publish({ ...this.snap, session: newGame(this.snap.session, this.rules), pending: null, holdMode: false, nextCardMode: false, error: null, flashes: [] });
  }

  // ---- local cache (account-scoped) -------------------------------------------------------------------

  private localKey(accountId: string, kind: GameKind): string {
    return `sp.session.${accountId}.${kind}`;
  }

  private schedulePersist(): void {
    if (this.persistPending || !storage() || !this.accountId || !this.snap.ready) return;
    this.persistPending = true;
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => this.flushPersist(), { timeout: 800 });
    else setTimeout(() => this.flushPersist(), 150);
  }

  flushPersist(): void {
    const s = storage();
    if (!this.persistPending || !s || !this.accountId || !this.snap.ready) {
      this.persistPending = false;
      return;
    }
    this.persistPending = false;
    const h = this.historyRecorder;
    const snapshot = h?.journalSnapshot();
    const cache: LocalCache = {
      v: 1,
      gameId: h?.activeId() ?? null,
      revision: h?.activeRevision() ?? 0,
      session: serializeSession(this.snap.session),
      journal: snapshot?.journal ?? [],
      decisions: snapshot?.decisions ?? [],
      startedAt: snapshot?.startedAt ?? null,
      source: snapshot?.source ?? 'real',
    };
    try {
      s.setItem(this.localKey(this.accountId, this.snap.kindInfo.kind), JSON.stringify(cache));
    } catch {
      /* storage unavailable: the server copy is the source of truth anyway */
    }
  }

  private readLocal(accountId: string, kind: GameKind): LocalCache | null {
    try {
      const raw = storage()?.getItem(this.localKey(accountId, kind)) ?? null;
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<LocalCache>;
      if (parsed.v !== 1 || !parsed.session) return null;
      return { v: 1, gameId: parsed.gameId ?? null, revision: parsed.revision ?? 0, session: parsed.session, journal: parsed.journal ?? [], decisions: parsed.decisions ?? [], startedAt: parsed.startedAt ?? null, source: parsed.source ?? 'unknown' };
    } catch {
      return null;
    }
  }

  private clearLocal(accountId: string): void {
    const s = storage();
    if (!s) return;
    try {
      for (const kind of Object.keys(GAME_KINDS)) s.removeItem(this.localKey(accountId, kind as GameKind));
      s.removeItem(`sp.engine.${accountId}`);
    } catch {
      /* ignore */
    }
  }

  private readPreferredEngine(accountId: string): string | null {
    try {
      return storage()?.getItem(`sp.engine.${accountId}`) ?? null;
    } catch {
      return null;
    }
  }

  private writePreferredEngine(accountId: string, id: string): void {
    try {
      storage()?.setItem(`sp.engine.${accountId}`, id);
    } catch {
      /* ignore */
    }
  }
}

export const hostedStore = new HostedGameStore();

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hostedStore.flushPersist();
      hostedStore.history?.saveNow();
    }
  });
}

export function useHostedGame(): HostedSnapshot {
  return useSyncExternalStore(hostedStore.subscribe, hostedStore.getSnapshot, hostedStore.getSnapshot);
}

export function useHostedHistoryStatus(): HistoryStatus {
  return useSyncExternalStore(hostedStore.subscribeHistory, hostedStore.getHistoryStatus, hostedStore.getHistoryStatus);
}
