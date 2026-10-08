/**
 * THE DISK HISTORY STORE – the durable copy of game history, kept by the app's own local server (the Vite dev /
 * preview server that serves the app), in the platform's application-data directory.
 *
 * Why it exists: browser storage belongs to ONE origin in ONE browser profile. The app is launched in places whose
 * storage does not survive a relaunch (the Claude desktop app's preview pane keeps localhost storage in memory only)
 * or whose origin changes (Vite moves to 5174 when 5173 is busy; 127.0.0.1 ≠ localhost; dev 5173 ≠ preview 4173).
 * Each of those starts with an EMPTY history. Every launch path goes through this server, so the copy kept here is
 * shared by all of them and survives browser restarts, profile changes and computer restarts.
 *
 * Invariants:
 *  - Nothing is ever deleted implicitly. A game file is only replaced by a record with the same gameId and an equal or
 *    HIGHER revision (a stale writer is refused with 409, never allowed to regress a game).
 *  - An explicit, confirmed delete in the app MOVES the file to deleted/ (recoverable by hand) and leaves a tombstone,
 *    so a copy of the same game in some other browser cannot silently resurrect it. Only an explicit import
 *    (`x-twentyone-restore: 1`) brings a deleted game back.
 *  - Writes are atomic: temp file in the same directory, fsync, rename. A crash leaves the old file or the new one.
 *  - Only same-origin requests carrying the `x-twentyone-history` header are served (a foreign web page cannot read or
 *    write the history through the local server: the custom header forces a CORS preflight that is never answered).
 *  - The app's localStorage (current session, settings, results) is mirrored as ONE snapshot, restored only into an
 *    EMPTY localStorage (a fresh origin/profile) – never over existing data.
 *
 * Layout of the directory:
 *   games/<gameId>.json      one replay record per game (the app's ReplayRecord, unchanged)
 *   deleted/<gameId>.json    games deleted in the app (the record, or a tombstone if there was no file)
 *   local-storage.json       { savedAt, entries: { "twentyone.…": "<string>" } }
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

export const HISTORY_API = '/__history';
export const HISTORY_HEADER = 'x-twentyone-history';
export const RESTORE_HEADER = 'x-twentyone-restore';
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const LOCAL_KEY = /^twentyone[.A-Za-z0-9_-]{0,120}$/;

/** The platform's persistent application-data directory (never a temp directory). `TWENTYONE_HISTORY_DIR` overrides. */
export function defaultHistoryDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TWENTYONE_HISTORY_DIR) return env.TWENTYONE_HISTORY_DIR;
  const home = homedir();
  switch (platform()) {
    case 'darwin':
      return join(home, 'Library', 'Application Support', '21-strategy', 'history');
    case 'win32':
      return join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), '21-strategy', 'history');
    default:
      return join(env.XDG_DATA_HOME ?? join(home, '.local', 'share'), '21-strategy', 'history');
  }
}

export interface StoredGameInfo {
  readonly gameId: string;
  readonly revision: number;
}

export class DiskHistoryStore {
  readonly dir: string;
  private readonly games: string;
  private readonly deleted: string;

  constructor(dir: string = defaultHistoryDir()) {
    this.dir = dir;
    this.games = join(dir, 'games');
    this.deleted = join(dir, 'deleted');
    mkdirSync(this.games, { recursive: true });
    mkdirSync(this.deleted, { recursive: true });
  }

  status(): { dir: string; games: number; deleted: number } {
    return { dir: this.dir, games: this.jsonFiles(this.games).length, deleted: this.jsonFiles(this.deleted).length };
  }

  /** Every readable game record, plus the ids deleted in the app. An unreadable file is reported, never removed. */
  list(): { records: unknown[]; deleted: string[]; unreadable: string[] } {
    const records: unknown[] = [];
    const unreadable: string[] = [];
    for (const name of this.jsonFiles(this.games)) {
      try {
        records.push(JSON.parse(readFileSync(join(this.games, name), 'utf8')));
      } catch {
        unreadable.push(name);
      }
    }
    return { records, deleted: this.jsonFiles(this.deleted).map((n) => n.slice(0, -5)), unreadable };
  }

  get(gameId: string): unknown | null {
    const file = this.gameFile(gameId);
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
  }

  isDeleted(gameId: string): boolean {
    return existsSync(join(this.deleted, `${checkId(gameId)}.json`));
  }

  /**
   * Store `record` unless a NEWER revision of the same game is already here (→ 'stale') or the game was deleted in the
   * app (→ 'deleted', unless `restore`). Equal revision overwrites (idempotent re-send).
   */
  put(record: unknown, restore = false): { result: 'written' | 'stale' | 'deleted'; storedRevision: number | null } {
    const info = recordInfo(record);
    if (this.isDeleted(info.gameId)) {
      if (!restore) return { result: 'deleted', storedRevision: null };
      rmSync(join(this.deleted, `${info.gameId}.json`), { force: true });
    }
    const existing = this.safeInfo(info.gameId);
    if (existing && existing.revision > info.revision) return { result: 'stale', storedRevision: existing.revision };
    atomicWrite(this.gameFile(info.gameId), `${JSON.stringify(record)}\n`);
    return { result: 'written', storedRevision: info.revision };
  }

  /** Explicit deletion from the app: the record moves to deleted/ (or a tombstone is written). Never unlinks data. */
  delete(gameId: string): void {
    const id = checkId(gameId);
    const from = this.gameFile(id);
    const to = join(this.deleted, `${id}.json`);
    if (existsSync(from)) renameSync(from, to);
    else if (!existsSync(to)) atomicWrite(to, `${JSON.stringify({ gameId: id, deletedAt: new Date().toISOString(), tombstone: true })}\n`);
  }

  readLocal(): { savedAt: string | null; entries: Record<string, string> } | null {
    const file = join(this.dir, 'local-storage.json');
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { savedAt?: unknown; entries?: unknown };
    return { savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : null, entries: cleanEntries(raw.entries) };
  }

  /** Replace the localStorage snapshot. An EMPTY snapshot never replaces a non-empty one (a fresh profile must not wipe it). */
  writeLocal(entries: unknown): { result: 'written' | 'kept' } {
    const clean = cleanEntries(entries);
    if (Object.keys(clean).length === 0 && Object.keys(this.readLocalSafe()?.entries ?? {}).length > 0) return { result: 'kept' };
    atomicWrite(join(this.dir, 'local-storage.json'), `${JSON.stringify({ savedAt: new Date().toISOString(), entries: clean })}\n`);
    return { result: 'written' };
  }

  private readLocalSafe() {
    try {
      return this.readLocal();
    } catch {
      return null;
    }
  }

  private safeInfo(gameId: string): StoredGameInfo | null {
    try {
      const stored = this.get(gameId);
      return stored === null ? null : recordInfo(stored);
    } catch {
      return null; // an unreadable file is overwritten only by a valid record of the same game
    }
  }

  private gameFile(gameId: string): string {
    return join(this.games, `${checkId(gameId)}.json`);
  }

  private jsonFiles(dir: string): string[] {
    return readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.'));
  }
}

function checkId(gameId: string): string {
  if (!SAFE_ID.test(gameId)) throw new HttpError(400, `not a valid game id: ${JSON.stringify(gameId).slice(0, 80)}`);
  return gameId;
}

function recordInfo(record: unknown): StoredGameInfo {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) throw new HttpError(400, 'a game record must be a JSON object');
  const r = record as Record<string, unknown>;
  if (typeof r.gameId !== 'string') throw new HttpError(400, 'the record has no gameId');
  if (typeof r.revision !== 'number' || !Number.isFinite(r.revision)) throw new HttpError(400, 'the record has no numeric revision');
  if (!Array.isArray(r.moves)) throw new HttpError(400, 'the record has no moves array');
  return { gameId: checkId(r.gameId), revision: r.revision };
}

function cleanEntries(entries: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof entries !== 'object' || entries === null) return out;
  for (const [k, v] of Object.entries(entries as Record<string, unknown>)) if (LOCAL_KEY.test(k) && typeof v === 'string') out[k] = v;
  return out;
}

function atomicWrite(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// HTTP (Connect-style middleware for the Vite dev and preview servers)
// ---------------------------------------------------------------------------

export function historyMiddleware(store: DiskHistoryStore) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const url = req.url ?? '';
    if (url !== HISTORY_API && !url.startsWith(`${HISTORY_API}/`)) return next();
    void handle(store, req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      send(res, status, { error: error instanceof Error ? error.message : String(error) });
    });
  };
}

async function handle(store: DiskHistoryStore, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.headers[HISTORY_HEADER] !== '1') throw new HttpError(403, `missing ${HISTORY_HEADER} header`);
  const origin = req.headers.origin;
  if (origin !== undefined && hostOf(origin) !== (req.headers.host ?? '').toLowerCase()) throw new HttpError(403, 'cross-origin request refused');
  const path = (req.url ?? '').split('?')[0]!.slice(HISTORY_API.length);
  const method = req.method ?? 'GET';

  if (path === '/status' && method === 'GET') return send(res, 200, { ok: true, ...store.status() });
  if (path === '/games' && method === 'GET') return send(res, 200, store.list());
  if (path === '/local' && method === 'GET') return send(res, 200, { snapshot: store.readLocal() });
  if (path === '/local' && method === 'PUT') {
    const body = (await readJson(req)) as { entries?: unknown };
    return send(res, 200, store.writeLocal(body?.entries));
  }
  const m = /^\/games\/([^/]+)$/.exec(path);
  if (m) {
    const id = decodeURIComponent(m[1]!);
    if (method === 'PUT') {
      const record = await readJson(req);
      const info = recordInfo(record);
      if (info.gameId !== id) throw new HttpError(400, 'the URL id and the record gameId differ');
      const r = store.put(record, req.headers[RESTORE_HEADER] === '1');
      return send(res, r.result === 'written' ? 200 : 409, r);
    }
    if (method === 'DELETE') {
      store.delete(id);
      return send(res, 200, { result: 'deleted' });
    }
    if (method === 'GET') {
      const rec = store.get(checkId(id));
      return rec === null ? send(res, 404, { error: 'not found' }) : send(res, 200, rec);
    }
  }
  throw new HttpError(404, `unknown history request ${method} ${path}`);
}

function hostOf(origin: string): string {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return '';
  }
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'request too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'the body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Vite plugin: serves the store from `npm run dev` and `npm run preview`. */
export function historyStorePlugin(dir?: string) {
  let store: DiskHistoryStore | null = null;
  const get = () => (store ??= new DiskHistoryStore(dir));
  return {
    name: 'twentyone-history-store',
    configureServer(server: { middlewares: { use: (fn: ReturnType<typeof historyMiddleware>) => void }; config: { logger: { info: (m: string) => void } } }) {
      server.middlewares.use(historyMiddleware(get()));
      server.config.logger.info(`  21 history store: ${get().dir}`);
    },
    configurePreviewServer(server: { middlewares: { use: (fn: ReturnType<typeof historyMiddleware>) => void } }) {
      server.middlewares.use(historyMiddleware(get()));
    },
  };
}
