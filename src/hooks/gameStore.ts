/**
 * The app's single game store. Handlers call these methods SYNCHRONOUSLY on
 * input (pointerdown / keydown): the strategy runs, the move is applied and
 * the new snapshot is published in the same event – no effects, no async,
 * no stale closures, so two very fast inputs can never see the same state.
 *
 * React subscribes via useSyncExternalStore; the store holds no strategy logic
 * (it calls recommendMove) and no rule logic (it calls the session functions).
 */
import { useSyncExternalStore } from 'react';
import type { GameEvent, GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { optimalModel } from '../config/optimalEngine';
import { createOptimalRecommender, setPrecomputedLookup } from '../engine/optimalRecommender';
import { DEFAULT_LIVE_SEARCH, OPTIMAL_LIVE_SEARCH } from '../engine/strategyEngineV2';
import { PonderClient } from './ponderClient';
import { ponderEndgame } from '../engine/strategyEngineV2Live';
import {
  clearError,
  correctLastCard,
  correctionForTap,
  createSession,
  deserializeSession,
  enterCard,
  holdColumn,
  lastCardAction,
  newGame,
  serializeSession,
  undo,
  type Recommender,
  type SessionState,
} from '../engine/session';
import type { CardMove } from '../types/game';
import { cosmeticFace, createRng, shuffledDeck } from '../engine/cards';
import { settingsStore } from './settingsStore';
import { feedback } from './feedback';
import { HistoryRecorder, type HistoryStatus } from '../replay/historyService';

export interface PerfStats {
  readonly lastMs: number;
  readonly avgMs: number;
  readonly worstMs: number;
  readonly count: number;
  readonly totalMs: number;
  readonly lastDepth: number;
  readonly fellBackCount: number;
  /** Cards on which the search engine threw and the built-in fast fallback answered instead (should stay 0). */
  readonly engineErrors: number;
  /** Decisions answered from the background pre-search (no search on the input path). */
  readonly ponderHits: number;
  /** Input event → next painted frame (ms), measured with rAF. */
  readonly lastFrameMs: number;
}

export interface PracticeState {
  readonly order: readonly Rank[];
  readonly faces: readonly { face: string; suit: string; red: boolean }[];
  readonly seed: number;
  readonly mode: 'tap' | 'auto';
  readonly autoMs: number;
}

export interface TimerState {
  readonly running: boolean;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly startCards: number;
  readonly startHistoryLen: number;
}

export interface TimerSummary {
  readonly cardsProcessed: number;
  readonly avgInputIntervalMs: number | null;
  readonly avgDecisionMs: number | null;
  readonly finalScore: number;
  readonly durationMs: number;
}

export interface Flash {
  readonly kind: 'score' | 'bust' | 'hold' | 'perfect';
  readonly column: number | null;
  readonly text: string;
  readonly key: number;
}

export interface AppSnapshot {
  readonly session: SessionState;
  readonly perf: PerfStats;
  readonly holdMode: boolean;
  readonly practice: PracticeState | null;
  readonly timer: TimerState | null;
  readonly timerSummary: TimerSummary | null;
  readonly flashes: readonly Flash[];
  readonly error: { readonly message: string; readonly key: number } | null;
}

const EMPTY_PERF: PerfStats = {
  lastMs: 0,
  avgMs: 0,
  worstMs: 0,
  count: 0,
  totalMs: 0,
  lastDepth: 0,
  fellBackCount: 0,
  engineErrors: 0,
  ponderHits: 0,
  lastFrameMs: 0,
};

const SESSION_KEY = 'twentyone.session.v1';
const POINTER_GUARD_MS = 35;
/** Idle-time pondering: slice length, pause between slices, delay after a state change, and total cap per position. */
const PONDER_SLICE_MS = 8;
const PONDER_GAP_MS = 4;
const PONDER_START_DELAY_MS = 80;
const PONDER_MAX_MS = 2500;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * localStorage, or null. Reading the global itself can throw (blocked site data, sandboxed frames): the app
 * then simply runs without persistence instead of failing to load.
 */
function browserStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function restoreSession(): SessionState | null {
  try {
    const raw = browserStorage()?.getItem(SESSION_KEY) ?? null;
    if (!raw) return null;
    const session = deserializeSession(JSON.parse(raw), GAME_RULES);
    if (!session) console.warn('[21] discarded saved game: failed consistency check');
    return session;
  } catch {
    return null;
  }
}

function eventsToFlashes(events: readonly GameEvent[], key: number): Flash[] {
  const out: Flash[] = [];
  for (const e of events) {
    if (e.type === 'SCORE') {
      out.push({ kind: 'score', column: e.column, text: `+${(e.points + e.streakBonus).toLocaleString('en-US')}`, key });
    } else if (e.type === 'BUST') {
      out.push({ kind: 'bust', column: e.column, text: 'BUST', key });
    } else if (e.type === 'HOLD') {
      out.push({ kind: 'hold', column: e.column, text: 'HELD', key });
    } else if (e.type === 'PERFECT_BONUS') {
      out.push({ kind: 'perfect', column: null, text: `PERFECT +${e.points.toLocaleString('en-US')}`, key });
    }
  }
  return out;
}

class GameStore {
  private snap: AppSnapshot;
  private readonly listeners = new Set<() => void>();
  private lastPointerAt = -Infinity;
  private persistPending = false;
  private persistWarned = false;
  private engineErrors = 0;
  private engineErrorWarned = false;
  /** The production value model – ONE object for the lifetime of the app (the engine caches its searcher per model). */
  private readonly model = optimalModel();
  /** Always the Optimal engine; an engine exception falls back to the fast heuristic instead of dropping the card. */
  /** Automatic game history: every nonempty game is saved with its full replay (off the input path). */
  // the saved session is flushed right before every history write: the board on disk never lags its history record
  readonly history = new HistoryRecorder({ beforeWrite: () => this.flushPersist() });
  private readonly recommend: Recommender = createOptimalRecommender({
    model: this.model,
    onEngineError: (error) => {
      this.engineErrors++;
      this.history.noteEngineError();
      if (this.engineErrorWarned) return;
      this.engineErrorWarned = true;
      console.warn('[21] engine error – the built-in fast fallback answered this card', error);
    },
  });

  /** Background pre-search of the next decision (a Web Worker; silently absent where workers are unavailable). */
  readonly ponder = new PonderClient();

  constructor() {
    setPrecomputedLookup((state, card) => this.ponder.lookup(state, card));
    const restored = browserStorage() ? restoreSession() : null;
    this.snap = {
      session: restored ?? createSession(),
      perf: EMPTY_PERF,
      holdMode: false,
      practice: null,
      timer: null,
      timerSummary: null,
      flashes: [],
      error: null,
    };
    // A game restored inside the exact-endgame range: pre-solve it now, as publish() does after every move.
    if (restored && this.inEndgameRange(restored.game)) this.schedulePonder();
    if (restored && typeof window !== 'undefined') this.ponder.request(restored.game);
    // A restored game keeps its recording id (stored beside the session), so a refresh never doubles a record.
    // Its source is honestly 'unknown': practice state does not survive a reload.
    if (restored) this.history.adopt(restored.game, 'unknown');
    // Phones: an app switch can kill the tab before the idle save runs – flush first.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.flushPersist();
          this.history.saveNow();
        }
      });
    }
  }

  readonly getSnapshot = (): AppSnapshot => this.snap;
  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private publish(next: AppSnapshot): void {
    const gameChanged = next.session.game !== this.snap.session.game;
    this.snap = next;
    this.listeners.forEach((l) => l());
    this.schedulePersist();
    if (gameChanged) {
      this.schedulePonder();
      if (typeof window !== 'undefined') this.ponder.request(next.session.game);
    }
  }

  /**
   * IDLE-TIME PONDERING (exact endgame). While the player places the card and reads the next one, the
   * engine pre-solves the position in short main-thread slices (the UI stays responsive, and any new
   * input cancels the remaining slices). The result lives in the solver's memo, so the next
   * recommendation inside the endgame range is a lookup instead of a search.
   */
  private schedulePonder(): void {
    if (typeof window === 'undefined') return;
    if (this.ponderTimer !== null) {
      window.clearTimeout(this.ponderTimer);
      this.ponderTimer = null;
    }
    const game = this.snap.session.game;
    if (game.gameOver) return;
    const model = this.model;
    let spentMs = 0;
    const tick = (): void => {
      this.ponderTimer = null;
      if (this.snap.session.game !== game) return; // the position changed – a fresh ponder was scheduled
      const t = now();
      let done = true;
      try {
        done = ponderEndgame(game, { model, search: OPTIMAL_LIVE_SEARCH }, PONDER_SLICE_MS);
      } catch {
        /* pondering is an optimisation only: on an engine error the card is simply searched when it arrives */
      }
      spentMs += now() - t;
      if (!done && spentMs < PONDER_MAX_MS) this.ponderTimer = window.setTimeout(tick, PONDER_GAP_MS);
    };
    this.ponderTimer = window.setTimeout(tick, PONDER_START_DELAY_MS);
  }
  private ponderTimer: number | null = null;

  /** Few enough cards left for the exact endgame solver (the only thing main-thread pondering prepares). */
  private inEndgameRange(game: GameState): boolean {
    const maxCards = DEFAULT_LIVE_SEARCH.endgame?.maxCards ?? 0;
    const left = game.remainingDeck.reduce((a, b) => a + b, 0);
    return !game.gameOver && left > 1 && left <= maxCards;
  }

  /** Save for reload recovery. Compact (~50 KB for a full game) and off the input path: runs when the browser is idle. */
  private schedulePersist(): void {
    if (this.persistPending || !browserStorage()) return;
    this.persistPending = true;
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => this.flushPersist(), { timeout: 1000 });
    else window.setTimeout(() => this.flushPersist(), 250);
  }

  private flushPersist(): void {
    const storage = browserStorage();
    if (!this.persistPending || !storage) return;
    this.persistPending = false;
    try {
      storage.setItem(SESSION_KEY, JSON.stringify(serializeSession(this.snap.session)));
    } catch {
      if (!this.persistWarned) {
        this.persistWarned = true;
        console.warn('[21] could not save the game for reload recovery (storage unavailable or full)');
      }
    }
  }

  private setError(message: string): void {
    const key = (this.snap.error?.key ?? 0) + 1;
    this.publish({ ...this.snap, error: { message, key } });
    if (settingsStore.get().feedback) feedback('error');
  }

  private measureFrame(t0: number): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    requestAnimationFrame(() => {
      const frameMs = now() - t0;
      this.snap = { ...this.snap, perf: { ...this.snap.perf, lastFrameMs: frameMs } };
      this.listeners.forEach((l) => l());
    });
  }

  /** A card was seen. `source` distinguishes pointer taps (double-tap guard) from keys. */
  enterCard(rank: Rank, source: 'pointer' | 'key' | 'auto' = 'key'): void {
    const t0 = now();
    if (source === 'pointer') {
      if (t0 - this.lastPointerAt < POINTER_GUARD_MS) return;
      this.lastPointerAt = t0;
    }
    const { session, practice } = this.snap;
    if (practice && !session.game.gameOver) {
      const expected = practice.order[session.game.cardsProcessed];
      if (expected && expected !== rank) {
        this.setError(`PRACTICE: THE CARD IS ${expected === 'T' ? '10' : expected}`);
        return;
      }
    }
    // Invariant check after every move (a few µs): an impossible state stops the move with an explanation.
    let next: SessionState;
    try {
      next = enterCard(session, rank, this.recommend, { verify: true });
    } catch (error) {
      // Both engine tiers threw (never observed): keep the app alive and the game untouched, and say so.
      console.error('[21] no recommendation for this card', error);
      this.setError('ENGINE ERROR – CARD NOT ENTERED · TRY AGAIN OR UNDO');
      return;
    }
    if (next.lastError) {
      this.publish({ ...this.snap, session: clearError(next), error: { message: next.lastError.message, key: (this.snap.error?.key ?? 0) + 1 }, holdMode: false });
      if (settingsStore.get().feedback) feedback('error');
      return;
    }
    const rec = next.lastRecommendation!;
    const p = this.snap.perf;
    const count = p.count + 1;
    const totalMs = p.totalMs + rec.decisionMs;
    const perf: PerfStats = {
      lastMs: rec.decisionMs,
      avgMs: totalMs / count,
      worstMs: Math.max(p.worstMs, rec.decisionMs),
      count,
      totalMs,
      lastDepth: rec.depth,
      fellBackCount: p.fellBackCount + (rec.fellBack ? 1 : 0),
      engineErrors: this.engineErrors,
      ponderHits: p.ponderHits + (rec.search?.source === 'ponder' ? 1 : 0),
      lastFrameMs: p.lastFrameMs,
    };
    const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
    this.publish({
      ...this.snap,
      session: next,
      perf,
      holdMode: false,
      error: null,
      flashes: eventsToFlashes(events, next.revision),
    });
    this.measureFrame(t0);
    // History bookkeeping AFTER the snapshot is published: never in front of the paint.
    this.history.setSource(this.snap.practice ? 'practice' : 'real');
    this.history.noteCard(next.game, rec, rank);
    if (settingsStore.get().feedback) {
      if (events.some((e) => e.type === 'BUST')) feedback('bust');
      else if (events.some((e) => e.type === 'HOLD')) feedback('hold');
      else if (events.some((e) => e.type === 'SCORE')) feedback('score');
      else feedback('place');
    }
    if (next.game.gameOver) this.endTimerIfRunning();
  }

  /** Enter the current practice card (NEXT button / auto-advance). */
  enterPracticeCard(): void {
    const { practice, session } = this.snap;
    if (!practice || session.game.gameOver) return;
    const card = practice.order[session.game.cardsProcessed];
    if (card) this.enterCard(card, 'auto');
  }

  /** Tap on a column: Hold (in hold mode) or move the most recent card there. */
  tapColumn(column: number, source: 'pointer' | 'key' = 'key'): void {
    const t0 = now();
    if (source === 'pointer') {
      if (t0 - this.lastPointerAt < POINTER_GUARD_MS) return;
      this.lastPointerAt = t0;
    }
    const { session, holdMode } = this.snap;
    if (holdMode) {
      const next = holdColumn(session, column);
      if (next.lastError) {
        this.publish({ ...this.snap, holdMode: false, error: { message: next.lastError.message, key: (this.snap.error?.key ?? 0) + 1 } });
        return;
      }
      const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
      this.publish({ ...this.snap, session: next, holdMode: false, error: null, flashes: eventsToFlashes(events, next.revision) });
      this.history.noteHold(next.game);
      if (settingsStore.get().feedback) feedback('hold');
      return;
    }
    if (!lastCardAction(session)) {
      this.setError(session.game.cardsProcessed === 0 ? 'ENTER A CARD FIRST' : 'NOTHING TO MOVE');
      return;
    }
    const move = correctionForTap(session, column);
    if (move) this.applyCorrection(move);
  }

  /** "I played the card in the recommended column but did NOT use the Hold." */
  playedWithoutHold(): void {
    const last = lastCardAction(this.snap.session);
    if (!last || last.record.actualMove.type !== 'HOLD_AND_PLAY') return;
    this.applyCorrection({ type: 'PLAY', column: last.record.actualMove.column });
  }

  private applyCorrection(move: CardMove): void {
    const next = correctLastCard(this.snap.session, move, { verify: true });
    if (next.lastError) {
      this.setError(next.lastError.message);
      return;
    }
    const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
    this.publish({ ...this.snap, session: next, holdMode: false, error: null, flashes: eventsToFlashes(events, next.revision) });
    this.history.noteCorrection(next.game, move);
    if (settingsStore.get().feedback) feedback('place');
  }

  toggleHoldMode(): void {
    const { session, holdMode } = this.snap;
    if (!holdMode) {
      if (session.game.gameOver) return this.setError('GAME OVER');
      if (session.game.holdsRemaining <= 0) return this.setError('NO HOLDS REMAINING');
      if (session.game.columns.every((c) => c.length === 0)) return this.setError('NOTHING TO HOLD');
    }
    this.publish({ ...this.snap, holdMode: !holdMode, error: null });
  }

  cancelModes(): void {
    if (this.snap.holdMode || this.snap.error) this.publish({ ...this.snap, holdMode: false, error: null });
  }

  undo(): void {
    const next = undo(this.snap.session);
    if (next.lastError) return this.setError(next.lastError.message);
    this.publish({ ...this.snap, session: next, holdMode: false, error: null, flashes: [] });
    // Undo can un-end a finished game; the SAME record is updated, never archived twice.
    this.history.noteUndo(next.game);
  }

  newGame(): void {
    // The outgoing game is written out (as ABANDONED when it was not finished) before it is discarded.
    this.history.startNewGame(this.snap.session.game, this.snap.practice ? 'practice' : 'real');
    this.publish({
      ...this.snap,
      session: newGame(this.snap.session),
      holdMode: false,
      error: null,
      flashes: [],
      practice: this.snap.practice ? makePractice(this.snap.practice.mode, this.snap.practice.autoMs) : null,
      timer: null,
      timerSummary: null,
    });
  }

  dismissError(): void {
    if (this.snap.error) this.publish({ ...this.snap, error: null });
  }

  resetPerf(): void {
    this.engineErrors = 0;
    this.publish({ ...this.snap, perf: EMPTY_PERF });
  }

  // ---- Practice ------------------------------------------------------------
  startPractice(mode: 'tap' | 'auto', autoMs = 2500): void {
    this.history.startNewGame(this.snap.session.game, 'practice');
    this.publish({
      ...this.snap,
      session: newGame(this.snap.session),
      practice: makePractice(mode, autoMs),
      holdMode: false,
      error: null,
      flashes: [],
      // A running practice timer restarts with the new deck (its history baseline would be stale otherwise).
      timer: this.snap.timer ? { ...this.snap.timer, startedAt: Date.now(), startCards: 0, startHistoryLen: 0 } : null,
      timerSummary: null,
    });
  }

  setPracticeMode(mode: 'tap' | 'auto', autoMs?: number): void {
    const p = this.snap.practice;
    if (!p) return;
    this.publish({ ...this.snap, practice: { ...p, mode, autoMs: autoMs ?? p.autoMs } });
  }

  stopPractice(): void {
    // Labels the NEXT game real. The game in progress keeps the label it started with (a practice game stays practice).
    this.history.setSource('real');
    this.publish({ ...this.snap, practice: null });
  }

  // ---- Timer ---------------------------------------------------------------
  startTimer(durationMs = 180_000): void {
    const g = this.snap.session.game;
    this.publish({
      ...this.snap,
      timer: { running: true, startedAt: Date.now(), durationMs, startCards: g.cardsProcessed, startHistoryLen: g.actionHistory.length },
      timerSummary: null,
    });
  }

  stopTimer(): void {
    this.publish({ ...this.snap, timer: null });
  }

  endTimerIfRunning(): void {
    const t = this.snap.timer;
    if (!t || !t.running) return;
    const g = this.snap.session.game;
    const base = Math.min(t.startHistoryLen, g.actionHistory.length);
    const records = g.actionHistory.slice(base).filter((r) => r.kind === 'CARD' && r.timestamp >= t.startedAt);
    // Average gap between consecutive inputs (the lead-in before the first card is not an input interval).
    let intervals = 0;
    let intervalSum = 0;
    let prev: number | null = null;
    for (const r of records) {
      if (prev !== null) {
        intervalSum += r.timestamp - prev;
        intervals++;
      }
      prev = r.timestamp;
    }
    const decisions = records.map((r) => r.decisionTimeMs).filter((x): x is number => typeof x === 'number');
    const summary: TimerSummary = {
      cardsProcessed: records.length,
      avgInputIntervalMs: intervals ? intervalSum / intervals : null,
      avgDecisionMs: decisions.length ? decisions.reduce((a, b) => a + b, 0) / decisions.length : null,
      finalScore: g.currentScore,
      durationMs: Math.min(t.durationMs, Date.now() - t.startedAt),
    };
    this.publish({ ...this.snap, timer: null, timerSummary: summary });
    // STOP and a finished deck also end the timer here; only a countdown that really reached zero on a game still in
    // play is "the timer expired" in the record.
    if (Date.now() - t.startedAt >= t.durationMs && !g.gameOver) this.history.noteTimerExpired(g);
    if (settingsStore.get().feedback) feedback('hold');
  }

  dismissTimerSummary(): void {
    this.publish({ ...this.snap, timerSummary: null });
  }
}

function makePractice(mode: 'tap' | 'auto', autoMs: number): PracticeState {
  const seed = (Math.random() * 2 ** 31) >>> 0;
  const rng = createRng(seed);
  const order = shuffledDeck(rng);
  const faceRng = createRng(seed ^ 0xa5a5a5);
  return { order, faces: order.map((r) => cosmeticFace(r, faceRng)), seed, mode, autoMs };
}

export const gameStore = new GameStore();

// Development only: a hot update re-creates the store – stop the previous store's ponder worker.
if (import.meta.hot) import.meta.hot.dispose(() => gameStore.ponder.dispose());

export function useGameSnapshot(): AppSnapshot {
  return useSyncExternalStore(gameStore.subscribe, gameStore.getSnapshot, gameStore.getSnapshot);
}

/** Saving status of the automatic game history ('saved' only after the write transaction completed). */
export function useHistoryStatus(): HistoryStatus {
  return useSyncExternalStore(gameStore.history.subscribe, gameStore.history.getStatus, gameStore.history.getStatus);
}
