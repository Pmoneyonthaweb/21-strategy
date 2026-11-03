/**
 * 21 Blitz P1b: wild (black Jack) semantics and terminal awards across the three engines that must agree –
 * the column table / compact model, the exact endgame solver and the real game engine.
 */
import { describe, expect, it } from 'vitest';
import type { CardMove, GameState } from '../types/game';
import { GAME_RULES, withRules } from '../config/gameRules';
import { BLITZ_RULES, BLITZ_WILD_RANK, withBlitzRules } from '../config/blitzRules';
import { applyCard, checkInvariants, createInitialState } from '../engine/gameEngine';
import { createRng, rankAt, shuffledDeckIndices } from '../engine/cards';
import { F_BUST, F_CLEARS, F_SCORED, F_WILD, RANK_STRIDE, columnToCode, getColumnTable, scoreTypesFromFlags } from '../engine/columnTable';
import {
  STEP,
  compactApply,
  compactFromGame,
  createCompactState,
  encodeMove,
  enumerateMoves,
  getCompactRules,
  moveHold,
  moveTarget,
  terminalAwards,
} from '../engine/compactGame';
import { EndgameSolver } from '../engine/endgameSolver';
import { resetCompactForNewGame } from '../engine/simulator';
import { referenceValues } from './endgameReference';
import { cards, must, play, stateWithColumns } from './testUtils';

const W = BLITZ_WILD_RANK;

describe('Blitz column table: the wild row', () => {
  const T = getColumnTable(BLITZ_RULES);
  it('a wild on an EMPTY column is a scoring clear worth scoreWildClear (INFERRED rule)', () => {
    const i = 0 * RANK_STRIDE + W;
    expect(T.flags[i]! & F_BUST).toBe(0);
    expect(T.flags[i]! & (F_CLEARS | F_SCORED | F_WILD)).toBe(F_CLEARS | F_SCORED | F_WILD);
    expect(T.points[i]).toBe(200);
    expect(T.next[i]).toBe(0);
    expect(scoreTypesFromFlags(T.flags[i]!)).toEqual(['WILD']);
  });
  it('a wild never busts and always clears, on every reachable column, paying exactly 200 (wildCountsTowardsTotal = false)', () => {
    for (const code of T.reachable) {
      const i = code * RANK_STRIDE + W;
      expect(T.flags[i]! & F_BUST).toBe(0);
      expect(T.flags[i]! & F_CLEARS).toBe(F_CLEARS);
      expect(T.flags[i]! & F_WILD).toBe(F_WILD);
      expect(T.points[i]).toBe(200);
      expect(T.next[i]).toBe(0);
    }
  });
  it('with wildCountsTowardsTotal the wild also completes 21 / the fifth card (PROVISIONAL alternative)', () => {
    const rules = withBlitzRules({ blitz: { wildCountsTowardsTotal: true } });
    const Tc = getColumnTable(rules);
    const c15 = columnToCode(cards('T,5'));
    expect(Tc.points[c15 * RANK_STRIDE + W]).toBe(200 + 400);
    const c4 = columnToCode(cards('2,2,2,2'));
    // hard 8 with four cards: the wild is the fifth card (600) but cannot reach 21 (needs 13)
    expect(Tc.points[c4 * RANK_STRIDE + W]).toBe(200 + 600);
    const c4b = columnToCode(cards('2,3,4,5'));
    // hard 14, fifth card and 21 reachable: 200 + 400 + 600 (+0 for the FIVE_CARD_21 combo, scoreFiveCard21 = 0)
    expect(Tc.points[c4b * RANK_STRIDE + W]).toBe(200 + 400 + 600);
    expect(Tc.points[0 * RANK_STRIDE + W]).toBe(200);
  });
  it('the Triumph table keeps the wild row as a loud bust (no wild in the Triumph alphabet)', () => {
    const Tt = getColumnTable(GAME_RULES);
    expect(Tt.nr).toBe(10);
    for (const code of [0, ...Tt.reachable]) expect(Tt.flags[code * RANK_STRIDE + W]! & F_BUST).toBe(F_BUST);
  });
  it('ordinary Blitz hands: 21 = 400, five cards ≤ 21 = 600, five-card 21 = 1000 (additive), no three-sevens award', () => {
    const c = (s: string) => columnToCode(cards(s));
    expect(T.points[c('T,5') * RANK_STRIDE + 5]).toBe(400); // T+5+6
    expect(T.points[c('2,2,2,2') * RANK_STRIDE + 0]).toBe(600); // five cards, total 9
    expect(T.points[c('2,3,4,5') * RANK_STRIDE + 6]).toBe(1000); // 2+3+4+5+7
    expect(T.points[c('7,7') * RANK_STRIDE + 6]).toBe(400); // 7-7-7 is just a 21 in Blitz
  });
});

describe('terminalAwards (shared by compactApply, the solver and gameEngine.commit)', () => {
  it('Triumph: perfect-deck bonus iff clean', () => {
    const cr = getCompactRules(GAME_RULES);
    expect(terminalAwards(cr, [0, 0, 0, 0], 0, 0)).toBe(GAME_RULES.perfectDeckBonus);
    expect(terminalAwards(cr, [5, 9, 0, 0], 0, 1)).toBe(GAME_RULES.perfectDeckBonus);
    expect(terminalAwards(cr, [0, 0, 0, 0], 1, 0)).toBe(0);
    const strict = getCompactRules(withRules({ perfectBonusRequiresNoHolds: true }));
    expect(terminalAwards(strict, [0, 0, 0, 0], 0, 1)).toBe(0);
  });
  it('Blitz: no-bust 100 iff no bust; perfect 1000 iff the board is empty; busts do not forfeit perfect (PROVISIONAL)', () => {
    const cr = getCompactRules(BLITZ_RULES);
    expect(terminalAwards(cr, [0, 0, 0, 0], 0, 0)).toBe(1100);
    expect(terminalAwards(cr, [9, 0, 0, 0], 0, 0)).toBe(100);
    expect(terminalAwards(cr, [0, 0, 0, 0], 2, 0)).toBe(1000);
    expect(terminalAwards(cr, [9, 0, 0, 0], 1, 0)).toBe(0);
    const strict = getCompactRules(withBlitzRules({ blitz: { perfectRequiresNoBusts: true } }));
    expect(terminalAwards(strict, [0, 0, 0, 0], 1, 0)).toBe(0);
    expect(terminalAwards(strict, [0, 0, 0, 0], 0, 0)).toBe(1100);
  });
});

describe('Blitz game engine', () => {
  it('a wild clears a loaded column for 200 and counts a wild clear in the tally; the column empties', () => {
    const s0 = stateWithColumns(['T,5', '', '', ''], BLITZ_RULES);
    const s1 = must(s0, 'W', play(0), BLITZ_RULES);
    expect(s1.currentScore - s0.currentScore).toBe(200);
    expect(s1.columns[0]).toEqual([]);
    expect(s1.tally.wildClears).toBe(1);
    expect(s1.currentStreak).toBe(1);
    const ev = s1.actionHistory.at(-1)!.events.find((e) => e.type === 'SCORE');
    expect(ev && ev.type === 'SCORE' ? ev.scores : null).toEqual(['WILD']);
    expect(s1.remainingDeck[W]).toBe(1);
  });
  it('a wild on an EMPTY column clears for 200 and extends the streak (how a 5th/6th consecutive clear exists)', () => {
    let s = stateWithColumns(['T,5', '', '', ''], BLITZ_RULES);
    s = must(s, '6', play(0), BLITZ_RULES); // 21 → 400, streak 1
    s = must(s, 'W', play(1), BLITZ_RULES); // wild on empty → 200 + consecutive-clear bonus 250
    expect(s.currentStreak).toBe(2);
    expect(s.tally.wildClears).toBe(1);
    expect(s.currentScore).toBe(400 + 200 + 250);
  });
  it('a third wild is rejected (two black Jacks in the deck)', () => {
    let s = createInitialState(BLITZ_RULES);
    s = must(s, 'W', play(0), BLITZ_RULES);
    s = must(s, 'W', play(0), BLITZ_RULES);
    const r = applyCard(s, 'W', play(0), {}, BLITZ_RULES);
    expect(r.ok).toBe(false);
  });
  it('a wild is refused under the Triumph rules (not in the alphabet)', () => {
    const r = applyCard(createInitialState(GAME_RULES), 'W', play(0), {}, GAME_RULES);
    expect(r.ok).toBe(false);
  });
});

/** Random full games through both models (same harness as compactGame.test, under the Blitz rules). */
function crossCheck(rules = BLITZ_RULES, games: number, seed0: number): { steps: number; wilds: number; perfects: number; noBusts: number; completed: number } {
  const cr = getCompactRules(rules);
  const buf = new Int32Array(64);
  const s = createCompactState(rules.columnCount);
  let steps = 0;
  let wilds = 0;
  let perfects = 0;
  let noBusts = 0;
  let completed = 0;
  const toMove = (m: number): CardMove => {
    const h = moveHold(m);
    return h >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: h, column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) };
  };
  for (let g = 0; g < games; g++) {
    const rng = createRng(seed0 + g);
    const order = shuffledDeckIndices(rng, rules);
    expect(order.length).toBe(52);
    let full: GameState = createInitialState(rules);
    resetCompactForNewGame(s, rules);
    for (let i = 0; i < order.length; i++) {
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      const k = enumerateMoves(s, r, 1, cr, buf);
      // mostly sane play (clear when possible, otherwise the lowest resulting total, a deliberate bust now and then)
      // so games reach the end of the deck often enough to exercise the terminal awards
      let m = buf[Math.floor(rng() * k)]!;
      if (rng() < 0.97) {
        let bestKey = Infinity;
        for (let j = 0; j < k; j++) {
          const i = s.cols[moveTarget(buf[j]!)]! * RANK_STRIDE + r;
          const f = cr.table.flags[i]!;
          if (f & F_BUST) continue;
          const key = f & F_CLEARS ? -1 : cr.table.total[cr.table.next[i]!]! + rng() * 0.5;
          if (key < bestKey) {
            bestKey = key;
            m = buf[j]!;
          }
        }
      }
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      const res = applyCard(full, rankAt(r), toMove(m), {}, rules);
      expect(res.ok).toBe(true);
      if (!res.ok) return { steps, wilds, perfects, noBusts, completed };
      full = res.state;
      steps++;
      if (r === W) wilds++;
      expect(s.score).toBe(full.currentScore);
      expect(s.busts).toBe(full.bustsUsed);
      expect(s.streak).toBe(full.currentStreak);
      expect(STEP.gameOver).toBe(full.gameOver);
      for (let c = 0; c < rules.columnCount; c++) expect(s.cols[c]).toBe(columnToCode(full.columns[c]!));
      const back = compactFromGame(full, null, rules);
      expect(Array.from(back.deck)).toEqual(Array.from(s.deck));
      if (full.gameOver) {
        if (full.gameOverReason === 'DECK_COMPLETE') {
          completed++;
          const ev = full.actionHistory.at(-1)!.events;
          if (ev.some((e) => e.type === 'PERFECT_BONUS')) perfects++;
          if (ev.some((e) => e.type === 'NO_BUST_BONUS')) noBusts++;
          if (full.bustsUsed === 0) expect(ev.some((e) => e.type === 'NO_BUST_BONUS')).toBe(true);
          const bz = rules.blitz!;
          const perfect = full.columns.every((c) => c.length === 0) && (!bz.perfectRequiresNoBusts || full.bustsUsed === 0);
          expect(ev.some((e) => e.type === 'PERFECT_BONUS')).toBe(perfect);
          expect(full.perfectBonusAwarded).toBe(perfect);
        }
        break;
      }
    }
    expect(checkInvariants(full, rules)).toEqual([]);
  }
  return { steps, wilds, perfects, noBusts, completed };
}

describe('Blitz compact model ≡ game engine', () => {
  it('300 random games under BLITZ_RULES (wilds, five-card hands, no-bust and perfect awards all exercised)', () => {
    const r = crossCheck(BLITZ_RULES, 300, 7_000);
    expect(r.steps).toBeGreaterThan(5000);
    expect(r.wilds).toBeGreaterThan(100);
    expect(r.completed).toBeGreaterThan(20);
    expect(r.noBusts).toBeGreaterThan(0);
    console.log(`blitz cross-check: ${JSON.stringify(r)}`);
  });
  it('wildCountsTowardsTotal = true and perfectRequiresNoBusts = true variants', () => {
    crossCheck(withBlitzRules({ blitz: { wildCountsTowardsTotal: true } }), 100, 8_000);
    crossCheck(withBlitzRules({ blitz: { perfectRequiresNoBusts: true } }), 100, 9_000);
  });
});

describe('Blitz exact endgame solver = brute force (incl. wilds and the empty-board perfect)', () => {
  function randomPosition(rng: () => number, k: number, withWild: boolean) {
    const cr = getCompactRules(BLITZ_RULES);
    const s = createCompactState(4);
    const T = cr.table;
    const pool = T.reachable.filter((c) => T.count[c]! <= 3);
    for (let t = 0; t < 4; t++) s.cols[t] = rng() < 0.3 ? 0 : pool[Math.floor(rng() * pool.length)]!;
    s.deck.fill(0);
    let n = 0;
    if (withWild) {
      s.deck[W] = 1;
      n = 1;
    }
    while (n < k) {
      const r = Math.floor(rng() * 10);
      s.deck[r]!++;
      n++;
    }
    s.busts = Math.floor(rng() * 3);
    s.streak = Math.floor(rng() * 3);
    s.holds = 0;
    s.holdsUsed = 0;
    let r = 0;
    do r = Math.floor(rng() * cr.nr);
    while (s.deck[r] === 0);
    s.deck[r]!--;
    s.n = k - 1;
    return { s, r, cr };
  }
  it('EndgameSolver.supports the 11-rank Blitz composition', () => {
    expect(EndgameSolver.supports(getCompactRules(BLITZ_RULES))).toBe(true);
  });
  for (const [name, safeOnly] of [['plain', false], ['safe-only', true]] as const) {
    it(`${name}: 4-card positions with a wild in the deck`, () => {
      const rng = createRng(4242 + (safeOnly ? 1 : 0));
      const buf = new Int32Array(64);
      for (let p = 0; p < 40; p++) {
        const { s, r, cr } = randomPosition(rng, 4, true);
        const solver = new EndgameSolver(cr, { memoSizeLog2: 16, safeOnly });
        const n = enumerateMoves(s, r, 1, cr, buf);
        const moves = buf.subarray(0, n);
        const res = solver.solve(s, r, moves);
        expect(res.telemetry.complete).toBe(true);
        if (safeOnly) continue; // the reference is the plain objective; safe-only is checked for completeness only
        const ref = referenceValues(s, r, moves, cr, false);
        for (let i = 0; i < n; i++) {
          if (Math.abs(res.values[i]! - ref[i]!) > 1e-6) {
            throw new Error(`mismatch cols=${Array.from(s.cols)} deck=${Array.from(s.deck)} r=${r} busts=${s.busts} streak=${s.streak} move=${moves[i]}: solver ${res.values[i]} vs brute force ${ref[i]}`);
          }
        }
      }
    });
  }
  it('5-card positions without a wild (memoised reference)', () => {
    const rng = createRng(777);
    const buf = new Int32Array(64);
    for (let p = 0; p < 20; p++) {
      const { s, r, cr } = randomPosition(rng, 5, false);
      const solver = new EndgameSolver(cr, { memoSizeLog2: 16 });
      const n = enumerateMoves(s, r, 1, cr, buf);
      const moves = buf.subarray(0, n);
      const res = solver.solve(s, r, moves);
      const ref = referenceValues(s, r, moves, cr, true);
      for (let i = 0; i < n; i++) expect(Math.abs(res.values[i]! - ref[i]!)).toBeLessThan(1e-6);
    }
  });
  it('the last card decides perfect: an empty final board is worth 1000 more than a loaded one', () => {
    const cr = getCompactRules(BLITZ_RULES);
    const s = createCompactState(4);
    s.cols.set([columnToCode(cards('T,5')), 0, 0, 0]);
    s.deck.fill(0);
    s.n = 0; // the card being decided is the last one
    s.busts = 0;
    const solver = new EndgameSolver(cr, { memoSizeLog2: 10 });
    // a 6 on lane 0 makes 21 (400) + no-bust 100 + perfect 1000; on lane 1 it is 100 only
    const res = solver.solve(s, 5, [encodeMove(-1, 0), encodeMove(-1, 1)]);
    expect(res.values[0]).toBe(400 + 100 + 1000);
    expect(res.values[1]).toBe(100);
  });
});
