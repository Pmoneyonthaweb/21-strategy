/**
 * The single production engine ("Optimal"): its definition loads, the recommender's fallback chain
 * never drops a card, and a background pre-search is applied only to exactly the decision it was
 * made for.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CardMove, GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { OPTIMAL_ENGINE, optimalModel } from '../config/optimalEngine';
import { PRESET_KEY } from '../config/presets';
import { rankIndex } from '../engine/cards';
import { compactFromGame, enumerateMoves, getCompactRules, moveHold, moveTarget } from '../engine/compactGame';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { createOptimalRecommender, precomputedFor, setPrecomputedLookup } from '../engine/optimalRecommender';
import { DEFAULT_LIVE_SEARCH } from '../engine/strategyEngineV2';
import type { PrecomputedSearch } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { STRATEGY_MODELS } from '../strategies/index';
import { MemoryStorage } from './memoryStorage';
import { must, play, stateWithColumns } from './testUtils';

/** A quiet mid-game position far outside the exact-endgame range, with several legal moves. */
function midgame(): GameState {
  return stateWithColumns(['T,5', '9', '7,2', '']);
}
const CARD: Rank = '6';

function expectLegal(state: GameState, card: Rank, move: CardMove): void {
  expect(applyCard(state, card, move, {}, GAME_RULES).ok).toBe(true);
}

/** The engine's own root enumeration for (state, card) – what a pre-search has to match. */
function engineMoves(state: GameState, card: Rank): number[] {
  const cr = getCompactRules(GAME_RULES);
  const s = compactFromGame(state, card, GAME_RULES);
  const buf = new Int32Array(64);
  const k = enumerateMoves(s, rankIndex(card), DEFAULT_LIVE_SEARCH.pruneDominatedStays ? 3 : 1, cr, buf);
  return Array.from(buf.subarray(0, k));
}

function moveOf(code: number): CardMove {
  const hold = moveHold(code);
  return hold >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: hold, column: moveTarget(code) } : { type: 'PLAY', column: moveTarget(code) };
}

describe('OPTIMAL_ENGINE (the one production definition)', () => {
  it('names the model it imports, and that model loads', () => {
    const model = optimalModel();
    expect(model.name).toBe(OPTIMAL_ENGINE.modelName);
    expect(optimalModel()).toBe(model); // one shared object – the engine caches its searcher per model
    // the directly imported module is the registry's model of that name (scripts use the registry)
    expect(STRATEGY_MODELS[OPTIMAL_ENGINE.modelName]).toBe(model);
    const vm = loadValueModel(model);
    expect(vm.profile.linear).toBe(true); // values are expected FINAL SCORES
  });

  it('is described honestly', () => {
    expect(OPTIMAL_ENGINE.label).toBe('Optimal');
    expect(OPTIMAL_ENGINE.id).toMatch(/^optimal-\d+$/);
    expect(OPTIMAL_ENGINE.timeBudgetMs).toBeGreaterThan(0);
    expect(OPTIMAL_ENGINE.description).toMatch(/expected/i);
    expect(OPTIMAL_ENGINE.description).toMatch(/estimat/i); // an estimate of the expected score – not the solved game
    expect(OPTIMAL_ENGINE.description).toMatch(/product name/i);
    expect(OPTIMAL_ENGINE.description).toMatch(/not a claim/i);
    expect(OPTIMAL_ENGINE.description).not.toMatch(/guarantee|perfect play|always wins|unbeatable/i);
    const sim = OPTIMAL_ENGINE.sim;
    expect(sim.games).toBeGreaterThan(0);
    expect(sim.sd).toBeGreaterThan(0);
    expect(sim.p10).toBeLessThan(sim.median);
    expect(sim.median).toBeLessThan(sim.p90);
  });
});

describe('createOptimalRecommender – fallback chain', () => {
  it('the normal path is the V2 search with the production model', () => {
    const state = midgame();
    const rec = createOptimalRecommender()(state, CARD);
    expect(rec.engine).toBe('v2');
    expect(rec.search?.engineLabel).toBe(`${OPTIMAL_ENGINE.label} · ${OPTIMAL_ENGINE.modelName}`);
    expect(rec.search?.valueUnits).toBe('score');
    expect(rec.incomingCard).toBe(CARD);
    expectLegal(state, CARD, rec.move);
  });

  it('a throwing search engine (injected) still yields a legal move, fellBack = true', () => {
    const state = midgame();
    const errors: unknown[] = [];
    const recommend = createOptimalRecommender({
      primary: () => {
        throw new Error('search exploded');
      },
      onEngineError: (e) => errors.push(e),
    });
    const rec = recommend(state, CARD);
    expect(rec.fellBack).toBe(true);
    expect(rec.engine).toBe('fast');
    expect(rec.incomingCard).toBe(CARD);
    expect(rec.alternatives.length).toBeGreaterThan(0);
    expect(rec.reasons.length).toBeGreaterThan(0);
    expect(Number.isFinite(rec.decisionMs)).toBe(true);
    expectLegal(state, CARD, rec.move);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('search exploded');
  });

  it('a model that does not load takes the same path – for every card of a whole game', () => {
    const broken = { ...optimalModel(), name: 'broken-test-model', weights: [1, 2, 3] };
    let errors = 0;
    const recommend = createOptimalRecommender({ model: broken, onEngineError: () => errors++ });
    let state = createInitialState(GAME_RULES);
    let cards = 0;
    for (const card of ['T', '5', '9', 'A', '7', '2', '6', 'T', '3', '8', 'T', '4'] as Rank[]) {
      const rec = recommend(state, card);
      expect(rec.fellBack).toBe(true);
      state = must(state, card, rec.move);
      cards++;
    }
    expect(errors).toBe(cards);
  });

  it('a throwing error reporter or pre-search source never costs the card', () => {
    const state = midgame();
    const viaReporter = createOptimalRecommender({
      primary: () => {
        throw new Error('x');
      },
      onEngineError: () => {
        throw new Error('reporter exploded too');
      },
    })(state, CARD);
    expect(viaReporter.fellBack).toBe(true);
    expectLegal(state, CARD, viaReporter.move);

    const viaLookup = createOptimalRecommender({
      precomputed: () => {
        throw new Error('ponder client exploded');
      },
    })(state, CARD);
    expect(viaLookup.engine).toBe('v2');
    expect(viaLookup.search?.source).not.toBe('ponder');
    expectLegal(state, CARD, viaLookup.move);
  });

  it('the fallback does not hide an illegal INPUT: a card that is not in the deck is still an error', () => {
    // all four 7s are out (one per lane): a fifth cannot arrive. The session validates this before it ever
    // asks for a recommendation; a caller that does not gets the error, not a made-up move.
    const state = must(stateWithColumns(['7', '7', '7', '']), '7', play(3));
    expect(() => createOptimalRecommender()(state, '7')).toThrow(/remaining/i);
  });
});

describe('createOptimalRecommender – background pre-search', () => {
  afterEach(() => setPrecomputedLookup(null));

  /** Values that make the LAST enumerated move the best one (so "was it used?" shows in the move). */
  function preFor(state: GameState, card: Rank): PrecomputedSearch {
    const moves = engineMoves(state, card);
    return { moves, values: moves.map((_, i) => 5000 + 10 * i), depth: 4, nodes: 123_456, timeMs: 310 };
  }

  it('a pre-search with exactly the engine’s moves is used', () => {
    const state = midgame();
    const pre = preFor(state, CARD);
    expect(pre.moves.length).toBeGreaterThan(1);
    const seen: [GameState, Rank][] = [];
    const rec = createOptimalRecommender({
      precomputed: (st, c) => {
        seen.push([st, c]);
        return pre;
      },
    })(state, CARD);
    expect(seen).toEqual([[state, CARD]]);
    expect(rec.search?.source).toBe('ponder');
    expect(rec.depth).toBe(4);
    expect(rec.search?.nodes).toBe(123_456);
    expect(rec.fellBack).toBe(false);
    expect(rec.move).toEqual(moveOf(pre.moves[pre.moves.length - 1]!));
    expect(rec.value).toBe(5000 + 10 * (pre.moves.length - 1));
    expectLegal(state, CARD, rec.move);
  });

  it('the module-level ponder hook feeds the default recommender', () => {
    const state = midgame();
    expect(precomputedFor(state, CARD)).toBeNull(); // nothing plugged in: search now
    const pre = preFor(state, CARD);
    setPrecomputedLookup((st, c) => (st === state && c === CARD ? pre : null));
    expect(precomputedFor(state, CARD)).toBe(pre);
    expect(createOptimalRecommender()(state, CARD).search?.source).toBe('ponder');
    // another card of the same position: no pre-search → searched now
    expect(createOptimalRecommender()(state, '2').search?.source).not.toBe('ponder');
    setPrecomputedLookup(() => {
      throw new Error('client exploded');
    });
    expect(precomputedFor(state, CARD)).toBeNull();
    setPrecomputedLookup(null);
    expect(createOptimalRecommender()(state, CARD).search?.source).not.toBe('ponder');
  });

  it('a pre-search that does not fit this decision is ignored', () => {
    const state = midgame();
    const good = preFor(state, CARD);
    const moves = Array.from(good.moves);
    const values = Array.from(good.values);
    const bad: [string, PrecomputedSearch][] = [
      ['other order', { ...good, moves: [...moves].reverse() }],
      ['other move set', { ...good, moves: moves.map((m) => m + 1) }],
      ['one move short', { ...good, moves: moves.slice(1), values: values.slice(1) }],
      ['values too short', { ...good, values: values.slice(1) }],
      ['values too long', { ...good, values: [...values, 1] }],
      ['NaN value', { ...good, values: values.map((v, i) => (i === 0 ? NaN : v)) }],
      ['infinite value', { ...good, values: values.map((v, i) => (i === 1 ? Infinity : v)) }],
      ['depth 0', { ...good, depth: 0 }],
      ['made for another card', preFor(state, 'T')],
    ];
    for (const [name, pre] of bad) {
      // 'made for another card' only counts when the two enumerations really differ
      if (name === 'made for another card' && JSON.stringify(Array.from(pre.moves)) === JSON.stringify(moves)) continue;
      const rec = createOptimalRecommender({ precomputed: () => pre })(state, CARD);
      expect(rec.search?.source, name).not.toBe('ponder');
      expect(rec.search?.nodes, name).not.toBe(123_456);
      expectLegal(state, CARD, rec.move);
    }
  });
});

describe('the game store plays with the Optimal engine and survives an engine failure', () => {
  afterEach(() => {
    vi.doUnmock('../config/optimalEngine');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('normal play: V2 recommendations, no engine errors; the saved game holds no strategy information', async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', globalThis);
    vi.resetModules();
    const { gameStore } = await import('../hooks/gameStore');
    for (const card of ['T', '5', '9'] as Rank[]) gameStore.enterCard(card);
    const snap = gameStore.getSnapshot();
    expect(snap.session.game.cardsProcessed).toBe(3);
    expect(snap.session.lastRecommendation?.engine).toBe('v2');
    expect(snap.session.lastRecommendation?.search?.engineLabel).toContain(OPTIMAL_ENGINE.label);
    expect(snap.perf.count).toBe(3);
    expect(snap.perf.engineErrors).toBe(0);
    gameStore.undo();
    expect(gameStore.getSnapshot().session.game.cardsProcessed).toBe(2);
    // what gets saved for reload recovery: no key anywhere in it names a strategy, engine, mode or model
    const { serializeSession } = await import('../engine/session');
    const saved = JSON.parse(JSON.stringify(serializeSession(gameStore.getSnapshot().session))) as unknown;
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) (keys.add(k), walk(x));
    };
    walk(saved);
    for (const k of ['strategyMode', 'engine', 'mode', 'model', 'modelName', 'search']) expect(keys.has(k)).toBe(false);
    expect(keys.size).toBeGreaterThan(10);
  });

  it('a production model that cannot load: every card is still placed, errors are counted, one warning', async () => {
    const storage = new MemoryStorage();
    storage.setItem(PRESET_KEY, JSON.stringify('triumph')); // this test deliberately injects the original model
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', globalThis);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.resetModules();
    vi.doMock('../config/optimalEngine', async (original) => {
      const real = await original<typeof import('../config/optimalEngine')>();
      const broken = { ...real.optimalModel(), name: 'broken-store-model', weights: [] };
      return { ...real, optimalModel: () => broken };
    });
    const { gameStore } = await import('../hooks/gameStore');
    for (const card of ['T', '5', '9', 'A'] as Rank[]) gameStore.enterCard(card);
    const snap = gameStore.getSnapshot();
    expect(snap.error).toBeNull();
    expect(snap.session.game.cardsProcessed).toBe(4);
    expect(snap.session.lastRecommendation?.fellBack).toBe(true);
    expect(snap.perf.engineErrors).toBe(4);
    expect(snap.perf.fellBackCount).toBe(4);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('engine error'))).toHaveLength(1);
    gameStore.resetPerf();
    expect(gameStore.getSnapshot().perf.engineErrors).toBe(0);
  });
});
