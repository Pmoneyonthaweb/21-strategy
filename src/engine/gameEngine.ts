/**
 * Immutable game-state transitions. Every change to a GameState goes through
 * `applyCard` or `applyStandaloneHold`; both finish in `commit`, which is the
 * single place derived counters (lives, holds, perfect-run flag…) are computed.
 */

import type {
  ActionRecord,
  AnyMove,
  CardMove,
  Column,
  GameEvent,
  GameOverReason,
  GameState,
  Rank,
  ScoreTally,
} from '../types/game';
import { RANKS } from '../types/game';
import { GAME_RULES, totalDeckSize, type GameRules } from '../config/gameRules';
import { fullDeckCounts, rankIndex, rankLabel, rankPlural } from './cards';
import { evaluateColumn, evaluatePlacement, streakAfterHold, updateStreak } from './scoringEngine';
import { getCompactRules, terminalAwards } from './compactGame';

export type GameErrorCode =
  | 'GAME_OVER'
  | 'RANK_EXHAUSTED'
  | 'INVALID_COLUMN'
  | 'NO_HOLDS'
  | 'HOLD_EMPTY_COLUMN'
  | 'INVALID_STATE';

export interface GameError {
  readonly code: GameErrorCode;
  readonly message: string;
}

export type ApplyResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: GameError };

export interface ActionMeta {
  readonly recommendedMove?: CardMove | null;
  readonly reason?: string;
  readonly decisionTimeMs?: number | null;
  readonly timestamp?: number;
}

const EMPTY_TALLY: ScoreTally = {
  twentyOnes: 0,
  threeSevens: 0,
  fiveCards: 0,
  fiveCard21s: 0,
  wildClears: 0,
  busts: 0,
  holdsUsed: 0,
  streakBonusPoints: 0,
  longestStreak: 0,
};

export function createInitialState(rules: GameRules = GAME_RULES): GameState {
  const columns: Column[] = [];
  for (let i = 0; i < rules.columnCount; i++) columns.push([]);
  return {
    columns,
    remainingDeck: fullDeckCounts(rules),
    cardsSeen: [],
    cardsProcessed: 0,
    currentScore: 0,
    currentStreak: 0,
    livesRemaining: rules.maxLives,
    bustsUsed: 0,
    holdsRemaining: rules.maxHolds,
    holdsUsed: 0,
    gameOver: false,
    gameOverReason: null,
    perfectRunStillPossible: true,
    perfectBonusAwarded: false,
    tally: EMPTY_TALLY,
    actionHistory: [],
  };
}

function fail(code: GameErrorCode, message: string): ApplyResult {
  return { ok: false, error: { code, message } };
}

function columnName(i: number): string {
  return `C${i + 1}`;
}

export function describeMove(move: AnyMove): string {
  switch (move.type) {
    case 'PLAY':
      return `PLAY ${columnName(move.column)}`;
    case 'HOLD_AND_PLAY':
      return `HOLD ${columnName(move.holdColumn)} → PLAY ${columnName(move.column)}`;
    case 'HOLD':
      return `HOLD ${columnName(move.column)}`;
  }
}

export function movesEqual(a: AnyMove | null | undefined, b: AnyMove | null | undefined): boolean {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'HOLD_AND_PLAY' && b.type === 'HOLD_AND_PLAY') {
    return a.holdColumn === b.holdColumn && a.column === b.column;
  }
  return a.column === b.column;
}

/** Can this rank still be entered? */
export function isRankAvailable(state: GameState, rank: Rank): boolean {
  return (state.remainingDeck[rankIndex(rank)] ?? 0) > 0;
}

export function rankExhaustedMessage(rank: Rank): string {
  return `NO ${rankPlural(rank)} REMAINING`;
}

interface Draft {
  columns: Column[];
  remainingDeck: number[];
  cardsSeen: Rank[];
  score: number;
  streak: number;
  bustsUsed: number;
  holdsUsed: number;
  tally: {
    -readonly [K in keyof ScoreTally]: ScoreTally[K];
  };
  events: GameEvent[];
}

function draftFrom(state: GameState): Draft {
  return {
    columns: [...state.columns],
    remainingDeck: [...state.remainingDeck],
    cardsSeen: [...state.cardsSeen],
    score: state.currentScore,
    streak: state.currentStreak,
    bustsUsed: state.bustsUsed,
    holdsUsed: state.holdsUsed,
    tally: { ...state.tally },
    events: [],
  };
}

/** The single place a finished draft becomes a GameState (all derived fields computed here). */
function commit(prev: GameState, d: Draft, record: Omit<ActionRecord, 'scoreAfter' | 'columnsAfter' | 'events'>, rules: GameRules): GameState {
  const deckSize = totalDeckSize(rules);
  const cardsProcessed = d.cardsSeen.length;
  let gameOver = false;
  let gameOverReason: GameOverReason | null = null;
  let perfectBonusAwarded = prev.perfectBonusAwarded;

  if (d.bustsUsed >= rules.maxLives) {
    gameOver = true;
    gameOverReason = 'OUT_OF_LIVES';
  } else if (cardsProcessed >= deckSize) {
    gameOver = true;
    gameOverReason = 'DECK_COMPLETE';
    if (!perfectBonusAwarded) {
      // Same definition as the compact engines (terminalAwards): Triumph = perfect iff clean; Blitz = no-bust award
      // iff clean, perfect iff the board is empty. The events split the Blitz total into its two awards.
      const bz = rules.blitz;
      const total = terminalAwards(getCompactRules(rules), d.columns.map((c) => c.length), d.bustsUsed, d.holdsUsed);
      const noBust = bz && d.bustsUsed === 0 ? bz.noBustBonus : 0;
      const perfect = total - noBust;
      if (noBust > 0) d.events.push({ type: 'NO_BUST_BONUS', points: noBust });
      if (perfect > 0) {
        perfectBonusAwarded = true;
        d.events.push({ type: 'PERFECT_BONUS', points: perfect });
      }
      d.score += total;
    }
  }
  if (gameOver && gameOverReason) d.events.push({ type: 'GAME_OVER', reason: gameOverReason });

  d.tally.longestStreak = Math.max(d.tally.longestStreak, d.streak);
  d.tally.busts = d.bustsUsed;
  d.tally.holdsUsed = d.holdsUsed;

  // Blitz: "perfect" is an empty board at the end, which a bust does not forfeit unless the rules say so.
  const bustsForbidden = rules.blitz ? rules.blitz.perfectRequiresNoBusts : true;
  const perfectRunStillPossible =
    (!bustsForbidden || d.bustsUsed === 0) && (!rules.perfectBonusRequiresNoHolds || d.holdsUsed === 0) && gameOverReason !== 'OUT_OF_LIVES';

  const fullRecord: ActionRecord = {
    ...record,
    scoreAfter: d.score,
    columnsAfter: d.columns,
    events: d.events,
  };

  return {
    columns: d.columns,
    remainingDeck: d.remainingDeck,
    cardsSeen: d.cardsSeen,
    cardsProcessed,
    currentScore: d.score,
    currentStreak: d.streak,
    livesRemaining: rules.maxLives - d.bustsUsed,
    bustsUsed: d.bustsUsed,
    holdsRemaining: rules.maxHolds - d.holdsUsed,
    holdsUsed: d.holdsUsed,
    gameOver,
    gameOverReason,
    perfectRunStillPossible,
    perfectBonusAwarded,
    tally: d.tally,
    actionHistory: [...prev.actionHistory, fullRecord],
  };
}

function validColumn(i: number, rules: GameRules): boolean {
  return Number.isInteger(i) && i >= 0 && i < rules.columnCount;
}

function doHold(d: Draft, column: number, rules: GameRules): void {
  const cleared = d.columns[column]!;
  d.columns[column] = [];
  d.holdsUsed++;
  d.streak = streakAfterHold(d.streak, rules);
  d.events.push({ type: 'HOLD', column, cleared });
}

/**
 * Apply an incoming card with the chosen move. Never mutates `state`.
 * Returns an explicit error (and leaves state untouched) for any illegal input.
 */
export function applyCard(
  state: GameState,
  card: Rank,
  move: CardMove,
  meta: ActionMeta = {},
  rules: GameRules = GAME_RULES,
): ApplyResult {
  if (state.gameOver) return fail('GAME_OVER', 'GAME OVER – start a new game or undo');
  if (!(RANKS as readonly string[]).includes(card)) return fail('INVALID_STATE', `Unknown card "${String(card)}"`);
  const ri = rankIndex(card);
  if ((state.remainingDeck[ri] ?? 0) <= 0) return fail('RANK_EXHAUSTED', rankExhaustedMessage(card));
  if (!validColumn(move.column, rules)) return fail('INVALID_COLUMN', `Invalid column ${move.column + 1}`);

  const d = draftFrom(state);

  if (move.type === 'HOLD_AND_PLAY') {
    if (!validColumn(move.holdColumn, rules)) return fail('INVALID_COLUMN', `Invalid column ${move.holdColumn + 1}`);
    if (state.holdsRemaining <= 0) return fail('NO_HOLDS', 'NO HOLDS REMAINING');
    if (state.columns[move.holdColumn]!.length === 0) {
      return fail('HOLD_EMPTY_COLUMN', `${columnName(move.holdColumn)} IS ALREADY EMPTY`);
    }
    doHold(d, move.holdColumn, rules);
  }

  // Place the card.
  const target = move.column;
  const ev = evaluatePlacement(d.columns[target]!, card, rules);
  const placed: Column = [...d.columns[target]!, card]; // for the event log; a wild clear empties the column anyway
  d.remainingDeck[ri] = d.remainingDeck[ri]! - 1;
  d.cardsSeen.push(card);

  if (ev.busted) {
    d.bustsUsed++;
    d.columns[target] = rules.bustClearsColumn ? [] : placed;
    const s = updateStreak(d.streak, { scored: false, busted: true, basePoints: 0, scores: [] }, rules);
    d.streak = s.streak;
    d.events.push({
      type: 'BUST',
      column: target,
      cards: placed,
      livesRemaining: Math.max(0, rules.maxLives - d.bustsUsed),
    });
  } else if (ev.clears) {
    const s = updateStreak(d.streak, { scored: true, busted: false, basePoints: ev.points, scores: ev.scores }, rules);
    d.streak = s.streak;
    d.score += ev.points + s.bonus;
    d.columns[target] = [];
    for (const t of ev.scores) {
      if (t === 'TWENTY_ONE') d.tally.twentyOnes++;
      else if (t === 'THREE_SEVENS') d.tally.threeSevens++;
      else if (t === 'FIVE_CARD') d.tally.fiveCards++;
      else if (t === 'FIVE_CARD_21') d.tally.fiveCard21s++;
      else d.tally.wildClears++;
    }
    d.tally.streakBonusPoints += s.bonus;
    d.events.push({ type: 'SCORE', column: target, scores: ev.scores, points: ev.points, streakBonus: s.bonus, streak: s.streak, cards: placed });
  } else {
    d.columns[target] = placed;
    d.streak = updateStreak(d.streak, { scored: false, busted: false, basePoints: 0, scores: [] }, rules).streak;
  }

  const recommended = meta.recommendedMove ?? null;
  const next = commit(
    state,
    d,
    {
      kind: 'CARD',
      incomingCard: card,
      recommendedMove: recommended,
      actualMove: move,
      followedRecommendation: recommended ? movesEqual(recommended, move) : null,
      scoreBefore: state.currentScore,
      columnsBefore: state.columns,
      reason: meta.reason ?? '',
      decisionTimeMs: meta.decisionTimeMs ?? null,
      timestamp: meta.timestamp ?? 0,
    },
    rules,
  );
  return { ok: true, state: next, events: next.actionHistory[next.actionHistory.length - 1]!.events };
}

/** A Hold that is not tied to an incoming card (manual correction / real-game action). */
export function applyStandaloneHold(
  state: GameState,
  column: number,
  meta: ActionMeta = {},
  rules: GameRules = GAME_RULES,
): ApplyResult {
  if (state.gameOver) return fail('GAME_OVER', 'GAME OVER – start a new game or undo');
  if (!validColumn(column, rules)) return fail('INVALID_COLUMN', `Invalid column ${column + 1}`);
  if (state.holdsRemaining <= 0) return fail('NO_HOLDS', 'NO HOLDS REMAINING');
  if (state.columns[column]!.length === 0) return fail('HOLD_EMPTY_COLUMN', `${columnName(column)} IS ALREADY EMPTY`);

  const d = draftFrom(state);
  doHold(d, column, rules);
  const next = commit(
    state,
    d,
    {
      kind: 'HOLD',
      incomingCard: null,
      recommendedMove: null,
      actualMove: { type: 'HOLD', column },
      followedRecommendation: null,
      scoreBefore: state.currentScore,
      columnsBefore: state.columns,
      reason: meta.reason ?? 'Manual Hold',
      decisionTimeMs: null,
      timestamp: meta.timestamp ?? 0,
    },
    rules,
  );
  return { ok: true, state: next, events: next.actionHistory[next.actionHistory.length - 1]!.events };
}

/**
 * Consistency checks. Returns a list of violations (empty = healthy).
 * Used by tests, by localStorage recovery and in development after every move.
 */
export function checkInvariants(state: GameState, rules: GameRules = GAME_RULES): string[] {
  const errors: string[] = [];
  if (state.columns.length !== rules.columnCount) errors.push(`expected ${rules.columnCount} columns`);
  if (state.remainingDeck.length !== rules.deckComposition.length) errors.push('deck count array has wrong length');

  const seenCounts = new Array<number>(rules.deckComposition.length).fill(0);
  for (const c of state.cardsSeen) {
    if (!(RANKS as readonly string[]).includes(c)) {
      errors.push(`unknown card ${String(c)}`);
      continue;
    }
    seenCounts[rankIndex(c)]!++;
  }
  for (let r = 0; r < rules.deckComposition.length; r++) {
    const rem = state.remainingDeck[r]!;
    if (!Number.isInteger(rem) || rem < 0) errors.push(`negative/invalid remaining count for ${rankLabel(RANKS[r]!)}`);
    if (rem + seenCounts[r]! !== rules.deckComposition[r]) {
      errors.push(`deck mismatch for ${rankLabel(RANKS[r]!)}: remaining ${rem} + seen ${seenCounts[r]} ≠ ${rules.deckComposition[r]}`);
    }
  }
  if (state.cardsProcessed !== state.cardsSeen.length) errors.push('cardsProcessed ≠ cardsSeen.length');

  let cardsOnBoard = 0;
  state.columns.forEach((col, i) => {
    cardsOnBoard += col.length;
    const ev = evaluateColumn(col, rules);
    if (col.length > 0 && ev.busted && rules.bustClearsColumn) errors.push(`C${i + 1} is busted but still on the board`);
    if (col.length > 0 && ev.clears && !ev.busted) errors.push(`C${i + 1} should have cleared (${ev.scores.join(',')})`);
    if (col.length >= rules.fiveCardCount && !ev.busted) errors.push(`C${i + 1} has ${col.length} cards`);
  });
  if (cardsOnBoard > state.cardsProcessed) errors.push('more cards on the board than cards processed');

  if (state.bustsUsed < 0 || state.bustsUsed > rules.maxLives) errors.push('bustsUsed out of range');
  if (state.livesRemaining !== rules.maxLives - state.bustsUsed) errors.push('livesRemaining ≠ maxLives − bustsUsed');
  if (state.holdsUsed < 0 || state.holdsUsed > rules.maxHolds) errors.push('holdsUsed out of range');
  if (state.holdsRemaining !== rules.maxHolds - state.holdsUsed) errors.push('holdsRemaining ≠ maxHolds − holdsUsed');
  if (state.currentScore < 0) errors.push('negative score');
  if (state.bustsUsed >= rules.maxLives && !state.gameOver) errors.push('out of lives but game not over');
  if (state.cardsProcessed >= totalDeckSize(rules) && !state.gameOver) errors.push('deck complete but game not over');
  if (state.perfectRunStillPossible && state.bustsUsed > 0 && (rules.blitz ? rules.blitz.perfectRequiresNoBusts : true)) errors.push('perfect run flagged possible after a bust');
  return errors;
}
