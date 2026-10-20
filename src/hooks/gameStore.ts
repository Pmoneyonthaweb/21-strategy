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
import type { GameEvent, GameState, Rank, Recommendation } from '../types/game';
import { PRESETS, type GamePreset, type PresetId } from '../config/presets';
import { undoReplaceCostPoints } from '../config/blitzEngine';
import { createOptimalRecommender, setPrecomputedLookup } from '../engine/optimalRecommender';
import { createInitialState } from '../engine/gameEngine';
import { PonderClient } from './ponderClient';
import { planUndoRecoveryLive, ponderEndgame } from '../engine/strategyEngineV2Live';
import {
  clearError,
  correctLastCard,
  correctionForTap,
  createSession,
  deserializeSession,
  enterCard,
  gameUndo,
  acceptRecovery,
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
import type { CardMove } from '../types/game';
import { cosmeticFace, createRng, rankLabel, shuffledDeck } from '../engine/cards';
import { settingsStore } from './settingsStore';
import { presetStore } from './presetStore';
import { feedback } from './feedback';
import { HistoryRecorder, type HistoryStatus } from '../replay/historyService';
import { flushLocalSnapshot } from '../replay/historySync';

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
  /** The game preset the session belongs to (rules, engine, client features). */
  readonly preset: GamePreset;
  /** 21 Blitz: the next rank key entered is the OBSERVED next card, not the card in hand (key N). */
  readonly nextCardMode: boolean;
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

function restoreSession(preset: GamePreset): SessionState | null {
  try {
    const raw = browserStorage()?.getItem(preset.sessionKey) ?? null;
    if (!raw) return null;
    const session = deserializeSession(JSON.parse(raw), preset.rules);
    if (!session) console.warn(`[21] discarded saved ${preset.label} game: failed consistency check`);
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
    } else if (e.type === 'NO_BUST_BONUS') {
      out.push({ kind: 'perfect', column: null, text: `NO BUSTS +${e.points.toLocaleString('en-US')}`, key });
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
  /** The active preset: rules, value model (ONE object per preset – the engine caches its searcher per model), engine configuration. */
  private preset: GamePreset = PRESETS[presetStore.get()];
  /** Automatic game history: every nonempty game is saved with its full replay (off the input path). One recorder per preset. */
  history: HistoryRecorder;
  /** Always the Optimal engine of the active preset; an engine exception falls back to the fast heuristic instead of dropping the card. */
  private recommend: Recommender;

  /** Background pre-search of the next decision (a Web Worker; silently absent where workers are unavailable). */
  readonly ponder = new PonderClient();

  private makeRecommender(preset: GamePreset): Recommender {
    return createOptimalRecommender({
      model: preset.model,
      rules: preset.rules,
      search: preset.liveSearch,
      timeBudgetMs: preset.timeBudgetMs,
      engineLabel: `${preset.engineLabel} · ${preset.model.name}`,
      onEngineError: (error) => {
        this.engineErrors++;
        this.history.noteEngineError();
        if (this.engineErrorWarned) return;
        this.engineErrorWarned = true;
        console.warn('[21] engine error – the built-in fast fallback answered this card', error);
      },
    });
  }

  /** One recorder per preset (each with its own rules and its own "active game" key), created on first use. */
  private readonly recorders = new Map<PresetId, HistoryRecorder>();
  private historyFor(preset: GamePreset): HistoryRecorder {
    let h = this.recorders.get(preset.id);
    if (!h) {
      // presets of one game share its "game being recorded" marker (switching the engine version continues the record)
      h = new HistoryRecorder({ rules: preset.rules, activeKey: preset.game === 'triumph' ? undefined : `twentyone.history.active.${preset.game}`, presetId: preset.id });
      this.recorders.set(preset.id, h);
    }
    return h;
  }

  constructor() {
    setPrecomputedLookup((state, card) => this.ponder.lookup(state, card));
    this.history = this.historyFor(this.preset);
    this.recommend = this.makeRecommender(this.preset);
    this.ponder.setPreset(this.preset);
    const restored = browserStorage() ? restoreSession(this.preset) : null;
    this.snap = {
      session: restored ?? createSession(this.preset.rules),
      perf: EMPTY_PERF,
      holdMode: false,
      preset: this.preset,
      nextCardMode: false,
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
    // the preset is switched through presetStore (menu); the store follows
    presetStore.subscribe(() => this.switchPreset(presetStore.get()));
    this.warmEngine();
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
    const model = this.preset.model;
    let spentMs = 0;
    const tick = (): void => {
      this.ponderTimer = null;
      if (this.snap.session.game !== game) return; // the position changed – a fresh ponder was scheduled
      const t = now();
      let done = true;
      try {
        done = ponderEndgame(game, { model, rules: this.preset.rules, search: this.preset.liveSearch }, PONDER_SLICE_MS);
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
    const maxCards = this.preset.liveSearch.endgame?.maxCards ?? 0;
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
      storage.setItem(this.preset.sessionKey, JSON.stringify(serializeSession(this.snap.session)));
      // …and the disk copy of the session, so a relaunch in a fresh browser profile resumes this game
      void flushLocalSnapshot(storage);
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
        this.setError(`PRACTICE: THE CARD IS ${rankLabel(expected)}`);
        return;
      }
    }
    // 21 Blitz: in next-card mode the rank is the OBSERVED next card, not the card in hand
    if (this.snap.nextCardMode) {
      const observed = setKnownNext(session, rank, this.preset.rules);
      if (observed.lastError) {
        this.publish({ ...this.snap, session: clearError(observed), nextCardMode: false, error: { message: observed.lastError.message, key: (this.snap.error?.key ?? 0) + 1 } });
        return;
      }
      this.publish({ ...this.snap, session: observed, nextCardMode: false, error: null });
      this.history.noteObservedNext(observed.game, rank);
      return;
    }
    // Invariant check after every move (a few µs): an impossible state stops the move with an explanation.
    let next: SessionState;
    try {
      next = enterCard(session, rank, this.recommend, { verify: true, recovery: this.preset.features.gameUndo ? this.recoveryPlanner : undefined }, this.preset.rules);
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
      const next = holdColumn(session, column, {}, this.preset.rules);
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
    const next = correctLastCard(this.snap.session, move, { verify: true }, this.preset.rules);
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
      if (!this.preset.features.holds) return this.setError('THIS GAME HAS NO HOLD');
      if (session.game.gameOver) return this.setError('GAME OVER');
      if (session.game.holdsRemaining <= 0) return this.setError('NO HOLDS REMAINING');
      if (session.game.columns.every((c) => c.length === 0)) return this.setError('NOTHING TO HOLD');
    }
    this.publish({ ...this.snap, holdMode: !holdMode, error: null });
  }

  cancelModes(): void {
    if (this.snap.holdMode || this.snap.nextCardMode || this.snap.error) this.publish({ ...this.snap, holdMode: false, nextCardMode: false, error: null });
  }

  /** Input correction (Backspace / U): the previous entry was a typo. Clears an observed next card as well. */
  undo(): void {
    const next = undo(this.snap.session);
    if (next.lastError) return this.setError(next.lastError.message);
    this.publish({ ...this.snap, session: next, holdMode: false, nextCardMode: false, error: null, flashes: [] });
    // Undo can un-end a finished game; the SAME record is updated, never archived twice.
    this.history.noteUndo(next.game);
  }

  // ---- 21 Blitz: observed next card and the game's own Undo ------------------------------------------------
  /** Key N: the next rank entered is the card the player has SEEN coming next (not the card in hand). */
  toggleNextCardMode(): void {
    if (!this.preset.features.nextCard) return this.setError('THIS GAME HAS NO NEXT-CARD PEEK');
    const { session, nextCardMode } = this.snap;
    if (!nextCardMode) {
      if (session.game.gameOver) return this.setError('GAME OVER');
      if (session.knownNext) {
        // pressing N again with a card already observed clears the observation
        const cleared = setKnownNext(session, null, this.preset.rules);
        this.publish({ ...this.snap, session: cleared, nextCardMode: false, error: null });
        this.history.noteObservedNext(cleared.game, null);
        return;
      }
    }
    this.publish({ ...this.snap, nextCardMode: !nextCardMode, holdMode: false, error: null });
  }

  /** Key Z: the player pressed Undo IN THE GAME. Allowed only for what the client allows; the observed next card is kept. */
  gameUndo(): void {
    if (!this.preset.features.gameUndo) return this.setError('THIS GAME HAS NO UNDO · use ⌫ to correct an input');
    const next = gameUndo(this.snap.session, this.preset.rules);
    if (next.lastError) return this.setError(next.lastError.message);
    this.publish({ ...this.snap, session: next, holdMode: false, nextCardMode: false, error: null, flashes: [] });
    this.history.noteGameUndo(next.game);
  }

  /**
   * Build the main-thread searcher (column table, compact rules, model) off the input path, so the FIRST decision of a
   * session or of a preset switch does not spend its 28 ms budget on construction and fall back to the one-ply answer.
   */
  private warmEngine(): void {
    if (typeof window === 'undefined') return;
    const preset = this.preset;
    window.setTimeout(() => {
      if (this.preset !== preset) return;
      try {
        ponderEndgame(createInitialState(preset.rules), { model: preset.model, rules: preset.rules, search: preset.liveSearch }, 1);
      } catch {
        /* warming is an optimisation only */
      }
    }, 0);
  }

  /** Whether the game's Undo could take the latest placement back right now (for the button state). */
  /**
   * 21 Blitz: the player performed the offered undo recovery in the game (UNDO the previous card, re-place it, place
   * the card – the three steps the panel showed). The app's last two actions are rewritten to match; History records
   * the two game undos, the re-placement and the card. Nothing happens unless an offer is pending for the last card.
   */
  acceptRecovery(): void {
    const session = this.snap.session;
    const offer = session.recoveryOffer;
    if (!offer) return;
    const afterPrev = session.past[session.past.length - 1] ?? session.game; // the position the busting card was entered on
    let next: SessionState;
    try {
      next = acceptRecovery(session, this.recommend, { verify: true }, this.preset.rules);
    } catch (error) {
      console.error('[21] undo recovery could not be applied', error);
      this.setError('ENGINE ERROR – RECOVERY NOT APPLIED');
      return;
    }
    if (next.lastError) {
      this.setError(next.lastError.message);
      return;
    }
    const rec = next.lastRecommendation!;
    const events = next.game.actionHistory[next.game.actionHistory.length - 1]!.events;
    this.publish({ ...this.snap, session: next, holdMode: false, nextCardMode: false, error: null, flashes: eventsToFlashes(events, next.revision) });
    // History: the card was taken back, then the previous card, which went elsewhere; then the card was entered again
    this.history.noteGameUndo(afterPrev);
    this.history.noteGameUndo(offer.before);
    this.history.noteCorrection(next.past[next.past.length - 1] ?? next.game, offer.replaceMove);
    this.history.noteCard(next.game, rec, offer.card);
  }

  canGameUndo(): boolean {
    return this.preset.features.gameUndo && gameUndoTarget(this.snap.session, this.preset.rules) !== null;
  }

  /**
   * 21 Blitz undo recovery (session.enterCard `recovery`): when every placement of the card busts and the previous
   * placement can be undone, where should the previous card go instead? Expected final scores, net of the time cost.
   */
  private readonly recoveryPlanner = (prevState: GameState, prevCard: Rank, prevMove: CardMove, rec: Recommendation): CardMove | null => {
    try {
      const plan = planUndoRecoveryLive(prevState, prevCard, prevMove, rec.incomingCard, rec.value, undoReplaceCostPoints(), {
        model: this.preset.model,
        rules: this.preset.rules,
        search: this.preset.liveSearch,
      });
      return plan ? plan.replace : null;
    } catch {
      return null; // a recovery is an optimisation: on any error the forced bust is simply accepted
    }
  };

  // ---- preset ------------------------------------------------------------------------------------------------
  /**
   * Switch the game (Triumph ↔ 21 Blitz). The outgoing game is written to History as it stands (unfinished = ABANDONED
   * when a new one replaces it later; here it is kept IN_PROGRESS in its own saved session, so switching back resumes it).
   */
  switchPreset(id: PresetId): void {
    if (id === this.preset.id) return;
    this.flushPersist();
    this.history.saveNow();
    const preset = PRESETS[id];
    this.preset = preset;
    this.history = this.historyFor(preset);
    this.recommend = this.makeRecommender(preset);
    this.ponder.setPreset(preset);
    const restored = browserStorage() ? restoreSession(preset) : null;
    const session = restored ?? createSession(preset.rules);
    if (restored) this.history.adopt(restored.game, 'unknown');
    this.warmEngine();
    this.publish({
      ...this.snap,
      session,
      preset,
      holdMode: false,
      nextCardMode: false,
      practice: null,
      timer: null,
      timerSummary: null,
      flashes: [],
      error: null,
      perf: EMPTY_PERF,
    });
  }

  newGame(): void {
    // The outgoing game is written out (as ABANDONED when it was not finished) before it is discarded.
    this.history.startNewGame(this.snap.session.game, this.snap.practice ? 'practice' : 'real');
    this.publish({
      ...this.snap,
      session: newGame(this.snap.session, this.preset.rules),
      holdMode: false,
      nextCardMode: false,
      error: null,
      flashes: [],
      practice: this.snap.practice ? makePractice(this.snap.practice.mode, this.snap.practice.autoMs, this.preset) : null,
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
      session: newGame(this.snap.session, this.preset.rules),
      practice: makePractice(mode, autoMs, this.preset),
      holdMode: false,
      nextCardMode: false,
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
    this.history.noteTimerExpired(g);
    if (settingsStore.get().feedback) feedback('hold');
  }

  dismissTimerSummary(): void {
    this.publish({ ...this.snap, timerSummary: null });
  }
}

function makePractice(mode: 'tap' | 'auto', autoMs: number, preset: GamePreset): PracticeState {
  const seed = (Math.random() * 2 ** 31) >>> 0;
  const rng = createRng(seed);
  const order = shuffledDeck(rng, preset.rules);
  const faceRng = createRng(seed ^ 0xa5a5a5);
  return { order, faces: order.map((r) => cosmeticFace(r, faceRng, preset.features.wild)), seed, mode, autoMs };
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
