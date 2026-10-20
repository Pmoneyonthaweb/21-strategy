/**
 * KEEPING HISTORY ACROSS LAUNCHES – the coordination between the browser's storage and the disk history store.
 *
 * The bug this fixes: the app's history lived ONLY in browser storage of one origin. The Claude desktop app's preview
 * pane keeps localhost storage in memory (gone when the app restarts), and a launch on another origin (another port,
 * 127.0.0.1, another browser or profile) starts with empty storage. Either way History came up empty.
 *
 * What happens now (main.tsx awaits `prepareStorage` BEFORE the game store is created, so no initial empty state can
 * replace anything):
 *  1. The disk store is probed (a short timeout; absent on a static host – then the app says so).
 *  2. If this origin's localStorage holds NOTHING of the app (a fresh origin/profile), the last snapshot from disk is
 *     restored: the game in progress, its recording id, settings, results. Existing localStorage is never overwritten.
 *  3. History is reconciled both ways by gameId and revision: games on disk missing (or older) in IndexedDB are copied
 *     in; games only in IndexedDB are copied to disk. Nothing is deleted in either direction.
 *  4. Persistent browser storage is requested (and the answer reported honestly).
 * During play every committed IndexedDB write is mirrored to disk (latest revision per game, off the input path), and
 * the localStorage snapshot is refreshed when it changes.
 */
import { createDiskMirror, type DiskMirror } from './diskMirror';
import { openIndexedDbReplays, type ReplayDb } from './replayDb';
import { normaliseReplay, type ReplayRecord } from './schema';

export type DiskState = 'checking' | 'on' | 'off' | 'error';

export interface StorageHealth {
  readonly disk: DiskState;
  /** Where the disk copy lives (shown in History). */
  readonly dir: string | null;
  readonly diskMessage: string | null;
  /** navigator.storage.persisted(): true / false, or null when the browser cannot say. */
  readonly persisted: boolean | null;
  /** Games copied from disk into this browser at start-up, and whether the session/settings were restored. */
  readonly restoredGames: number;
  readonly restoredLocal: boolean;
  readonly backfilledGames: number;
  /** Revision last confirmed on disk, per game (the save chip uses the active game's). */
  readonly diskRevisions: Readonly<Record<string, number>>;
}

let health: StorageHealth = { disk: 'checking', dir: null, diskMessage: null, persisted: null, restoredGames: 0, restoredLocal: false, backfilledGames: 0, diskRevisions: {} };
const listeners = new Set<() => void>();
let mirror: DiskMirror | null = null;
/** The local server answered at start-up: keep using the disk store even after a failed write (so it can catch up). */
let reachable = false;

export const getStorageHealth = (): StorageHealth => health;
export const subscribeStorageHealth = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
function setHealth(patch: Partial<StorageHealth>): void {
  health = { ...health, ...patch };
  listeners.forEach((l) => l());
}

/** The disk mirror when the app's local server provides one (after prepareStorage), else null. */
export function diskMirror(): DiskMirror | null {
  return reachable ? mirror : null;
}

type Kv = Pick<Storage, 'getItem' | 'setItem' | 'length' | 'key'>;

export interface PrepareOptions {
  readonly mirror?: DiskMirror;
  readonly storage?: Kv | null;
  readonly openDb?: () => Promise<ReplayDb>;
  readonly timeoutMs?: number;
}

const APP_PREFIX = 'twentyone';

function appEntries(storage: Kv): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(APP_PREFIX)) {
      const v = storage.getItem(k);
      if (v !== null) out[k] = v;
    }
  }
  return out;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} did not answer within ${ms} ms`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e: unknown) => (clearTimeout(t), reject(e)),
    );
  });
}

function defaultStorage(): Kv | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Run once before the app's stores exist. Never throws: every failure is recorded in the health status instead. */
export async function prepareStorage(options: PrepareOptions = {}): Promise<StorageHealth> {
  const timeoutMs = options.timeoutMs ?? 4000;
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  mirror = options.mirror ?? (typeof fetch === 'function' ? createDiskMirror() : null);
  void requestPersistence();
  if (!mirror) {
    setHealth({ disk: 'off', diskMessage: 'This copy of the app runs without its local server, so there is no disk copy of the history.' });
    return health;
  }
  try {
    const st = await withTimeout(mirror.status(), timeoutMs, 'The disk history store');
    reachable = true;
    setHealth({ disk: 'on', dir: st.dir, diskMessage: null });
  } catch (error) {
    setHealth({ disk: 'off', diskMessage: `No disk copy: ${message(error)}. Start the app with "npm run app" to keep history on disk.` });
    return health;
  }
  // 2. a fresh origin/profile gets the last session, settings and results back
  try {
    if (storage && Object.keys(appEntries(storage)).length === 0) {
      const snap = await withTimeout(mirror.readLocal(), timeoutMs, 'The disk history store');
      if (snap && Object.keys(snap.entries).length > 0) {
        for (const [k, v] of Object.entries(snap.entries)) storage.setItem(k, v);
        setHealth({ restoredLocal: true });
      }
    }
  } catch (error) {
    console.warn('[21] the saved session could not be restored from disk', error);
  }
  // 3. reconcile the game history both ways
  let db: ReplayDb | null = null;
  try {
    db = await withTimeout((options.openDb ?? (() => openIndexedDbReplays()))(), timeoutMs, 'The browser database');
    const r = await withTimeout(reconcile(db, mirror), Math.max(timeoutMs, 15_000), 'Reconciling history');
    setHealth({ restoredGames: r.restored, backfilledGames: r.backfilled, diskRevisions: { ...health.diskRevisions, ...r.diskRevisions } });
  } catch (error) {
    setHealth({ disk: 'error', diskMessage: `History could not be compared with the disk copy: ${message(error)}. Nothing was deleted.` });
  } finally {
    db?.close();
  }
  startLocalSnapshots(storage);
  return health;
}

/** Copy missing/older games disk → browser and browser → disk. Nothing is ever deleted. */
export async function reconcile(db: ReplayDb, disk: DiskMirror): Promise<{ restored: number; backfilled: number; diskRevisions: Record<string, number> }> {
  const listing = await disk.list();
  const local = new Map((await db.list()).map((r) => [r.gameId, r] as const));
  const onDisk = new Map<string, ReplayRecord>();
  for (const raw of listing.records) {
    const rec = normaliseReplay(raw);
    if (rec && (!onDisk.has(rec.gameId) || onDisk.get(rec.gameId)!.revision < rec.revision)) onDisk.set(rec.gameId, rec);
  }
  const deleted = new Set(listing.deleted);
  const diskRevisions: Record<string, number> = {};
  let restored = 0;
  let backfilled = 0;
  for (const [id, rec] of onDisk) {
    diskRevisions[id] = rec.revision;
    const mine = local.get(id);
    if (!mine || mine.revision < rec.revision) {
      await db.put(rec);
      restored++;
    }
  }
  for (const [id, rec] of local) {
    if (deleted.has(id)) continue; // deleted in the app elsewhere: not pushed back (the browser copy is left alone)
    const theirs = onDisk.get(id);
    if (!theirs || theirs.revision < rec.revision) {
      const result = await disk.put(rec);
      if (result === 'written') {
        diskRevisions[id] = rec.revision;
        backfilled++;
      }
    }
  }
  return { restored, backfilled, diskRevisions };
}

// ---------------------------------------------------------------------------
// During play: mirror committed writes (latest revision per game, one request at a time)
// ---------------------------------------------------------------------------

const queued = new Map<string, ReplayRecord>();
let draining = false;

/** Called by the recorder AFTER the IndexedDB transaction committed. Never throws, never blocks the caller. */
export function mirrorToDisk(record: ReplayRecord): void {
  if (!diskMirror()) return;
  const prev = queued.get(record.gameId);
  if (!prev || prev.revision <= record.revision) queued.set(record.gameId, record);
  void drainDisk();
}

async function drainDisk(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (queued.size > 0) {
      const id = queued.keys().next().value!;
      const rec = queued.get(id)!;
      queued.delete(id);
      const m = diskMirror();
      if (!m) return;
      try {
        const result = await m.put(rec);
        if (result === 'written') setHealth({ diskRevisions: { ...health.diskRevisions, [id]: rec.revision }, ...(health.disk === 'error' ? { disk: 'on', diskMessage: null } : {}) });
        else if (result === 'stale') setHealth({ diskMessage: 'Another window is further along in this game; its newer copy on disk was kept.' });
      } catch (error) {
        // Keep it queued unless something newer arrived: the next save retries it.
        if (!queued.has(id)) queued.set(id, rec);
        setHealth({ disk: 'error', diskMessage: `The disk copy could not be updated: ${message(error)}. The game is still saved in this browser.` });
        return;
      }
    }
  } finally {
    draining = false;
  }
}

/** Explicit deletion in the app: the disk copy is moved to deleted/ (recoverable by hand). */
export async function deleteFromDisk(gameId: string): Promise<void> {
  queued.delete(gameId);
  const m = diskMirror();
  if (m) await m.delete(gameId);
}

// ---------------------------------------------------------------------------
// localStorage snapshot (session in progress, settings, results)
// ---------------------------------------------------------------------------

let lastSnapshot = '';
let snapshotTimer: ReturnType<typeof setInterval> | null = null;
let snapshotStorage: Kv | null = null;

function startLocalSnapshots(storage: Kv | null): void {
  snapshotStorage = storage;
  if (!storage || snapshotTimer !== null || typeof setInterval !== 'function') return;
  if (typeof window === 'undefined') return; // tests call flushLocalSnapshot directly
  snapshotTimer = setInterval(() => void flushLocalSnapshot(), 4000);
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void flushLocalSnapshot();
    });
}

/** Send the app's localStorage entries to disk if they changed since the last successful send. */
export async function flushLocalSnapshot(storage: Kv | null = snapshotStorage): Promise<void> {
  const m = diskMirror();
  if (!m || !storage) return;
  const entries = appEntries(storage);
  const text = JSON.stringify(entries);
  if (text === lastSnapshot) return;
  try {
    await m.writeLocal(entries);
    lastSnapshot = text;
  } catch (error) {
    console.warn('[21] the session snapshot could not be written to disk', error);
  }
}

// ---------------------------------------------------------------------------
// Persistent browser storage
// ---------------------------------------------------------------------------

async function requestPersistence(): Promise<void> {
  try {
    const s = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!s?.persisted) return;
    let persisted = await s.persisted();
    if (!persisted && s.persist) persisted = await s.persist();
    setHealth({ persisted });
  } catch {
    setHealth({ persisted: null });
  }
}

/** Test seam: forget module state between tests. */
export function resetHistorySyncForTests(): void {
  health = { disk: 'checking', dir: null, diskMessage: null, persisted: null, restoredGames: 0, restoredLocal: false, backfilledGames: 0, diskRevisions: {} };
  mirror = null;
  reachable = false;
  queued.clear();
  draining = false;
  lastSnapshot = '';
  if (snapshotTimer !== null) clearInterval(snapshotTimer);
  snapshotTimer = null;
  snapshotStorage = null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
