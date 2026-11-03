/**
 * EXPECTIMAX strategy engine (optional, deeper).
 *
 *   root move → chance node (every rank still in the deck, weighted by
 *   copies/remaining) → best reply → chance → … → staticEval at the leaves.
 *
 * `depth` = number of chance layers after the root move. depth 0 is exactly
 * the fast engine. Techniques:
 *  - memoization of chance nodes keyed by (sorted board, exact deck, holds,
 *    busts, depth[, streak]) – columns are interchangeable, so the board is
 *    canonicalised by sorting
 *  - duplicate-move elimination (identical columns)
 *  - inner nodes consider Holds only when every plain play would bust
 *    ('FORCED_ONLY', a speed heuristic; the root always considers every Hold)
 *  - iterative deepening under a hard deadline; on timeout the deepest fully
 *    completed depth is returned (or nothing → caller uses the fast result).
 */

import { F_BUST, RANK_STRIDE } from './columnTable';
import { bustCost, hasSafeAlternative, staticEval, type EvalContext } from './boardEvaluator';
import {
  STEP,
  compactApply,
  copyCompact,
  createCompactState,
  enumerateMoves,
  moveHold,
  moveTarget,
  type CompactState,
} from './compactGame';

export type InnerHoldPolicy = 'FORCED_ONLY' | 'ALL';

export interface ExpectimaxOptions {
  /** Maximum chance layers (1..6). */
  readonly maxDepth: number;
  /** performance.now() timestamp after which the search aborts. Infinity = no limit. */
  readonly deadline: number;
  readonly innerHolds?: InnerHoldPolicy;
  /** Only search this exact depth (no iterative deepening) – for reproducible simulations. */
  readonly fixedDepth?: boolean;
}

export interface ExpectimaxResult {
  /** Value per root move (same order as the `moves` input) at `depth`. */
  readonly values: Float64Array;
  /** Deepest fully completed depth (0 = none completed). */
  readonly depth: number;
  readonly nodes: number;
  readonly timedOut: boolean;
}

const TIMEOUT: unique symbol = Symbol('expectimax-timeout');
/** Conservative cost multiplier per extra chance layer (≈ ranks × replies, less memo hits). */
const DEPTH_GROWTH_ESTIMATE = 8;
/** Root moves deepened after the first iteration: at most this many … */
const ROOT_PRUNE_KEEP = 5;
/** … and only those within this many points of the best shallower value. */
const ROOT_PRUNE_MARGIN = 1500;
const MAX_PLY = 8;
/** Base-17 deck key over ranks 0 … 9 only (as in strategyEngineV2); ranks ≥ 10 are folded into k2. */
const POW17_RANKS = 10;
const POW17: number[] = Array.from({ length: POW17_RANKS }, (_, i) => 17 ** i);

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

class Searcher {
  nodes = 0;
  private readonly moveBufs: Int32Array[] = Array.from({ length: MAX_PLY }, () => new Int32Array(64));
  private memo = new Map<number, Map<number, number>>();
  private readonly holdPolicy: 0 | 1 | 2;

  constructor(
    private readonly ctx: EvalContext,
    private readonly deadline: number,
    innerHolds: InnerHoldPolicy,
  ) {
    this.holdPolicy = innerHolds === 'ALL' ? 1 : 2;
  }

  private boardKey(cols: Int32Array): number {
    if (cols.length !== 4) {
      const sorted = Array.from(cols).sort((x, y) => x - y);
      let key = 0;
      for (const v of sorted) key = key * 1024 + v;
      return key;
    }
    // Sorting network for 4 codes (columns are interchangeable).
    let a = cols[0]!,
      b = cols[1]!,
      c = cols[2]!,
      d = cols[3]!;
    let t: number;
    if (a > b) { t = a; a = b; b = t; }
    if (c > d) { t = c; c = d; d = t; }
    if (a > c) { t = a; a = c; c = t; }
    if (b > d) { t = b; b = d; d = t; }
    if (b > c) { t = b; b = c; c = t; }
    return ((a * 1024 + b) * 1024 + c) * 1024 + d;
  }

  /** Expected value of a position before the next card is revealed. */
  chance(s: CompactState, depth: number, ply: number): number {
    if (s.n <= 0) return 0;
    if (depth === 0) return staticEval(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, this.ctx, null);

    const nr = this.ctx.cr.nr;
    let deckKey = 0;
    for (let r = 0; r < Math.min(nr, POW17_RANKS); r++) deckKey += s.deck[r]! * POW17[r]!;
    const misc = ((s.holdsUsed > 0 ? 1 : 0) << 8) | (s.holds << 6) | (s.busts << 4) | depth;
    const k1 = deckKey * 512 + misc;
    let k2 = this.boardKey(s.cols) * 64 + (this.ctx.cr.streakActive ? Math.min(s.streak, 63) : 0);
    for (let r = POW17_RANKS; r < nr; r++) k2 = k2 * (this.ctx.cr.rules.deckComposition[r]! + 1) + s.deck[r]!;
    let inner = this.memo.get(k1);
    if (inner) {
      const hit = inner.get(k2);
      if (hit !== undefined) return hit;
    } else {
      inner = new Map();
      this.memo.set(k1, inner);
    }

    let sum = 0;
    const n = s.n;
    for (let r = 0; r < nr; r++) {
      const c = s.deck[r]!;
      if (c === 0) continue;
      s.deck[r] = c - 1;
      s.n = n - 1;
      const best = this.maxNode(s, r, depth, ply);
      s.deck[r] = c;
      s.n = n;
      sum += c * best;
    }
    const v = sum / n;
    inner.set(k2, v);
    return v;
  }

  /** Best value over replies to card `r` (already removed from the deck). */
  maxNode(s: CompactState, r: number, depth: number, ply: number): number {
    if ((++this.nodes & 511) === 0 && now() > this.deadline) throw TIMEOUT;
    const buf = this.moveBufs[ply]!;
    const k = enumerateMoves(s, r, this.holdPolicy, this.ctx.cr, buf);
    let best = -Infinity;
    for (let i = 0; i < k; i++) {
      const v = this.moveValue(s, r, buf[i]!, depth - 1, ply + 1);
      if (v > best) best = v;
    }
    return best;
  }

  /** imm + future value of move `m` with card `r`; `futureDepth` chance layers after it. */
  moveValue(s: CompactState, r: number, m: number, futureDepth: number, ply: number): number {
    const hold = moveHold(m);
    const target = moveTarget(m);
    const savedHold = hold >= 0 ? s.cols[hold]! : 0;
    const savedTarget = s.cols[target]!;
    const holds = s.holds;
    const holdsUsed = s.holdsUsed;
    const busts = s.busts;
    const streak = s.streak;
    const score = s.score;
    const deliberate =
      hold !== target &&
      (this.ctx.cr.table.flags[savedTarget * RANK_STRIDE + r]! & F_BUST) !== 0 &&
      hasSafeAlternative(s.cols, r, s.holds, this.ctx);

    let v = compactApply(s, r, hold, target, this.ctx.cr);
    const bust = STEP.bust;
    const over = STEP.gameOver;
    if (bust) v += bustCost(busts, s.n, this.ctx) + (deliberate ? this.ctx.w.deliberateBust : 0);
    if (!over) v += this.chance(s, futureDepth, ply);

    if (hold >= 0) s.cols[hold] = savedHold;
    s.cols[target] = savedTarget;
    s.holds = holds;
    s.holdsUsed = holdsUsed;
    s.busts = busts;
    s.streak = streak;
    s.score = score;
    return v;
  }
}

/**
 * Evaluate root `moves` for card `r` (already removed from `root.deck`).
 * Never mutates `root`.
 */
export function searchExpectimax(
  root: CompactState,
  r: number,
  moves: ArrayLike<number>,
  ctx: EvalContext,
  opts: ExpectimaxOptions,
): ExpectimaxResult {
  const maxDepth = Math.max(1, Math.min(6, Math.floor(opts.maxDepth)));
  const searcher = new Searcher(ctx, opts.deadline, opts.innerHolds ?? 'FORCED_ONLY');
  const work = createCompactState(root.cols.length);
  let best = new Float64Array(moves.length);
  let completed = 0;
  let timedOut = false;
  const startDepth = opts.fixedDepth ? maxDepth : 1;
  let lastIterMs = 0;
  for (let depth = startDepth; depth <= maxDepth; depth++) {
    const iterStart = now();
    if (iterStart > opts.deadline) {
      timedOut = true;
      break;
    }
    // Predictive cutoff: each extra chance layer costs roughly GROWTH× the previous one.
    // Don't start a layer that would almost certainly be aborted (wasting the budget).
    if (depth > startDepth && iterStart + lastIterMs * DEPTH_GROWTH_ESTIMATE > opts.deadline) {
      timedOut = true;
      break;
    }
    const vals = new Float64Array(moves.length);
    copyCompact(root, work);
    // Root pruning: after a completed shallower depth, only deepen moves that were within
    // ROOT_PRUNE_MARGIN of the best (max ROOT_PRUNE_KEEP). Pruned moves keep their previous
    // gap to the best so they stay ranked below it. Disabled for fixed-depth analysis.
    const prune = !opts.fixedDepth && completed > 0 && moves.length > ROOT_PRUNE_KEEP;
    let keep: boolean[] | null = null;
    if (prune) {
      const order = Array.from(best.keys()).sort((a, b) => best[b]! - best[a]!);
      const top = best[order[0]!]!;
      keep = new Array<boolean>(moves.length).fill(false);
      order.forEach((idx, rank) => {
        if (rank < ROOT_PRUNE_KEEP && best[idx]! >= top - ROOT_PRUNE_MARGIN) keep![idx] = true;
      });
    }
    try {
      for (let i = 0; i < moves.length; i++) {
        if (keep && !keep[i]) continue;
        vals[i] = searcher.moveValue(work, r, moves[i]!, depth, 1);
      }
      if (keep) {
        let prevTop = -Infinity;
        let newTop = -Infinity;
        for (let i = 0; i < moves.length; i++) {
          if (!keep[i]) continue;
          prevTop = Math.max(prevTop, best[i]!);
          newTop = Math.max(newTop, vals[i]!);
        }
        for (let i = 0; i < moves.length; i++) if (!keep[i]) vals[i] = newTop - (prevTop - best[i]!) - 1;
      }
    } catch (e) {
      if (e === TIMEOUT) {
        timedOut = true;
        break;
      }
      throw e;
    }
    best = vals;
    completed = depth;
    lastIterMs = now() - iterStart;
  }
  return { values: best, depth: completed, nodes: searcher.nodes, timedOut };
}

const ROOT_MOVES = new Int32Array(64);

/**
 * Best move with no time limit (simulations / tests). `live` = the same
 * iterative deepening + root pruning the live UI uses; otherwise an exact
 * fixed-depth search over every root move.
 */
export function chooseMoveExpectimax(s: CompactState, r: number, ctx: EvalContext, depth: number, live = false): number {
  const k = enumerateMoves(s, r, 1, ctx.cr, ROOT_MOVES);
  if (k === 1) return ROOT_MOVES[0]!;
  const moves = ROOT_MOVES.subarray(0, k);
  const res = searchExpectimax(s, r, moves, ctx, { maxDepth: depth, deadline: Infinity, fixedDepth: !live });
  let best = 0;
  for (let i = 1; i < k; i++) if (res.values[i]! > res.values[best]!) best = i;
  return moves[best]!;
}
