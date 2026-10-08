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
import { REPLAY_SCHEMA_VERSION, normaliseReplay, type ReplayRecord } from './schema';

export interface ReplayDb {
  readonly kind: 'indexeddb' | 'memory';
  /** Newest first (by savedAt, then gameId). */
  list(): Promise<readonly ReplayRecord[]>;
  get(gameId: string): Promise<ReplayRecord | null>;
  /** Resolves ONLY when the write transaction COMPLETES. Rejects (never silently) on quota/abort/blocked. */
  put(record: ReplayRecord): Promise<void>;
  delete(gameId: string): Promise<void>;
  close(): void;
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
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null ? indexedDB : null;
  } catch {
    // Some browsers throw on merely reading `indexedDB` (blocked site data, private modes): unavailable, not a crash.
    return null;
  }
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
    get(gameId: string): Promise<ReplayRecord | null> {
      return readInTransaction<unknown>(db, `Reading replay ${gameId}`, (store) => store.get(gameId)).then((row) => (row === undefined ? null : oneUsable(row, onCorrupt)));
    },
    put(record: ReplayRecord): Promise<void> {
      const problem = keyProblem(record);
      if (problem !== null) return Promise.reject(problem);
      return writeInTransaction(db, `Saving replay ${record.gameId}`, (store) => store.put(record), hook);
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

export function createMemoryReplayDb(seed: readonly ReplayRecord[] = []): ReplayDb {
  const rows = new Map<string, ReplayRecord>();
  for (const candidate of seed) {
    const record = normaliseReplay(candidate);
    if (record !== null) rows.set(record.gameId, structuredClone(record));
  }
  let closed = false;
  const closedProblem = (): Error | null => (closed ? new Error('This replay database is closed: reopen it before reading or writing.') : null);
  return {
    kind: 'memory',
    list(): Promise<readonly ReplayRecord[]> {
      const problem = closedProblem();
      if (problem !== null) return Promise.reject(problem);
      return Promise.resolve([...rows.values()].map((record) => structuredClone(record)).sort(byNewestFirst));
    },
    get(gameId: string): Promise<ReplayRecord | null> {
      const problem = closedProblem();
      if (problem !== null) return Promise.reject(problem);
      const found = rows.get(gameId);
      return Promise.resolve(found === undefined ? null : structuredClone(found));
    },
    put(record: ReplayRecord): Promise<void> {
      const problem = closedProblem() ?? keyProblem(record);
      if (problem !== null) return Promise.reject(problem);
      let stored: ReplayRecord;
      try {
        // Same cloning rules as IndexedDB: a record that cannot be cloned is not stored, and says so.
        stored = structuredClone(record);
      } catch (error) {
        return Promise.reject(new Error(`Saving replay ${record.gameId} failed: ${describeError(error)}`));
      }
      rows.set(stored.gameId, stored);
      return Promise.resolve();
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
