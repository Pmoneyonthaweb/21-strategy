/**
 * PHASE 15 – the rollout-labelled root re-ranker (engine/reranker.ts, SearchConfig.rerank, `@rerank=`).
 *
 *  · OFF BY DEFAULT: no production configuration carries the key; without it (or with λ = 0) the searcher's choices are
 *    production's, bit for bit.
 *  · PARSER ROUND-TRIP: "rerank=<λ>[:<gap>]" ↔ SearchConfig.rerank, the named engine `rerank1`, what is refused.
 *  · THE MECHANICS (synthetic weights): only candidates within the gap, never a busting move, the value pick wins ties,
 *    nothing below 13 cards to come.
 *  · ONE CHOKE POINT: with the knob on, the simulation (chooseForSimulation), the pre-search consumer and the live input
 *    path (recommendMoveV2) play the same move on fresh positions; below the gate nothing changes.
 */
import { RANK_STRIDE } from '../engine/columnTable';
import { describe, expect, it } from 'vitest';
import type { CardMove, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { optimalModel } from '../config/optimalEngine';
import { createRng, deriveSeed, rankIndex, shuffledDeckIndices } from '../engine/cards';
import { packSummary } from '../engine/columnTable';
import { compactApply, compactFromGame, createCompactState, encodeMove, getCompactRules, moveHold, moveTarget, type CompactState } from '../engine/compactGame';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { summarizeColumn } from '../engine/handEvaluator';
import { ponderSignature, ponderSteps } from '../engine/ponderCore';
import { parseRerank, RERANK_COUNTERS, RERANK_DEFAULT_GAP, RERANK_FEATURE_NAMES, RERANK_MIN_CARDS_TO_COME, RERANK_NF, rerankFeatures, rerankValues, type RerankConfig, type RerankModel } from '../engine/reranker';
import { createSearchV2, OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_SIM_SEARCH, OPTIMAL_WORKER_SEARCH } from '../engine/strategyEngineV2';
import { recommendMoveV2 } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { RERANKER_V1 } from '../strategies/generated/reranker-v1';
import { DECK_SETS } from '../training/seeds';

const cr = getCompactRules(GAME_RULES);
const model = optimalModel();
const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const code = (cards: Rank[]) => (cards.length ? packSummary(summarizeColumn(cards)) : 0);
const decode = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });
const label = (m: number) => (moveHold(m) >= 0 ? `HOLD C${moveHold(m) + 1} → PLAY C${moveTarget(m) + 1}` : `PLAY C${moveTarget(m) + 1}`);
const labelOf = (m: CardMove) => (m.type === 'HOLD_AND_PLAY' ? `HOLD C${m.holdColumn + 1} → PLAY C${m.column + 1}` : `PLAY C${m.column + 1}`);
const weightsOn = (entries: Record<string, number>): RerankModel => ({
  name: 'test',
  features: RERANK_FEATURE_NAMES,
  weights: RERANK_FEATURE_NAMES.map((f) => entries[f] ?? 0),
});
const fitted = RERANKER_V1.weights.some((w) => w !== 0);
/** Production's pick rule on (possibly adjusted) values: argmax first-wins, then the safety tie-break within 25 points – mirrors SearchV2.pickByValue. */
function pickLikeProduction(s: CompactState, r: number, moves: number[], values: ArrayLike<number>): number {
  const T = cr.table;
  const tieKey = (m: number): number => {
    const w = createCompactState(4);
    w.cols.set(s.cols);
    w.deck.set(s.deck);
    w.n = s.n;
    w.holds = s.holds;
    w.holdsUsed = s.holdsUsed;
    w.busts = s.busts;
    w.streak = s.streak;
    compactApply(w, r, moveHold(m), moveTarget(m), cr);
    let safe = 0;
    for (let r2 = 0; r2 < 10; r2++) {
      const k = w.deck[r2]!;
      if (k === 0) continue;
      for (let c = 0; c < 4; c++) if (!(T.flags[w.cols[c]! * RANK_STRIDE + r2]! & 1)) { safe += k; break; }
    }
    return (moveHold(m) >= 0 ? 0 : 1000) + safe;
  };
  let best = 0;
  for (let i = 1; i < moves.length; i++) if (values[i]! > values[best]!) best = i;
  let pick = best;
  let pickKey = tieKey(moves[best]!);
  for (let i = 0; i < moves.length; i++) {
    if (i === best || values[best]! - values[i]! > 25) continue;
    const key = tieKey(moves[i]!);
    if (key > pickKey) { pick = i; pickKey = key; }
  }
  return pick;
}
/** The engine's decision with the knob on: adjusted values → production's pick rule. */
const decide = (cfg: RerankConfig, model: RerankModel, s: CompactState, r: number, moves: number[], values: number[], pick: number): number =>
  pickLikeProduction(s, r, moves, rerankValues(cfg, model, cr, s, r, moves, values, pick));

/** A hand-made root position: lanes, the deck AFTER the card, the card. */
function position(lanes: Rank[][], deck: number[], streak = 0, holds = 2): CompactState {
  const s = createCompactState(4);
  lanes.forEach((l, i) => (s.cols[i] = code(l)));
  s.deck.set(deck);
  s.n = deck.reduce((a, b) => a + b, 0);
  s.holds = holds;
  s.holdsUsed = 2 - holds;
  s.streak = streak;
  return s;
}

describe('re-ranker – configuration and parser', () => {
  it('is absent from every production configuration and from the benchmark engine `optimal`', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    for (const cfg of [OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_WORKER_SEARCH, OPTIMAL_SIM_SEARCH, engineSpec('optimal').search!]) expect('rerank' in cfg).toBe(false);
  });

  it('parses "<lambda>[:<gap>]" and refuses nonsense', () => {
    expect(parseRerank(undefined)).toBeNull();
    expect(parseRerank('')).toBeNull();
    expect(parseRerank('1')).toEqual({ lambda: 1, maxGap: RERANK_DEFAULT_GAP });
    expect(parseRerank('0.5:300')).toEqual({ lambda: 0.5, maxGap: 300 });
    expect(parseRerank('0')).toEqual({ lambda: 0, maxGap: RERANK_DEFAULT_GAP });
    for (const bad of ['x', '-1', '1:0', '1:-5', '1:abc', '1:', ':200', '1e3']) expect(() => parseRerank(bad), bad).toThrow();
  });

  it('round-trips through engineSpec and the named engine rerank1, changing nothing else of the production search', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const { rerank, ...rest } = engineSpec('optimal@rerank=1').search!;
    expect(rerank).toEqual({ lambda: 1, maxGap: RERANK_DEFAULT_GAP });
    expect(JSON.stringify(rest)).toBe(JSON.stringify(engineSpec('optimal').search!));
    expect(engineSpec('optimal@rerank=0.5:300').search!.rerank).toEqual({ lambda: 0.5, maxGap: 300 });
    expect(engineSpec('rerank1').search).toStrictEqual(engineSpec('optimal@rerank=1').search);
    expect(engineSpec('rerank1').label).toContain('[rerank=1]');
    expect(engineSpec('optimal@rerank=2').policyRules).toBeUndefined();
    for (const bad of ['optimal@rerank=', 'optimal@rerank=x', 'optimal@rerank=1:0']) expect(() => engineSpec(bad), bad).toThrow();
    // the signature of the worker / live searcher sees the knob
    const off = ponderSignature(model, GAME_RULES, OPTIMAL_WORKER_SEARCH);
    expect(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, rerank: { lambda: 1, maxGap: 200 } })).not.toBe(off);
    expect(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, rerank: { lambda: 1, maxGap: 200 } })).not.toBe(ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, rerank: { lambda: 1, maxGap: 300 } }));
  });

  it('the searcher refuses a malformed knob and the generated weights match the feature list', () => {
    expect(() => createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: { lambda: -1, maxGap: 200 } })).toThrow(/rerank/);
    expect(() => createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: { lambda: 1, maxGap: 0 } })).toThrow(/rerank/);
    expect(() => createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: { lambda: 1, maxGap: 200 } })).not.toThrow();
    expect(RERANKER_V1.features).toEqual(RERANK_FEATURE_NAMES);
    expect(RERANKER_V1.weights.length).toBe(RERANK_NF);
    expect(RERANK_NF).toBeLessThanOrEqual(40);
    for (const w of RERANKER_V1.weights) expect(Number.isFinite(w)).toBe(true);
  });
});

describe('re-ranker – the mechanics (synthetic weights)', () => {
  // C1 = 5-6 and C2 = 2-9 both catch a ten for 21; C3 is empty; C4 holds a 3. The card is a T. Root values (expected final
  // scores) put the quiet PLAY C3 first, the cash on C1 100 points behind, C4 far behind.
  const s = position([['5', '6'], ['2', '9'], [], ['3']], [4, 3, 3, 4, 3, 3, 4, 4, 4, 10]);
  const r = rankIndex('T');
  const moves = [encodeMove(-1, 0), encodeMove(-1, 1), encodeMove(-1, 2), encodeMove(-1, 3)];
  const values = [8900, 8890, 9000, 8700];
  const pick = 2;
  const cash = weightsOn({ scoresNow: 1000 });

  it('features: the scoring move reads as scoring, the quiet move as not; lane counts add up to four', () => {
    const f1 = Float64Array.from(rerankFeatures(cr, s, r, moves[0]!, 100, new Float64Array(RERANK_NF)));
    const f3 = Float64Array.from(rerankFeatures(cr, s, r, moves[2]!, 0, new Float64Array(RERANK_NF)));
    const at = (f: Float64Array, name: string) => f[RERANK_FEATURE_NAMES.indexOf(name)]!;
    expect(at(f1, 'scoresNow')).toBe(1);
    expect(at(f1, 'pointsNow')).toBe(0.4);
    expect(at(f3, 'scoresNow')).toBe(0);
    expect(at(f1, 'gapToBest')).toBe(0.1);
    for (const f of [f1, f3]) expect(at(f, 'empties') + at(f, 'cols1') + at(f, 'cols2') + at(f, 'cols3') + at(f, 'cols4')).toBe(4);
    expect(at(f1, 'tenCatchers')).toBe(1); // C2 still catches a ten after C1 cleared
    expect(at(f3, 'tenCatchers')).toBe(2);
    expect(at(f3, 'tenRedundancy')).toBe(1);
    expect(at(f1, 'nFrac')).toBeCloseTo(s.n / 52, 12);
  });

  it('zero weights or λ = 0 return the values untouched (the same reference); the reference keeps its value, the others move relative to it', () => {
    const zero = weightsOn({});
    expect(rerankValues({ lambda: 1, maxGap: 200 }, zero, cr, s, r, moves, values, pick)).toBe(values);
    expect(rerankValues({ lambda: 0, maxGap: 200 }, cash, cr, s, r, moves, values, pick)).toBe(values);
    const adj = rerankValues({ lambda: 1, maxGap: 200 }, cash, cr, s, r, moves, values, pick) as Float64Array;
    expect(adj).not.toBe(values);
    expect(adj[pick]).toBe(values[pick]); // the reference is unchanged
    expect(adj[0]).toBeCloseTo(8900 + 1000, 9); // scores now, the reference does not: +1,000 relative
    expect(adj[1]).toBeCloseTo(8890 + 1000, 9);
    expect(adj[3]).toBe(8700); // outside the 200-point gap: raw value kept
    expect(RERANKER_V1.weights.every((w) => w === 0) ? rerankValues({ lambda: 1, maxGap: 200 }, RERANKER_V1, cr, s, r, moves, values, pick) === values : true).toBe(true);
  });

  it('λ = 0 or no candidate within the gap keeps the value pick; λ = 1 with a strong cash weight flips to the scoring move', () => {
    expect(decide({ lambda: 0, maxGap: 200 }, cash, s, r, moves, values, pick)).toBe(pick);
    expect(decide({ lambda: 1, maxGap: 50 }, cash, s, r, moves, values, pick)).toBe(pick); // C1 is 100 behind: outside a 50-point gap
    expect(decide({ lambda: 1, maxGap: 200 }, cash, s, r, moves, values, pick)).toBe(0);
    // with C2's cash also within the gap the higher search value among the two scoring moves wins (equal prediction)
    expect(decide({ lambda: 1, maxGap: 200 }, cash, s, r, moves, [8890, 8900, 9000, 8700], pick)).toBe(1);
    // a prediction that lands within the 25-point tie window is settled by production's own tie-break (equal safety here → the higher value)
    const tie = weightsOn({ scoresNow: 100 });
    expect(decide({ lambda: 0.99, maxGap: 200 }, tie, s, r, moves, values, pick)).toBe(pick);
    expect(decide({ lambda: 1.01, maxGap: 200 }, tie, s, r, moves, values, pick)).toBe(0);
  });

  it('never chooses a busting move, whatever its prediction, and never acts below 13 cards to come', () => {
    // C4 = T-9: the ten busts it and empties the lane – a weight on `empties` would love that
    const sb = position([['5', '6'], ['2', '9'], [], ['T', '9']], [4, 3, 3, 4, 3, 3, 4, 4, 4, 10]);
    const lovesEmpties = weightsOn({ empties: 5000 });
    const adj = rerankValues({ lambda: 1, maxGap: 1000 }, lovesEmpties, cr, sb, r, moves, [8900, 8890, 9000, 8990], pick);
    expect(adj[3]).toBe(8990); // the busting move keeps its raw value
    expect(decide({ lambda: 1, maxGap: 1000 }, lovesEmpties, sb, r, moves, [8900, 8890, 9000, 8990], pick)).not.toBe(3);
    // the same position with 12 cards to come: the gate
    const late = position([['5', '6'], ['2', '9'], [], ['3']], [1, 1, 1, 1, 1, 1, 1, 1, 1, 3]);
    expect(late.n).toBe(RERANK_MIN_CARDS_TO_COME - 1);
    expect(rerankValues({ lambda: 1, maxGap: 200 }, cash, cr, late, r, moves, values, pick)).toBe(values);
    const edge = position([['5', '6'], ['2', '9'], [], ['3']], [1, 1, 1, 1, 1, 1, 2, 1, 1, 3]);
    expect(edge.n).toBe(RERANK_MIN_CARDS_TO_COME);
    expect(decide({ lambda: 1, maxGap: 200 }, cash, edge, r, moves, values, pick)).toBe(0);
  });
});

describe('re-ranker – one choke point, off by default, gated', () => {
  const ON = { lambda: 1, maxGap: RERANK_DEFAULT_GAP };
  const { ponderExpanded: _idle, ...ENDGAME_NO_IDLE } = OPTIMAL_SIM_SEARCH.endgame!;
  const SIM_NO_IDLE = { ...OPTIMAL_SIM_SEARCH, endgame: ENDGAME_NO_IDLE };

  it('λ = 0 is production bit for bit on fresh mid-game positions; the counters stay untouched by a production searcher', { timeout: 120_000 }, () => {
    const prod = createSearchV2(loadValueModel(model), cr, OPTIMAL_SIM_SEARCH);
    const zero = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: { lambda: 0, maxGap: 200 } });
    const before = { ...RERANK_COUNTERS };
    let compared = 0;
    for (const deckIndex of [2, 3]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (let i = 0; i + 1 + RERANK_MIN_CARDS_TO_COME <= deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const a = prod.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        const b = zero.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        expect(b).toBe(a);
        compared++;
        const res = applyCard(state, rank, decode(a), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
        if (!res.ok) throw new Error(`deck ${deckIndex} card ${i + 1}: ${res.error.message}`);
        state = res.state;
      }
    }
    expect(compared).toBeGreaterThan(60);
    expect(RERANK_COUNTERS).toEqual(before);
  });

  it('knob absent = production at the root choke point: on ≥ 30 mid-game positions pickBest with the key absent, undefined or λ = 0 returns production\'s pick for the same root values; the fitted knob acts only through rerankValues', { timeout: 180_000 }, () => {
    const prod = createSearchV2(loadValueModel(model), cr, OPTIMAL_SIM_SEARCH);
    const undef = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: undefined });
    const zero = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: { lambda: 0, maxGap: RERANK_DEFAULT_GAP } });
    const on = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: ON });
    expect(prod.rerank).toBeNull();
    expect(undef.rerank).toBeNull();
    const buf = new Int32Array(64);
    let compared = 0;
    let moved = 0;
    for (const deckIndex of [7, 8]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (let i = 0; i + 1 + RERANK_MIN_CARDS_TO_COME <= deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const s = compactFromGame(state, rank, GAME_RULES);
        const k = prod.rootMoveList(s, r, buf);
        const moves = buf.slice(0, k);
        let m = moves[0]!;
        if (k >= 2) {
          const values = prod.search(s, r, moves, Infinity).values;
          const snapshot = Array.from(values);
          const p = prod.pickBest(s, r, moves, values);
          expect(undef.pickBest(s, r, moves, values)).toBe(p);
          expect(zero.pickBest(s, r, moves, values)).toBe(p);
          expect(pickLikeProduction(s, r, Array.from(moves), values)).toBe(p); // an independent copy of pickByValue
          const adj = rerankValues(ON, RERANKER_V1, cr, s, r, moves, values, p);
          const q = on.pickBest(s, r, moves, values);
          expect(q).toBe(adj === values ? p : pickLikeProduction(s, r, Array.from(moves), adj));
          if (q !== p) moved++;
          expect(Array.from(values)).toEqual(snapshot); // nobody writes into the searcher's values
          compared++;
          m = moves[p]!;
        }
        const res = applyCard(state, rank, decode(m), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
        if (!res.ok) throw new Error(`deck ${deckIndex} card ${i + 1}: ${res.error.message}`);
        state = res.state;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(30);
    if (!fitted) expect(moved).toBe(0);
  });

  it('with the knob on, the pre-search consumer and the simulation play the same move on fresh positions (and production is unchanged next to them)', { timeout: 180_000 }, () => {
    const simOn = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_SIM_SEARCH, rerank: ON });
    const simOff = createSearchV2(loadValueModel(model), cr, OPTIMAL_SIM_SEARCH);
    // the app's worker knows nothing of the knob: it delivers values, the consumer's pickBest re-ranks
    const worker = createSearchV2(loadValueModel(model), cr, OPTIMAL_WORKER_SEARCH);
    const liveOn = { ...OPTIMAL_LIVE_SEARCH, rerank: ON };
    let checked = 0;
    let changes = 0;
    for (const deckIndex of [0, 1]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (let i = 0; i + 1 + RERANK_MIN_CARDS_TO_COME <= deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const on = simOn.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        const off = simOff.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        if (on !== off) changes++;
        if (i % 3 === 1 || on !== off) {
          const step = [...ponderSteps(worker, compactFromGame(state, null, GAME_RULES))].find((st) => st.rank === r);
          if (step) {
            const ruled = recommendMoveV2(state, rank, { model, search: liveOn, precomputed: step.precomputed, timeBudgetMs: 0 });
            const plain = recommendMoveV2(state, rank, { model, search: OPTIMAL_LIVE_SEARCH, precomputed: step.precomputed, timeBudgetMs: 0 });
            expect(ruled.search?.source).toBe('ponder');
            expect(labelOf(ruled.move), `deck ${deckIndex} card ${i + 1} (${rank}), rerank on`).toBe(label(on));
            expect(labelOf(ruled.alternatives[0]!.move)).toBe(label(on));
            expect(labelOf(plain.move), `deck ${deckIndex} card ${i + 1} (${rank}), rerank off`).toBe(label(off));
            checked++;
          }
        }
        const res = applyCard(state, rank, decode(on), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
        if (!res.ok) throw new Error(`deck ${deckIndex} card ${i + 1}: ${res.error.message}`);
        state = res.state;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(20);
    // with fitted weights the knob does change decisions on these two TRAIN decks (deterministic); a placeholder changes none
    if (fitted) expect(changes).toBeGreaterThan(0);
    else expect(changes).toBe(0);
  });

  it('never changes a decision with 12 or fewer cards still to come (the exact window and its edge belong to the solver)', { timeout: 120_000 }, () => {
    const prod = createSearchV2(loadValueModel(model), cr, SIM_NO_IDLE);
    const cand = createSearchV2(loadValueModel(model), cr, { ...SIM_NO_IDLE, rerank: { lambda: 5, maxGap: 5000 } });
    const before = RERANK_COUNTERS.pastGate;
    let compared = 0;
    for (const deckIndex of [4, 5, 6]) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, deckIndex)), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (let i = 0; i < deck.length && !state.gameOver; i++) {
        const r = deck[i]!;
        const rank = RANKS[r]!;
        const s = compactFromGame(state, rank, GAME_RULES);
        const a = prod.chooseForSimulation(compactFromGame(state, rank, GAME_RULES), r);
        if (s.n <= RERANK_MIN_CARDS_TO_COME - 1) {
          const b = cand.chooseForSimulation(s, r);
          expect(b).toBe(a);
          compared++;
        }
        const res = applyCard(state, rank, decode(a), { recommendedMove: null, reason: 'test', decisionTimeMs: null, timestamp: i }, GAME_RULES);
        if (!res.ok) throw new Error(`deck ${deckIndex} card ${i + 1}: ${res.error.message}`);
        state = res.state;
      }
    }
    expect(compared).toBeGreaterThan(30);
    expect(RERANK_COUNTERS.pastGate).toBe(before);
  });
});
