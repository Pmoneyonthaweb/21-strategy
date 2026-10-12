/**
 * 21 BLITZ PLANNING: the two things the Blitz client offers that Triumph does not – looking at the NEXT card and a
 * one-step UNDO – as planning inputs, plus the simulation harness that plays whole games with them.
 *
 * INFORMATION BOUNDARY (the whole point of this file): the planner only ever sees the public state, the remaining
 * counts and the cards it has OBSERVED. The simulator owns the dealt order; `simulateBlitzGame` reads `order[i + 1]`
 * in exactly one place – when the policy has decided to peek – and nowhere else. Nothing here stores or hashes the
 * hidden suffix, and the engines condition on a known card at the ROOT only (strategyEngineV2 / endgameSolver `known`).
 *
 * TIME is not part of the search tree (docs/blitz/DESIGN.md §2.7): every action is charged seconds from the ASSUMED time
 * model (config/blitzEngine.ts) and the remaining time is converted to points at the end; the planner compares an
 * action's expected points with its time cost in points directly.
 */
import type { GameRules } from '../config/gameRules';
import { blitzTimeAward } from '../config/blitzRules';
import { BLITZ_TIME_MODEL, undoReplaceCostPoints, type BlitzTimeModel } from '../config/blitzEngine';
import { F_BUST, F_CLEARS, F_WILD, RANK_STRIDE } from './columnTable';
import { STEP, compactApply, copyCompact, createCompactState, moveHold, moveTarget, type CompactRules, type CompactState } from './compactGame';
import type { SearchV2, SharedSearchBudget } from './strategyEngineV2';

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

// ---------------------------------------------------------------------------------------------------------------------
// Undo eligibility and recovery
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Whether placing rank `r` on lane `target` of board `cols` is REVERSIBLE under the Blitz Undo rule as calibrated: a
 * plain placement that neither clears the column nor busts (the rules' `undo.afterClear` / `afterBust` are false). A
 * terminal placement (last card / third bust) is never reversible.
 */
export function placementReversible(cr: CompactRules, cols: ArrayLike<number>, r: number, target: number, nAfter: number, bustsBefore: number): boolean {
  const bz = cr.blitz;
  if (!bz || bz.undo.depth < 1) return false;
  const f = cr.table.flags[cols[target]! * RANK_STRIDE + r]!;
  if (f & F_BUST) return bz.undo.afterBust && bustsBefore + 1 < cr.maxLives;
  if (f & F_CLEARS) return bz.undo.afterClear && nAfter > 0;
  return nAfter > 0; // the last card of the deck ends the game: nothing to undo into
}

export interface UndoRecoveryPlan {
  /** Where the previous card goes instead (move code on the pre-undo position). */
  readonly replaceMove: number;
  /** Expected final score of that line (the current card known to follow), BEFORE the time cost. */
  readonly replaceValue: number;
  /** Expected final score of simply accepting the forced bust now. */
  readonly acceptValue: number;
  readonly costPoints: number;
  /** replaceValue − costPoints − acceptValue (> 0 when the recovery is worth it). */
  readonly gain: number;
}

/**
 * When every placement of the current card `x` busts: is it better to UNDO the previous (reversible) placement of `p`
 * and put `p` somewhere else, knowing `x` comes next? `prev` is the position the previous card was decided on (`p`
 * already removed from its deck, `x` still in it); `prevMove` the move taken. Values are the engine's own (exact solver
 * inside its range, else the budgeted search), conditioned on `x` at the root. Returns null when no alternative beats
 * accepting the bust by more than the time cost.
 *
 * `budget` (the live input path): ONE shared deadline / node / state budget for the whole evaluation – every
 * alternative is valued in the same bounded call, and a solve that cannot finish falls through to the bounded search.
 * When the budget runs out before the values exist the answer is null: no offer, the base recommendation stands.
 * Without a budget (simulations, benchmarks) the deterministic simulation budgets apply, unchanged.
 */
export function planUndoRecovery(search: SearchV2, prev: CompactState, p: number, prevMove: number, x: number, acceptValue: number, costPoints: number, budget?: SharedSearchBudget): UndoRecoveryPlan | null {
  const buf = new Int32Array(64);
  const k = search.rootMoveList(prev, p, buf);
  const moves = Array.from(buf.subarray(0, k)).filter((m) => m !== prevMove);
  if (moves.length === 0) return null;
  const values = budget ? search.rootValuesBounded(prev, p, moves, x, budget) : search.rootValuesForSimulation(prev, p, moves, x);
  if (!values) return null;
  let best = 0;
  for (let i = 1; i < moves.length; i++) if (values[i]! > values[best]!) best = i;
  const gain = values[best]! - costPoints - acceptValue;
  if (!(gain > 0)) return null;
  return { replaceMove: moves[best]!, replaceValue: values[best]!, acceptValue, costPoints, gain };
}

// ---------------------------------------------------------------------------------------------------------------------
// Peek policies
// ---------------------------------------------------------------------------------------------------------------------

export type PeekPolicy = 'none' | 'always' | 'selective';

export interface BlitzSimConfig {
  readonly peek: PeekPolicy;
  /** Evaluate undoing the previous placement when every placement of the current card busts. */
  readonly recovery: boolean;
  readonly time: BlitzTimeModel;
  /** selective: no peek when the best move leads the runner-up by more than this (points). */
  readonly voiSkipGap: number;
  /** selective: node budget of each conditional search as a fraction of the decision budget. */
  readonly voiBudgetFactor: number;
}

export const DEFAULT_BLITZ_SIM: BlitzSimConfig = { peek: 'none', recovery: true, time: BLITZ_TIME_MODEL, voiSkipGap: 150, voiBudgetFactor: 0.25 };

export interface PeekDecision {
  readonly peek: boolean;
  /** The reversible placement the card provisionally goes to while the next card is read (−1 = none exists). */
  readonly provisional: number;
  /** selective only: the value of information and the probability the peek changes the move. */
  readonly voi: number;
  readonly pChange: number;
}

/** The moves of `moves` that can be provisionally played and taken back: plain, non-busting, non-clearing (incl. wild). */
function reversibleMoves(cr: CompactRules, s: CompactState, r: number, moves: ArrayLike<number>, out: number[]): void {
  out.length = 0;
  const T = cr.table;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    if (moveHold(m) >= 0) continue;
    const f = T.flags[s.cols[moveTarget(m)]! * RANK_STRIDE + r]!;
    if (f & (F_BUST | F_CLEARS | F_WILD)) continue;
    out.push(i);
  }
}

/**
 * Should the player look at the next card before committing `r`? The card is placed provisionally on the best
 * reversible lane; if, knowing the next card, a different move is better, the provisional placement is undone
 * (undo + re-place time). `plain` = unconditioned root values of `moves`. Never peeks without a reversible placement.
 */
export function decidePeek(search: SearchV2, cr: CompactRules, s: CompactState, r: number, moves: ArrayLike<number>, plain: Float64Array, cfg: BlitzSimConfig, nodeBudget: number): PeekDecision {
  const none: PeekDecision = { peek: false, provisional: -1, voi: 0, pChange: 0 };
  if (cfg.peek === 'none' || moves.length < 2 || s.n <= 0) return none;
  const rev: number[] = [];
  reversibleMoves(cr, s, r, moves, rev);
  if (rev.length === 0) return none;
  let prov = rev[0]!;
  for (const i of rev) if (plain[i]! > plain[prov]!) prov = i;
  if (cfg.peek === 'always') return { peek: true, provisional: prov, voi: NaN, pChange: NaN };
  // selective: value of information vs the expected time cost of changing the provisional placement
  let top = -Infinity;
  let second = -Infinity;
  for (let i = 0; i < moves.length; i++) {
    const v = plain[i]!;
    if (v > top) {
      second = top;
      top = v;
    } else if (v > second) second = v;
  }
  if (top - second > cfg.voiSkipGap) return { peek: false, provisional: prov, voi: 0, pChange: 0 };
  const sumByMove = new Float64Array(moves.length);
  let expectedMax = 0;
  let pChange = 0;
  const budget = Math.max(200, Math.floor(nodeBudget * cfg.voiBudgetFactor));
  for (let y = 0; y < cr.nr; y++) {
    const c = s.deck[y]!;
    if (c === 0) continue;
    const py = c / s.n;
    const vy = search.rootValuesForSimulation(s, r, moves, y, budget);
    if (!vy) return { peek: false, provisional: prov, voi: 0, pChange: 0 };
    let best = 0;
    for (let i = 0; i < moves.length; i++) {
      sumByMove[i]! += py * vy[i]!;
      if (vy[i]! > vy[best]!) best = i;
    }
    expectedMax += py * vy[best]!;
    if (best !== prov) pChange += py;
  }
  let bestUnconditioned = -Infinity;
  for (let i = 0; i < moves.length; i++) if (sumByMove[i]! > bestUnconditioned) bestUnconditioned = sumByMove[i]!;
  const voi = expectedMax - bestUnconditioned;
  const cost = cfg.time.pointsPerSecond * pChange * (cfg.time.secondsPerUndo + cfg.time.secondsPerReplace);
  return { peek: voi > cost, provisional: prov, voi, pChange };
}

// ---------------------------------------------------------------------------------------------------------------------
// Whole-game simulation under the Blitz rules with peeks, undo recovery and the time clock
// ---------------------------------------------------------------------------------------------------------------------

export interface BlitzGameResult {
  /** Points on the board at the end: hands + consecutive-clear bonuses + terminal awards (no time). */
  score: number;
  /** The remaining-time award (rules' formula; scaled by deck progress on an early ending). */
  timeAward: number;
  /** score + timeAward: what the client would display. */
  displayed: number;
  ptsHands: number;
  ptsStreak: number;
  ptsTerminal: number;
  timeSec: number;
  timeUp: boolean;
  cardsPlayed: number;
  busts: number;
  completed: boolean;
  /** Empty board at the end of the deck (the Blitz perfect). */
  perfect: boolean;
  noBust: boolean;
  wildClears: number;
  clears: number;
  longestStreak: number;
  peeks: number;
  /** Peeks after which the move differed from the provisional placement (an undo + re-place was charged). */
  peekChanges: number;
  /** Recoveries: a forced bust avoided by undoing the previous card. */
  recoveries: number;
  recoveriesConsidered: number;
  forcedBusts: number;
  avoidableBusts: number;
  undos: number;
  decisionUs: number;
  maxDecisionUs: number;
  failed: boolean;
}

/** One game's trace for replay / audit: per card what was known, what was provisional and what was played. */
export interface BlitzTraceStep {
  readonly card: number;
  readonly known: number;
  readonly provisional: number;
  readonly move: number;
  readonly undo: boolean;
  readonly recovered: boolean;
  /**
   * `recovered` steps only (traces written from 2026-10-12 on): the move code the previous card was re-placed with
   * after the undo. Older traces do not carry it – a reader must treat its absence as "unknown" (the audit's verifier
   * reconstructs it from the legal alternatives), never as a re-placement on column 0.
   */
  readonly replaceMove?: number;
  /** When a forced bust made the planner evaluate undoing the previous card: what it compared (audit). */
  readonly recovery?: { readonly acceptValue: number; readonly bestAlternative: number | null; readonly gain: number | null };
}

function allBust(cr: CompactRules, s: CompactState, r: number, moves: ArrayLike<number>): boolean {
  const T = cr.table;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    if (!(T.flags[code * RANK_STRIDE + r]! & F_BUST)) return false;
  }
  return true;
}

/**
 * Play one deck (`order`: rank indices, the dealt order) with the Blitz planner. The policy sees the current card, the
 * public state and – only after a peek – the next card. Deterministic for a given searcher configuration.
 */
export function simulateBlitzGame(order: Uint8Array | readonly number[], search: SearchV2, cfg: BlitzSimConfig = DEFAULT_BLITZ_SIM, trace?: BlitzTraceStep[]): BlitzGameResult {
  const cr = search.cr;
  const rules: GameRules = cr.rules;
  if (!cr.blitz) throw new Error('simulateBlitzGame needs a Blitz rule set (rules.blitz)');
  const nc = rules.columnCount;
  const s = createCompactState(nc);
  s.deck.fill(0);
  for (let r = 0; r < cr.nr; r++) s.deck[r] = rules.deckComposition[r]!;
  s.n = cr.deckSize;
  const prev = createCompactState(nc); // the position the previous card was decided on (when that placement is reversible)
  let prevRank = -1;
  let prevMove = -1;
  let prevReversible = false;
  const res: BlitzGameResult = {
    score: 0, timeAward: 0, displayed: 0, ptsHands: 0, ptsStreak: 0, ptsTerminal: 0, timeSec: 0, timeUp: false, cardsPlayed: 0, busts: 0,
    completed: false, perfect: false, noBust: false, wildClears: 0, clears: 0, longestStreak: 0, peeks: 0, peekChanges: 0, recoveries: 0,
    recoveriesConsidered: 0, forcedBusts: 0, avoidableBusts: 0, undos: 0, decisionUs: 0, maxDecisionUs: 0, failed: false,
  };
  const buf = new Int32Array(64);
  const t = cfg.time;
  const costPts = undoReplaceCostPoints(t);
  const nodeBudget = search.cfg.nodeBudget;
  let i = 0;
  while (i < order.length) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    const t0 = now();
    let k = search.rootMoveList(s, r, buf);
    let moves: Int32Array | number[] = buf.subarray(0, k);
    let recovered = false;
    let replaceMove = -1;
    let undo = false;
    let recovery: BlitzTraceStep['recovery'];
    // ---- forced bust: can undoing the previous placement avoid it? ------------------------------------------------
    if (cfg.recovery && prevReversible && allBust(cr, s, r, moves)) {
      res.recoveriesConsidered++;
      const accept = search.rootValuesForSimulation(s, r, moves);
      let acceptValue = -Infinity;
      if (accept) for (let j = 0; j < k; j++) if (accept[j]! > acceptValue) acceptValue = accept[j]!;
      const plan = acceptValue > -Infinity ? planUndoRecovery(search, prev, prevRank, prevMove, r, acceptValue, costPts) : null;
      if (trace) {
        const alt = plan ?? planUndoRecovery(search, prev, prevRank, prevMove, r, -Infinity, costPts); // the best alternative even when it does not pay
        recovery = { acceptValue, bestAlternative: alt ? alt.replaceValue : null, gain: alt ? alt.replaceValue - costPts - acceptValue : null };
      }
      if (plan) {
        // undo: back to the previous position (its deck still holds r), re-place the previous card, then deal r again.
        // The undone placement was plain (no points, no clear, by `placementReversible`), so nothing is taken off the
        // counters; the RE-PLACEMENT is a real move of the game and is tallied exactly once, here (before 2026-10-12 it
        // was applied without being counted: audit decks undo-final-0287 / -0985, FIXES.md F5).
        copyCompact(prev, s);
        compactApply(s, prevRank, moveHold(plan.replaceMove), moveTarget(plan.replaceMove), cr);
        res.ptsHands += STEP.basePoints;
        res.ptsStreak += STEP.streakBonus;
        res.ptsTerminal += STEP.perfectBonus;
        if (STEP.scored) {
          res.clears++;
          if (STEP.flags & F_WILD) res.wildClears++;
        }
        if (s.streak > res.longestStreak) res.longestStreak = s.streak;
        res.timeSec += t.secondsPerUndo + t.secondsPerReplace;
        res.undos++;
        res.recoveries++;
        recovered = true;
        replaceMove = plan.replaceMove;
        s.deck[r]!--;
        s.n--;
        k = search.rootMoveList(s, r, buf);
        moves = buf.subarray(0, k);
      }
    }
    // ---- decide (peek first when the policy wants to) --------------------------------------------------------------
    let known = -1;
    let provisional = -1;
    let m: number;
    if (k === 1) m = moves[0]!;
    else {
      const plain = search.rootValuesForSimulation(s, r, moves);
      if (!plain) {
        m = search.chooseForSimulation(s, r); // depth-0 fallback path (never with the production budgets)
      } else {
        const pd = i + 1 < order.length ? decidePeek(search, cr, s, r, moves, plain, cfg, nodeBudget) : { peek: false, provisional: -1, voi: 0, pChange: 0 };
        provisional = pd.provisional >= 0 ? moves[pd.provisional]! : -1;
        if (pd.peek) {
          res.peeks++;
          known = order[i + 1]!; // THE ONE READ of a not-yet-dealt card: the player looked at it
          const cond = search.rootValuesForSimulation(s, r, moves, known) ?? plain;
          m = moves[search.pickBest(s, r, moves, cond)]!;
          if (m !== provisional) {
            res.peekChanges++;
            res.undos++;
            undo = true;
            res.timeSec += t.secondsPerUndo + t.secondsPerReplace;
          }
        } else m = moves[search.pickBest(s, r, moves, plain)]!;
      }
    }
    const us = Math.round((now() - t0) * 1000);
    res.decisionUs += us;
    if (us > res.maxDecisionUs) res.maxDecisionUs = us;
    res.timeSec += t.secondsPerCard;
    // ---- apply --------------------------------------------------------------------------------------------------------
    const hold = moveHold(m);
    const tgt = moveTarget(m);
    const busts = s.busts;
    const willBust = (cr.table.flags[(hold === tgt ? 0 : s.cols[tgt]!) * RANK_STRIDE + r]! & F_BUST) !== 0;
    if (willBust) {
      if (allBust(cr, s, r, moves)) res.forcedBusts++;
      else res.avoidableBusts++;
    }
    const reversible = placementReversible(cr, s.cols, r, tgt, s.n, busts) && hold < 0;
    if (reversible) {
      copyCompact(s, prev);
      prevRank = r;
      prevMove = m;
    }
    prevReversible = reversible;
    compactApply(s, r, hold, tgt, cr);
    if (trace) {
      const step: BlitzTraceStep = { card: r, known, provisional, move: m, undo, recovered, ...(recovered ? { replaceMove } : {}), ...(recovery ? { recovery } : {}) };
      trace.push(step);
    }
    res.cardsPlayed = i + 1;
    res.ptsHands += STEP.basePoints;
    res.ptsStreak += STEP.streakBonus;
    res.ptsTerminal += STEP.perfectBonus;
    if (STEP.scored) {
      res.clears++;
      if (STEP.flags & F_WILD) res.wildClears++;
    }
    if (s.streak > res.longestStreak) res.longestStreak = s.streak;
    if (STEP.gameOver) break;
    if (res.timeSec >= t.limitSec) {
      res.timeUp = true;
      break;
    }
    i++;
  }
  res.score = s.score;
  res.busts = s.busts;
  res.completed = res.cardsPlayed === order.length && s.busts < cr.maxLives && !res.timeUp;
  let empty = true;
  for (let c = 0; c < nc; c++) if (s.cols[c] !== 0) empty = false;
  res.perfect = res.completed && empty;
  res.noBust = res.completed && s.busts === 0;
  res.timeAward = blitzTimeAward(rules, t.limitSec - res.timeSec, res.cardsPlayed, res.completed);
  res.displayed = res.score + res.timeAward;
  return res;
}

export const BLITZ_RECORD_FIELDS = [
  'displayed', 'score', 'timeAward', 'ptsHands', 'ptsStreak', 'ptsTerminal', 'timeSec', 'timeUp', 'cardsPlayed', 'busts', 'completed', 'perfect',
  'noBust', 'wildClears', 'clears', 'longestStreak', 'peeks', 'peekChanges', 'recoveries', 'recoveriesConsidered', 'forcedBusts', 'avoidableBusts',
  'undos', 'decisionUs', 'maxDecisionUs', 'failed',
] as const satisfies readonly (keyof BlitzGameResult)[];

export function blitzRecord(r: BlitzGameResult): number[] {
  return BLITZ_RECORD_FIELDS.map((f) => {
    const v = r[f];
    return typeof v === 'boolean' ? (v ? 1 : 0) : v;
  });
}
