/**
 * COACH – the pure parts: deviations of a recorded game, the analysis store and its summary, the paired
 * practice ledger (accumulation, confidence interval, never replaying a deck) and tolerant loading of both.
 */
import { describe, expect, it } from 'vitest';
import type { ActionRecord, AnyMove, CardMove, Rank } from '../types/game';
import type { ReplayDecision, ReplayRecord } from '../replay/schema';
import type { EngineLine, ForesightResult, PracticeResult } from '../coach/types';
import { deviationsOf, engineFollowedShare, sameMove } from '../coach/deviations';
import { COACH_KEY, loadCoach, normaliseCoach, saveCoach, summariseCoach, upsertAnalysis, type CoachAnalysis } from '../coach/coachStore';
import {
  PRACTICE_KEY,
  PRACTICE_START_INDEX,
  Z95,
  addDeckReplay,
  addPracticeResult,
  emptyEntry,
  leaderOf,
  loadLedger,
  normaliseLedger,
  saveLedger,
  verdictOf,
  withEntry,
} from '../coach/practiceLedger';
import { MemoryStorage, THROWING_STORAGE } from './memoryStorage';

// ---------------------------------------------------------------------------
// Hand-built records
// ---------------------------------------------------------------------------

const play = (column: number): CardMove => ({ type: 'PLAY', column });
const holdPlay = (holdColumn: number, column: number): CardMove => ({ type: 'HOLD_AND_PLAY', holdColumn, column });

function action(kind: 'CARD' | 'HOLD', card: Rank | null, recommended: CardMove | null, actual: AnyMove, followed: boolean | null): ActionRecord {
  return {
    kind,
    incomingCard: card,
    recommendedMove: recommended,
    actualMove: actual,
    followedRecommendation: followed,
    scoreBefore: 0,
    scoreAfter: 0,
    columnsBefore: [[], [], [], []],
    columnsAfter: [[], [], [], []],
    events: [],
    reason: '',
    decisionTimeMs: null,
    timestamp: 0,
  };
}

function decision(moveIndex: number, recommended: CardMove | null, applied: CardMove | null, source: ReplayDecision['actionSource'], alternatives: readonly { move: CardMove; value: number }[] | null): ReplayDecision {
  return {
    moveIndex,
    engine: 'v2',
    engineLabel: 'Optimal',
    action: 'PLAY',
    recommendedMove: recommended,
    appliedMove: applied,
    actionSource: source,
    value: null,
    valueUnits: 'score',
    confidence: null,
    depth: null,
    retrievalMs: null,
    computeMs: null,
    computeWasBackground: null,
    searchSource: null,
    exact: null,
    nodes: null,
    nodesMeaning: null,
    ttHitRate: null,
    leafEvals: null,
    extensions: null,
    tacticalBudget: null,
    timedOut: null,
    searchIncomplete: null,
    engineThrew: null,
    alternatives: alternatives ? alternatives.map((a) => ({ move: a.move, label: '', value: a.value, busts: false, clearsColumn: false, usesHold: false, points: 0, streakBonus: 0 })) : null,
    reasons: null,
    risk: null,
    endgame: null,
  };
}

const record = (moves: ActionRecord[], decisions: (ReplayDecision | null)[]): Pick<ReplayRecord, 'moves' | 'decisions'> => ({ moves, decisions });

describe('deviationsOf', () => {
  it('finds nothing when every card followed the recommendation', () => {
    const rec = record(
      [action('CARD', 'A', play(0), play(0), true), action('CARD', '7', play(1), play(1), true)],
      [decision(0, play(0), play(0), 'engine-auto', null), decision(1, play(1), play(1), 'engine-auto', null)],
    );
    const d = deviationsOf(rec);
    expect(d.count).toBe(0);
    expect(d.estimatedCost).toBe(0);
    expect(d.unknownCosts).toBe(0);
    expect(d.cardMoves).toBe(2);
    expect(engineFollowedShare(rec)).toBe(1);
  });

  it('prices a corrected move from the alternatives at decision time', () => {
    const rec = record(
      [action('CARD', 'A', play(0), play(0), true), action('CARD', '9', play(2), play(3), false), action('CARD', 'T', holdPlay(1, 0), play(1), false)],
      [
        null,
        decision(1, play(2), play(3), 'player-corrected', [
          { move: play(2), value: 8200 },
          { move: play(3), value: 8075 },
        ]),
        // the applied move is not among the alternatives listed – the cost is unknown, not 0
        decision(2, holdPlay(1, 0), play(1), 'player-corrected', [{ move: holdPlay(1, 0), value: 8300 }]),
      ],
    );
    const d = deviationsOf(rec);
    expect(d.count).toBe(2);
    expect(d.deviations[0]).toMatchObject({ index: 1, cardNumber: 2, card: '9', kind: 'corrected', estimatedCost: 125 });
    expect(d.deviations[1]).toMatchObject({ index: 2, cardNumber: 3, kind: 'corrected', estimatedCost: null });
    expect(d.estimatedCost).toBe(125);
    expect(d.unknownCosts).toBe(1);
    expect(engineFollowedShare(rec)).toBeCloseTo(1 / 3);
  });

  it('uses followedRecommendation === false when no decision was captured, and ignores a "correction" to the same move', () => {
    const rec = record(
      [action('CARD', '5', play(1), play(2), false), action('CARD', '6', play(0), play(0), false)],
      [null, decision(1, play(0), play(0), 'player-corrected', [{ move: play(0), value: 100 }])],
    );
    const d = deviationsOf(rec);
    expect(d.count).toBe(1);
    expect(d.deviations[0]).toMatchObject({ index: 0, recommended: play(1), applied: play(2), estimatedCost: null });
  });

  it('counts a standalone hold as a deviation with no cost estimate, and does not count it as a card', () => {
    const hold: AnyMove = { type: 'HOLD', column: 2 };
    const rec = record([action('CARD', 'A', play(0), play(0), true), action('HOLD', null, null, hold, null), action('CARD', '2', play(0), play(0), true)], [null, null, null]);
    const d = deviationsOf(rec);
    expect(d.count).toBe(1);
    expect(d.deviations[0]).toMatchObject({ index: 1, cardNumber: 1, kind: 'hold', applied: hold, estimatedCost: null });
    expect(d.unknownCosts).toBe(1);
    expect(d.cardMoves).toBe(2);
    // a hold is not a disregarded card recommendation
    expect(engineFollowedShare(rec)).toBe(1);
    expect(engineFollowedShare(record([], []))).toBeNull();
  });

  it('sameMove compares hold columns too', () => {
    expect(sameMove(play(1), play(1))).toBe(true);
    expect(sameMove(play(1), play(2))).toBe(false);
    expect(sameMove(holdPlay(0, 1), holdPlay(0, 1))).toBe(true);
    expect(sameMove(holdPlay(0, 1), holdPlay(2, 1))).toBe(false);
    expect(sameMove(holdPlay(0, 1), play(1))).toBe(false);
    expect(sameMove(null, play(1))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Coach store
// ---------------------------------------------------------------------------

function line(score: number, extra: Partial<EngineLine> = {}): EngineLine {
  return { engine: 'optimal', cardsDealt: 52, score, busts: 0, holdsUsed: 1, cardsPlayed: 52, completed: true, perfect: false, chains4: 0, chains3: 0, chains2: 0, streakPoints: 0, moves: [], ...extra };
}
function foresight(score: number, complete = true): ForesightResult {
  return { score, complete, cardsKnown: 52, statesExpanded: 1000, ms: 10, chains4: 0, chains3: 0, chains2: 0, fiveCard21s: 0, staysUsed: 0 };
}
function analysis(gameId: string, myScore: number, engine: number | null, fs: number | null, extra: Partial<CoachAnalysis> = {}): CoachAnalysis {
  return {
    gameId,
    analysedAt: 1,
    cardsKnown: 52,
    complete: true,
    myScore,
    engineLine: engine === null ? null : line(engine),
    foresight: fs === null ? null : foresight(fs),
    deviations: { count: 0, estimatedCost: 0, unknownCosts: 0 },
    exactEndgameLoss: null,
    ...extra,
  };
}

describe('coachStore', () => {
  it('summarises paired gaps over the games that have each number', () => {
    const list = [
      analysis('a', 8000, 8500, 9000, { deviations: { count: 2, estimatedCost: 300, unknownCosts: 1 } }),
      analysis('b', 9000, 8800, 9600, { foresight: foresight(9600, false) }),
      analysis('c', 7000, null, 9000),
      analysis('d', 8500, 8500, null, { complete: false }),
    ];
    const s = summariseCoach(list);
    expect(s.n).toBe(4);
    expect(s.withEngine).toBe(3);
    expect(s.withForesight).toBe(3);
    expect(s.withBoth).toBe(2);
    expect(s.meanMine).toBe((8000 + 9000 + 7000 + 8500) / 4);
    expect(s.meanEngine).toBe((8500 + 8800 + 8500) / 3);
    expect(s.meanMineVsEngine).toBe((8000 + 9000 + 8500) / 3);
    expect(s.meanCostOfDeviating).toBeCloseTo((500 - 200 + 0) / 3);
    expect(s.meanLeftOnTable).toBeCloseTo((1000 + 600 + 2000) / 3);
    expect(s.meanEngineGap).toBeCloseTo((500 + 800) / 2);
    expect(s.mineAtLeastEngine).toBe(2); // b (beat it) and d (tied)
    expect(s.engineBeatMine).toBe(1);
    expect(s.foresightIncomplete).toBe(1);
    expect(s.partialDecks).toBe(1);
    expect(s.deviationCount).toBe(2);
    expect(s.deviationCost).toBe(300);
    expect(s.deviationUnknown).toBe(1);
    expect(s.leftOnTableBuckets.find((b) => b.label === '251–1,000')?.count).toBe(2);
    expect(s.leftOnTableBuckets.find((b) => b.label === '1,001–2,500')?.count).toBe(1);
    expect(s.costBuckets.find((b) => b.label === 'below 0')?.count).toBe(1);
    expect(s.costBuckets.find((b) => b.label === '0')?.count).toBe(1);
  });

  it('handles an empty list', () => {
    const s = summariseCoach([]);
    expect(s.n).toBe(0);
    expect(s.meanMine).toBeNull();
    expect(s.meanLeftOnTable).toBeNull();
    expect(s.meanCostOfDeviating).toBeNull();
  });

  it('upserts by gameId', () => {
    const a = upsertAnalysis([], analysis('x', 1, null, null));
    const b = upsertAnalysis(a, analysis('x', 2, null, null));
    expect(b).toHaveLength(1);
    expect(b[0]!.myScore).toBe(2);
    expect(upsertAnalysis(b, analysis('y', 3, null, null))).toHaveLength(2);
  });

  it('loads tolerantly: malformed JSON, non-arrays, junk entries, missing fields, duplicates', () => {
    expect(normaliseCoach(null)).toEqual([]);
    expect(normaliseCoach('{not json')).toEqual([]);
    expect(normaliseCoach('{"a":1}')).toEqual([]);
    const raw = JSON.stringify([
      null,
      42,
      { gameId: 'no-score' },
      { gameId: '', myScore: 5 },
      { gameId: 'g1', myScore: 8000 }, // nothing else
      { gameId: 'g1', myScore: 8100, engineLine: { engine: 'optimal', score: 8300 }, foresight: { score: 'nope' }, deviations: { count: '3' }, exactEndgameLoss: 12 },
      { gameId: 'g2', myScore: 7000, engineLine: { engine: 'made-up', score: 1 }, foresight: { score: 9000, complete: 'yes' } },
    ]);
    const list = normaliseCoach(raw);
    expect(list.map((a) => a.gameId)).toEqual(['g1', 'g2']);
    const g1 = list[0]!;
    expect(g1.myScore).toBe(8100); // the later duplicate wins
    expect(g1.engineLine?.score).toBe(8300);
    expect(g1.engineLine?.moves).toEqual([]);
    expect(g1.foresight).toBeNull();
    expect(g1.deviations).toEqual({ count: 0, estimatedCost: 0, unknownCosts: 0 });
    expect(g1.exactEndgameLoss).toBe(12);
    expect(g1.complete).toBe(false);
    const g2 = list[1]!;
    expect(g2.engineLine).toBeNull(); // unknown engine id
    expect(g2.foresight?.complete).toBe(false);
  });

  it('round-trips through storage and never throws on a broken store', () => {
    const store = new MemoryStorage();
    const list = [analysis('a', 8000, 8500, 9000)];
    expect(saveCoach(store, list)).toBe(true);
    expect(store.touched).toEqual([COACH_KEY]);
    expect(loadCoach(store)).toEqual(list);
    expect(loadCoach(THROWING_STORAGE)).toEqual([]);
    expect(saveCoach(THROWING_STORAGE, list)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Practice ledger
// ---------------------------------------------------------------------------

function practiceResult(startIndex: number, a: number[], b: number[], extra: Partial<PracticeResult> = {}): PracticeResult {
  return {
    job: { engineA: 'search2x', engineB: 'optimal', seed: 1, startIndex, games: a.length },
    scoresA: a,
    scoresB: b,
    perfectA: 0,
    perfectB: 0,
    bustsA: 0,
    bustsB: 0,
    ms: 1,
    ...extra,
  };
}

describe('practiceLedger', () => {
  it('accumulates paired batches, W–L–T and advances nextStartIndex so no deck is replayed', () => {
    let e = emptyEntry();
    expect(e.nextStartIndex).toBe(PRACTICE_START_INDEX);
    e = addPracticeResult(e, practiceResult(e.nextStartIndex, [8100, 8000, 7900], [8000, 8000, 8000], { perfectA: 1, bustsB: 2 }), 5);
    expect(e.games).toBe(3);
    expect(e.wins).toBe(1);
    expect(e.losses).toBe(1);
    expect(e.ties).toBe(1);
    expect(e.sumDiff).toBe(0);
    expect(e.sumDiffSq).toBe(20000);
    expect(e.nextStartIndex).toBe(PRACTICE_START_INDEX + 3);
    expect(e.perfectChallenger).toBe(1);
    expect(e.bustsEngine).toBe(2);
    expect(e.updatedAt).toBe(5);
    e = addPracticeResult(e, practiceResult(e.nextStartIndex, [8200, 8200], [8000, 8000]));
    expect(e.games).toBe(5);
    expect(e.nextStartIndex).toBe(PRACTICE_START_INDEX + 5);
    expect(e.sumDiff).toBe(400);
    expect(e.sumChallenger).toBe(8100 + 8000 + 7900 + 8200 + 8200);
    expect(e.sumEngine).toBe(5 * 8000);
  });

  it('computes the mean difference, its standard error and a 95 % interval from the sufficient statistics', () => {
    const diffs = [120, -40, 60, 200, -20, 90];
    const e = addPracticeResult(
      emptyEntry(),
      practiceResult(
        PRACTICE_START_INDEX,
        diffs.map((d) => 8000 + d),
        diffs.map(() => 8000),
      ),
    );
    const v = verdictOf(e, 'Search 2×', 'Optimal');
    const n = diffs.length;
    const mean = diffs.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(diffs.reduce((a, d) => a + (d - mean) ** 2, 0) / (n - 1));
    expect(v.games).toBe(n);
    expect(v.meanDiff).toBeCloseTo(mean);
    expect(v.sd).toBeCloseTo(sd);
    expect(v.se).toBeCloseTo(sd / Math.sqrt(n));
    expect(v.ci95).toBeCloseTo((Z95 * sd) / Math.sqrt(n));
    expect(v.leader).toBe('challenger');
    expect(v.decisive).toBe(mean > (Z95 * sd) / Math.sqrt(n));
    expect(v.decksForTarget).toBe(Math.max(0, Math.ceil(((Z95 * sd) / 25) ** 2) - n));
    expect(v.sentence).toMatch(/^Search 2× leads by \+68 ± \d+ after 6 decks \(4–2–0\)/);
    expect(v.sentence).toContain('more decks needed for ±25');
    expect(v.wins).toBe(4);
    expect(v.losses).toBe(2);
  });

  it('is honest about tiny samples and dead heats', () => {
    const none = verdictOf(emptyEntry(), 'X', 'Y');
    expect(none.meanDiff).toBeNull();
    expect(none.leader).toBeNull();
    expect(none.sentence).toContain('No decks yet');
    const one = verdictOf(addPracticeResult(emptyEntry(), practiceResult(PRACTICE_START_INDEX, [7000], [8000])), 'X', 'Y');
    expect(one.meanDiff).toBe(-1000);
    expect(one.ci95).toBeNull();
    expect(one.decisive).toBe(false);
    expect(one.leader).toBe('engine');
    expect(one.sentence).toContain('Y leads by +1,000');
    expect(one.sentence).toContain('one deck');
    const even = verdictOf(addPracticeResult(emptyEntry(), practiceResult(PRACTICE_START_INDEX, [8000, 8000], [8000, 8000])), 'X', 'Y');
    expect(even.leader).toBe('even');
    expect(even.ci95).toBe(0);
    expect(even.decisive).toBe(false);
    expect(even.sentence).toMatch(/^Dead even/);
  });

  it('records my-deck replays once per game and picks a leader', () => {
    let e = emptyEntry();
    e = addDeckReplay(e, 'g1', { challenger: 8500, engine: 8300, perfectChallenger: true });
    e = addDeckReplay(e, 'g1', { challenger: 1, engine: 2 }); // ignored: already replayed
    e = addDeckReplay(e, 'g2', { challenger: 8000, engine: 8100 });
    expect(e.games).toBe(2);
    expect(e.replayedGameIds).toEqual(['g1', 'g2']);
    expect(e.sumDiff).toBe(100);
    expect(e.perfectChallenger).toBe(1);
    expect(e.nextStartIndex).toBe(PRACTICE_START_INDEX); // untouched for replays

    let ledger = withEntry({ practice: {}, myDecks: {} }, 'practice', 'search2x', addPracticeResult(emptyEntry(), practiceResult(PRACTICE_START_INDEX, [8100], [8000])));
    ledger = withEntry(ledger, 'practice', 'endgame13', addPracticeResult(emptyEntry(), practiceResult(PRACTICE_START_INDEX, [8300, 8300], [8000, 8000])));
    ledger = withEntry(ledger, 'practice', 'optimal6', emptyEntry());
    expect(leaderOf(ledger.practice)?.id).toBe('endgame13');
    expect(leaderOf({})).toBeNull();
  });

  it('loads tolerantly and clamps a stored start index that would replay decks', () => {
    expect(normaliseLedger(null)).toEqual({ practice: {}, myDecks: {} });
    expect(normaliseLedger('[1,2')).toEqual({ practice: {}, myDecks: {} });
    expect(normaliseLedger('[]')).toEqual({ practice: {}, myDecks: {} });
    const raw = JSON.stringify({
      practice: {
        search2x: { games: 10, sumDiff: 100, sumDiffSq: -5, nextStartIndex: 3 }, // index below the floor
        bogus: { games: 1 },
        endgame13: 'nope',
        optimal6: { games: '2', wins: 1, replayedGameIds: ['a', 7, 'b'], updatedAt: 'now' },
      },
      myDecks: null,
    });
    const l = normaliseLedger(raw);
    expect(Object.keys(l.practice).sort()).toEqual(['optimal6', 'search2x']);
    expect(l.practice.search2x).toMatchObject({ games: 10, sumDiff: 100, sumDiffSq: 0, nextStartIndex: PRACTICE_START_INDEX + 10, wins: 0 });
    expect(l.practice.optimal6).toMatchObject({ games: 0, wins: 1, replayedGameIds: ['a', 'b'], updatedAt: null, nextStartIndex: PRACTICE_START_INDEX });
    expect(l.myDecks).toEqual({});
  });

  it('round-trips through storage and never throws on a broken store', () => {
    const store = new MemoryStorage();
    const ledger = withEntry({ practice: {}, myDecks: {} }, 'practice', 'perfectGuard', addPracticeResult(emptyEntry(), practiceResult(PRACTICE_START_INDEX, [8100], [8000]), 9));
    expect(saveLedger(store, ledger)).toBe(true);
    expect(store.touched).toEqual([PRACTICE_KEY]);
    expect(loadLedger(store)).toEqual(ledger);
    expect(loadLedger(THROWING_STORAGE)).toEqual({ practice: {}, myDecks: {} });
    expect(saveLedger(THROWING_STORAGE, ledger)).toBe(false);
  });
});
