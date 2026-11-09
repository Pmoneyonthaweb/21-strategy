/**
 * Decision features and weakness patterns for the discovery campaign.
 *
 * Everything here is computed from a recorded game's visible state: the board,
 * the current rank, the observed remaining counts, Holds, lives, streak and
 * banked score. The deck suffix is never read. A "weakness" is a visible,
 * checkable event (a legal 21 left on the table, a streak reset while a scoring
 * action existed, a Hold spent on a healthy lane, a forced bust, a low-cover
 * choice, a clogged board), not a hindsight judgement.
 *
 * The campaign groups these events by coarse board buckets and ranks them by
 * frequency × severity. The ranking only proposes candidate families; the
 * paired screen decides whether any of them helps.
 */
import { getCompactRules } from '../../../src/engine/compactGame';
import { F_BUST, F_SCORED, F_T5, F_T21, F_T521 } from '../../../src/engine/columnTable';
import { unpackCode } from '../../../src/engine/columnTable';
import { legalActions } from '../analysis';
import { isWeakLane, cloggedLanes, deadLaneCount } from '../lanes';
import { applyMove, type Decision } from '../play';
import { boardCover } from '../setupInteraction';

export type WeaknessEvent =
  | 'missed-21'
  | 'streak-reset'
  | 'hold-on-healthy'
  | 'forced-bust'
  | 'low-cover-choice'
  | 'clogged-board';

export interface DecisionFeatureRow {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly score: number;
  readonly streak: number;
  readonly holds: number;
  readonly busts: number;
  readonly emptyLanes: number;
  readonly fiveCardLanes: number;
  readonly cloggedBefore: number;
  readonly deadBefore: number;
  readonly coverBefore: number;
  readonly coverAfter: number;
  readonly tensLeft: number;
  readonly acesLeft: number;
  readonly lowLeft: number;
  readonly actions: number;
  readonly safeActions: number;
  readonly available21: number;
  readonly availableRegular21: number;
  readonly availableFiveCard21: number;
  readonly availableFiveCard: number;
  readonly availableScoring: number;
  readonly chosenHold: boolean;
  readonly chosenScored: boolean;
  readonly chosenBust: boolean;
  readonly immediateReward: number;
  readonly missed21Reward: number;
  readonly events: readonly WeaknessEvent[];
}

export interface PatternBucket {
  readonly cards: 'end' | 'late' | 'mid' | 'early';
  readonly streak: 'none' | 'low' | 'mid' | 'high';
  readonly holds: '0' | '1' | '2';
  readonly cover: 'exposed' | 'mixed' | 'covered';
  readonly clogged: '0' | '1' | '2+';
  /** Remaining ten-value density: the deck starts with 16. */
  readonly tens: 'scarce' | 'normal' | 'rich';
}

export interface WeaknessPattern {
  readonly id: string;
  readonly event: WeaknessEvent;
  readonly bucket: PatternBucket;
  readonly count: number;
  readonly games: number;
  readonly shareOfDecisions: number;
  readonly meanSeverity: number;
  readonly rankScore: number;
  readonly example: { readonly seed: number; readonly index: number; readonly turn: number };
  readonly suggestedFamily: 'setup' | 'hold' | 'streak' | 'five-card' | 'compute';
  readonly note: string;
}

export interface DiagnosisSummary {
  readonly kind: 'discovery-diagnosis';
  readonly generatedAt: string;
  readonly role: string;
  readonly seed: number;
  readonly decks: number;
  readonly decisions: number;
  readonly actionable: number;
  readonly baseMean: number;
  readonly baseSd: number;
  readonly events: Readonly<Record<WeaknessEvent, number>>;
  readonly patterns: readonly WeaknessPattern[];
  readonly board: {
    readonly meanEmptyLanes: number;
    readonly meanClogged: number;
    readonly meanCover: number;
    readonly meanTensLeft: number;
    readonly meanAcesLeft: number;
    readonly meanFiveCardLanes: number;
  };
}

function bandCards(n: number): PatternBucket['cards'] {
  if (n <= 12) return 'end';
  if (n <= 24) return 'late';
  if (n <= 36) return 'mid';
  return 'early';
}
function bandStreak(n: number): PatternBucket['streak'] {
  if (n <= 0) return 'none';
  if (n === 1) return 'low';
  if (n <= 3) return 'mid';
  return 'high';
}
function bandHolds(n: number): PatternBucket['holds'] {
  return n >= 2 ? '2' : n === 1 ? '1' : '0';
}
function bandCover(x: number): PatternBucket['cover'] {
  if (x < 0.6) return 'exposed';
  if (x < 0.9) return 'mixed';
  return 'covered';
}
function bandClogged(n: number): PatternBucket['clogged'] {
  return n >= 2 ? '2+' : n === 1 ? '1' : '0';
}
function bandTens(n: number): PatternBucket['tens'] {
  if (n <= 5) return 'scarce';
  if (n <= 11) return 'normal';
  return 'rich';
}

const FAMILY: Readonly<Record<WeaknessEvent, WeaknessPattern['suggestedFamily']>> = Object.freeze({
  'missed-21': 'setup',
  'streak-reset': 'streak',
  'hold-on-healthy': 'hold',
  'forced-bust': 'hold',
  'low-cover-choice': 'setup',
  'clogged-board': 'setup',
});

const NOTE: Readonly<Record<WeaknessEvent, string>> = Object.freeze({
  'missed-21': 'A legal regular 21 or five-card 21 was available and the engine did not take it.',
  'streak-reset': 'The engine played a non-scoring card while a safe scoring action existed, resetting the streak.',
  'hold-on-healthy': 'A Hold was spent on a lane that was not weak (still had useful futures).',
  'forced-bust': 'No safe placement and no legal Hold-plus-placement existed; the bust was forced.',
  'low-cover-choice': 'The chosen action left the board with a low share of safe landing ranks.',
  'clogged-board': 'The board already had two or more clogged lanes at the decision.',
});

/** Extract one row per decision that has at least two legal actions. */
export function extractDecisionFeatures(decision: Decision, seed: number, index: number): DecisionFeatureRow | null {
  const cr = getCompactRules();
  const s = decision.state;
  const r = decision.rank;
  const moves = legalActions(s, r, cr);
  if (moves.length < 2) return null;
  let safeActions = 0;
  let available21 = 0;
  let availableRegular21 = 0;
  let availableFiveCard21 = 0;
  let availableFiveCard = 0;
  let availableScoring = 0;
  let missed21Reward = 0;
  let chosenFlags = 0;
  let chosenReward = 0;
  for (const move of moves) {
    const applied = applyMove(s, r, move);
    const flags = applied.flags;
    const safe = (flags & F_BUST) === 0;
    if (safe) safeActions++;
    if (move === decision.move) {
      chosenFlags = flags;
      chosenReward = applied.reward;
    }
    if (!safe) continue;
    if (flags & F_T21) availableRegular21++;
    if (flags & F_T521) availableFiveCard21++;
    if (flags & F_T5) availableFiveCard++;
    if (flags & (F_T21 | F_T521)) {
      available21++;
      if (applied.reward > missed21Reward) missed21Reward = applied.reward;
    }
    if (flags & F_SCORED) availableScoring++;
  }
  const chosenScored = (chosenFlags & F_SCORED) !== 0;
  const chosenBust = (chosenFlags & F_BUST) !== 0;
  const chosenHold = (decision.move >> 3) - 1 >= 0;
  const heldCode = chosenHold ? s.cols[(decision.move >> 3) - 1]! : 0;
  const after = applyMove(s, r, decision.move).state;
  const coverBefore = boardCover(s, cr);
  const coverAfter = boardCover(after, cr);
  const cloggedBefore = cloggedLanes(s.cols);
  const events: WeaknessEvent[] = [];
  if (available21 > 0 && !(chosenFlags & (F_T21 | F_T521))) events.push('missed-21');
  if (s.streak > 0 && !chosenScored && availableScoring > 0) events.push('streak-reset');
  if (chosenHold && heldCode !== 0 && !isWeakLane(heldCode)) events.push('hold-on-healthy');
  if (safeActions === 0) events.push('forced-bust');
  if (coverAfter < 0.6) events.push('low-cover-choice');
  if (cloggedBefore >= 2) events.push('clogged-board');
  return {
    seed,
    index,
    turn: decision.turn,
    cardsLeft: s.n,
    score: decision.scoreBefore,
    streak: s.streak,
    holds: s.holds,
    busts: s.busts,
    emptyLanes: [...s.cols].filter((c) => c === 0).length,
    fiveCardLanes: [...s.cols].filter((c) => {
      if (c === 0) return false;
      const u = unpackCode(c);
      return u.cardCount === 4 && u.hardTotal + (u.hasAce ? 10 : 0) <= 21;
    }).length,
    cloggedBefore,
    deadBefore: deadLaneCount(s.cols),
    coverBefore,
    coverAfter,
    tensLeft: s.deck[9]!,
    acesLeft: s.deck[0]!,
    lowLeft: s.deck[1]! + s.deck[2]! + s.deck[3]! + s.deck[4]! + s.deck[5]!,
    actions: moves.length,
    safeActions,
    available21,
    availableRegular21,
    availableFiveCard21,
    availableFiveCard,
    availableScoring,
    chosenHold,
    chosenScored,
    chosenBust,
    immediateReward: chosenReward,
    missed21Reward,
    events,
  };
}

function severity(row: DecisionFeatureRow, event: WeaknessEvent): number {
  switch (event) {
    case 'missed-21':
      return Math.max(200, row.missed21Reward);
    case 'streak-reset':
      return 200 + 80 * row.streak;
    case 'hold-on-healthy':
      return 200;
    case 'forced-bust':
      return 600;
    case 'low-cover-choice':
      return 300 * Math.max(0, 0.65 - row.coverAfter);
    case 'clogged-board':
      return 150 * row.cloggedBefore;
  }
}

export function aggregatePatterns(rows: readonly DecisionFeatureRow[], decisions: number): WeaknessPattern[] {
  const byKey = new Map<
    string,
    { event: WeaknessEvent; bucket: PatternBucket; count: number; games: Set<number>; severity: number; example: DecisionFeatureRow }
  >();
  for (const row of rows) {
    for (const event of row.events) {
      const bucket: PatternBucket = {
        cards: bandCards(row.cardsLeft),
        streak: bandStreak(row.streak),
        holds: bandHolds(row.holds),
        cover: bandCover(row.coverAfter),
        clogged: bandClogged(row.cloggedBefore),
        tens: bandTens(row.tensLeft),
      };
      const key = `${event}|${bucket.cards}|${bucket.streak}|${bucket.holds}|${bucket.cover}|${bucket.clogged}|${bucket.tens}`;
      const hit = byKey.get(key);
      if (hit) {
        hit.count++;
        hit.games.add(row.index);
        hit.severity += severity(row, event);
      } else {
        byKey.set(key, { event, bucket, count: 1, games: new Set([row.index]), severity: severity(row, event), example: row });
      }
    }
  }
  return [...byKey.entries()]
    .map(([key, v]) => ({
      id: key,
      event: v.event,
      bucket: v.bucket,
      count: v.count,
      games: v.games.size,
      shareOfDecisions: decisions ? v.count / decisions : 0,
      meanSeverity: v.severity / v.count,
      rankScore: v.count * (v.severity / v.count),
      example: { seed: v.example.seed, index: v.example.index, turn: v.example.turn },
      suggestedFamily: FAMILY[v.event],
      note: NOTE[v.event],
    }))
    .sort((a, b) => b.rankScore - a.rankScore);
}

export function summarizeDiagnosis(input: {
  role: string;
  seed: number;
  decks: number;
  rows: readonly DecisionFeatureRow[];
  decisions: number;
  scores: readonly number[];
}): DiagnosisSummary {
  const events: Record<WeaknessEvent, number> = {
    'missed-21': 0,
    'streak-reset': 0,
    'hold-on-healthy': 0,
    'forced-bust': 0,
    'low-cover-choice': 0,
    'clogged-board': 0,
  };
  for (const row of input.rows) for (const e of row.events) events[e]++;
  const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const scores = input.scores;
  const scoreMean = mean(scores);
  const sd = scores.length > 1 ? Math.sqrt(scores.reduce((a, b) => a + (b - scoreMean) ** 2, 0) / (scores.length - 1)) : 0;
  return {
    kind: 'discovery-diagnosis',
    generatedAt: new Date().toISOString(),
    role: input.role,
    seed: input.seed,
    decks: input.decks,
    decisions: input.decisions,
    actionable: input.rows.length,
    baseMean: scoreMean,
    baseSd: sd,
    events,
    patterns: aggregatePatterns(input.rows, input.decisions).slice(0, 24),
    board: {
      meanEmptyLanes: mean(input.rows.map((r) => r.emptyLanes)),
      meanClogged: mean(input.rows.map((r) => r.cloggedBefore)),
      meanCover: mean(input.rows.map((r) => r.coverBefore)),
      meanTensLeft: mean(input.rows.map((r) => r.tensLeft)),
      meanAcesLeft: mean(input.rows.map((r) => r.acesLeft)),
      meanFiveCardLanes: mean(input.rows.map((r) => r.fiveCardLanes)),
    },
  };
}
