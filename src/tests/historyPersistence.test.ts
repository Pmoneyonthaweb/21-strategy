/**
 * HISTORY SURVIVES A RELAUNCH – regression tests for "every time I launch the app, my previous game history
 * disappears".
 *
 * Cause (evidenced, see HANDOFF): history lived only in the browser storage of one origin. The Claude desktop app's
 * preview pane keeps localhost storage in memory (gone when that app restarts); another port / host / browser / profile
 * starts with empty storage. The fix keeps a durable copy on disk through the app's own local server and restores it
 * into empty browser storage at start-up, BEFORE the game store exists.
 *
 * Everything here runs the real code paths: the disk store over real HTTP (a temporary directory, never the user's),
 * the real game store and engine, and IndexedDB semantics from fake-indexeddb. A "relaunch in a fresh browser" is a
 * brand-new IDBFactory + an empty localStorage – exactly what the preview pane gives after a restart.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import type { Rank } from '../types/game';
import { createRng, shuffledDeck } from '../engine/cards';
import { DiskHistoryStore, historyMiddleware } from '../../server/historyStore';
import { createDiskMirror, type DiskMirror } from '../replay/diskMirror';
import { createMemoryReplayDb, openIndexedDbReplays, REPLAY_DB_NAME, REPLAY_STORE_NAME, REPLAY_SAVED_AT_INDEX } from '../replay/replayDb';
import { buildExportBundle } from '../replay/exportBundle';
import { importRecords, parseBackupFile } from '../replay/importBackup';
import { HistoryRecorder } from '../replay/historyService';
import type { ReplayRecord } from '../replay/schema';
import { MemoryStorage } from './memoryStorage';

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const DECK = shuffledDeck(createRng(20261008));
const DECK2 = shuffledDeck(createRng(20261009));

let dir: string;
let server: Server;
let base: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), '21-history-test-'));
  const mw = historyMiddleware(new DiskHistoryStore(dir));
  server = createServer((req, res) => mw(req, res, () => ((res.statusCode = 404), res.end())));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

/**
 * One app launch: fresh module registry (= a page load), the given browser storage, the disk store prepared BEFORE the
 * game store is created – exactly the order main.tsx uses.
 */
async function launch(storage: MemoryStorage, factory: IDBFactory, mirror: DiskMirror | null = createDiskMirror(undefined, base)) {
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('indexedDB', factory);
  vi.resetModules();
  const sync = await import('../replay/historySync');
  sync.resetHistorySyncForTests();
  const health = await sync.prepareStorage(mirror ? { mirror, storage } : { mirror: brokenMirror(), storage });
  const { gameStore } = await import('../hooks/gameStore');
  const { presetStore } = await import('../hooks/presetStore');
  return { gameStore, presetStore, sync, health };
}

function brokenMirror(): DiskMirror {
  const fail = () => Promise.reject(new Error('no server'));
  return { status: fail, list: fail, put: fail, delete: fail, readLocal: fail, writeLocal: fail };
}

async function play(store: { enterCard: (r: Rank) => void; getSnapshot: () => { session: { game: { gameOver: boolean } } } }, cards: readonly Rank[], n = Infinity) {
  let i = 0;
  for (const card of cards) {
    if (i++ >= n || store.getSnapshot().session.game.gameOver) break;
    store.enterCard(card);
  }
}

const diskGames = () => readdirSync(join(dir, 'games')).filter((f) => f.endsWith('.json'));

describe('THE BUG: history must survive a relaunch into empty browser storage', () => {
  it('finished, abandoned and unfinished games, the game in progress and the engine choice all come back', async () => {
    // ---- launch 1: play a full game, start a new one (keeps the first), switch engine A → B, play part of a game
    const s1 = new MemoryStorage();
    const a = await launch(s1, new IDBFactory());
    expect(a.health.disk).toBe('on');
    await play(a.gameStore, DECK);
    expect(a.gameStore.getSnapshot().session.game.gameOver).toBe(true);
    await settle();
    a.gameStore.newGame();
    a.presetStore.set('triumph-maze');
    await play(a.gameStore, DECK2, 12);
    await settle(300);
    await a.sync.flushLocalSnapshot(s1);
    const before = await a.gameStore.history.list();
    expect(before.map((r) => r.outcome).sort()).toEqual(['DECK_COMPLETE', 'IN_PROGRESS']);
    const activeId = a.gameStore.history.activeId();
    expect(activeId).not.toBeNull();
    expect(diskGames()).toHaveLength(2);

    // ---- launch 2: a brand-new, EMPTY browser storage (what the preview pane gives after the Claude app restarts)
    const s2 = new MemoryStorage();
    const b = await launch(s2, new IDBFactory());
    expect(b.health.restoredGames).toBe(2);
    expect(b.health.restoredLocal).toBe(true);
    await settle(300);
    const after = await b.gameStore.history.list();
    expect(after.map((r) => r.gameId).sort()).toEqual(before.map((r) => r.gameId).sort());
    const finished = after.find((r) => r.outcome === 'DECK_COMPLETE')!;
    expect(finished.moves.length).toBe(before.find((r) => r.outcome === 'DECK_COMPLETE')!.moves.length);
    expect(finished.decisions.some((d) => d !== null)).toBe(true); // engine diagnostics survived
    // the unfinished game is restored ON SCREEN, continuing the SAME record (no duplicate), with engine B still chosen
    expect(b.gameStore.getSnapshot().session.game.cardsProcessed).toBe(12);
    expect(b.gameStore.getSnapshot().preset.id).toBe('triumph-maze');
    expect(b.gameStore.history.activeId()).toBe(activeId);
    await play(b.gameStore, DECK2.slice(12), 3);
    await settle(300);
    const continued = await b.gameStore.history.list();
    expect(continued).toHaveLength(2);
    expect(continued.find((r) => r.gameId === activeId)!.summary.cardsPlayed).toBe(15);
    expect(continued.find((r) => r.gameId === activeId)!.environment.engineId).toBe(before.find((r) => r.gameId === activeId)!.environment.engineId);

    // ---- launch 3: yet another empty browser – still everything, nothing duplicated
    const c = await launch(new MemoryStorage(), new IDBFactory());
    await settle(200);
    expect((await c.gameStore.history.list()).map((r) => r.gameId).sort()).toEqual(continued.map((r) => r.gameId).sort());
    expect(diskGames()).toHaveLength(2);
  });

  it('existing browser history that the disk does not have yet is copied to disk (recovery of an old origin)', async () => {
    const factory = new IDBFactory();
    // an earlier build recorded games in this browser only (no disk store)
    const old = await launch(new MemoryStorage(), factory, null);
    expect(old.health.disk).toBe('off');
    await play(old.gameStore, DECK);
    await settle();
    expect(diskGames()).toHaveLength(0);
    // the fixed build starts in the same browser: the game is backfilled to disk, and kept in the browser
    const fixed = await launch(new MemoryStorage(), factory);
    expect(fixed.health.backfilledGames).toBe(1);
    expect(diskGames()).toHaveLength(1);
    expect(await fixed.gameStore.history.list()).toHaveLength(1);
  });

  it('existing localStorage is never overwritten by the disk snapshot', async () => {
    const disk = createDiskMirror(undefined, base);
    await disk.writeLocal({ 'twentyone.preset.v1': 'triumph-maze' });
    const storage = new MemoryStorage({ 'twentyone.preset.v1': 'triumph' });
    const { health } = await launch(storage, new IDBFactory(), disk);
    expect(health.restoredLocal).toBe(false);
    expect(storage.getItem('twentyone.preset.v1')).toBe('triumph');
  });
});

describe('disk store rules', () => {
  const rec = (gameId: string, revision: number) => ({ gameId, revision, moves: [], schemaVersion: 2 });

  it('keeps the newest revision, refuses stale writes, and deletion is recoverable and does not resurrect', async () => {
    const store = new DiskHistoryStore(dir);
    expect(store.put(rec('g1', 3)).result).toBe('written');
    expect(store.put(rec('g1', 2))).toEqual({ result: 'stale', storedRevision: 3 });
    expect(store.put(rec('g1', 3)).result).toBe('written'); // idempotent re-send
    store.delete('g1');
    expect(existsSync(join(dir, 'deleted', 'g1.json'))).toBe(true); // moved, not unlinked
    expect(store.put(rec('g1', 9)).result).toBe('deleted'); // another browser's copy cannot bring it back
    expect(store.put(rec('g1', 9), true).result).toBe('written'); // an explicit import can
    expect(() => store.put(rec('../escape', 1))).toThrow(/not a valid game id/);
  });

  it('refuses requests without the app header or from another origin, and never lets an empty snapshot erase one', async () => {
    expect((await fetch(`${base}/__history/status`)).status).toBe(403);
    expect((await fetch(`${base}/__history/status`, { headers: { 'x-twentyone-history': '1', origin: 'https://evil.example' } })).status).toBe(403);
    const disk = createDiskMirror(undefined, base);
    await disk.writeLocal({ 'twentyone.session.v1': '{"x":1}' });
    await disk.writeLocal({});
    expect((await disk.readLocal())!.entries).toEqual({ 'twentyone.session.v1': '{"x":1}' });
  });
});

describe('backup and restore', () => {
  async function someRecords(): Promise<ReplayRecord[]> {
    const r = await launch(new MemoryStorage(), new IDBFactory(), null);
    await play(r.gameStore, DECK);
    await settle();
    r.gameStore.newGame();
    await play(r.gameStore, DECK2, 9);
    r.gameStore.newGame(); // the unfinished game is kept as ABANDONED
    await settle(300);
    return [...(await r.gameStore.history.list())];
  }

  it('restores the "Back up all history" ZIP; importing twice adds nothing; older never replaces newer', async () => {
    const records = await someRecords();
    expect(records.map((r) => r.outcome).sort()).toEqual(['ABANDONED', 'DECK_COMPLETE']);
    const bundle = await buildExportBundle(records, { at: Date.UTC(2026, 9, 8) });
    const parsed = await parseBackupFile(bundle.fileName, bundle.bytes);
    expect(parsed.problems).toEqual([]);
    expect(parsed.records).toHaveLength(2);

    const db = createMemoryReplayDb(); // a separate, empty test profile
    const first = await importRecords(db, parsed.records);
    expect([first.added, first.duplicates]).toEqual([2, 0]);
    const second = await importRecords(db, parsed.records);
    expect([second.added, second.updated, second.duplicates]).toEqual([0, 0, 2]);
    expect(await db.list()).toHaveLength(2);
    expect((await db.list()).map((r) => JSON.stringify(r)).sort()).toEqual(records.map((r) => JSON.stringify(r)).sort());

    // an older revision of a game never rolls it back; a newer one updates it
    const g = records[0]!;
    expect((await importRecords(db, [{ ...g, revision: g.revision - 1, summary: { ...g.summary, finalScore: -1 } }])).duplicates).toBe(1);
    expect((await importRecords(db, [{ ...g, revision: g.revision + 1 }])).updated).toBe(1);
  });

  it('rejects damaged input with a reason and imports the rest; never overwrites the game on screen', async () => {
    const records = await someRecords();
    const json = new TextEncoder().encode(JSON.stringify({ replays: [records[0], { gameId: 'bad', revision: 1 }, 42] }));
    const parsed = await parseBackupFile('raw-backup.json', json);
    const db = createMemoryReplayDb();
    const report = await importRecords(db, parsed.records, records[0]!.gameId);
    expect(report.skippedActive).toBe(1);
    expect(report.rejected).toHaveLength(2);
    expect((await parseBackupFile('x.json', new TextEncoder().encode('{nope'))).problems[0]).toMatch(/not valid JSON/);
    const damaged = (await buildExportBundle(records)).bytes.slice();
    damaged[damaged.length - 40] ^= 0xff; // inside the central directory
    const p2 = await parseBackupFile('damaged.zip', damaged);
    expect(p2.records.length === 0 ? p2.problems.length : 1).toBeGreaterThan(0);
  });
});

describe('failures never look like an empty history and never delete anything', () => {
  it('a database that cannot be opened makes list() FAIL (not return []), and Retry reconnects to the intact data', async () => {
    const good = createMemoryReplayDb();
    const records = [{ ...(await (async () => {
      const r = await launch(new MemoryStorage(), new IDBFactory(), null);
      await play(r.gameStore, DECK, 6);
      await settle(300);
      return (await r.gameStore.history.list())[0]!;
    })()) }];
    await good.put(records[0]!);
    let attempts = 0;
    const recorder = new HistoryRecorder({ storage: null, schedule: (run) => run(), openDb: () => (++attempts === 1 ? Promise.reject(new Error('disk I/O error')) : Promise.resolve(good)) });
    await expect(recorder.list()).rejects.toThrow(/unavailable.*Nothing was deleted/);
    expect(recorder.getStatus().phase).toBe('unavailable');
    await expect(recorder.remove('anything')).rejects.toThrow(/nothing was deleted/);
    recorder.reconnect();
    expect(await recorder.list()).toHaveLength(1);
  });

  it('a failing disk copy is reported, the browser copy stays saved, and the next save catches the disk up', async () => {
    let down = true;
    const real = createDiskMirror(undefined, base);
    const flaky: DiskMirror = { ...real, put: (r, o) => (down ? Promise.reject(new Error('disk full')) : real.put(r, o)) };
    const r = await launch(new MemoryStorage(), new IDBFactory(), flaky);
    await play(r.gameStore, DECK, 5);
    await settle(300);
    expect(r.gameStore.history.getStatus().phase).toBe('saved'); // the browser transaction committed
    expect(r.sync.getStorageHealth().disk).toBe('error');
    expect(r.sync.getStorageHealth().diskMessage).toMatch(/disk full/);
    expect(diskGames()).toHaveLength(0);
    down = false;
    await play(r.gameStore, DECK.slice(5), 1);
    await settle(300);
    expect(diskGames()).toHaveLength(1);
    expect(r.sync.getStorageHealth().disk).toBe('on');
  });
});

describe('the database written by the previous build opens with every game intact (no destructive migration)', () => {
  it('reads a version-1 database created before this change, with and without the savedAt index', async () => {
    const r = await launch(new MemoryStorage(), new IDBFactory(), null);
    await play(r.gameStore, DECK, 8);
    await settle(300);
    const rec = (await r.gameStore.history.list())[0]!;
    for (const withIndex of [true, false]) {
      const factory = new IDBFactory();
      await new Promise<void>((resolve, reject) => {
        const req = factory.open(REPLAY_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore(REPLAY_STORE_NAME, { keyPath: 'gameId' });
          if (withIndex) store.createIndex(REPLAY_SAVED_AT_INDEX, 'savedAt', { unique: false });
          store.put(rec);
          store.put({ ...rec, gameId: 'legacy-v1', schemaVersion: 1 });
        };
        req.onsuccess = () => (req.result.close(), resolve());
        req.onerror = () => reject(req.error);
      });
      const db = await openIndexedDbReplays({ factory });
      const listed = await db.list();
      expect(listed.map((x) => x.gameId).sort()).toEqual([rec.gameId, 'legacy-v1'].sort());
      expect(listed.find((x) => x.gameId === rec.gameId)!.moves).toEqual(rec.moves);
      db.close();
    }
  });
});
