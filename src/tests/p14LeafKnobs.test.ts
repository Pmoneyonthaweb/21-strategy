/**
 * PHASE 14 – leaf-value knobs (four / four18 / gamma). Research-only: absent from production (phase9.test.ts pins that),
 * parsed by scripts/engines.ts into SearchConfig fields, applied at the search leaf only. Measured 2026-09-27: matched the
 * opponent on his five decks, lost on 200 fresh paired decks (SearchConfig in strategyEngineV2.ts has the numbers).
 *
 * Pinned here: (1) parser ↔ SearchConfig ↔ named engines, and what is refused; (2) the knobs written out as 0 / 0 / 1 give
 * exactly production's root values and choices; (3) with the knobs ON the simulation, the worker pre-search and the live
 * input path decide identically – one leaf code path (SearchV2.chance) – and the exact endgame solver's values do not move.
 */
import { describe, expect, it } from 'vitest';
import type { CardMove, GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { createRng, rankAt, rankIndex, shuffledDeckIndices } from '../engine/cards';
import { compactFromGame, getCompactRules, moveHold, moveTarget, type CompactState } from '../engine/compactGame';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { ponderSteps } from '../engine/ponderCore';
import { createSearchV2, OPTIMAL_SIM_SEARCH, type SearchConfig, type SearchV2 } from '../engine/strategyEngineV2';
import { recommendMoveV2, type PrecomputedSearch } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { STRATEGY_MODELS } from '../strategies/index';
import { engineSpec, MODEL_NAMES } from '../../scripts/engines';

const model = STRATEGY_MODELS[MODEL_NAMES.full]!;
const cr = getCompactRules(GAME_RULES);
const searcher = (cfg: SearchConfig): SearchV2 => createSearchV2(loadValueModel(model), cr, cfg);
const decode = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });

/** The production search with the knobs ON (the `leaf4` point of the grid). */
const KNOBS: SearchConfig = { ...OPTIMAL_SIM_SEARCH, fourLowBonus: 200, fourMidBonus: 100, leafFutureScale: 0.9 };

interface Position {
  readonly state: GameState;
  readonly card: Rank;
  /** The compact position with `card` already taken from the deck, and its rank index. */
  readonly s: CompactState;
  readonly r: number;
  /** The engine's root moves for it (more than one). */
  readonly moves: Int32Array;
}

/**
 * Real positions reached by random non-busting play with `left` cards still in the deck (the next card included), each
 * with the card that comes next. Positions with a single admissible root move are skipped.
 */
function positions(count: number, seed: number, minLeft: number, maxLeft: number): Position[] {
  const probe = searcher(OPTIMAL_SIM_SEARCH);
  const out: Position[] = [];
  const buf = new Int32Array(64);
  for (let g = 0; out.length < count; g++) {
    const rng = createRng(seed + g);
    const order = shuffledDeckIndices(rng);
    const left = minLeft + Math.floor(rng() * (maxLeft - minLeft + 1));
    let state = createInitialState(GAME_RULES);
    for (let i = 0; i < 52 - left && !state.gameOver; i++) {
      const card = rankAt(order[i]!);
      const legal: GameState[] = [];
      const safe: GameState[] = [];
      for (let column = 0; column < 4; column++) {
        const res = applyCard(state, card, { type: 'PLAY', column }, {}, GAME_RULES);
        if (!res.ok) continue;
        legal.push(res.state);
        if (res.state.bustsUsed === state.bustsUsed) safe.push(res.state);
      }
      const pool = safe.length > 0 ? safe : legal;
      state = pool[Math.floor(rng() * pool.length)]!;
    }
    if (state.gameOver) continue;
    const card = rankAt(order[52 - left]!);
    const s = compactFromGame(state, card, GAME_RULES);
    const r = rankIndex(card);
    const k = probe.rootMoveList(s, r, buf);
    if (k > 1) out.push({ state, card, s, r, moves: buf.slice(0, k) });
  }
  return out;
}

describe('phase-14 leaf-value knobs', () => {
  it('parse into the three SearchConfig fields and change nothing else of the production search', () => {
    const { fourLowBonus, fourMidBonus, leafFutureScale, ...rest } = engineSpec('optimal@four=200+four18=100+gamma=0.95').search!;
    expect(fourLowBonus).toBe(200);
    expect(fourMidBonus).toBe(100);
    expect(leafFutureScale).toBe(0.95);
    expect(rest).toStrictEqual(OPTIMAL_SIM_SEARCH);
    expect(engineSpec('optimal@four=200').policyRules).toBeUndefined();
    // production itself carries none of the three keys (a key set to 0 / 1 would already change the ponder signature)
    expect('fourLowBonus' in OPTIMAL_SIM_SEARCH || 'fourMidBonus' in OPTIMAL_SIM_SEARCH || 'leafFutureScale' in OPTIMAL_SIM_SEARCH).toBe(false);
  });

  it('named candidates are exactly their @knob forms (and say so in their labels)', () => {
    const named = [
      ['leaf4', 'four=200+four18=100+gamma=0.9'],
      ['leaf4x', 'four=200+four18=200+gamma=0.95'],
      ['leaf18', 'four18=100'],
    ] as const;
    for (const [name, knobs] of named) {
      const spec = engineSpec(name);
      expect(spec.search).toStrictEqual(engineSpec(`optimal@${knobs}`).search);
      expect(spec.label).toContain(`[${knobs}]`);
      expect(spec.policyRules).toBeUndefined();
      expect(spec.model).toBe(engineSpec('optimal').model);
    }
  });

  it('reject a non-numeric or non-finite bonus, a leaf scale outside (0, 1], and use without relative values', () => {
    expect(() => engineSpec('optimal@four=abc')).toThrow(/Bad search override/);
    expect(() => engineSpec('optimal@four18=Infinity')).toThrow(/finite/);
    expect(() => engineSpec('optimal@gamma=1.2')).toThrow(/gamma/);
    expect(() => engineSpec('optimal@gamma=0')).toThrow(/gamma/);
    expect(() => engineSpec('optimal@gamma=1')).not.toThrow();
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, leafFutureScale: 0 })).toThrow(/leafFutureScale/);
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, leafFutureScale: 1.2 })).toThrow(/leafFutureScale/);
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, fourLowBonus: Number.NaN })).toThrow(/finite/);
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, leafFutureScale: 1 })).not.toThrow();
    // future-point terms: a search in absolute values refuses them instead of silently ignoring them
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, relativeValues: false, fourMidBonus: 100 })).toThrow(/relative/);
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, relativeValues: false, leafFutureScale: 0.9 })).toThrow(/relative/);
    expect(() => searcher({ ...OPTIMAL_SIM_SEARCH, relativeValues: false })).not.toThrow();
  });

  it('written out as 0 / 0 / 1 the knobs ARE production: identical root values and choices on random mid-game positions', () => {
    const prod = searcher(OPTIMAL_SIM_SEARCH);
    const zero = searcher({ ...OPTIMAL_SIM_SEARCH, fourLowBonus: 0, fourMidBonus: 0, leafFutureScale: 1 });
    const sample = positions(20, 14_001, 21, 41);
    expect(sample.length).toBe(20);
    for (const { s, r, moves } of sample) {
      expect(Array.from(zero.search(s, r, moves, Infinity).values)).toEqual(Array.from(prod.search(s, r, moves, Infinity).values));
      expect(zero.chooseForSimulation(s, r)).toBe(prod.chooseForSimulation(s, r));
    }
  });

  it('with the knobs ON, simulation, worker pre-search and live input path decide identically – one leaf code path', () => {
    // depth capped at 1 so the clock-driven live search completes exactly what the node-budgeted searches complete
    const cfg: SearchConfig = { ...KNOBS, depthSchedule: [[52, 1]] };
    const prod: SearchConfig = { ...OPTIMAL_SIM_SEARCH, depthSchedule: [[52, 1]] };
    const sim = searcher(cfg);
    const worker = searcher(cfg);
    const sample = positions(20, 14_101, 21, 41);
    let changed = 0;
    for (const { state, card, s, r } of sample) {
      const simMove = decode(sim.chooseForSimulation(s, r));
      // the worker pre-searches the position BEFORE the card; the live path consumes it as the ponder client does
      let pre: PrecomputedSearch | null = null;
      for (const step of ponderSteps(worker, compactFromGame(state, null, GAME_RULES))) {
        if (step.rank !== r) continue;
        pre = step.precomputed;
        break;
      }
      if (!pre) throw new Error('the worker produced no pre-search for the card');
      const viaPonder = recommendMoveV2(state, card, { model, search: cfg, precomputed: pre });
      expect(viaPonder.search?.source).toBe('ponder');
      expect(viaPonder.move).toEqual(simMove);
      // the live input path searching now
      const live = recommendMoveV2(state, card, { model, search: cfg, timeBudgetMs: 2_000 });
      expect(live.search?.source).toBe('search');
      expect(live.depth).toBe(1);
      expect(live.move).toEqual(simMove);
      const liveValue = new Map(live.alternatives.map((a) => [JSON.stringify(a.move), a.value]));
      for (let i = 0; i < pre.moves.length; i++) expect(liveValue.get(JSON.stringify(decode(pre.moves[i]!)))).toBe(pre.values[i]);
      // and the knobs were reached: at the same depth production values the same moves differently
      const prodLive = recommendMoveV2(state, card, { model, search: prod, timeBudgetMs: 2_000 });
      expect(prodLive.depth).toBe(1);
      if (prodLive.alternatives.some((a) => liveValue.get(JSON.stringify(a.move)) !== a.value)) changed++;
    }
    expect(changed).toBeGreaterThan(sample.length / 2);
  });

  it('inside the exact-endgame window the solver decides and the knobs change nothing', () => {
    const prod = searcher(OPTIMAL_SIM_SEARCH);
    const knobs = searcher(KNOBS);
    for (const { s, r, moves } of positions(12, 14_201, 5, 7)) {
      const a = prod.solveEndgame(s, r, moves, Infinity, Infinity);
      const b = knobs.solveEndgame(s, r, moves, Infinity, Infinity);
      expect(a).not.toBeNull();
      expect(Array.from(b!)).toEqual(Array.from(a!));
      expect(knobs.chooseForSimulation(s, r)).toBe(prod.chooseForSimulation(s, r));
    }
  });
});
