/**
 * CLIENT OF THE DISK HISTORY STORE (server/historyStore.ts), reached through the app's own local server.
 *
 * The browser's IndexedDB stays the working copy (fast, offline, what History reads). This mirror keeps a second,
 * durable copy on disk that is shared by every origin, browser profile and launch – see the server file for why.
 * It is OPTIONAL: a build served without the store (a static host, an installed offline copy) simply has no disk copy,
 * and the app says so instead of pretending.
 *
 * Nothing here imports the engine, the store or React.
 */
import type { ReplayRecord } from './schema';

export const HISTORY_API = '/__history';
const HEADERS = { 'x-twentyone-history': '1' } as const;

export interface DiskStatus {
  readonly dir: string;
  readonly games: number;
  readonly deleted: number;
}

export interface DiskListing {
  readonly records: readonly unknown[];
  readonly deleted: readonly string[];
  readonly unreadable: readonly string[];
}

export type DiskPutResult = 'written' | 'stale' | 'deleted';

export interface DiskMirror {
  status(): Promise<DiskStatus>;
  list(): Promise<DiskListing>;
  /** 'stale' = the disk already holds a newer revision; 'deleted' = the game was deleted in the app (restore re-adds it). */
  put(record: ReplayRecord, options?: { readonly restore?: boolean }): Promise<DiskPutResult>;
  delete(gameId: string): Promise<void>;
  readLocal(): Promise<{ savedAt: string | null; entries: Record<string, string> } | null>;
  writeLocal(entries: Record<string, string>): Promise<void>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function createDiskMirror(fetchFn: Fetch = (i, init) => fetch(i, init), base = ''): DiskMirror {
  const call = async (path: string, init: RequestInit = {}, okStatuses: readonly number[] = [200]): Promise<{ status: number; body: unknown }> => {
    const res = await fetchFn(`${base}${HISTORY_API}${path}`, { ...init, headers: { ...HEADERS, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) }, cache: 'no-store' });
    const body: unknown = await res.json().catch(() => null);
    if (!okStatuses.includes(res.status)) {
      const reason = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : `HTTP ${res.status}`;
      throw new Error(`disk history store: ${reason}`);
    }
    return { status: res.status, body };
  };
  return {
    async status() {
      const { body } = await call('/status');
      const b = body as Partial<DiskStatus> & { ok?: boolean };
      if (!b || b.ok !== true || typeof b.dir !== 'string') throw new Error('disk history store: unexpected status answer');
      return { dir: b.dir, games: Number(b.games ?? 0), deleted: Number(b.deleted ?? 0) };
    },
    async list() {
      const { body } = await call('/games');
      const b = body as Partial<DiskListing>;
      return { records: Array.isArray(b?.records) ? b.records : [], deleted: Array.isArray(b?.deleted) ? b.deleted : [], unreadable: Array.isArray(b?.unreadable) ? b.unreadable : [] };
    },
    async put(record, options = {}) {
      const { body } = await call(`/games/${encodeURIComponent(record.gameId)}`, { method: 'PUT', body: JSON.stringify(record), headers: options.restore ? { 'x-twentyone-restore': '1' } : {} }, [200, 409]);
      const result = (body as { result?: unknown })?.result;
      return result === 'stale' || result === 'deleted' ? result : 'written';
    },
    async delete(gameId) {
      await call(`/games/${encodeURIComponent(gameId)}`, { method: 'DELETE' });
    },
    async readLocal() {
      const { body } = await call('/local');
      const snap = (body as { snapshot?: unknown })?.snapshot;
      if (!snap || typeof snap !== 'object') return null;
      const s = snap as { savedAt?: unknown; entries?: unknown };
      const entries: Record<string, string> = {};
      if (s.entries && typeof s.entries === 'object') for (const [k, v] of Object.entries(s.entries)) if (typeof v === 'string') entries[k] = v;
      return { savedAt: typeof s.savedAt === 'string' ? s.savedAt : null, entries };
    },
    async writeLocal(entries) {
      await call('/local', { method: 'PUT', body: JSON.stringify({ entries }) });
    },
  };
}
