/**
 * THE HOSTED HISTORY RECORDER – the same guarantees as the local recorder (src/replay/historyService.ts: one record
 * per game, revisions that only go up, "Saved" only after the write succeeded, nothing lost on failure), with the
 * server as the source of truth instead of IndexedDB:
 *
 *  - every accepted move queues a PUT /api/games/:id with the next revision; writes are serialised per game and
 *    coalesced (a burst of fast inputs is one write with the latest revision);
 *  - a failed write is retried automatically with back-off, can be retried by hand, and the record stays
 *    downloadable; a 409 from a newer revision (another tab further along) is reported, never overwritten;
 *  - the queued record is mirrored in localStorage under the ACCOUNT's key, so a reload or a closed tab replays
 *    the write – and another account on the same browser never sees it.
 *
 * The record contains no engine internals: the server strips them anyway (shared/sanitise.ts), but the client
 * never has them to begin with – a decision here is the move, who chose it and how long it took to arrive.
 */
import type { CardMove, GameState, Rank, Recommendation } from '../types/game';
import { rulesVersion, totalDeckSize, type GameRules } from '../config/gameRules';
import { REPLAY_SCHEMA_VERSION, initialStateOf, isEmptyGame, isFinal, outcomeOf, summaryOf, type JournalEntry, type ReplayDecision, type ReplayOutcome, type ReplayRecord, type ReplaySource } from '../replay/schema';
import { journalEntry } from './hostedJournal';
import type { EngineInfo, GameKind, PutGameResponse } from '../../shared/api';
import { api, ApiError } from './api';

export const HOSTED_APP_VERSION = '2.0.0';

export type HistoryPhase = 'idle' | 'pending' | 'saved' | 'failed' | 'unavailable';

export interface HistoryStatus {
  readonly phase: HistoryPhase;
  readonly gameId: string | null;
  readonly revision: number;
  readonly savedRevision: number;
  readonly savedAt: number | null;
  readonly message: string | null;
}

export interface HostedHistoryDeps {
  readonly accountId: string;
  readonly kind: GameKind;
  readonly rules: GameRules;
  readonly engine: EngineInfo | null;
  readonly now?: () => number;
  readonly newId?: () => string;
  readonly schedule?: (run: () => void) => void;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** The write (default: PUT /api/games/:id). Tests inject one. */
  readonly put?: (gameId: string, revision: number, record: ReplayRecord) => Promise<PutGameResponse>;
  readonly retryDelaysMs?: readonly number[];
}

function defaultSchedule(run: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => run(), { timeout: 800 });
  else setTimeout(run, 40);
}

function defaultId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let s = 'g_';
  for (const b of bytes) s += 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62];
  return s;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

async function defaultPut(gameId: string, revision: number, record: ReplayRecord): Promise<PutGameResponse> {
  try {
    return await api.put<PutGameResponse>(`/api/games/${encodeURIComponent(gameId)}`, { revision, record }, { timeoutMs: 20_000 });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'CONFLICT' && typeof error.body['storedRevision'] === 'number') return { ok: false, conflict: true, storedRevision: error.body['storedRevision'] as number };
    throw error;
  }
}

/** The decision snapshot the hosted app records: what was recommended and applied, who chose it, and the latency. */
export function hostedDecision(moveIndex: number, rec: Recommendation | null, actionSource: ReplayDecision['actionSource']): ReplayDecision {
  return {
    moveIndex,
    engine: null,
    engineLabel: null,
    action: rec ? rec.action : null,
    recommendedMove: rec ? rec.move : null,
    appliedMove: rec ? rec.move : null,
    actionSource,
    value: null,
    valueUnits: null,
    confidence: null,
    depth: null,
    retrievalMs: rec ? rec.decisionMs : null,
    computeMs: null,
    computeWasBackground: null,
    searchSource: null,
    exact: null,
    nodes: null,
    nodesMeaning: null,
    ttHitRate: null,
    leafEvals: null,
    extensions: null,
    tacticalBudget: null,
    timedOut: null,
    searchIncomplete: null,
    engineThrew: null,
    alternatives: null,
    reasons: null,
    risk: null,
    endgame: null,
    bustClass: rec?.bustClass ?? null,
    knownNext: rec?.knownNext ?? null,
  };
}

export interface HostedRecordInput {
  readonly gameId: string;
  readonly revision: number;
  readonly game: GameState;
  readonly decisions: readonly (ReplayDecision | null)[];
  readonly journal: readonly JournalEntry[];
  readonly source: ReplaySource;
  readonly outcome: ReplayOutcome;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly savedAt: number | null;
  readonly corrections: number;
  readonly rules: GameRules;
  readonly kind: GameKind;
  readonly engine: EngineInfo | null;
}

export function buildHostedRecord(input: HostedRecordInput): ReplayRecord {
  const moves = input.game.actionHistory;
  return {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    gameId: input.gameId,
    revision: input.revision,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    savedAt: input.savedAt,
    outcome: input.outcome,
    source: input.source,
    provenance: 'hosted app · live play',
    environment: {
      appVersion: HOSTED_APP_VERSION,
      engineId: input.engine?.id ?? null,
      engineLabel: input.engine?.name ?? null,
      modelName: null,
      searchConfig: null,
      liveTimeBudgetMs: null,
      rulesVersion: rulesVersion(input.rules),
      rules: JSON.parse(JSON.stringify(input.rules)) as unknown,
      deck: { size: totalDeckSize(input.rules), counts: [...input.rules.deckComposition] },
      preset: input.kind,
    },
    initialState: initialStateOf(input.game, input.rules),
    journal: input.journal,
    moves,
    decisions: moves.map((_, i) => input.decisions[i] ?? null),
    summary: summaryOf(input.game, { corrections: input.corrections, engineErrors: 0, deckSize: totalDeckSize(input.rules) }),
    analysis: null,
  };
}

interface PendingWrite {
  readonly gameId: string;
  readonly revision: number;
  readonly record: ReplayRecord;
}

export class HostedHistoryRecorder {
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly schedule: (run: () => void) => void;
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private readonly put: NonNullable<HostedHistoryDeps['put']>;
  private readonly retryDelays: readonly number[];
  readonly rules: GameRules;
  readonly kind: GameKind;
  private engine: EngineInfo | null;
  private readonly pendingKey: string;

  private readonly listeners = new Set<() => void>();
  private state: HistoryStatus = { phase: 'idle', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: null };

  private id: string | null = null;
  private startedAt: number | null = null;
  private source: ReplaySource = 'real';
  private outcomeOverride: ReplayOutcome | null = null;
  private journal: JournalEntry[] = [];
  private decisions: (ReplayDecision | null)[] = [];
  private corrections = 0;
  private revision = 0;
  private game: GameState | null = null;

  private readonly pending = new Map<string, PendingWrite>();
  private writing = false;
  private scheduled = false;
  private lastBuilt: ReplayRecord | null = null;
  private failed: PendingWrite | null = null;
  private failures = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(deps: HostedHistoryDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.newId = deps.newId ?? defaultId;
    this.schedule = deps.schedule ?? defaultSchedule;
    this.storage = deps.storage === undefined ? defaultStorage() : deps.storage;
    this.put = deps.put ?? defaultPut;
    this.retryDelays = deps.retryDelaysMs ?? [2_000, 5_000, 10_000, 20_000, 30_000];
    this.rules = deps.rules;
    this.kind = deps.kind;
    this.engine = deps.engine;
    this.pendingKey = `sp.pending.${deps.accountId}.${deps.kind}`;
    // a write that never completed before the last unload is replayed now
    const stored = this.readPending();
    if (stored) {
      this.pending.set(stored.gameId, stored);
      this.publish({ phase: 'pending', gameId: this.state.gameId, message: null });
      void this.drain();
    }
  }

  readonly getStatus = (): HistoryStatus => this.state;
  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private publish(patch: Partial<HistoryStatus>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  setEngine(engine: EngineInfo | null): void {
    this.engine = engine;
  }

  activeId(): string | null {
    return this.id;
  }

  activeRevision(): number {
    return this.revision;
  }

  // ---- lifecycle ------------------------------------------------------------------------------------

  /** Continue a game restored from the server or the local cache: same id, revisions continue from `revision`. */
  adopt(game: GameState, gameId: string, revision: number, journal: readonly JournalEntry[], decisions: readonly (ReplayDecision | null)[], startedAt: number | null, source: ReplaySource): void {
    this.game = game;
    if (isEmptyGame(game)) return;
    this.id = gameId;
    this.revision = revision;
    this.startedAt = startedAt ?? firstTimestamp(game);
    this.source = source;
    this.outcomeOverride = null;
    this.corrections = journal.filter((e) => e.type === 'CORRECTION').length;
    this.decisions = game.actionHistory.map((_, i) => decisions[i] ?? null);
    const nextId = (journal[journal.length - 1]?.id ?? 0) + 1;
    this.journal = [...journal, journalEntry(nextId, { type: 'RESTORED', at: this.now(), note: 'session restored' })];
    this.publish({ gameId: this.id, revision: this.revision, savedRevision: this.revision, savedAt: null, phase: 'saved', message: null });
  }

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
    this.publish(
      this.failed
        ? { phase: 'failed', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: `The previous game (${this.failed.record.summary.cardsPlayed} cards) is not saved yet – it will be retried; you can also download it.` }
        : { phase: 'idle', gameId: null, revision: 0, savedRevision: 0, savedAt: null, message: null },
    );
  }

  // ---- per-move bookkeeping -------------------------------------------------------------------------

  noteCard(game: GameState, rec: Recommendation | null, card: Rank): void {
    this.ensureStarted(game);
    const index = game.actionHistory.length - 1;
    this.decisions[index] = hostedDecision(index, rec, 'engine-auto');
    this.appendJournal({ type: 'CARD', at: this.now(), moveIndex: index, card, move: rec ? rec.move : null });
    this.save();
  }

  noteHold(game: GameState): void {
    this.ensureStarted(game);
    const index = game.actionHistory.length - 1;
    this.decisions[index] = hostedDecision(index, null, 'player-hold');
    const move = game.actionHistory[index]?.actualMove ?? null;
    this.appendJournal({ type: 'HOLD', at: this.now(), moveIndex: index, move: move && move.type !== 'HOLD' ? move : null });
    this.save();
  }

  noteCorrection(game: GameState, applied: CardMove): void {
    this.ensureStarted(game);
    const index = game.actionHistory.length - 1;
    const prev = this.decisions[index] ?? null;
    this.decisions[index] = { ...hostedDecision(index, null, 'player-corrected'), action: prev?.action ?? null, recommendedMove: prev?.recommendedMove ?? null, appliedMove: applied, retrievalMs: prev?.retrievalMs ?? null, bustClass: prev?.bustClass ?? null, knownNext: prev?.knownNext ?? null };
    this.corrections++;
    const cardEntry = [...this.journal].reverse().find((e) => e.type === 'CARD' && e.moveIndex === index) ?? null;
    this.appendJournal({ type: 'CORRECTION', at: this.now(), moveIndex: index, move: applied, supersedes: cardEntry ? cardEntry.id : null, note: 'the player placed the card elsewhere' });
    this.save();
  }

  noteUndo(game: GameState): void {
    this.game = game;
    if (!this.id) return;
    if (isEmptyGame(game)) {
      void this.dropRecord(this.id);
      this.resetForNewGame(this.source);
      return;
    }
    this.decisions.length = Math.min(this.decisions.length, game.actionHistory.length);
    if (this.outcomeOverride && !game.gameOver) this.outcomeOverride = null;
    this.appendJournal({ type: 'UNDO', at: this.now(), moveIndex: game.actionHistory.length });
    this.save();
  }

  noteGameUndo(game: GameState): void {
    this.game = game;
    if (!this.id) return;
    if (isEmptyGame(game)) {
      void this.dropRecord(this.id);
      this.resetForNewGame(this.source);
      return;
    }
    this.decisions.length = Math.min(this.decisions.length, game.actionHistory.length);
    if (this.outcomeOverride && !game.gameOver) this.outcomeOverride = null;
    this.appendJournal({ type: 'GAME_UNDO', at: this.now(), moveIndex: game.actionHistory.length, note: "the player used the game's Undo" });
    this.save();
  }

  noteObservedNext(game: GameState, card: Rank | null): void {
    this.ensureStarted(game);
    if (!this.id) return;
    this.appendJournal({ type: 'OBSERVED_NEXT', at: this.now(), moveIndex: game.actionHistory.length, card, note: card ? 'the player looked at the next card' : 'next-card observation cleared' });
    this.save();
  }

  private ensureStarted(game: GameState): void {
    this.game = game;
    if (this.id || isEmptyGame(game)) return;
    this.id = this.newId();
    this.startedAt = firstTimestamp(game) ?? this.now();
    this.journal = [journalEntry(1, { type: 'GAME_START', at: this.startedAt })];
    this.decisions = game.actionHistory.map(() => null);
    this.revision = 0;
    this.publish({ gameId: this.id, revision: 0, savedRevision: 0, savedAt: null, phase: 'idle', message: null });
  }

  private appendJournal(input: Parameters<typeof journalEntry>[1]): void {
    const id = (this.journal[this.journal.length - 1]?.id ?? 0) + 1;
    this.journal = [...this.journal, journalEntry(id, input)];
  }

  // ---- records ---------------------------------------------------------------------------------------

  private currentOutcome(game: GameState): ReplayOutcome {
    const natural = outcomeOf(game);
    if (natural !== 'IN_PROGRESS') return natural;
    return this.outcomeOverride ?? 'IN_PROGRESS';
  }

  private buildActive(): ReplayRecord | null {
    const game = this.game;
    if (!game || !this.id || isEmptyGame(game)) return null;
    const outcome = this.currentOutcome(game);
    const record = buildHostedRecord({
      gameId: this.id,
      revision: this.revision + 1,
      game,
      decisions: this.decisions,
      journal: isFinal(outcome) ? [...this.journal, journalEntry((this.journal[this.journal.length - 1]?.id ?? 0) + 1, { type: 'FINALISED', at: this.now(), note: outcome })] : this.journal,
      source: this.source,
      outcome,
      startedAt: this.startedAt,
      endedAt: isFinal(outcome) ? (lastTimestamp(game) ?? this.now()) : null,
      savedAt: this.now(),
      corrections: this.corrections,
      rules: this.rules,
      kind: this.kind,
      engine: this.engine,
    });
    this.lastBuilt = record;
    return record;
  }

  buildCurrent(): ReplayRecord | null {
    return this.buildActive() ?? this.lastBuilt ?? this.failed?.record ?? null;
  }

  /** What the local cache keeps beside the session so a reload continues the same record. */
  journalSnapshot(): { journal: readonly JournalEntry[]; decisions: readonly (ReplayDecision | null)[]; startedAt: number | null; source: ReplaySource } {
    return { journal: this.journal, decisions: this.decisions, startedAt: this.startedAt, source: this.source };
  }

  // ---- writing ----------------------------------------------------------------------------------------

  private save(): void {
    if (!this.id || this.disposed) return;
    if (this.state.phase === 'saved' || this.state.phase === 'idle') this.publish({ phase: 'pending' });
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.saveNow();
    });
  }

  saveNow(): void {
    if (this.disposed) return;
    const record = this.buildActive();
    if (!record) return;
    this.revision = record.revision;
    const write = { gameId: record.gameId, revision: record.revision, record };
    this.pending.set(record.gameId, write);
    this.writePending(write);
    if (record.gameId === this.id) this.publish({ phase: 'pending', revision: record.revision, gameId: record.gameId });
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.writing) return;
    this.writing = true;
    try {
      while (this.pending.size > 0 && !this.disposed) {
        const gameId = this.pending.keys().next().value!;
        const write = this.pending.get(gameId)!;
        this.pending.delete(gameId);
        try {
          const result = await this.put(write.gameId, write.revision, write.record);
          if (!result.ok) {
            if (result.storedRevision >= write.revision && this.pending.get(gameId) === undefined) {
              // the server has this revision (a retried write that had in fact landed) or a newer one (another tab)
              if (result.storedRevision > write.revision) {
                this.failed = write;
                this.publish({ phase: 'failed', message: 'Not saved – this game is open in another tab which is further along. Close the other tab, or download the replay from History.' });
                return;
              }
            }
            this.clearPending(write);
            if (write.gameId === this.id && write.revision >= this.state.savedRevision) this.publish({ phase: this.pending.has(gameId) ? 'pending' : 'saved', savedRevision: write.revision, savedAt: this.now(), message: null });
            continue;
          }
          this.failures = 0;
          if (this.failed?.gameId === write.gameId) this.failed = null;
          this.clearPending(write);
          if (write.gameId === this.id && write.revision >= this.state.savedRevision) {
            this.publish({ phase: this.pending.has(gameId) ? 'pending' : 'saved', savedRevision: write.revision, savedAt: Date.parse(result.savedAt) || this.now(), message: null });
          }
        } catch (error) {
          this.failed = write;
          this.failures++;
          const e = error as ApiError;
          // Not retried: suspension, an unusable record, and EXPIRED access (saves need an active subscription; the
          // write stays in the account's local mirror and is replayed after the renewal).
          const permanent = e instanceof ApiError && (e.code === 'ACCESS_DISABLED' || e.code === 'INVALID_REQUEST' || e.code === 'ACCESS_EXPIRED');
          const expired = e instanceof ApiError && e.code === 'ACCESS_EXPIRED';
          this.publish({
            phase: permanent ? 'unavailable' : 'failed',
            message: expired
              ? 'Not saved – your access has expired. The game is kept on this device and will be saved after a renewal.'
              : `${write.gameId === this.id ? 'Not saved' : 'The previous game was not saved'}: ${e instanceof Error ? e.message : String(error)}${permanent ? '' : ' – retrying…'}`,
          });
          if (!permanent) this.scheduleRetry();
          return;
        }
      }
    } finally {
      this.writing = false;
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== null || this.disposed) return;
    const delay = this.retryDelays[Math.min(this.failures - 1, this.retryDelays.length - 1)] ?? 30_000;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.retry();
    }, delay);
  }

  retry(): void {
    if (this.disposed) return;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.failed && !this.pending.has(this.failed.gameId)) this.pending.set(this.failed.gameId, this.failed);
    if (this.id) this.saveNow();
    else void this.drain();
  }

  private async dropRecord(gameId: string): Promise<void> {
    this.pending.delete(gameId);
    if (this.failed?.gameId === gameId) this.failed = null;
    this.clearPendingFor(gameId);
    try {
      await api.del(`/api/games/${encodeURIComponent(gameId)}`);
    } catch {
      /* an empty game left behind is harmless; the list simply shows it */
    }
  }

  /** Stop writing (sign-out, engine switch to another game kind). Pending writes stay in localStorage for the account. */
  dispose(): void {
    this.disposed = true;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  // ---- pending-write mirror (account-scoped) --------------------------------------------------------------

  private writePending(write: PendingWrite): void {
    try {
      this.storage?.setItem(this.pendingKey, JSON.stringify(write));
    } catch {
      /* storage full or blocked: the in-memory queue still works */
    }
  }

  private clearPending(write: PendingWrite): void {
    const stored = this.readPending();
    if (stored && stored.gameId === write.gameId && stored.revision <= write.revision) this.clearPendingFor(write.gameId);
  }

  private clearPendingFor(gameId: string): void {
    try {
      const stored = this.readPending();
      if (stored && stored.gameId === gameId) this.storage?.removeItem(this.pendingKey);
    } catch {
      /* ignore */
    }
  }

  private readPending(): PendingWrite | null {
    try {
      const raw = this.storage?.getItem(this.pendingKey) ?? null;
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PendingWrite>;
      if (typeof parsed.gameId !== 'string' || typeof parsed.revision !== 'number' || !parsed.record) return null;
      return parsed as PendingWrite;
    } catch {
      return null;
    }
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
