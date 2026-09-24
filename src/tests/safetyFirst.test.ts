/**
 * PHASE 6: the corrected 4th-clear bonus (proved by the recorded 11,000 game) and the safety-first objective.
 *
 *  · the exact human replay (deck conservation, every checkpoint, 11,000 – and 10,500 under the old belief);
 *  · corrected streak rewards and reset; the five-card-21 award; STAY and Perfect;
 *  · the safety rule (no avoidable immediate bust) in the search, the simulator accounting and the fallback;
 *  · the penalised exact endgame solver against brute force; objective/rules in every cache key;
 *  · no future-card leakage for the safety-first chooser.
 */
import { describe, expect, it } from 'vitest';
import type { CandidateEvaluation, Recommendation } from '../types/game';
import { GAME_RULES, HISTORICAL_PHASE5_RULES, LONGEST_VERIFIED_STREAK, RULE_ASSUMPTIONS, rulesVersion, streakLabel, streakTableBonus } from '../config/gameRules';
import { createRng, deriveSeed, shuffledDeckIndices } from '../engine/cards';
import { columnToCode, NUM_RANKS } from '../engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from '../engine/compactGame';
import { EndgameSolver, endgameSolverFor } from '../engine/endgameSolver';
import { enforceNoAvoidableBust } from '../engine/optimalRecommender';
import { ponderSignature } from '../engine/ponderCore';
import { makeEvalContext } from '../engine/boardEvaluator';
import { makeChooser, resetCompactForNewGame, simulateGame } from '../engine/simulator';
import { createSearchV2, DEFAULT_SIM_SEARCH, NO_AVOIDABLE_BUST, OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, type SearchConfig } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { STRATEGY_MODELS } from '../strategies/index';
import { loadHumanFixture, parseToken, replayHuman, validateDeck } from '../../scripts/humanReplay';
import { referenceValues } from './endgameReference';
import { cards } from './testUtils';

const cr = getCompactRules(GAME_RULES);
const model = STRATEGY_MODELS['streak-full-v2']!;
/** The frozen phase-6 candidate's objective with small budgets (the code path is the production one). */
const SF_TEST: SearchConfig = { ...DEFAULT_SIM_SEARCH, nodeBudget: 600, bustPenalty: 3000, safetyLeaf: true, safetyFilter: true, tieEpsilon: 1, endgame: { maxCards: 6, maxExpanded: 200_000, ponderExpanded: 0 } };
/** The no-avoidable-bust policy (`p4safe`, production until 2026-09-21, research since) with small budgets. */
const SAFE_TEST: SearchConfig = { ...OPTIMAL_PONDER_SEARCH, ...NO_AVOIDABLE_BUST, nodeBudget: 600, endgame: { maxCards: 6, maxExpanded: 200_000, ponderExpanded: 0 } };
/** The PRODUCTION Optimal configuration (optimal-4: expected score, no bust filter) with small budgets. */
const PROD_TEST: SearchConfig = { ...OPTIMAL_PONDER_SEARCH, nodeBudget: 600, endgame: { maxCards: 6, maxExpanded: 200_000, ponderExpanded: 0 } };

const code = (s: string) => columnToCode(cards(s));

describe('the recorded 11,000 game', () => {
  const fx = loadHumanFixture();
  const parsed = fx.tokens.map(parseToken);

  it('is one complete standard deck: 52 distinct cards', () => {
    expect(validateDeck(parsed)).toEqual([]);
    expect(parsed.filter((c) => c.rank === 'T')).toHaveLength(16);
  });

  it('replays to exactly 11,000 with every checkpoint, one STAY, no bust, Perfect', () => {
    const states = replayHuman(fx, GAME_RULES);
    for (const [card, pts] of Object.entries(fx.checkpointsBeforePerfect)) {
      const i = Number(card) - 1;
      const st = states[i]!;
      const perfect = i === 51 ? st.actionHistory[st.actionHistory.length - 1]!.events.filter((e) => e.type === 'PERFECT_BONUS').reduce((a, e) => a + (e.type === 'PERFECT_BONUS' ? e.points : 0), 0) : 0;
      expect(st.currentScore - perfect).toBe(pts);
    }
    const last = states[51]!;
    expect(last.currentScore).toBe(11_000);
    expect(last.bustsUsed).toBe(0);
    expect(last.holdsUsed).toBe(1);
    expect(last.perfectRunStillPossible).toBe(true);
    expect(last.cardsProcessed).toBe(52);
    // the final board: K + 4 in column 1, three empty columns (a Perfect result needs no empty board)
    expect(last.columns.map((c) => c.length)).toEqual([2, 0, 0, 0]);
  });

  it('the same moves score 10,500 under the old belief (4th clear +500): an accounting difference only', () => {
    expect(replayHuman(fx, HISTORICAL_PHASE5_RULES)[51]!.currentScore).toBe(10_500);
  });

  it('the five-card 21 pays 1,000 + its streak bonus (no extra 400), the last four clears 400 / 650 / 900 / 1,400', () => {
    const states = replayHuman(fx, GAME_RULES);
    const scoreEvent = (i: number) => states[i]!.actionHistory[states[i]!.actionHistory.length - 1]!.events.find((e) => e.type === 'SCORE');
    const five = scoreEvent(25); // card 26: 7D completes 2C A 2D 9C 7D in column 2
    expect(five && five.type === 'SCORE' && five.points).toBe(1000);
    expect(five && five.type === 'SCORE' && five.streakBonus).toBe(250);
    expect(five && five.type === 'SCORE' && five.scores).toEqual(['FIVE_CARD_21']);
    const run = [46, 47, 48, 49].map((i) => scoreEvent(i));
    expect(run.map((e) => (e && e.type === 'SCORE' ? e.points + e.streakBonus : -1))).toEqual([400, 650, 900, 1400]);
    expect(states[50]!.currentStreak).toBe(0); // KD scores nothing: the streak resets
  });
});

describe('corrected streak rewards', () => {
  it('4th consecutive clear +1,000 ("CRAZY RUN"); the rule is labelled OBSERVED', () => {
    expect(GAME_RULES.streakBonusTable).toEqual([0, 250, 500, 1000]);
    expect([1, 2, 3, 4].map((k) => streakTableBonus(k, GAME_RULES.streakBonusTable, GAME_RULES.streakBeyondTable))).toEqual([0, 250, 500, 1000]);
    expect(streakLabel(4)).toBe('CRAZY RUN');
    expect(LONGEST_VERIFIED_STREAK).toBe(4);
    expect(RULE_ASSUMPTIONS.find((a) => a.id === 'streak-formula')!.evidence).toBe('OBSERVED');
    expect(RULE_ASSUMPTIONS.find((a) => a.id === 'hold-scoring')!.evidence).toBe('OBSERVED');
    expect(rulesVersion(GAME_RULES)).not.toBe(rulesVersion(HISTORICAL_PHASE5_RULES));
  });

  it('compact model: the 4th clear in a row pays 400 + 1,000, a non-scoring card resets the streak', () => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    // three clears already in a row (their lanes are empty now), one armed lane left
    s.cols.set([code('T,8'), 0, 0, 0]);
    s.streak = 3;
    s.deck[2]!--;
    s.n--;
    expect(compactApply(s, 2, -1, 0, cr)).toBe(1400); // a 3 on the 18: 4th clear = 400 + 1,000
    expect(s.streak).toBe(4);
    s.deck[3]!--;
    s.n--;
    compactApply(s, 3, -1, 0, cr); // a 4 on an empty lane cannot score
    expect(STEP.scored).toBe(false);
    expect(s.streak).toBe(0);
  });
});

describe('safety rule: no avoidable immediate bust', () => {
  const vm = loadValueModel(model);
  const sf = createSearchV2(vm, cr, SF_TEST);
  const p4 = createSearchV2(vm, cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: 600 });
  const board = (cols: string[], holds: number, rank: number): CompactState => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    cols.forEach((c, i) => {
      s.cols[i] = code(c);
      for (const card of cards(c)) s.deck[['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'].indexOf(card)]!--;
    });
    s.n = s.deck.reduce((a, b) => a + b, 0);
    s.holds = holds;
    s.holdsUsed = 2 - holds;
    s.deck[rank]!--;
    s.n--;
    return s;
  };
  const busts = (s: CompactState, r: number, m: number) => (cr.table.flags[(moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!) * NUM_RANKS + r]! & 1) !== 0;

  it('with a STAY left, every busting play is removed from the root moves (only STAY-then-play remains)', () => {
    const s = board(['T,T', 'T,9', 'T,8', '9,8'], 1, 4); // a 5 busts every lane
    const buf = new Int32Array(64);
    const k = sf.rootMoveList(s, 4, buf);
    expect(k).toBeGreaterThan(0);
    for (let i = 0; i < k; i++) expect(busts(s, 4, buf[i]!)).toBe(false);
    // the phase-4 search keeps them (its objective may prefer a bust)
    const k4 = p4.rootMoveList(s, 4, buf);
    expect(Array.from(buf.subarray(0, k4)).some((m) => busts(s, 4, m))).toBe(true);
    expect(busts(s, 4, sf.chooseForSimulation(s, 4))).toBe(false);
  });

  it('with no STAY left and every lane busting, the bust is locally unavoidable: all moves stay available', () => {
    const s = board(['T,T', 'T,9', 'T,8', '9,8'], 0, 4);
    const buf = new Int32Array(64);
    const k = sf.rootMoveList(s, 4, buf);
    expect(k).toBe(4);
    expect(Array.from(buf.subarray(0, k)).every((m) => busts(s, 4, m))).toBe(true);
  });

  it.each([
    ['safety-first', SF_TEST],
    ['no-avoidable-bust (p4safe)', SAFE_TEST],
  ] as const)('the simulator counts avoidable busts: the %s chooser makes none in full games', (_name, cfg) => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const choose = makeChooser('value-search', ctx, 2, undefined, model, cfg);
    const deck = new Uint8Array(52);
    for (let g = 0; g < 3; g++) {
      shuffledDeckIndices(createRng(deriveSeed(77_777, g)), GAME_RULES, deck);
      const res = simulateGame(deck, choose, ctx);
      expect(res.avoidableBusts).toBe(0);
      expect(res.busts).toBe(res.unavoidableBusts);
    }
  });

  it('production Optimal (optimal-4) is the plain expected-score objective: no bust filter, no bust penalty (pre-search and input path)', () => {
    for (const cfg of [OPTIMAL_PONDER_SEARCH, OPTIMAL_LIVE_SEARCH]) {
      expect(cfg.safetyFilter ?? false).toBe(false);
      expect(cfg.bustPenalty ?? 0).toBe(0);
      expect(cfg.safetyLeaf ?? false).toBe(false);
    }
    // production therefore keeps a busting lane among the candidates when a safe one exists (the search decides)
    const s = board(['T,T', 'T,9', '5', ''], 1, 4);
    const buf0 = new Int32Array(64);
    const prodSearch = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_PONDER_SEARCH, nodeBudget: 600 });
    const k0 = prodSearch.rootMoveList(s, 4, buf0);
    expect(Array.from(buf0.subarray(0, k0)).some((m) => busts(s, 4, m))).toBe(true);
  });

  it('the no-avoidable-bust rule itself (p4safe config): a card that busts two lanes with a STAY left – the busting lanes are never offered', () => {
    const s = board(['T,T', 'T,9', '5', ''], 1, 4);
    const prod = createSearchV2(loadValueModel(model), cr, SAFE_TEST);
    const buf = new Int32Array(64);
    const k = prod.rootMoveList(s, 4, buf);
    expect(k).toBeGreaterThan(0);
    expect(Array.from(buf.subarray(0, k)).some((m) => busts(s, 4, m))).toBe(false);
  });

  it('the recommender guard (fallback tier) replaces an avoidable bust with the best non-busting alternative', () => {
    const mk = (label: string, bust: boolean, value: number, column: number): CandidateEvaluation => ({
      move: { type: 'PLAY', column },
      label,
      value,
      outcome: { points: 0, streakBonus: 0, scores: [], busts: bust, usesHold: false, clearsColumn: bust, gameOver: false },
      terms: [],
    });
    const alts = [mk('PLAY C1', true, 9000, 0), mk('PLAY C3', false, 8900, 2), mk('PLAY C2', false, 8800, 1)];
    const rec = { action: 'BUST_ACCEPTED', move: alts[0]!.move, columnIndex: 0, holdColumnIndex: null, incomingCard: 'T', value: 9000, confidence: 0.5, alternatives: alts, reasons: ['Bust accepted in C1 (−1 life)'], outcome: alts[0]!.outcome, engine: 'fast', depth: 0, decisionMs: 0, fellBack: true } as Recommendation;
    const safe = enforceNoAvoidableBust(rec);
    expect(safe.move).toEqual({ type: 'PLAY', column: 2 });
    expect(safe.outcome.busts).toBe(false);
    expect(safe.action).toBe('PLAY');
    // nothing to replace when every alternative busts
    const allBust = { ...rec, alternatives: [alts[0]!] } as Recommendation;
    expect(enforceNoAvoidableBust(allBust).move).toEqual(rec.move);
  });
});

describe('safety-first exact endgame', () => {
  function randomPosition(rng: () => number, k: number, c: CompactRules): { s: CompactState; r: number } {
    const T = c.table;
    const codes = [0, ...T.reachable.filter((x) => T.count[x]! <= 4)];
    const s = createCompactState(4);
    for (let i = 0; i < 4; i++) s.cols[i] = codes[Math.floor(rng() * codes.length)]!;
    const pool: number[] = [];
    for (let r = 0; r < NUM_RANKS; r++) for (let i = 0; i < c.rules.deckComposition[r]!; i++) pool.push(r);
    for (let i = 0; i < k; i++) {
      const j = Math.floor(rng() * pool.length);
      s.deck[pool[j]!]!++;
      pool.splice(j, 1);
    }
    s.holds = Math.floor(rng() * 3);
    s.holdsUsed = 2 - s.holds;
    s.busts = Math.floor(rng() * 3);
    s.streak = Math.floor(rng() * 4);
    let r = 0;
    do r = Math.floor(rng() * NUM_RANKS);
    while (s.deck[r] === 0);
    s.deck[r]!--;
    s.n = k - 1;
    return { s, r };
  }

  it('matches brute force (every order, every move) with the bust penalty, and differs from the pure-score solver', () => {
    const solver = new EndgameSolver(cr, { memoSizeLog2: 16, bustPenalty: 3000 });
    const rng = createRng(4242);
    const buf = new Int32Array(64);
    let differsFromScore = 0;
    for (let t = 0; t < 60; t++) {
      const { s, r } = randomPosition(rng, 4 + (t % 2), cr);
      const n = enumerateMoves(s, r, 1, cr, buf);
      const moves = buf.subarray(0, n);
      const ref = referenceValues(s, r, moves, cr, true, 3000);
      const res = solver.solve(s, r, moves);
      expect(res.telemetry.complete).toBe(true);
      for (let i = 0; i < n; i++) expect(Math.abs(res.values[i]! - ref[i]!)).toBeLessThan(1e-6);
      const plain = referenceValues(s, r, moves, cr, true, 0);
      if (plain.some((v, i) => Math.abs(v - ref[i]!) > 1e-6)) differsFromScore++;
    }
    expect(differsFromScore).toBeGreaterThan(5);
  });

  it('a solver (and its memo) serves one objective only; the pre-search key includes the objective and the rules', () => {
    expect(endgameSolverFor(cr, 20, 0)).not.toBe(endgameSolverFor(cr, 20, 3000));
    expect(endgameSolverFor(cr, 20, 3000)).toBe(endgameSolverFor(cr, 20, 3000));
    expect(ponderSignature(model, GAME_RULES, SF_TEST)).not.toBe(ponderSignature(model, GAME_RULES, { ...SF_TEST, bustPenalty: 0 }));
    expect(ponderSignature(model, GAME_RULES, SF_TEST)).not.toBe(ponderSignature(model, HISTORICAL_PHASE5_RULES, SF_TEST));
  });
});

describe('campaign round 1 – the no-avoidable-bust rule inside the exact endgame', () => {
  it('the solver with noAvoidableBust matches brute force with the same rule on random positions (and differs from the unrestricted solve)', () => {
    const solver = new EndgameSolver(cr, { memoSizeLog2: 16, noAvoidableBust: true });
    const free = new EndgameSolver(cr, { memoSizeLog2: 16 });
    const rng = createRng(90_210);
    const buf = new Int32Array(64);
    let differs = 0;
    for (let t = 0; t < 60; t++) {
      const k = 3 + Math.floor(rng() * 3);
      const T = cr.table;
      const codes = [0, ...T.reachable.filter((x) => T.count[x]! <= 4)];
      const s = createCompactState(4);
      for (let i = 0; i < 4; i++) s.cols[i] = codes[Math.floor(rng() * codes.length)]!;
      const pool: number[] = [];
      for (let r = 0; r < NUM_RANKS; r++) for (let i = 0; i < cr.rules.deckComposition[r]!; i++) pool.push(r);
      for (let i = 0; i < k; i++) {
        const j = Math.floor(rng() * pool.length);
        s.deck[pool[j]!]!++;
        pool.splice(j, 1);
      }
      s.holds = Math.floor(rng() * 3);
      s.holdsUsed = 2 - s.holds;
      s.busts = Math.floor(rng() * 3);
      s.streak = Math.floor(rng() * 4);
      let r = 0;
      do r = Math.floor(rng() * NUM_RANKS);
      while (s.deck[r] === 0);
      s.deck[r]!--;
      s.n = k - 1;
      const n = enumerateMoves(s, r, 3, cr, buf);
      const moves = buf.subarray(0, n);
      const ref = referenceValues(s, r, moves, cr, true, 0, true);
      const res = solver.solve(s, r, moves);
      expect(res.telemetry.complete).toBe(true);
      for (let i = 0; i < n; i++) expect(Math.abs(res.values[i]! - ref[i]!)).toBeLessThan(1e-6);
      const plain = free.solve(s, r, moves);
      if (Array.from(moves, (_, i) => Math.abs(plain.values[i]! - res.values[i]!)).some((d) => d > 1e-6)) differs++;
    }
    expect(differs).toBeGreaterThan(0);
  });

  it('a searcher with safetyInner gets its own solver (memo) – never the unrestricted one', () => {
    expect(endgameSolverFor(cr, 20, 0, true)).not.toBe(endgameSolverFor(cr, 20, 0, false));
    expect(endgameSolverFor(cr, 20, 0, true)).toBe(endgameSolverFor(cr, 20, 0, true));
  });

  it('safeall makes no avoidable bust in full games', () => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const choose = makeChooser('value-search', ctx, 2, undefined, model, { ...SAFE_TEST, safetyInner: true });
    const deck = new Uint8Array(52);
    for (let g = 0; g < 3; g++) {
      shuffledDeckIndices(createRng(deriveSeed(55_555, g)), GAME_RULES, deck);
      const res = simulateGame(deck, choose, ctx);
      expect(res.avoidableBusts).toBe(0);
    }
  });
});

describe('models and rules', () => {
  it('a phase-5 model trained under the old rewards is refused; the untagged production model loads (it predates tagging)', () => {
    const tagged = STRATEGY_MODELS['optimal-lin-v1'];
    if (tagged) expect(() => createSearchV2(loadValueModel(tagged), cr, DEFAULT_SIM_SEARCH)).toThrow(/trained under rules/);
    expect(model.rulesVersion).toBeUndefined();
    expect(() => createSearchV2(loadValueModel(model), cr, SF_TEST)).not.toThrow();
  });
});

describe('no future-card leakage (safety-first and production choosers)', () => {
  it.each([
    ['safety-first', SF_TEST],
    ['production Optimal', PROD_TEST],
    ['no-avoidable-bust (p4safe)', SAFE_TEST],
  ] as const)('%s: two decks that share the first 12 cards get the same first 12 decisions', (_name, cfg) => {
    const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const a = new Uint8Array(52);
    shuffledDeckIndices(createRng(deriveSeed(99_001, 0)), GAME_RULES, a);
    const b = Uint8Array.from(a);
    const tail = Array.from(b.subarray(12)).reverse();
    b.set(tail, 12);
    const trace = (deck: Uint8Array) => {
      const choose = makeChooser('value-search', ctx, 2, undefined, model, { ...cfg, endgame: undefined });
      const moves: number[] = [];
      simulateGame(deck, choose, ctx, undefined, (_r, m) => moves.push(m));
      return moves.slice(0, 12);
    };
    expect(trace(b)).toEqual(trace(a));
  });
});
