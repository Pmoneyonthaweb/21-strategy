/**
 * THE HISTORY RECORDER: turns the live game into exactly ONE saved record per game, off the input path.
 *
 * Invariants this file exists to guarantee:
 *  - ONE record per game. The id is minted when a nonempty game starts and is kept in localStorage, so a
 *    refresh, a restored session, a React StrictMode double-mount or a hot reload all continue the SAME
 *    record instead of creating a second one.
 *  - "Saved" means the write TRANSACTION COMPLETED (see replayDb.ts). A queued or failed write is never
 *    reported as saved, and the in-memory record stays downloadable so nothing is lost.
 *  - Writes are serialised and latest-wins: an older revision can never land on top of a newer one.
 *  - Undo, corrections and re-completion update the same record (revision bumps, journal grows). A game
 *    that ends, is undone and ends again is still one record, counted once.
 *  - Nothing here runs during the recommendation: the store calls note* synchronously (cheap bookkeeping)
 *    and the actual serialisation + write happen on an idle callback.
 *  - Simulations never reach this file: it is wired into the app store only, not into the engine.
 */
import type { CardMove, GameState, Rank, Recommendation } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import type { PresetId } from '../config/presets';
import { buildRecord, decisionFrom, holdDecision, journalEntry, withCorrection } from './recorder';
import { isEmptyGame, isFinal, outcomeOf, type JournalEntry, type ReplayDecision, type ReplayOutcome, type ReplayRecord, type ReplaySource } from './schema';
import { createMemoryReplayDb, openIndexedDbReplays, type ReplayDb } from './replayDb';
import { deleteFromDisk, diskMirror, mirrorToDisk } from './historySync';
import { importRecords, type ImportReport } from './importBackup';

/** Where the id of the game in progress lives, so a refresh keeps writing the same record. */
export const ACTIVE_KEY = 'twentyone.recording.v1';

export type HistoryPhase = 'idle' | 'pending' | 'saved' | 'failed' | 'unavailable';

export interface HistoryStatus {
  readonly phase: HistoryPhase;
  readonly gameId: string | null;
  readonly revision: number;
  readonly savedRevision: number;
  readonly savedAt: number | null;
  /** Set when the phase is 'failed' or 'unavailable' – shown to the user, never swallowed. */
  readonly message: string | null;
}

type Storage2 = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface HistoryDeps {
  readonly openDb?: () => Promise<ReplayDb>;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Runs the serialise + write step; default: requestIdleCallback / setTimeout. */
  readonly schedule?: (run: () => void) => void;
  readonly storage?: Storage2 | null;
  /** The rules the recorded games are scored with (default: the Triumph rules). One recorder per game preset. */
  readonly rules?: GameRules;
  /** localStorage key of the "game being recorded" marker (default ACTIVE_KEY – Triumph's historical key). Each preset needs its own. */
  readonly activeKey?: string;
  /** The engine preset recording (its engine id goes into every record's environment). */
  readonly presetId?: PresetId;
}

interface ActiveMeta {
  readonly id: string;
  readonly startedAt: number | null;
  readonly source: ReplaySource;
}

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

export class HistoryRecorder {
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly schedule: (run: () => void) => void;
  private readonly storage: Storage2 | null;
  readonly rules: GameRules;
  private readonly activeKey: string;
  private readonly presetId: PresetId | undefined;
  private dbPromise: Promise<ReplayDb>;
  private readonly openDb: () => Promise<ReplayDb>;
  private db: ReplayDb | null = null;
  private dbError: string | null = null;

  private readonly listeners = new Set<() => void>();
  private state: HistoryStatus = { phase: 'idle', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: null };

  // The game being recorded
  private id: string | null = null;
  private startedAt: number | null = null;
  private source: ReplaySource = 'real';
  private outcomeOverride: ReplayOutcome | null = null;
  private journal: JournalEntry[] = [];
  private decisions: (ReplayDecision | null)[] = [];
  private corrections = 0;
  private engineErrors = 0;
  private revision = 0;
  private game: GameState | null = null;

  // Write queue: the newest queued record per gameId (never coalesced across games)
  private readonly pending = new Map<string, ReplayRecord>();
  private writing = false;
  private scheduled = false;
  /** Kept so a failed save can still be downloaded or retried. */
  private lastBuilt: ReplayRecord | null = null;
  /** The record of the last write that failed – still offered for download, and re-queued by retry(). */
  private failed: ReplayRecord | null = null;
  /** Games the user (or an undo back to an empty board) removed: a write already in flight must not bring them back. */
  private readonly removed = new Set<string>();

  constructor(deps: HistoryDeps = {}) {
    this.now = deps.now ?? (() => Date.now());
    this.newId = deps.newId ?? defaultId;
    this.schedule = deps.schedule ?? defaultSchedule;
    this.storage = deps.storage === undefined ? defaultStorage() : deps.storage;
    this.rules = deps.rules ?? GAME_RULES;
    this.activeKey = deps.activeKey ?? ACTIVE_KEY;
    this.presetId = deps.presetId;
    this.openDb =
      deps.openDb ??
      (() =>
        openIndexedDbReplays({
          onCorrupt: (gameId, reason) => console.warn('[21] a saved game could not be read and was left untouched', gameId, reason),
        }));
    this.dbPromise = this.connect();
  }

  /** Open the database; a failure is shown (phase 'unavailable') and can be retried with reconnect(). */
  private connect(): Promise<ReplayDb> {
    let promise: Promise<ReplayDb>;
    try {
      promise = this.openDb();
    } catch (error) {
      promise = Promise.reject(error instanceof Error ? error : new Error(String(error))); // never crash the app's start
    }
    promise.then(
      (db) => {
        this.db = db;
      },
      (error: unknown) => {
        this.dbError = error instanceof Error ? error.message : String(error);
        this.publish({ phase: 'unavailable', message: `History storage is unavailable: ${this.dbError}` });
      },
    );
    return promise;
  }

  /** Try to open the database again after it failed (History's Retry). Nothing stored is touched. */
  reconnect(): void {
    if (!this.dbError) return;
    this.dbError = null;
    this.db = null;
    this.publish({ phase: 'idle', message: null });
    this.dbPromise = this.connect();
    this.dbPromise.then(() => this.retry(), () => undefined);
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

  // ---- game lifecycle -------------------------------------------------------

  /**
   * Called once at start-up with whatever session was restored. A nonempty restored game keeps the id
   * stored beside it (so refreshing never doubles a record); its earlier decisions are re-read from the
   * database, because the live Recommendation objects did not survive the reload.
   */
  adopt(game: GameState, source: ReplaySource): void {
    this.game = game;
    if (isEmptyGame(game)) {
      this.clearActive();
      return;
    }
    const meta = this.readActive();
    this.id = meta?.id ?? this.newId();
    this.startedAt = meta?.startedAt ?? firstTimestamp(game);
    this.source = meta ? meta.source : source;
    this.journal = [journalEntry(1, { type: 'RESTORED', at: this.now(), note: 'session restored after a reload' })];
    this.decisions = game.actionHistory.map(() => null);
    this.writeActive();
    this.publish({ gameId: this.id, phase: this.state.phase === 'unavailable' ? 'unavailable' : 'idle' });
    // The save waits for hydration: writing first would overwrite the stored decisions, journal and
    // correction count with the empty ones a reloaded session starts with.
    void this.hydrateFromDb(game).then(() => this.save());
  }

  /** A nonempty previous game is archived before the new one begins. */
  startNewGame(previous: GameState | null, source: ReplaySource): void {
    if (previous && !isEmptyGame(previous)) {
      this.game = previous;
      if (!isFinal(this.currentOutcome(previous))) this.outcomeOverride = 'ABANDONED';
      this.appendJournal({ type: 'NEW_GAME', at: this.now(), note: 'replaced by a new game' });
      this.saveNow();
    }
    this.resetForNewGame(source);
  }

  private resetForNewGame(source: ReplaySource): void {
    this.id = null;
    this.startedAt = null;
    this.source = source;
    this.outcomeOverride = null;
    this.journal = [];
    this.decisions = [];
    this.corrections = 0;
    this.revision = 0;
    this.game = null;
    this.lastBuilt = null;
    this.engineErrors = 0;
    this.clearActive();
    // A game whose save failed must not be forgotten just because the next one started: the status keeps
    // saying so, retry() still re-queues that record, and it is still downloadable.
    this.publish(
      this.failed
        ? { phase: 'failed', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: `The previous game (${this.failed.summary.cardsPlayed} cards) was NOT saved – retry, or download it before it is lost.` }
        : { phase: this.dbError ? 'unavailable' : 'idle', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: null },
    );
  }

  /**
   * The kind of the NEXT game. A game already being recorded keeps the source it started with – leaving
   * practice mode half way through must not turn a practice hand into a real result.
   */
  setSource(source: ReplaySource): void {
    if (this.id) return;
    this.source = source;
  }

  noteEngineError(): void {
    this.engineErrors++;
  }

  // ---- per-move bookkeeping (called synchronously by the store, after publish) ----

  noteCard(game: GameState, rec: Recommendation | null, card: Rank): void {
    this.ensureStarted(game);
    const index = game.actionHistory.length - 1;
    this.decisions[index] = rec ? decisionFrom(index, rec, game, this.rules) : null;
    this.appendJournal({ type: 'CARD', at: this.now(), moveIndex: index, card, move: rec ? rec.move : null });
    this.save();
  }

  noteHold(game: GameState): void {
    this.ensureStarted(game);
    const index = game.actionHistory.length - 1;
    this.decisions[index] = holdDecision(index);
    const move = game.actionHistory[index]?.actualMove ?? null;
    this.appendJournal({ type: 'HOLD', at: this.now(), moveIndex: index, move: move && move.type !== 'HOLD' ? move : null });
    this.save();
  }

  noteCorrection(game: GameState, applied: CardMove): void {
    this.ensureStarted(game);
    const index = game.actionHistory.length - 1;
    this.decisions[index] = withCorrection(this.decisions[index] ?? null, applied, game, this.rules);
    this.corrections++;
    const cardEntry = [...this.journal].reverse().find((e) => e.type === 'CARD' && e.moveIndex === index) ?? null;
    this.appendJournal({
      type: 'CORRECTION',
      at: this.now(),
      moveIndex: index,
      move: applied,
      supersedes: cardEntry ? cardEntry.id : null,
      note: 'the player placed the card elsewhere',
    });
    this.save();
  }

  noteUndo(game: GameState): void {
    this.game = game;
    if (!this.id) return;
    if (isEmptyGame(game)) {
      // Undone back to an empty board: nothing was played, so the record is removed rather than left
      // behind as an IN_PROGRESS game with moves that no longer exist.
      const id = this.id;
      this.pending.delete(id);
      if (this.failed?.gameId === id) this.failed = null;
      void this.dropRecord(id);
      this.resetForNewGame(this.source);
      return;
    }
    this.decisions.length = Math.min(this.decisions.length, game.actionHistory.length);
    // An undo can un-end a finished game: the record goes back to IN_PROGRESS unless the state says otherwise.
    if (this.outcomeOverride && !game.gameOver) this.outcomeOverride = null;
    this.appendJournal({ type: 'UNDO', at: this.now(), moveIndex: game.actionHistory.length });
    this.save();
  }

  /**
   * 21 Blitz: the player used the GAME's Undo (the latest placement taken back). The board goes back one step like an
   * app undo, but the journal says what it was – the two are different things in the real game.
   */
  noteGameUndo(game: GameState): void {
    this.game = game;
    if (!this.id) return;
    if (isEmptyGame(game)) {
      const id = this.id;
      this.pending.delete(id);
      if (this.failed?.gameId === id) this.failed = null;
      void this.dropRecord(id);
      this.resetForNewGame(this.source);
      return;
    }
    this.decisions.length = Math.min(this.decisions.length, game.actionHistory.length);
    if (this.outcomeOverride && !game.gameOver) this.outcomeOverride = null;
    this.appendJournal({ type: 'GAME_UNDO', at: this.now(), moveIndex: game.actionHistory.length, note: "the player used the game's Undo" });
    this.save();
  }

  /** 21 Blitz: the player looked at the next card (`card`), or cleared that observation (null). */
  noteObservedNext(game: GameState, card: Rank | null): void {
    this.ensureStarted(game);
    if (!this.id) return;
    this.appendJournal({ type: 'OBSERVED_NEXT', at: this.now(), moveIndex: game.actionHistory.length, card, note: card ? 'the player looked at the next card' : 'next-card observation cleared' });
    this.save();
  }

  /** The practice/real timer ran out. The game itself keeps going; the record notes when time was up. */
  noteTimerExpired(game: GameState): void {
    this.game = game;
    if (!this.id || isEmptyGame(game)) return;
    if (!game.gameOver) this.outcomeOverride = 'TIMER_EXPIRED';
    this.appendJournal({ type: 'TIMER_END', at: this.now(), note: 'the timer expired' });
    this.save();
  }

  /** Any other state change (the store publishes one snapshot per transition). */
  sync(game: GameState): void {
    if (!this.id && isEmptyGame(game)) return;
    this.ensureStarted(game);
    this.save();
  }

  private ensureStarted(game: GameState): void {
    this.game = game;
    if (this.id || isEmptyGame(game)) return;
    this.id = this.newId();
    this.startedAt = firstTimestamp(game) ?? this.now();
    this.journal = [journalEntry(1, { type: 'GAME_START', at: this.startedAt })];
    this.decisions = game.actionHistory.map(() => null);
    this.writeActive();
    this.publish({ gameId: this.id, revision: 0, savedRevision: 0, savedAt: null, phase: this.dbError ? 'unavailable' : 'idle' });
  }

  private appendJournal(input: Parameters<typeof journalEntry>[1]): void {
    const id = (this.journal[this.journal.length - 1]?.id ?? 0) + 1;
    this.journal = [...this.journal, journalEntry(id, input)];
  }

  // ---- record building ------------------------------------------------------

  private currentOutcome(game: GameState): ReplayOutcome {
    const natural = outcomeOf(game);
    if (natural !== 'IN_PROGRESS') return natural;
    return this.outcomeOverride ?? 'IN_PROGRESS';
  }

  /**
   * The record of the game being recorded right now, or null. ONLY this is ever written: falling back to an
   * older record here used to let a stale copy be written back over a newer one (or resurrect a deleted game).
   */
  private buildActive(): ReplayRecord | null {
    const game = this.game;
    if (!game || !this.id || isEmptyGame(game)) return null;
    const outcome = this.currentOutcome(game);
    const record = buildRecord({
      gameId: this.id,
      revision: this.revision + 1,
      game,
      decisions: this.decisions,
      journal: isFinal(outcome) ? [...this.journal, journalEntry((this.journal[this.journal.length - 1]?.id ?? 0) + 1, { type: 'FINALISED', at: this.now(), note: outcome })] : this.journal,
      source: this.source,
      outcome,
      startedAt: this.startedAt,
      endedAt: isFinal(outcome) ? lastTimestamp(game) ?? this.now() : null,
      savedAt: this.now(),
      provenance: 'app · live play',
      corrections: this.corrections,
      engineErrors: this.engineErrors,
      rules: this.rules,
      presetId: this.presetId,
    });
    this.lastBuilt = record;
    return record;
  }

  /** What the UI can offer for download right now: the live game, else the last one built, else a failed save. */
  buildCurrent(): ReplayRecord | null {
    return this.buildActive() ?? this.lastBuilt ?? this.failed;
  }

  // ---- writing --------------------------------------------------------------

  /** Queue a save on the next idle callback (coalesces a burst of fast inputs into one write). */
  private save(): void {
    if (!this.id) return;
    // Mark it unsaved NOW: otherwise the game-over sheet still reads "Saved to History" from the previous
    // card while the final card is only queued.
    if (this.state.phase === 'saved' || this.state.phase === 'idle') this.publish({ phase: 'pending' });
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.saveNow();
    });
  }

  /** Build and enqueue immediately (used when the app is about to lose the state: new game, page hide). */
  saveNow(): void {
    const record = this.buildActive();
    if (!record) return;
    this.revision = record.revision;
    this.pending.set(record.gameId, record);
    if (record.gameId === this.id) this.publish({ phase: 'pending', revision: record.revision, gameId: record.gameId });
    void this.drain();
  }

  /**
   * One writer at a time, newest revision per GAME.
   *
   * Coalescing is per gameId, never across games: the first write of a session has to await the database
   * handle, and the game that starts in the meantime queues its own record. Dropping "the older queued
   * record" would then throw away the game that just finished – which is exactly what pressing NEW GAME
   * the instant a deck ends used to do.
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
        // Whatever is queued for THIS game now is the newest revision of it; older ones never reach storage.
        const record = this.pending.get(gameId)!;
        this.pending.delete(gameId);
        try {
          // Another tab (or another writer) may be further along in the same game. Writing our copy would
          // delete its moves, so we stand down instead and say so – IndexedDB is shared per browser profile.
          // A delete can land while this write is in flight; writing now would resurrect the game.
          if (this.removed.has(record.gameId)) continue;
          const stored = await db.get(record.gameId).catch(() => null);
          if (stored && stored.revision > record.revision) {
            this.publish({
              phase: 'failed',
              message: 'Not saved – this game is open in another tab which is further along. Close the other tab, or download the replay from History.',
            });
            this.failed = record;
            return;
          }
          // Re-checked after every await: the delete may have landed while this write was in flight.
          if (this.removed.has(record.gameId)) continue;
          await db.put(record);
          // Committed in the browser: now the durable disk copy (off this path, latest revision wins).
          mirrorToDisk(record);
          if (this.removed.has(record.gameId)) {
            await db.delete(record.gameId).catch(() => undefined);
            continue;
          }
          // Only now is it really saved: replayDb resolves on transaction completion, not on request success.
          if (this.failed?.gameId === record.gameId) this.failed = null;
          // Attribute the result to the game that was WRITTEN, re-checked now: the active game may have
          // changed while the transaction was in flight.
          if (record.gameId === this.id && record.revision >= this.state.savedRevision) {
            this.publish({ phase: this.pending.has(gameId) ? 'pending' : 'saved', savedRevision: record.revision, savedAt: record.savedAt, message: null });
          }
        } catch (error) {
          // Keep the record: retry() re-queues it, and it stays downloadable.
          this.failed = record;
          this.publish({ phase: 'failed', message: `${record.gameId === this.id ? 'Not saved' : 'The previous game was not saved'}: ${message(error)}` });
          return;
        }
      }
    } finally {
      this.writing = false;
    }
  }

  /** Try the failed write again (the UI offers this next to Download replay). */
  retry(): void {
    if (this.dbError) {
      this.reconnect();
      return;
    }
    if (this.state.phase !== 'failed' && this.state.phase !== 'unavailable') return;
    if (this.failed) this.pending.set(this.failed.gameId, this.failed);
    this.saveNow();
    void this.drain();
  }

  // ---- reading --------------------------------------------------------------

  /**
   * Every saved game. REJECTS when the database cannot be read – an unreadable history must never be shown (or
   * treated) as an empty one.
   */
  async list(): Promise<readonly ReplayRecord[]> {
    return (await this.requireDb()).list();
  }

  private async requireDb(): Promise<ReplayDb> {
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    if (!db) throw new Error(`History storage is unavailable${this.dbError ? `: ${this.dbError}` : ''}. Nothing was deleted.`);
    return db;
  }

  /** Restore games from a backup (validated, deduplicated by gameId, never older over newer, never the game on screen). */
  async importBackup(candidates: readonly unknown[]): Promise<ImportReport & { diskCopies: number }> {
    const report = await importRecords(await this.requireDb(), candidates, this.id);
    let diskCopies = 0;
    const disk = diskMirror();
    for (const rec of report.written) {
      if (!disk) break;
      // an explicit import also brings back a game that was deleted earlier
      if ((await disk.put(rec, { restore: true }).catch(() => null)) === 'written') diskCopies++;
    }
    return { ...report, diskCopies };
  }

  async remove(gameId: string): Promise<void> {
    if (gameId === this.id) {
      // Deleting it would only bring it back on the next card, and the player is still looking at it.
      throw new Error('This game is on screen and still being recorded – start a new game before deleting it.');
    }
    this.removed.add(gameId);
    this.pending.delete(gameId);
    if (this.failed?.gameId === gameId) this.failed = null;
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    if (!db) throw new Error('History storage is unavailable – nothing was deleted.');
    await db.delete(gameId);
    await deleteFromDisk(gameId);
  }

  /** Remove a record we ourselves decided is not a game (an undo back to an empty board). Never throws. */
  private async dropRecord(gameId: string): Promise<void> {
    this.removed.add(gameId);
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    if (!db) return;
    await db.delete(gameId).catch(() => undefined);
    await deleteFromDisk(gameId).catch(() => undefined);
  }

  /** The id of the game being recorded right now (so the History list can label it "in progress"). */
  activeId(): string | null {
    return this.id;
  }

  // ---- active-game marker (survives a refresh) ------------------------------

  private readActive(): ActiveMeta | null {
    try {
      const raw = this.storage?.getItem(this.activeKey) ?? null;
      if (!raw) return null;
      const meta = JSON.parse(raw) as Partial<ActiveMeta>;
      if (typeof meta.id !== 'string' || !meta.id) return null;
      return { id: meta.id, startedAt: typeof meta.startedAt === 'number' ? meta.startedAt : null, source: (meta.source as ReplaySource) ?? 'unknown' };
    } catch {
      return null;
    }
  }

  private writeActive(): void {
    if (!this.id) return;
    try {
      this.storage?.setItem(this.activeKey, JSON.stringify({ id: this.id, startedAt: this.startedAt, source: this.source } satisfies ActiveMeta));
    } catch {
      /* the recording still works in memory; the id simply will not survive a reload */
    }
  }

  private clearActive(): void {
    try {
      this.storage?.removeItem(this.activeKey);
    } catch {
      /* ignore */
    }
  }

  /** Re-attach the decisions and journal already stored for this game (they do not survive a reload). */
  private async hydrateFromDb(game: GameState): Promise<void> {
    const id = this.id;
    if (!id) return;
    const db = this.db ?? (await this.dbPromise.catch(() => null));
    if (!db || this.id !== id) return;
    const stored = await db.get(id).catch(() => null);
    if (!stored || this.id !== id || this.game !== game) return;
    if (stored.moves.length > game.actionHistory.length) return; // the stored record is ahead: leave it alone
    this.revision = Math.max(this.revision, stored.revision);
    this.corrections = Math.max(this.corrections, stored.summary.corrections);
    this.startedAt = stored.startedAt ?? this.startedAt;
    this.decisions = game.actionHistory.map((_, i) => stored.decisions[i] ?? this.decisions[i] ?? null);
    const nextId = (stored.journal[stored.journal.length - 1]?.id ?? 0) + 1;
    this.journal = [...stored.journal, journalEntry(nextId, { type: 'RESTORED', at: this.now(), note: 'session restored after a reload' })];
    this.publish({ revision: this.revision, savedRevision: stored.revision, savedAt: stored.savedAt });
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
  return new HistoryRecorder({ openDb: () => Promise.resolve(createMemoryReplayDb()), storage: null, ...deps });
}
