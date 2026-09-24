/**
 * THE PERSISTENCE PORT for saved replays: IndexedDB, plus an in-memory twin with identical semantics.
 *
 * The invariant this file guards: A CALLER IS TOLD "SAVED" ONLY WHEN THE WRITE TRANSACTION COMMITTED.
 * In IndexedDB an individual request firing `onsuccess` means nothing durable - the transaction can
 * still abort afterwards (quota, a later failing request in the same transaction, a closing tab) and
 * roll every one of its writes back. So `put`/`delete` resolve on `transaction.oncomplete` and ONLY
 * there. A failing request's error is recorded but deliberately NOT cancelled (no `preventDefault`),
 * so it propagates and aborts the transaction, and `onabort` rejects with the recorded reason.
 *
 * The rest of the contract, from the brief:
 *  - Nothing fails silently: every failure path rejects with a message that names what failed.
 *  - Nothing is ever evicted to make room. A write that does not fit fails; the caller decides.
 *  - Reading is TOTAL, the same contract as `normaliseReplay` (./schema): a stored row that no longer
 *    parses is skipped and reported through `onCorrupt`, and `list()` still returns all the rest.
 *  - Opening never hangs: a blocked upgrade (another tab holding the old version) or a request that
 *    never answers rejects after `timeoutMs`. The open connection registers `onversionchange` so that
 *    THIS tab is never the one blocking another tab's upgrade.
 *  - Nothing touches a global at module load. `indexedDB` is undefined in the node test environment,
 *    so every global access is guarded and this module imports cleanly there.
 *  - `list()` sorts in JS instead of walking the `savedAt` index: `savedAt` is `number | null`, and
 *    `null` is not a valid IndexedDB key, so an index scan would silently hide every record whose
 *    save time is unknown. The index exists for date-range queries that do not need those rows.
 */
import { REPLAY_SCHEMA_VERSION, commonPrefixLength, normaliseReplay, type ReplayRecord } from './schema';

export interface ReplayDb {
  readonly kind: 'indexeddb' | 'memory';
  /** Newest first (by savedAt, then gameId). Rows that no longer parse are skipped – see `scan()` for them. */
  list(): Promise<readonly ReplayRecord[]>;
  /** Every stored row: the readable ones (as `list()`) AND the unreadable ones, by id and reason. Nothing is dropped. */
  scan(): Promise<ReplayScan>;
  get(gameId: string): Promise<ReplayRecord | null>;
  /** Resolves ONLY when the write transaction COMPLETES. Rejects (never silently) on quota/abort/blocked. */
  put(record: ReplayRecord): Promise<void>;
  /**
   * Guarded write, in ONE readwrite transaction: read the stored row, apply `guardDecision`, write only if it
   * allows. `base` is the stored revision the caller last wrote or read back (null: it could not read it). A
   * newer copy with moves the caller does not have is never rolled back, a deleted record is never written back,
   * and a row this build cannot read is never overwritten. Resolves on transaction completion, like `put`.
   */
  putGuarded(record: ReplayRecord, base: number | null): Promise<GuardedWrite>;
  /** Guarded delete: only a row the caller has seen (stored revision <= base), or no row at all. */
  deleteGuarded(gameId: string, base: number | null): Promise<GuardedWrite>;
  delete(gameId: string): Promise<void>;
  close(): void;
}

export interface UnreadableRow {
  readonly gameId: string | null;
  readonly reason: string;
}

export interface ReplayScan {
  /** Newest first, exactly what `list()` returns. */
  readonly records: readonly ReplayRecord[];
  readonly unreadable: readonly UnreadableRow[];
}

export type GuardedWrite =
  /** `revision` is the revision actually written (it can be raised above the caller's, see guardDecision); null for a delete. */
  | { readonly done: true; readonly revision: number | null }
  | { readonly done: false; readonly storedRevision: number | null; readonly storedMoves: number | null; readonly reason: string };

type Decision = { readonly allow: true; readonly revision: number | null } | { readonly allow: false; readonly refusal: GuardedWrite };

/**
 * THE WRITE RULE for one game's row, judged on what is stored (`stored`: the raw row, undefined when absent), what
 * would be written (`record`, null for a delete) and `base` – the stored revision the writer last wrote or read back
 * (null: the writer could not read it, so it knows nothing about the row).
 *
 *  - Nothing stored: allowed – unless the writer had already seen a stored copy (base > 0): then the record was
 *    DELETED (from History, in this or another tab) and must not come back.
 *  - A stored row this build cannot read: refused, always (it may come from a newer version).
 *  - stored.revision <= base: allowed – the writer has seen everything that is stored.
 *  - Whatever is written, a stored revision never goes DOWN: other tabs' checks depend on it only rising.
 *  - stored.revision > base (someone else wrote since): a write is still allowed when the stored moves are a prefix
 *    of the written moves – the other writer added no move this writer lacks (e.g. a tab that only reopened the
 *    game). The written revision is then raised above the stored one. Otherwise refused: the stored copy has moves
 *    this writer does not have, and rolling them back would lose play.
 *  - base null: allowed only when nothing is stored.
 */
export function guardDecision(stored: unknown, record: ReplayRecord | null, base: number | null): Decision {
  if (stored === undefined || stored === null) {
    if (base !== null && base > 0) {
      return refuse(null, null, 'this game was deleted from History (in this or another tab or window), so it is not written back');
    }
    return { allow: true, revision: record ? record.revision : null };
  }
  const current = normaliseReplay(stored);
  if (current === null) return refuse(null, null, `the stored copy of this game cannot be read by this version (${corruptReason(stored)}), so it is left untouched`);
  if (base === null) {
    return refuse(current.revision, current.moves.length, 'the saved copy of this game could not be read back after the reload, so it was not overwritten – Retry reads it again');
  }
  if (current.revision <= base) return { allow: true, revision: record ? Math.max(record.revision, current.revision + 1) : null };
  if (record !== null && commonPrefixLength(current.moves, record.moves) === current.moves.length) {
    return { allow: true, revision: Math.max(record.revision, current.revision + 1) };
  }
  return refuse(
    current.revision,
    current.moves.length,
    `a newer copy of this game with moves this tab does not have was saved from another tab or window (revision ${current.revision}, ${current.moves.length} moves; this tab last saw revision ${base}), so it was not overwritten – download this tab's version to keep it`,
  );
}

function refuse(storedRevision: number | null, storedMoves: number | null, reason: string): Decision {
  return { allow: false, refusal: { done: false, storedRevision, storedMoves, reason } };
}

export interface OpenOptions {
  readonly factory?: IDBFactory;
  readonly name?: string;
  readonly timeoutMs?: number;
  /** Called once per stored row that no longer parses. The row is skipped, never repaired, never deleted. */
  readonly onCorrupt?: (gameId: string | null, reason: string) => void;
  /**
   * TEST SEAM. Called with the live readwrite transaction immediately after a `put`/`delete` request
   * has been issued (the transaction is still active), so a test can force an abort AFTER the request
   * has already succeeded - the one case that separates "request succeeded" from "transaction committed".
   */
  readonly onWriteTransaction?: (transaction: IDBTransaction) => void;
}

/** Default database name. The store, key path, version and index below are the on-disk contract. */
export const REPLAY_DB_NAME = 'twentyone-replays';
export const REPLAY_DB_VERSION = 1;
export const REPLAY_STORE_NAME = 'replays';
export const REPLAY_SAVED_AT_INDEX = 'savedAt';

/** Long enough that a slow first upgrade is not mistaken for a hang, short enough that the UI is not stuck. */
const DEFAULT_TIMEOUT_MS = 8000;

type CorruptListener = (gameId: string | null, reason: string) => void;
type WriteHook = (transaction: IDBTransaction) => void;

// ---------------------------------------------------------------------------
// Opening
// ---------------------------------------------------------------------------

/** Opens (and upgrades) the database. Rejects if IndexedDB is unavailable, blocked, or the open times out. */
export function openIndexedDbReplays(options: OpenOptions = {}): Promise<ReplayDb> {
  const factory = options.factory ?? globalFactory();
  const name = options.name ?? REPLAY_DB_NAME;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (factory === null) {
    return Promise.reject(
      new Error('IndexedDB is unavailable here: there is no `indexedDB` global and no `factory` option was given, so saved replays cannot be opened.'),
    );
  }
  return new Promise<ReplayDb>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, REPLAY_DB_VERSION);
    } catch (error) {
      reject(new Error(`IndexedDB refused to open the replay database "${name}": ${describeError(error)}`));
      return;
    }
    let settled = false;
    let blocked = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new Error(
          blocked
            ? `Opening the replay database "${name}" is blocked: another tab still holds an older version of it. Close the other tab and try again (waited ${timeoutMs}ms).`
            : `Opening the replay database "${name}" timed out after ${timeoutMs}ms with no answer from IndexedDB.`,
        ),
      );
    }, timeoutMs);
    const finish = (run: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      run();
    };
    request.onblocked = () => {
      // Do not reject yet: the other tab may still close. The timeout above turns this into a clear failure.
      blocked = true;
    };
    request.onupgradeneeded = () => {
      const upgrade = request.transaction!;
      const db = request.result;
      const store = db.objectStoreNames.contains(REPLAY_STORE_NAME)
        ? upgrade.objectStore(REPLAY_STORE_NAME)
        : db.createObjectStore(REPLAY_STORE_NAME, { keyPath: 'gameId' });
      if (!store.indexNames.contains(REPLAY_SAVED_AT_INDEX)) store.createIndex(REPLAY_SAVED_AT_INDEX, 'savedAt', { unique: false });
    };
    request.onerror = () => {
      finish(() => reject(new Error(`Opening the replay database "${name}" failed: ${describeError(request.error)}`)));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        // We already gave up (timeout/blocked); do not leak a connection that would block the next upgrade.
        db.close();
        return;
      }
      if (!db.objectStoreNames.contains(REPLAY_STORE_NAME)) {
        db.close();
        finish(() => reject(new Error(`The replay database "${name}" has no "${REPLAY_STORE_NAME}" object store: it was created by something else and is not usable here.`)));
        return;
      }
      // Never be the tab that blocks another tab's upgrade.
      db.onversionchange = () => db.close();
      finish(() => resolve(indexedDbReplays(db, options)));
    };
  });
}

function globalFactory(): IDBFactory | null {
  return typeof indexedDB !== 'undefined' && indexedDB !== null ? indexedDB : null;
}

// ---------------------------------------------------------------------------
// The IndexedDB implementation
// ---------------------------------------------------------------------------

function indexedDbReplays(db: IDBDatabase, options: OpenOptions): ReplayDb {
  const onCorrupt = options.onCorrupt ?? null;
  const hook = options.onWriteTransaction ?? null;
  return {
    kind: 'indexeddb',
    list(): Promise<readonly ReplayRecord[]> {
      return readInTransaction<unknown[]>(db, 'Listing saved replays', (store) => store.getAll()).then((rows) => usable(rows, onCorrupt).sort(byNewestFirst));
    },
    scan(): Promise<ReplayScan> {
      return readInTransaction<unknown[]>(db, 'Listing saved replays', (store) => store.getAll()).then((rows) => partition(rows, onCorrupt));
    },
    get(gameId: string): Promise<ReplayRecord | null> {
      return readInTransaction<unknown>(db, `Reading replay ${gameId}`, (store) => store.get(gameId)).then((row) => (row === undefined ? null : oneUsable(row, onCorrupt)));
    },
    put(record: ReplayRecord): Promise<void> {
      const problem = keyProblem(record);
      if (problem !== null) return Promise.reject(problem);
      return writeInTransaction(db, `Saving replay ${record.gameId}`, (store) => store.put(record), hook);
    },
    putGuarded(record: ReplayRecord, base: number | null): Promise<GuardedWrite> {
      const problem = keyProblem(record);
      if (problem !== null) return Promise.reject(problem);
      return guardedWriteInTransaction(db, `Saving replay ${record.gameId}`, record.gameId, record, base, hook);
    },
    deleteGuarded(gameId: string, base: number | null): Promise<GuardedWrite> {
      return guardedWriteInTransaction(db, `Deleting replay ${gameId}`, gameId, null, base, hook);
    },
    delete(gameId: string): Promise<void> {
      return writeInTransaction(db, `Deleting replay ${gameId}`, (store) => store.delete(gameId), hook);
    },
    close(): void {
      db.close();
    },
  };
}

/**
 * A read that resolves on `oncomplete`, so the value handed back is one the transaction actually
 * committed to. `value` is always assigned by then: a failed request aborts instead of completing.
 */
function readInTransaction<T>(db: IDBDatabase, what: string, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(REPLAY_STORE_NAME, 'readonly');
    } catch (error) {
      reject(new Error(`${what} failed before it started: ${describeError(error)}`));
      return;
    }
    let value: T | undefined;
    let failure: Error | null = null;
    transaction.onerror = () => {
      failure ??= new Error(`${what} failed: ${describeError(transaction.error)}`);
    };
    transaction.onabort = () => reject(failure ?? new Error(`${what} was aborted: ${describeError(transaction.error)}`));
    transaction.oncomplete = () => resolve(value as T);
    let request: IDBRequest<T>;
    try {
      request = run(transaction.objectStore(REPLAY_STORE_NAME));
    } catch (error) {
      failure = new Error(`${what} failed: ${describeError(error)}`);
      abortQuietly(transaction);
      reject(failure);
      return;
    }
    request.onsuccess = () => {
      value = request.result;
    };
    request.onerror = () => {
      // Recorded, NOT cancelled: letting it propagate aborts the transaction, which rejects above.
      failure ??= new Error(`${what} failed: ${describeError(request.error)}`);
    };
  });
}

/**
 * A write that resolves on `oncomplete` and NOWHERE else. The request's own `onsuccess` is
 * deliberately not a success signal - see the invariant at the top of this file.
 */
function writeInTransaction(db: IDBDatabase, what: string, run: (store: IDBObjectStore) => IDBRequest, hook: WriteHook | null): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(REPLAY_STORE_NAME, 'readwrite');
    } catch (error) {
      reject(new Error(`${what} failed before it started: ${describeError(error)}`));
      return;
    }
    let failure: Error | null = null;
    transaction.onerror = () => {
      failure ??= new Error(`${what} failed: ${describeError(transaction.error)}`);
    };
    transaction.onabort = () => reject(failure ?? new Error(`${what} was aborted before it committed: ${describeError(transaction.error)}`));
    // The ONLY path that reports success.
    transaction.oncomplete = () => resolve();
    let request: IDBRequest;
    try {
      // A value that cannot be structured-cloned (a function-valued field) throws right here.
      request = run(transaction.objectStore(REPLAY_STORE_NAME));
    } catch (error) {
      failure = new Error(`${what} failed: ${describeError(error)}`);
      abortQuietly(transaction);
      reject(failure);
      return;
    }
    request.onerror = () => {
      // QuotaExceededError lands here. Recorded, NOT cancelled, so the transaction aborts and rejects.
      failure ??= new Error(`${what} failed: ${describeError(request.error)}`);
    };
    if (hook !== null) {
      try {
        hook(transaction);
      } catch (error) {
        failure ??= new Error(`${what} failed: ${describeError(error)}`);
        abortQuietly(transaction);
      }
    }
  });
}

/**
 * A compare-and-set write: read the stored row, decide, and (only if allowed) write – all inside ONE readwrite
 * transaction, so no other tab can slip a write in between. Resolves on `oncomplete` like `writeInTransaction`;
 * when the guard refuses, the transaction simply completes without a write and the result carries the reason.
 */
function guardedWriteInTransaction(db: IDBDatabase, what: string, gameId: string, record: ReplayRecord | null, base: number | null, hook: WriteHook | null): Promise<GuardedWrite> {
  return new Promise<GuardedWrite>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(REPLAY_STORE_NAME, 'readwrite');
    } catch (error) {
      reject(new Error(`${what} failed before it started: ${describeError(error)}`));
      return;
    }
    let failure: Error | null = null;
    let outcome: GuardedWrite = { done: true, revision: null };
    transaction.onerror = () => {
      failure ??= new Error(`${what} failed: ${describeError(transaction.error)}`);
    };
    transaction.onabort = () => reject(failure ?? new Error(`${what} was aborted before it committed: ${describeError(transaction.error)}`));
    transaction.oncomplete = () => resolve(outcome);
    let store: IDBObjectStore;
    let read: IDBRequest;
    try {
      store = transaction.objectStore(REPLAY_STORE_NAME);
      read = store.get(gameId);
    } catch (error) {
      failure = new Error(`${what} failed: ${describeError(error)}`);
      abortQuietly(transaction);
      reject(failure);
      return;
    }
    read.onerror = () => {
      failure ??= new Error(`${what} failed while reading the stored copy: ${describeError(read.error)}`);
    };
    read.onsuccess = () => {
      const decision = guardDecision(read.result as unknown, record, base);
      if (!decision.allow) {
        outcome = decision.refusal; // no write: the transaction completes untouched
        return;
      }
      outcome = { done: true, revision: decision.revision };
      let request: IDBRequest;
      try {
        request = record === null ? store.delete(gameId) : store.put(decision.revision === record.revision ? record : { ...record, revision: decision.revision });
      } catch (error) {
        failure = new Error(`${what} failed: ${describeError(error)}`);
        abortQuietly(transaction);
        return;
      }
      request.onerror = () => {
        failure ??= new Error(`${what} failed: ${describeError(request.error)}`);
      };
      if (hook !== null) {
        try {
          hook(transaction);
        } catch (error) {
          failure ??= new Error(`${what} failed: ${describeError(error)}`);
          abortQuietly(transaction);
        }
      }
    };
  });
}

function abortQuietly(transaction: IDBTransaction): void {
  try {
    transaction.abort();
  } catch {
    /* already aborting or already finished - the promise has its reason either way */
  }
}

// ---------------------------------------------------------------------------
// The in-memory implementation (same semantics, no IndexedDB)
// ---------------------------------------------------------------------------

export function createMemoryReplayDb(seed: readonly unknown[] = []): ReplayDb {
  // RAW rows, read back through the same normalisation as IndexedDB: a row this build cannot read is skipped by
  // list/get and reported by scan() exactly as the IndexedDB implementation does – never served as a record.
  const rows = new Map<string, unknown>();
  for (const candidate of seed) {
    const id = storedId(candidate);
    if (id === null) continue; // no key: it could never be read back (IndexedDB would refuse it too)
    rows.set(id, structuredClone(candidate));
  }
  let closed = false;
  const closedProblem = (): Error | null => (closed ? new Error('This replay database is closed: reopen it before reading or writing.') : null);
  const store = (gameId: string, value: unknown): Error | null => {
    try {
      // Same cloning rules as IndexedDB: a value that cannot be cloned is not stored, and says so.
      rows.set(gameId, structuredClone(value));
      return null;
    } catch (error) {
      return new Error(`Saving replay ${gameId} failed: ${describeError(error)}`);
    }
  };
  return {
    kind: 'memory',
    list(): Promise<readonly ReplayRecord[]> {
      const problem = closedProblem();
      if (problem !== null) return Promise.reject(problem);
      return Promise.resolve(usable([...rows.values()], null).sort(byNewestFirst));
    },
    scan(): Promise<ReplayScan> {
      const problem = closedProblem();
      if (problem !== null) return Promise.reject(problem);
      return Promise.resolve(partition([...rows.values()], null));
    },
    get(gameId: string): Promise<ReplayRecord | null> {
      const problem = closedProblem();
      if (problem !== null) return Promise.reject(problem);
      const found = rows.get(gameId);
      return Promise.resolve(found === undefined ? null : oneUsable(found, null));
    },
    put(record: ReplayRecord): Promise<void> {
      const problem = closedProblem() ?? keyProblem(record) ?? store(record.gameId, record);
      return problem !== null ? Promise.reject(problem) : Promise.resolve();
    },
    putGuarded(record: ReplayRecord, base: number | null): Promise<GuardedWrite> {
      const problem = closedProblem() ?? keyProblem(record);
      if (problem !== null) return Promise.reject(problem);
      const decision = guardDecision(rows.get(record.gameId), record, base);
      if (!decision.allow) return Promise.resolve(decision.refusal);
      const failed = store(record.gameId, decision.revision === record.revision ? record : { ...record, revision: decision.revision });
      return failed !== null ? Promise.reject(failed) : Promise.resolve({ done: true, revision: decision.revision });
    },
    deleteGuarded(gameId: string, base: number | null): Promise<GuardedWrite> {
      const problem = closedProblem();
      if (problem !== null) return Promise.reject(problem);
      const decision = guardDecision(rows.get(gameId), null, base);
      if (!decision.allow) return Promise.resolve(decision.refusal);
      rows.delete(gameId);
      return Promise.resolve({ done: true, revision: null });
    },
    delete(gameId: string): Promise<void> {
      const problem = closedProblem();
      if (problem !== null) return Promise.reject(problem);
      rows.delete(gameId);
      return Promise.resolve();
    },
    close(): void {
      closed = true;
    },
  };
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Newest first: `savedAt` descending with unknown (null) save times last, then `gameId` descending. */
function byNewestFirst(a: ReplayRecord, b: ReplayRecord): number {
  if (a.savedAt !== b.savedAt) {
    if (a.savedAt === null) return 1;
    if (b.savedAt === null) return -1;
    return b.savedAt - a.savedAt;
  }
  if (a.gameId === b.gameId) return 0;
  return a.gameId < b.gameId ? 1 : -1;
}

/** Readable rows newest first, and every unreadable row by id and reason (also reported through `onCorrupt`). */
function partition(rows: readonly unknown[], onCorrupt: CorruptListener | null): ReplayScan {
  const records: ReplayRecord[] = [];
  const unreadable: UnreadableRow[] = [];
  for (const row of rows) {
    const record = normaliseReplay(row);
    if (record === null) {
      reportCorrupt(row, onCorrupt);
      unreadable.push({ gameId: storedId(row), reason: corruptReason(row) });
      continue;
    }
    records.push(record);
  }
  return { records: records.sort(byNewestFirst), unreadable };
}

/** Every row that still parses, in stored order. A row that does not is reported and skipped - never thrown on. */
function usable(rows: readonly unknown[], onCorrupt: CorruptListener | null): ReplayRecord[] {
  const out: ReplayRecord[] = [];
  for (const row of rows) {
    const record = normaliseReplay(row);
    if (record === null) {
      reportCorrupt(row, onCorrupt);
      continue;
    }
    out.push(record);
  }
  return out;
}

function oneUsable(row: unknown, onCorrupt: CorruptListener | null): ReplayRecord | null {
  const record = normaliseReplay(row);
  if (record === null) reportCorrupt(row, onCorrupt);
  return record;
}

function reportCorrupt(row: unknown, onCorrupt: CorruptListener | null): void {
  if (onCorrupt === null) return;
  try {
    onCorrupt(storedId(row), corruptReason(row));
  } catch {
    /* a reporting listener must never break a read */
  }
}

function storedId(row: unknown): string | null {
  if (typeof row !== 'object' || row === null) return null;
  const id = (row as Record<string, unknown>).gameId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Why `normaliseReplay` refused the row, in the words of its own rules (./schema). */
function corruptReason(row: unknown): string {
  if (typeof row !== 'object' || row === null) return `stored row is ${row === null ? 'null' : typeof row}, not an object`;
  const r = row as Record<string, unknown>;
  if (typeof r.gameId !== 'string' || r.gameId.length === 0) return 'stored row has no gameId';
  if (typeof r.schemaVersion !== 'number' || !Number.isFinite(r.schemaVersion)) return 'stored row has no usable schemaVersion';
  if (r.schemaVersion > REPLAY_SCHEMA_VERSION) return `stored row is schemaVersion ${r.schemaVersion}, newer than this build understands (${REPLAY_SCHEMA_VERSION})`;
  if (!Array.isArray(r.moves)) return 'stored row has no moves array';
  return 'stored row did not pass normaliseReplay';
}

/** A record with no key could be written but never read back, so it is refused up front. */
function keyProblem(record: ReplayRecord): Error | null {
  const gameId: unknown = record.gameId;
  if (typeof gameId === 'string' && gameId.length > 0) return null;
  return new Error('Refusing to save a replay with no gameId: it is the key, so the record could never be read back.');
}

function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (error === null || error === undefined) return 'no reason given';
  return String(error);
}
