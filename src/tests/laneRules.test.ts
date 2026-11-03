/**
 * PHASE 14 – deterministic root rules from the opponent study's decision catalogue (engine/laneRules.ts).
 *
 *  · OFF BY DEFAULT: without `laneRules` the searcher's choices are production's, bit for bit.
 *  · ONE CHOKE POINT: the simulation (chooseForSimulation), the pre-search consumer and the live input path
 *    (recommendMoveV2, whether it received a pre-search or searched itself) play the same move with the rules on.
 *  · THE CATALOGUE: on the recorded opponent's own positions the rules flip exactly the decisions the catalogue
 *    predicts (his clearly-better moves) and keep production's move where production is clearly better.
 *  · THE GATE: nothing changes with ≤ 12 cards still to come, and a rule never chooses a busting move.
 *  · FRESH POSITIONS: on positions of fresh decks the pre-search consumer and the simulation still agree, rules on and off.
 *  · TELEMETRY: the per-thread counters are reported as differences, so one process can run several engines; a
 *    production run reports nothing.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { CardMove, GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { optimalModel } from '../config/optimalEngine';
import { createRng, deriveSeed, rankIndex, shuffledDeckIndices } from '../engine/cards';
import { F_BUST, RANK_STRIDE } from '../engine/columnTable';
import { compactFromGame, getCompactRules, moveHold, moveTarget } from '../engine/compactGame';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { LANE_RULE_COUNTERS, LANE_RULE_IDS, LANE_RULES_MIN_CARDS_TO_COME, laneRuleCounterSnapshot, parseLaneRules } from '../engine/laneRules';
import { ponderSignature, ponderSteps } from '../engine/ponderCore';
import { mergeAccumulators, runSimulation } from '../engine/simulator';
import { createSearchV2, OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_SIM_SEARCH, OPTIMAL_WORKER_SEARCH, type SearchConfig } from '../engine/strategyEngineV2';
import { recommendMoveV2 } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { DECK_SETS } from '../training/seeds';

type FixtureMove = number | { hold: number; col: number };
interface Fixture { deck: string; moves: FixtureMove[] }
const cr = getCompactRules(GAME_RULES);
const model = optimalModel();
const RULES = 'abcd';
const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
/** The simulation configuration without the "idle" endgame pre-solve (2,000,000 states per decision) – same decisions, cheap tests. */
const { ponderExpanded: _idle, ...ENDGAME_NO_IDLE } = OPTIMAL_SIM_SEARCH.endgame!;
const SIM_NO_IDLE = { ...OPTIMAL_SIM_SEARCH, endgame: ENDGAME_NO_IDLE };
const toMove = (m: FixtureMove): CardMove => (typeof m === 'number' ? { type: 'PLAY', column: m } : { type: 'HOLD_AND_PLAY', holdColumn: m.hold, column: m.col });
const decode = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });
const fixture = (v: number): Fixture => JSON.parse(readFileSync(`sim-results/opponent/v${v}.json`, 'utf8')) as Fixture;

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

const label = (m: number) => (moveHold(m) >= 0 ? `HOLD C${moveHold(m) + 1} → PLAY C${moveTarget(m) + 1}` : `PLAY C${moveTarget(m) + 1}`);
const labelOf = (m: CardMove) => (m.type === 'HOLD_AND_PLAY' ? `HOLD C${m.holdColumn + 1} → PLAY C${m.column + 1}` : `PLAY C${m.column + 1}`);

describe('lane rules – the spec string', () => {
  it('parses classes, sub-rules and the margin; "" and undefined mean off', () => {
    expect(parseLaneRules(undefined)).toBeNull();
    expect(parseLaneRules('')).toBeNull();
    const all = parseLaneRules('abcd')!;
    expect(all.enabled).toEqual({ a1: true, a2: true, a3: true, b: true, c: true, d1: true, d2: true });
    expect(all.margin).toBe(Infinity);
    expect(parseLaneRules('a13b:300')!.enabled).toEqual({ a1: true, a2: false, a3: true, b: true, c: false, d1: false, d2: false });
    expect(parseLaneRules('a13b:300')!.margin).toBe(300);
    expect(parseLaneRules('d2')!.enabled.d1).toBe(false);
    expect(parseLaneRules('d2')!.enabled.d2).toBe(true);
    expect(parseLaneRules('abcd:inf')!.margin).toBe(Infinity);
    for (const bad of ['e', 'a4', 'd3', 'ab:0', 'ab:-5', 'ab:x', 'A']) expect(() => parseLaneRules(bad)).toThrow();
  });

  it('is absent from every production configuration and from the benchmark engine `optimal`', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    for (const cfg of [OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_WORKER_SEARCH, OPTIMAL_SIM_SEARCH, engineSpec('optimal').search!]) expect('laneRules' in cfg).toBe(false);
    expect(engineSpec('optimal@rules=abcd').search!.laneRules).toBe('abcd');
    expect(engineSpec('optimal@rules=ab:300').search!.laneRules).toBe('ab:300');
    expect(() => engineSpec('optimal@rules=')).toThrow();
    expect(() => engineSpec('optimal@rules=q')).toThrow();
    // the knob changes nothing else in the configuration
    const { laneRules: _r, ...rest } = engineSpec('optimal@rules=abcd').search!;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(engineSpec('optimal').search!));
  });
});

describe('lane rules – the catalogue positions (his 5 recorded decks)', () => {
  const prod = createSearchV2(loadValueModel(model), cr, OPTIMAL_SIM_SEARCH);
  const cand = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, laneRules: RULES });

  // [deck, card, production's move, the rules' move, the rule that fires]
  const flips: [number, number, string, string, string][] = [
    [3, 21, 'PLAY C1', 'PLAY C3', 'a1'], // 7 onto 4-2-5 = a four-card 18 instead of 4-9-7 = 20
    [1, 13, 'PLAY C2', 'PLAY C1', 'a1'], // A onto 2-7-2 = a four-card 12 instead of 3-A
    [5, 11, 'PLAY C1', 'PLAY C3', 'a2'], // keep the four-card 12, park the 5 on A-3
    [2, 9, 'PLAY C1', 'PLAY C4', 'a3'], // keep the 3-4 seed low, 7 onto the 6
    [5, 12, 'PLAY C3', 'PLAY C2', 'b'], // take 2-9-T = 21 instead of a four-card 19
    [5, 29, 'PLAY C2', 'PLAY C1', 'b'], // take 3-8-T = 21 instead of 4-T = 14
    [5, 21, 'PLAY C1', 'PLAY C4', 'b'], // take 7-6-8 = 21 instead of a second ten-catcher
    [2, 8, 'PLAY C4', 'PLAY C3', 'c'], // ten onto the empty lane instead of 6-T
    [1, 39, 'PLAY C3', 'PLAY C2', 'c'], // ten onto the 4 (14) instead of the 5 (15)
    [3, 36, 'PLAY C3', 'PLAY C1', 'd2'], // keep the lone Ace, 7-T instead of cashing A-T
  ];
  const kept: [number, number, string][] = [
    [5, 10, 'PLAY C4'], // do not cover the lone Ace (production already right)
    [1, 38, 'PLAY C2'], // 14 to come: 4-7 = 11 – no rule fires
    [3, 16, 'PLAY C1'], // keep the lone Ace instead of cashing (production already right)
    [4, 40, 'PLAY C4'], // 12 to come: gated
    [5, 40, 'PLAY C3'], // 12 to come: gated
  ];

  it.each(flips)('v%i #%i: production %s → rules %s (%s)', (v, card, prodMove, ruleMove, rule) => {
    const { state, rank } = hisPosition(v, card);
    const s = compactFromGame(state, rank, GAME_RULES);
    expect(s.n).toBeGreaterThanOrEqual(LANE_RULES_MIN_CARDS_TO_COME);
    const r = rankIndex(rank);
    expect(label(prod.chooseForSimulation(s, r))).toBe(prodMove);
    LANE_RULE_COUNTERS.lastFired = '';
    const m = cand.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
    expect(label(m)).toBe(ruleMove);
    expect(LANE_RULE_COUNTERS.lastFired).toBe(rule);
    // never a busting move
    expect(cr.table.flags[s.cols[moveTarget(m)]! * RANK_STRIDE + r]! & F_BUST).toBe(0);
  });

  it.each(kept)('v%i #%i: production and the rules both play %s', (v, card, move) => {
    const { state, rank } = hisPosition(v, card);
    const r = rankIndex(rank);
    expect(label(prod.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r))).toBe(move);
    LANE_RULE_COUNTERS.lastFired = '';
    expect(label(cand.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r))).toBe(move);
    expect(LANE_RULE_COUNTERS.lastFired).toBe('');
  });

  it('the live input path plays the rules\' move too – from a worker pre-search and from its own search', () => {
    const worker = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_WORKER_SEARCH, laneRules: RULES });
    const live = { ...OPTIMAL_LIVE_SEARCH, laneRules: RULES };
    for (const [v, card, , ruleMove] of flips) {
      const { state, rank } = hisPosition(v, card);
      const before = compactFromGame(state, null, GAME_RULES);
      const step = [...ponderSteps(worker, before)].find((st) => st.rank === rankIndex(rank));
      expect(step).toBeDefined();
      // (1) consumer of the background pre-search: the values are the worker's, the choice is pickBest's
      const fromPonder = recommendMoveV2(state, rank, { model, search: live, precomputed: step!.precomputed, timeBudgetMs: 0 });
      expect(fromPonder.search?.source).toBe('ponder');
      expect(labelOf(fromPonder.move)).toBe(ruleMove);
      expect(labelOf(fromPonder.alternatives[0]!.move)).toBe(ruleMove);
      // (2) the input-path search itself (generous budget, so its depth matches the pre-search's)
      const own = recommendMoveV2(state, rank, { model, search: live, timeBudgetMs: 400 });
      expect(own.search?.source).toBe('search');
      expect(labelOf(own.move)).toBe(ruleMove);
    }
  });

  it('with the rules off, the live path and the simulation are unchanged on the same positions', () => {
    const worker = createSearchV2(loadValueModel(model), cr, OPTIMAL_WORKER_SEARCH);
    for (const [v, card, prodMove] of flips) {
      const { state, rank } = hisPosition(v, card);
      const step = [...ponderSteps(worker, compactFromGame(state, null, GAME_RULES))].find((st) => st.rank === rankIndex(rank))!;
      const rec = recommendMoveV2(state, rank, { model, search: OPTIMAL_LIVE_SEARCH, precomputed: step.precomputed, timeBudgetMs: 0 });
      expect(labelOf(rec.move)).toBe(prodMove);
    }
  });
});

describe('lane rules – the gate and the margin', () => {
  it('never changes a decision with 12 or fewer cards still to come (the exact window and its edge belong to the solver)', { timeout: 120_000 }, () => {
    // the exact solver (40,000 states per decision) stays on; only the idle pre-solve between cards is dropped, for both
    const prod = createSearchV2(loadValueModel(model), cr, SIM_NO_IDLE);
    const cand = createSearchV2(loadValueModel(model), cr, { ...SIM_NO_IDLE, laneRules: RULES });
    let compared = 0;
    for (const v of [1, 2, 3, 4, 5]) {
      const fx = fixture(v);
      for (let card = 40; card <= 52; card++) {
        if (fx.moves.length < card) break;
        const { state, rank } = hisPosition(v, card);
        if (state.gameOver) break;
        const s = compactFromGame(state, rank, GAME_RULES);
        expect(s.n).toBeLessThanOrEqual(12);
        const r = rankIndex(rank);
        const a = prod.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        LANE_RULE_COUNTERS.lastFired = '';
        const b = cand.chooseForSimulation(s, r);
        expect(b).toBe(a);
        expect(LANE_RULE_COUNTERS.lastFired).toBe('');
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(40);
  });

  it('a margin keeps the rule silent when its move is too far below the best root value', () => {
    // v3 #21: the four-card build is far below the search's value (the rollouts say +329 for it); a 1-point margin blocks it
    const tight = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, laneRules: `${RULES}:1` });
    const { state, rank } = hisPosition(3, 21);
    const blockedBefore = LANE_RULE_COUNTERS.blockedByMargin;
    expect(label(tight.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), rankIndex(rank)))).toBe('PLAY C1');
    expect(LANE_RULE_COUNTERS.blockedByMargin).toBe(blockedBefore + 1);
  });
});

describe('lane rules – fresh positions, signatures and telemetry', () => {
  it('on fresh mid-game positions the pre-search consumer and the simulation play the same move, rules on and off', { timeout: 120_000 }, () => {
    const simOn = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, laneRules: RULES });
    const simOff = createSearchV2(loadValueModel(model), cr, OPTIMAL_SIM_SEARCH);
    // the app's worker knows nothing of the knob: it delivers values, the consumer's pickBest applies the rules
    const worker = createSearchV2(loadValueModel(model), cr, OPTIMAL_WORKER_SEARCH);
    const liveOn = { ...OPTIMAL_LIVE_SEARCH, laneRules: RULES };
    let checked = 0;
    let fires = 0;
    for (const deckIndex of [0, 1]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      // every position with ≥ 13 cards still to come, along the rules' own line
      for (let i = 0; i + 1 + LANE_RULES_MIN_CARDS_TO_COME <= deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const on = simOn.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        if (LANE_RULE_COUNTERS.lastFired) fires++;
        const off = simOff.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        if (i % 3 === 1) {
          const step = [...ponderSteps(worker, compactFromGame(state, null, GAME_RULES))].find((st) => st.rank === r);
          if (step) {
            const ruled = recommendMoveV2(state, rank, { model, search: liveOn, precomputed: step.precomputed, timeBudgetMs: 0 });
            const plain = recommendMoveV2(state, rank, { model, search: OPTIMAL_LIVE_SEARCH, precomputed: step.precomputed, timeBudgetMs: 0 });
            expect(ruled.search?.source).toBe('ponder');
            expect(labelOf(ruled.move), `deck ${deckIndex} card ${i + 1} (${rank}), rules on`).toBe(label(on));
            expect(labelOf(plain.move), `deck ${deckIndex} card ${i + 1} (${rank}), rules off`).toBe(label(off));
            checked++;
          }
        }
        const res = applyCard(state, rank, decode(on), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
        if (!res.ok) throw new Error(`deck ${deckIndex} card ${i + 1}: ${res.error.message}`);
        state = res.state;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(20);
    expect(fires).toBeGreaterThan(0); // deterministic: the rules do change decisions on these two TRAIN decks
  });

  it('the configuration signatures (searcherFor, ponderSignature) see the knob; an undefined knob is production', () => {
    const off = ponderSignature(model, GAME_RULES, OPTIMAL_WORKER_SEARCH);
    expect(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, laneRules: RULES })).not.toBe(off);
    expect(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, laneRules: 'ab:300' })).not.toBe(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, laneRules: 'ab' }));
    const cfg: SearchConfig = { ...OPTIMAL_WORKER_SEARCH, laneRules: undefined };
    expect(ponderSignature(model, GAME_RULES, cfg)).toBe(off);
    expect(parseLaneRules(undefined)).toBeNull();
  });

  it('lastFired is cleared by every decision the rules look at, gated or not', () => {
    const cand = createSearchV2(loadValueModel(model), cr, { ...SIM_NO_IDLE, laneRules: RULES });
    const flip = hisPosition(3, 21); // rule a1 fires
    cand.chooseForSimulation(compactFromGame(flip.state, flip.rank, GAME_RULES), rankIndex(flip.rank));
    expect(LANE_RULE_COUNTERS.lastFired).toBe('a1');
    const gated = hisPosition(3, 40); // 12 to come: below the gate
    cand.chooseForSimulation(compactFromGame(gated.state, gated.rank, GAME_RULES), rankIndex(gated.rank));
    expect(LANE_RULE_COUNTERS.lastFired).toBe('');
  });

  it('runSimulation reports the fires of its own run as a difference; a production run reports none; merges add', { timeout: 120_000 }, async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const base = { games: 2, seed: DECK_SETS.TRAIN.seed, startIndex: 0, rules: GAME_RULES };
    const ruled = engineSpec('optimal@rules=abcd');
    const before = laneRuleCounterSnapshot();
    const withRules = runSimulation({ ...base, ...ruled, search: { ...ruled.search!, endgame: ENDGAME_NO_IDLE } });
    const after = laneRuleCounterSnapshot();
    expect(withRules.counters).toBeDefined();
    for (const k of Object.keys(after)) expect(withRules.counters![k], k).toBe(after[k]! - before[k]!);
    expect(LANE_RULE_IDS.some((id) => withRules.counters![id]! > 0)).toBe(true);
    const prod = engineSpec('optimal');
    const plain = runSimulation({ ...base, ...prod, search: { ...prod.search!, endgame: ENDGAME_NO_IDLE } });
    expect(plain.counters).toBeUndefined();
    expect(laneRuleCounterSnapshot()).toEqual(after); // production never touched a counter
    const merged = mergeAccumulators([withRules, plain, withRules]);
    for (const k of Object.keys(withRules.counters!)) expect(merged.counters![k], k).toBe(2 * withRules.counters![k]!);
    expect(mergeAccumulators([plain, plain]).counters).toBeUndefined();
  });
});
