/**
 * REGRESSION TESTS for the open review findings of the phase-7 history work (CHAT-README, turn 21).
 * Each test reproduces one finding exactly as reported and failed before its fix:
 *
 *  1. adopt() raced hydrateFromDb(): after a reload the idle save wrote a record with empty decisions and journal
 *     over the stored one, while the status said "saved".
 *  2. Two tabs share one active game id: the stale tab's page-hide flush overwrote the newer record.
 *  3. stopPractice() relabelled the practice game in progress as a real game.
 *  4. Corrupt rows were dropped by list() before the export saw them, so manifest.omitted could never fire.
 *  5. After a correction the recorded risk block still described the ENGINE's move, not the applied one.
 *  6. engineErrors carried over into the next game.
 *  7. Undoing back to an empty board left an orphan IN_PROGRESS record behind.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { CardMove, GameState, Rank, Recommendation } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { optimalModel } from '../config/optimalEngine';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { recommendMove } from '../engine/strategyEngine';
import { ACTIVE_KEY, HistoryRecorder, type HistoryDeps } from '../replay/historyService';
import { REPLAY_DB_VERSION, REPLAY_STORE_NAME, createMemoryReplayDb, guardDecision, openIndexedDbReplays, type ReplayDb } from '../replay/replayDb';
import { MemoryStorage } from './memoryStorage';
import { stateWithColumns } from './testUtils';
import { buildRecord } from '../replay/recorder';

async function settle(ms = 40): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

/** A recorder whose idle save runs at once – the worst case for every race below. */
function recorder(db: ReplayDb | Promise<ReplayDb>, extra: HistoryDeps = {}): HistoryRecorder {
  return new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), ...extra });
}

/** Enter `card` the way the store does: the engine recommends, the move is applied, then the recorder is told. */
function engineCard(state: GameState, card: Rank, t0 = 1000): { state: GameState; rec: Recommendation } {
  const rec = recommendMove(state, card, { engine: 'v2', model: optimalModel() });
  const res = applyCard(state, card, rec.move, { recommendedMove: rec.move, reason: 'test', decisionTimeMs: 1, timestamp: t0 + state.cardsProcessed }, GAME_RULES);
  if (!res.ok) throw new Error(res.error.message);
  return { state: res.state, rec };
}

function forcedCard(state: GameState, card: Rank, move: CardMove): GameState {
  const res = applyCard(state, card, move as Exclude<CardMove, { type: 'HOLD' }>, { recommendedMove: null, reason: 'forced', decisionTimeMs: 1, timestamp: 1000 + state.cardsProcessed }, GAME_RULES);
  if (!res.ok) throw new Error(res.error.message);
  return res.state;
}

/** Play `cards` through the engine and the recorder; returns the final state. `t0` sets the entry times (one game each). */
function playThrough(r: HistoryRecorder | null, cards: readonly Rank[], from: GameState = createInitialState(GAME_RULES), t0 = 1000): GameState {
  let state = from;
  for (const card of cards) {
    const step = engineCard(state, card, t0);
    state = step.state;
    r?.noteCard(state, step.rec, card);
  }
  return state;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('finding 1 – a reload never writes an empty record over the stored one', () => {
  it('the idle save fires before hydration has read the stored record: decisions and journal survive, and "saved" is true', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    // first session: three engine decisions saved
    const first = recorder(db, { storage, newId: () => 'reload-1' });
    const state = playThrough(first, ['9', '5', 'T']);
    await settle();
    const before = (await db.get('reload-1'))!;
    expect(before.decisions.filter((d) => d !== null)).toHaveLength(3);

    // reload: the database opens slowly, the idle save runs immediately
    let openDb!: (db: ReplayDb) => void;
    const slow = new Promise<ReplayDb>((resolve) => (openDb = resolve));
    const second = recorder(slow, { storage });
    second.adopt(state, 'unknown');
    second.saveNow(); // the page is hidden at once: still nothing may be written before the merge
    openDb(db);
    await settle();

    // nothing changed by reloading: the stored copy is untouched, and it is reported as saved
    const after = (await db.get('reload-1'))!;
    expect(after.decisions.filter((d) => d !== null)).toHaveLength(3);
    expect(after.journal.filter((e) => e.type === 'CARD')).toHaveLength(3);
    expect(after.revision).toBe(before.revision);
    expect(second.getStatus().phase).toBe('saved');
    expect(second.getStatus().savedRevision).toBe(after.revision);

    // the next card writes the merged record: everything from before the reload, the RESTORED note, the new card
    playThrough(second, ['7'], state);
    await settle();
    const next = (await db.get('reload-1'))!;
    expect(next.decisions.filter((d) => d !== null)).toHaveLength(4);
    expect(next.journal.filter((e) => e.type === 'CARD')).toHaveLength(4);
    expect(next.journal.filter((e) => e.type === 'RESTORED')).toHaveLength(1);
    expect(next.revision).toBeGreaterThan(before.revision);
    expect(second.getStatus().phase).toBe('saved');
  });

  it('cards entered while hydration is still running are merged, not lost', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'reload-2' });
    const state = playThrough(first, ['9', '5']);
    await settle();

    let openDb!: (db: ReplayDb) => void;
    const slow = new Promise<ReplayDb>((resolve) => (openDb = resolve));
    const second = recorder(slow, { storage });
    second.adopt(state, 'unknown');
    playThrough(second, ['7'], state); // the player keeps going before the database answered
    openDb(db);
    await settle();

    const after = (await db.get('reload-2'))!;
    expect(after.moves).toHaveLength(3);
    expect(after.decisions.filter((d) => d !== null)).toHaveLength(3);
    expect(after.journal.filter((e) => e.type === 'CARD').map((e) => e.moveIndex)).toEqual([0, 1, 2]);
    expect(new Set(after.journal.map((e) => e.id)).size).toBe(after.journal.length); // ids stay unique
  });
});

describe('finding 2 – a stale tab never overwrites a newer record of the same game', () => {
  it('tab B continued the game; the stale tab A hiding writes nothing, and a card played in A is refused and A is told', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tabA = recorder(db, { storage, newId: () => 'shared-1' });
    const three = playThrough(tabA, ['9', '5', 'T']);
    await settle();

    const tabB = recorder(db, { storage });
    await settle(5);
    tabB.adopt(three, 'unknown');
    await settle();
    playThrough(tabB, ['2', '3'], three);
    await settle();
    expect((await db.get('shared-1'))!.moves).toHaveLength(5);

    tabA.saveNow(); // the stale tab is hidden (visibilitychange): it has nothing unsaved, so it writes nothing
    await settle();
    expect((await db.get('shared-1'))!.moves).toHaveLength(5);
    expect(tabA.getStatus().phase).toBe('saved');

    playThrough(tabA, ['4'], three); // the stale tab plays on from ITS board: a different branch
    tabA.saveNow();
    await settle();
    const stored = (await db.get('shared-1'))!;
    expect(stored.moves).toHaveLength(5);
    expect(tabA.getStatus().phase).toBe('failed');
    expect(tabA.getStatus().message).toMatch(/another tab/i);
    expect(tabA.buildCurrent()?.moves).toHaveLength(4); // still downloadable, nothing lost
  });
});

describe('finding 3 – stopping practice does not relabel the practice game', () => {
  it('practice cards, stopPractice(), more cards: the record stays practice', async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.resetModules();
    const { gameStore } = await import('../hooks/gameStore');
    gameStore.startPractice('tap');
    gameStore.enterPracticeCard();
    gameStore.enterPracticeCard();
    gameStore.stopPractice();
    const remaining = gameStore.getSnapshot().session.game.remainingDeck;
    const next = (['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as Rank[]).find((_, i) => (remaining[i] ?? 0) > 0)!;
    gameStore.enterCard(next);
    await settle(150);
    const list = await gameStore.history.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.summary.cardsPlayed).toBe(3);
    expect(list[0]!.source).toBe('practice');
  });

  it('the label still follows the mode for a game that has not started yet', async () => {
    const db = createMemoryReplayDb();
    const r = recorder(db, { newId: () => 'label-1' });
    r.setSource('practice');
    r.setSource('real'); // nothing recorded yet: this is the label of the game about to start
    playThrough(r, ['9']);
    await settle();
    expect((await db.get('label-1'))!.source).toBe('real');
  });
});

describe('finding 4 – unreadable stored rows reach the archive', () => {
  it('a corrupt row is named in the archive manifest and counted by the recorder', async () => {
    const factory = new IDBFactory();
    const name = 'findings-corrupt';
    const r = recorder(openIndexedDbReplays({ factory, name }), { newId: () => 'good-1' });
    playThrough(r, ['9', '5']);
    await settle();
    await plantRaw(factory, name, [{ gameId: 'junk-1', schemaVersion: 1 }]);

    const scan = await r.scan();
    expect(scan.records.map((x) => x.gameId)).toEqual(['good-1']);
    expect(scan.unreadable.map((x) => x.gameId)).toEqual(['junk-1']);

    const bundle = await r.buildArchive(1_700_000_000_000);
    expect(bundle.included).toBe(1);
    expect(bundle.omitted.map((o) => o.gameId)).toEqual(['junk-1']);
    expect(bundle.omitted[0]!.reason.length).toBeGreaterThan(0);
  });
});

describe('finding 5 – the risk block describes the move that was actually applied', () => {
  it('a correction onto a busting column records that state (Perfect lost), not the engine’s safe move', async () => {
    const db = createMemoryReplayDb();
    const r = recorder(db, { newId: () => 'risk-1' });
    const board = stateWithColumns(['T,9', '', '', '']);
    r.noteCard(board, null, '9'); // the two set-up cards are on record
    const { state: engineAfter, rec } = engineCard(board, 'T');
    expect(rec.outcome.busts).toBe(false);
    const index = engineAfter.actionHistory.length - 1;
    r.noteCard(engineAfter, rec, 'T');
    const engineRisk = r.buildCurrent()!.decisions[index]!.risk!;
    expect(engineRisk.perfectProbability).toBeGreaterThan(0);
    expect(engineRisk.pScoreNext).not.toBeNull();

    // the player puts the ten on the 19 instead: a bust, the Perfect bonus is gone
    const corrected = forcedCard(board, 'T', { type: 'PLAY', column: 0 });
    expect(corrected.perfectRunStillPossible).toBe(false);
    r.noteCorrection(corrected, { type: 'PLAY', column: 0 });
    await settle();
    const decision = (await db.get('risk-1'))!.decisions[index]!;
    expect(decision.actionSource).toBe('player-corrected');
    expect(decision.recommendedMove).toEqual(rec.move); // the engine's view is kept...
    expect(decision.risk!.perfectProbability).toBe(0); // ...but the risk is of the applied move
    expect(decision.risk!.pScoreNext).toBeNull(); // chain numbers described the other move
    expect(decision.risk!.pNoSafeColumnNext).toBeNull();
  });
});

describe('finding 6 – per-game counters start at zero', () => {
  it('engine errors of one game do not appear in the next', async () => {
    const db = createMemoryReplayDb();
    let n = 0;
    const r = recorder(db, { newId: () => `count-${++n}` });
    r.noteEngineError();
    r.noteEngineError();
    const one = playThrough(r, ['9']);
    r.startNewGame(one, 'real');
    playThrough(r, ['5']);
    await settle();
    expect((await db.get('count-1'))!.summary.engineErrors).toBe(2);
    expect((await db.get('count-2'))!.summary.engineErrors).toBe(0);
  });
});

describe('finding 7 – undoing to an empty board leaves nothing behind', () => {
  it('the record is removed, the active id cleared, and NEW GAME archives nothing', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const r = recorder(db, { storage, newId: () => 'orphan-1' });
    const s0 = createInitialState(GAME_RULES);
    const s1 = forcedCard(s0, '9', { type: 'PLAY', column: 0 });
    const s2 = forcedCard(s1, '5', { type: 'PLAY', column: 1 });
    r.noteCard(s1, null, '9');
    r.noteCard(s2, null, '5');
    await settle();
    expect(await db.get('orphan-1')).not.toBeNull();

    r.noteUndo(s1);
    r.noteUndo(s0);
    await settle();
    expect(await db.get('orphan-1')).toBeNull();
    expect(r.activeId()).toBeNull();
    expect(storage.getItem(ACTIVE_KEY)).toBeNull();
    r.startNewGame(s0, 'real');
    await settle();
    expect(await db.list()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// REVIEW ROUND 2 – an adversarial review of the fixes above found these (all reproduced by the reviewers against the
// first version of the fixes; the ones marked "pre-existing" also fail against main's original code).
// ---------------------------------------------------------------------------------------------------------------

describe('round 2 – a tab that only opened the game never locks the playing tab out', () => {
  it('B opens the game and does nothing; A plays on and saves every card; B hiding writes nothing', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tabA = recorder(db, { storage, newId: () => 'lock-1' });
    const three = playThrough(tabA, ['9', '5', 'T']);
    await settle();
    const tabB = recorder(db, { storage });
    await settle(5);
    tabB.adopt(three, 'unknown');
    await settle();
    tabB.saveNow(); // B is hidden again
    await settle();
    expect((await db.get('lock-1'))!.revision).toBe(3); // opening and hiding B wrote nothing

    playThrough(tabA, ['2', '3', '4'], three);
    await settle();
    expect((await db.get('lock-1'))!.moves).toHaveLength(6);
    expect(tabA.getStatus().phase).toBe('saved');
  });

  it('a stored copy re-saved elsewhere WITHOUT new moves (an older build wrote a RESTORED note) does not block the tab that is ahead', async () => {
    const db = createMemoryReplayDb();
    const tabA = recorder(db, { newId: () => 'lock-2' });
    const three = playThrough(tabA, ['9', '5', 'T']);
    await settle();
    const stored = (await db.get('lock-2'))!;
    await db.put({ ...stored, revision: stored.revision + 1 }); // someone else bumped it, same moves
    playThrough(tabA, ['2'], three);
    await settle();
    const after = (await db.get('lock-2'))!;
    expect(after.moves).toHaveLength(4);
    expect(after.revision).toBeGreaterThan(stored.revision + 1);
    expect(tabA.getStatus().phase).toBe('saved');
    expect(tabA.getStatus().savedRevision).toBe(after.revision);
  });
});

describe('round 2 – a failed read after a reload is not "nothing stored"', () => {
  it('the stored copy is never overwritten while it cannot be read; Retry reads it again and then saves', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'read-1' });
    const state = playThrough(first, ['9', '5', 'T']);
    await settle();

    let failReads = 1;
    const flaky: ReplayDb = { ...db, get: (id) => (failReads-- > 0 ? Promise.reject(new Error('transient read failure')) : db.get(id)) };
    const second = recorder(flaky, { storage });
    second.adopt(state, 'unknown');
    await settle();
    expect(second.getStatus().phase).toBe('failed');
    expect(second.getStatus().message).toMatch(/could not be read back/i);

    const four = playThrough(second, ['7'], state);
    await settle();
    expect((await db.get('read-1'))!.moves).toHaveLength(3); // not overwritten with a copy that lacks the decisions
    expect(second.buildCurrent()!.moves).toHaveLength(4); // nothing lost: downloadable

    second.retry();
    await settle();
    const after = (await db.get('read-1'))!;
    expect(after.moves).toHaveLength(four.actionHistory.length);
    expect(after.decisions.filter((d) => d !== null)).toHaveLength(4);
    expect(second.getStatus().phase).toBe('saved');
  });
});

describe('round 2 – after a reload the stored copy is merged only where it IS the restored game', () => {
  it('an undo whose save was lost before a reload of the SAME tab: the tab owns its board, the record follows it and stays saveable (pre-existing)', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tab = new MemoryStorage(); // this tab's own storage (sessionStorage in the app): survives its reload
    let frozen = false;
    const first = recorder(db, { storage, tabStorage: tab, newId: () => 'undo-lost', schedule: (run) => (frozen ? undefined : run()) });
    const three = playThrough(first, ['9', '5', 'T']);
    const five = playThrough(first, ['2', '3'], three);
    await settle();
    expect((await db.get('undo-lost'))!.moves).toHaveLength(5);
    frozen = true; // from here on the saves never land (the tab is killed before its idle callback)
    first.noteUndo(playThrough(null, ['2'], three));
    first.noteUndo(three);
    expect(five.actionHistory).toHaveLength(5);

    const second = recorder(db, { storage, tabStorage: tab }); // the same tab, reloaded: the session holds 3 cards
    second.adopt(three, 'unknown');
    await settle();
    let after = (await db.get('undo-lost'))!;
    expect(after.moves).toHaveLength(3);
    expect(after.decisions.filter((d) => d !== null)).toHaveLength(3);
    expect(after.journal.some((e) => e.type === 'UNDO' && e.moveIndex === 3)).toBe(true);
    expect(second.getStatus().phase).toBe('saved');

    playThrough(second, ['4'], three);
    await settle();
    after = (await db.get('undo-lost'))!;
    expect(after.moves).toHaveLength(4);
    expect(second.getStatus().phase).toBe('saved');
  });

  it('a board that branches from a saved copy it cannot claim leaves that copy untouched and continues as a separate record (pre-existing)', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'branch-1' });
    playThrough(first, ['9', '5', 'T']);
    await settle();
    const branched = playThrough(null, ['9', '5', 'A']); // a board with an Ace where the saved copy has the Ten

    let n = 0;
    const second = recorder(db, { storage, newId: () => `fork-${++n}` }); // another tab: no mark of its own
    second.adopt(branched, 'unknown');
    await settle();
    expect(await db.list()).toHaveLength(1); // opening writes nothing
    expect((await db.get('branch-1'))!.moves[2]!.incomingCard).toBe('T');

    playThrough(second, ['2'], branched);
    await settle();
    const saved = (await db.get('branch-1'))!;
    expect(saved.moves.map((m) => m.incomingCard)).toEqual(['9', '5', 'T']); // untouched
    const forked = (await db.list()).find((r) => r.gameId !== 'branch-1')!;
    expect(forked.moves.map((m) => m.incomingCard)).toEqual(['9', '5', 'A', '2']);
    expect(forked.decisions[0]).not.toBeNull(); // the shared moves keep their engine decisions
    expect(forked.decisions[1]).not.toBeNull();
    expect(forked.decisions[2]).toBeNull(); // the stored decision was for the Ten, not this Ace
    expect(forked.decisions[3]).not.toBeNull();
    expect(second.getStatus().phase).toBe('saved');
  });

  it('the same branch made in THIS tab before its save was lost rewrites its own record in place (no second record)', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tab = new MemoryStorage();
    let frozen = false;
    const first = recorder(db, { storage, tabStorage: tab, newId: () => 'branch-2', schedule: (run) => (frozen ? undefined : run()) });
    const two = playThrough(first, ['9', '5']);
    const three = playThrough(first, ['T'], two);
    await settle();
    frozen = true;
    first.noteUndo(two);
    const { state: branched, rec } = engineCard(two, 'A');
    first.noteCard(branched, rec, 'A');
    expect(three.actionHistory).toHaveLength(3);

    const second = recorder(db, { storage, tabStorage: tab });
    second.adopt(branched, 'unknown');
    await settle();
    const all = await db.list();
    expect(all).toHaveLength(1);
    expect(all[0]!.gameId).toBe('branch-2');
    expect(all[0]!.moves.map((m) => m.incomingCard)).toEqual(['9', '5', 'A']);
    expect(all[0]!.decisions[2]).toBeNull(); // the Ace's decision was lost with that save; the Ten's is not reused
    expect(all[0]!.journal.some((e) => e.type === 'UNDO' && e.moveIndex === 2)).toBe(true);
  });

  it('a marker that names ANOTHER game (another tab started one) is not trusted: both games keep their own record (pre-existing)', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tabA = recorder(db, { storage, newId: () => 'game-X' });
    const x2 = playThrough(tabA, ['9', '5'], undefined, 1000);
    await settle();
    const tabB = recorder(db, { storage, newId: () => 'game-Y' });
    await settle(5);
    playThrough(tabB, ['T', 'A'], undefined, 5000); // B starts game Y: the shared marker now names Y
    await settle();
    const x4 = playThrough(tabA, ['7', '2'], x2, 1000);
    await settle();

    const reloadedA = recorder(db, { storage, newId: () => 'fresh-id' });
    reloadedA.adopt(x4, 'unknown');
    await settle();
    playThrough(reloadedA, ['3'], x4, 1000);
    await settle();

    expect(reloadedA.activeId()).toBe('game-X');
    const all = await db.list();
    expect(all.map((r) => r.gameId).sort()).toEqual(['game-X', 'game-Y']);
    expect((await db.get('game-X'))!.moves).toHaveLength(5);
    expect((await db.get('game-Y'))!.moves.map((m) => m.incomingCard)).toEqual(['T', 'A']);
    expect((await db.get('game-X'))!.decisions.filter((d) => d !== null)).toHaveLength(5);
  });

  it('a timer that ran out survives a reload and is archived as TIMER_EXPIRED, not ABANDONED (pre-existing)', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'timer-1' });
    const three = playThrough(first, ['9', '5', 'T']);
    first.noteTimerExpired(three);
    await settle();
    expect((await db.get('timer-1'))!.outcome).toBe('TIMER_EXPIRED');

    const second = recorder(db, { storage });
    second.adopt(three, 'unknown');
    await settle();
    const four = playThrough(second, ['2'], three);
    await settle();
    expect((await db.get('timer-1'))!.outcome).toBe('TIMER_EXPIRED');
    second.startNewGame(four, 'real');
    await settle();
    expect((await db.get('timer-1'))!.outcome).toBe('TIMER_EXPIRED');
  });
});

describe('round 2 – the save status always describes the game on screen', () => {
  it('the previous game’s archive completing late never marks the new game saved, and the new game’s saves are reported', async () => {
    const db = createMemoryReplayDb();
    let gate: Promise<void> = Promise.resolve();
    const gated: ReplayDb = { ...db, putGuarded: async (record, base) => (await gate, db.putGuarded(record, base)) };
    let n = 0;
    const r = recorder(gated, { newId: () => `stat-${++n}` });
    const one = playThrough(r, ['9', '5', 'T', '2', '3']);
    await settle();

    let open!: () => void;
    gate = new Promise<void>((resolve) => (open = resolve));
    r.startNewGame(one, 'real'); // the archive write hangs
    playThrough(r, ['4']); // the next game's first card
    open();
    await settle();

    const second = (await db.get('stat-2'))!;
    expect(r.getStatus().gameId).toBe('stat-2');
    expect(r.getStatus().phase).toBe('saved');
    expect(r.getStatus().savedRevision).toBe(second.revision);
  });

  it('a failed archive of the previous game that succeeds on Retry clears the failure (pre-existing)', async () => {
    const db = createMemoryReplayDb();
    let failWrites = 0;
    const flaky: ReplayDb = { ...db, putGuarded: (record, base) => (failWrites-- > 0 ? Promise.reject(new Error('AbortError: the transaction was aborted')) : db.putGuarded(record, base)) };
    let n = 0;
    const r = recorder(flaky, { newId: () => `retry-${++n}` });
    const one = playThrough(r, ['9', '5']);
    await settle();
    failWrites = 1;
    r.startNewGame(one, 'real');
    await settle();
    // the failure of the EARLIER game is listed on its own; the game on screen (none yet) is not "failed"
    expect(r.getStatus().unsaved.map((u) => u.gameId)).toEqual(['retry-1']);
    expect(r.getStatus().unsaved[0]!.message).toMatch(/previous game was not saved/i);
    // ...and it stays listed – with its unsaved copy downloadable – after the next game's first card is saved
    playThrough(r, ['4'], undefined, 9000);
    await settle();
    expect(r.getStatus().phase).toBe('saved');
    expect(r.getStatus().unsaved.map((u) => u.gameId)).toEqual(['retry-1']);
    expect(r.unsavedRecord('retry-1')!.outcome).toBe('ABANDONED');
    r.retry();
    await settle();
    expect((await db.get('retry-1'))!.outcome).toBe('ABANDONED');
    expect(r.getStatus().unsaved).toEqual([]);
  });
});

describe('round 2 – a deleted game stays deleted', () => {
  it('a game deleted in another tab is not written back by the tab still showing it', async () => {
    const db = createMemoryReplayDb();
    const tabA = recorder(db, { newId: () => 'del-1' });
    const three = playThrough(tabA, ['9', '5', 'T']);
    await settle();
    const tabC = recorder(db, { newId: () => 'other' });
    await settle(5);
    await tabC.remove('del-1');
    playThrough(tabA, ['2'], three);
    await settle();
    expect(await db.get('del-1')).toBeNull();
    expect(tabA.getStatus().phase).toBe('failed');
    expect(tabA.getStatus().message).toMatch(/deleted/i);
  });

  it('the game still being played cannot be deleted from History (its next card would only bring it back)', async () => {
    const db = createMemoryReplayDb();
    const r = recorder(db, { newId: () => 'del-2' });
    playThrough(r, ['9']);
    await settle();
    await expect(r.remove('del-2')).rejects.toThrow(/still being played/i);
    expect(await db.get('del-2')).not.toBeNull();
  });
});

describe('round 2 – the in-memory database reads rows exactly like IndexedDB', () => {
  it('a row this version cannot read is reported by scan() and never served as a record', async () => {
    const db = createMemoryReplayDb();
    const r = recorder(db, { newId: () => 'twin-good' });
    playThrough(r, ['9']);
    await settle();
    const future = { ...(await db.get('twin-good'))!, gameId: 'twin-future', schemaVersion: 999 };
    await db.put(future);
    const scan = await db.scan();
    expect(scan.records.map((x) => x.gameId)).toEqual(['twin-good']);
    expect(scan.unreadable.map((x) => x.gameId)).toEqual(['twin-future']);
    expect((await db.list()).map((x) => x.gameId)).toEqual(['twin-good']);
    expect(await db.get('twin-future')).toBeNull();
    expect((await db.putGuarded(future, 0)).done).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// REVIEW ROUND 3 – a second adversarial review of the redesigned rules found these (all reproduced by the reviewers).
// ---------------------------------------------------------------------------------------------------------------

/** A slow database: `open()` resolves it. */
function slowDb(db: ReplayDb): { readonly promise: Promise<ReplayDb>; readonly open: () => void } {
  let resolve!: (d: ReplayDb) => void;
  const promise = new Promise<ReplayDb>((r) => (resolve = r));
  return { promise, open: () => resolve(db) };
}

describe('round 3 – a stale shared session never cuts down a game another tab saved', () => {
  it('tab A plays 9 cards; a new tab restores an older 3-card board (another tab persisted it): A\'s record is untouched and A is right to say saved', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tabA = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => 'shared-9' });
    const three = playThrough(tabA, ['9', '5', 'T']);
    playThrough(tabA, ['2', '3', '4', '6', '7', '8'], three);
    await settle();
    expect((await db.get('shared-9'))!.moves).toHaveLength(9);

    let n = 0;
    const tabC = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => `c-${++n}` });
    tabC.adopt(three, 'unknown'); // the shared session held another tab's stale 3-card board
    await settle();
    expect((await db.get('shared-9'))!.moves).toHaveLength(9);
    expect(await db.list()).toHaveLength(1); // opening C wrote nothing
    playThrough(tabC, ['A'], three); // and playing on in C makes a SEPARATE record
    await settle();
    expect((await db.get('shared-9'))!.moves).toHaveLength(9);
    expect(await db.list()).toHaveLength(2);
    expect(tabA.getStatus().phase).toBe('saved');
  });
});

describe('round 3 – corrections around a reload are corrections, not branches', () => {
  it('a correction made while the stored copy is still being read keeps the stored engine decision, with no false UNDO', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'late-fix' });
    const board = stateWithColumns(['T,9', '', '', '']);
    first.noteCard(board, null, '9');
    const { state: afterT, rec } = engineCard(board, 'T');
    first.noteCard(afterT, rec, 'T');
    await settle();

    const slow = slowDb(db);
    const second = recorder(slow.promise, { storage });
    second.adopt(afterT, 'unknown');
    const corrected = forcedCard(board, 'T', { type: 'PLAY', column: 0 });
    second.noteCorrection(corrected, { type: 'PLAY', column: 0 });
    slow.open();
    await settle();
    const after = (await db.get('late-fix'))!;
    const d = after.decisions[2]!;
    expect(d).not.toBeNull();
    expect(d.actionSource).toBe('player-corrected');
    expect(d.recommendedMove).toEqual(rec.move);
    expect(d.risk!.perfectProbability).toBe(0);
    expect(after.journal.some((e) => e.type === 'UNDO')).toBe(false);
    const fix = after.journal.find((e) => e.type === 'CORRECTION')!;
    expect(after.journal.find((e) => e.id === fix.supersedes)?.type).toBe('CARD');
  });

  it('the FIRST card corrected in this tab, its save lost, then a reload: still one record, now corrected', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tab = new MemoryStorage();
    let frozen = false;
    const first = recorder(db, { storage, tabStorage: tab, newId: () => 'first-fix', schedule: (run) => (frozen ? undefined : run()) });
    const s0 = createInitialState(GAME_RULES);
    const s1 = forcedCard(s0, '9', { type: 'PLAY', column: 0 });
    first.noteCard(s1, null, '9');
    await settle();
    frozen = true;
    const moved = forcedCard(s0, '9', { type: 'PLAY', column: 2 });
    first.noteCorrection(moved, { type: 'PLAY', column: 2 });

    const second = recorder(db, { storage, tabStorage: tab });
    second.adopt(moved, 'unknown');
    await settle();
    const all = await db.list();
    expect(all).toHaveLength(1);
    expect(all[0]!.gameId).toBe('first-fix');
    expect(all[0]!.moves[0]!.actualMove).toEqual({ type: 'PLAY', column: 2 });
    expect(all[0]!.journal.some((e) => e.type === 'CORRECTION' && e.moveIndex === 0)).toBe(true);
  });
});

describe('round 3 – undo while the stored copy is being read', () => {
  it('undo to an empty board during the read deletes the real record (no orphan)', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'empty-1' });
    const s1 = forcedCard(createInitialState(GAME_RULES), '9', { type: 'PLAY', column: 0 });
    first.noteCard(s1, null, '9');
    await settle();
    const slow = slowDb(db);
    const second = recorder(slow.promise, { storage });
    second.adopt(s1, 'unknown');
    second.noteUndo(createInitialState(GAME_RULES));
    slow.open();
    await settle();
    expect(await db.list()).toEqual([]);
  });

  it('an undo during the read is journaled once, after RESTORED', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'undo-once' });
    const two = playThrough(first, ['9', '5']);
    const three = playThrough(first, ['T'], two);
    await settle();
    const slow = slowDb(db);
    const second = recorder(slow.promise, { storage });
    second.adopt(three, 'unknown');
    second.noteUndo(two);
    slow.open();
    await settle();
    const after = (await db.get('undo-once'))!;
    expect(after.moves).toHaveLength(2);
    const types = after.journal.map((e) => e.type);
    expect(types.filter((x) => x === 'UNDO')).toHaveLength(1);
    expect(types.indexOf('UNDO')).toBeGreaterThan(types.indexOf('RESTORED'));
  });
});

describe('round 3 – nothing is written while the stored copies cannot be read', () => {
  it('the look-up by moves fails (marker named another game): no duplicate record, and Retry finds the real one', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tabA = recorder(db, { storage, newId: () => 'real-X' });
    const x = playThrough(tabA, ['9', '5'], undefined, 1000);
    await settle();
    const tabB = recorder(db, { storage, newId: () => 'other-Y' });
    await settle(5);
    playThrough(tabB, ['T'], undefined, 5000); // the shared marker now names Y
    await settle();

    let failLists = 1;
    const flaky: ReplayDb = { ...db, list: () => (failLists-- > 0 ? Promise.reject(new Error('transient list failure')) : db.list()) };
    const reloaded = recorder(flaky, { storage, newId: () => 'minted' });
    reloaded.adopt(x, 'unknown');
    await settle();
    playThrough(reloaded, ['7'], x, 1000);
    await settle();
    expect((await db.list()).map((r) => r.gameId).sort()).toEqual(['other-Y', 'real-X']); // no 'minted' duplicate
    expect(reloaded.getStatus().phase).toBe('failed');
    reloaded.retry();
    await settle();
    expect((await db.list()).map((r) => r.gameId).sort()).toEqual(['other-Y', 'real-X']);
    expect((await db.get('real-X'))!.moves).toHaveLength(3);
    expect(reloaded.getStatus().phase).toBe('saved');
  });
});

describe('round 3 – stored revisions only go up', () => {
  it('a write the writer is entitled to still lands ABOVE the stored revision', () => {
    const stored = { revision: 6 };
    const d = guardDecision({ ...fakeRecord('g', 2), ...stored }, fakeRecord('g', 3, 5), 6);
    expect(d.allow).toBe(true);
    expect(d.allow && d.revision).toBe(7);
  });
});

describe('round 3 – deletion', () => {
  it('a finished game deleted from History is not recorded again after a reload', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const r = recorder(db, { storage, newId: () => 'gone-1' });
    let state = createInitialState(GAME_RULES);
    for (let i = 0; i < 9 && !state.gameOver; i++) {
      state = forcedCard(state, 'T', { type: 'PLAY', column: 0 });
      r.noteCard(state, null, 'T');
    }
    await settle();
    expect(state.gameOver).toBe(true);
    await r.remove('gone-1');
    expect(await db.list()).toEqual([]);
    const reloaded = recorder(db, { storage, newId: () => 'gone-again' });
    reloaded.adopt(state, 'unknown');
    await settle();
    reloaded.saveNow();
    await settle();
    expect(await db.list()).toEqual([]);
  });

  it('a game whose timer ran out but is still being played cannot be deleted', async () => {
    const db = createMemoryReplayDb();
    const r = recorder(db, { newId: () => 'timed-1' });
    const three = playThrough(r, ['9', '5', 'T']);
    r.noteTimerExpired(three);
    await settle();
    expect(r.deletable('timed-1')).toBe(false);
    await expect(r.remove('timed-1')).rejects.toThrow(/still being played/i);
  });

  it('deleting a game whose save failed clears that failure', async () => {
    const db = createMemoryReplayDb();
    let failWrites = 0;
    const flaky: ReplayDb = { ...db, putGuarded: (record, base) => (failWrites-- > 0 ? Promise.reject(new Error('AbortError')) : db.putGuarded(record, base)) };
    let n = 0;
    const r = recorder(flaky, { newId: () => `dfail-${++n}` });
    const one = playThrough(r, ['9', '5']);
    await settle();
    failWrites = 1;
    r.startNewGame(one, 'real');
    await settle();
    expect(r.getStatus().unsaved).toHaveLength(1);
    await r.remove('dfail-1');
    expect(r.getStatus().unsaved).toEqual([]);
    expect(r.unsavedRecord('dfail-1')).toBeNull();
  });
});

describe('round 3 – the timer', () => {
  it('an undo after the timer ran out keeps TIMER_EXPIRED (it happened in real time)', async () => {
    const db = createMemoryReplayDb();
    const r = recorder(db, { newId: () => 'timer-undo' });
    const three = playThrough(r, ['9', '5', 'T']);
    r.noteTimerExpired(three);
    const four = playThrough(r, ['2'], three);
    expect(four.actionHistory).toHaveLength(4);
    r.noteUndo(three);
    await settle();
    expect((await db.get('timer-undo'))!.outcome).toBe('TIMER_EXPIRED');
  });

  it('STOP before the countdown ran out does not record "the timer expired" (store)', async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.resetModules();
    const { gameStore } = await import('../hooks/gameStore');
    gameStore.startTimer(180_000);
    gameStore.enterCard('7');
    gameStore.enterCard('8');
    gameStore.endTimerIfRunning(); // the STOP button
    await settle(150);
    const [record] = await gameStore.history.list();
    expect(record!.outcome).toBe('IN_PROGRESS');
    expect(record!.journal.some((e) => e.type === 'TIMER_END')).toBe(false);
  });
});

describe('round 3 – the status while a write crosses NEW GAME', () => {
  it('game 1\'s last write in flight across NEW GAME, game 2\'s first write held: the status is game 2\'s, never "saved" early', async () => {
    const db = createMemoryReplayDb();
    let gate: Promise<void> = Promise.resolve();
    const gated: ReplayDb = { ...db, putGuarded: async (record, base) => (await gate, db.putGuarded(record, base)) };
    let n = 0;
    const r = recorder(gated, { newId: () => `cross-${++n}` });
    const two = playThrough(r, ['9', '5']);
    await settle();
    let open!: () => void;
    gate = new Promise<void>((resolve) => (open = resolve));
    const three = playThrough(r, ['T'], two); // game 1's write now hangs
    r.startNewGame(three, 'real');
    playThrough(r, ['4'], undefined, 9000); // game 2's first card
    await settle(5);
    expect(r.getStatus().gameId).toBe('cross-2');
    expect(r.getStatus().phase).not.toBe('saved');
    expect(r.getStatus().savedRevision).toBe(0);
    open();
    await settle();
    expect(r.getStatus().gameId).toBe('cross-2');
    expect(r.getStatus().phase).toBe('saved');
    expect(r.getStatus().savedRevision).toBe((await db.get('cross-2'))!.revision);
  });
});

/** A minimal stored record for guard tests (moves are compared by identity fields only). */
function fakeRecord(gameId: string, moves: number, revision = 1) {
  const game = playThrough(null, (['9', '5', 'T', '2', '3', '4', '6', '7'] as Rank[]).slice(0, moves));
  return { ...createMemoryRecorderRecord(gameId, game), revision };
}

function createMemoryRecorderRecord(gameId: string, game: GameState) {
  return buildRecord({ gameId, revision: 1, game, decisions: [], journal: [], source: 'real', outcome: 'IN_PROGRESS', startedAt: 1000, endedAt: null, savedAt: 1, provenance: null, corrections: 0, engineErrors: 0 });
}

/** Writes rows straight into the object store, bypassing the port – the only way to plant a corrupt row. */
function plantRaw(factory: IDBFactory, name: string, rows: readonly unknown[]): Promise<void> {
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
      for (const row of rows) transaction.objectStore(REPLAY_STORE_NAME).put(row);
    };
  });
}

// ---- round 3 of the review (findings #0–#12): one test per finding that did not have one yet ----

/** A database whose reads fail while `broken()` is true (writes still work). */
function unreadable(db: ReplayDb, broken: () => boolean): ReplayDb {
  return {
    ...db,
    get: (id) => (broken() ? Promise.reject(new Error('read failed')) : db.get(id)),
    list: () => (broken() ? Promise.reject(new Error('read failed')) : db.list()),
  };
}

describe('round 3 review #0 – deleting one copy of a game never stops recording the other', () => {
  it('a copy that branched from the deleted game keeps recording after a reload', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tabA = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => 'orig-0' });
    const two = playThrough(tabA, ['9', '5']);
    const three = playThrough(tabA, ['T'], two);
    await settle();
    const tabB = new MemoryStorage();
    let n = 0;
    const b = recorder(db, { storage, tabStorage: tabB, newId: () => `branch-${++n}` });
    b.adopt(two, 'unknown'); // B's session still held the 2-card board
    await settle();
    const branched = playThrough(b, ['4'], two, 7000); // B plays on: a separate record that shares the first two cards
    await settle();
    expect((await db.get('branch-1'))!.moves).toHaveLength(3);
    tabA.startNewGame(three, 'real');
    await settle();
    await tabA.remove('orig-0');

    const bReloaded = recorder(db, { storage, tabStorage: tabB, newId: () => 'minted-0' });
    bReloaded.adopt(branched, 'unknown');
    await settle();
    playThrough(bReloaded, ['2'], branched, 7000);
    await settle();
    expect(await db.get('orig-0')).toBeNull();
    expect((await db.get('branch-1'))!.moves).toHaveLength(4);
  });
});

describe('round 3 review #1 – a tab mark vouches only for the board it describes', () => {
  it('a card played during the read on a board the mark does not describe never lets a later reload cut the stored game down', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tab = new MemoryStorage();
    const a = recorder(db, { storage, tabStorage: tab, newId: () => 'long-1' });
    const three = playThrough(a, ['9', '5', 'T']);
    playThrough(a, ['2', '3'], three);
    await settle();
    const cards = (await db.get('long-1'))!.moves.map((m) => m.incomingCard);
    expect(cards).toHaveLength(5);

    // reload: the shared session holds an older 3-card board of the same game (another tab persisted it)
    const slow = slowDb(db);
    const reloaded = recorder(slow.promise, { storage, tabStorage: tab, newId: () => 'never-1' });
    reloaded.adopt(three, 'unknown');
    const four = playThrough(reloaded, ['4'], three, 7000); // played while the stored copy is still being read …
    // … and the page is reloaded again before that read finished (the slow database never opens: that page is gone)
    let n = 0;
    const again = recorder(db, { storage, tabStorage: tab, newId: () => `sep-${++n}` });
    again.adopt(four, 'unknown');
    await settle();
    playThrough(again, ['6'], four, 7000);
    await settle();
    expect((await db.get('long-1'))!.moves.map((m) => m.incomingCard)).toEqual(cards); // untouched
    const others = (await db.list()).filter((x) => x.gameId !== 'long-1');
    expect(others).toHaveLength(1);
    expect(others[0]!.moves.map((m) => m.incomingCard)).toEqual(['9', '5', 'T', '4', '6']);
  });
});

describe('round 3 review #2 / #10 – an earlier game whose stored copy could not be read stays listed after NEW GAME', () => {
  it('listed with its message, downloadable, never written over, and Retry reads it back and archives it', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const first = recorder(db, { storage, newId: () => 'unread-2' });
    const two = playThrough(first, ['9', '5']);
    await settle();
    let broken = true;
    let n = 0;
    const reloaded = recorder(unreadable(db, () => broken), { storage, newId: () => `next-${++n}` });
    reloaded.adopt(two, 'unknown');
    await settle();
    expect(reloaded.getStatus().phase).toBe('failed');
    const three = playThrough(reloaded, ['T'], two);
    reloaded.startNewGame(three, 'real');
    playThrough(reloaded, ['4'], undefined, 9000);
    await settle();
    const status = reloaded.getStatus();
    expect(status.unsaved.map((u) => u.gameId)).toEqual(['unread-2']);
    expect(status.unsaved[0]!.message).toMatch(/could not be read back/);
    expect(reloaded.unsavedRecord('unread-2')!.moves).toHaveLength(3);
    expect((await db.get('unread-2'))!.moves).toHaveLength(2); // nothing was written over the unread copy

    broken = false;
    reloaded.retry();
    await settle();
    const archived = (await db.get('unread-2'))!;
    expect(archived.moves).toHaveLength(3);
    expect(archived.outcome).toBe('ABANDONED');
    expect(reloaded.getStatus().unsaved).toEqual([]);
  });
});

describe('round 3 review #3 – NEW GAME on a copy that was only opened writes nothing', () => {
  it('a restored board that branches from a stored game and was never played on leaves no phantom record', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const a = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => 'kept-3' });
    const three = playThrough(a, ['9', '5', 'T']);
    playThrough(a, ['2', '3'], three);
    await settle();
    let n = 0;
    const c = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => `phantom-${++n}` });
    c.adopt(three, 'unknown');
    await settle();
    c.startNewGame(three, 'real');
    await settle();
    expect((await db.list()).map((x) => x.gameId)).toEqual(['kept-3']);
  });

  it('the same when NEW GAME is pressed while the stored copy is still being read', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const a = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => 'kept-3b' });
    const three = playThrough(a, ['9', '5', 'T']);
    playThrough(a, ['2', '3'], three);
    await settle();
    const slow = slowDb(db);
    let n = 0;
    const c = recorder(slow.promise, { storage, tabStorage: new MemoryStorage(), newId: () => `phantom-${++n}` });
    c.adopt(three, 'unknown');
    c.startNewGame(three, 'real');
    slow.open();
    await settle();
    expect((await db.list()).map((x) => x.gameId)).toEqual(['kept-3b']);
  });
});

describe('round 3 review #4 – a restored board goes back into its own record, not a shorter copy the shared marker names', () => {
  for (const withMark of [true, false]) {
    it(withMark ? 'this tab’s mark names the real record' : 'no tab mark: the longest record the board continues', async () => {
      const db = createMemoryReplayDb();
      const storage = new MemoryStorage();
      const tab = new MemoryStorage();
      const a = recorder(db, { storage, tabStorage: tab, newId: () => 'real-4' });
      const two = playThrough(a, ['9', '5']);
      const five = playThrough(a, ['T', '2', '3'], two);
      await settle();
      // a separate shorter copy of the same game (e.g. written by an older build), and the shared marker names it
      await db.putGuarded(createMemoryRecorderRecord('short-4', two), null);
      storage.setItem(ACTIVE_KEY, JSON.stringify({ id: 'short-4', startedAt: 1000, source: 'real' }));

      const reloaded = recorder(db, { storage, tabStorage: withMark ? tab : new MemoryStorage(), newId: () => 'minted-4' });
      reloaded.adopt(five, 'unknown');
      await settle();
      playThrough(reloaded, ['4'], five);
      await settle();
      expect((await db.get('real-4'))!.moves).toHaveLength(6);
      expect((await db.get('short-4'))!.moves).toHaveLength(2);
      expect(await db.get('minted-4')).toBeNull();
    });
  }
});

describe('round 3 review #5 / #9 – a re-read that finds nothing to write leaves no stuck "Saving…"', () => {
  it('failed read, then Retry resolves the board as a separate copy: the status comes to rest', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const a = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => 'stored-5' });
    const three = playThrough(a, ['9', '5', 'T']);
    playThrough(a, ['2', '3'], three);
    await settle();
    let broken = true;
    const c = recorder(unreadable(db, () => broken), { storage, tabStorage: new MemoryStorage(), newId: () => 'fork-5' });
    c.adopt(three, 'unknown');
    await settle();
    expect(c.getStatus().phase).toBe('failed');
    broken = false;
    c.retry();
    await settle();
    expect(c.getStatus().phase).toBe('idle');
    expect(c.getStatus().unsaved).toEqual([]);
    expect((await db.list()).map((x) => x.gameId)).toEqual(['stored-5']);
  });
});

describe('round 3 review #6 / #11 – one game’s failed write never strands another game’s', () => {
  it('game 1’s write throws; game 2’s write queued behind it is still attempted and saved', async () => {
    const db = createMemoryReplayDb();
    const throwing: ReplayDb = {
      ...db,
      putGuarded: (record, base) => (record.gameId === 'drain-1' ? Promise.reject(new Error('QuotaExceededError')) : db.putGuarded(record, base)),
    };
    const idle: (() => void)[] = [];
    let n = 0;
    const r = recorder(throwing, { newId: () => `drain-${++n}`, schedule: (run) => void idle.push(run) });
    const one = playThrough(r, ['9', '5']);
    r.startNewGame(one, 'real'); // game 1 is written now – and fails
    playThrough(r, ['4'], undefined, 9000);
    idle.splice(0).forEach((run) => run()); // game 2's idle save
    await settle();
    expect((await db.get('drain-2'))!.moves).toHaveLength(1);
    expect(r.getStatus().unsaved.map((u) => u.gameId)).toEqual(['drain-1']);
    expect(r.getStatus().phase).toBe('saved');
  });
});

describe('round 3 review #7 – "saved" never stands for a change that is not stored yet', () => {
  it('a card played after a save drops the status to pending at once, until its own write has committed', async () => {
    const db = createMemoryReplayDb();
    const idle: (() => void)[] = [];
    const r = recorder(db, { newId: () => 'st-7', schedule: (run) => void idle.push(run) });
    const two = playThrough(r, ['9', '5']);
    idle.splice(0).forEach((run) => run());
    await settle();
    expect(r.getStatus().phase).toBe('saved');
    playThrough(r, ['T'], two);
    expect(r.getStatus().phase).toBe('pending'); // the game-over sheet must not say "Saved to History" yet
    idle.splice(0).forEach((run) => run());
    await settle();
    expect(r.getStatus().phase).toBe('saved');
    expect((await db.get('st-7'))!.moves).toHaveLength(3);
  });
});

describe('round 3 review #8 – the reload session is written before the history record', () => {
  it('beforeWrite runs before every record is handed to the database', async () => {
    const db = createMemoryReplayDb();
    const order: string[] = [];
    const watched: ReplayDb = { ...db, putGuarded: (record, base) => (order.push('put'), db.putGuarded(record, base)) };
    const r = recorder(watched, { newId: () => 'order-8', beforeWrite: () => void order.push('flush') });
    const one = playThrough(r, ['9']);
    await settle();
    playThrough(r, ['5'], one);
    await settle();
    expect(order.filter((e) => e === 'put').length).toBeGreaterThanOrEqual(2);
    order.forEach((e, i) => {
      if (e === 'put') expect(order.slice(0, i).filter((x) => x === 'flush').length).toBeGreaterThanOrEqual(order.slice(0, i + 1).filter((x) => x === 'put').length);
    });
  });

  it('the store: when the record is written, the reload session already holds the card (no window where only one of them has it)', async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.resetModules();
    const { gameStore } = await import('../hooks/gameStore');
    gameStore.enterCard('7');
    for (let i = 0; i < 40 && (await gameStore.history.list()).length === 0; i++) await settle(5);
    const [record] = await gameStore.history.list();
    expect(record!.moves).toHaveLength(1);
    expect(storage.getItem('twentyone.session.v1')).not.toBeNull(); // the session persist (250 ms) was pulled ahead of the write
  });
});

describe('round 3 review #12 – tapping away and back to the recommended column', () => {
  it('the decision is the engine’s again: engine-auto, and the chain risk the engine computed', async () => {
    const db = createMemoryReplayDb();
    const r = recorder(db, { newId: () => 'back-12' });
    const before = playThrough(r, ['9', '5']);
    const { state: engineState, rec } = engineCard(before, 'T');
    r.noteCard(engineState, rec, 'T');
    const original = r.buildCurrent()!.decisions[2]!;
    expect(original.risk!.pScoreNext).not.toBeNull();
    const recommended = rec.move as CardMove;
    const away = [0, 1, 2, 3].find((c) => !(recommended.type === 'PLAY' && recommended.column === c))!;
    r.noteCorrection(forcedCard(before, 'T', { type: 'PLAY', column: away }), { type: 'PLAY', column: away });
    expect(r.buildCurrent()!.decisions[2]!.actionSource).toBe('player-corrected');
    r.noteCorrection(forcedCard(before, 'T', recommended), recommended);
    await settle();
    const stored = (await db.get('back-12'))!;
    const d = stored.decisions[2]!;
    expect(d.actionSource).toBe('engine-auto');
    expect(d.appliedMove).toEqual(recommended);
    expect(d.risk).toEqual(original.risk);
    expect(stored.journal.filter((e) => e.type === 'CORRECTION')).toHaveLength(2); // both taps stay in the journal
  });
});

// ---- review of the round-3 fixes (2026-09-24): three more findings, one test each ----

describe('fix review – the only copy of a game is archived when NEW GAME comes before its read-back', () => {
  it('failed read, NEW GAME, Retry finds nothing stored: the board is written (ABANDONED), not dropped', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    // the board survived in the reload session, but none of its history writes had landed
    const three = playThrough(null, ['9', '5', 'T']);
    storage.setItem(ACTIVE_KEY, JSON.stringify({ id: 'only-1', startedAt: 1000, source: 'real' }));
    let broken = true;
    let n = 0;
    const r = recorder(unreadable(db, () => broken), { storage, newId: () => `n-${++n}` });
    r.adopt(three, 'unknown');
    await settle();
    expect(r.getStatus().phase).toBe('failed');
    r.startNewGame(three, 'real');
    expect(r.getStatus().unsaved.map((u) => u.gameId)).toEqual(['only-1']);
    broken = false;
    r.retry();
    await settle();
    const saved = (await db.get('only-1'))!;
    expect(saved.moves).toHaveLength(3);
    expect(saved.outcome).toBe('ABANDONED');
    expect(r.getStatus().unsaved).toEqual([]);
  });
});

describe('fix review – tapping away and back after a reload restores the stored engine decision', () => {
  async function setUp() {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tab = new MemoryStorage();
    const first = recorder(db, { storage, tabStorage: tab, newId: () => 'back-r' });
    const before = playThrough(first, ['9', '5']);
    const { state: engineState, rec } = engineCard(before, 'T');
    first.noteCard(engineState, rec, 'T');
    await settle();
    const original = (await db.get('back-r'))!.decisions[2]!;
    expect(original.risk!.pScoreNext).not.toBeNull();
    const recommended = rec.move as CardMove;
    const away = [0, 1, 2, 3].find((c) => !(recommended.type === 'PLAY' && recommended.column === c))!;
    const tapAwayAndBack = (r: HistoryRecorder) => {
      r.noteCorrection(forcedCard(before, 'T', { type: 'PLAY', column: away }), { type: 'PLAY', column: away });
      r.noteCorrection(forcedCard(before, 'T', recommended), recommended);
    };
    return { db, storage, tab, engineState, original, tapAwayAndBack };
  }

  it('taps after the stored copy was read back', async () => {
    const { db, storage, tab, engineState, original, tapAwayAndBack } = await setUp();
    const reloaded = recorder(db, { storage, tabStorage: tab });
    reloaded.adopt(engineState, 'unknown');
    await settle();
    tapAwayAndBack(reloaded);
    await settle();
    const d = (await db.get('back-r'))!.decisions[2]!;
    expect(d.actionSource).toBe('engine-auto');
    expect(d.risk).toEqual(original.risk);
  });

  it('taps while the stored copy is still being read', async () => {
    const { db, storage, tab, engineState, original, tapAwayAndBack } = await setUp();
    const slow = slowDb(db);
    const reloaded = recorder(slow.promise, { storage, tabStorage: tab });
    reloaded.adopt(engineState, 'unknown');
    tapAwayAndBack(reloaded);
    slow.open();
    await settle();
    const d = (await db.get('back-r'))!.decisions[2]!;
    expect(d.actionSource).toBe('engine-auto');
    expect(d.risk).toEqual(original.risk);
  });
});

describe('fix review – a copy that was only opened is never written by itself', () => {
  it('the timer running out on an untouched copy of another tab’s game writes no record; playing on it then does', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const a = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => 'kept-9' });
    const three = playThrough(a, ['9', '5', 'T']);
    playThrough(a, ['2', '3'], three);
    await settle();
    let n = 0;
    const c = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => `copy-${++n}` });
    c.adopt(three, 'unknown');
    await settle();
    c.noteTimerExpired(three);
    await settle();
    expect((await db.list()).map((x) => x.gameId)).toEqual(['kept-9']);
    expect(c.getStatus().phase).not.toBe('pending');
    playThrough(c, ['4'], three, 7000);
    await settle();
    const own = (await db.list()).find((x) => x.gameId !== 'kept-9')!;
    expect(own.moves).toHaveLength(4);
    expect(own.outcome).toBe('TIMER_EXPIRED');
    expect(own.journal.some((e) => e.type === 'TIMER_END')).toBe(true);
  });
});

// ---- second review of the fixes (2026-09-24): four more history findings, one test each ----

describe('fix review 2 – NEW GAME while the first write of a branched copy is still in flight', () => {
  it('the copy is archived as ABANDONED with its NEW_GAME entry, not left IN_PROGRESS', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const a = recorder(db, { storage, tabStorage: new MemoryStorage(), newId: () => 'kept-f' });
    const three = playThrough(a, ['9', '5', 'T']);
    playThrough(a, ['2', '3'], three);
    await settle();
    let gate: Promise<void> = Promise.resolve();
    const gated: ReplayDb = { ...db, putGuarded: async (record, base) => (await gate, db.putGuarded(record, base)) };
    let n = 0;
    const c = recorder(gated, { storage, tabStorage: new MemoryStorage(), newId: () => `branch-f${++n}` });
    c.adopt(three, 'unknown');
    await settle();
    let open!: () => void;
    gate = new Promise<void>((resolve) => (open = resolve));
    const four = playThrough(c, ['4'], three, 7000); // the copy's first write now hangs
    c.startNewGame(four, 'real');
    open();
    await settle();
    const copy = (await db.list()).find((x) => x.gameId !== 'kept-f')!;
    expect(copy.moves).toHaveLength(4);
    expect(copy.outcome).toBe('ABANDONED');
    expect(copy.journal.some((e) => e.type === 'NEW_GAME')).toBe(true);
  });
});

describe('fix review 2 – a timer that ran out stays run out across a reload and an early NEW GAME', () => {
  it('stored TIMER_EXPIRED, reload, NEW GAME before the read-back: still TIMER_EXPIRED, not ABANDONED', async () => {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const tab = new MemoryStorage();
    const first = recorder(db, { storage, tabStorage: tab, newId: () => 'timed-x' });
    const three = playThrough(first, ['9', '5', 'T']);
    first.noteTimerExpired(three);
    await settle();
    expect((await db.get('timed-x'))!.outcome).toBe('TIMER_EXPIRED');
    const slow = slowDb(db);
    const reloaded = recorder(slow.promise, { storage, tabStorage: tab });
    reloaded.adopt(three, 'unknown');
    reloaded.startNewGame(three, 'real');
    slow.open();
    await settle();
    expect((await db.get('timed-x'))!.outcome).toBe('TIMER_EXPIRED');
  });
});

describe('fix review 2 – restored boards of a deleted game', () => {
  /** Game X is played to 4 cards, archived and deleted; a tab whose session still held X's 2-card board reloads with a failing read. */
  async function deletedThenReloaded() {
    const db = createMemoryReplayDb();
    const storage = new MemoryStorage();
    const a = recorder(db, { storage, newId: () => 'gone-x' });
    const two = playThrough(a, ['9', '5']);
    const four = playThrough(a, ['T', '2'], two);
    a.startNewGame(four, 'real');
    await settle();
    await a.remove('gone-x');
    expect(await db.list()).toEqual([]);
    let broken = true;
    let n = 0;
    const r = recorder(unreadable(db, () => broken), { storage, newId: () => `played-${++n}` });
    r.adopt(two, 'unknown');
    await settle();
    expect(r.getStatus().phase).toBe('failed');
    return { db, r, two, heal: () => (broken = false) };
  }

  it('cards entered during the failed read that leave the deleted line are recorded after Retry', async () => {
    const { db, r, two, heal } = await deletedThenReloaded();
    const three = playThrough(r, ['7'], two, 7000);
    r.startNewGame(three, 'real');
    heal();
    r.retry();
    await settle();
    const saved = await db.list();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.moves.map((m) => m.incomingCard)).toEqual(['9', '5', '7']);
    expect(r.getStatus().unsaved).toEqual([]);
  });

  it('an untouched board on the deleted line is dropped – and leaves no stale "not saved" entry behind', async () => {
    const { db, r, two, heal } = await deletedThenReloaded();
    r.startNewGame(two, 'real');
    expect(r.getStatus().unsaved).toHaveLength(1);
    heal();
    r.retry();
    await settle();
    expect(await db.list()).toEqual([]);
    expect(r.getStatus().unsaved).toEqual([]);
  });
});
