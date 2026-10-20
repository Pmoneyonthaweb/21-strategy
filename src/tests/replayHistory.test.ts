/**
 * AUTOMATIC GAME HISTORY – the behaviour the user relies on, tested through the real store, the real
 * engine and a real IndexedDB implementation (fake-indexeddb in the node environment):
 *
 *  · one record per game, surviving a reload (no duplicate after refresh, restart, or a repeated terminal state);
 *  · the three ways a game can finish stay distinguishable (deck exhausted, out of lives, timer expired);
 *  · undo after game over updates the SAME record and re-completing it does not double-count anything;
 *  · a saved replay replays through the canonical engine and reproduces the score exactly;
 *  · a failing storage layer never reports "saved", and the record stays downloadable;
 *  · nothing the recommendation cannot see (the practice deck order) ever reaches a record.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { OPTIMAL_ENGINE } from '../config/optimalEngine';
import { applyCard, applyStandaloneHold, createInitialState } from '../engine/gameEngine';
import { createRng, shuffledDeck } from '../engine/cards';
import { normaliseReplay, type ReplayRecord } from '../replay/schema';
import { HistoryRecorder } from '../replay/historyService';
import { createMemoryReplayDb, type ReplayDb } from '../replay/replayDb';
import { MemoryStorage } from './memoryStorage';

/** Let the idle-scheduled save run and the write transaction complete. */
async function settle(ms = 120): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function bootStore(storage: MemoryStorage, factory: IDBFactory) {
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('indexedDB', factory);
  vi.resetModules();
  return import('../hooks/gameStore');
}

const DECK = shuffledDeck(createRng(20260923));

/** Play a whole deck through the store, exactly as a player would. */
async function playDeck(store: { enterCard: (r: Rank) => void; getSnapshot: () => { session: { game: GameState } } }, cards: readonly Rank[] = DECK): Promise<GameState> {
  for (const card of cards) {
    if (store.getSnapshot().session.game.gameOver) break;
    store.enterCard(card);
  }
  return store.getSnapshot().session.game;
}

/** Replay a stored record through the canonical engine and return the state it produces. */
function replayThroughEngine(record: ReplayRecord): GameState {
  let state = createInitialState(GAME_RULES);
  for (const move of record.moves) {
    if (move.kind === 'HOLD') {
      const held = move.actualMove.type === 'HOLD' ? move.actualMove.column : -1;
      const res = applyStandaloneHold(state, held, { timestamp: move.timestamp }, GAME_RULES);
      if (!res.ok) throw new Error(`replay rejected a hold: ${res.error.message}`);
      state = res.state;
      continue;
    }
    const card = move.incomingCard!;
    const res = applyCard(state, card, move.actualMove as Exclude<typeof move.actualMove, { type: 'HOLD' }>, { recommendedMove: move.recommendedMove, reason: move.reason, decisionTimeMs: move.decisionTimeMs, timestamp: move.timestamp }, GAME_RULES);
    if (!res.ok) throw new Error(`replay rejected a card: ${res.error.message}`);
    state = res.state;
  }
  return state;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('a played game is saved automatically and survives a reload', () => {
  it('completes a deck, saves one record, and reopening the app finds it intact without duplicating it', async () => {
    const storage = new MemoryStorage();
    const factory = new IDBFactory();
    const { gameStore } = await bootStore(storage, factory);
    const game = await playDeck(gameStore);
    expect(game.gameOver).toBe(true);
    expect(game.gameOverReason).toBe('DECK_COMPLETE');
    await settle();

    const saved = await gameStore.history.list();
    expect(saved).toHaveLength(1);
    const record = saved[0]!;
    expect(record.outcome).toBe('DECK_COMPLETE');
    expect(record.source).toBe('real');
    expect(record.summary.finalScore).toBe(game.currentScore);
    expect(record.summary.cardsPlayed).toBe(game.cardsProcessed);
    expect(record.moves).toHaveLength(game.actionHistory.length);
    expect(record.decisions).toHaveLength(record.moves.length);
    // the engine's own diagnostics came along for a real decision
    const withSearch = record.decisions.find((d) => d && d.searchSource !== null);
    expect(withSearch?.engine).toBe('v2');
    expect(withSearch?.retrievalMs).not.toBeNull();
    expect(record.environment.engineId).toBe(OPTIMAL_ENGINE.id);
    expect(record.environment.rulesVersion).toBeTruthy();

    // reopen the app on the same device: same storage, same database
    const reopened = await bootStore(storage, factory);
    await settle();
    const afterReload = await reopened.gameStore.history.list();
    expect(afterReload).toHaveLength(1);
    expect(afterReload[0]!.gameId).toBe(record.gameId);
    expect(afterReload[0]!.summary.finalScore).toBe(record.summary.finalScore);
  });

  it('a stored replay reproduces the game exactly through the canonical engine', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    const game = await playDeck(gameStore);
    await settle();
    const record = (await gameStore.history.list())[0]!;

    // through the export document, as an outside analyst would read it
    const document = JSON.parse(JSON.stringify(record)) as unknown;
    const parsed = normaliseReplay(document);
    expect(parsed).not.toBeNull();
    const replayed = replayThroughEngine(parsed!);
    expect(replayed.currentScore).toBe(game.currentScore);
    expect(replayed.bustsUsed).toBe(game.bustsUsed);
    expect(replayed.holdsUsed).toBe(game.holdsUsed);
    expect(replayed.tally).toEqual(game.tally);
    expect(replayed.perfectBonusAwarded).toBe(game.perfectBonusAwarded);
    expect(replayed.gameOverReason).toBe(game.gameOverReason);
  });
});

describe('the three ways a game ends stay distinguishable', () => {
  it('losing the last life is recorded as OUT_OF_LIVES', async () => {
    // Deterministic: three tens into the same lane bust it, three times over. (Played through the store
    // the engine would spend its Holds to avoid exactly this, so the busts are forced here instead.)
    const db = createMemoryReplayDb();
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), newId: () => 'lost-1' });
    let state = createInitialState(GAME_RULES);
    for (let card = 0; card < 9; card++) {
      const res = applyCard(state, 'T', { type: 'PLAY', column: 0 }, { recommendedMove: null, reason: 'forced', decisionTimeMs: 1, timestamp: 1000 + card }, GAME_RULES);
      if (!res.ok) throw new Error(res.error.message);
      state = res.state;
      recorder.noteCard(state, null, 'T');
      if (state.gameOver) break;
    }
    await settle(30);
    expect(state.gameOverReason).toBe('OUT_OF_LIVES');
    const [lost] = await db.list();
    expect(lost!.outcome).toBe('OUT_OF_LIVES');
    expect(lost!.summary.busts).toBe(GAME_RULES.maxLives);
    expect(lost!.summary.livesRemaining).toBe(0);
    expect(lost!.journal.some((e) => e.type === 'FINALISED')).toBe(true);
  });

  it('a timer that runs out marks the record TIMER_EXPIRED while the game itself continues', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    gameStore.startTimer(1);
    gameStore.enterCard('7');
    gameStore.enterCard('8');
    gameStore.endTimerIfRunning();
    await settle();
    const all = await gameStore.history.list();
    expect(all).toHaveLength(1);
    expect(all[0]!.outcome).toBe('TIMER_EXPIRED');
    expect(all[0]!.journal.some((e) => e.type === 'TIMER_END')).toBe(true);
    // the game is not over: the app keeps playing, the record simply notes that time was up
    expect(gameStore.getSnapshot().session.game.gameOver).toBe(false);
  });

  it('NEW GAME pressed the instant a deck ends, then cards entered at once: both games survive, each exactly once', async () => {
    // Regression: the write queue used to coalesce "newest wins" across games. The first write of a
    // session has to wait for the database handle, and the game started in the meantime queued its own
    // record – which silently threw away the deck that had just been completed.
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    const finished = await playDeck(gameStore);
    expect(finished.gameOver).toBe(true);
    const finishedId = gameStore.history.activeId();
    gameStore.newGame(); // no await anywhere in between
    gameStore.enterCard('9');
    gameStore.enterCard('T');
    await settle(300);
    const list = await gameStore.history.list();
    expect(list).toHaveLength(2);
    expect(list.filter((r) => r.gameId === finishedId)).toHaveLength(1);
    const kept = list.find((r) => r.gameId === finishedId)!;
    expect(kept.outcome).toBe('DECK_COMPLETE');
    expect(kept.summary.finalScore).toBe(finished.currentScore);
    expect(kept.summary.cardsPlayed).toBe(finished.cardsProcessed);
    const started = list.find((r) => r.gameId !== finishedId)!;
    expect(started.summary.cardsPlayed).toBe(2);
    expect(started.outcome).toBe('IN_PROGRESS');
  });

  it('starting a new game keeps the unfinished one as ABANDONED, exactly once', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    gameStore.enterCard('9');
    gameStore.enterCard('5');
    await settle();
    gameStore.newGame();
    gameStore.newGame(); // an empty game is never archived
    await settle();
    const list = await gameStore.history.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.outcome).toBe('ABANDONED');
    expect(list[0]!.summary.cardsPlayed).toBe(2);
  });
});

describe('undo and re-completion update the same record', () => {
  it('game over → undo → finish again: one record, a newer revision, nothing counted twice', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    const game = await playDeck(gameStore);
    expect(game.gameOver).toBe(true);
    await settle();
    const first = (await gameStore.history.list())[0]!;

    gameStore.undo();
    expect(gameStore.getSnapshot().session.game.gameOver).toBe(false);
    await settle();
    const midway = (await gameStore.history.list())[0]!;
    expect(midway.gameId).toBe(first.gameId);
    expect(midway.outcome).toBe('IN_PROGRESS');
    expect(midway.revision).toBeGreaterThan(first.revision);

    gameStore.enterCard(DECK[DECK.length - 1]!);
    await settle();
    const again = await gameStore.history.list();
    expect(again).toHaveLength(1);
    const final = again[0]!;
    expect(final.gameId).toBe(first.gameId);
    expect(final.outcome).toBe('DECK_COMPLETE');
    expect(final.revision).toBeGreaterThan(midway.revision);
    expect(final.summary.finalScore).toBe(gameStore.getSnapshot().session.game.currentScore);
    expect(final.moves).toHaveLength(gameStore.getSnapshot().session.game.actionHistory.length);
    expect(final.journal.filter((e) => e.type === 'UNDO')).toHaveLength(1);
  });

  it('a correction is recorded as the player’s action, with the engine’s recommendation kept', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    gameStore.enterCard('9');
    const recommended = gameStore.getSnapshot().session.game.actionHistory[0]!.actualMove;
    const target = recommended.type === 'PLAY' ? (recommended.column + 1) % GAME_RULES.columnCount : 0;
    gameStore.tapColumn(target);
    await settle();
    const record = (await gameStore.history.list())[0]!;
    const decision = record.decisions[0]!;
    expect(decision.actionSource).toBe('player-corrected');
    expect(decision.appliedMove).toEqual({ type: 'PLAY', column: target });
    expect(decision.recommendedMove).toEqual(recommended);
    expect(record.summary.corrections).toBe(1);
    const correction = record.journal.find((e) => e.type === 'CORRECTION')!;
    expect(correction.supersedes).not.toBeNull();
  });
});

describe('storage failures are never reported as success', () => {
  const failingDb: ReplayDb = {
    kind: 'memory',
    list: async () => [],
    get: async () => null,
    put: async () => {
      throw new Error('QuotaExceededError: the transaction was aborted');
    },
    delete: async () => undefined,
    close: () => undefined,
  };

  it('a write that fails leaves the status failed with a message, and the replay is still downloadable', async () => {
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(failingDb), storage: null, schedule: (run) => run(), now: () => 1_700_000_000_000, newId: () => 'game-1' });
    let state = createInitialState(GAME_RULES);
    const res = applyCard(state, '9', { type: 'PLAY', column: 0 }, { recommendedMove: null, reason: 'test', decisionTimeMs: 1, timestamp: 1 }, GAME_RULES);
    expect(res.ok).toBe(true);
    if (res.ok) state = res.state;
    recorder.noteCard(state, null, '9');
    await settle(20);
    const status = recorder.getStatus();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(/not saved/i);
    expect(status.savedRevision).toBe(0);
    const record = recorder.buildCurrent();
    expect(record?.moves).toHaveLength(1);
  });

  it('no IndexedDB at all: the recorder reports unavailable instead of pretending', async () => {
    const recorder = new HistoryRecorder({ openDb: () => Promise.reject(new Error('IndexedDB is not available')), storage: null, schedule: (run) => run() });
    await settle(20);
    expect(recorder.getStatus().phase).toBe('unavailable');
    expect(recorder.getStatus().message).toMatch(/unavailable/i);
    // An unreadable history is an error, never an empty list (an empty list would read as "no games" – the bug).
    await expect(recorder.list()).rejects.toThrow(/unavailable.*Nothing was deleted/);
  });

  it('a queued newer revision always wins over an older one', async () => {
    const db = createMemoryReplayDb();
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), newId: () => 'game-2' });
    let state = createInitialState(GAME_RULES);
    for (const card of ['9', '5', '7'] as Rank[]) {
      const res = applyCard(state, card, { type: 'PLAY', column: 0 }, { recommendedMove: null, reason: 'test', decisionTimeMs: 1, timestamp: 1 }, GAME_RULES);
      if (!res.ok) throw new Error(res.error.message);
      state = res.state;
      recorder.noteCard(state, null, card);
    }
    await settle(30);
    const stored = await db.list();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.moves).toHaveLength(3);
    expect(stored[0]!.revision).toBe(recorder.getStatus().savedRevision);
  });
});

describe('the recording never sees what the engine may not see', () => {
  it('a practice game is labelled practice and its hidden deck order is not in the record', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    gameStore.startPractice('tap');
    const practice = gameStore.getSnapshot().practice!;
    for (let i = 0; i < 4; i++) gameStore.enterPracticeCard();
    await settle();
    const record = (await gameStore.history.list())[0]!;
    expect(record.source).toBe('practice');

    const json = JSON.stringify(record);
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) (keys.add(k), walk(x));
    };
    walk(JSON.parse(json));
    for (const forbidden of ['order', 'faces', 'seed', 'future', 'deckOrder']) expect(keys.has(forbidden)).toBe(false);
    // the unseen tail of the practice deck appears nowhere in the document
    const tail = practice.order.slice(20).join('');
    expect(json.includes(tail)).toBe(false);
    expect(record.moves.every((m) => m.kind !== 'CARD' || m.incomingCard !== null)).toBe(true);
  });

  it('the recorder is wired into the app store only – simulations and scripts cannot write history', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    for (const dir of ['src/engine', 'src/workers', 'scripts']) {
      for (const file of readdirSync(join(process.cwd(), dir))) {
        if (!file.endsWith('.ts')) continue;
        const text = readFileSync(join(process.cwd(), dir, file), 'utf8');
        expect(text.includes('historyService'), `${dir}/${file}`).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Fixes for the issues an adversarial review of this feature found. Each test
// below fails against the code as it was before that review.
// ---------------------------------------------------------------------------

/** Apply cards straight through the engine (no store, no recommender) and feed them to a recorder. */
function playInto(recorder: HistoryRecorder, cards: readonly Rank[], column = 0): GameState {
  let state = createInitialState(GAME_RULES);
  for (const [i, card] of cards.entries()) {
    const res = applyCard(state, card, { type: 'PLAY', column }, { recommendedMove: null, reason: 'test', decisionTimeMs: 1, timestamp: 1_700_000_000_000 + i }, GAME_RULES);
    if (!res.ok) throw new Error(res.error.message);
    state = res.state;
    recorder.noteCard(state, null, card);
  }
  return state;
}

describe('a reload must not overwrite what was already stored', () => {
  it('adopt() waits for the stored record before saving, so decisions, journal and corrections survive', async () => {
    const stored = normaliseReplay({
      schemaVersion: 1,
      gameId: 'restored-1',
      revision: 7,
      moves: [],
      decisions: [],
      journal: [{ id: 1, at: 1, type: 'GAME_START', moveIndex: null, card: null, move: null, supersedes: null, note: null }],
      summary: { corrections: 2, finalScore: 0 },
    })!;
    const db = createMemoryReplayDb([stored]);
    const storage = new MemoryStorage({ 'twentyone.recording.v1': JSON.stringify({ id: 'restored-1', startedAt: 1_700_000_000_000, source: 'real' }) });
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage, schedule: (run) => run() });
    // the reloaded session has one move and NO decisions - the stored record is the one with the history
    let state = createInitialState(GAME_RULES);
    const res = applyCard(state, '9', { type: 'PLAY', column: 0 }, { recommendedMove: null, reason: 'restored', decisionTimeMs: 1, timestamp: 1_700_000_000_000 }, GAME_RULES);
    if (!res.ok) throw new Error(res.error.message);
    state = res.state;

    recorder.adopt(state, 'unknown');
    await settle(60);

    const after = (await db.list())[0]!;
    expect(after.gameId).toBe('restored-1');
    expect(after.revision).toBeGreaterThanOrEqual(7);
    expect(after.summary.corrections).toBe(2);
    expect(after.journal.some((e) => e.type === 'GAME_START')).toBe(true);
    expect(after.journal.some((e) => e.type === 'RESTORED')).toBe(true);
  });

  it('a tab that is behind never overwrites a record another tab has taken further', async () => {
    const db = createMemoryReplayDb();
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), newId: () => 'shared-1' });
    playInto(recorder, ['9', '5']);
    await settle(40);

    // another tab of the same app, further along in the same game
    const mine = (await db.get('shared-1'))!;
    await db.put({ ...mine, revision: 99 });

    playInto(recorder, ['7']);
    await settle(40);

    const stored = (await db.get('shared-1'))!;
    expect(stored.revision).toBe(99);
    expect(recorder.getStatus().phase).toBe('failed');
    expect(recorder.getStatus().message).toMatch(/another tab/i);
  });
});

describe('a failed save is kept, never silently replayed over good data', () => {
  it('does not write a stale record back once another game has started, and keeps saying it failed', async () => {
    let failNext = false;
    const inner = createMemoryReplayDb();
    const db: ReplayDb = {
      kind: 'memory',
      list: () => inner.list(),
      get: (id) => inner.get(id),
      put: async (record) => {
        if (failNext) throw new Error('QuotaExceededError');
        await inner.put(record);
      },
      delete: (id) => inner.delete(id),
      close: () => inner.close(),
    };
    let n = 0;
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), newId: () => `g${++n}` });
    const good = playInto(recorder, ['9', '5', '7']);
    await settle(40);
    const savedRevision = (await inner.get('g1'))!.revision;
    expect(good.cardsProcessed).toBe(3);

    // the next write fails
    failNext = true;
    playInto(recorder, ['8']);
    await settle(40);
    expect(recorder.getStatus().phase).toBe('failed');

    // a new game starts; the failure is still reported and the failed record is still downloadable
    failNext = false;
    recorder.startNewGame(good, 'real');
    expect(recorder.getStatus().phase).toBe('failed');
    expect(recorder.getStatus().message).toMatch(/not saved/i);
    expect(recorder.buildCurrent()).not.toBeNull();

    // an app switch (visibilitychange -> saveNow) must NOT roll the stored record back to the stale copy
    recorder.saveNow();
    await settle(40);
    const stored = (await inner.get('g1'))!;
    expect(stored.revision).toBeGreaterThanOrEqual(savedRevision);
    expect(stored.moves.length).toBeGreaterThanOrEqual(3);
  });

  it('deleting a game clears its failed copy, so it cannot come back', async () => {
    const inner = createMemoryReplayDb();
    let failNext = false;
    const db: ReplayDb = {
      kind: 'memory',
      list: () => inner.list(),
      get: (id) => inner.get(id),
      put: async (r) => {
        if (failNext) throw new Error('QuotaExceededError');
        await inner.put(r);
      },
      delete: (id) => inner.delete(id),
      close: () => inner.close(),
    };
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), newId: () => 'g-del' });
    const game = playInto(recorder, ['9', '5']);
    await settle(30);
    failNext = true;
    playInto(recorder, ['7']);
    await settle(30);
    recorder.startNewGame(game, 'real');
    failNext = false;

    await recorder.remove('g-del');
    recorder.retry();
    await settle(40);
    expect(await inner.get('g-del')).toBeNull();
    expect(await inner.list()).toHaveLength(0);
  });

  it('refuses to delete the game that is on screen, instead of deleting it and bringing it back', async () => {
    const db = createMemoryReplayDb();
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), newId: () => 'g-live' });
    playInto(recorder, ['9']);
    await settle(30);
    await expect(recorder.remove('g-live')).rejects.toThrow(/on screen/i);
    expect(await db.get('g-live')).not.toBeNull();
  });
});

describe('what the status and the record say is what happened', () => {
  it('a queued change reads "saving", never still "saved" from the card before it', async () => {
    const db = createMemoryReplayDb();
    let queued: (() => void) | null = null;
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (fn) => { queued = fn; }, newId: () => 'g-pend' });
    playInto(recorder, ['9']);
    const first = queued as (() => void) | null;
    first?.();
    await settle(30);
    expect(recorder.getStatus().phase).toBe('saved');

    playInto(recorder, ['5']); // queued, idle callback not run yet
    expect(recorder.getStatus().phase).toBe('pending');
  });

  it('leaving practice mode does not relabel the practice game as a real one', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    gameStore.startPractice('tap');
    gameStore.enterPracticeCard();
    gameStore.enterPracticeCard();
    gameStore.stopPractice();
    gameStore.enterCard('T');
    await settle();
    const [record] = await gameStore.history.list();
    expect(record!.source).toBe('practice');
  });

  it('engine errors are counted per game, not for the whole session', async () => {
    const db = createMemoryReplayDb();
    let n = 0;
    const recorder = new HistoryRecorder({ openDb: () => Promise.resolve(db), storage: null, schedule: (run) => run(), newId: () => `e${++n}` });
    recorder.noteEngineError();
    const first = playInto(recorder, ['9']);
    await settle(30);
    expect((await db.get('e1'))!.summary.engineErrors).toBe(1);

    recorder.startNewGame(first, 'real');
    playInto(recorder, ['5']);
    await settle(30);
    expect((await db.get('e2'))!.summary.engineErrors).toBe(0);
  });

  it('after a correction the risk block describes the move that was actually played', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    gameStore.enterCard('9');
    const recommended = gameStore.getSnapshot().session.game.actionHistory[0]!.actualMove;
    const target = recommended.type === 'PLAY' ? (recommended.column + 1) % GAME_RULES.columnCount : 0;
    gameStore.tapColumn(target);
    await settle();
    const decision = (await gameStore.history.list())[0]!.decisions[0]!;
    expect(decision.actionSource).toBe('player-corrected');
    expect(decision.risk).not.toBeNull();
    // the chain estimates belonged to the engine's move and are dropped; the perfect-run estimate is restated
    expect(decision.risk!.pScoreNext).toBeNull();
    expect(decision.risk!.method).toMatch(/recomputed after the correction/i);
    expect(typeof decision.risk!.perfectProbability).toBe('number');
  });

  it('undoing a game back to an empty board removes its record instead of orphaning it', async () => {
    const storage = new MemoryStorage();
    const { gameStore } = await bootStore(storage, new IDBFactory());
    gameStore.enterCard('9');
    await settle();
    expect(await gameStore.history.list()).toHaveLength(1);
    gameStore.undo();
    await settle();
    expect(await gameStore.history.list()).toHaveLength(0);
    expect(gameStore.history.activeId()).toBeNull();
  });
});
