/**
 * Allocation-free game model for the hot paths (strategy search + Monte Carlo).
 *
 * Column scoring/clearing comes from the generated ColumnTable (i.e. from
 * scoringEngine.ts). The flow rules (lives, holds, streak, perfect bonus)
 * mirror gameEngine.applyCard and are cross-checked against it by
 * tests/compactGame.test.ts on thousands of random games.
 */

import type { GameState, Rank, ScoreType } from '../types/game';
import { GAME_RULES, streakRule, totalDeckSize, type BlitzExtension, type GameRules, type StreakBonusRule } from '../config/gameRules';
import { F_BUST, F_CLEARS, RANK_STRIDE, columnToCode, getColumnTable, type ColumnTable } from './columnTable';
import { rankIndex } from './cards';

export interface CompactState {
  /** Column codes (see columnTable.ts). */
  cols: Int32Array;
  /** Remaining copies per rank (the card being decided is already removed). */
  deck: Int32Array;
  /** Cards remaining in `deck`. */
  n: number;
  holds: number;
  holdsUsed: number;
  busts: number;
  streak: number;
  score: number;
}

/** Rules pre-digested for the hot path. */
export interface CompactRules {
  readonly rules: GameRules;
  readonly table: ColumnTable;
  /** Number of ranks in the rules' alphabet (rules.deckComposition.length; 10 for Triumph). Loop bound for every rank / deck loop. */
  readonly nr: number;
  readonly maxLives: number;
  readonly deckSize: number;
  readonly perfectBonus: number;
  readonly perfectRequiresNoHolds: boolean;
  /** Blitz extension (undefined for Triumph): terminal awards and wild semantics are decided by it. */
  readonly blitz: BlitzExtension | undefined;
  readonly streakActive: boolean;
  readonly streakFn: StreakBonusRule;
  /** Streak bonus for a scoring card that makes the streak `streakAfter`, landing on table entry `tableIndex`. */
  readonly streakBonusAt: (streakAfter: number, tableIndex: number) => number;
  readonly resetOnNonScoring: boolean;
  readonly resetOnBust: boolean;
  readonly resetOnHold: boolean;
  /** Score types per table entry (shared arrays – never mutate). */
  readonly scoreTypes: readonly (readonly ScoreType[])[];
}

const compactCache = new WeakMap<GameRules, CompactRules>();

export function getCompactRules(rules: GameRules = GAME_RULES): CompactRules {
  const hit = compactCache.get(rules);
  if (hit) return hit;
  const table = getColumnTable(rules);
  const shared = new Map<number, ScoreType[]>();
  const scoreTypes: (readonly ScoreType[])[] = new Array(table.flags.length);
  for (let i = 0; i < table.flags.length; i++) {
    const f = table.flags[i]! & 0b11111000;
    let arr = shared.get(f);
    if (!arr) {
      arr = [];
      if (f & 8) arr.push('TWENTY_ONE');
      if (f & 16) arr.push('THREE_SEVENS');
      if (f & 32) arr.push('FIVE_CARD');
      if (f & 64) arr.push('FIVE_CARD_21');
      if (f & 128) arr.push('WILD');
      Object.freeze(arr);
      shared.set(f, arr);
    }
    scoreTypes[i] = arr;
  }
  const streakFn = streakRule(rules);
  // Hot-path streak bonus. The observed ON_A_ROLL formula depends on the streak length only, so it
  // becomes a table lookup (no context object allocated per call inside search / chain readiness).
  let streakBonusAt: (streakAfter: number, tableIndex: number) => number;
  if (rules.streakFormula === 'NONE') {
    streakBonusAt = () => 0;
  } else if (rules.streakFormula === 'ON_A_ROLL') {
    const byStreak = new Float64Array(totalDeckSize(rules) + 4);
    for (let st = 0; st < byStreak.length; st++) byStreak[st] = streakFn({ streak: st, basePoints: 0, scores: [] });
    streakBonusAt = (streakAfter) => byStreak[streakAfter < byStreak.length ? streakAfter : byStreak.length - 1]!;
  } else {
    streakBonusAt = (streakAfter, i) => streakFn({ streak: streakAfter, basePoints: table.points[i]!, scores: scoreTypes[i]! });
  }
  const c: CompactRules = {
    rules,
    table,
    nr: table.nr,
    maxLives: rules.maxLives,
    deckSize: totalDeckSize(rules),
    perfectBonus: rules.perfectDeckBonus,
    perfectRequiresNoHolds: rules.perfectBonusRequiresNoHolds,
    blitz: rules.blitz,
    streakActive: rules.streakFormula !== 'NONE',
    streakFn,
    streakBonusAt,
    resetOnNonScoring: rules.streak.resetOnNonScoringCard,
    resetOnBust: rules.streak.resetOnBust,
    resetOnHold: rules.streak.resetOnHold,
    scoreTypes,
  };
  compactCache.set(rules, c);
  return c;
}

export function createCompactState(columnCount: number = GAME_RULES.columnCount): CompactState {
  return {
    cols: new Int32Array(columnCount),
    // sized to the full alphabet; only the first `cr.nr` entries are ever non-zero (the rest stay 0 for a 10-rank preset)
    deck: new Int32Array(RANK_STRIDE),
    n: 0,
    holds: 0,
    holdsUsed: 0,
    busts: 0,
    streak: 0,
    score: 0,
  };
}

/** Compact view of a live game, with `incoming` (if given) already removed from the deck. */
export function compactFromGame(game: GameState, incoming: Rank | null, rules: GameRules = GAME_RULES): CompactState {
  const s = createCompactState(game.columns.length);
  game.columns.forEach((col, i) => (s.cols[i] = columnToCode(col)));
  let n = 0;
  const nr = rules.deckComposition.length; // remainingDeck has the rules' rank count, which may be shorter than the stride
  for (let r = 0; r < nr; r++) {
    s.deck[r] = game.remainingDeck[r] ?? 0;
    n += s.deck[r]!;
  }
  if (incoming) {
    s.deck[rankIndex(incoming)]!--;
    n--;
  }
  s.n = n;
  s.holds = game.holdsRemaining;
  s.holdsUsed = rules.maxHolds - game.holdsRemaining;
  s.busts = game.bustsUsed;
  s.streak = game.currentStreak;
  s.score = game.currentScore;
  return s;
}

export function copyCompact(src: CompactState, dst: CompactState): void {
  dst.cols.set(src.cols);
  dst.deck.set(src.deck);
  dst.n = src.n;
  dst.holds = src.holds;
  dst.holdsUsed = src.holdsUsed;
  dst.busts = src.busts;
  dst.streak = src.streak;
  dst.score = src.score;
}

/** Outcome of the last compactApply (module-level to avoid allocation). */
export interface StepOutcome {
  /** Real points gained this step (combination points + streak bonus + perfect bonus). */
  points: number;
  basePoints: number;
  streakBonus: number;
  perfectBonus: number;
  /** Table flags for the placement (F_*). */
  flags: number;
  /** Table index (code*RANK_STRIDE + rank) of the placement, for score types. */
  tableIndex: number;
  bust: boolean;
  scored: boolean;
  gameOver: boolean;
}

export const STEP: StepOutcome = {
  points: 0,
  basePoints: 0,
  streakBonus: 0,
  perfectBonus: 0,
  flags: 0,
  tableIndex: 0,
  bust: false,
  scored: false,
  gameOver: false,
};

/**
 * Points awarded when the LAST card of the deck has been placed (the board `cols` is the position after that card).
 * The one definition shared by compactApply, the exact endgame solver and gameEngine.commit (which mirrors it on
 * real cards). Time awards are NOT part of it: time lives outside the search tree (see docs/blitz/DESIGN.md §2.7).
 *   Triumph: the perfect-deck bonus iff no bust (and no Hold when the rules say so).
 *   Blitz:   the no-bust bonus iff no bust, plus the perfect bonus iff every column is empty (and, when
 *            `perfectRequiresNoBusts`, no bust). Both are terminal-only; an early ending (third bust) pays neither.
 */
export function terminalAwards(cr: CompactRules, cols: ArrayLike<number>, busts: number, holdsUsed: number): number {
  const bz = cr.blitz;
  if (!bz) return busts === 0 && (!cr.perfectRequiresNoHolds || holdsUsed === 0) ? cr.perfectBonus : 0;
  let award = busts === 0 ? bz.noBustBonus : 0;
  let perfect = !(bz.perfectRequiresNoBusts && busts > 0) && (!cr.perfectRequiresNoHolds || holdsUsed === 0);
  if (perfect && bz.perfectRequiresEmptyBoard) {
    for (let t = 0; t < cols.length; t++) {
      if (cols[t] !== 0) {
        perfect = false;
        break;
      }
    }
  }
  if (perfect) award += cr.perfectBonus;
  return award;
}

/**
 * Apply card `r` with an optional hold (`hold` = column index or -1) into
 * column `target`. Mutates `s` (except deck/n: the caller removes the card
 * first, so `s.n` is the number of cards remaining AFTER this card).
 * Writes the result into STEP and returns STEP.points.
 */
export function compactApply(s: CompactState, r: number, hold: number, target: number, cr: CompactRules): number {
  const T = cr.table;
  if (hold >= 0) {
    s.cols[hold] = 0;
    s.holds--;
    s.holdsUsed++;
    if (cr.resetOnHold) s.streak = 0;
  }
  const i = s.cols[target]! * RANK_STRIDE + r;
  const f = T.flags[i]!;
  STEP.flags = f;
  STEP.tableIndex = i;
  STEP.basePoints = 0;
  STEP.streakBonus = 0;
  STEP.perfectBonus = 0;
  STEP.scored = false;
  s.cols[target] = T.next[i]!;
  if (f & F_BUST) {
    STEP.bust = true;
    s.busts++;
    if (cr.resetOnBust) s.streak = 0;
  } else {
    STEP.bust = false;
    if (f & F_CLEARS) {
      // Mirrors gameEngine.applyCard: a non-bust clear is a scoring card.
      const base = T.points[i]!;
      STEP.basePoints = base;
      STEP.scored = true;
      s.streak++;
      if (cr.streakActive) {
        STEP.streakBonus = cr.streakBonusAt(s.streak, i);
      }
    } else if (cr.resetOnNonScoring) {
      s.streak = 0;
    }
  }
  let gained = STEP.basePoints + STEP.streakBonus;
  STEP.gameOver = false;
  if (s.busts >= cr.maxLives) {
    STEP.gameOver = true;
  } else if (s.n === 0) {
    STEP.gameOver = true;
    const award = terminalAwards(cr, s.cols, s.busts, s.holdsUsed);
    STEP.perfectBonus = award;
    gained += award;
  }
  s.score += gained;
  STEP.points = gained;
  return gained;
}

// ---------------------------------------------------------------------------
// Move encoding: hold = -1 (none) or column; target = column.
// ---------------------------------------------------------------------------

export function encodeMove(hold: number, target: number): number {
  return (hold + 1) * 8 + target;
}
export function moveHold(m: number): number {
  return (m >> 3) - 1;
}
export function moveTarget(m: number): number {
  return m & 7;
}

/**
 * Enumerate distinct legal moves for card `r` into `out`; returns the count.
 * Duplicates (identical columns, "hold h then play into another empty column")
 * are skipped. `includeHolds`: 0 = never, 1 = always, 2 = only if every plain play busts,
 * 3 = always, but without the STAYs that are provably never better (see below).
 *
 * DOMINATED STAYS (mode 3, only when a STAY does not reset the streak): a STAY has no effect until a
 * card is placed on the emptied lane, so "STAY h, play t ≠ h" is never better than playing t now and
 * using the STAY at the moment a card really goes to h; and while an empty lane exists, playing it is
 * never worse than emptying another lane for the card. Verified against brute force (endgame tests).
 */
export function enumerateMoves(s: CompactState, r: number, includeHolds: 0 | 1 | 2 | 3, cr: CompactRules, out: Int32Array): number {
  const cols = s.cols;
  const nc = cols.length;
  const T = cr.table;
  let k = 0;
  let allBust = true;
  for (let c = 0; c < nc; c++) {
    const code = cols[c]!;
    let dup = false;
    for (let p = 0; p < c; p++) if (cols[p] === code) { dup = true; break; }
    if (dup) continue;
    out[k++] = encodeMove(-1, c);
    if (!(T.flags[code * RANK_STRIDE + r]! & F_BUST)) allBust = false;
  }
  if (s.holds <= 0 || includeHolds === 0 || (includeHolds === 2 && !allBust)) return k;
  const onlyUseful = includeHolds === 3 && !cr.resetOnHold;
  if (onlyUseful) for (let c = 0; c < nc; c++) if (cols[c] === 0) return k; // an empty lane makes every STAY pointless
  for (let h = 0; h < nc; h++) {
    const hcode = cols[h]!;
    if (hcode === 0) continue;
    let dup = false;
    for (let p = 0; p < h; p++) if (cols[p] === hcode) { dup = true; break; }
    if (dup) continue;
    // Hold h and play into the freshly emptied column.
    out[k++] = encodeMove(h, h);
    if (onlyUseful) continue;
    // Hold h and play into another (non-empty, distinct) column.
    for (let c = 0; c < nc; c++) {
      if (c === h) continue;
      const code = cols[c]!;
      if (code === 0) continue; // same as playing into the emptied column
      let d2 = false;
      for (let p = 0; p < c; p++) if (p !== h && cols[p] === code) { d2 = true; break; }
      if (d2) continue;
      out[k++] = encodeMove(h, c);
    }
  }
  return k;
}
