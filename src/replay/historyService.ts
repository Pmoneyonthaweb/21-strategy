/**
 * THE HISTORY RECORDER: turns the live game into exactly ONE saved record per game, off the input path.
 *
 * Invariants this file exists to guarantee:
 *  - ONE record per game. The id is minted when a nonempty game starts and is kept in localStorage, so a
 *    refresh, a restored session, a React StrictMode double-mount or a hot reload all continue the SAME
 *    record instead of creating a second one. Games and moves are identified by their card ENTRIES (kind, card,
 *    entry time – schema.sameEntry), which a correction does not change.
 *  - "Saved" means the write TRANSACTION COMPLETED (see replayDb.ts). A queued or failed write is never
 *    reported as saved, and the in-memory record stays downloadable so nothing is lost. A failed save of an
 *    EARLIER game stays listed (status.unsaved) with Retry and Download until it is saved or deleted.
 *  - Writes are serialised and latest-wins within this tab, and GUARDED across tabs (ReplayDb.putGuarded): a copy
 *    saved elsewhere with moves this tab does not have is never rolled back, a record deleted from History is never
 *    written back, and a tab that is simply AHEAD of the stored copy always saves.
 *  - A tab writes only when its game has an unsaved change. Opening the app in another tab, reloading, or hiding the
 *    page writes nothing new, so an idle tab can never get in the way of the tab that is playing.
 *  - The session every tab restores from is SHARED (last writer wins), so after a reload the board may be another
 *    tab's older one. The stored copy is therefore never cut down or re-placed from a restored board unless this tab's
 *    own mark (sessionStorage, per tab) proves the board is this tab's later state – an undo or correction whose save
 *    was lost. A restored board that conflicts with a saved copy it cannot claim continues as a SEPARATE record (only
 *    written once something is played on it); the saved copy is left untouched.
 *  - After a reload NOTHING is written until the stored copy has been read back and merged, and a failed read blocks
 *    writing until a read succeeds (one automatic retry, then Retry).
 *  - Everything counted about a game (label, corrections, engine errors) belongs to THAT game's Recording and starts
 *    at zero with the next one. A game keeps the label it started with.
 *  - Undo, corrections and re-completion update the same record (revision bumps, journal grows). A game undone back
 *    to an EMPTY board was never played: its record is removed and the active id cleared. A game the user deleted
 *    from History is remembered (a tombstone) and never recorded again, not even after a reload.
 *  - Nothing here runs during the recommendation: the store calls note* synchronously (cheap bookkeeping)
 *    and the actual serialisation + write happen on an idle callback.
 *  - Simulations never reach this file: it is wired into the app store only, not into the engine.
 */
import type { ActionRecord, CardMove, GameState, Rank, Recommendation } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { movesEqual } from '../engine/gameEngine';
import { buildRecord, decisionFrom, holdDecision, journalEntry, withCorrection, type JournalInput } from './recorder';
import {
  commonEntryPrefixLength,
  commonPrefixLength,
  isEmptyGame,
  isFinal,
  outcomeOf,
  type JournalEntry,
  type ReplayDecision,
  type ReplayOutcome,
  type ReplayRecord,
  type ReplaySource,
} from './schema';
import { createMemoryReplayDb, openIndexedDbReplays, type ReplayDb, type ReplayScan } from './replayDb';
import { buildExportBundle, type BundleResult } from './exportBundle';

/** Where the id of the game in progress lives, so a refresh keeps writing the same record. Shared by all tabs. */
export const ACTIVE_KEY = 'twentyone.recording.v1';
/** THIS tab's own mark (sessionStorage: per tab, survives a reload of that tab) – see `owns`. */
export const TAB_KEY = 'twentyone.recording.tab.v1';
/** Games the user deleted from History (localStorage, every tab) – never recorded again. */
export const TOMBSTONE_KEY = 'twentyone.deleted.v1';
const TOMBSTONE_LIMIT = 200;
const REHYDRATE_DELAY_MS = 1000;

export type HistoryPhase = 'idle' | 'pending' | 'saved' | 'failed' | 'unavailable';

export interface UnsavedGame {
  readonly gameId: string;
  readonly message: string;
}

export interface HistoryStatus {
  /** The save state of the game on screen. */
  readonly phase: HistoryPhase;
  readonly gameId: string | null;
  readonly revision: number;
  readonly savedRevision: number;
  readonly savedAt: number | null;
  /** Set when the phase is 'failed' or 'unavailable' – shown to the user, never swallowed. */
  readonly message: string | null;
  /** EARLIER games whose last save failed: kept here (Retry / Download) until saved or deleted. */
  readonly unsaved: readonly UnsavedGame[];
}

type Storage2 = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface HistoryDeps {
  readonly openDb?: () => Promise<ReplayDb>;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Runs the serialise + write step; default: requestIdleCallback / setTimeout. */
  readonly schedule?: (run: () => void) => void;
  /** Shared by every tab (default localStorage): the active-game marker and the tombstones. */
  readonly storage?: Storage2 | null;
  /** This tab only (default sessionStorage): the tab's own mark. */
  readonly tabStorage?: Storage2 | null;
  /**
   * Called synchronously right before a history write is queued. The store passes its session flush here, so the
   * saved board is never older than the history record (otherwise a crash in between could make a reload see a board
   * that lags its own record and treat it as a different copy).
   */
  readonly beforeWrite?: () => void;
}

interface ActiveMeta {
  readonly id: string;
  readonly startedAt: number | null;
  readonly source: ReplaySource;
}

/** What THIS tab last knew about its game: the stored revision it had seen, and its own board (length + last move). */
interface TabMark {
  readonly id: string;
  readonly seen: number;
  readonly n: number;
  readonly last: string | null;
}

/** A correction that arrived, after a reload, for a card whose stored decision had not been read back yet. */
interface LateCorrection {
  readonly applied: CardMove;
  readonly game: GameState;
}

/**
 * Everything recorded about ONE game. The recorder moves on to the next game at once (NEW GAME), but the previous
 * game's Recording lives on in the write queue – and, after a reload, until its stored copy has been read back.
 */
interface Recording {
  /** Mutable only while restoring: the id is resolved against what is stored. */
  id: string;
  startedAt: number | null;
  source: ReplaySource;
  outcomeOverride: ReplayOutcome | null;
  journal: JournalEntry[];
  decisions: (ReplayDecision | null)[];
  corrections: number;
  engineErrors: number;
  game: GameState;
  /** The newest revision built for this game. */
  revision: number;
  /** The stored revision this tab last wrote or read back – the base of every guarded write (null: unknown). */
  synced: number | null;
  /** Something about this game has not been written yet. Nothing is written for a game without changes. */
  dirty: boolean;
  lastBuilt: ReplayRecord | null;
  // ---- restoring after a reload ----
  /** The board as it was restored (null for a game started in this session). Identity is judged on THIS. */
  restored: readonly ActionRecord[] | null;
  /** The tab mark found at start-up (only its `seen` is carried until the stored copy is read). */
  mark: TabMark | null;
  /** True until the stored copy has been read back. Nothing is written before: it would drop what is stored. */
  hydrating: boolean;
  /** Why reading the stored copy back failed. Nothing is written until a read succeeds. */
  hydrateError: string | null;
  saveWhenHydrated: boolean;
  discardWhenHydrated: boolean;
  /** NEW GAME was pressed before the stored copy was resolved: archive it only if there is a stored copy of this board. */
  archivePending: boolean;
  /** The tab mark found at start-up described exactly this restored board (only then may its `seen` be inherited). */
  markVouches: boolean;
  /** One automatic re-read after a failed read; after that only Retry. */
  autoReread: boolean;
  /** Moves [0, storedPrefix) came with the restored board and may take their decision from the stored copy; an undo lowers it. */
  storedPrefix: number;
  /** Moves whose decision was captured in THIS session – they win over the stored copy. */
  readonly touched: Set<number>;
  readonly lateCorrections: Map<number, LateCorrection>;
  /** The engine's own decision per move (captured in this session, or read back from the stored copy): tapping back to its column restores it (risk block included). */
  readonly engineDecisions: Map<number, ReplayDecision>;
  /** A card, STAY, correction or undo was entered for this game in THIS session (a restored board on its own is not). */
  playedHere: boolean;
  /** A restored board that conflicts with a stored copy and has not been played on here: it is never written by itself. */
  untouchedFork: boolean;
}

type QueuedOp = { readonly kind: 'put'; readonly rec: Recording; readonly record: ReplayRecord } | { readonly kind: 'delete'; readonly rec: Recording };

interface Failure {
  readonly rec: Recording;
  readonly record: ReplayRecord;
  readonly message: string;
}

type Resolution =
  | { readonly mode: 'merge'; readonly stored: ReplayRecord }
  | { readonly mode: 'owned'; readonly stored: ReplayRecord }
  | { readonly mode: 'fork'; readonly stored: ReplayRecord }
  | { readonly mode: 'new'; readonly otherGameUnderId: boolean };

const IDLE_TIMEOUT_MS = 1000;

function defaultSchedule(run: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => run(), { timeout: IDLE_TIMEOUT_MS });
  else if (typeof setTimeout === 'function') setTimeout(run, 50);
  else run();
}

function defaultId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* fall through to the counter below */
  }
  return `g${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
}

function defaultStorage(): Storage2 | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function defaultTabStorage(): Storage2 | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** A card entry's identity (kind, card, entry time). */
function entryKey(m: ActionRecord): string {
  return `${m.kind}|${m.incomingCard ?? ''}|${m.timestamp}`;
}

/** A move's identity including its placement. */
function placementKey(m: ActionRecord | undefined): string | null {
  return m ? `${entryKey(m)}|${JSON.stringify(m.actualMove)}` : null;
}

/** The placement of a move as a CardMove, or null for a standalone Hold. */
function cardMoveOf(m: ActionRecord): CardMove | null {
  return m.actualMove.type === 'HOLD' ? null : (m.actualMove as CardMove);
}

export class HistoryRecorder {
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly schedule: (run: () => void) => void;
  private readonly storage: Storage2 | null;
  private readonly tabStorage: Storage2 | null;
  private readonly beforeWrite: (() => void) | null;
  private readonly dbPromise: Promise<ReplayDb>;
  private db: ReplayDb | null = null;
  private dbError: string | null = null;

  private readonly listeners = new Set<() => void>();
  private state: HistoryStatus = { phase: 'idle', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: null, unsaved: [] };

  /** The game being recorded right now (null between games). */
  private current: Recording | null = null;
  /** The label the NEXT game starts with. A started game keeps its own. */
  private nextSource: ReplaySource = 'real';
  /** Engine errors reported for the first card of a game, before its Recording existed. */
  private pendingEngineErrors = 0;
  /** Games the user deleted from History in this tab: nothing more is written for them. */
  private readonly deleted = new Set<string>();
  /** The last failed save per game (the current one included), kept for Retry and Download. */
  private readonly failures = new Map<string, Failure>();

  // Write queue: the newest queued operation per gameId (never coalesced across games)
  private readonly pending = new Map<string, QueuedOp>();
  private writing = false;
  private scheduled = false;

  constructor(deps: HistoryDeps = {}) {
    this.now = deps.now ?? (() => Date.now());
    this.newId = deps.newId ?? defaultId;
    this.schedule = deps.schedule ?? defaultSchedule;
    this.storage = deps.storage === undefined ? defaultStorage() : deps.storage;
    this.tabStorage = deps.tabStorage === undefined ? defaultTabStorage() : deps.tabStorage;
    this.beforeWrite = deps.beforeWrite ?? null;
    this.dbPromise = (deps.openDb ?? (() => openIndexedDbReplays()))();
    this.dbPromise.then(
      (db) => {
        this.db = db;
      },
      (error: unknown) => {
        this.dbError = error instanceof Error ? error.message : String(error);
        this.publish({ phase: 'unavailable', message: `History storage is unavailable: ${this.dbError}` });
      },
    );
  }

  // ---- subscription ---------------------------------------------------------

  readonly getStatus = (): HistoryStatus => this.state;
  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private publish(patch: Partial<HistoryStatus>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** The status of "no write in flight for the game on screen". */
  private restingPhase(): Partial<HistoryStatus> {
    return this.dbError ? { phase: 'unavailable', message: `History storage is unavailable: ${this.dbError}` } : { phase: 'idle', message: null };
  }

  /** Earlier games whose last save failed (the game on screen reports through `phase`). */
  private unsavedList(): readonly UnsavedGame[] {
    return [...this.failures.values()].filter((f) => f.rec !== this.current).map((f) => ({ gameId: f.rec.id, message: f.message }));
  }

  // ---- game lifecycle -------------------------------------------------------

  /**
   * Called once at start-up with whatever session was restored. A nonempty restored game keeps the id
   * stored beside it (so refreshing never doubles a record); its earlier decisions and journal are read back
   * from the database, because the live Recommendation objects did not survive the reload. Until that read has
   * settled nothing is written for this game (see `hydrate`).
   */
  adopt(game: GameState, source: ReplaySource): void {
    const mark = this.readTabMark();
    if (isEmptyGame(game)) {
      this.clearActive();
      this.clearTabMark();
      return;
    }
    const meta = this.readActive();
    // A marker whose start time is not this game's names another game (another tab started one): not trusted.
    const trusted = meta !== null && (meta.startedAt === null || meta.startedAt === firstTimestamp(game)) ? meta : null;
    const rec = this.startRecording(trusted?.id ?? this.newId(), game, {
      startedAt: trusted?.startedAt ?? firstTimestamp(game),
      source: trusted ? trusted.source : source,
      first: { type: 'RESTORED', at: this.now(), note: 'session restored after a reload' },
      restored: true,
    });
    rec.mark = mark;
    const history = game.actionHistory;
    rec.markVouches = mark !== null && mark.id === rec.id && mark.n === history.length && mark.last === placementKey(history[history.length - 1]);
    rec.dirty = false; // restoring changes nothing by itself
    rec.hydrating = true;
    rec.storedPrefix = game.actionHistory.length;
    void this.hydrate(rec);
  }

  /** A nonempty previous game is archived before the new one begins. */
  startNewGame(previous: GameState | null, source: ReplaySource): void {
    const rec = this.current;
    // The outgoing game stops being "the game on screen" first: its archive write must not drive the new game's status.
    this.current = null;
    if (rec && previous && !isEmptyGame(previous)) {
      rec.game = previous;
      if (!isFinal(this.outcomeFor(rec))) rec.outcomeOverride = 'ABANDONED';
      this.appendJournal(rec, { type: 'NEW_GAME', at: this.now(), note: 'replaced by a new game' });
      if (rec.hydrating || rec.hydrateError !== null) {
        rec.archivePending = true; // decided once it is known whether a stored copy of this board exists
        rec.saveWhenHydrated = true;
      } else if (rec.untouchedFork) {
        // a copy of another tab's game that was only opened here: nothing of it happened here, nothing to archive
      } else {
        rec.dirty = true;
        this.commit(rec);
      }
    }
    this.nextSource = source;
    this.pendingEngineErrors = 0;
    this.clearActive();
    this.clearTabMark();
    this.publish({ ...this.restingPhase(), gameId: null, revision: 0, savedRevision: 0, savedAt: null, unsaved: this.unsavedList() });
  }

  /**
   * The label of the game ABOUT to start. A game that is already being recorded keeps the label it started with:
   * practice stopped halfway through is still a practice game (it must never land in the real-game averages).
   */
  setSource(source: ReplaySource): void {
    this.nextSource = source;
  }

  noteEngineError(): void {
    if (this.current) {
      this.current.engineErrors++;
      this.current.dirty = true;
    } else this.pendingEngineErrors++;
  }

  // ---- per-move bookkeeping (called synchronously by the store, after publish) ----

  noteCard(game: GameState, rec: Recommendation | null, card: Rank): void {
    const r = this.ensureStarted(game);
    if (!r) return;
    const index = game.actionHistory.length - 1;
    const decision = rec ? decisionFrom(index, rec, game, GAME_RULES) : null;
    this.markPlayed(r);
    r.decisions[index] = decision;
    if (decision) r.engineDecisions.set(index, decision);
    else r.engineDecisions.delete(index);
    r.touched.add(index);
    this.appendJournal(r, { type: 'CARD', at: this.now(), moveIndex: index, card, move: rec ? rec.move : null });
    this.changed(r);
  }

  noteHold(game: GameState): void {
    const r = this.ensureStarted(game);
    if (!r) return;
    const index = game.actionHistory.length - 1;
    this.markPlayed(r);
    r.decisions[index] = holdDecision(index);
    r.engineDecisions.delete(index);
    r.touched.add(index);
    const move = game.actionHistory[index]?.actualMove ?? null;
    this.appendJournal(r, { type: 'HOLD', at: this.now(), moveIndex: index, move: move && move.type !== 'HOLD' ? move : null });
    this.changed(r);
  }

  noteCorrection(game: GameState, applied: CardMove): void {
    const r = this.ensureStarted(game);
    if (!r) return;
    const index = game.actionHistory.length - 1;
    this.markPlayed(r);
    const existing = r.decisions[index] ?? null;
    const engine = r.engineDecisions.get(index) ?? null;
    if (engine !== null && movesEqual(applied, engine.recommendedMove)) {
      // tapped away and back: the card is where the engine put it, so its decision – chain risk included – holds again
      r.decisions[index] = engine;
    } else if (existing === null && (r.hydrating || r.hydrateError !== null) && index < r.storedPrefix && !r.touched.has(index)) {
      // The decision being corrected is in the stored copy that has not been read back yet: apply it on merge.
      r.lateCorrections.set(index, { applied, game });
    } else {
      r.decisions[index] = withCorrection(existing, applied, game, GAME_RULES);
    }
    r.corrections++;
    const cardEntry = [...r.journal].reverse().find((e) => e.type === 'CARD' && e.moveIndex === index) ?? null;
    this.appendJournal(r, {
      type: 'CORRECTION',
      at: this.now(),
      moveIndex: index,
      move: applied,
      supersedes: cardEntry ? cardEntry.id : null,
      note: 'the player placed the card elsewhere',
    });
    this.changed(r);
  }

  noteUndo(game: GameState): void {
    const r = this.current;
    if (!r) return;
    r.game = game;
    this.markPlayed(r);
    if (isEmptyGame(game)) {
      // Every card was taken back: nothing was played, so nothing is kept.
      this.discard(r);
      return;
    }
    const length = game.actionHistory.length;
    r.decisions.length = Math.min(r.decisions.length, length);
    r.storedPrefix = Math.min(r.storedPrefix, length);
    for (const i of [...r.touched]) if (i >= length) r.touched.delete(i);
    for (const i of [...r.lateCorrections.keys()]) if (i >= length) r.lateCorrections.delete(i);
    for (const i of [...r.engineDecisions.keys()]) if (i >= length) r.engineDecisions.delete(i);
    // An undo can un-end a finished game. A timer that ran out stays run out: that happened in real time.
    if (r.outcomeOverride !== null && r.outcomeOverride !== 'TIMER_EXPIRED' && !game.gameOver) r.outcomeOverride = null;
    this.appendJournal(r, { type: 'UNDO', at: this.now(), moveIndex: length });
    this.changed(r);
  }

  /** The practice/real timer ran out. The game itself keeps going; the record notes when time was up. */
  noteTimerExpired(game: GameState): void {
    const r = this.current;
    if (!r || isEmptyGame(game)) return;
    r.game = game;
    if (!game.gameOver) r.outcomeOverride = 'TIMER_EXPIRED';
    this.appendJournal(r, { type: 'TIMER_END', at: this.now(), note: 'the timer expired' });
    this.changed(r);
  }

  /** Any other state change (the store publishes one snapshot per transition). */
  sync(game: GameState): void {
    if (isEmptyGame(game)) return;
    const r = this.ensureStarted(game);
    if (r) this.changed(r);
  }

  private markPlayed(rec: Recording): void {
    rec.playedHere = true;
    rec.untouchedFork = false;
  }

  private changed(rec: Recording): void {
    rec.dirty = true;
    if (rec === this.current) {
      this.writeTabMark(rec);
      // the change is not in storage yet: never leave a "Saved to History" standing for an older revision
      if (this.state.phase === 'saved' || this.state.phase === 'idle') this.publish({ phase: 'pending' });
    }
    this.save();
  }

  private ensureStarted(game: GameState): Recording | null {
    if (this.current) {
      this.current.game = game;
      return this.current;
    }
    if (isEmptyGame(game) || this.onDeletedLine(game.actionHistory)) return null;
    const startedAt = firstTimestamp(game) ?? this.now();
    return this.startRecording(this.newId(), game, { startedAt, source: this.nextSource, first: { type: 'GAME_START', at: startedAt }, restored: false });
  }

  private startRecording(
    id: string,
    game: GameState,
    init: { readonly startedAt: number | null; readonly source: ReplaySource; readonly first: JournalInput; readonly restored: boolean },
  ): Recording {
    const rec: Recording = {
      id,
      startedAt: init.startedAt,
      source: init.source,
      outcomeOverride: null,
      journal: [journalEntry(1, init.first)],
      decisions: game.actionHistory.map(() => null),
      corrections: 0,
      engineErrors: this.pendingEngineErrors,
      game,
      revision: 0,
      synced: 0,
      dirty: true,
      lastBuilt: null,
      restored: init.restored ? game.actionHistory : null,
      mark: null,
      hydrating: false,
      hydrateError: null,
      saveWhenHydrated: false,
      discardWhenHydrated: false,
      archivePending: false,
      markVouches: false,
      autoReread: false,
      storedPrefix: 0,
      touched: new Set(),
      lateCorrections: new Map(),
      engineDecisions: new Map(),
      playedHere: false,
      untouchedFork: false,
    };
    this.pendingEngineErrors = 0;
    this.current = rec;
    this.writeActive(rec);
    if (!init.restored) this.writeTabMark(rec);
    this.publish({ ...this.restingPhase(), gameId: id, revision: 0, savedRevision: 0, savedAt: null, unsaved: this.unsavedList() });
    return rec;
  }

  /** The active game became empty (undone to the first card): remove its record and forget its id. */
  private discard(rec: Recording): void {
    this.current = null;
    this.clearActive();
    this.clearTabMark();
    this.failures.delete(rec.id);
    this.publish({ ...this.restingPhase(), gameId: null, revision: 0, savedRevision: 0, savedAt: null, unsaved: this.unsavedList() });
    if (rec.hydrating || rec.hydrateError !== null) {
      // Delete only once we know which stored record, and which revision of it, we are entitled to delete.
      rec.discardWhenHydrated = true;
      rec.saveWhenHydrated = false;
      return;
    }
    // Replaces any queued write of it; a write already in flight completes first, then this delete follows.
    this.enqueue({ kind: 'delete', rec });
  }

  private appendJournal(rec: Recording, input: JournalInput): void {
    const id = (rec.journal[rec.journal.length - 1]?.id ?? 0) + 1;
    rec.journal = [...rec.journal, journalEntry(id, input)];
  }

  // ---- record building ------------------------------------------------------

  private outcomeFor(rec: Recording): ReplayOutcome {
    const natural = outcomeOf(rec.game);
    if (natural !== 'IN_PROGRESS') return natural;
    return rec.outcomeOverride ?? 'IN_PROGRESS';
  }

  private build(rec: Recording): ReplayRecord | null {
    const game = rec.game;
    if (isEmptyGame(game)) return rec.lastBuilt;
    const outcome = this.outcomeFor(rec);
    const final = isFinal(outcome);
    const record = buildRecord({
      gameId: rec.id,
      revision: Math.max(rec.revision, rec.synced ?? 0) + 1,
      game,
      decisions: rec.decisions,
      journal: final ? [...rec.journal, journalEntry((rec.journal[rec.journal.length - 1]?.id ?? 0) + 1, { type: 'FINALISED', at: this.now(), note: outcome })] : rec.journal,
      source: rec.source,
      outcome,
      startedAt: rec.startedAt,
      endedAt: final ? lastTimestamp(game) ?? this.now() : null,
      savedAt: this.now(),
      provenance: 'app · live play',
      corrections: rec.corrections,
      engineErrors: rec.engineErrors,
    });
    rec.lastBuilt = record;
    return record;
  }

  /** The record as it stands – also what a failed save offers for download. */
  buildCurrent(): ReplayRecord | null {
    const rec = this.current;
    if (rec && !isEmptyGame(rec.game)) return this.build(rec);
    return rec?.lastBuilt ?? null;
  }

  /** The unsaved copy of an EARLIER game whose save failed (History offers it for download). */
  unsavedRecord(gameId: string): ReplayRecord | null {
    const failure = this.failures.get(gameId);
    if (!failure) return null;
    return failure.rec === this.current ? this.buildCurrent() : this.build(failure.rec) ?? failure.record;
  }

  // ---- writing --------------------------------------------------------------

  /** Queue a save of the current game on the next idle callback (coalesces a burst of fast inputs into one write). */
  private save(): void {
    const rec = this.current;
    if (!rec || this.scheduled) return;
    if (rec.hydrating || rec.hydrateError !== null) {
      rec.saveWhenHydrated = true;
      return;
    }
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      if (this.current) this.commit(this.current);
    });
  }

  /** Build and enqueue immediately (used when the app is about to lose the state: new game, page hide). */
  saveNow(): void {
    if (this.current) this.commit(this.current);
    if (this.pending.size > 0) void this.drain();
  }

  private commit(rec: Recording): void {
    if (rec.hydrating || rec.hydrateError !== null) {
      rec.saveWhenHydrated = true;
      return;
    }
    if (!rec.dirty || this.deleted.has(rec.id)) return; // nothing new to write, or deleted by the user
    if (rec.untouchedFork) {
      // a copy of another tab's game that was only opened here (a timer running out on it included): nothing of this
      // game happened here, so no separate record – it is written once something is played on it
      rec.dirty = false;
      if (rec === this.current && this.state.phase === 'pending') this.publish({ ...this.restingPhase(), unsaved: this.unsavedList() });
      return;
    }
    const record = this.build(rec);
    if (!record) return;
    rec.revision = record.revision;
    rec.dirty = false;
    if (rec === this.current) this.publish({ phase: 'pending', revision: record.revision, gameId: record.gameId });
    try {
      this.beforeWrite?.();
    } catch {
      /* a failing session flush must not cost the history write */
    }
    this.enqueue({ kind: 'put', rec, record });
  }

  private enqueue(op: QueuedOp): void {
    this.pending.set(op.rec.id, op);
    void this.drain();
  }

  /**
   * One writer at a time, newest operation per GAME.
   *
   * Coalescing is per gameId, never across games: the first write of a session has to await the database
   * handle, and the game that starts in the meantime queues its own record. Dropping "the older queued
   * record" would then throw away the game that just finished – which is exactly what pressing NEW GAME
   * the instant a deck ends used to do.
   *
   * Every write is guarded (ReplayDb.putGuarded): a copy saved from another tab with moves this tab does not have is
   * never rolled back. Whether a result concerns "the game on screen" is decided AFTER the write completed – the
   * player may have started a new game in the meantime.
   */
  private async drain(): Promise<void> {
    if (this.writing) return;
    this.writing = true;
    try {
      while (this.pending.size > 0) {
        const gameId = this.pending.keys().next().value!;
        let db = this.db;
        if (!db) {
          try {
            db = await this.dbPromise;
            this.db = db;
          } catch (error) {
            this.publish({ phase: 'unavailable', message: `Not saved – history storage is unavailable: ${message(error)}` });
            return;
          }
        }
        // Whatever is queued for THIS game now is the newest operation on it; older ones never reach storage.
        const op = this.pending.get(gameId)!;
        this.pending.delete(gameId);
        if (this.deleted.has(op.rec.id)) continue;
        try {
          if (op.kind === 'delete') {
            // Refused when another tab saved a newer copy: that copy is theirs, not ours to remove.
            await db.deleteGuarded(gameId, op.rec.synced);
            continue;
          }
          const result = await db.putGuarded(op.record, op.rec.synced);
          const isActive = op.rec === this.current;
          if (!result.done) {
            op.rec.dirty = true; // still unsaved: a later change or Retry tries again
            this.fail(op.rec, op.record, `${isActive ? 'Not saved' : 'The previous game was not saved'}: ${result.reason}. This tab's copy can still be downloaded.`);
            continue;
          }
          const written = result.revision ?? op.record.revision;
          op.rec.synced = Math.max(op.rec.synced ?? 0, written);
          op.rec.revision = Math.max(op.rec.revision, written);
          const recovered = this.failures.delete(op.rec.id);
          // Only now is it really saved: replayDb resolves on transaction completion, not on request success.
          if (isActive) {
            this.writeTabMark(op.rec);
            this.publish({ phase: this.pending.has(gameId) || op.rec.dirty ? 'pending' : 'saved', gameId, savedRevision: written, savedAt: op.record.savedAt, message: null, unsaved: this.unsavedList() });
          } else if (recovered) {
            this.publish({ unsaved: this.unsavedList() });
          }
        } catch (error) {
          // Keep the record: retry() re-queues it, and it stays downloadable.
          const isActive = op.rec === this.current;
          if (op.kind === 'put') {
            op.rec.dirty = true;
            this.fail(op.rec, op.record, `${isActive ? 'Not saved' : 'The previous game was not saved'}: ${message(error)}`);
          } else {
            this.publish({ phase: 'failed', message: `Not removed from History: ${message(error)}` });
          }
          continue; // the other games' queued writes are still attempted
        }
      }
    } finally {
      this.writing = false;
    }
  }

  private fail(rec: Recording, record: ReplayRecord, text: string): void {
    this.failures.set(rec.id, { rec, record, message: text });
    if (rec === this.current) this.publish({ phase: 'failed', message: text, unsaved: this.unsavedList() });
    else this.publish({ unsaved: this.unsavedList() });
  }

  /** Try every failed save again – the game on screen and earlier games alike (the UI offers this next to Download). */
  retry(): void {
    const rec = this.current;
    if (rec && rec.hydrateError !== null && !rec.hydrating) {
      this.rehydrate(rec, true); // the stored copy could not be read back after the reload: read it again, then save
    }
    for (const failure of [...this.failures.values()]) {
      if (failure.rec.hydrateError !== null && !failure.rec.hydrating && failure.rec !== rec) {
        this.rehydrate(failure.rec, true);
        continue;
      }
      if (failure.rec === rec || failure.rec.hydrating || failure.rec.hydrateError !== null) continue;
      failure.rec.dirty = true;
      this.commit(failure.rec);
    }
    if (rec && rec.hydrateError === null && !rec.hydrating) {
      rec.dirty = true;
      this.saveNow();
    }
    void this.drain();
  }

  // ---- reading --------------------------------------------------------------

  async list(): Promise<readonly ReplayRecord[]> {
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    if (!db) return [];
    return db.list();
  }

  /** Every stored record, plus the rows this build cannot read (by id and reason) – nothing is silently dropped. */
  async scan(): Promise<ReplayScan> {
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    if (!db) return { records: [], unreadable: [] };
    return db.scan();
  }

  /** "Download all": EVERY stored game, and every unreadable row named in the manifest's `omitted` list. */
  async buildArchive(at: number): Promise<BundleResult> {
    const { records, unreadable } = await this.scan();
    return buildExportBundle(records, { at, omitted: unreadable });
  }

  /** False for the game still being played: deleting it now would only bring it back with its next card. */
  deletable(gameId: string): boolean {
    const rec = this.current;
    return !(rec && rec.id === gameId && !rec.game.gameOver);
  }

  /**
   * Delete one game from History. The game still being PLAYED is refused. Every other game – including a finished
   * one still on screen – is deleted, remembered as deleted (so no tab and no reload records it again), and any
   * queued or failed save of it is dropped.
   */
  async remove(gameId: string): Promise<void> {
    if (!this.deletable(gameId)) throw new Error('this game is still being played – finish it or start a new game before deleting it');
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    const rec = this.current && this.current.id === gameId ? this.current : null;
    const line = rec ? rec.game.actionHistory : (((await db?.get(gameId).catch(() => null)) ?? null)?.moves ?? []);
    if (line.length > 0) this.addTombstone(gameId, line);
    this.deleted.add(gameId);
    this.pending.delete(gameId);
    this.failures.delete(gameId);
    if (rec) {
      this.current = null;
      this.clearActive();
      this.clearTabMark();
      this.publish({ ...this.restingPhase(), gameId: null, revision: 0, savedRevision: 0, savedAt: null });
    }
    this.publish({ unsaved: this.unsavedList(), ...(this.state.phase === 'failed' && !this.current ? this.restingPhase() : {}) });
    if (!db) return;
    await db.delete(gameId);
  }

  /** The id of the game being recorded right now (so the History list can label it "in progress"). */
  activeId(): string | null {
    return this.current?.id ?? null;
  }

  // ---- markers --------------------------------------------------------------

  private readActive(): ActiveMeta | null {
    try {
      const raw = this.storage?.getItem(ACTIVE_KEY) ?? null;
      if (!raw) return null;
      const meta = JSON.parse(raw) as Partial<ActiveMeta>;
      if (typeof meta.id !== 'string' || !meta.id) return null;
      return { id: meta.id, startedAt: typeof meta.startedAt === 'number' ? meta.startedAt : null, source: (meta.source as ReplaySource) ?? 'unknown' };
    } catch {
      return null;
    }
  }

  private writeActive(rec: Recording): void {
    try {
      this.storage?.setItem(ACTIVE_KEY, JSON.stringify({ id: rec.id, startedAt: rec.startedAt, source: rec.source } satisfies ActiveMeta));
    } catch {
      /* the recording still works in memory; the id simply will not survive a reload */
    }
  }

  private clearActive(): void {
    try {
      this.storage?.removeItem(ACTIVE_KEY);
    } catch {
      /* ignore */
    }
  }

  private readTabMark(): TabMark | null {
    try {
      const raw = this.tabStorage?.getItem(TAB_KEY) ?? null;
      if (!raw) return null;
      const m = JSON.parse(raw) as Partial<TabMark>;
      if (typeof m.id !== 'string' || typeof m.seen !== 'number' || typeof m.n !== 'number') return null;
      return { id: m.id, seen: m.seen, n: m.n, last: typeof m.last === 'string' ? m.last : null };
    } catch {
      return null;
    }
  }

  /** This tab's own board and the newest stored revision it has seen – written on every change, synchronously. */
  private writeTabMark(rec: Recording): void {
    const inherited = rec.hydrating && rec.markVouches && rec.mark ? rec.mark.seen : 0;
    const history = rec.game.actionHistory;
    const mark: TabMark = { id: rec.id, seen: Math.max(rec.synced ?? 0, inherited), n: history.length, last: placementKey(history[history.length - 1]) };
    try {
      this.tabStorage?.setItem(TAB_KEY, JSON.stringify(mark));
    } catch {
      /* without it a reload merely cannot prove ownership: it keeps the stored copy and continues separately */
    }
  }

  private clearTabMark(): void {
    try {
      this.tabStorage?.removeItem(TAB_KEY);
    } catch {
      /* ignore */
    }
  }

  private readTombstones(): { id: string; entries: string[] }[] {
    try {
      const raw = this.storage?.getItem(TOMBSTONE_KEY) ?? null;
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? list.filter((t): t is { id: string; entries: string[] } => typeof t?.id === 'string' && Array.isArray(t?.entries)) : [];
    } catch {
      return [];
    }
  }

  /** Remember a deleted record by its whole line of card entries (a copy that branched from it is NOT on its line). */
  private addTombstone(id: string, line: readonly ActionRecord[]): void {
    const list = this.readTombstones().filter((t) => t.id !== id);
    list.push({ id, entries: line.map(entryKey) });
    try {
      this.storage?.setItem(TOMBSTONE_KEY, JSON.stringify(list.slice(-TOMBSTONE_LIMIT)));
    } catch {
      /* the in-memory `deleted` set still covers this tab */
    }
  }

  /** The board is the deleted game's line: it equals it, is a part of it, or continues it (sharing every entry both have). */
  private onDeletedLine(moves: readonly ActionRecord[]): boolean {
    if (moves.length === 0) return false;
    const keys = moves.map(entryKey);
    return this.readTombstones().some((t) => {
      const n = Math.min(t.entries.length, keys.length);
      let i = 0;
      while (i < n && t.entries[i] === keys[i]) i++;
      return n > 0 && i === n;
    });
  }

  // ---- restoring after a reload ---------------------------------------------

  /**
   * THE owner check. The restored board may be another tab's (the session is shared); it is THIS tab's own later
   * state only when this tab's mark says so: same game, the stored copy is not newer than what this tab had seen,
   * and the restored board is exactly the board this tab last had.
   */
  private owns(rec: Recording, stored: ReplayRecord): boolean {
    const mark = rec.mark;
    const restored = rec.restored ?? [];
    return mark !== null && mark.id === stored.gameId && stored.revision <= mark.seen && mark.n === restored.length && mark.last === placementKey(restored[restored.length - 1]);
  }

  /**
   * Which stored record this restored board belongs to, and how to treat it:
   *  - 'merge': a stored copy of this game whose moves the board simply continues (or equals) – the normal reload;
   *  - 'owned': a stored copy the board cuts short or re-places (an undo or correction whose save was lost), and this
   *    tab's mark proves the board is its own later state – the record is rewritten to the board;
   *  - 'fork': a stored copy of this game the board conflicts with, which this tab cannot claim – left untouched, the
   *    board continues as a separate record;
   *  - 'new': nothing stored for this game.
   */
  private async resolve(db: ReplayDb, rec: Recording): Promise<Resolution> {
    const restored = rec.restored ?? [];
    const byId = await db.get(rec.id);
    const continues = (r: ReplayRecord): boolean => r.moves.length > 0 && commonPrefixLength(r.moves, restored) === r.moves.length;
    // every stored record is considered: the shared marker may name a shorter separate copy of this game
    const candidates: ReplayRecord[] = byId ? [byId] : [];
    for (const r of await db.list()) if (!candidates.some((c) => c.gameId === r.gameId)) candidates.push(r);
    const related = candidates.filter((c) => commonEntryPrefixLength(c.moves, restored) > 0);
    const markId = rec.mark?.id ?? null;
    const prefer = (a: ReplayRecord, b: ReplayRecord): ReplayRecord => {
      if (a.gameId === markId) return a;
      if (b.gameId === markId) return b;
      if (a.moves.length !== b.moves.length) return a.moves.length > b.moves.length ? a : b;
      return a.gameId === rec.id ? a : b;
    };
    const merges = related.filter(continues);
    if (merges.length > 0) return { mode: 'merge', stored: merges.reduce(prefer) };
    const owned = related.find((c) => this.owns(rec, c));
    if (owned) return { mode: 'owned', stored: owned };
    if (related.length > 0) {
      const best = related.reduce((a, b) => {
        const sa = commonEntryPrefixLength(a.moves, restored);
        const sb = commonEntryPrefixLength(b.moves, restored);
        return sa !== sb ? (sa > sb ? a : b) : prefer(a, b);
      });
      return { mode: 'fork', stored: best };
    }
    return { mode: 'new', otherGameUnderId: byId !== null };
  }

  /**
   * Read the stored copy of an adopted game back and merge it with whatever happened since the reload. Settles in
   * every case; only a successful read lets the game be written (until then the recorder does not know what is
   * stored, and writing could erase it). A read error keeps the game unwritable, retries once, then waits for Retry.
   */
  private async hydrate(rec: Recording): Promise<void> {
    let resolution: Resolution | null = null;
    let readError: string | null = null;
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    if (db) {
      try {
        resolution = await this.resolve(db, rec);
      } catch (error) {
        readError = message(error);
      }
    } else {
      resolution = { mode: 'new', otherGameUnderId: false }; // no storage at all: every write reports 'unavailable'
    }
    rec.hydrating = false;
    if (resolution === null) {
      rec.hydrateError = readError ?? 'unknown error';
      const text = `The saved copy of this game could not be read back after the reload (${rec.hydrateError}), so nothing is saved over it yet – Retry reads it again. This tab's copy can still be downloaded.`;
      const record = this.build(rec);
      if (record) this.failures.set(rec.id, { rec, record, message: text }); // listed, downloadable and retried – also after NEW GAME
      if (rec === this.current) this.publish({ phase: 'failed', message: text, unsaved: this.unsavedList() });
      else this.publish({ unsaved: this.unsavedList() });
      if (!rec.autoReread && typeof setTimeout === 'function') {
        rec.autoReread = true;
        setTimeout(() => this.rehydrate(rec, false), REHYDRATE_DELAY_MS);
      }
      return;
    }
    rec.hydrateError = null;
    this.failures.delete(rec.id);
    const idBefore = rec.id;
    // Only what happened in THIS session counts as "played on" (the stored journal merged or copied in below does not).
    const playedHere = rec.playedHere || rec.touched.size > 0;
    if (resolution.mode === 'merge' || resolution.mode === 'owned') this.mergeStored(rec, resolution.stored, resolution.mode);
    else if (resolution.mode === 'fork') this.forkFrom(rec, resolution.stored);
    else {
      if (resolution.otherGameUnderId) rec.id = this.newId(); // the marker named another game
      rec.dirty = true; // nothing stored for this game yet
    }
    const storedCopy = resolution.mode === 'merge' || resolution.mode === 'owned';
    rec.untouchedFork = resolution.mode === 'fork' && !playedHere;
    // (a board played on here is judged as it is NOW: cards entered since the reload may have left the deleted line)
    if (!storedCopy && this.onDeletedLine(playedHere ? rec.game.actionHistory : (rec.restored ?? []))) {
      // the user deleted this game from History: it is not recorded again
      if (rec === this.current) {
        this.current = null;
        this.clearActive();
        this.clearTabMark();
        this.publish({ ...this.restingPhase(), gameId: null, revision: 0, savedRevision: 0, savedAt: null, unsaved: this.unsavedList() });
      } else {
        this.publish({ unsaved: this.unsavedList() }); // its "could not be read back" entry is gone with it
      }
      return;
    }
    if (rec.archivePending) {
      rec.archivePending = false;
      // archive (ABANDONED) a board that has a stored copy, the ONLY copy of a game ('new': nothing stored), or one that
      // was played on; only an untouched copy of another stored game is dropped
      if (storedCopy || resolution.mode === 'new' || playedHere) rec.dirty = true;
      else {
        rec.dirty = false;
        rec.saveWhenHydrated = false;
      }
    }
    if (rec === this.current) {
      if (rec.id !== idBefore) this.writeActive(rec);
      this.writeTabMark(rec);
      this.publish({ gameId: rec.id });
      if ((resolution.mode === 'merge' || resolution.mode === 'owned') && !rec.dirty) {
        this.publish({ phase: 'saved', revision: rec.revision, savedRevision: resolution.stored.revision, savedAt: resolution.stored.savedAt, message: null, unsaved: this.unsavedList() });
      } else if ((this.state.phase === 'failed' || this.state.phase === 'pending') && !this.failures.has(rec.id) && !rec.dirty) {
        this.publish({ ...this.restingPhase(), unsaved: this.unsavedList() }); // nothing to write: never a stuck "Saving…"
      }
    } else {
      this.publish({ unsaved: this.unsavedList() });
    }
    if (rec.discardWhenHydrated) {
      // Only a stored copy of THIS board is ours to remove; a fork or a new game was never written.
      if (resolution.mode === 'merge' || resolution.mode === 'owned') this.enqueue({ kind: 'delete', rec });
      return;
    }
    if (!rec.dirty) return;
    if (rec.saveWhenHydrated || rec !== this.current) {
      rec.saveWhenHydrated = false;
      this.commit(rec);
    } else {
      this.save();
    }
  }

  private rehydrate(rec: Recording, byUser: boolean): void {
    if (rec.hydrating || rec.hydrateError === null) return;
    if (!byUser && rec !== this.current && !rec.discardWhenHydrated && !rec.saveWhenHydrated && !this.failures.has(rec.id)) return;
    rec.hydrating = true;
    if (rec === this.current) this.publish({ phase: 'pending', message: null });
    void this.hydrate(rec);
  }

  private mergeStored(rec: Recording, stored: ReplayRecord, mode: 'merge' | 'owned'): void {
    const restored = rec.restored ?? [];
    const sameEntries = commonEntryPrefixLength(stored.moves, restored);
    const samePlacements = commonPrefixLength(stored.moves, restored);
    const trusted = Math.min(sameEntries, rec.storedPrefix);
    rec.id = stored.gameId;
    rec.synced = stored.revision;
    rec.revision = Math.max(rec.revision, stored.revision);
    rec.corrections += stored.summary.corrections;
    rec.engineErrors += stored.summary.engineErrors;
    rec.startedAt = stored.startedAt ?? rec.startedAt;
    if (rec.source === 'unknown' && stored.source !== 'unknown') {
      rec.source = stored.source;
      if (rec === this.current) this.writeActive(rec);
    }
    // A timer that ran out cannot be read off the board – carry it over.
    // (also over an ABANDONED set by NEW GAME before this read-back: the timer ran out first, and in real time)
    if (stored.outcome === 'TIMER_EXPIRED' && rec.outcomeOverride !== 'TIMER_EXPIRED') rec.outcomeOverride = 'TIMER_EXPIRED';

    rec.decisions = this.mergedDecisions(rec, stored, trusted, samePlacements);

    // Journal: what was stored (minus a trailing FINALISED – it is re-derived on every build); for an OWNED board,
    // the corrections and undo that were made before the reload but never saved, reconstructed; then RESTORED and
    // everything noted since, renumbered after the stored ids with their `supersedes` links kept.
    const storedJournal = [...stored.journal];
    while (storedJournal.length > 0 && storedJournal[storedJournal.length - 1]!.type === 'FINALISED') storedJournal.pop();
    let nextId = Math.max(0, ...stored.journal.map((e) => e.id)) + 1;
    const merged: JournalEntry[] = [...storedJournal];
    const cardEntryFor = (i: number): number | null => [...storedJournal].reverse().find((e) => e.type === 'CARD' && e.moveIndex === i)?.id ?? null;
    const notes: string[] = [];
    if (mode === 'owned') {
      for (let i = samePlacements; i < sameEntries; i++) {
        const move = restored[i];
        if (!move || move.kind !== 'CARD') continue;
        merged.push(
          journalEntry(nextId++, {
            type: 'CORRECTION',
            at: this.now(),
            moveIndex: i,
            move: cardMoveOf(move),
            supersedes: cardEntryFor(i),
            note: 'reconstructed on reload: this correction was made before the reload but its save was lost',
          }),
        );
        rec.corrections++;
      }
      if (stored.moves.length > sameEntries) {
        merged.push(
          journalEntry(nextId++, {
            type: 'UNDO',
            at: this.now(),
            moveIndex: sameEntries,
            note: `reconstructed on reload: moves ${sameEntries + 1}–${stored.moves.length} were undone before the reload but that save was lost`,
          }),
        );
        notes.push(`${stored.moves.length - sameEntries} saved move(s) had been undone`);
      }
    }
    if (restored.length > sameEntries) notes.push(`move(s) ${sameEntries + 1}–${restored.length} were not in the saved copy`);
    this.appendRenumbered(rec, merged, nextId, trusted, cardEntryFor, notes);

    // The stored copy differs from the board: it has to be rewritten, even if nothing else changes.
    if (stored.moves.length !== samePlacements || restored.length !== samePlacements) rec.dirty = true;
  }

  /**
   * The restored board conflicts with a stored copy of the same game that this tab cannot claim (another tab's newer
   * moves, or a board restored from another tab's older session). The stored copy is left untouched; this board
   * continues as a SEPARATE record, created only when something is played on it.
   */
  private forkFrom(rec: Recording, stored: ReplayRecord): void {
    const restored = rec.restored ?? [];
    const sameEntries = commonEntryPrefixLength(stored.moves, restored);
    const samePlacements = commonPrefixLength(stored.moves, restored);
    const trusted = Math.min(sameEntries, rec.storedPrefix);
    rec.id = this.newId();
    rec.synced = 0;
    rec.revision = 0;
    rec.startedAt = stored.startedAt ?? rec.startedAt;
    if (rec.source === 'unknown' && stored.source !== 'unknown') rec.source = stored.source;
    rec.decisions = this.mergedDecisions(rec, stored, trusted, samePlacements);
    // The shared history is copied (GAME_START and the entries of the moves both copies share), renumbered from 1.
    const copied: JournalEntry[] = [];
    const renumber = new Map<number, number>();
    for (const e of stored.journal) {
      const keep = e.type === 'GAME_START' || (e.moveIndex !== null && e.moveIndex < samePlacements && e.type !== 'UNDO');
      if (!keep) continue;
      const id = copied.length + 1;
      renumber.set(e.id, id);
      copied.push({ ...e, id, supersedes: e.supersedes === null ? null : renumber.get(e.supersedes) ?? null });
    }
    rec.corrections += copied.filter((e) => e.type === 'CORRECTION').length;
    const cardEntryFor = (i: number): number | null => [...copied].reverse().find((e) => e.type === 'CARD' && e.moveIndex === i)?.id ?? null;
    this.appendRenumbered(rec, copied, copied.length + 1, trusted, cardEntryFor, [
      `a saved copy of this game (${stored.gameId}, ${stored.moves.length} moves) has moves or placements this board does not, so it was left untouched and this board continues as a separate record from move ${sameEntries + 1}`,
    ]);
  }

  /** Decisions for the merged record: this session's captures win; before them, the stored copy's for the shared moves. */
  private mergedDecisions(rec: Recording, stored: ReplayRecord, trusted: number, samePlacements: number): (ReplayDecision | null)[] {
    const restored = rec.restored ?? [];
    const length = rec.game.actionHistory.length;
    const decisions = Array.from({ length }, (_, i) => {
      if (rec.touched.has(i)) return rec.decisions[i] ?? null;
      if (i < trusted) {
        let d = stored.decisions[i] ?? null;
        // the engine's own stored decision: a later tap back to its column restores it (risk block included)
        if (d && d.actionSource === 'engine-auto' && d.recommendedMove !== null) rec.engineDecisions.set(i, d);
        const engine = rec.engineDecisions.get(i) ?? null;
        const backToEngine = (m: CardMove): boolean => engine !== null && movesEqual(m, engine.recommendedMove);
        // same card, different placement: a correction the stored copy does not know – keep the engine's view
        const move = restored[i];
        if (d && i >= samePlacements && move) {
          const placed = cardMoveOf(move);
          if (placed) d = backToEngine(placed) ? engine : withCorrection(d, placed, null, GAME_RULES);
        }
        const late = rec.lateCorrections.get(i);
        if (!late) return d;
        return backToEngine(late.applied) ? engine : withCorrection(d, late.applied, late.game, GAME_RULES);
      }
      return rec.decisions[i] ?? null;
    });
    rec.lateCorrections.clear();
    return decisions;
  }

  /** Appends this session's journal (RESTORED + everything since) after `base`, renumbered from `nextId`. */
  private appendRenumbered(rec: Recording, base: JournalEntry[], nextId: number, trusted: number, cardEntryFor: (i: number) => number | null, notes: readonly string[]): void {
    const renumbered = new Map<number, number>();
    const merged = [...base];
    let id = nextId;
    for (const [i, entry] of rec.journal.entries()) {
      const newId = id++;
      renumbered.set(entry.id, newId);
      let supersedes = entry.supersedes === null ? null : renumbered.get(entry.supersedes) ?? null;
      if (entry.type === 'CORRECTION' && supersedes === null && entry.moveIndex !== null && entry.moveIndex < trusted) {
        supersedes = cardEntryFor(entry.moveIndex); // the corrected card was entered before the reload
      }
      const note = i === 0 && entry.type === 'RESTORED' && notes.length > 0 ? `${entry.note ?? 'session restored after a reload'}; ${notes.join('; ')}` : entry.note;
      merged.push({ ...entry, id: newId, supersedes, note });
    }
    rec.journal = merged;
  }
}

function firstTimestamp(game: GameState): number | null {
  const t = game.actionHistory[0]?.timestamp;
  return typeof t === 'number' && Number.isFinite(t) ? t : null;
}

function lastTimestamp(game: GameState): number | null {
  const t = game.actionHistory[game.actionHistory.length - 1]?.timestamp;
  return typeof t === 'number' && Number.isFinite(t) ? t : null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A recorder backed by memory – used by tests and by any environment without IndexedDB. */
export function createMemoryRecorder(deps: HistoryDeps = {}): HistoryRecorder {
  return new HistoryRecorder({ openDb: () => Promise.resolve(createMemoryReplayDb()), storage: null, tabStorage: null, ...deps });
}
