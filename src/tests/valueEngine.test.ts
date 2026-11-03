/**
 * V2 engine building blocks: feature extraction, transposition table, value
 * model evaluation / greedy policy legality, search determinism and legality.
 * Uses a synthetic (random-weight) model so the tests do not depend on a
 * trained artefact.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES, withRules } from '../config/gameRules';
import { createRng, rankAt, shuffledDeckIndices } from '../engine/cards';
import { columnToCode, RANK_STRIDE } from '../engine/columnTable';
import { compactApply, compactFromGame, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../engine/compactGame';
import { extractFeatures, FEATURE_NAMES, NF, NUM_PHASES, phaseOf } from '../engine/features';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { resetCompactForNewGame } from '../engine/simulator';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../engine/strategyEngineV2';
import { TranspositionTable } from '../engine/transpositionTable';
import { chooseMoveValueGreedy, loadValueModel, type ValueModelData } from '../engine/valueModel';
import { fitValueModel } from '../training/fit';
import { generateDataset } from '../training/rollouts';
import { SCORE_PROFILE } from '../config/strategyProfiles';
import { syntheticState } from './testUtils';

function syntheticModel(seed = 5, profileKey = 'SCORE'): ValueModelData {
  const rng = createRng(seed);
  const weights: number[] = [];
  for (let p = 0; p < NUM_PHASES; p++) for (let f = 0; f < NF; f++) weights.push((rng() - 0.5) * (f === 0 ? 2000 : 200));
  return {
    name: 'synthetic',
    version: 0,
    profileId: profileKey === 'SCORE' ? 'SCORE' : 'HIGH_ROLL',
    profileKey,
    featureCount: NF,
    phases: NUM_PHASES,
    weights,
    provenance: { trainedAt: '', trainSet: '', states: 0, rolloutsPerState: 0, rolloutPolicy: '', iteration: 0, streakFormula: 'NONE', stackingMode: 'HIGHEST_ONLY' },
  };
}

const cr = getCompactRules(GAME_RULES);

describe('features', () => {
  it('has unique names and a consistent length', () => {
    expect(new Set(FEATURE_NAMES).size).toBe(NF);
    expect(phaseOf(1)).toBe(0);
    expect(phaseOf(52)).toBe(NUM_PHASES - 1);
  });

  it('are finite, order-invariant and reflect the deck', () => {
    const out = new Float64Array(NF);
    const a = compactFromGame(syntheticState(['A', '7,7', 'T,6', '2,3,4']), null);
    extractFeatures(a.cols, a.deck, a.n, a.holds, a.busts, a.streak, a.score, false, cr, out);
    for (let i = 0; i < NF; i++) expect(Number.isFinite(out[i]!)).toBe(true);
    const fa = Float64Array.from(out);
    const b = compactFromGame(syntheticState(['2,3,4', 'T,6', 'A', '7,7']), null);
    extractFeatures(b.cols, b.deck, b.n, b.holds, b.busts, b.streak, b.score, false, cr, out);
    expect(Array.from(out)).toEqual(Array.from(fa));
    // A lone Ace feature scales with ten density: remove all tens → 0.
    const c = compactFromGame(syntheticState(['A', '7,7', 'T,6', '2,3,4'], { remaining: { T: 0 } }), null);
    extractFeatures(c.cols, c.deck, c.n, c.holds, c.busts, c.streak, c.score, false, cr, out);
    expect(out[FEATURE_NAMES.indexOf('loneAce_x_tenDensity')]).toBe(0);
    expect(fa[FEATURE_NAMES.indexOf('loneAce_x_tenDensity')]).toBeGreaterThan(0);
    // Locked board: p_stuck for a T is high.
    const d = compactFromGame(syntheticState(['T,T', 'T,9', 'T,8', 'T,7']), null);
    extractFeatures(d.cols, d.deck, d.n, d.holds, d.busts, d.streak, d.score, false, cr, out);
    expect(out[FEATURE_NAMES.indexOf('p_stuck')]).toBeGreaterThan(0.3);
    expect(out[FEATURE_NAMES.indexOf('empties')]).toBe(0);
  });

  it('banked-score features are only written for profiles that use them', () => {
    const out = new Float64Array(NF);
    const s = compactFromGame(syntheticState(['A', '7,7']), null);
    s.score = 7500;
    extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, false, cr, out);
    expect(out[FEATURE_NAMES.indexOf('banked')]).toBe(0);
    extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, true, cr, out);
    expect(out[FEATURE_NAMES.indexOf('banked')]).toBeCloseTo(0.75, 9);
    expect(out[FEATURE_NAMES.indexOf('banked_ge_7k')]).toBe(1);
    expect(out[FEATURE_NAMES.indexOf('banked_ge_8k')]).toBe(0);
  });
});

describe('transposition table', () => {
  it('stores, retrieves, distinguishes keys and clears in O(1)', () => {
    const tt = new TranspositionTable(10);
    expect(Number.isNaN(tt.get(1, 2))).toBe(true);
    tt.set(1, 2, 42.5);
    tt.set(1e14 + 3, 7, -1);
    expect(tt.get(1, 2)).toBe(42.5);
    expect(tt.get(1e14 + 3, 7)).toBe(-1);
    expect(Number.isNaN(tt.get(2, 1))).toBe(true);
    expect(tt.hits).toBe(2);
    expect(tt.lookups).toBe(4);
    tt.clear();
    expect(Number.isNaN(tt.get(1, 2))).toBe(true);
    // Many entries: always-replace keeps it bounded and consistent.
    for (let i = 0; i < 5000; i++) tt.set(i * 1000003, i, i);
    let ok = 0;
    for (let i = 0; i < 5000; i++) if (tt.get(i * 1000003, i) === i) ok++;
    expect(ok).toBeGreaterThan(500);
    expect(tt.filled()).toBeLessThanOrEqual(tt.capacity);
  });
});

describe('value model + greedy policy', () => {
  const vm = loadValueModel(syntheticModel());

  it('rejects models with the wrong shape', () => {
    expect(() => loadValueModel({ ...syntheticModel(), featureCount: NF + 1 })).toThrow();
  });

  it('greedy choice is always legal over full random games', () => {
    const s = createCompactState(4);
    let decisions = 0;
    for (let g = 0; g < 60; g++) {
      const order = shuffledDeckIndices(createRng(500 + g));
      resetCompactForNewGame(s, GAME_RULES);
      let full = createInitialState();
      for (let i = 0; i < order.length; i++) {
        const r = order[i]!;
        s.deck[r]!--;
        s.n--;
        const m = chooseMoveValueGreedy(s, r, vm, cr);
        const hold = moveHold(m);
        const move = hold >= 0 ? ({ type: 'HOLD_AND_PLAY', holdColumn: hold, column: moveTarget(m) } as const) : ({ type: 'PLAY', column: moveTarget(m) } as const);
        const res = applyCard(full, rankAt(r), move);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        full = res.state;
        compactApply(s, r, hold, moveTarget(m), cr);
        for (let c = 0; c < 4; c++) expect(s.cols[c]).toBe(columnToCode(full.columns[c]!));
        decisions++;
        if (STEP.gameOver) break;
      }
    }
    expect(decisions).toBeGreaterThan(1000);
  });
});

describe('search V2', () => {
  const vm = loadValueModel(syntheticModel(9));

  it('is deterministic under a node budget and returns finite values for every root move', () => {
    const searcher = createSearchV2(vm, cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: 4000 });
    const st = syntheticState(['T', '7,7', '5,4', 'A']);
    const s = compactFromGame(st, '6');
    const buf = new Int32Array(64);
    const k = enumerateMoves(s, 5, 1, cr, buf);
    const a = searcher.search(s, 5, buf.subarray(0, k), Infinity, 4000);
    const b = searcher.search(s, 5, buf.subarray(0, k), Infinity, 4000);
    expect(Array.from(a.values)).toEqual(Array.from(b.values));
    expect(a.telemetry.depth).toBeGreaterThanOrEqual(1);
    expect(a.telemetry.nodes).toBeGreaterThan(0);
    expect(a.telemetry.ttLookups).toBeGreaterThan(0);
    for (let i = 0; i < k; i++) expect(Number.isFinite(a.values[i]!)).toBe(true);
    // Root state untouched.
    expect(Array.from(s.cols)).toEqual(Array.from(compactFromGame(st, '6').cols));
  });

  it('endgame: with few cards left the search is exact (reaches the end of the deck)', () => {
    const searcher = createSearchV2(vm, cr, DEFAULT_SIM_SEARCH);
    const remaining = { A: 1, '2': 0, '3': 1, '4': 0, '5': 1, '6': 0, '7': 1, '8': 0, '9': 1, T: 2 } as const;
    const st = syntheticState(['T,5', '9,8', 'A,2', 'T,T'], { remaining });
    const s = compactFromGame(st, '3');
    const buf = new Int32Array(64);
    const k = enumerateMoves(s, 2, 1, cr, buf);
    const res = searcher.search(s, 2, buf.subarray(0, k), Infinity, 1e9);
    expect(res.telemetry.exact).toBe(true);
    expect(res.telemetry.depth).toBe(s.n);
  });

  it('chooseForSimulation never returns an illegal move', () => {
    const searcher = createSearchV2(vm, cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: 1500 });
    const s = createCompactState(4);
    for (let g = 0; g < 4; g++) {
      const order = shuffledDeckIndices(createRng(900 + g));
      resetCompactForNewGame(s, GAME_RULES);
      let full = createInitialState();
      for (let i = 0; i < order.length; i++) {
        const r = order[i]!;
        s.deck[r]!--;
        s.n--;
        const m = searcher.chooseForSimulation(s, r);
        const hold = moveHold(m);
        const move = hold >= 0 ? ({ type: 'HOLD_AND_PLAY', holdColumn: hold, column: moveTarget(m) } as const) : ({ type: 'PLAY', column: moveTarget(m) } as const);
        const res = applyCard(full, rankAt(r), move);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        full = res.state;
        compactApply(s, r, hold, moveTarget(m), cr);
        if (STEP.gameOver) break;
      }
    }
  });
});

describe('training pipeline (tiny smoke run)', () => {
  it('generates a dataset and fits a model that predicts future score better than the mean', () => {
    const ds = generateDataset({ seed: 77, games: 60, sampleRate: 0.5, rolloutsPerState: 6, epsilon: 0.1, model: null, profile: SCORE_PROFILE, rules: GAME_RULES });
    expect(ds.rows).toBeGreaterThan(300);
    for (let i = 0; i < ds.rows; i++) {
      expect(Number.isFinite(ds.y[i]!)).toBe(true);
      expect(ds.cardsRemaining[i]!).toBeGreaterThan(0);
    }
    const fit = fitValueModel(ds, { lambda: 1e-2 });
    expect(fit.weights.length).toBe(NUM_PHASES * NF);
    expect(fit.holdoutR2).toBeGreaterThan(0.3);
  });

  it('respects rule variants (streak formula reaches the rollout targets)', () => {
    const rules = withRules({ streakFormula: 'HYPOTHETICAL_FLAT_100' });
    const ds = generateDataset({ seed: 78, games: 20, sampleRate: 0.4, rolloutsPerState: 4, epsilon: 0.1, model: null, profile: SCORE_PROFILE, rules });
    expect(ds.rows).toBeGreaterThan(50);
    expect(getCompactRules(rules).streakActive).toBe(true);
    expect(RANK_STRIDE).toBe(11); // the full alphabet (A..9, T, W); Triumph uses the first 10
    expect(getCompactRules(GAME_RULES).nr).toBe(10);
  });
});
