/**
 * "GREAT SETUPS" (scripts/setupStats.ts, sim-results/dream/setups.json + setups.md).
 *
 *  1. the logging wrapper around the production engine never changes a decision: 3 VALIDATION decks replay to exactly
 *     the per-deck scores saved for p4open in sim-results/tournament/final-1000.json, and the logged rows account for
 *     every point of the score;
 *  2. the exact part-1 probabilities sum correctly: for every one of the 513 lane contents P(clear) + P(bust) + P(build)
 *     = 1 over the fresh deck minus the lane, and P(clear) equals an INDEPENDENT brute force through evaluateColumn
 *     (actual cards, not the column table); chain distributions sum to 1 and agree with chainReadiness (p1 / p2 / p3 /
 *     expected streak bonus under the same "fire" policy);
 *  3. for four boards the exact chain-of-4 distribution and expected points match a brute-force enumeration of every
 *     rank sequence of the next four cards (weights without replacement) through evaluateColumn, under the greedy lane
 *     rule and under the explicit "narrow lane first, finisher last" rule, and two partial-finisher boards match their
 *     closed forms;
 *  4. the aggregation buckets are robust: p1 = 1 is split by whether a flexible finisher is on the board, bucket edges
 *     tolerate k/n sums a hair off the edge, the streak rows are exact (0 … 4), and the rows rounded as the JSON stores
 *     them re-aggregate to the same tables.
 */
import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { GAME_RULES, streakRule } from '../config/gameRules';
import { rankAt } from '../engine/cards';
import { evaluateColumn } from '../engine/scoringEngine';

import {
  COL,
  FULL,
  LAST_LANE,
  P1_BUCKETS,
  P1_ONE_FLEX,
  P1_ONE_NOFLEX,
  RANK,
  aggregate,
  analyseBoard,
  canonicalBoards,
  chainDistribution,
  deckMinus,
  enumerateLaneContents,
  laneOf,
  laneOuts,
  laneType,
  laneTypeTable,
  lastLaneKind,
  markdownTables,
  exactSection,
  p1Bucket,
  playLogged,
  productionChooser,
  roundRow,
  savedScores,
  setupBoard,
  type Board,
} from '../../scripts/setupStats';
/** Triumph's rank count (this file is Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

const bonusAt = (streak: number) => streakRule(GAME_RULES)({ streak, basePoints: 0, scores: [] });

/** Lane rank string → actual cards (independent of the script's parsing). */
const cards = (lane: string): Rank[] => lane.split('').map((ch) => rankAt(RANK.indexOf(ch)));

/** Independent clear check on actual cards: the lane plus the card clears without busting. */
function clearsWith(lane: readonly Rank[], card: Rank): { clears: boolean; points: number } {
  const ev = evaluateColumn([...lane, card], GAME_RULES);
  return { clears: !ev.busted && ev.clears, points: ev.busted ? 0 : ev.points };
}

/**
 * Brute force over every rank sequence of the next `horizon` cards (weight = product of remaining copies / cards left),
 * lanes as card arrays, clears via evaluateColumn; `pick` chooses the lane among those the card clears.
 */
function bruteChain(board: Board, pick: (options: { lane: number; points: number }[], pos: number) => number, horizon = 4) {
  const lanes = board.lanes.map(cards);
  const deck = new Array<number>(NR).fill(0);
  for (let r = 0; r < NR; r++) deck[r] = FULL[r]!;
  for (const l of lanes) for (const c of l) deck[RANK.indexOf(c)]!--;
  let n = deck.reduce((a, b) => a + b, 0);
  const exact = new Array<number>(horizon + 1).fill(0);
  let eStreak = 0;
  let eBase = 0;
  const standing = lanes.map(() => true);
  const rec = (pos: number, w: number) => {
    if (pos === horizon) {
      exact[horizon]! += w;
      return;
    }
    for (let r = 0; r < NR; r++) {
      if (deck[r]! === 0) continue;
      const pw = (w * deck[r]!) / n;
      const card = rankAt(r);
      const options: { lane: number; points: number }[] = [];
      for (let c = 0; c < lanes.length; c++) {
        if (!standing[c] || lanes[c]!.length === 0) continue;
        const ev = clearsWith(lanes[c]!, card);
        if (ev.clears) options.push({ lane: c, points: ev.points });
      }
      if (options.length === 0) {
        exact[pos]! += pw;
        continue;
      }
      const o = options[pick(options, pos)]!;
      eBase += pw * o.points;
      eStreak += pw * bonusAt(pos + 1);
      standing[o.lane] = false;
      deck[r]!--;
      n--;
      rec(pos + 1, pw);
      n++;
      deck[r]!++;
      standing[o.lane] = true;
    }
  };
  rec(0, 1);
  const pReach: number[] = [];
  let acc = 0;
  for (let j = horizon; j >= 0; j--) {
    acc += exact[j]!;
    pReach[j] = acc;
  }
  return { exact, pReach, eStreak, eBase, eTotal: eStreak + eBase };
}

/** Independent P(next card clears some lane): count the physical cards of the remaining deck through evaluateColumn. */
function bruteFire(board: Board): number {
  const lanes = board.lanes.map(cards);
  const deck = new Array<number>(NR).fill(0);
  for (let r = 0; r < NR; r++) deck[r] = FULL[r]!;
  for (const l of lanes) for (const c of l) deck[RANK.indexOf(c)]!--;
  let n = 0;
  let fire = 0;
  for (let r = 0; r < NR; r++) {
    n += deck[r]!;
    if (lanes.some((l) => l.length > 0 && clearsWith(l, rankAt(r)).clears)) fire += deck[r]!;
  }
  return fire / n;
}

const greedyPick = (options: { lane: number; points: number }[]): number => {
  let best = 0;
  for (let i = 1; i < options.length; i++) if (options[i]!.points > options[best]!.points) best = i;
  return best;
};
const board = (name: string): Board => {
  const b = canonicalBoards().find((x) => x.name === name);
  if (!b) throw new Error(`no canonical board "${name}"`);
  return b;
};

describe('setupStats · part 1 (exact)', () => {
  it('every lane content: P(clear) + P(bust) + P(build) = 1 and P(clear) matches a brute force through evaluateColumn', () => {
    const contents = enumerateLaneContents();
    expect(contents.length).toBe(513);
    let armed = 0;
    for (const lane of contents) {
      const lo = laneOuts(lane);
      expect(lo.n).toBe(52 - lane.size);
      expect(lo.pClear + lo.pBust + lo.pBuild).toBeCloseTo(1, 12);
      // independent: actual cards, fresh deck minus the lane
      const laneCards = lane.order.map((r) => rankAt(r));
      let clear = 0;
      for (let r = 0; r < NR; r++) {
        const copies = FULL[r]! - lane.counts[r]!;
        if (copies > 0 && clearsWith(laneCards, rankAt(r)).clears) clear += copies;
      }
      expect(lo.pClear).toBeCloseTo(clear / lo.n, 12);
      if (lo.outs.length > 0) armed++;
      // a lane of fewer than 4 cards clears on at most ONE rank
      if (lane.size < 4) expect(lo.outs.length).toBeLessThanOrEqual(1);
    }
    expect(armed).toBeGreaterThan(400);
    // the type table covers every content exactly once
    const rows = laneTypeTable();
    expect(rows.reduce((a, r) => a + r.contents, 0)).toBe(513);
    for (const r of rows) for (const e of r.examples) expect(e.p).toBeCloseTo(e.copies / e.n, 12);
  });

  it('names the canonical lane types and their fresh-deck probabilities', () => {
    const p = (s: string) => laneOuts(laneOf(s)).pClear;
    expect(laneType(laneOf('56'))).toBe('needs a ten');
    expect(p('56')).toBeCloseTo(16 / 50, 12);
    expect(p('A')).toBeCloseTo(16 / 51, 12);
    expect(laneType(laneOf('77'))).toBe('7-7 waiting for the third 7');
    expect(p('77')).toBeCloseTo(2 / 50, 12);
    expect(laneType(laneOf('T5'))).toBe('hard 15 needs the 6');
    expect(p('T5')).toBeCloseTo(4 / 50, 12);
    expect(p('69')).toBeCloseTo(3 / 50, 12);
    expect(laneType(laneOf('2234'))).toBe('flexible finisher (4 cards, every card clears)');
    expect(p('2234')).toBe(1);
    expect(laneType(laneOf('A5'))).toMatch(/^soft lane/);
    expect(p('A5')).toBeCloseTo(3 / 50, 12);
    expect(laneType(laneOf('TT'))).toBe('needs an Ace');
    expect(() => laneOf('65T')).toThrow(); // already a 21
    expect(() => laneOf('A235')).toThrow(); // soft 21
  });

  it('boards: fire probability = coverage / n, chain distributions sum to 1 and agree with chainReadiness', () => {
    for (const b of canonicalBoards()) {
      const res = analyseBoard(b);
      expect(res.fire.p).toBeCloseTo(res.fire.coverageCards / res.fire.n, 12);
      expect(res.fire.p).toBeCloseTo(bruteFire(b), 12);
      expect(res.fire.armed).toBe(res.chainStats.armedLanes);
      expect(res.chainStats.p1).toBeCloseTo(res.fire.p, 10);
      for (const policy of ['optimal', 'greedy', 'maxP4'] as const) {
        const d = res.chains[policy];
        expect(d.pExact.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 10);
        expect(d.pReach[0]).toBeCloseTo(1, 10);
        expect(d.pReach[1]).toBeCloseTo(res.fire.p, 10);
        for (let j = 1; j <= 4; j++) expect(d.pReach[j]!).toBeLessThanOrEqual(d.pReach[j - 1]! + 1e-12);
        expect(d.eTotal).toBeCloseTo(d.eStreak + d.eBase, 9);
      }
      // the greedy lane rule IS chainReadiness's fire policy: P(≥2), P(≥3) and the 3-card streak bonus must agree
      const g = res.chains.greedy;
      expect(g.pReach[2]).toBeCloseTo(res.chainStats.p2, 10);
      expect(g.pReach[3]).toBeCloseTo(res.chainStats.p3, 10);
      const { codes, deck } = setupBoard(b);
      const g3 = chainDistribution(codes, deck, 0, 'greedy', 3);
      expect(g3.eStreak).toBeCloseTo(res.chainStats.eBonus1 + res.chainStats.eBonus2 + res.chainStats.eBonus3, 8);
      // the optimal choice is never worse than greedy, and maxP4 never completes fewer chains
      expect(res.chains.optimal.eTotal).toBeGreaterThanOrEqual(g.eTotal - 1e-9);
      expect(res.chains.maxP4.pReach[4]).toBeGreaterThanOrEqual(g.pReach[4]! - 1e-12);
    }
  });

  it('brute force, board "four narrow lanes": no lane choice, distribution and expected points match exactly', () => {
    const b = board('four narrow lanes (6, 7, 8, 9)');
    const res = analyseBoard(b);
    const bf = bruteChain(b, greedyPick);
    for (let j = 0; j <= 4; j++) {
      expect(res.chains.optimal.pExact[j]).toBeCloseTo(bf.exact[j]!, 12);
      expect(res.chains.greedy.pExact[j]).toBeCloseTo(bf.exact[j]!, 12);
    }
    expect(res.chains.optimal.eStreak).toBeCloseTo(bf.eStreak, 9);
    expect(res.chains.optimal.eTotal).toBeCloseTo(bf.eTotal, 9);
    // by hand: P(fire) = 16/44, P(4) = (4·4·4·4 · 4!) / (44·43·42·41) ... = Π 4·(4−j)/(44−j)? no – four DISTINCT ranks
    // must come in some order: P(4) = 4! · 4⁴ / (44·43·42·41)
    expect(res.chains.optimal.pReach[4]).toBeCloseTo((24 * 256) / (44 * 43 * 42 * 41), 12);
    expect(res.fire.p).toBeCloseTo(16 / 44, 12);
  });

  it('brute force, board "flexible finisher + three narrow lanes": greedy and narrow-first rules match the DP', () => {
    const b = board('flexible finisher + three narrow lanes');
    const res = analyseBoard(b);
    const { deck } = setupBoard(b);
    expect(deck).toEqual(deckMinus(...b.lanes.filter(Boolean).map((s) => laneOf(s).counts)));
    // greedy = the lane paying most now (the finisher's 800 beats a narrow lane's 400)
    const bg = bruteChain(b, greedyPick);
    for (let j = 0; j <= 4; j++) expect(res.chains.greedy.pExact[j]).toBeCloseTo(bg.exact[j]!, 12);
    expect(res.chains.greedy.eTotal).toBeCloseTo(bg.eTotal, 9);
    expect(res.chains.greedy.eStreak).toBeCloseTo(bg.eStreak, 9);
    // narrow lane first while more cards are to come, the finisher on the last card or when nothing else clears
    const narrowFirst = (options: { lane: number; points: number }[], pos: number): number => {
      if (pos === 3) return greedyPick(options);
      let best = 0;
      for (let i = 1; i < options.length; i++) if (options[i]!.points < options[best]!.points) best = i;
      return best;
    };
    const bn = bruteChain(b, narrowFirst);
    for (let j = 0; j <= 4; j++) expect(res.chains.optimal.pExact[j]).toBeCloseTo(bn.exact[j]!, 12);
    expect(res.chains.optimal.eTotal).toBeCloseTo(bn.eTotal, 9);
    expect(res.chains.optimal.eStreak).toBeCloseTo(bn.eStreak, 9);
    // keeping the sure lane for last completes the chain more often than spending it first
    expect(res.chains.optimal.pReach[4]).toBeGreaterThan(res.chains.greedy.pReach[4]! * 3);
    expect(res.fire.p).toBe(1);
  });

  it('brute force, partial-finisher boards: "four partial finishers (hard 12)" and "three partial finishers + ten-lane" match the DP and their closed forms', () => {
    // four hard-12 lanes: every card but a ten clears one of them (a 9 for 1,000), so a chain of 4 = four non-tens in a row
    const b4 = board('four partial finishers (hard 12)');
    const r4 = analyseBoard(b4);
    const bf4 = bruteChain(b4, greedyPick);
    for (let j = 0; j <= 4; j++) {
      expect(r4.chains.optimal.pExact[j]).toBeCloseTo(bf4.exact[j]!, 12);
      expect(r4.chains.greedy.pExact[j]).toBeCloseTo(bf4.exact[j]!, 12);
    }
    expect(r4.chains.optimal.eStreak).toBeCloseTo(bf4.eStreak, 9);
    expect(r4.chains.optimal.eTotal).toBeCloseTo(bf4.eTotal, 9);
    expect(r4.n).toBe(36);
    expect(r4.fire.p).toBeCloseTo(20 / 36, 12);
    expect(r4.chains.optimal.pReach[4]).toBeCloseTo((20 * 19 * 18 * 17) / (36 * 35 * 34 * 33), 12);
    expect(r4.laneTypes.every((t) => t.startsWith('partial finisher'))).toBe(true);
    // three hard-12 lanes + 4+7: a ten clears the ten-lane, anything else a partial; complete coverage without a flexible
    // finisher, and a chain of 4 = exactly one ten among the next four cards
    const b3 = board('three partial finishers (hard 12) + ten-lane');
    const r3 = analyseBoard(b3);
    const bf3 = bruteChain(b3, greedyPick);
    for (let j = 0; j <= 4; j++) expect(r3.chains.optimal.pExact[j]).toBeCloseTo(bf3.exact[j]!, 12);
    expect(r3.chains.optimal.eStreak).toBeCloseTo(bf3.eStreak, 9);
    expect(r3.n).toBe(38);
    expect(r3.fire.p).toBe(1);
    expect(r3.chains.optimal.pReach[4]).toBeCloseTo((4 * 16 * 22 * 21 * 20) / (38 * 37 * 36 * 35), 12);
    // a board of partial finishers is worth far more than the best board of short lanes (two ten-lanes + two narrow: 105)
    const bestShort = analyseBoard(board('two ten-lanes (redundant) + two narrow lanes')).chains.optimal.eStreak;
    expect(r4.chains.optimal.eStreak).toBeGreaterThan(2 * bestShort);
    expect(r3.chains.optimal.eStreak).toBeGreaterThan(8 * bestShort);
  });
});

describe('setupStats · aggregation buckets', () => {
  it('p1 buckets: tolerant edges, p1 = 1 split by the finisher flag', () => {
    const idx = (label: string) => P1_BUCKETS.findIndex((b) => b.label === label);
    expect(p1Bucket(0.35, 0)).toBe(idx('(0.2, 0.35]'));
    expect(p1Bucket(0.35000000000000003, 0)).toBe(idx('(0.2, 0.35]')); // Σ k/n a hair above the edge
    expect(p1Bucket(0.7000000000000001, 0)).toBe(idx('(0.5, 0.7]'));
    expect(p1Bucket(0.7, 0)).toBe(idx('(0.5, 0.7]'));
    expect(p1Bucket(0.7001, 0)).toBe(idx('(0.7, 1)'));
    expect(p1Bucket(0.9999, 5)).toBe(idx('(0.7, 1)'));
    expect(p1Bucket(0, 0)).toBe(idx('0'));
    expect(p1Bucket(1 / 52, 0)).toBe(idx('(0, 0.1]'));
    expect(p1Bucket(1, 1)).toBe(P1_ONE_FLEX);
    expect(p1Bucket(1, 0)).toBe(P1_ONE_NOFLEX);
    expect(p1Bucket(0.9999999999, 0)).toBe(P1_ONE_NOFLEX);
    expect(P1_BUCKETS[P1_ONE_FLEX]!.label).toMatch(/flexible finisher/);
    expect(P1_BUCKETS[P1_ONE_NOFLEX]!.label).toMatch(/no finisher/);
  });

  it('last-lane kinds are read off the lane codes', () => {
    const row = (lanes: string[], armed: number, flex: number): number[] => {
      const r = new Array<number>(40).fill(0);
      lanes.forEach((s, c) => (r[COL.c0 + c] = s === '' ? 0 : laneOf(s).code));
      r[COL.armed] = armed;
      r[COL.flex] = flex;
      return r;
    };
    expect(LAST_LANE[lastLaneKind(row(['', '', '', ''], 0, 0))]).toBe('all four lanes empty');
    expect(LAST_LANE[lastLaneKind(row(['', '5', '', ''], 0, 0))]).toMatch(/nothing left in the deck clears it/); // building lane
    expect(LAST_LANE[lastLaneKind(row(['', 'T5', '', ''], 0, 0))]).toMatch(/nothing left in the deck clears it/); // its 6s are gone
    expect(LAST_LANE[lastLaneKind(row(['', 'T5', '', ''], 1, 0))]).toMatch(/^a narrow lane/);
    expect(LAST_LANE[lastLaneKind(row(['A', '', '', ''], 1, 0))]).toMatch(/^a ten-lane/);
    expect(LAST_LANE[lastLaneKind(row(['', '', '56', ''], 1, 0))]).toMatch(/^a ten-lane/);
    expect(LAST_LANE[lastLaneKind(row(['', '', '', 'TT'], 1, 0))]).toMatch(/^a narrow lane/); // needs an Ace
    expect(LAST_LANE[lastLaneKind(row(['', '', '3333', ''], 1, 0))]).toMatch(/^a partial finisher/);
    expect(LAST_LANE[lastLaneKind(row(['', '', '3333', ''], 1, 1))]).toMatch(/^a flexible finisher/); // all tens gone
    expect(LAST_LANE[lastLaneKind(row(['2234', '', '', ''], 1, 1))]).toMatch(/^a flexible finisher/);
    expect(LAST_LANE[lastLaneKind(row(['T5', 'T4', '', ''], 2, 0))]).toBe('more than one lane holds cards');
  });
});

describe('setupStats · part 2 (the logging wrapper)', () => {
  it('replays 3 VALIDATION decks to exactly the saved p4open scores and accounts for every point', { timeout: 300_000 }, () => {
    const saved = savedScores();
    const { choose, ctx } = productionChooser();
    const logs = [];
    for (let i = 0; i < 3; i++) {
      const index = 470_000 + i;
      const g = playLogged(index, choose, ctx);
      const savedScore = saved.scores[index - saved.start]!;
      expect(g.score, `deck ${index}`).toBe(savedScore);
      // the rows account for the score: base + streak bonus (+ Perfect when all cards were placed without a bust)
      const pts = g.rows.reduce((a, r) => a + r[COL.base]! + r[COL.bonus]!, 0);
      const busts = g.rows.filter((r) => r[COL.bust]).length;
      const perfect = g.rows.length === 52 && busts === 0 ? GAME_RULES.perfectDeckBonus : 0;
      expect(pts + perfect).toBe(g.score);
      for (let k = 0; k < g.rows.length; k++) {
        const r = g.rows[k]!;
        expect(r[COL.card]).toBe(k + 1);
        expect(r[COL.left]).toBe(52 - k);
        expect(r[COL.p1]).toBeGreaterThanOrEqual(0);
        expect(r[COL.p1]).toBeLessThanOrEqual(1);
        if (r[COL.scored]) {
          expect(r[COL.streakAfter]).toBe(r[COL.streak]! + 1);
          expect(r[COL.canScore]).toBe(1);
          expect(r[COL.base]).toBeGreaterThan(0);
        } else expect(r[COL.streakAfter]).toBe(0);
        if (k > 0) expect(r[COL.streak]).toBe(g.rows[k - 1]![COL.streakAfter]);
        expect(r[COL.streakAfter]).toBeLessThanOrEqual(4);
      }
      logs.push({ index, score: g.score, savedScore, seconds: g.seconds, rows: g.rows });
    }
    const m = aggregate(logs);
    expect(m.decks).toBe(3);
    expect(m.allScoresMatchSaved).toBe(true);
    expect(m.meanScore).toBeCloseTo((logs[0]!.score + logs[1]!.score + logs[2]!.score) / 3, 9);
    expect(m.armedDistribution.reduce((a, x) => a + x.decisions, 0)).toBe(m.decisions);
    expect(m.streakPoints.total).toBe(logs.reduce((a, l) => a + l.rows.reduce((s, r) => s + r[COL.bonus]!, 0), 0));
    expect(m.chains.byLength.reduce((a, x) => a + x, 0)).toBe(m.chains.total);
    // streak rows are exact (0 … 4) and M2's streak-3 row is the same population as M2b
    const all = logs.flatMap((l) => l.rows);
    expect(m.byStreak.map((s) => s.streak)).toEqual([0, 1, 2, 3, 4]);
    for (let s = 0; s <= 4; s++) expect(m.byStreak[s]!.decisions).toBe(all.filter((r) => r[COL.streak] === s).length);
    expect(m.lastLane.reduce((a, l) => a + l.decisions, 0)).toBe(m.byStreak[3]!.decisions);
    expect(m.lastLane.find((l) => l.lane === 'more than one lane holds cards')!.decisions).toBe(0);
    for (const r of all) if (r[COL.streak] === 4) expect(r[COL.armed]).toBe(0); // the board is empty after a chain of 4
    expect(m.clears.declinedByStreak.length).toBe(5);
    // p1 = 1 buckets: the finisher split is by the flex column, and every p1 = 1 decision is in one of the two
    const ones = all.filter((r) => r[COL.p1]! >= 1 - 1e-9);
    expect(m.calibration[P1_ONE_FLEX]!.decisions).toBe(ones.filter((r) => r[COL.flex]! > 0).length);
    expect(m.calibration[P1_ONE_NOFLEX]!.decisions).toBe(ones.filter((r) => r[COL.flex] === 0).length);
    expect(m.calibration.reduce((a, c) => a + c.decisions, 0)).toBe(m.decisions);
    // the rows rounded as the JSON stores them re-aggregate to exactly the same tables
    const rounded = logs.map((l) => ({ ...l, rows: l.rows.map(roundRow) }));
    for (const r of rounded.flatMap((l) => l.rows)) for (const x of r) expect(Number(x.toFixed(6))).toBe(x);
    const exact = exactSection();
    expect(markdownTables(exact, aggregate(rounded))).toBe(markdownTables(exact, m));
  });
});
