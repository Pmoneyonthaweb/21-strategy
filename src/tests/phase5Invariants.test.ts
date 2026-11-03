/**
 * Phase 5 – invariants the single production engine relies on. Everything here is deterministic
 * (seeded decks, node budgets, no clock) and deliberately small:
 *
 *  a. rulesVersion()            – one hash per rule set; any rule change changes it.
 *  b. no future-card leakage    – a decision depends on (board, rank COUNTS, incoming rank) only.
 *  c. lane-order invariance     – exact for the non-linear value path, near-exact for the linear one.
 *  d. persistent table          – a warm transposition table returns the values of a cold one.
 *  e. exact endgame in the loop – inside its range the engine plays an exact-optimal move.
 *  f. scoring consistency       – the reward the search sees is the reward the real game pays.
 */
import { describe, expect, it } from 'vitest';
import type { GameState } from '../types/game';
import { GAME_RULES, rulesVersion, withRules } from '../config/gameRules';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { makeEvalContext } from '../engine/boardEvaluator';
import { createRng, rankAt, shuffledDeckIndices } from '../engine/cards';
import { F_BUST, RANK_STRIDE } from '../engine/columnTable';
import {
  STEP,
  compactApply,
  compactFromGame,
  copyCompact,
  createCompactState,
  enumerateMoves,
  getCompactRules,
  moveHold,
  moveTarget,
  type CompactState,
} from '../engine/compactGame';
import { EndgameSolver } from '../engine/endgameSolver';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { makeChooser, resetCompactForNewGame, type Chooser } from '../engine/simulator';
import { chooseMoveFast } from '../engine/strategyEngineFast';
import { createSearchV2, DEFAULT_SIM_SEARCH, type SearchConfig, type SearchV2 } from '../engine/strategyEngineV2';
import { loadValueModel, modelFuture, type ValueModelData } from '../engine/valueModel';
import { canonicalLanes, NET_INPUT_LAYOUT, NET_INPUTS, type NetModelData } from '../engine/valueNet';
import { STRATEGY_MODELS } from '../strategies/index';
import { holdPlay, play } from './testUtils';
/** Triumph's rank count (this file is Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const cr = getCompactRules(GAME_RULES);
const T = cr.table;
const MODEL = STRATEGY_MODELS['streak-full-v2']!;

/** Every order of the four lanes. */
const LANE_PERMUTATIONS: number[][] = [];
for (let a = 0; a < 4; a++)
  for (let b = 0; b < 4; b++)
    for (let c = 0; c < 4; c++)
      for (let d = 0; d < 4; d++) if (new Set([a, b, c, d]).size === 4) LANE_PERMUTATIONS.push([a, b, c, d]);

const MOVES = new Int32Array(64);

/** A random legal move for card `r`, non-busting whenever one exists, mostly plain plays (so games last). */
function randomSafeMove(s: CompactState, r: number, rng: () => number): number {
  const k = enumerateMoves(s, r, 1, cr, MOVES);
  const safePlays: number[] = [];
  const safe: number[] = [];
  for (let i = 0; i < k; i++) {
    const m = MOVES[i]!;
    const lane = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    if (T.flags[lane * RANK_STRIDE + r]! & F_BUST) continue;
    safe.push(m);
    if (moveHold(m) < 0) safePlays.push(m);
  }
  const pool = safePlays.length > 0 && rng() < 0.9 ? safePlays : safe;
  if (pool.length === 0) return MOVES[Math.floor(rng() * k)]!;
  return pool[Math.floor(rng() * pool.length)]!;
}

/** Deal `cards` cards of `order` into `s` with random safe moves. False when the game ended on the way. */
function playRandomly(s: CompactState, order: Uint8Array, cards: number, rng: () => number): boolean {
  resetCompactForNewGame(s, GAME_RULES);
  for (let i = 0; i < cards; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    const m = randomSafeMove(s, r, rng);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) return false;
  }
  return true;
}

/**
 * The first deck (seed, seed + 1, …) on which random safe play gets through `cards` cards without a bust
 * (so the game cannot end within the next two decisions); `s` is left in that position.
 */
function reachMidgame(s: CompactState, seed: number, cards: number): Uint8Array {
  for (let g = 0; ; g++) {
    const rng = createRng(seed + g);
    const order = shuffledDeckIndices(rng);
    if (playRandomly(s, order, cards, rng) && s.busts === 0) return order;
  }
}

/** `count` reachable mid-game chance-node states with minCards … maxCards still in the deck. */
function randomMidgameStates(count: number, seed: number, minCards: number, maxCards: number): CompactState[] {
  const out: CompactState[] = [];
  for (let g = 0; out.length < count; g++) {
    const rng = createRng(seed + g);
    const order = shuffledDeckIndices(rng);
    const left = minCards + Math.floor(rng() * (maxCards - minCards + 1));
    const s = createCompactState(4);
    if (playRandomly(s, order, 52 - left, rng)) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// a. rules version
// ---------------------------------------------------------------------------

describe('rulesVersion', () => {
  it('is a function of the rule VALUES: equal for equal rules, different for every changed rule', () => {
    const base = rulesVersion(GAME_RULES);
    expect(base).toMatch(/^r[0-9a-f]{8}$/);
    expect(rulesVersion(withRules({}))).toBe(base);
    expect(rulesVersion(GAME_RULES)).toBe(base); // cached answer = computed answer
    const variants = [
      withRules({ streakBeyondTable: 'ZERO' }),
      withRules({ bustClearsColumn: false }),
      withRules({ stacking: { mode: 'ADDITIVE' } }),
      withRules({ score21: 401 }),
      withRules({ maxHolds: 1 }),
      withRules({ streak: { resetOnHold: true } }),
    ];
    const ids = variants.map((v) => rulesVersion(v));
    for (const id of ids) expect(id).not.toBe(base);
    expect(new Set(ids).size).toBe(variants.length);
    // the same change made twice is the same version
    expect(rulesVersion(withRules({ score21: 401 }))).toBe(ids[3]);
  });
});

// ---------------------------------------------------------------------------
// b. no future-card leakage
// ---------------------------------------------------------------------------

describe('no future-card leakage', () => {
  const SHARED = 12;
  const STATE_KEYS = ['busts', 'cols', 'deck', 'holds', 'holdsUsed', 'n', 'score', 'streak'];
  const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
  // exactly how the scripts build an engine (scripts/engines.ts chooserFor)
  const freshChooser = (): Chooser => makeChooser('value-search', ctx, 2, undefined, MODEL, { ...DEFAULT_SIM_SEARCH, nodeBudget: 600, endgame: undefined });

  /** Play the first `cards` cards of `order`; every call of the chooser is checked for what it is handed. */
  function decisions(order: Uint8Array, cards: number): number[] {
    const choose = freshChooser();
    expect(choose.length).toBe(2); // (state, rank) – there is no parameter a deck order could travel in
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    const out: number[] = [];
    const spy = (...args: Parameters<Chooser>): number => {
      expect(args.length).toBe(2);
      const [state, rank] = args;
      // the state holds rank COUNTS only – nothing in it has an order
      expect(Object.keys(state).sort()).toEqual(STATE_KEYS);
      expect(state.deck).toBeInstanceOf(Int32Array);
      expect(state.deck.length).toBe(RANK_STRIDE); // allocated to the full alphabet; entries ≥ NR stay 0
      expect(state.cols).toBeInstanceOf(Int32Array);
      expect(state.cols.length).toBe(GAME_RULES.columnCount);
      expect(state.deck.reduce((a, b) => a + b, 0)).toBe(state.n);
      for (const key of STATE_KEYS) if (key !== 'cols' && key !== 'deck') expect(typeof state[key as keyof CompactState]).toBe('number');
      expect(Number.isInteger(rank)).toBe(true);
      return choose(state, rank);
    };
    for (let i = 0; i < cards; i++) {
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      const m = spy(s, r);
      out.push(m);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    return out;
  }

  it(`two decks with the same first ${SHARED} cards get the same first ${SHARED} decisions`, () => {
    let laterDecisionsDiffer = 0;
    for (let g = 0; g < 5; g++) {
      const a = shuffledDeckIndices(createRng(5100 + g));
      const b = Uint8Array.from(a);
      // reshuffle the tail of b: same cards (so the same rank counts), another order
      const rng = createRng(9100 + g);
      for (let i = b.length - 1; i > SHARED; i--) {
        const j = SHARED + Math.floor(rng() * (i - SHARED + 1));
        const t = b[i]!;
        b[i] = b[j]!;
        b[j] = t;
      }
      expect(Array.from(b.subarray(0, SHARED))).toEqual(Array.from(a.subarray(0, SHARED)));
      expect(Array.from(b.subarray(SHARED))).not.toEqual(Array.from(a.subarray(SHARED)));
      const da = decisions(a, SHARED + 6);
      const db = decisions(b, SHARED + 6);
      expect(da.length).toBeGreaterThanOrEqual(SHARED);
      expect(db.slice(0, SHARED)).toEqual(da.slice(0, SHARED));
      if (db.slice(SHARED).join() !== da.slice(SHARED).join()) laterDecisionsDiffer++;
    }
    // sanity: once the decks differ the games really do go different ways (the comparison above is not vacuous)
    expect(laterDecisionsDiffer).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// c. lane-order (column permutation) consistency
// ---------------------------------------------------------------------------

/** streak-full-v2 + a small random network: the value is base + 100 · MLP(features, lanes). */
function modelWithRandomNet(seed: number): ValueModelData {
  const rng = createRng(seed);
  const sizes = [NET_INPUTS, 8, 1];
  const uniform = (n: number, scale: number) => Array.from({ length: n }, () => (rng() - 0.5) * 2 * scale);
  const net: NetModelData = {
    layout: NET_INPUT_LAYOUT,
    sizes,
    inputScale: new Array<number>(NET_INPUTS).fill(1),
    W: [uniform(NET_INPUTS * 8, 0.5), uniform(8, 1)],
    b: [uniform(8, 0.5), uniform(1, 0.5)],
    outScale: 100,
  };
  return { ...MODEL, name: 'streak-full-v2+random-net', net };
}

/** The documented canonical order: non-empty lanes first, higher total first, then more cards, then the code. */
function laneOrderKey(code: number): number {
  return code === 0 ? -1 : (T.total[code]! * 8 + T.count[code]!) * 1024 + code;
}

describe('lane-order invariance of the value function', () => {
  const states = randomMidgameStates(300, 31_000, 8, 44);
  const permuted = new Int32Array(4);
  const valuesUnderPermutation = (vm: ReturnType<typeof loadValueModel>, s: CompactState): number[] =>
    LANE_PERMUTATIONS.map((p) => {
      for (let c = 0; c < 4; c++) permuted[c] = s.cols[p[c]!]!;
      return modelFuture(vm, permuted, s.deck, s.n, s.holds, s.busts, s.streak, s.score, cr);
    });

  it('the sample is a real mid-game mix', () => {
    expect(LANE_PERMUTATIONS.length).toBe(24);
    expect(states.length).toBe(300);
    const distinctBoards = states.filter((s) => new Set(s.cols).size === 4).length;
    expect(distinctBoards).toBeGreaterThan(150); // most boards have four different lanes: 24 really different orders
  });

  it('canonicalLanes is sorted, idempotent and the same for every lane order', () => {
    const once = new Int32Array(4);
    const twice = new Int32Array(4);
    for (const s of states) {
      canonicalLanes(s.cols, T, once);
      expect(Array.from(once).sort()).toEqual(Array.from(s.cols).sort()); // a permutation of the input
      for (let c = 1; c < 4; c++) expect(laneOrderKey(once[c - 1]!)).toBeGreaterThanOrEqual(laneOrderKey(once[c]!));
      canonicalLanes(once, T, twice);
      expect(Array.from(twice)).toEqual(Array.from(once));
      for (const p of LANE_PERMUTATIONS) {
        for (let c = 0; c < 4; c++) permuted[c] = s.cols[p[c]!]!;
        canonicalLanes(permuted, T, twice);
        expect(Array.from(twice)).toEqual(Array.from(once));
      }
    }
  });

  it('non-linear path (linear base + network): EXACTLY the same value under all 24 lane orders', () => {
    const linear = loadValueModel(MODEL);
    const vm = loadValueModel(modelWithRandomNet(77));
    expect(vm.net).not.toBeNull();
    let corrected = 0;
    const seen = new Set<number>();
    for (const s of states) {
      const v = valuesUnderPermutation(vm, s);
      for (let i = 1; i < v.length; i++) expect(v[i]).toBe(v[0]);
      expect(Number.isFinite(v[0]!)).toBe(true);
      seen.add(v[0]!);
      if (Math.abs(v[0]! - modelFuture(linear, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, cr)) > 1) corrected++;
    }
    // not vacuous: the network really contributes, and the states really differ
    expect(corrected).toBeGreaterThan(250);
    expect(seen.size).toBeGreaterThan(290);
  });

  it('plain linear model – KNOWN EXCEPTION: a few states change value with the lane order (index tie-breaks in features.ts)', () => {
    // features.ts breaks some ties by lane index (e.g. which of two equally paying lanes fires first in the
    // chain model). The production search is not affected in its bookkeeping – its transposition key
    // canonicalises the board – but the leaf value it caches is the one of the lane order that got there first.
    const vm = loadValueModel(MODEL);
    expect(vm.net).toBeNull();
    let bitwise = 0;
    let material = 0;
    let worst = 0;
    for (const s of states) {
      const v = valuesUnderPermutation(vm, s);
      const spread = Math.max(...v) - Math.min(...v);
      if (spread > 0) bitwise++;
      if (spread > 1e-6) material++;
      worst = Math.max(worst, spread);
    }
    console.log(
      `[phase5] linear model streak-full-v2, ${states.length} states × 24 lane orders: value changes by > 1e-6 points in ${material} states (${((100 * material) / states.length).toFixed(2)} %), ` +
        `largest spread ${worst.toFixed(3)} points; any bit-level difference (incl. summation order) in ${bitwise} states (${((100 * bitwise) / states.length).toFixed(2)} %)`,
    );
    expect(material / states.length).toBeLessThan(0.02);
    expect(bitwise / states.length).toBeLessThan(0.05);
  });
});

// ---------------------------------------------------------------------------
// d. persistent transposition table
// ---------------------------------------------------------------------------

describe('persistent transposition table', () => {
  // Everything that makes a search depend on more than (state, depth) is switched off: no budget, no root
  // pruning, no early stop, no exact-endgame shortcut – so warm and cold searches must complete the same tree.
  const base: SearchConfig = {
    ...DEFAULT_SIM_SEARCH,
    endgame: undefined,
    confidence: undefined,
    rootPruneKeep: 99,
    rootPruneMargin: 1e9,
    nodeBudget: Infinity,
    depthSchedule: [[52, 2]],
    tacticalBudgetFactor: 1,
  };
  const vm = loadValueModel(MODEL);
  const buf = new Int32Array(64);

  interface Compared {
    decisions: number;
    warmNodes: number;
    coldNodes: number;
    warmLeafEvals: number;
    coldLeafEvals: number;
    worst: number;
  }
  const newAcc = (): Compared => ({ decisions: 0, warmNodes: 0, coldNodes: 0, warmLeafEvals: 0, coldLeafEvals: 0, worst: 0 });

  /**
   * Search `count` consecutive decisions of a game (from `s`, next card order[idx]) with both searchers,
   * compare every root value, and play the cold searcher's best move.
   */
  function compareDecisions(warm: SearchV2, cold: SearchV2, s: CompactState, order: Uint8Array, idx: number, count: number, acc: Compared): void {
    for (let d = 0; d < count && idx + d < order.length; d++) {
      const r = order[idx + d]!;
      s.deck[r]!--;
      s.n--;
      const k = enumerateMoves(s, r, warm.allHolds, cr, buf);
      const moves = Int32Array.from(buf.subarray(0, k));
      const a = warm.search(s, r, moves, Infinity, Infinity);
      const b = cold.search(s, r, moves, Infinity, Infinity);
      expect(a.telemetry.depth).toBe(2);
      expect(b.telemetry.depth).toBe(2);
      expect(a.telemetry.timedOut).toBe(false);
      let best = 0;
      for (let i = 0; i < k; i++) {
        const diff = Math.abs(a.values[i]! - b.values[i]!);
        acc.worst = Math.max(acc.worst, diff);
        if (diff > 1e-9) {
          throw new Error(
            `persistent ≠ fresh: cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} r=${r} holds=${s.holds} busts=${s.busts} streak=${s.streak} move=${moves[i]}: ${a.values[i]} vs ${b.values[i]} (decision ${d + 1} of the sequence)`,
          );
        }
        if (b.values[i]! > b.values[best]!) best = i;
      }
      acc.decisions++;
      acc.warmNodes += a.telemetry.nodes;
      acc.coldNodes += b.telemetry.nodes;
      acc.warmLeafEvals += a.telemetry.leafEvals;
      acc.coldLeafEvals += b.telemetry.leafEvals;
      compactApply(s, r, moveHold(moves[best]!), moveTarget(moves[best]!), cr);
      if (STEP.gameOver) return;
    }
  }

  it('three consecutive decisions of a game: warm root values = cold root values (≤ 1e-9) for every move', () => {
    const warm = createSearchV2(vm, cr, { ...base, persistentTable: true });
    const cold = createSearchV2(vm, cr, { ...base, persistentTable: false });
    const acc = newAcc();
    const s = createCompactState(4);
    let games = 0;
    for (let g = 0; games < 14; g++) {
      const rng = createRng(42_000 + g);
      const order = shuffledDeckIndices(rng);
      // 14 … 40 cards left at the first decision → the third one still has 12 (above the full-depth endgame range)
      const left = 14 + Math.floor(rng() * 27);
      const played = 52 - left - 1;
      if (!playRandomly(s, order, played, rng)) continue;
      games++;
      compareDecisions(warm, cold, s, order, played, 3, acc);
    }
    console.log(
      `[phase5] persistent table: ${acc.decisions} decisions, largest |warm − cold| root value ${acc.worst.toExponential(2)}, ` +
        `nodes warm ${acc.warmNodes} vs cold ${acc.coldNodes}, leaf evaluations warm ${acc.warmLeafEvals} vs cold ${acc.coldLeafEvals}`,
    );
    expect(acc.decisions).toBeGreaterThanOrEqual(40);
    // the table really was warm: the same values for less work (at depth 2 mostly leaves of the previous decision)
    expect(acc.warmNodes).toBeLessThan(acc.coldNodes);
    expect(acc.warmLeafEvals).toBeLessThan(acc.coldLeafEvals);
  }, 240_000);

  it('a NEW game after a searched one: nothing leaks from game A into the values of game B', () => {
    const warm = createSearchV2(vm, cr, { ...base, persistentTable: true });
    const acc = newAcc();
    const s = createCompactState(4);
    // game A: three searched decisions in the middle of the deck
    const orderA = reachMidgame(s, 43_100, 24);
    compareDecisions(warm, createSearchV2(vm, cr, base), s, orderA, 24, 3, acc);
    expect(acc.decisions).toBe(3);
    // the SAME deck played another way, entered where game A stopped: cards remaining does not go up, so the
    // table is KEPT, and its nodes have exactly these rank counts – but belong to other boards / banked scores
    for (let g = 0; !(playRandomly(s, orderA, 26, createRng(43_150 + g)) && s.busts === 0); g++);
    compareDecisions(warm, createSearchV2(vm, cr, base), s, orderA, 26, 3, acc);
    expect(acc.decisions).toBe(6);
    // game B from its first card (cards remaining goes UP → the engine starts a new table) …
    const orderB = shuffledDeckIndices(createRng(43_200));
    resetCompactForNewGame(s, GAME_RULES);
    compareDecisions(warm, createSearchV2(vm, cr, base), s, orderB, 0, 3, acc);
    expect(acc.decisions).toBe(9);
    // … and game C entered in the MIDDLE with fewer cards left than the last search (a restored session):
    // the table is kept again, so its entries from another game must be valid – the key holds the complete state
    const orderC = reachMidgame(s, 43_300, 30);
    compareDecisions(warm, createSearchV2(vm, cr, base), s, orderC, 30, 3, acc);
    expect(acc.decisions).toBe(12);
  }, 240_000);
});

// ---------------------------------------------------------------------------
// e. exact endgame inside the production search
// ---------------------------------------------------------------------------

describe('exact endgame inside the search', () => {
  it('DEFAULT_SIM_SEARCH plays an exact-optimal move on 30 random 6-card endgames (ties allowed)', () => {
    const searcher = createSearchV2(loadValueModel(MODEL), cr, DEFAULT_SIM_SEARCH);
    const solver = new EndgameSolver(cr, { memoSizeLog2: 16 });
    const rng = createRng(606);
    const codes = [0, 0, ...T.reachable.filter((c) => T.count[c]! <= 4)];
    const buf = new Int32Array(64);
    let realChoices = 0;
    for (let t = 0; t < 30; t++) {
      // a random (not necessarily reachable) position: 6 cards to come, the first of them is `r`
      const s = createCompactState(4);
      for (let c = 0; c < 4; c++) s.cols[c] = codes[Math.floor(rng() * codes.length)]!;
      const pool: number[] = [];
      for (let r = 0; r < NR; r++) for (let i = 0; i < GAME_RULES.deckComposition[r]!; i++) pool.push(r);
      for (let i = 0; i < 6; i++) s.deck[pool.splice(Math.floor(rng() * pool.length), 1)[0]!]!++;
      s.holds = Math.floor(rng() * (GAME_RULES.maxHolds + 1));
      s.holdsUsed = GAME_RULES.maxHolds - s.holds;
      s.busts = Math.floor(rng() * GAME_RULES.maxLives);
      s.streak = Math.floor(rng() * 4);
      s.score = Math.floor(rng() * 20) * 400;
      let r = 0;
      do r = Math.floor(rng() * NR);
      while (s.deck[r] === 0);
      s.deck[r]!--;
      s.n = 5;

      const before = createCompactState(4);
      copyCompact(s, before);
      const chosen = searcher.chooseForSimulation(s, r);
      expect(Array.from(s.cols)).toEqual(Array.from(before.cols)); // the decision does not touch the position
      expect(s.score).toBe(before.score);

      const k = enumerateMoves(s, r, 1, cr, buf); // the reference prices EVERY legal move, dominated STAYs included
      const moves = Array.from(buf.subarray(0, k));
      const exact = solver.solve(s, r, moves);
      expect(exact.telemetry.complete).toBe(true);
      const values = Array.from(exact.values);
      const best = Math.max(...values);
      const at = moves.indexOf(chosen);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(values[at]!).toBeGreaterThanOrEqual(best - 1e-9);
      if (best - Math.min(...values) > 1) realChoices++;
    }
    expect(searcher.endgameStats.solved).toBeGreaterThan(0);
    expect(realChoices).toBeGreaterThan(15); // most positions had something to get wrong
  }, 120_000);
});

// ---------------------------------------------------------------------------
// f. scoring consistency: the search's reward = the real game's reward
// ---------------------------------------------------------------------------

describe('scoring consistency: compactApply reward = gameEngine.applyCard', () => {
  it('200 random (state, card, move) triples, incl. busts, STAYs, streak bonuses and the last card of the deck', () => {
    // testUtils has no CompactState → GameState converter, so the triples are drawn the other way round:
    // a real GameState (played through applyCard), its compact view (compactFromGame), one random legal move.
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const seen = { triples: 0, scored: 0, streakBonus: 0, bust: 0, stay: 0, perfect: 0, gameOver: 0 };
    for (let g = 0; seen.triples < 200; g++) {
      const rng = createRng(61_000 + g);
      const order = shuffledDeckIndices(rng);
      // every third game is played well (V1 heuristic) to the very last card, so the Perfect bonus is covered
      const careful = g % 3 === 0;
      const stopAt = careful ? 51 : 4 + Math.floor(rng() * 44);
      let game: GameState = createInitialState();
      for (let i = 0; i <= stopAt && !game.gameOver; i++) {
        const r = order[i]!;
        const card = rankAt(r);
        const s = compactFromGame(game, card);
        const sample = i === stopAt || (!careful && rng() < 0.08);
        const k = enumerateMoves(s, r, 1, cr, MOVES);
        let m: number;
        if (sample) m = i === 51 && careful ? chooseMoveFast(s, r, ctx) : MOVES[Math.floor(rng() * k)]!;
        else m = careful ? chooseMoveFast(s, r, ctx) : randomSafeMove(s, r, rng);
        const move = moveHold(m) >= 0 ? holdPlay(moveHold(m), moveTarget(m)) : play(moveTarget(m));
        const res = applyCard(game, card, move);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        if (sample) {
          const reward = compactApply(s, r, moveHold(m), moveTarget(m), cr);
          expect(reward).toBe(res.state.currentScore - game.currentScore);
          // … and its parts are the events the UI shows
          const score = res.events.find((e) => e.type === 'SCORE');
          const perfect = res.events.find((e) => e.type === 'PERFECT_BONUS');
          expect(STEP.basePoints).toBe(score && score.type === 'SCORE' ? score.points : 0);
          expect(STEP.streakBonus).toBe(score && score.type === 'SCORE' ? score.streakBonus : 0);
          expect(STEP.perfectBonus).toBe(perfect && perfect.type === 'PERFECT_BONUS' ? perfect.points : 0);
          expect(STEP.points).toBe(STEP.basePoints + STEP.streakBonus + STEP.perfectBonus);
          expect(STEP.bust).toBe(res.events.some((e) => e.type === 'BUST'));
          expect(STEP.gameOver).toBe(res.state.gameOver);
          expect(s.score).toBe(res.state.currentScore);
          expect(s.streak).toBe(res.state.currentStreak);
          seen.triples++;
          if (STEP.scored) seen.scored++;
          if (STEP.streakBonus > 0) seen.streakBonus++;
          if (STEP.bust) seen.bust++;
          if (moveHold(m) >= 0) seen.stay++;
          if (STEP.perfectBonus > 0) seen.perfect++;
          if (STEP.gameOver) seen.gameOver++;
        }
        game = res.state;
      }
    }
    console.log(`[phase5] scoring consistency sample: ${JSON.stringify(seen)}`);
    expect(seen.triples).toBeGreaterThanOrEqual(200);
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(0);
  });
});
