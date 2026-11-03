/**
 * FAST strategy engine (Version 1).
 *
 * For each distinct legal move (4 plays, plus Hold+play combinations when a
 * Hold is available) it simulates the move on the compact state and scores
 *
 *     value = real points gained (21 / 7-7-7 / five-card / streak / perfect)
 *           + bust cost (life, perfect run, game over)          if it busts
 *           + staticEval(resulting board, remaining deck)        otherwise
 *
 * and picks the maximum. staticEval already contains a one-card lookahead
 * over every rank still in the deck, so this is effectively depth-1 thinking
 * at a cost of a few microseconds.
 */

import { bustCost, hasSafeAlternative, staticEval, TERM, type EvalContext } from './boardEvaluator';
import { F_BUST, RANK_STRIDE } from './columnTable';
import { STEP, compactApply, enumerateMoves, moveHold, moveTarget, type CompactState } from './compactGame';

/** Snapshot of STEP taken by evalMoveInPlace (read by the facade). */
export interface MoveEvalInfo {
  points: number;
  basePoints: number;
  streakBonus: number;
  perfectBonus: number;
  tableIndex: number;
  bust: boolean;
  scored: boolean;
  gameOver: boolean;
  /** Board/resources after the move (for reasons). */
  holdsAfter: number;
  bustsAfter: number;
  nAfter: number;
}

export function newMoveEvalInfo(): MoveEvalInfo {
  return {
    points: 0,
    basePoints: 0,
    streakBonus: 0,
    perfectBonus: 0,
    tableIndex: 0,
    bust: false,
    scored: false,
    gameOver: false,
    holdsAfter: 0,
    bustsAfter: 0,
    nAfter: 0,
  };
}

/**
 * Value of playing card `r` with encoded move `m` from state `s`
 * (`s.deck` / `s.n` must already exclude card `r`). `s` is restored before
 * returning. `bd` receives a term breakdown, `info` the immediate outcome.
 * `afterCols` (optional) receives the board after the move.
 */
export function evalMoveInPlace(
  s: CompactState,
  r: number,
  m: number,
  ctx: EvalContext,
  bd: Float64Array | null = null,
  info: MoveEvalInfo | null = null,
  afterCols: Int32Array | null = null,
): number {
  const hold = moveHold(m);
  const target = moveTarget(m);
  const savedHoldCol = hold >= 0 ? s.cols[hold]! : 0;
  const savedTargetCol = s.cols[target]!;
  const holds = s.holds;
  const holdsUsed = s.holdsUsed;
  const busts = s.busts;
  const streak = s.streak;
  const score = s.score;
  // Choosing a bust while a safe play or a Hold exists is "deliberate".
  const deliberate =
    hold !== target &&
    (ctx.cr.table.flags[savedTargetCol * RANK_STRIDE + r]! & F_BUST) !== 0 &&
    hasSafeAlternative(s.cols, r, s.holds, ctx);

  const gained = compactApply(s, r, hold, target, ctx.cr);
  let v = gained;
  const bust = STEP.bust;
  const gameOver = STEP.gameOver;
  if (bd) {
    bd[TERM.IMMEDIATE] += STEP.basePoints + STEP.streakBonus;
    bd[TERM.PERFECT] += STEP.perfectBonus;
  }
  if (info) {
    info.points = gained;
    info.basePoints = STEP.basePoints;
    info.streakBonus = STEP.streakBonus;
    info.perfectBonus = STEP.perfectBonus;
    info.tableIndex = STEP.tableIndex;
    info.bust = bust;
    info.scored = STEP.scored;
    info.gameOver = gameOver;
    info.holdsAfter = s.holds;
    info.bustsAfter = s.busts;
    info.nAfter = s.n;
  }
  if (bust) {
    const bc = bustCost(busts, s.n, ctx) + (deliberate ? ctx.w.deliberateBust : 0);
    v += bc;
    if (bd) bd[TERM.BUST] += bc;
  }
  if (!gameOver) v += staticEval(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, ctx, bd);
  if (afterCols) afterCols.set(s.cols);

  if (hold >= 0) s.cols[hold] = savedHoldCol;
  s.cols[target] = savedTargetCol;
  s.holds = holds;
  s.holdsUsed = holdsUsed;
  s.busts = busts;
  s.streak = streak;
  s.score = score;
  return v;
}

const MOVE_BUF = new Int32Array(64);

/**
 * Allocation-free best move for simulations. Ties keep the first move in
 * enumeration order (plain plays before Holds, left columns first).
 */
export function chooseMoveFast(s: CompactState, r: number, ctx: EvalContext): number {
  const k = enumerateMoves(s, r, 1, ctx.cr, MOVE_BUF);
  let best = MOVE_BUF[0]!;
  let bestV = -Infinity;
  for (let i = 0; i < k; i++) {
    const m = MOVE_BUF[i]!;
    const v = evalMoveInPlace(s, r, m, ctx);
    if (v > bestV) {
      bestV = v;
      best = m;
    }
  }
  return best;
}
