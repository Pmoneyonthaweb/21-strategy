/**
 * EXACT ENDGAME SOLVER – correctness.
 *
 * The optimised solver uses lane sorting, column future-equivalence classes (per tree level), a reduced
 * streak, move dominance and a persistent memo. Every one of those is checked here the blunt way: by
 * comparing its values with a brute-force enumeration of every card order and every legal move (all
 * Hold/target pairs, exact streak, no memo) on randomly generated positions, under many rule variants.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GAME_RULES, withRules, type GameRules } from '../config/gameRules';
import { createRng } from '../engine/cards';
import { CODE_SPACE, RANK_STRIDE } from '../engine/columnTable';
import { createCompactState, encodeMove, enumerateMoves, getCompactRules, type CompactRules, type CompactState } from '../engine/compactGame';
import { EndgameSolver, MS_REPS_PER_GENERATION } from '../engine/endgameSolver';
import { createSearchV2, EXACT_ORACLE_SEARCH, OPTIMAL_SIM_SEARCH } from '../engine/strategyEngineV2';
import { loadValueModel, type ValueModelData } from '../engine/valueModel';
import { NF, NUM_PHASES } from '../engine/features';
import { referenceValues } from './endgameReference';
import { cards } from './testUtils';
import { columnToCode } from '../engine/columnTable';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const ZERO_MODEL: ValueModelData = {
  name: 'zero',
  version: 0,
  profileId: 'SCORE',
  profileKey: 'SCORE',
  featureCount: NF,
  phases: NUM_PHASES,
  weights: new Array<number>(NF * NUM_PHASES).fill(0),
  provenance: { trainedAt: '', trainSet: '', states: 0, rolloutsPerState: 0, rolloutPolicy: '', iteration: 0, streakFormula: 'ON_A_ROLL', stackingMode: 'HIGHEST_ONLY' },
};

/** A random (not necessarily reachable) position with `k` cards still to come, the first of which is `r`. */
function randomPosition(rng: () => number, k: number, cr: CompactRules): { s: CompactState; r: number } {
  const T = cr.table;
  const codes = [0, 0, ...T.reachable.filter((c) => T.count[c]! <= 4)];
  const s = createCompactState(4);
  for (let c = 0; c < 4; c++) s.cols[c] = codes[Math.floor(rng() * codes.length)]!;
  const pool: number[] = [];
  for (let r = 0; r < NR; r++) for (let i = 0; i < cr.rules.deckComposition[r]!; i++) pool.push(r);
  for (let i = 0; i < k; i++) {
    const j = Math.floor(rng() * pool.length);
    s.deck[pool[j]!]!++;
    pool.splice(j, 1);
  }
  s.holds = Math.floor(rng() * (cr.rules.maxHolds + 1));
  s.holdsUsed = cr.rules.maxHolds - s.holds;
  s.busts = Math.floor(rng() * cr.maxLives);
  s.streak = Math.floor(rng() * 5);
  s.score = Math.floor(rng() * 20) * 400;
  let r = 0;
  do r = Math.floor(rng() * NR);
  while (s.deck[r] === 0);
  s.deck[r]!--;
  s.n = k - 1;
  return { s, r };
}

function expectSolverMatchesReference(rules: GameRules, k: number, positions: number, seed: number, useMemo: boolean, research: ConstructorParameters<typeof EndgameSolver>[1] = {}): void {
  const cr = getCompactRules(rules);
  const solver = new EndgameSolver(cr, { memoSizeLog2: 16, ...research });
  const rng = createRng(seed);
  const buf = new Int32Array(64);
  for (let t = 0; t < positions; t++) {
    const { s, r } = randomPosition(rng, k, cr);
    const n = enumerateMoves(s, r, 1, cr, buf);
    const moves = buf.subarray(0, n);
    const ref = referenceValues(s, r, moves, cr, useMemo);
    const res = solver.solve(s, r, moves);
    expect(res.telemetry.complete).toBe(true);
    for (let i = 0; i < n; i++) {
      if (Math.abs(res.values[i]! - ref[i]!) > 1e-6) {
        throw new Error(`mismatch (${rules.streakFormula}/${rules.streakBeyondTable}) cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} r=${r} holds=${s.holds} busts=${s.busts} streak=${s.streak} move=${moves[i]}: solver ${res.values[i]} vs brute force ${ref[i]}`);
      }
    }
  }
}

const VARIANTS: [string, GameRules][] = [
  ['configured rules (ON A ROLL 0/250/500, 4th+ repeats +500)', GAME_RULES],
  ['4th+ consecutive score pays 0', withRules({ streakBeyondTable: 'ZERO' })],
  ['4th+ restarts the table', withRules({ streakBeyondTable: 'RESTART' })],
  ['longer, increasing table 0/250/500/750/1000', withRules({ streakBonusTable: [0, 250, 500, 750, 1000] })],
  ['no streak bonus', withRules({ streakFormula: 'NONE' })],
  ['multiplier formula (depends on hand value and streak)', withRules({ streakFormula: 'HYPOTHETICAL_MULTIPLIER_25' })],
  ['escalating formula (unbounded in the streak)', withRules({ streakFormula: 'HYPOTHETICAL_ESCALATING_200' })],
  ['additive stacking', withRules({ stacking: { mode: 'ADDITIVE' } })],
  ['Perfect bonus forfeited by a Hold', withRules({ perfectBonusRequiresNoHolds: true })],
  ['a Hold resets the streak (dominance pruning must switch itself off)', withRules({ streak: { resetOnHold: true } })],
  ['busted lanes stay dead on the board', withRules({ bustClearsColumn: false })],
  ['one Hold, two lives', withRules({ maxHolds: 1, maxLives: 2 })],
];

describe('exact endgame solver = brute force', () => {
  for (const [name, rules] of VARIANTS) {
    it(`${name}: 4 cards, pure brute force`, () => {
      expectSolverMatchesReference(rules, 4, 40, 101, false);
    }, 120_000);
  }
  it('configured rules: 5 cards, pure brute force', () => {
    expectSolverMatchesReference(GAME_RULES, 5, 20, 202, false);
  }, 120_000);
  it('the naive full-state memo reference equals pure brute force (so it can stand in for it on bigger positions)', () => {
    const cr = getCompactRules(GAME_RULES);
    const rng = createRng(303);
    const buf = new Int32Array(64);
    for (let t = 0; t < 40; t++) {
      const { s, r } = randomPosition(rng, 4, cr);
      const n = enumerateMoves(s, r, 1, cr, buf);
      const a = referenceValues(s, r, buf.subarray(0, n), cr, false);
      const b = referenceValues(s, r, buf.subarray(0, n), cr, true);
      for (let i = 0; i < n; i++) expect(b[i]!).toBeCloseTo(a[i]!, 9);
    }
  });
  // Bigger positions against the full-state memo reference (kept small: the references are slow by design;
  // `npx tsx scripts/verifyEndgame.ts` runs the same comparison on thousands of positions up to 8 cards).
  for (const [name, rules] of [VARIANTS[0]!, VARIANTS[9]!]) {
    it(`${name}: 6 cards vs the full-state memo reference`, () => {
      expectSolverMatchesReference(rules, 6, 6, 404, true);
    }, 240_000);
  }
});

describe('phase-15 research options (multiset lane partitions, streak-by-board) – exact, off by default', () => {
  const RESEARCH = { multisetPartition: true, streakByBoard: true };
  it('match brute force under every rule variant (4 cards)', () => {
    for (const [, rules] of [...VARIANTS, ['a non-scoring card keeps the streak', withRules({ streak: { resetOnNonScoringCard: false } })] as [string, GameRules]]) {
      expectSolverMatchesReference(rules, 4, 15, 505, false, RESEARCH);
    }
  }, 240_000);
  it('are bit-identical to the default solver on 8-card positions (persistent memos, every legal move)', () => {
    const cr = getCompactRules(GAME_RULES);
    const base = new EndgameSolver(cr, { memoSizeLog2: 16 });
    const variants = [{ multisetPartition: true }, { streakByBoard: true }, RESEARCH].map((o) => new EndgameSolver(cr, { memoSizeLog2: 16, ...o }));
    const rng = createRng(606);
    const buf = new Int32Array(64);
    for (let t = 0; t < 12; t++) {
      const { s, r } = randomPosition(rng, 8, cr);
      const n = enumerateMoves(s, r, 1, cr, buf);
      const moves = buf.subarray(0, n);
      const ref = base.solve(s, r, moves).values;
      for (const v of variants) {
        const res = v.solve(s, r, moves);
        expect(res.telemetry.complete).toBe(true);
        for (let i = 0; i < n; i++) expect(res.values[i] === ref[i]).toBe(true); // === : a game-ending bust may be −0 vs +0
      }
    }
  }, 240_000);

  /** The multiset partition by per-code STRING signatures over all ranks at once – the phase-15 original, as a reference. */
  function referenceMsRep(cr: CompactRules, deck: number[], memo: Map<string, Uint16Array>): Uint16Array {
    const key = deck.join(',');
    let rep = memo.get(key);
    if (rep) return rep;
    rep = new Uint16Array(CODE_SPACE);
    const T = cr.table;
    const ranks: number[] = [];
    const kids: Uint16Array[] = [];
    for (let r = 0; r < NR; r++) {
      if (deck[r] === 0) continue;
      ranks.push(r);
      const sub = deck.slice();
      sub[r]!--;
      kids.push(referenceMsRep(cr, sub, memo));
    }
    if (ranks.length > 0) {
      const firstOf = new Map<string, number>();
      for (let c = 0; c < CODE_SPACE; c++) {
        if (!T.valid[c]) continue;
        let sig = '';
        for (let k = 0; k < ranks.length; k++) {
          const i = c * RANK_STRIDE + ranks[k]!;
          sig += `${T.flags[i]}:${T.points[i]}:${kids[k]![T.next[i]!]}|`;
        }
        if (!firstOf.has(sig)) firstOf.set(sig, c);
        rep[c] = firstOf.get(sig)!;
      }
    }
    memo.set(key, rep);
    return rep;
  }
  const deckKeyOf = (deck: number[]) => deck.reduce((a, c, r) => a + c * 8 ** r, 0);
  const randomDeck = (rng: () => number, cr: CompactRules, k: number): number[] => {
    const pool: number[] = [];
    for (let r = 0; r < NR; r++) for (let i = 0; i < cr.rules.deckComposition[r]!; i++) pool.push(r);
    const deck = new Array<number>(NR).fill(0);
    for (let i = 0; i < k; i++) deck[pool.splice(Math.floor(rng() * pool.length), 1)[0]!]!++;
    return deck;
  };
  type MsInternals = { msRep(deckKey: number): Uint16Array; multisetPartitions: number };

  it('integer partition refinement = the per-code string signatures, on every sub-multiset of random decks (rule variants too)', () => {
    for (const rules of [GAME_RULES, withRules({ streakBeyondTable: 'ZERO' }), withRules({ bustClearsColumn: false }), withRules({ maxHolds: 1, maxLives: 2 })]) {
      const cr = getCompactRules(rules);
      const solver = new EndgameSolver(cr, { memoSizeLog2: 10, multisetPartition: true }) as unknown as MsInternals;
      const memo = new Map<string, Uint16Array>();
      const rng = createRng(1515);
      for (let t = 0; t < 12; t++) referenceMsRep(cr, randomDeck(rng, cr, 1 + (t % 9)), memo);
      expect(memo.size).toBeGreaterThan(300);
      for (const [key, ref] of memo) {
        const got = solver.msRep(deckKeyOf(key.split(',').map(Number)));
        expect(got.length).toBe(ref.length);
        for (let c = 0; c < CODE_SPACE; c++) if (got[c] !== ref[c]) throw new Error(`deck ${key}: code ${c} → ${got[c]} (reference ${ref[c]})`);
      }
    }
  }, 240_000);

  it('the multiset partition cache is bounded (two generations) and a rebuilt partition is identical', () => {
    const cr = getCompactRules(GAME_RULES);
    const solver = new EndgameSolver(cr, { memoSizeLog2: 10, multisetPartition: true }) as unknown as MsInternals;
    const rng = createRng(2626);
    const first = randomDeck(rng, cr, 13);
    const kept = Uint16Array.from(solver.msRep(deckKeyOf(first)));
    let decks = 0;
    // every 13-card deck brings hundreds to thousands of sub-multisets: far more than two generations in total
    for (; decks < 60; decks++) {
      solver.msRep(deckKeyOf(randomDeck(rng, cr, 13)));
      expect(solver.multisetPartitions).toBeLessThanOrEqual(2 * MS_REPS_PER_GENERATION);
    }
    expect(solver.multisetPartitions).toBeGreaterThan(MS_REPS_PER_GENERATION);
    expect(Array.from(solver.msRep(deckKeyOf(first)))).toEqual(Array.from(kept));
  }, 240_000);

  it('SearchV2.solveEndgame with `endgame.reductions` gives the same values as without (10 positions of 9–11 cards)', () => {
    const cr = getCompactRules(GAME_RULES);
    const vm = loadValueModel(ZERO_MODEL);
    const endgame = { maxCards: 12, maxExpanded: Infinity };
    const plain = createSearchV2(vm, cr, { ...OPTIMAL_SIM_SEARCH, endgame });
    const reduced = createSearchV2(vm, cr, { ...OPTIMAL_SIM_SEARCH, endgame: { ...endgame, reductions: true } });
    const rng = createRng(1111);
    const buf = new Int32Array(64);
    let compared = 0;
    let plainStates = 0;
    let reducedStates = 0;
    // a random board can need 10^8 states at 11 cards (memo thrash): such positions are skipped, not solved – the
    // unreduced solve gets 2,000,000 states (the simulation's ponder budget), the reduced one is never cut short
    for (let t = 0; compared < 10; t++) {
      expect(t).toBeLessThan(40);
      const { s, r } = randomPosition(rng, 9 + (compared % 3), cr); // 9, 10, 11 cards including the incoming one
      const n = enumerateMoves(s, r, 1, cr, buf);
      const moves = buf.subarray(0, n);
      const p0 = plain.endgameStats.expanded;
      const a = plain.solveEndgame(s, r, moves, Infinity, 2_000_000);
      if (!a) continue;
      const r0 = reduced.endgameStats.expanded;
      const b = reduced.solveEndgame(s, r, moves, Infinity, Infinity);
      expect(b).not.toBeNull();
      for (let i = 0; i < n; i++) expect(b![i] === a[i]).toBe(true); // === : a game-ending bust may be −0 vs +0
      plainStates += plain.endgameStats.expanded - p0;
      reducedStates += reduced.endgameStats.expanded - r0;
      compared++;
    }
    // the knob really switches the reductions on: the same solves need fewer states
    expect(reducedStates).toBeLessThan(plainStates);
  }, 600_000);
});

describe('generic V2 search – transposition values (bug found in phase 4)', () => {
  const cr = getCompactRules(GAME_RULES);
  const exactCfg = { ...EXACT_ORACLE_SEARCH, ttSizeLog2: 16 };

  it('with relative node values the full-depth search equals brute force', () => {
    const search = createSearchV2(loadValueModel(ZERO_MODEL), cr, { ...exactCfg, relativeValues: true });
    const rng = createRng(505);
    const buf = new Int32Array(64);
    for (let t = 0; t < 16; t++) {
      const { s, r } = randomPosition(rng, 5, cr);
      const n = enumerateMoves(s, r, 1, cr, buf);
      const ref = referenceValues(s, r, buf.subarray(0, n), cr, false);
      const res = search.search(s, r, buf.subarray(0, n), Infinity, Infinity);
      expect(res.telemetry.exact).toBe(true);
      for (let i = 0; i < n; i++) expect(res.values[i]! - s.score).toBeCloseTo(ref[i]!, 6);
    }
  }, 120_000);

  it('the phase-3 behaviour (absolute values, banked score not in the key) is measurably wrong – kept only as a frozen baseline', () => {
    const legacy = createSearchV2(loadValueModel(ZERO_MODEL), cr, { ...exactCfg, relativeValues: false });
    const rng = createRng(505);
    const buf = new Int32Array(64);
    let wrong = 0;
    for (let t = 0; t < 16; t++) {
      const { s, r } = randomPosition(rng, 5, cr);
      const n = enumerateMoves(s, r, 1, cr, buf);
      const ref = referenceValues(s, r, buf.subarray(0, n), cr, false);
      const res = legacy.search(s, r, buf.subarray(0, n), Infinity, Infinity);
      for (let i = 0; i < n; i++) if (Math.abs(res.values[i]! - s.score - ref[i]!) > 1e-6) { wrong++; break; }
    }
    expect(wrong).toBeGreaterThan(3);
  }, 120_000);
});

function position(cols: string[], deck: Partial<Record<number, number>>, opts: { holds?: number; busts?: number; streak?: number } = {}, rules = GAME_RULES): CompactState {
  const s = createCompactState(4);
  cols.forEach((c, i) => (s.cols[i] = columnToCode(cards(c))));
  let n = 0;
  for (const [r, k] of Object.entries(deck)) {
    s.deck[Number(r)] = k!;
    n += k!;
  }
  s.n = n;
  s.holds = opts.holds ?? rules.maxHolds;
  s.holdsUsed = rules.maxHolds - s.holds;
  s.busts = opts.busts ?? 0;
  s.streak = opts.streak ?? 0;
  return s;
}
const TEN = 9;
const ACE = 0;

describe('endgame mechanics', () => {
  it('a chain through the 4th consecutive score pays what the configured hypothesis says (no engine change needed)', () => {
    // Four lanes of 11 and four 10s left: every remaining card scores. 400×4 + 250 + 500 + (4th bonus) + Perfect.
    const expectations: [GameRules, number][] = [
      [GAME_RULES, 1600 + 250 + 500 + 1000 + 1000], // observed: the 4th consecutive clear pays +1,000
      [withRules({ streakBonusTable: [0, 250, 500], streakBeyondTable: 'REPEAT_LAST' }), 1600 + 250 + 500 + 500 + 1000], // the old phase-3–5 belief
      [withRules({ streakBonusTable: [0, 250, 500], streakBeyondTable: 'ZERO' }), 1600 + 250 + 500 + 0 + 1000],
      [withRules({ streakBonusTable: [0, 250, 500], streakBeyondTable: 'RESTART' }), 1600 + 250 + 500 + 0 + 1000],
      [withRules({ streakBonusTable: [0, 250, 500, 750] }), 1600 + 250 + 500 + 750 + 1000],
    ];
    for (const [rules, total] of expectations) {
      const cr = getCompactRules(rules);
      const solver = new EndgameSolver(cr, { memoSizeLog2: 12 });
      const s = position(['5,6', '9,2', '8,3', '7,4'], { [TEN]: 3 }, {}, rules); // the 4th ten is the incoming card
      const res = solver.solve(s, TEN, [encodeMove(-1, 0)]);
      expect(res.values[0]).toBe(total);
    }
  });

  it('a premium hand inside a streak carries the streak bonus (21 → five-card 21 = 400 + 1,000 + 250)', () => {
    const cr = getCompactRules(GAME_RULES);
    const solver = new EndgameSolver(cr, { memoSizeLog2: 12 });
    const s = position(['2,3,4,6', '5,6'], { 5: 1 }); // lane 1: four cards = 15, lane 2: 11; a 6 (index 5) still to come
    const res = solver.solve(s, TEN, [encodeMove(-1, 1), encodeMove(-1, 2)]);
    expect(res.values[0]).toBe(400 + 1000 + 250 + 1000); // 10 on the 11 (21), then 6 completes the five-card 21 ON A ROLL, + Perfect
    expect(res.values[1]).toBe(1000 + 1000); // 10 parked on an empty lane: only the five-card 21 (isolated) + Perfect
  });

  it('STAY protects the Perfect bonus when every lane busts', () => {
    const cr = getCompactRules(GAME_RULES);
    const solver = new EndgameSolver(cr, { memoSizeLog2: 12 });
    const s = position(['T,2', 'T,3', 'T,4', 'T,5'], { 4: 1 }, { holds: 1 }); // a 5 (index 4) is the last card
    const buf = new Int32Array(64);
    const k = enumerateMoves(s, TEN, 1, cr, buf);
    const res = solver.solve(s, TEN, buf.subarray(0, k));
    let bi = 0;
    for (let i = 1; i < k; i++) if (res.values[i]! > res.values[bi]!) bi = i;
    expect(buf[bi]! >> 3).toBeGreaterThan(0); // the best move uses a Hold
    expect(res.values[bi]).toBe(1000); // Perfect bonus kept
    expect(res.values[0]).toBe(0); // busting forfeits it and nothing else scores
  });

  it('terminal-deck planning: BUILD → SCORE → SCORE beats SCORE → BUILD → SCORE', () => {
    // Lanes 6 · 10 · – · –; an Ace arrives, then one more Ace and one 10 in unknown order.
    //   SCORE now (Ace on the 10): +400, the next two cards can only produce one more, ISOLATED 21 → 800
    //   BUILD (Ace on an empty lane): whichever card comes next scores, and so does the last one ON A ROLL → 1,050
    const cr = getCompactRules(GAME_RULES);
    const solver = new EndgameSolver(cr, { memoSizeLog2: 12 });
    const s = position(['6', 'T'], { [ACE]: 1, [TEN]: 1 });
    const buf = new Int32Array(64);
    const k = enumerateMoves(s, ACE, 1, cr, buf);
    const moves = Array.from(buf.subarray(0, k));
    const res = solver.solve(s, ACE, moves);
    const ref = referenceValues(s, ACE, moves, cr, false);
    for (let i = 0; i < k; i++) expect(res.values[i]!).toBeCloseTo(ref[i]!, 9);
    expect(res.values[moves.indexOf(encodeMove(-1, 1))]).toBe(800 + 1000); // score now
    expect(res.values[moves.indexOf(encodeMove(-1, 2))]).toBe(1050 + 1000); // build first
    // and the plan for the next card is available for the debug view / pondering
    const after = position(['6', 'T', 'A'], { [ACE]: 1, [TEN]: 1 });
    const plan = solver.planNextCard(after, (st, r, out) => enumerateMoves(st, r, 1, cr, out))!;
    expect(plan.map((p) => [p.rank, p.scores, p.reward])).toEqual([
      [ACE, true, 400],
      [TEN, true, 400],
    ]);
  });

  it('lane order does not matter (canonicalisation) and equivalent lanes are one move', () => {
    const cr = getCompactRules(GAME_RULES);
    const solver = new EndgameSolver(cr, { memoSizeLog2: 14 });
    const a = position(['5,6', 'T,9', 'T,6', '8'], { 1: 1, 4: 1, [TEN]: 2, [ACE]: 1 });
    const b = position(['8', 'T,6', '5,6', 'T,9'], { 1: 1, 4: 1, [TEN]: 2, [ACE]: 1 });
    const va = solver.solve(a, TEN, [encodeMove(-1, 0), encodeMove(-1, 1), encodeMove(-1, 2), encodeMove(-1, 3)]).values;
    const vb = solver.solve(b, TEN, [encodeMove(-1, 2), encodeMove(-1, 3), encodeMove(-1, 1), encodeMove(-1, 0)]).values;
    for (let i = 0; i < 4; i++) expect(vb[i]).toBe(va[i]);
  });
});

describe('memo: persistence, interruption, budget', () => {
  const cr = getCompactRules(GAME_RULES);
  const start = () => position(['5,6', 'T,9', 'T,6', '8,4'], { [ACE]: 1, 1: 1, 2: 1, 4: 2, 6: 1, [TEN]: 3 }, { holds: 2 });

  it('an interrupted solve reports incomplete, respects the budget, and resumes to the same exact values', () => {
    const buf = new Int32Array(64);
    const s = start();
    const k = enumerateMoves(s, 7, 1, cr, buf);
    const moves = buf.subarray(0, k);
    const fresh = new EndgameSolver(cr, { memoSizeLog2: 16 });
    const full = fresh.solve(s, 7, moves);
    expect(full.telemetry.complete).toBe(true);
    expect(full.telemetry.expanded).toBeGreaterThan(2000);

    // ~15 slices. (A slice can only end when the search enters a node with ≥ 4 cards left – smaller
    // subtrees always finish and are memoised – so every slice makes progress, however short it is.)
    const slice = Math.max(2000, Math.ceil(full.telemetry.expanded / 15));
    const chunked = new EndgameSolver(cr, { memoSizeLog2: 16 });
    let res = chunked.solve(s, 7, moves, Infinity, slice);
    expect(res.telemetry.complete).toBe(false);
    expect(res.telemetry.expanded).toBeLessThan(slice + 4000); // overshoot ≤ one uninterruptible low-level subtree
    const progressAfterOne = chunked.memoFilled();
    expect(progressAfterOne).toBeGreaterThan(0);
    let calls = 1;
    while (!res.telemetry.complete && calls < 400) {
      res = chunked.solve(s, 7, moves, Infinity, slice);
      calls++;
    }
    expect(res.telemetry.complete).toBe(true);
    expect(calls).toBeGreaterThan(2);
    for (let i = 0; i < k; i++) expect(res.values[i]).toBe(full.values[i]);
  }, 300_000);

  it('after the first endgame decision the following ones are memo hits (warm solve expands almost nothing)', () => {
    const buf = new Int32Array(64);
    const s = start();
    const k = enumerateMoves(s, 7, 1, cr, buf);
    const solver = new EndgameSolver(cr, { memoSizeLog2: 16 });
    const first = solver.solve(s, 7, buf.subarray(0, k));
    const again = solver.solve(s, 7, buf.subarray(0, k));
    expect(again.telemetry.expanded).toBe(0);
    for (let i = 0; i < k; i++) expect(again.values[i]).toBe(first.values[i]);
    // memo shared across DIFFERENT partitions stays exact: solve a sub-position directly with a fresh solver
    const sub = position(['5,6', 'T,9', 'T,6', '8,4,8'], { [ACE]: 1, 1: 1, 2: 1, 4: 2, 6: 1, [TEN]: 2 }, { holds: 2 });
    const k2 = enumerateMoves(sub, TEN, 1, cr, buf);
    const warm = solver.solve(sub, TEN, buf.subarray(0, k2));
    const cold = new EndgameSolver(cr, { memoSizeLog2: 16 }).solve(sub, TEN, buf.subarray(0, k2));
    expect(warm.telemetry.expanded).toBeLessThan(cold.telemetry.expanded / 4);
    for (let i = 0; i < k2; i++) expect(warm.values[i]!).toBeCloseTo(cold.values[i]!, 9);
  }, 300_000);

  it('a tiny memo (constant eviction) still returns exact values', () => {
    const buf = new Int32Array(64);
    const s = position(['5,6', 'T,9', 'T,6', '8,4'], { [ACE]: 1, 2: 1, 4: 1, 6: 1, [TEN]: 2 }, { holds: 1 });
    const k = enumerateMoves(s, 7, 1, cr, buf);
    const big = new EndgameSolver(cr, { memoSizeLog2: 16 }).solve(s, 7, buf.subarray(0, k));
    const tiny = new EndgameSolver(cr, { memoSizeLog2: 7 }).solve(s, 7, buf.subarray(0, k));
    expect(tiny.telemetry.expanded).toBeGreaterThan(big.telemetry.expanded); // it really did evict
    for (let i = 0; i < k; i++) expect(tiny.values[i]!).toBeCloseTo(big.values[i]!, 9);
  }, 120_000);
});

describe('no TEST-set leakage', () => {
  it('nothing that fits, tunes or mines positions touches the TEST decks', () => {
    const root = process.cwd();
    const files = ['scripts/train.ts', 'scripts/tune.ts', 'scripts/regret.ts', 'scripts/profileExact.ts', 'scripts/trainStreakModels.cmd', 'scripts/trainModeModels.cmd', 'scripts/tuneLoop.ps1', 'src/training/rollouts.ts', 'src/training/fit.ts'];
    for (const f of files) {
      const text = readFileSync(join(root, f), 'utf8');
      expect(text, f).not.toMatch(/DECK_SETS\.TEST/);
      expect(text, f).not.toMatch(/--set\s+test/i);
    }
  });
});
