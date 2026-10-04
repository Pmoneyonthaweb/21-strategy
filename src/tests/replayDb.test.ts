/**
 * The replay persistence port. These tests pin the one invariant the port exists for: A CALLER IS
 * TOLD "SAVED" ONLY WHEN THE WRITE TRANSACTION COMMITTED - never when the individual IndexedDB
 * request merely succeeded. The abort tests below prove that difference directly: they read the row
 * back INSIDE the still-open transaction (so the put request has demonstrably succeeded) and then
 * make the transaction fail, and the `put` promise must reject and leave nothing behind.
 *
 * They also pin: newest-first ordering, replacement by gameId, total reading (a corrupt row is
 * skipped and reported, never thrown on, never deleted), and that opening rejects - rather than
 * hanging or throwing at import time - when IndexedDB is missing, blocked or silent.
 *
 * Environment: node, so there is no `indexedDB` global. Each test builds its own `new IDBFactory()`
 * from fake-indexeddb and passes it in; the globals are stubbed explicitly in exactly one test and
 * restored afterwards, so no other suite is affected.
 */
import { describe, expect, it } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { REPLAY_DB_VERSION, REPLAY_STORE_NAME, createMemoryReplayDb, openIndexedDbReplays, type ReplayDb } from '../replay/replayDb';
import { REPLAY_SCHEMA_VERSION, type ReplayRecord } from '../replay/schema';
import type { ActionRecord } from '../types/game';

/** The global IndexedDB factory type: the imported `IDBFactory` shadows the DOM type name in this file. */
type Factory = InstanceType<typeof IDBFactory>;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeAction(index: number): ActionRecord {
  return {
    kind: 'CARD',
    incomingCard: '7',
    recommendedMove: { type: 'PLAY', column: index % 4 },
    actualMove: { type: 'PLAY', column: index % 4 },
    followedRecommendation: true,
    scoreBefore: index * 100,
    scoreAfter: (index + 1) * 100,
    columnsBefore: [[], [], [], []],
    columnsAfter: [['7'], [], [], []],
    events: [],
    reason: 'fixture',
    decisionTimeMs: 2,
    timestamp: 1_700_000_000_000 + index,
  };
}

/** A record that survives `normaliseReplay` unchanged, so a round-trip can be compared with toEqual. */
function makeRecord(gameId: string, savedAt: number | null): ReplayRecord {
  const moves = [makeAction(0), makeAction(1)];
  return {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    gameId,
    revision: 1,
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_001_000,
    savedAt,
    outcome: 'DECK_COMPLETE',
    source: 'real',
    provenance: 'test fixture',
    environment: {
      appVersion: '1.0.0',
      engineId: 'optimal-4',
      engineLabel: 'Optimal',
      modelName: null,
      searchConfig: 'p4',
      liveTimeBudgetMs: 120,
      rulesVersion: '1',
      rules: null,
      deck: null,
      preset: null,
    },
    initialState: {
      columns: [[], [], [], []],
      remainingDeck: [4, 4, 4, 4, 4, 4, 4, 4, 4, 16],
      score: 0,
      streak: 0,
      livesRemaining: 3,
      holdsRemaining: 2,
      perfectRunStillPossible: true,
    },
    journal: [{ id: 1, at: 1_700_000_000_000, type: 'GAME_START', moveIndex: null, card: null, move: null, supersedes: null, note: null }],
    moves,
    decisions: moves.map(() => null),
    summary: {
      finalScore: 200,
      cardsPlayed: 2,
      deckSize: 52,
      busts: 0,
      holdsUsed: 0,
      livesRemaining: 3,
      twentyOnes: 1,
      fiveCards: 0,
      fiveCard21s: 0,
      threeSevens: 0,
      longestStreak: 2,
      streakBonusPoints: 50,
      perfectBonusAwarded: false,
      perfectRunStillPossible: true,
      completionReason: 'DECK_COMPLETE',
      elapsedMs: 1000,
      corrections: 0,
      engineErrors: 0,
      wildClears: null,
      noBustBonusAwarded: null,
    },
    analysis: null,
  };
}

// ---------------------------------------------------------------------------
// Test plumbing
// ---------------------------------------------------------------------------

interface Settled {
  readonly state: 'resolved' | 'rejected';
  readonly reason: string;
}

/** Records WHICH WAY a promise settled, so a test can assert that it never resolved. */
function settle(promise: Promise<unknown>): Promise<Settled> {
  return promise.then(
    (): Settled => ({ state: 'resolved', reason: '' }),
    (error: unknown): Settled => ({ state: 'rejected', reason: error instanceof Error ? error.message : String(error) }),
  );
}

/** Writes rows straight into the object store, bypassing the port - the only way to plant a corrupt row. */
function writeRaw(factory: Factory, name: string, rows: readonly unknown[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = factory.open(name, REPLAY_DB_VERSION);
    request.onerror = () => reject(new Error('raw open failed'));
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(REPLAY_STORE_NAME, 'readwrite');
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onabort = () => {
        db.close();
        reject(new Error('raw write aborted'));
      };
      const store = transaction.objectStore(REPLAY_STORE_NAME);
      for (const row of rows) store.put(row);
    };
  });
}

/** Another "tab" upgrading the same database: 'opened' means our connection got out of the way. */
function openRawVersion(factory: Factory, name: string, version: number, waitMs: number): Promise<'opened' | 'blocked'> {
  return new Promise<'opened' | 'blocked'>((resolve) => {
    const request = factory.open(name, version);
    const timer = setTimeout(() => resolve('blocked'), waitMs);
    request.onsuccess = () => {
      clearTimeout(timer);
      request.result.close();
      resolve('opened');
    };
    request.onerror = () => {
      clearTimeout(timer);
      resolve('blocked');
    };
  });
}

/** A factory whose open() never answers, optionally firing `blocked` first (another tab holds the old version). */
function stalledFactory(fireBlocked: boolean): Factory {
  const open = (): IDBOpenDBRequest => {
    const request = { onblocked: null, onerror: null, onsuccess: null, onupgradeneeded: null, error: null, result: null, transaction: null } as unknown as IDBOpenDBRequest;
    if (fireBlocked) queueMicrotask(() => request.onblocked?.(new Event('blocked') as unknown as IDBVersionChangeEvent));
    return request;
  };
  return { open } as unknown as Factory;
}

// ---------------------------------------------------------------------------
// The behaviour both implementations must show, written once
// ---------------------------------------------------------------------------

function behavesLikeAReplayDb(label: string, open: () => Promise<ReplayDb>, kind: ReplayDb['kind']): void {
  describe(`${label}: shared behaviour`, () => {
    it('reports its kind', async () => {
      const db = await open();
      expect(db.kind).toBe(kind);
      db.close();
    });

    it('round-trips a record, lists newest first, and answers null for an unknown id', async () => {
      const db = await open();
      await db.put(makeRecord('g-old', 1000));
      await db.put(makeRecord('g-new', 3000));
      await db.put(makeRecord('g-mid', 2000));
      expect((await db.list()).map((r) => r.gameId)).toEqual(['g-new', 'g-mid', 'g-old']);
      expect(await db.get('g-mid')).toEqual(makeRecord('g-mid', 2000));
      expect(await db.get('no-such-game')).toBeNull();
      db.close();
    });

    it('breaks a savedAt tie by gameId, and puts records with an unknown savedAt last', async () => {
      const db = await open();
      await db.put(makeRecord('g-a', 2000));
      await db.put(makeRecord('g-b', 2000));
      await db.put(makeRecord('g-undated', null));
      expect((await db.list()).map((r) => r.gameId)).toEqual(['g-b', 'g-a', 'g-undated']);
      db.close();
    });

    it('a later put with a higher revision replaces the record, leaving one row', async () => {
      const db = await open();
      await db.put(makeRecord('g-rev', 1000));
      const updated: ReplayRecord = { ...makeRecord('g-rev', 5000), revision: 2 };
      await db.put(updated);
      const listed = await db.list();
      expect(listed).toHaveLength(1);
      expect(listed[0]!.revision).toBe(2);
      expect(await db.get('g-rev')).toEqual(updated);
      db.close();
    });

    it('delete removes one record and leaves the others; deleting an unknown id is a no-op', async () => {
      const db = await open();
      await db.put(makeRecord('g-keep', 2000));
      await db.put(makeRecord('g-drop', 1000));
      await db.delete('g-drop');
      await db.delete('never-existed');
      expect((await db.list()).map((r) => r.gameId)).toEqual(['g-keep']);
      expect(await db.get('g-drop')).toBeNull();
      db.close();
    });

    it('refuses a record that cannot be stored, and stores nothing (never silently)', async () => {
      const db = await open();
      const clean = makeRecord('g-clean', 2000);
      await db.put(clean);
      // `environment.rules` is `unknown`, so a function there type-checks and is un-cloneable at runtime.
      const poisoned: ReplayRecord = { ...makeRecord('g-poisoned', 3000), environment: { ...clean.environment, rules: () => 21 } };
      const settled = await settle(db.put(poisoned));
      expect(settled.state).toBe('rejected');
      expect(settled.reason).toContain('g-poisoned');
      expect((await db.list()).map((r) => r.gameId)).toEqual(['g-clean']);
      db.close();
    });

    it('refuses a record with no gameId rather than writing an unreachable row', async () => {
      const db = await open();
      const settled = await settle(db.put({ ...makeRecord('g-x', 1000), gameId: '' }));
      expect(settled.state).toBe('rejected');
      expect(settled.reason).toContain('gameId');
      expect(await db.list()).toEqual([]);
      db.close();
    });

    it('rejects, rather than pretending to work, after close()', async () => {
      const db = await open();
      await db.put(makeRecord('g-1', 1000));
      db.close();
      expect((await settle(db.put(makeRecord('g-2', 2000)))).state).toBe('rejected');
      expect((await settle(db.list())).state).toBe('rejected');
    });
  });
}

behavesLikeAReplayDb('IndexedDB', () => openIndexedDbReplays({ factory: new IDBFactory(), name: 'shared-behaviour' }), 'indexeddb');
behavesLikeAReplayDb('memory', () => Promise.resolve(createMemoryReplayDb()), 'memory');

// ---------------------------------------------------------------------------
// Transaction semantics: request success is NOT success
// ---------------------------------------------------------------------------

describe('put resolves on transaction complete, not on request success', () => {
  it('rejects when the transaction aborts after the put request has already succeeded', async () => {
    const factory = new IDBFactory();
    const name = 'aborting-write';
    const seenInsideTransaction: (string | null)[] = [];
    const db = await openIndexedDbReplays({
      factory,
      name,
      onWriteTransaction: (transaction) => {
        const readBack = transaction.objectStore(REPLAY_STORE_NAME).get('g-abort');
        readBack.onsuccess = () => {
          // The put REQUEST has already succeeded: the row is visible inside the open transaction.
          seenInsideTransaction.push((readBack.result as { gameId?: string } | undefined)?.gameId ?? null);
          // And the transaction still fails. Nothing here may ever be reported as saved.
          transaction.abort();
        };
      },
    });
    const settled = await settle(db.put(makeRecord('g-abort', 4000)));
    expect(settled.state).toBe('rejected');
    expect(settled.reason).toMatch(/abort/i);
    expect(seenInsideTransaction).toEqual(['g-abort']);
    db.close();

    const reader = await openIndexedDbReplays({ factory, name });
    expect(await reader.get('g-abort')).toBeNull();
    expect(await reader.list()).toEqual([]);
    reader.close();
  });

  it('rejects when a later request in the same transaction fails (the QuotaExceededError path)', async () => {
    const factory = new IDBFactory();
    const record = makeRecord('g-constraint', 4000);
    const db = await openIndexedDbReplays({
      factory,
      name: 'failing-request',
      onWriteTransaction: (transaction) => {
        // `add` on the key the put just wrote raises ConstraintError. Left uncancelled, exactly like a
        // real QuotaExceededError, it propagates and aborts the whole transaction.
        transaction.objectStore(REPLAY_STORE_NAME).add(record);
      },
    });
    const settled = await settle(db.put(record));
    expect(settled.state).toBe('rejected');
    expect(settled.reason).toContain('g-constraint');
    expect(await db.get('g-constraint')).toBeNull();
    db.close();
  });
});

// ---------------------------------------------------------------------------
// Total reading
// ---------------------------------------------------------------------------

describe('reading is total', () => {
  it('skips stored rows that no longer parse, returns the rest, and reports each one', async () => {
    const factory = new IDBFactory();
    const name = 'corrupt-rows';
    const writer = await openIndexedDbReplays({ factory, name });
    await writer.put(makeRecord('g-good-1', 2000));
    await writer.put(makeRecord('g-good-2', 1000));
    writer.close();

    await writeRaw(factory, name, [
      { gameId: 'g-junk-future', schemaVersion: REPLAY_SCHEMA_VERSION + 1, moves: [] },
      { gameId: 'g-junk-bare' },
      { gameId: 'g-junk-moves', schemaVersion: REPLAY_SCHEMA_VERSION, moves: 'not an array' },
    ]);

    const corrupt: { gameId: string | null; reason: string }[] = [];
    const db = await openIndexedDbReplays({ factory, name, onCorrupt: (gameId, reason) => corrupt.push({ gameId, reason }) });

    expect((await db.list()).map((r) => r.gameId)).toEqual(['g-good-1', 'g-good-2']);
    expect(corrupt.map((c) => c.gameId).sort()).toEqual(['g-junk-bare', 'g-junk-future', 'g-junk-moves']);
    expect(corrupt.every((c) => c.reason.length > 0)).toBe(true);
    expect(corrupt.find((c) => c.gameId === 'g-junk-future')?.reason).toContain('newer than this build understands');
    expect(corrupt.find((c) => c.gameId === 'g-junk-moves')?.reason).toContain('moves');

    // A corrupt row is skipped, not repaired and not deleted: it is still there for a later build.
    expect(await db.get('g-junk-future')).toBeNull();
    db.close();
    const after = await openIndexedDbReplays({ factory, name });
    expect((await after.list()).map((r) => r.gameId)).toEqual(['g-good-1', 'g-good-2']);
    after.close();
    expect(await readRawKeys(factory, name)).toContain('g-junk-future');
  });

  it('the memory implementation drops an unusable seed row instead of serving it', async () => {
    const db = createMemoryReplayDb([makeRecord('g-seed', 1000), { gameId: '' } as unknown as ReplayRecord]);
    expect((await db.list()).map((r) => r.gameId)).toEqual(['g-seed']);
  });

  it('the memory implementation deep-copies on the way in and out', async () => {
    const record = makeRecord('g-copy', 1000);
    const db = createMemoryReplayDb();
    await db.put(record);
    const first = await db.get('g-copy');
    expect(first).toEqual(record);
    (first as unknown as { moves: unknown[] }).moves.push({ tampered: true });
    expect(await db.get('g-copy')).toEqual(record);
  });
});

function readRawKeys(factory: Factory, name: string): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    const request = factory.open(name, REPLAY_DB_VERSION);
    request.onerror = () => reject(new Error('raw open failed'));
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(REPLAY_STORE_NAME, 'readonly');
      const keys = transaction.objectStore(REPLAY_STORE_NAME).getAllKeys();
      transaction.oncomplete = () => {
        db.close();
        resolve(keys.result.map((key) => String(key)));
      };
    };
  });
}

// ---------------------------------------------------------------------------
// Opening: unavailable, blocked, silent
// ---------------------------------------------------------------------------

describe('openIndexedDbReplays', () => {
  it('rejects when there is no IndexedDB at all, having thrown nothing at import time', async () => {
    expect((globalThis as unknown as Record<string, unknown>).indexedDB).toBeUndefined();
    const settled = await settle(openIndexedDbReplays());
    expect(settled.state).toBe('rejected');
    expect(settled.reason).toContain('IndexedDB is unavailable');
    expect(settled.reason).toContain('factory');
  });

  it('uses the indexedDB global when no factory is given', async () => {
    const globals = globalThis as unknown as Record<string, unknown>;
    globals.indexedDB = new IDBFactory();
    globals.IDBKeyRange = IDBKeyRange;
    try {
      const db = await openIndexedDbReplays({ name: 'global-path' });
      await db.put(makeRecord('g-global', 1000));
      expect((await db.list()).map((r) => r.gameId)).toEqual(['g-global']);
      db.close();
    } finally {
      delete globals.indexedDB;
      delete globals.IDBKeyRange;
    }
    expect(globalThis as unknown as Record<string, unknown>).not.toHaveProperty('indexedDB');
  });

  it('rejects with a clear message when the upgrade is blocked, instead of hanging forever', async () => {
    const settled = await settle(openIndexedDbReplays({ factory: stalledFactory(true), name: 'blocked-db', timeoutMs: 25 }));
    expect(settled.state).toBe('rejected');
    expect(settled.reason).toContain('blocked');
    expect(settled.reason).toContain('another tab');
  });

  it('rejects when the open request never answers', async () => {
    const settled = await settle(openIndexedDbReplays({ factory: stalledFactory(false), name: 'silent-db', timeoutMs: 25 }));
    expect(settled.state).toBe('rejected');
    expect(settled.reason).toContain('timed out after 25ms');
  });

  it('creates the store and the savedAt index on first open', async () => {
    const factory = new IDBFactory();
    const name = 'fresh-db';
    const db = await openIndexedDbReplays({ factory, name });
    db.close();
    expect(await describeSchema(factory, name)).toEqual({ store: REPLAY_STORE_NAME, keyPath: 'gameId', index: 'savedAt' });
  });

  it('never blocks another tab: the open connection closes itself on versionchange', async () => {
    const factory = new IDBFactory();
    const name = 'versionchange-db';
    const db = await openIndexedDbReplays({ factory, name });
    await db.put(makeRecord('g-v', 1000));
    expect(await openRawVersion(factory, name, REPLAY_DB_VERSION + 1, 500)).toBe('opened');
    db.close();
  });
});

function describeSchema(factory: Factory, name: string): Promise<{ store: string; keyPath: string; index: string }> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, REPLAY_DB_VERSION);
    request.onerror = () => reject(new Error('raw open failed'));
    request.onsuccess = () => {
      const db = request.result;
      const store = db.transaction(REPLAY_STORE_NAME, 'readonly').objectStore(REPLAY_STORE_NAME);
      const described = { store: store.name, keyPath: String(store.keyPath), index: String(store.indexNames[0]) };
      db.close();
      resolve(described);
    };
  });
}
