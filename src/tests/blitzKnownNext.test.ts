/**
 * 21 Blitz P2: planning with a KNOWN next card (the player looked at it). The exact solver and the search must
 * condition the root on that card exactly – and knowing nothing must reproduce the unconditioned engine bit for bit.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES } from '../config/gameRules';
import { BLITZ_RULES } from '../config/blitzRules';
import { createRng } from '../engine/cards';
import { columnToCode } from '../engine/columnTable';
import { STEP, compactApply, copyCompact, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, type CompactRules, type CompactState } from '../engine/compactGame';
import { EndgameSolver } from '../engine/endgameSolver';
import { createSearchV2, EXACT_ORACLE_SEARCH, OPTIMAL_SIM_SEARCH } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { MODEL } from '../strategies/generated/streak-full-v2';
import { referenceValues } from './endgameReference';
import { cards } from './testUtils';

/**
 * Brute-force CONDITIONAL value of move `m` for card `r` when the next card is known to be `y`: the move's own gain
 * plus the best value over y's moves in the resulting position (the reference solver from there on).
 */
function conditionalReference(root: CompactState, r: number, m: number, y: number, cr: CompactRules): number {
  const s = createCompactState(root.cols.length);
  copyCompact(root, s);
  const gained = compactApply(s, r, moveHold(m), moveTarget(m), cr);
  if (STEP.gameOver) return gained;
  s.deck[y]!--;
  s.n--;
  const buf = new Int32Array(64);
  const k = enumerateMoves(s, y, 1, cr, buf);
  const vals = referenceValues(s, y, buf.subarray(0, k), cr, true);
  return gained + Math.max(...vals);
}

function randomPosition(rng: () => number, k: number, cr: CompactRules, withWild: boolean): { s: CompactState; r: number } {
  const s = createCompactState(4);
  const T = cr.table;
  const pool = T.reachable.filter((c) => T.count[c]! <= 3);
  for (let t = 0; t < 4; t++) s.cols[t] = rng() < 0.3 ? 0 : pool[Math.floor(rng() * pool.length)]!;
  s.deck.fill(0);
  let n = 0;
  if (withWild) {
    s.deck[10] = 1;
    n = 1;
  }
  while (n < k) {
    s.deck[Math.floor(rng() * 10)]!++;
    n++;
  }
  s.busts = Math.floor(rng() * 3);
  s.streak = Math.floor(rng() * 3);
  s.holds = cr.rules.maxHolds > 0 && rng() < 0.5 ? 1 : 0;
  s.holdsUsed = cr.rules.maxHolds - s.holds;
  let r = 0;
  do r = Math.floor(rng() * cr.nr);
  while (s.deck[r] === 0);
  s.deck[r]!--;
  s.n = k - 1;
  return { s, r };
}

describe('exact endgame solver with a known next card', () => {
  for (const [name, rules] of [['Blitz', BLITZ_RULES], ['Triumph', GAME_RULES]] as const) {
    it(`${name}: solver(known = y) = brute-force conditional value, every y in the deck`, () => {
      const cr = getCompactRules(rules);
      const rng = createRng(name === 'Blitz' ? 9001 : 9002);
      const buf = new Int32Array(64);
      let checked = 0;
      for (let p = 0; p < 25; p++) {
        const { s, r } = randomPosition(rng, 4, cr, name === 'Blitz');
        const solver = new EndgameSolver(cr, { memoSizeLog2: 16, safeOnly: name === 'Blitz' ? false : false });
        const k = enumerateMoves(s, r, 1, cr, buf);
        const moves = Array.from(buf.subarray(0, k));
        for (let y = 0; y < cr.nr; y++) {
          if (s.deck[y] === 0) continue;
          const res = solver.solve(s, r, moves, Infinity, Infinity, y);
          expect(res.telemetry.complete).toBe(true);
          for (let i = 0; i < k; i++) {
            const ref = conditionalReference(s, r, moves[i]!, y, cr);
            if (Math.abs(res.values[i]! - ref) > 1e-6) {
              throw new Error(`${name} cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} r=${r} known=${y} move=${moves[i]}: solver ${res.values[i]} vs reference ${ref}`);
            }
            checked++;
          }
        }
        // and the unconditioned value is the deck-weighted average of the conditioned ones (the memo is shared: the
        // conditioned solves must not have poisoned it)
        const plain = solver.solve(s, r, moves);
        for (let i = 0; i < k; i++) {
          let sum = 0;
          for (let y = 0; y < cr.nr; y++) {
            const c = s.deck[y]!;
            if (c === 0) continue;
            sum += c * solver.solve(s, r, moves, Infinity, Infinity, y).values[i]!;
          }
          expect(Math.abs(plain.values[i]! - sum / s.n)).toBeLessThan(1e-6);
        }
      }
      expect(checked).toBeGreaterThan(100);
    });
  }
  it('refuses a known card that is not in the deck', () => {
    const cr = getCompactRules(BLITZ_RULES);
    const s = createCompactState(4);
    s.deck.fill(0);
    s.deck[2] = 2;
    s.n = 2;
    const solver = new EndgameSolver(cr, { memoSizeLog2: 10 });
    expect(() => solver.solve(s, 4, [0], Infinity, Infinity, 7)).toThrow(/known next card/);
  });
});

describe('value search with a known next card', () => {
  it('exact (full-depth) search conditioned on y equals the solver conditioned on y; unconditioned search is unchanged', () => {
    const cr = getCompactRules(BLITZ_RULES);
    const vm = loadValueModel(MODEL);
    const search = createSearchV2(vm, cr, { ...EXACT_ORACLE_SEARCH, endgame: undefined, endgameTarget: undefined });
    const rng = createRng(31337);
    const buf = new Int32Array(64);
    for (let p = 0; p < 12; p++) {
      const { s, r } = randomPosition(rng, 4, cr, true);
      const solver = new EndgameSolver(cr, { memoSizeLog2: 16 });
      const k = search.rootMoveList(s, r, buf);
      const moves = Array.from(buf.subarray(0, k));
      const plainBefore = Array.from(search.search(s, r, moves, Infinity).values);
      for (let y = 0; y < cr.nr; y++) {
        if (s.deck[y] === 0) continue;
        const res = search.search(s, r, moves, Infinity, Infinity, Infinity, y);
        expect(res.telemetry.exact).toBe(true);
        const ex = solver.solve(s, r, moves, Infinity, Infinity, y).values;
        for (let i = 0; i < k; i++) expect(Math.abs(res.values[i]! - (ex[i]! + s.score))).toBeLessThan(1e-6);
      }
      // the conditioned searches share the transposition table with the plain one: the plain values must not change
      const plainAfter = Array.from(search.search(s, r, moves, Infinity).values);
      expect(plainAfter).toEqual(plainBefore);
    }
  });
  it('a known next card changes the decision when it should (a 10 known to follow: keep the 11-lane open)', () => {
    const cr = getCompactRules(BLITZ_RULES);
    const vm = loadValueModel(MODEL);
    const search = createSearchV2(vm, cr, { ...OPTIMAL_SIM_SEARCH, endgameTarget: undefined });
    const s = createCompactState(4);
    s.cols.set([columnToCode(cards('5,6')), columnToCode(cards('9,8')), columnToCode(cards('4,3')), 0]);
    s.deck.set([4, 4, 4, 4, 4, 4, 4, 4, 4, 14, 2]);
    s.deck[1]!--; // the incoming 2
    s.n = 51;
    const buf = new Int32Array(64);
    const k = search.rootMoveList(s, 1, buf);
    const moves = Array.from(buf.subarray(0, k));
    const known = search.rootValuesForSimulation(s, 1, moves, 9)!; // a ten follows for certain
    // with a ten next, the 11-lane (5,6) must stay at 11 so the ten makes 21: the 2 must NOT go to lane 0
    const best = moves[search.pickBest(s, 1, moves, known)]!;
    expect(moveTarget(best)).not.toBe(0);
    // and the value of playing the 2 on lane 0 is at least the 21 award worse than the best move
    const lane0 = moves.findIndex((m) => moveTarget(m) === 0 && moveHold(m) < 0);
    expect(known[lane0]!).toBeLessThan(known[moves.indexOf(best)]! - 200);
  });
});
