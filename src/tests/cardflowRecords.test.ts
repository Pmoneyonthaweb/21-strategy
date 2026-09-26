/**
 * Per-game CARD-FLOW records: the four card-flow counters are appended to RECORD_FIELDS, every game accounts for
 * all 52 cards (scored + stranded + held + busted + never dealt), the counters agree with an independent
 * lane-by-lane recount (also under rule variants where a clear pays 0 or a busted lane stays on the board), and
 * saved files are read with THEIR OWN stride (files in sim-results/ have 12, 17, 19 or 26 fields per game), and the
 * card-flow report pools files independently of their order, refuses mixed provenance, and uses a Student-t CI.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAME_RULES, totalDeckSize, withRules, type GameRules } from '../config/gameRules';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { makeEvalContext } from '../engine/boardEvaluator';
import { createRng, deriveSeed, shuffledDeckIndices } from '../engine/cards';
import { createCompactState, moveHold, moveTarget } from '../engine/compactGame';
import { addCardToSummary, EMPTY_SUMMARY, type ColumnSummary } from '../engine/handEvaluator';
import { resolveColumnSummary } from '../engine/scoringEngine';
import {
  accumulate,
  makeChooser,
  mergeAccumulators,
  newAccumulator,
  RECORD_FIELDS,
  RECORD_SIZE,
  runSimulation,
  savedRecords,
  simulateGame,
  type GameResult,
  type PolicyId,
  type SimAccumulator,
} from '../engine/simulator';
import { DECK_SETS } from '../training/seeds';
import {
  bucketOf,
  CARD_BUCKETS,
  flowsFromSaved,
  median,
  ols,
  pairedDiff,
  pairedFlow,
  poolEngines,
  studentTCritical,
  studentTwoSidedCdf,
  summarizeFlow,
} from '../../scripts/cardFlowReport';

const DECK = totalDeckSize(GAME_RULES);
const FLOW = ['cardsScored', 'cardsStranded', 'cardsHeld', 'cardsBusted'] as const;
const TRAIN = DECK_SETS.TRAIN.seed;
const START = 900_000;

function run(policy: PolicyId, games: number, startIndex = START): SimAccumulator {
  return runSimulation({ games, seed: TRAIN, startIndex, policy, keepRecords: true });
}

/** Every game of a run with records: [scored, stranded, held, busted, cards]. */
function flowRows(acc: SimAccumulator) {
  const r = savedRecords(RECORD_FIELDS, acc.records!.subarray(0, acc.games * RECORD_SIZE));
  return Array.from({ length: r.games }, (_, g) => ({
    score: r.get(g, 'score'),
    cards: r.get(g, 'cards'),
    busts: r.get(g, 'busts'),
    holds: r.get(g, 'holds'),
    scored: r.get(g, 'cardsScored'),
    stranded: r.get(g, 'cardsStranded'),
    held: r.get(g, 'cardsHeld'),
    busted: r.get(g, 'cardsBusted'),
  }));
}

describe('card-flow record fields', () => {
  it('are appended after the 26 older fields, in order', () => {
    expect(RECORD_FIELDS.slice(-4)).toEqual([...FLOW]);
    expect(RECORD_SIZE).toBe(RECORD_FIELDS.length);
    expect(RECORD_SIZE).toBe(30);
    // the older layout is untouched (saved 26-field files depend on these positions)
    expect(RECORD_FIELDS.indexOf('score')).toBe(0);
    expect(RECORD_FIELDS.indexOf('failed')).toBe(25);
  });

  it('accumulate writes each counter under its own name, and merging keeps them', () => {
    const g = (score: number, flow: [number, number, number, number]): GameResult => {
      const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
      const r = simulateGame(new Uint8Array(0), () => 0, ctx);
      return { ...r, score, cardsProcessed: 52, cardsScored: flow[0], cardsStranded: flow[1], cardsHeld: flow[2], cardsBusted: flow[3] };
    };
    const a = newAccumulator(1);
    const b = newAccumulator(1);
    accumulate(a, g(1234, [41, 5, 4, 2]));
    accumulate(b, g(999, [47, 1, 3, 1]));
    const m = mergeAccumulators([a, b]);
    const r = savedRecords(RECORD_FIELDS, m.records!);
    expect(r.games).toBe(2);
    expect(FLOW.map((f) => r.get(0, f))).toEqual([41, 5, 4, 2]);
    expect(FLOW.map((f) => r.get(1, f))).toEqual([47, 1, 3, 1]);
    expect([r.get(0, 'score'), r.get(1, 'score')]).toEqual([1234, 999]);
  });

  it('records of a simulated run carry the card flow and sum to the aggregate counters', () => {
    const acc = run('fast', 120);
    const rows = flowRows(acc);
    expect(rows.length).toBe(120);
    const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((s, x) => s + f(x), 0);
    expect(sum((x) => x.scored)).toBe(acc.sumCardsScored);
    expect(sum((x) => x.stranded)).toBe(acc.sumCardsStranded);
    expect(sum((x) => x.held)).toBe(acc.sumCardsHeld);
    expect(sum((x) => x.busted)).toBe(acc.sumCardsBusted);
    // a real engine scores most of the deck
    expect(sum((x) => x.scored) / rows.length).toBeGreaterThan(35);
  });
});

describe('per-game accounting: scored + stranded + held + busted + never dealt = 52', () => {
  for (const [policy, games] of [
    ['fast', 300],
    ['greedy', 400],
    ['random', 300],
  ] as [PolicyId, number][]) {
    it(`holds for every game of '${policy}' (${games} games)`, () => {
      const rows = flowRows(run(policy, games));
      for (const x of rows) {
        expect(x.scored + x.stranded + x.held + x.busted + (DECK - x.cards)).toBe(DECK);
        expect(Math.min(x.scored, x.stranded, x.held, x.busted)).toBeGreaterThanOrEqual(0);
        if (x.holds === 0) expect(x.held).toBe(0);
        if (x.busts === 0) expect(x.busted).toBe(0);
        else expect(x.busted).toBeGreaterThanOrEqual(x.busts); // each bust loses at least the busting card
      }
      // the sample exercises the interesting paths
      if (policy !== 'random') expect(rows.some((x) => x.held > 0)).toBe(true);
      if (policy !== 'fast') expect(rows.some((x) => x.cards < DECK)).toBe(true); // games that ended on the 3rd bust
      expect(rows.some((x) => x.stranded > 0)).toBe(true);
    });
  }
});

/** Independent recount from the moves alone: explicit lanes of cards, evaluated with the scoring engine. */
function recount(rules: GameRules, policy: PolicyId, games: number) {
  const ctx = makeEvalContext(STRATEGY_WEIGHTS, rules);
  const choose = makeChooser(policy, ctx, 2, createRng(7));
  const s = createCompactState(rules.columnCount);
  const deck = new Uint8Array(DECK);
  let mismatches = 0;
  let identity = 0;
  let sawZeroPointClear = false;
  let sawDeadLane = false;
  for (let g = 0; g < games; g++) {
    shuffledDeckIndices(createRng(deriveSeed(TRAIN, START + g)), rules, deck);
    const lanes: number[][] = Array.from({ length: rules.columnCount }, () => []);
    const dead = lanes.map(() => false);
    const o = { scored: 0, stranded: 0, held: 0, busted: 0 };
    const res = simulateGame(deck, choose, ctx, s, (r, m) => {
      const hold = moveHold(m);
      const tgt = moveTarget(m);
      if (hold >= 0) {
        if (!dead[hold]) o.held += lanes[hold]!.length;
        lanes[hold] = [];
        dead[hold] = false;
      }
      if (dead[tgt]) {
        o.busted += 1; // a card on a busted lane left on the board busts again
        return;
      }
      lanes[tgt]!.push(r);
      let sum: ColumnSummary = EMPTY_SUMMARY;
      for (const x of lanes[tgt]!) sum = addCardToSummary(sum, x);
      const ev = resolveColumnSummary(sum, rules);
      if (ev.busted) {
        o.busted += lanes[tgt]!.length;
        if (rules.bustClearsColumn) lanes[tgt] = [];
        else dead[tgt] = sawDeadLane = true;
      } else if (ev.clears) {
        if (ev.points === 0) sawZeroPointClear = true;
        o.scored += lanes[tgt]!.length;
        lanes[tgt] = [];
      }
    });
    for (let c = 0; c < lanes.length; c++) if (!dead[c]) o.stranded += lanes[c]!.length;
    if (res.cardsScored !== o.scored || res.cardsStranded !== o.stranded || res.cardsHeld !== o.held || res.cardsBusted !== o.busted) mismatches++;
    if (res.cardsScored + res.cardsStranded + res.cardsHeld + res.cardsBusted + (DECK - res.cardsProcessed) !== DECK) identity++;
  }
  return { mismatches, identity, sawZeroPointClear, sawDeadLane };
}

describe('card-flow counters agree with an independent lane-by-lane recount', () => {
  it('under the real rules', () => {
    for (const p of ['fast', 'greedy', 'random'] as PolicyId[]) {
      const r = recount(GAME_RULES, p, 150);
      expect(r.mismatches, p).toBe(0);
      expect(r.identity, p).toBe(0);
    }
  });
  it('when a clear pays 0 points (the cards still left the board by scoring)', () => {
    const rules = withRules({ score21: 0 });
    const r = recount(rules, 'greedy', 150);
    expect(r.sawZeroPointClear).toBe(true);
    expect(r.mismatches).toBe(0);
    expect(r.identity).toBe(0);
  });
  it('when a busted lane stays on the board (bustClearsColumn = false)', () => {
    const rules = withRules({ bustClearsColumn: false });
    const r = recount(rules, 'greedy', 150);
    expect(r.sawDeadLane).toBe(true);
    expect(r.mismatches).toBe(0);
    expect(r.identity).toBe(0);
  });
});

describe('reading SAVED records uses the file stride', () => {
  const acc = run('greedy', 40);
  const NEW = [...RECORD_FIELDS];
  const newRecords = Array.from(acc.records!.subarray(0, acc.games * RECORD_SIZE));
  const OLD = NEW.slice(0, 26); // layout of files saved before the card-flow fields
  const oldRecords: number[] = [];
  for (let g = 0; g < acc.games; g++) oldRecords.push(...newRecords.slice(g * RECORD_SIZE, g * RECORD_SIZE + 26));
  const V12 = ['score', 'busts', 'holds', 'cards', 'n21', 'n777', 'n5', 'n521', 'longestStreak', 'ptsStreak', 'completed', 'perfect'];
  const recs12: number[] = [];
  for (let g = 0; g < acc.games; g++) recs12.push(...V12.map((f) => newRecords[g * RECORD_SIZE + (RECORD_FIELDS as readonly string[]).indexOf(f)]!));

  it('old (26), older (12) and new (30) layouts give the same per-game values', () => {
    const n = savedRecords(NEW, newRecords);
    const o = savedRecords(OLD, oldRecords);
    const v = savedRecords(V12, recs12);
    expect([n.stride, o.stride, v.stride]).toEqual([30, 26, 12]);
    expect([n.games, o.games, v.games]).toEqual([40, 40, 40]);
    for (const f of ['score', 'busts', 'holds', 'cards', 'perfect']) {
      expect(o.column(f)).toEqual(n.column(f));
      expect(v.column(f)).toEqual(n.column(f));
    }
    for (const f of ['avoidableBusts', 'failed']) expect(o.column(f)).toEqual(n.column(f));
    expect(n.has('cardsScored')).toBe(true);
    expect(o.has('cardsScored')).toBe(false);
    expect(() => o.col('cardsScored')).toThrow(/cardsScored.*missing/);
    // what the stride protects against: reading an old file with the CURRENT record size misaligns every game after the first
    const naive = Array.from({ length: Math.floor(oldRecords.length / RECORD_SIZE) }, (_, g) => oldRecords[g * RECORD_SIZE]!);
    expect(naive.slice(1)).not.toEqual(n.column('score').slice(1, naive.length));
  });

  it('rejects a record array that does not fit the field list', () => {
    expect(() => savedRecords(OLD, oldRecords.slice(1))).toThrow(/not a multiple/);
    expect(() => savedRecords(undefined, oldRecords)).toThrow(/recordFields/);
    expect(() => savedRecords(OLD, undefined)).toThrow(/records/);
  });

  it('get() refuses a game index outside the records instead of returning undefined', () => {
    const o = savedRecords(OLD, oldRecords);
    expect(o.get(o.games - 1, 'score')).toBe(o.column('score')[o.games - 1]);
    for (const bad of [-1, o.games, o.games + 5, 1.5, Number.NaN]) {
      expect(() => o.get(bad, 'score')).toThrow(RangeError);
    }
    expect(() => o.get(o.games, 'score')).toThrow(/out of range.*40 games/);
  });

  const phase9 = 'sim-results/cardflow-phase9/final-1000.json';
  it.skipIf(!existsSync(phase9))('a real 26-field file (phase 9) reads correctly; the card-flow report refuses it clearly', () => {
    const j = JSON.parse(readFileSync(phase9, 'utf8')) as { recordFields: string[]; engines: { name: string; scores: number[]; records: number[] }[] };
    expect(j.recordFields.length).toBe(26);
    for (const e of j.engines) {
      const r = savedRecords(j.recordFields, e.records, e.name);
      expect(r.games).toBe(e.scores.length);
      expect(r.column('score')).toEqual(e.scores);
      expect(r.column('cards').every((c) => c > 0 && c <= DECK)).toBe(true);
    }
    expect(() => flowsFromSaved(j, phase9)).toThrow(/lacks cardsScored, cardsStranded, cardsHeld, cardsBusted/);
  });
});

describe('cardFlowReport statistics', () => {
  it('buckets cards scored as ≤40, 41–42, …, 51, 52', () => {
    expect(CARD_BUCKETS.map((b) => b.label)).toEqual(['≤40', '41–42', '43–44', '45–46', '47–48', '49–50', '51', '52']);
    expect([0, 40, 41, 42, 43, 46, 47, 50, 51, 52].map(bucketOf)).toEqual([0, 0, 1, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('OLS recovers an exact line and matches a hand computation', () => {
    const exact = ols([40, 44, 48, 52], [5000, 6200, 7400, 8600]);
    expect(exact.slope).toBeCloseTo(300, 9);
    expect(exact.intercept).toBeCloseTo(-7000, 6);
    expect(exact.se).toBeCloseTo(0, 9);
    // values cross-checked in Python (numpy-free closed form)
    const fit = ols([49, 47, 46, 47, 44, 48], [11650, 10050, 9350, 9300, 9600, 9300]);
    expect(fit.slope).toBeCloseTo(291.573, 2);
    expect(fit.se).toBeCloseTo(222.323, 2);
    expect(fit.seHC1).toBeCloseTo(258.220, 2);
    expect(median([3, 1, 2, 10])).toBe(2.5);
  });

  it('summarises and pairs engines from a saved new-layout file', () => {
    const accA = run('fast', 30);
    const accB = run('greedy', 30);
    const file = {
      set: 'TRAIN',
      seed: TRAIN,
      startIndex: START,
      games: 30,
      recordFields: [...RECORD_FIELDS],
      engines: [
        { name: 'fast', label: 'fast', records: Array.from(accA.records!) },
        { name: 'greedy', label: 'greedy', records: Array.from(accB.records!) },
      ],
    };
    const engines = poolEngines([{ path: 'mem.json', json: file }]).engines;
    expect(engines.map((e) => e.name)).toEqual(['fast', 'greedy']);
    const s = summarizeFlow(engines[0]!.games);
    expect(s.games).toBe(30);
    expect(s.accountingViolations).toBe(0);
    expect(s.histogram.reduce((a, h) => a + h.count, 0)).toBe(30);
    expect(s.scored.mean).toBeCloseTo(accA.sumCardsScored / 30, 9);
    expect(s.stranded.mean + s.held.mean + s.busted.mean + s.scored.mean + s.neverDealt.mean).toBeCloseTo(DECK, 9);
    const p = pairedFlow(engines[0]!, engines[1]!);
    expect(p.decks).toBe(30);
    expect(p.scored.meanDiff).toBeCloseTo((accB.sumCardsScored - accA.sumCardsScored) / 30, 9);
    expect(p.scored.more + p.scored.same + p.scored.fewer).toBeCloseTo(1, 9);
    // the same file twice: one game per deck and engine
    const twice = poolEngines([
      { path: 'a.json', json: file },
      { path: 'b.json', json: file },
    ]).engines;
    expect(twice[0]!.games.length).toBe(30);
    expect(twice[0]!.duplicates).toBe(30);
    expect(twice[0]!.conflicts).toBe(0);
  });
});

describe('cardFlowReport: 95 % CI from Student t', () => {
  it('matches published two-sided t critical values', () => {
    // standard t-table values of t(0.975, df)
    const table: [number, number][] = [
      [1, 12.7062],
      [2, 4.3027],
      [3, 3.1824],
      [5, 2.5706],
      [10, 2.2281],
      [30, 2.0423],
      [100, 1.984],
      [999, 1.9623],
    ];
    for (const [df, t] of table) expect(studentTCritical(df), `df ${df}`).toBeCloseTo(t, 3);
    expect(studentTwoSidedCdf(studentTCritical(7), 7)).toBeCloseTo(0.95, 10);
    expect(studentTwoSidedCdf(studentTCritical(8, 0.99), 8)).toBeCloseTo(0.99, 10);
    // approaches the normal 1.96 from above
    expect(studentTCritical(100_000)).toBeGreaterThan(1.959964);
    expect(studentTCritical(100_000)).toBeLessThan(1.96);
    expect(Number.isNaN(studentTCritical(0))).toBe(true);
  });

  it('the paired CI half-width is t(n − 1) · SE, not 1.96 · SE', () => {
    const d = [-2, -4, -3, -6, -1, -5];
    const p = pairedDiff(d);
    const sd = Math.sqrt(d.reduce((a, x) => a + (x - p.meanDiff) ** 2, 0) / (d.length - 1));
    expect(p.se).toBeCloseTo(sd / Math.sqrt(6), 12);
    expect(p.tCrit).toBeCloseTo(2.5706, 3);
    expect(p.ci95[1] - p.meanDiff).toBeCloseTo(p.tCrit * p.se, 12);
    expect(p.meanDiff - p.ci95[0]).toBeCloseTo(p.tCrit * p.se, 12);
    expect(Number.isNaN(pairedDiff([3]).ci95[0])).toBe(true); // one deck: no interval
  });
});

describe('cardFlowReport: pooling several files', () => {
  const G = 12;
  const S = RECORD_SIZE;
  const idx = (f: string) => (RECORD_FIELDS as readonly string[]).indexOf(f);
  const accRef = run('fast', G);
  const accX = run('greedy', G);
  const recsOf = (acc: SimAccumulator) => Array.from(acc.records!.subarray(0, acc.games * S));
  const scoresOf = (recs: number[]) => Array.from({ length: recs.length / S }, (_, g) => recs[g * S]!);
  /** A game the engine failed on, as runSimulation records it: failed = 1, no cards, no card flow, score 0. */
  const failGame = (recs: number[], g: number) => {
    const r = [...recs];
    for (const f of ['score', 'cards', 'cardsScored', 'cardsStranded', 'cardsHeld', 'cardsBusted']) r[g * S + idx(f)] = 0;
    r[g * S + idx('failed')] = 1;
    return r;
  };
  type Eng = { name: string; records: number[]; model?: string | null; search?: unknown };
  const file = (engines: Eng[], extra: Record<string, unknown> = {}) => ({
    set: 'TRAIN',
    seed: TRAIN,
    startIndex: START,
    games: G,
    rulesVersion: 'r-test',
    commit: 'abc1234',
    recordFields: [...RECORD_FIELDS],
    engines: engines.map((e) => ({ label: e.name, model: null, search: null, ...e, scores: scoresOf(e.records) })),
    ...extra,
  });
  const ref = { name: 'ref', records: recsOf(accRef) };
  const xOk = { name: 'x', records: recsOf(accX) };
  const xFailed = { name: 'x', records: failGame(recsOf(accX), 3) };

  it('a completed game replaces a failed one whatever the file order', () => {
    const A = { path: 'A.json', json: file([ref, xFailed]) };
    const B = { path: 'B.json', json: file([xOk]) };
    const ab = poolEngines([A, B]).engines;
    const ba = poolEngines([B, A]).engines;
    const x = (es: typeof ab) => es.find((e) => e.name === 'x')!;
    const r = (es: typeof ab) => es.find((e) => e.name === 'ref')!;
    for (const es of [ab, ba]) {
      expect(x(es).games.length).toBe(G);
      expect(x(es).games.every((g) => !g.failed)).toBe(true);
      expect(x(es).duplicates).toBe(G);
      expect(x(es).conflicts).toBe(0);
      expect(summarizeFlow(x(es).games).failedExcluded).toBe(0);
      expect(pairedFlow(r(es), x(es)).decks).toBe(G);
    }
    expect(x(ab).failedReplaced).toBe(1);
    expect(x(ba).failedReplaced).toBe(0);
    const byDeck = (e: ReturnType<typeof x>) => [...e.games].sort((a, b) => a.deck.localeCompare(b.deck)).map((g) => [g.deck, g.score, g.scored]);
    expect(byDeck(x(ab))).toEqual(byDeck(x(ba)));
    expect(pairedFlow(r(ab), x(ab))).toEqual(pairedFlow(r(ba), x(ba)));
    // a failed game with no completed replacement is still left out
    const onlyA = poolEngines([A]).engines;
    expect(summarizeFlow(x(onlyA).games).failedExcluded).toBe(1);
    expect(pairedFlow(r(onlyA), x(onlyA)).decks).toBe(G - 1);
  });

  it('counts duplicates of a deck whose results differ (first file kept)', () => {
    const changed = [...xOk.records];
    changed[5 * S + idx('score')]! += 100;
    const A = { path: 'A.json', json: file([xOk]) };
    const C = { path: 'C.json', json: file([{ name: 'x', records: changed }]) };
    const p = poolEngines([A, C]).engines[0]!;
    expect(p.duplicates).toBe(G);
    expect(p.conflicts).toBe(1);
    expect(p.games[5]!.score).toBe(xOk.records[5 * S]);
  });

  it('refuses to mix rules versions or one engine\'s commits / configs, unless allowMixed', () => {
    const A = { path: 'A.json', json: file([ref, xOk]) };
    const newCommit = { path: 'B.json', json: file([xOk], { commit: 'def5678' }) };
    expect(() => poolEngines([A, newCommit])).toThrow(/engine "x".*different commit.*A\.json \(abc1234\).*B\.json \(def5678\)/s);
    const mixed = poolEngines([A, newCommit], { allowMixed: true });
    expect(mixed.warnings.length).toBe(1);
    expect(mixed.engines.find((e) => e.name === 'x')!.games.length).toBe(G);
    // different engines at different commits (old baseline vs new engine) is a normal comparison
    expect(poolEngines([{ path: 'A.json', json: file([ref]) }, { path: 'B.json', json: file([xOk], { commit: 'def5678' }) }]).warnings).toEqual([]);
    // a different rules version is a different game, even between different engines
    const otherRules = { path: 'R.json', json: file([{ ...xOk, name: 'y' }], { rulesVersion: 'r-other' }) };
    expect(() => poolEngines([A, otherRules])).toThrow(/different rules versions/);
    expect(poolEngines([A, otherRules], { only: ['ref', 'x'] }).warnings).toEqual([]); // R.json contributes nothing
    // the same engine name with another model or search configuration
    expect(() => poolEngines([A, { path: 'M.json', json: file([{ ...xOk, model: 'm@2' }]) }])).toThrow(/different model/);
    expect(() => poolEngines([A, { path: 'Q.json', json: file([{ ...xOk, search: { nodeBudget: 1 } }]) }])).toThrow(/different search configuration/);
  });

  it('refuses records that disagree with the file\'s games or the saved scores', () => {
    expect(() => flowsFromSaved(file([xOk], { games: G + 1 }), 'g.json')).toThrow(/12 games but the file says games = 13/);
    const f = file([xOk]);
    f.engines[0]!.scores[4]! += 1;
    expect(() => flowsFromSaved(f, 's.json')).toThrow(/game 4 \(deck 900004\) has score/);
    const short = file([xOk]);
    short.engines[0]!.scores.pop();
    expect(() => flowsFromSaved(short, 'n.json')).toThrow(/"scores" has 11/);
  });
});
