/**
 * PHASE 14 – one safety policy everywhere, the streak planner, the target-aware endgame.
 *
 *  · the SAFE-ONLY and TARGET-AWARE exact endgame solvers equal an independent brute force (every card order, every
 *    legal move, the canonical transition compactApply, no memo, no symmetry) on random positions;
 *  · the [5,6] / [2,2,3,4] flexible-finisher case, verified for EVERY following rank with the canonical transition;
 *  · thirteen tens: no bust-free line exists (exhaustive over every move sequence), and the engine only busts when
 *    every legal action busts (a locally forced bust);
 *  · safety through every recommendation path: live recommendation, stale / foreign pre-computed values, the
 *    simulation chooser (production and control), and the exact endgame;
 *  · the policy only sees the visible state: two decks with the same prefix and different hidden suffixes produce the
 *    same decisions over the prefix;
 *  · union coverage never double-counts a rank; count conservation and depleted ranks.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES } from '../config/gameRules';
import { OPTIMAL_ENGINE, optimalModel } from '../config/optimalEngine';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { makeEvalContext } from '../engine/boardEvaluator';
import { createRng, deriveSeed, shuffledDeckIndices } from '../engine/cards';
import { columnToCode, F_BUST, RANK_STRIDE } from '../engine/columnTable';
import { compactApply, compactFromGame, copyCompact, createCompactState, encodeMove, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from '../engine/compactGame';
import { EndgameSolver } from '../engine/endgameSolver';
import { makeChooser, resetCompactForNewGame, simulateGame } from '../engine/simulator';
import { bestLaneFor, coverage, exactStreakValue, scoringChoices } from '../engine/streakPlanner';
import { createSearchV2, FROZEN_OPTIMAL7_SIM_SEARCH, OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_SIM_SEARCH, PRODUCTION_SAFETY, SAFE_CONTROL_SIM_SEARCH, SAFE_EVERYWHERE } from '../engine/strategyEngineV2';
import { recommendMoveV2 } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { applyCard, createInitialState } from '../engine/gameEngine';
import type { Rank } from '../types/game';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const cr = getCompactRules(GAME_RULES);
const T = cr.table;
const TEN = 9; // rank identity of the ten-value card (cards.TEN)

/** Independent brute force: expected FUTURE utility (points, + bonus if the final score reaches the target). */
function brute(s: CompactState, cr: CompactRules, safeOnly: boolean, target: number, bonus: number): number {
  if (s.n <= 0) return 0;
  const n = s.n;
  let sum = 0;
  const buf = new Int32Array(64);
  for (let r = 0; r < NR; r++) {
    const c = s.deck[r]!;
    if (c === 0) continue;
    s.deck[r] = c - 1;
    s.n = n - 1;
    const k = enumerateMoves(s, r, 1, cr, buf);
    const moves = Array.from(buf.subarray(0, k));
    sum += c * bestOf(s, r, moves, cr, safeOnly, target, bonus);
    s.deck[r] = c;
    s.n = n;
  }
  return sum / n;
}

function moveValue(s: CompactState, r: number, m: number, cr: CompactRules, safeOnly: boolean, target: number, bonus: number): { v: number; bust: boolean } {
  const snap = createCompactState(s.cols.length);
  copyCompact(s, snap);
  const gained = compactApply(s, r, moveHold(m), moveTarget(m), cr);
  const bust = STEP.bust;
  const over = STEP.gameOver;
  let v = gained;
  if (over) v += bonus > 0 && s.score >= target ? bonus : 0;
  else v += brute(s, cr, safeOnly, target, bonus);
  copyCompact(snap, s);
  return { v, bust };
}

function bestOf(s: CompactState, r: number, moves: number[], cr: CompactRules, safeOnly: boolean, target: number, bonus: number): number {
  const vals = moves.map((m) => moveValue(s, r, m, cr, safeOnly, target, bonus));
  const pool = safeOnly && vals.some((x) => !x.bust) ? vals.filter((x) => !x.bust) : vals;
  return Math.max(...pool.map((x) => x.v));
}

/** A random (not necessarily reachable) position with `k` cards still to come, the first of which is `r`. */
function randomPosition(rng: () => number, k: number): { s: CompactState; r: number } {
  const codes = [0, 0, ...T.reachable.filter((c) => T.count[c]! <= 4)];
  const s = createCompactState(4);
  for (let c = 0; c < 4; c++) s.cols[c] = codes[Math.floor(rng() * codes.length)]!;
  const pool: number[] = [];
  for (let r = 0; r < NR; r++) for (let i = 0; i < GAME_RULES.deckComposition[r]!; i++) pool.push(r);
  for (let i = 0; i < k; i++) {
    const j = Math.floor(rng() * pool.length);
    s.deck[pool[j]!]!++;
    pool.splice(j, 1);
  }
  s.holds = Math.floor(rng() * 2); // 0 or 1: busts are only ever forced without a STAY
  s.holdsUsed = GAME_RULES.maxHolds - s.holds;
  s.busts = Math.floor(rng() * cr.maxLives);
  s.streak = Math.floor(rng() * 4);
  s.score = 7000 + Math.floor(rng() * 40) * 50;
  let r = 0;
  do r = Math.floor(rng() * NR);
  while (s.deck[r] === 0);
  s.deck[r]!--;
  s.n = k - 1;
  return { s, r };
}

/** Lane code from card VALUES (1 = ace, 10 = a ten-valued card). */
function lane(...values: number[]): number {
  return columnToCode(values.map((v) => (v === 1 ? 'A' : v === 10 ? 'T' : String(v))) as Rank[]);
}

describe('exact endgame solver: safe-only and target-aware modes = brute force', () => {
  const cases: [string, boolean, number][] = [
    ['safe-only', true, 0],
    ['target-aware (bonus 1,000)', false, 1000],
    ['safe-only + target-aware (bonus 3,000)', true, 3000],
  ];
  for (const [name, safeOnly, bonus] of cases) {
    it(`${name}: 4-card positions`, () => {
      const solver = new EndgameSolver(cr, { memoSizeLog2: 16, safeOnly, target: 9000, targetBonus: bonus });
      const rng = createRng(1401 + bonus);
      const buf = new Int32Array(64);
      let bustRoots = 0;
      for (let t = 0; t < 60; t++) {
        const { s, r } = randomPosition(rng, 4);
        const k = enumerateMoves(s, r, 1, cr, buf);
        const moves = buf.subarray(0, k);
        const res = solver.solve(s, r, moves);
        expect(res.telemetry.complete).toBe(true);
        for (let i = 0; i < k; i++) {
          const ref = moveValue(s, r, moves[i]!, cr, safeOnly, 9000, bonus).v;
          if (Math.abs(res.values[i]! - ref) > 1e-6) throw new Error(`${name}: cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} r=${r} move=${moves[i]} solver ${res.values[i]} vs brute ${ref}`);
        }
        if (Array.from(moves).some((m) => T.flags[(moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!) * RANK_STRIDE + r]! & F_BUST)) bustRoots++;
      }
      expect(bustRoots).toBeGreaterThan(5); // the sample really contains positions where a bust is on offer
    }, 240_000);
  }

  it('safe-only differs from the unrestricted solver where a deliberate bust would pay', () => {
    // Find a position where the unrestricted solver prefers a line through a later deliberate bust.
    const open = new EndgameSolver(cr, { memoSizeLog2: 16 });
    const safe = new EndgameSolver(cr, { memoSizeLog2: 16, safeOnly: true });
    const rng = createRng(1499);
    const buf = new Int32Array(64);
    let differ = 0;
    for (let t = 0; t < 200 && differ === 0; t++) {
      const { s, r } = randomPosition(rng, 5);
      const k = enumerateMoves(s, r, 1, cr, buf);
      const a = open.solve(s, r, buf.subarray(0, k)).values;
      const b = safe.solve(s, r, buf.subarray(0, k)).values;
      for (let i = 0; i < k; i++) {
        expect(b[i]!).toBeLessThanOrEqual(a[i]! + 1e-9); // a restricted policy can never be worth more
        if (a[i]! - b[i]! > 1e-6) differ++;
      }
    }
    expect(differ).toBeGreaterThan(0);
  });
});

describe('streak planner: the [5,6] / [2,2,3,4] flexible-finisher case', () => {
  // streak 2; C1 = [5,6]; C2 = [2,2,3,4]; C3, C4 empty; the current card is a ten.
  const make = (): CompactState => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    s.cols[0] = lane(5, 6);
    s.cols[1] = lane(2, 2, 3, 4);
    s.streak = 2;
    // the visible cards leave the deck: 5, 6, 2, 2, 3, 4 on the board, the ten in hand
    for (const r of [4, 5, 1, 1, 2, 3, TEN]) s.deck[r]!--;
    s.n = 52 - 7;
    return s;
  };

  it('scoring C1 pays 900 now, C2 pays 1,500 now', () => {
    const a = make();
    expect(compactApply(a, TEN, -1, 0, cr)).toBe(900);
    const b = make();
    expect(compactApply(b, TEN, -1, 1, cr)).toBe(1500);
  });

  it('for EVERY following rank: C1 first ≥ C2 first over the two cards (2,700 vs 1,500 on a non-ten, 2,900 each on a ten)', () => {
    for (let r2 = 0; r2 < NR; r2++) {
      const total = (first: number): number => {
        const s = make();
        let pts = compactApply(s, TEN, -1, first, cr);
        s.deck[r2]!--;
        s.n--;
        // best scoring follow-up with the canonical transition (0 when the card clears nowhere)
        let best = 0;
        for (let t = 0; t < 4; t++) {
          const w = createCompactState(4);
          copyCompact(s, w);
          const g = compactApply(w, r2, -1, t, cr);
          if (STEP.scored && g > best) best = g;
        }
        return (pts += best);
      };
      const c1 = total(0);
      const c2 = total(1);
      if (r2 === TEN) {
        expect(c1).toBe(2900);
        expect(c2).toBe(2900);
      } else {
        expect(c1).toBe(2700);
        expect(c2).toBe(1500);
      }
    }
  });

  it('the choice-aware planner keeps the flexible finisher (plays the ten on C1); "highest payout now" would not', () => {
    const s = make();
    const ch = scoringChoices(s.cols, s.deck, s.n, s.streak, TEN, cr);
    const c1 = ch.find((c) => c.lane === 0)!;
    const c2 = ch.find((c) => c.lane === 1)!;
    expect(c2.now).toBeGreaterThan(c1.now);
    expect(c1.value).toBeGreaterThan(c2.value);
    expect(bestLaneFor(s.cols, s.deck, s.n, s.streak, TEN, cr)).toBe(0);
    // exact two-card expectation after C1: 900 + (every next card clears C2 for 800/1,000 + 1,000 streak bonus)
    const tens = s.deck[TEN]!;
    const expectC1 = 900 + ((s.n - tens) * 1800 + tens * 2000) / s.n;
    expect(c1.value).toBeCloseTo(expectC1, 9); // the streak ends after the 4th clear (both remaining lanes empty)
  });

  it('the run never exceeds four consecutive clears and never uses an unrevealed order', () => {
    const s = make();
    const full = exactStreakValue(s.cols, s.deck, s.n, 0, cr, 4);
    const capped = exactStreakValue(s.cols, s.deck, s.n, 0, cr, 99);
    expect(capped).toBe(full);
    // equivalent lanes: a duplicate of C1 in lane 3 is the same option set (value can only change via extra coverage)
    const t = createCompactState(4);
    copyCompact(s, t);
    t.cols[2] = lane(5, 6);
    const perm = createCompactState(4);
    copyCompact(t, perm);
    [perm.cols[0], perm.cols[2]] = [perm.cols[2]!, perm.cols[0]!];
    expect(exactStreakValue(perm.cols, perm.deck, perm.n, 2, cr)).toBeCloseTo(exactStreakValue(t.cols, t.deck, t.n, 2, cr), 9);
  });
});

describe('coverage: union, not the sum of per-lane chances', () => {
  it('two lanes waiting for the same rank count that rank once', () => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    s.cols[0] = lane(10, 5); // needs a 6
    s.cols[1] = lane(9, 6); // needs a 6
    for (const r of [TEN, 4, 8, 5]) s.deck[r]!--;
    s.n = 48;
    const c = coverage(s.cols, s.deck, s.n, cr);
    expect(c.pFire).toBeCloseTo(3 / 48, 12);
    expect(c.laneSum).toBeCloseTo(6 / 48, 12);
  });
  it('a depleted rank contributes nothing, and counts are conserved', () => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    s.cols[0] = lane(5, 6); // needs a ten
    s.deck[TEN] = 0;
    s.n = Array.from(s.deck).reduce((a, b) => a + b, 0) - 2;
    s.deck[4]!--;
    s.deck[5]!--;
    expect(coverage(s.cols, s.deck, s.n, cr).pFire).toBe(0);
    expect(exactStreakValue(s.cols, s.deck, s.n, 0, cr)).toBe(0);
    expect(Array.from(s.deck).reduce((a, b) => a + b, 0)).toBe(s.n);
  });
});

describe('thirteen tens: no bust-free line exists', () => {
  // Every move sequence for 13 consecutive tens (4 lanes, 2 STAYs): exhaustive search for a line without a bust.
  function bustFree(s: CompactState, left: number): boolean {
    if (left === 0) return true;
    const buf = new Int32Array(64);
    const k = enumerateMoves(s, TEN, 1, cr, buf);
    for (let i = 0; i < k; i++) {
      const w = createCompactState(4);
      copyCompact(s, w);
      w.deck[TEN]!--;
      w.n--;
      compactApply(w, TEN, moveHold(buf[i]!), moveTarget(buf[i]!), cr);
      if (!STEP.bust && bustFree(w, left - 1)) return true;
    }
    return false;
  }
  it('12 tens can be absorbed without a bust, 13 cannot', () => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    expect(bustFree(s, 12)).toBe(true);
    expect(bustFree(s, 13)).toBe(false);
  });

  it('the production policy (safe everywhere) busts only when every legal action busts – the 13th ten', () => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const choose = makeChooser('value-search', ctx, 2, undefined, optimalModel(), OPTIMAL_SIM_SEARCH);
    const order = new Uint8Array(52);
    let i = 0;
    for (let k = 0; k < 13; k++) order[i++] = TEN;
    for (let r = 0; r < NR - 1; r++) for (let k = 0; k < 4; k++) order[i++] = r;
    for (let k = 0; k < 3; k++) order[i++] = TEN;
    const bustsAt: number[] = [];
    const g = simulateGame(order, (s, r) => {
      const m = choose(s, r);
      const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
      if (T.flags[code * RANK_STRIDE + r]! & F_BUST) {
        // locally forced: no STAY left and every lane busts on this card
        expect(s.holds).toBe(0);
        for (let c = 0; c < 4; c++) expect(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST).toBeTruthy();
        bustsAt.push(52 - s.n);
      }
      return m;
    }, ctx);
    expect(bustsAt[0]).toBe(13);
    expect(g.busts).toBeGreaterThanOrEqual(1);
  });
});

describe('one safety policy on every path', () => {
  const vm = loadValueModel(optimalModel());
  it('every production configuration carries the same safety policy (root, tree, tie-break, exact endgame)', () => {
    for (const cfg of [OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_SIM_SEARCH, SAFE_CONTROL_SIM_SEARCH]) {
      expect(cfg.safetyFilter).toBe(true);
      expect(cfg.innerSafeMoves).toBe(true);
      expect(cfg.safetyTieBreak).toBe(true);
      expect(cfg.endgameSafeOnly ?? cfg.innerSafeMoves).toBe(true);
    }
    expect(PRODUCTION_SAFETY).toBe(SAFE_EVERYWHERE);
    expect(FROZEN_OPTIMAL7_SIM_SEARCH.safetyFilter).toBe(false);
    expect(OPTIMAL_ENGINE.id).toBe('optimal-8');
    // the promoted objective: target-aware exact endgame in the live and simulated production search
    expect(OPTIMAL_LIVE_SEARCH.endgameTarget).toEqual({ score: 9000, bonus: 1500 });
    expect(OPTIMAL_SIM_SEARCH.endgameTarget).toEqual({ score: 9000, bonus: 1500 });
  });

  it('simulation chooser: no avoidable immediate bust on 12 full games (production configuration)', () => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const choose = makeChooser('value-search', ctx, 2, undefined, optimalModel(), OPTIMAL_SIM_SEARCH);
    let avoidable = 0;
    let decisions = 0;
    for (let g = 0; g < 12; g++) {
      const order = shuffledDeckIndices(createRng(deriveSeed(0x51ab, g)));
      const s0 = createCompactState(4);
      simulateGame(order, (s, r) => {
        const m = choose(s, r);
        decisions++;
        const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
        if (T.flags[code * RANK_STRIDE + r]! & F_BUST) {
          // a bust is only allowed when no plain play is safe and no STAY is left
          let safe = s.holds > 0;
          for (let c = 0; c < 4; c++) if (!(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) safe = true;
          if (safe) avoidable++;
        }
        return m;
      }, ctx, s0);
    }
    expect(decisions).toBeGreaterThan(400);
    expect(avoidable).toBe(0);
  }, 300_000);

  it('live recommendation ignores pre-computed values that would pick a bust (stale / foreign worker answer)', () => {
    // a position where one lane busts on a ten and a safe lane exists
    let state = createInitialState(GAME_RULES);
    for (const c of ['T', '9', 'T', '8'] as Rank[]) {
      const rec = recommendMoveV2(state, c, { model: optimalModel(), search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: 5 });
      const res = applyCard(state, c, rec.move as never, {}, GAME_RULES);
      if (!res.ok) throw new Error(res.error.message);
      state = res.state;
    }
    const s = compactFromGame(state, null, GAME_RULES);
    const bustingLane = [0, 1, 2, 3].find((c) => T.flags[s.cols[c]! * RANK_STRIDE + TEN]! & F_BUST);
    if (bustingLane === undefined) return; // board shape differs – nothing to attack
    // a forged pre-search that lists EVERY move (incl. the bust) and values the bust highest
    const all: number[] = [];
    for (let c = 0; c < 4; c++) all.push(encodeMove(-1, c));
    const forged = { moves: all, values: all.map((m) => (moveTarget(m) === bustingLane ? 1e6 : 0)), depth: 3, nodes: 1, timeMs: 0 };
    const rec = recommendMoveV2(state, 'T', { model: optimalModel(), search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: 5, precomputed: forged });
    const tgt = rec.move.column;
    expect(tgt).not.toBe(bustingLane);
  });

  it('the exact endgame root never recommends a bust while a safe action exists (production search)', () => {
    const search = createSearchV2(vm, cr, OPTIMAL_SIM_SEARCH);
    const rng = createRng(1414);
    for (let t = 0; t < 40; t++) {
      const { s, r } = randomPosition(rng, 6);
      s.holds = 0;
      s.holdsUsed = 2;
      const m = search.chooseForSimulation(s, r);
      const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
      const busts = (T.flags[code * RANK_STRIDE + r]! & F_BUST) !== 0;
      let safeExists = false;
      for (let c = 0; c < 4; c++) if (!(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) safeExists = true;
      if (safeExists) expect(busts).toBe(false);
    }
  });
});

describe('the policy only sees the visible state', () => {
  it('same prefix, different hidden suffix → identical decisions over the prefix', () => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    for (let g = 0; g < 2; g++) {
      const a = shuffledDeckIndices(createRng(deriveSeed(0x5eed, g)));
      const b = Uint8Array.from(a);
      // shuffle the last 30 cards of b differently
      const rng = createRng(deriveSeed(0xbeef, g));
      for (let i = b.length - 1; i > 22; i--) {
        const j = 22 + Math.floor(rng() * (i - 21));
        [b[i], b[j]] = [b[j]!, b[i]!];
      }
      const run = (order: Uint8Array): number[] => {
        const choose = makeChooser('value-search', ctx, 2, undefined, optimalModel(), OPTIMAL_SIM_SEARCH);
        const moves: number[] = [];
        simulateGame(order, choose, ctx, undefined, (_r, m) => moves.push(m));
        return moves.slice(0, 22);
      };
      expect(run(b)).toEqual(run(a));
    }
  }, 300_000);
});

