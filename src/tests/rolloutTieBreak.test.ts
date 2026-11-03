/**
 * PHASE 15 – rollout tie-break at the root (engine/rolloutTieBreak.ts, SearchConfig.rolloutTieBreak, knob `@rolltie=`).
 * A research tool: a 16-rollout vote measured −16.0 ± 2.7 points per close decision (split-half, 3,333 decisions); these
 * tests pin its mechanics, not its value.
 *
 *  · OFF BY DEFAULT = PRODUCTION BIT FOR BIT: absent from every production configuration and from benchmark engine
 *    `optimal`; on 30 fresh positions production's root values and chooseForSimulation reproduce a golden taken from the
 *    pre-phase-15 source (commit 5663f0e), and pickBest equals an independent re-implementation of the production rule.
 *  · ISOLATION: the continuation policy is a separate searcher with a PRIVATE exact solver (never the shared one); with the
 *    knob on, the main search's root VALUES are production's before and after tie-breaks ran (forward and reversed
 *    order), the shared solver's memo is untouched, the main engine's fallback counter is untouched, and the decisions
 *    inside the 12-card window are production's.
 *  · THE GATE: pure and pinned on synthetic values; nothing changes with ≤ 12 cards still to come (more with a wider
 *    window); a busting move is never chosen; the candidates are within the gap and the search's pick is one of them.
 *  · DETERMINISM: fresh searchers and a searcher that already ran every other tie-break (reversed order) give the same
 *    continuations (seed), means and move; every in-window solve of the continuation policy completes (the precondition).
 *  · ONE CHOKE POINT: on fresh positions the pre-search consumer (live path, knob on) plays the simulation's move.
 *  · TELEMETRY: the per-thread counters are reported as differences by runSimulation; a production run reports nothing.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { CardMove, GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { optimalModel } from '../config/optimalEngine';
import { createRng, deriveSeed, rankIndex, shuffledDeckIndices } from '../engine/cards';
import { F_BUST, RANK_STRIDE } from '../engine/columnTable';
import { compactApply, compactFromGame, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../engine/compactGame';
import { endgameSolverFor } from '../engine/endgameSolver';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { ponderSignature, ponderSteps } from '../engine/ponderCore';
import {
  parseRolloutTieBreak,
  ROLLOUT_TIE_COUNTERS,
  ROLLOUT_TIE_DEFAULT_NODES,
  ROLLOUT_TIE_ENDGAME_CARDS,
  ROLLOUT_TIE_MAX_CANDIDATES,
  ROLLOUT_TIE_MIN_CARDS_TO_COME,
  rolloutSeed,
  rolloutTieCandidates,
  rolloutTieCounterSnapshot,
  type RolloutTieBreakResult,
} from '../engine/rolloutTieBreak';
import { engineCounterSnapshot, mergeAccumulators, runSimulation } from '../engine/simulator';
import { createSearchV2, DEFAULT_SIM_SEARCH, OPTIMAL_ENDGAME_CARDS, OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_SIM_SEARCH as PRODUCTION_SIM_SEARCH, OPTIMAL_WORKER_SEARCH, SAFE_STREAK, SEARCH_COUNTERS, SearchV2, type SearchConfig } from '../engine/strategyEngineV2';
import { recommendMoveV2 } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { DECK_SETS } from '../training/seeds';

type FixtureMove = number | { hold: number; col: number };
interface Fixture { deck: string; moves: FixtureMove[] }
const cr = getCompactRules(GAME_RULES);
const model = optimalModel();
const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
/** A cheap setting for tests: 6 playouts, a wide gap (fires often), the default 400-node policy. */
const TIE = { rollouts: 6, gap: 100, nodes: ROLLOUT_TIE_DEFAULT_NODES };
/** Cheaper still, where only the mechanics matter (isolation, one choke point): 2 playouts, a 200-node policy. */
const CHEAP = { rollouts: 2, gap: 100, nodes: 200 };
/** The simulation configuration without the "idle" endgame pre-solve (2,000,000 states per decision) – same decisions, cheap tests. */
/**
 * The configuration this file's goldens were recorded with: production as it was during phase 15 (optimal-6 –
 * SAFE_STREAK, 12-card exact endgame, full-move-list solver), field for field. Production itself moved on
 * (optimal-8, phase 14 of the other session); the tie-break is a research knob measured against this reference.
 */
const OPTIMAL_SIM_SEARCH: SearchConfig = { ...DEFAULT_SIM_SEARCH, ...SAFE_STREAK, endgameSafeOnly: false, endgame: { ...DEFAULT_SIM_SEARCH.endgame!, maxCards: OPTIMAL_ENDGAME_CARDS } };
const { ponderExpanded: _idle, ...ENDGAME_NO_IDLE } = OPTIMAL_SIM_SEARCH.endgame!;
const SIM_NO_IDLE = { ...OPTIMAL_SIM_SEARCH, endgame: ENDGAME_NO_IDLE };
const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });
const decode = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });
const label = (m: number) => (moveHold(m) >= 0 ? `HOLD C${moveHold(m) + 1} → PLAY C${moveTarget(m) + 1}` : `PLAY C${moveTarget(m) + 1}`);
const labelOf = (m: CardMove) => (m.type === 'HOLD_AND_PLAY' ? `HOLD C${m.holdColumn + 1} → PLAY C${m.column + 1}` : `PLAY C${m.column + 1}`);
const fixture = (v: number): Fixture => JSON.parse(readFileSync(`sim-results/opponent/v${v}.json`, 'utf8')) as Fixture;
const searcher = (cfg: SearchConfig) => createSearchV2(loadValueModel(model), cr, cfg);

/** HIS position before card `card` (1-based) of recorded game v`v`: his own moves replayed up to it. */
function hisPosition(v: number, card: number): { state: GameState; rank: Rank } {
  const fx = fixture(v);
  const deck = fx.deck.split('') as Rank[];
  let state = createInitialState(GAME_RULES);
  for (let i = 0; i < card - 1; i++) {
    const res = applyCard(state, deck[i]!, toMove(fx.moves[i]!), { recommendedMove: null, reason: 'opponent', decisionTimeMs: null, timestamp: i }, GAME_RULES);
    if (!res.ok) throw new Error(`v${v} card ${i + 1}: ${res.error.message}`);
    state = res.state;
  }
  return { state, rank: deck[card - 1]! };
}

/** FNV-1a over the IEEE-754 bits of the root values (bit-identical values ⇔ same hash, in practice). */
function hashValues(v: ArrayLike<number>): string {
  const f = Float64Array.from(v);
  const dv = new DataView(f.buffer);
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < f.byteLength; i += 4) h = Math.imul(h ^ dv.getUint32(i, true), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/**
 * GOLDEN of production's root decisions, taken from the PRE-PHASE-15 source (commit 5663f0e: `git archive 5663f0e src`,
 * then the replay of goldenPositions below run on that tree; the current tree printed the identical file):
 * [TRAIN deck, card (1-based), chooseForSimulation's move, hash of search()'s root values] on every third multi-move
 * position with ≥ 13 cards to come of production's own line on TRAIN decks 20, 21, 22 (10 per deck).
 */
const GOLDEN: readonly (readonly [number, number, number, string])[] = [
  [20, 2, 1, 'd7f7b012'], [20, 5, 1, '09491f4f'], [20, 8, 3, 'a086b5e0'], [20, 11, 0, '9e745b52'], [20, 14, 2, '435deadd'],
  [20, 17, 0, 'a0151e24'], [20, 20, 1, '97307684'], [20, 23, 2, '63d833e0'], [20, 26, 1, '91c9c0c8'], [20, 29, 1, '12daa5d4'],
  [21, 2, 1, '1d0dd38c'], [21, 5, 3, '09285a11'], [21, 8, 1, '4f338ad7'], [21, 11, 0, '34f3672d'], [21, 14, 0, '872cd549'],
  [21, 17, 2, '7deda13a'], [21, 20, 1, 'ca606e66'], [21, 23, 0, '867bf1e8'], [21, 26, 2, 'b79bb3f1'], [21, 29, 2, '2ff20156'],
  [22, 2, 1, '9f306798'], [22, 5, 3, '0021e7b5'], [22, 8, 1, '110fd0c9'], [22, 11, 0, 'a5084187'], [22, 14, 3, '54bcc75f'],
  [22, 19, 0, 'ab4deb61'], [22, 22, 0, '6a897519'], [22, 25, 3, '1d582186'], [22, 28, 0, 'aee48d47'], [22, 31, 1, '3862ba5c'],
];

interface GoldenPosition { deck: number; card: number; s: CompactState; r: number; moves: Int32Array; values: Float64Array; move: number }

/**
 * Production's own line on TRAIN decks 20, 21, 22 (compact simulator, chooseForSimulation at every card), ≥ 13 cards to
 * come; every third multi-move root is kept, 10 per deck: the state (card removed), the root moves, production's root
 * values (a separate search() call – the table is cleared per search) and chooseForSimulation's move.
 */
function goldenPositions(prod: SearchV2): GoldenPosition[] {
  const out: GoldenPosition[] = [];
  const buf = new Int32Array(64);
  for (const d of [20, 21, 22]) {
    const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, d)), GAME_RULES);
    const s = compactFromGame(createInitialState(GAME_RULES), null, GAME_RULES);
    let j = 0;
    let taken = 0;
    for (let i = 0; i < deck.length && taken < 10; i++) {
      const r = deck[i]!;
      s.deck[r]!--;
      s.n--;
      if (s.n < ROLLOUT_TIE_MIN_CARDS_TO_COME) break;
      const k = prod.rootMoveList(s, r, buf);
      const moves = buf.slice(0, k);
      let m = moves[0]!;
      if (k > 1) {
        const snap = createCopy(s);
        const values = Float64Array.from(prod.search(createCopy(s), r, moves, Infinity).values);
        m = prod.chooseForSimulation(s, r);
        if (j++ % 3 === 0) {
          out.push({ deck: d, card: i + 1, s: snap, r, moves, values, move: m });
          taken++;
        }
      }
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
  }
  return out;
}

/** The golden positions, computed once per test file (the golden test fills it; later tests reuse it). */
let goldenCache: GoldenPosition[] | null = null;
const golden = (): GoldenPosition[] => (goldenCache ??= goldenPositions(searcher(OPTIMAL_SIM_SEARCH)));

function createCopy(s: CompactState): CompactState {
  const w = createCompactState(s.cols.length);
  copyCompact(s, w);
  return w;
}

/**
 * INDEPENDENT re-implementation of production's root choice (optimal-6: safetyFilter on, tieEpsilon 25, no root rules):
 * argmax (first wins ties), then among the moves within 25 points of it the one that keeps the STAY, then the one after
 * which more of the remaining cards have a safe landing (strictly better only).
 */
function referencePick(s: CompactState, r: number, moves: ArrayLike<number>, values: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < moves.length; i++) if (values[i]! > values[best]!) best = i;
  const key = (m: number) => {
    const w = createCopy(s);
    compactApply(w, r, moveHold(m), moveTarget(m), cr);
    let safe = 0;
    for (let q = 0; q < RANK_STRIDE; q++) {
      if (w.deck[q] === 0) continue;
      let any = false;
      for (let c = 0; c < w.cols.length; c++) if (!(cr.table.flags[w.cols[c]! * RANK_STRIDE + q]! & F_BUST)) any = true;
      if (any) safe += w.deck[q]!;
    }
    return (moveHold(m) >= 0 ? 0 : 1000) + safe;
  };
  let pick = best;
  let pickKey = key(moves[best]!);
  for (let i = 0; i < moves.length; i++) {
    if (i === best || values[best]! - values[i]! > 25) continue;
    const k = key(moves[i]!);
    if (k > pickKey) {
      pick = i;
      pickKey = k;
    }
  }
  return pick;
}

describe('rollout tie-break – knob absent = production, bit for bit', () => {
  it('30 fresh positions: root values and chooseForSimulation reproduce the pre-phase-15 golden; pickBest is the production rule', { timeout: 300_000 }, () => {
    expect(OPTIMAL_SIM_SEARCH.safetyFilter).toBe(true); // the reference implements exactly this configuration's rule
    expect(OPTIMAL_SIM_SEARCH.tieEpsilon).toBe(25);
    expect(OPTIMAL_SIM_SEARCH.safetyTieBreak).toBeUndefined();
    expect(OPTIMAL_SIM_SEARCH.laneRules).toBeUndefined();
    const countersBefore = engineCounterSnapshot();
    const fallbacksBefore = SEARCH_COUNTERS.fallbacks;
    const prod = searcher(OPTIMAL_SIM_SEARCH);
    const undef = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: undefined });
    const positions = goldenPositions(prod);
    expect(GOLDEN.length).toBe(30);
    expect(positions.map((p) => [p.deck, p.card, p.move, hashValues(p.values)])).toEqual(GOLDEN.map((g) => [...g]));
    let overturnedArgmax = 0;
    for (const p of positions) {
      const at = `TRAIN ${p.deck} card ${p.card}`;
      const i = prod.pickBest(p.s, p.r, p.moves, p.values);
      expect(p.moves[i], at).toBe(p.move);
      expect(i, at).toBe(referencePick(p.s, p.r, p.moves, p.values));
      expect(undef.pickBest(p.s, p.r, p.moves, p.values), at).toBe(i);
      expect(hashValues(undef.search(createCopy(p.s), p.r, p.moves, Infinity).values), at).toBe(hashValues(p.values));
      expect(prod.lastRolloutTieBreak).toBeNull();
      expect(undef.lastRolloutTieBreak).toBeNull();
      let argmax = 0;
      for (let j = 1; j < p.moves.length; j++) if (p.values[j]! > p.values[argmax]!) argmax = j;
      if (argmax !== i) overturnedArgmax++;
    }
    // the reference is not vacuous: the safety tie-break overturns the plain argmax somewhere in these 30
    expect(overturnedArgmax).toBeGreaterThan(0);
    expect(engineCounterSnapshot()).toEqual(countersBefore);
    expect(SEARCH_COUNTERS.fallbacks).toBe(fallbacksBefore);
    goldenCache = positions;
  });
});

describe('rollout tie-break – isolation and determinism on the golden positions', () => {
  it('knob on: main root values stay production\'s before and after tie-breaks, in either order; the shared memo and the main fallback counter are untouched; results do not depend on history', { timeout: 600_000 }, () => {
    const positions = golden();
    const ISO = CHEAP; // the mechanics do not depend on N
    const shared = endgameSolverFor(cr, 20, 0)!;
    const cand = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: ISO });
    expect((cand as unknown as { endgameSolver: unknown }).endgameSolver).toBe(shared);
    const fallbacks = SEARCH_COUNTERS.fallbacks;
    const forward: (RolloutTieBreakResult | null)[] = [];
    let fired = 0;
    positions.forEach((p, idx) => {
      const at = `TRAIN ${p.deck} card ${p.card}`;
      const goldenHash = GOLDEN[idx]![3];
      expect(hashValues(cand.search(createCopy(p.s), p.r, p.moves, Infinity).values), `${at} before`).toBe(goldenHash);
      const filled = shared.memoFilled();
      const i = cand.pickBest(p.s, p.r, p.moves, p.values);
      expect(shared.memoFilled(), `${at}: the playouts never touch the shared solver`).toBe(filled);
      const res = cand.lastRolloutTieBreak;
      forward.push(res);
      if (res) {
        fired++;
        expect(i).toBe(res.chosen);
      } else expect(p.moves[i], at).toBe(p.move); // no tie-break: production's move
      expect(hashValues(cand.search(createCopy(p.s), p.r, p.moves, Infinity).values), `${at} after`).toBe(goldenHash);
    });
    expect(fired).toBeGreaterThanOrEqual(5);
    expect(SEARCH_COUNTERS.fallbacks).toBe(fallbacks);
    // REVERSED order: the same searcher (its policy has now played every other tie-break) and a fresh one reproduce every
    // result bit for bit, and the main values are still the golden ones
    const fresh = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: ISO });
    const freshSolver = (fresh.rolloutPolicy as unknown as { endgameSolver: { clearMemo(): void } }).endgameSolver;
    const clearMemo = freshSolver.clearMemo.bind(freshSolver);
    let clears = 0;
    freshSolver.clearMemo = () => {
      clears++;
      clearMemo();
    };
    for (let idx = positions.length - 1; idx >= 0; idx--) {
      const p = positions[idx]!;
      for (const t of [cand, fresh]) {
        t.pickBest(p.s, p.r, p.moves, p.values);
        expect(t.lastRolloutTieBreak, `TRAIN ${p.deck} card ${p.card} reversed`).toEqual(forward[idx]);
        expect(hashValues(t.search(createCopy(p.s), p.r, p.moves, Infinity).values)).toBe(GOLDEN[idx]![3]);
      }
    }
    // why it holds: the policy's private memo is cleared before every decision that runs playouts (the rare in-window
    // solve that stops at its 40,000-state budget cannot carry history), and almost every in-window solve completes
    expect(clears).toBe(fired);
    for (const t of [cand, fresh]) {
      const eg = t.rolloutPolicy!.endgameStats;
      expect(eg.decisions).toBeGreaterThan(0);
      expect(eg.solved / eg.decisions).toBeGreaterThan(0.99);
    }
    // the continuation policy's own depth-0 fallbacks are booked to the tie-break's counter, never to the main engine's
    const tiny = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: 1, gap: 100, nodes: 10 } });
    const p = positions[forward.findIndex((x) => x !== null)]!;
    const before = { main: SEARCH_COUNTERS.fallbacks, policy: ROLLOUT_TIE_COUNTERS.policyFallbacks };
    tiny.pickBest(p.s, p.r, p.moves, p.values);
    expect(tiny.lastRolloutTieBreak).not.toBeNull();
    expect(ROLLOUT_TIE_COUNTERS.policyFallbacks).toBeGreaterThan(before.policy);
    expect(SEARCH_COUNTERS.fallbacks).toBe(before.main);
  });
});

describe('rollout tie-break – the gate (pure)', () => {
  it('orders by search value, keeps the pick, respects the gap, truncates to the cap and closes below the card threshold', () => {
    // a mid-game position of his with at least six root moves (every one non-busting under the safety rule)
    const plain = searcher(OPTIMAL_SIM_SEARCH);
    const buf = new Int32Array(64);
    let found: { s: CompactState; r: number; moves: Int32Array } | null = null;
    for (let card = 5; card <= 30 && !found; card++) {
      const { state, rank } = hisPosition(3, card);
      const s = compactFromGame(state, rank, GAME_RULES);
      const r = rankIndex(rank);
      const k = plain.rootMoveList(s, r, buf);
      const moves = buf.slice(0, k);
      if (k >= 6 && s.n >= ROLLOUT_TIE_MIN_CARDS_TO_COME && moves.every((m) => (cr.table.flags[(moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!) * RANK_STRIDE + r]! & F_BUST) === 0)) found = { s, r, moves };
    }
    expect(found).not.toBeNull();
    const { s, r, moves } = found!;
    const out = new Int32Array(64);
    const run = (values: ArrayLike<number>, pick: number, gap: number, minToCome?: number) => Array.from(out.subarray(0, rolloutTieCandidates(cr, s, r, moves, values, pick, gap, out, minToCome)));
    const desc = Array.from(moves, (_, i) => 1000 - 10 * i); // 1000, 990, 980, 970, …
    expect(run(desc, 0, 25)).toEqual([0, 1, 2]);
    expect(run(desc, 0, 20)).toEqual([0, 1, 2]); // ≤ gap is inclusive
    expect(run(desc, 0, 19.9)).toEqual([0, 1]);
    expect(run(desc, 0, 5)).toEqual([0]); // alone: no tie-break
    expect(run(desc, 5, 25)).toEqual([0, 1, 2, 5]); // the pick joins even outside the gap
    expect(run(desc, 0, 10_000)).toEqual([0, 1, 2, 3]); // the cap keeps the best by value …
    expect(run(desc, 5, 10_000)).toEqual([0, 1, 2, 5]); // … and the pick, in place of the last kept one
    const rev = Array.from(moves, (_, i) => 1000 + 10 * i); // best last
    expect(run(rev, moves.length - 1, 25)).toEqual([moves.length - 1, moves.length - 2, moves.length - 3]);
    expect(run(Array.from(moves, () => 500), 2, 0)).toEqual([0, 1, 2, 3]); // equal values: index order, pick among the first four
    expect(run(Array.from(moves, () => 500), moves.length - 1, 0)).toEqual([0, 1, 2, moves.length - 1]);
    // the card threshold: 13 by default, higher when the host's exact window is wider
    const w = createCopy(s);
    w.n = ROLLOUT_TIE_MIN_CARDS_TO_COME - 1;
    expect(rolloutTieCandidates(cr, w, r, moves, desc, 0, 25, out)).toBe(0);
    w.n = ROLLOUT_TIE_MIN_CARDS_TO_COME;
    expect(rolloutTieCandidates(cr, w, r, moves, desc, 0, 25, out)).toBe(3);
    expect(rolloutTieCandidates(cr, w, r, moves, desc, 0, 25, out, 14)).toBe(0);
    expect(rolloutTieCandidates(cr, w, r, moves.subarray(0, 1), desc, 0, 25, out)).toBe(0);
    // the searcher's threshold follows its window: 13 for production's 12 cards, 14 for a 13-card window (line 3)
    const tie12 = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: TIE }) as unknown as { rolloutBreaker: { minToCome: number } };
    const tie13 = searcher({ ...OPTIMAL_SIM_SEARCH, endgame: { ...OPTIMAL_SIM_SEARCH.endgame!, maxCards: 13 }, rolloutTieBreak: TIE }) as unknown as { rolloutBreaker: { minToCome: number } };
    expect(tie12.rolloutBreaker.minToCome).toBe(13);
    expect(tie13.rolloutBreaker.minToCome).toBe(14);
  });
});

describe('rollout tie-break – the knob', () => {
  it('parses "<rollouts>:<gap>[:<nodes>]" and refuses everything else', () => {
    expect(parseRolloutTieBreak(undefined)).toBeNull();
    expect(parseRolloutTieBreak('')).toBeNull();
    expect(parseRolloutTieBreak('16:40')).toEqual({ rollouts: 16, gap: 40, nodes: ROLLOUT_TIE_DEFAULT_NODES });
    expect(parseRolloutTieBreak('32:100:2000')).toEqual({ rollouts: 32, gap: 100, nodes: 2000 });
    expect(parseRolloutTieBreak('8:12.5:400')).toEqual({ rollouts: 8, gap: 12.5, nodes: 400 });
    for (const bad of ['16', '0:40', '16:-1', '16:40:0', 'a:40', '16:40:2000:1', '1.5:40', '16:x', ':40', '16:']) expect(() => parseRolloutTieBreak(bad), bad).toThrow();
  });

  it('is absent from every production configuration and from benchmark engine `optimal`; the knob changes nothing else', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    for (const cfg of [OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_WORKER_SEARCH, PRODUCTION_SIM_SEARCH, OPTIMAL_SIM_SEARCH, engineSpec('optimal').search!]) expect('rolloutTieBreak' in cfg).toBe(false);
    expect(engineSpec('optimal@rolltie=16:40').search!.rolloutTieBreak).toEqual({ rollouts: 16, gap: 40, nodes: 400 });
    expect(engineSpec('optimal@rolltie=32:100:2000').search!.rolloutTieBreak).toEqual({ rollouts: 32, gap: 100, nodes: 2000 });
    for (const bad of ['optimal@rolltie=', 'optimal@rolltie=16', 'optimal@rolltie=0:40', 'optimal@rolltie=16:40:x']) expect(() => engineSpec(bad), bad).toThrow();
    const { rolloutTieBreak: _t, ...rest } = engineSpec('optimal@rolltie=16:40:400').search!;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(engineSpec('optimal').search!));
    // the named engines are the knob forms
    const norm = (x: object) => JSON.stringify(Object.fromEntries(Object.entries(x).sort()));
    expect(norm(engineSpec('p15tie16').search!)).toBe(norm(engineSpec('optimal@rolltie=16:40:400').search!));
    expect(norm(engineSpec('p15tie32').search!)).toBe(norm(engineSpec('optimal@rolltie=32:100:2000').search!));
    expect(engineSpec('p15tie16').policyRules).toBeUndefined();
    // the searcher refuses a malformed configuration instead of ignoring it
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: 0, gap: 40, nodes: 400 } })).toThrow();
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: 4, gap: -1, nodes: 400 } })).toThrow();
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: 4, gap: 40, nodes: 0.5 } })).toThrow();
  });

  it('the configuration signatures see the knob; an undefined knob is production', () => {
    const off = ponderSignature(model, GAME_RULES, OPTIMAL_WORKER_SEARCH);
    expect(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, rolloutTieBreak: TIE })).not.toBe(off);
    expect(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, rolloutTieBreak: { ...TIE, nodes: 2000 } })).not.toBe(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, rolloutTieBreak: TIE }));
    const cfg: SearchConfig = { ...OPTIMAL_WORKER_SEARCH, rolloutTieBreak: undefined };
    expect(ponderSignature(model, GAME_RULES, cfg)).toBe(off);
    const plain = searcher(OPTIMAL_SIM_SEARCH);
    expect(plain.rolloutTieBreak).toBeNull();
    expect(plain.rolloutPolicy).toBeNull();
  });
});

describe('rollout tie-break – isolation from the main search', () => {
  it('the continuation policy is a separate searcher with the cheap budget, the 8-card endgame and a PRIVATE solver', async () => {
    const cand = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: TIE });
    const policy = cand.rolloutPolicy!;
    expect(policy).toBeInstanceOf(SearchV2);
    expect(policy).not.toBe(cand);
    expect(policy.cfg.nodeBudget).toBe(TIE.nodes);
    expect(policy.cfg.endgame!.maxCards).toBe(ROLLOUT_TIE_ENDGAME_CARDS);
    expect(policy.cfg.rolloutTieBreak).toBeUndefined();
    expect(policy.rolloutPolicy).toBeNull(); // no recursion
    expect('laneRules' in policy.cfg).toBe(false);
    // everything else of the continuation policy is the host configuration (safety rule, extensions, confidence, …)
    const { nodeBudget: _n, endgame: _e, rolloutTieBreak: _t, ...hostRest } = OPTIMAL_SIM_SEARCH as SearchConfig;
    const { nodeBudget: _pn, endgame: _pe, ...policyRest } = policy.cfg;
    expect(JSON.stringify(Object.entries(policyRest).sort())).toBe(JSON.stringify(Object.entries(hostRest).sort()));
    // …i.e. on the optimal-6 reference it IS the phase-13 labeller at the tie-break's node budget, `optimal6@nodes=<nodes>+eg=8`
    const { engineSpec } = await import('../../scripts/engines');
    const norm = (x: object) => JSON.stringify(Object.fromEntries(Object.entries(x).sort()));
    expect(norm(policy.cfg)).toBe(norm(engineSpec(`optimal6@nodes=${TIE.nodes}+eg=${ROLLOUT_TIE_ENDGAME_CARDS}`).search!));
    // the main search keeps the shared solver; the policy's is its own instance
    const shared = endgameSolverFor(cr, 20, 0);
    const solverOf = (s: SearchV2) => (s as unknown as { endgameSolver: unknown }).endgameSolver;
    expect(solverOf(cand)).toBe(shared);
    expect(solverOf(policy)).not.toBe(shared);
    expect(solverOf(policy)).not.toBe(solverOf(searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: TIE }).rolloutPolicy!));
  });

  it('with the knob on, the root VALUES of the main search are production\'s along the candidate\'s own line', { timeout: 600_000 }, () => {
    const prod = searcher(OPTIMAL_SIM_SEARCH);
    const cand = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: CHEAP });
    const buf = new Int32Array(64);
    let compared = 0;
    for (const deckIndex of [3]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (let i = 0; i + 1 + ROLLOUT_TIE_MIN_CARDS_TO_COME <= deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const s = compactFromGame(state, rank, GAME_RULES);
        const k = cand.rootMoveList(s, r, buf);
        if (k > 1) {
          const moves = buf.slice(0, k);
          const a = prod.search(compactFromGame(state, rank, GAME_RULES), r, moves, Infinity);
          // the candidate plays its own line (the tie-break may change the move, never the values of the position)
          const on = cand.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
          const b = cand.search(compactFromGame(state, rank, GAME_RULES), r, moves, Infinity);
          expect(Array.from(b.values), `deck ${deckIndex} card ${i + 1}`).toEqual(Array.from(a.values));
          expect(b.telemetry.depth).toBe(a.telemetry.depth);
          compared++;
          const res = applyCard(state, rank, decode(on), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
          if (!res.ok) throw new Error(res.error.message);
          state = res.state;
        } else {
          const res = applyCard(state, rank, decode(moves1(cand, s, r)), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
          if (!res.ok) throw new Error(res.error.message);
          state = res.state;
        }
      }
    }
    expect(compared).toBeGreaterThan(15);
  });

  it('never changes a decision with 12 or fewer cards still to come – the exact window and its edge belong to the solver', { timeout: 300_000 }, () => {
    // The choice is compared over the SAME root values (pickBest is a pure function of position, card, moves and values):
    // two searchers that share the process-wide solver memo would otherwise disagree for a reason that has nothing to do
    // with the knob – the second one's 40,000-state solve completes on the first one's expansions (v1 #44: production's
    // cold solve stops short, the next searcher's finishes and plays the exact move; the phase-14 gate test has the same
    // exposure and passes only after the tests before it have warmed the memo).
    const prod = searcher(SIM_NO_IDLE);
    const cand = searcher({ ...SIM_NO_IDLE, rolloutTieBreak: TIE });
    const before = { ...ROLLOUT_TIE_COUNTERS };
    const buf = new Int32Array(64);
    let compared = 0;
    let exactCompared = 0;
    for (const v of [1, 2, 3, 4, 5]) {
      const fx = fixture(v);
      for (let card = 40; card <= 52; card++) {
        if (fx.moves.length < card) break;
        const { state, rank } = hisPosition(v, card);
        if (state.gameOver) break;
        const s = compactFromGame(state, rank, GAME_RULES);
        expect(s.n).toBeLessThanOrEqual(12);
        const r = rankIndex(rank);
        const k = prod.rootMoveList(s, r, buf);
        if (k <= 1) continue;
        const moves = buf.slice(0, k);
        // (1) the search's values (what decides when the solver does not finish)
        const values = prod.search(compactFromGame(state, rank, GAME_RULES), r, moves, Infinity).values;
        const a = prod.pickBest(s, r, moves, values);
        const b = cand.pickBest(s, r, moves, values);
        expect(label(moves[b]!), `v${v} #${card} (${rank}, ${s.n} to come)`).toBe(label(moves[a]!));
        expect(cand.lastRolloutTieBreak).toBeNull();
        compared++;
        // (2) the exact solver's values where the solve is cheap (≤ 8 cards to come, unbounded)
        if (s.n <= 8) {
          const exact = prod.solveEndgame(s, r, moves, Infinity, Infinity);
          expect(exact).not.toBeNull();
          expect(cand.pickBest(s, r, moves, exact!)).toBe(prod.pickBest(s, r, moves, exact!));
          expect(cand.lastRolloutTieBreak).toBeNull();
          exactCompared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(30);
    expect(exactCompared).toBeGreaterThan(15);
    expect(ROLLOUT_TIE_COUNTERS.pastGate).toBe(before.pastGate);
    expect(ROLLOUT_TIE_COUNTERS.tried).toBe(before.tried);
    expect(ROLLOUT_TIE_COUNTERS.playouts).toBe(before.playouts);
  });
});

/** The one legal move of a single-move root (the searcher's own list). */
function moves1(s: SearchV2, st: ReturnType<typeof compactFromGame>, r: number): number {
  const buf = new Int32Array(64);
  s.rootMoveList(st, r, buf);
  return buf[0]!;
}

describe('rollout tie-break – what it does', () => {
  it('fires on fresh mid-game positions, is deterministic across searchers, keeps within the gap and never chooses a bust', { timeout: 600_000 }, () => {
    const a = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: CHEAP });
    const b = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: CHEAP });
    const buf = new Int32Array(64);
    let tried = 0;
    let changed = 0;
    for (const deckIndex of [0, 1]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (let i = 0; i + 1 + ROLLOUT_TIE_MIN_CARDS_TO_COME <= deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const s = compactFromGame(state, rank, GAME_RULES);
        const k = a.rootMoveList(s, r, buf);
        const moves = buf.slice(0, k);
        const ma = a.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        const ra = a.lastRolloutTieBreak;
        if (ra) {
          // a second, fresh searcher on the same position: the same continuations, the same means, the same move
          const mb = b.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
          expect(mb).toBe(ma);
          expect(b.lastRolloutTieBreak).toEqual(ra);
          tried++;
          expect(ra.seed).toBe(rolloutSeed(s, r, cr.nr));
          expect(ra.candidates.length).toBeGreaterThanOrEqual(2);
          expect(ra.candidates.length).toBeLessThanOrEqual(ROLLOUT_TIE_MAX_CANDIDATES);
          expect(ra.candidates).toContain(ra.pick);
          expect(ra.candidates).toContain(ra.chosen);
          expect(moves[ra.chosen]).toBe(ma);
          expect(ra.means.length).toBe(ra.candidates.length);
          // the chosen candidate has the highest mean; an exact tie keeps the pick
          const best = Math.max(...ra.means);
          expect(ra.means[ra.candidates.indexOf(ra.chosen)]).toBe(best);
          if (ra.chosen !== ra.pick) {
            changed++;
            expect(ra.means[ra.candidates.indexOf(ra.chosen)]).toBeGreaterThan(ra.means[ra.candidates.indexOf(ra.pick)]!);
          }
          // candidates are within the gap of the best non-busting root value (checked against a fresh search)
          const vals = a.search(compactFromGame(state, rank, GAME_RULES), r, moves, Infinity).values;
          let top = -Infinity;
          for (let j = 0; j < k; j++) {
            const busts = (cr.table.flags[(moveHold(moves[j]!) === moveTarget(moves[j]!) ? 0 : s.cols[moveTarget(moves[j]!)]!) * RANK_STRIDE + r]! & F_BUST) !== 0;
            if (!busts && vals[j]! > top) top = vals[j]!;
          }
          for (const c of ra.candidates) if (c !== ra.pick) expect(top - vals[c]!).toBeLessThanOrEqual(CHEAP.gap);
          // never a busting move
          expect(cr.table.flags[(moveHold(ma) === moveTarget(ma) ? 0 : s.cols[moveTarget(ma)]!) * RANK_STRIDE + r]! & F_BUST).toBe(0);
        }
        const res = applyCard(state, rank, decode(ma), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
        if (!res.ok) throw new Error(`deck ${deckIndex} card ${i + 1}: ${res.error.message}`);
        state = res.state;
      }
    }
    expect(tried).toBeGreaterThan(3); // deterministic: the tie-break runs on these two TRAIN decks
    expect(changed).toBeGreaterThan(0); // …and overturns at least one pick
  });

  it('the seed is a function of the position and the card only', () => {
    const { state, rank } = hisPosition(3, 21);
    const s1 = compactFromGame(state, rank, GAME_RULES);
    const s2 = compactFromGame(state, rank, GAME_RULES);
    const r = rankIndex(rank);
    expect(rolloutSeed(s1, r, cr.nr)).toBe(rolloutSeed(s2, r, cr.nr));
    expect(rolloutSeed(s1, (r + 1) % cr.nr, cr.nr)).not.toBe(rolloutSeed(s1, r, cr.nr));
    s2.streak++;
    expect(rolloutSeed(s2, r, cr.nr)).not.toBe(rolloutSeed(s1, r, cr.nr));
  });

  it('the pre-search consumer (live path, knob on) plays the simulation\'s move on fresh positions', { timeout: 600_000 }, () => {
    const sim = searcher({ ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: CHEAP });
    // the app's worker knows nothing of the knob: it delivers values, the consumer's pickBest runs the tie-break
    const worker = searcher(OPTIMAL_WORKER_SEARCH);
    const live = { ...OPTIMAL_LIVE_SEARCH, rolloutTieBreak: CHEAP };
    let checked = 0;
    let fired = 0;
    for (const deckIndex of [5, 6]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (let i = 0; i + 1 + ROLLOUT_TIE_MIN_CARDS_TO_COME <= deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const on = sim.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        const simResult = sim.lastRolloutTieBreak;
        if (i % 2 === 1) {
          const step = [...ponderSteps(worker, compactFromGame(state, null, GAME_RULES))].find((st) => st.rank === r);
          if (step) {
            const rec = recommendMoveV2(state, rank, { model, search: live, precomputed: step.precomputed, timeBudgetMs: 0 });
            expect(rec.search?.source).toBe('ponder');
            expect(labelOf(rec.move), `deck ${deckIndex} card ${i + 1} (${rank})`).toBe(label(on));
            expect(labelOf(rec.alternatives[0]!.move)).toBe(label(on));
            checked++;
            if (simResult) fired++;
          }
        }
        const res = applyCard(state, rank, decode(on), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
        if (!res.ok) throw new Error(`deck ${deckIndex} card ${i + 1}: ${res.error.message}`);
        state = res.state;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(20);
    expect(fired).toBeGreaterThan(0);
  });

  it('runSimulation reports the tie-breaks of its own run as a difference; a production run reports none; merges add', { timeout: 600_000 }, async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const base = { games: 2, seed: DECK_SETS.TRAIN.seed, startIndex: 0, rules: GAME_RULES };
    const tie = engineSpec('optimal@rolltie=2:100:200');
    const before = engineCounterSnapshot();
    const withTie = runSimulation({ ...base, ...tie, search: { ...tie.search!, endgame: ENDGAME_NO_IDLE } });
    const after = engineCounterSnapshot();
    expect(withTie.counters).toBeDefined();
    for (const k of Object.keys(after)) expect(withTie.counters![k], k).toBe(after[k]! - before[k]!);
    expect(withTie.counters!.rollTried).toBeGreaterThan(0);
    expect(withTie.counters!.rollPlayouts).toBeGreaterThanOrEqual(withTie.counters!.rollTried! * 2 * 2);
    expect(withTie.counters!.rollPastGate).toBeGreaterThanOrEqual(withTie.counters!.rollTried!);
    expect(Object.keys(rolloutTieCounterSnapshot()).every((k) => k in withTie.counters!)).toBe(true);
    const prod = engineSpec('optimal');
    const plain = runSimulation({ ...base, ...prod, search: { ...prod.search!, endgame: ENDGAME_NO_IDLE } });
    expect(plain.counters).toBeUndefined();
    expect(engineCounterSnapshot()).toEqual(after); // production never touched a counter
    const merged = mergeAccumulators([withTie, plain, withTie]);
    for (const k of Object.keys(withTie.counters!)) expect(merged.counters![k], k).toBe(2 * withTie.counters![k]!);
  });
});
