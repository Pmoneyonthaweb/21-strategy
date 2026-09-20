/**
 * Static board evaluation – the heart of the heuristic.
 *
 * Given a board (column codes), the remaining deck and resources, returns a
 * points-equivalent estimate of how GOOD the position is for the future.
 * It is used directly by the fast engine and at the leaves of expectimax.
 *
 * For every rank still in the deck (weighted by copies / cards remaining) it
 * measures: how many columns can take that card safely, whether the card
 * would score (and how much), whether it would force a Hold or a bust. On top
 * of that it values column shapes (totals), empty columns, lone Aces, 7-pairs,
 * five-card setups and Holds kept in reserve. All weights live in
 * config/strategyWeights.ts.
 *
 * Allocation-free: pass `bd` (a Float64Array of TERM_COUNT) only when a
 * human-readable breakdown is wanted.
 */

import { GAME_RULES, type GameRules } from '../config/gameRules';
import { STRATEGY_WEIGHTS, type StrategyWeights } from '../config/strategyWeights';
import { F_BUST, NUM_RANKS } from './columnTable';
import { getCompactRules, type CompactRules } from './compactGame';
import { SEVEN, TEN } from './cards';
import { computeChainStats } from './chainReadiness';

export const TERM = {
  IMMEDIATE: 0,
  PERFECT: 1,
  BUST: 2,
  HOLD_RESERVE: 3,
  EMPTY: 4,
  SHAPE: 5,
  LONE_ACE: 6,
  SEVENS: 7,
  FIVE_SETUP: 8,
  READINESS: 9,
  NEXT_BEST: 10,
  STUCK: 11,
  FRAGILE: 12,
  BREADTH: 13,
  LOOKAHEAD: 14,
  CHAIN: 15,
} as const;
export const TERM_COUNT = 16;

export const TERM_KEYS: readonly string[] = [
  'immediate',
  'perfect',
  'bust',
  'holdReserve',
  'empty',
  'shape',
  'loneAce',
  'sevens',
  'fiveSetup',
  'readiness',
  'nextBest',
  'stuck',
  'fragile',
  'breadth',
  'lookahead',
  'chain',
];

export const TERM_LABELS: readonly string[] = [
  'immediate points',
  'perfect-deck bonus',
  'bust (life / perfect run)',
  'Holds in reserve',
  'empty-column value',
  'column totals',
  'lone-Ace value',
  'three-7s setup',
  'five-card setup',
  'scoring readiness',
  'next-card score chance',
  'stuck risk (forced Hold/bust)',
  'single-landing risk',
  'future flexibility',
  'deeper search adjustment',
  'chain readiness (armed lanes, streak bonus ahead)',
];

export interface EvalContext {
  readonly cr: CompactRules;
  readonly w: StrategyWeights;
  /** Ten-value density of a full deck (for lone-Ace scaling). */
  readonly fullTenDensity: number;
  readonly fullSevenDensity: number;
}

const ctxCache = new WeakMap<StrategyWeights, WeakMap<GameRules, EvalContext>>();

export function makeEvalContext(weights: StrategyWeights = STRATEGY_WEIGHTS, rules: GameRules = GAME_RULES): EvalContext {
  let byRules = ctxCache.get(weights);
  if (!byRules) {
    byRules = new WeakMap();
    ctxCache.set(weights, byRules);
  }
  const hit = byRules.get(rules);
  if (hit) return hit;
  const cr = getCompactRules(rules);
  const ctx: EvalContext = {
    cr,
    w: weights,
    fullTenDensity: rules.deckComposition[TEN]! / cr.deckSize,
    fullSevenDensity: rules.deckComposition[SEVEN]! / cr.deckSize,
  };
  byRules.set(rules, ctx);
  return ctx;
}

/** Total reserve value of `holds` unused Holds with `n` cards left. */
export function holdReserveValue(holds: number, n: number, ctx: EvalContext): number {
  if (holds <= 0 || n <= 0) return 0;
  const w = ctx.w;
  const frac = Math.max(w.holdReserveMinFraction, n / ctx.cr.deckSize);
  return frac * (holds * w.holdReserve + w.lastHoldExtra);
}

/** Value lost by spending one Hold when `holds` are available. */
export function marginalHoldValue(holds: number, n: number, ctx: EvalContext): number {
  return holdReserveValue(holds, n, ctx) - holdReserveValue(holds - 1, n, ctx);
}

/** Cost (negative) of a bust given busts BEFORE it and cards remaining AFTER it. */
export function bustCost(bustsBefore: number, nAfter: number, ctx: EvalContext): number {
  const w = ctx.w;
  let c = w.bust;
  if (bustsBefore === 0) c += w.losePerfectRun;
  if (bustsBefore + 1 >= ctx.cr.maxLives) c += w.gameOverPerCard * nAfter;
  return c;
}

/**
 * Lowest value any non-terminal position can truly have: losing every
 * remaining life on the very next cards (after the game ends nothing worse
 * can happen). Used to softly clamp the heuristic.
 */
export function livesFloor(busts: number, n: number, ctx: EvalContext): number {
  let floor = 0;
  const lives = ctx.cr.maxLives - busts;
  const k = Math.min(lives, n);
  for (let j = 0; j < k; j++) floor += bustCost(busts + j, n - 1 - j, ctx);
  return floor;
}

/** True if card `r` has a non-busting plain play, or a Hold is available. */
export function hasSafeAlternative(cols: Int32Array, r: number, holds: number, ctx: EvalContext): boolean {
  if (holds > 0) return true;
  const T = ctx.cr.table;
  for (let i = 0; i < cols.length; i++) {
    if (!(T.flags[cols[i]! * NUM_RANKS + r]! & F_BUST)) return true;
  }
  return false;
}

// Scratch buffers (single-threaded JS: safe to share).
const safeCount = new Int32Array(NUM_RANKS);
const bestPts = new Float64Array(NUM_RANKS);
const sumPts = new Float64Array(NUM_RANKS);

/**
 * Static value of a position BEFORE the next card is drawn.
 * `n` = cards remaining in `deck`. Terminal (n = 0) positions are worth 0.
 */
export function staticEval(
  cols: Int32Array,
  deck: Int32Array,
  n: number,
  holds: number,
  busts: number,
  streak: number,
  ctx: EvalContext,
  bd: Float64Array | null,
): number {
  if (n <= 0) return 0;
  const w = ctx.w;
  const cr = ctx.cr;
  const T = cr.table;
  const invN = 1 / n;

  for (let r = 0; r < NUM_RANKS; r++) {
    safeCount[r] = 0;
    bestPts[r] = 0;
    sumPts[r] = 0;
  }

  let empties = 0;
  let shape = 0;
  let loneAce = 0;
  let sevens = 0;
  let fiveSetup = 0;

  const nc = cols.length;
  for (let i = 0; i < nc; i++) {
    const code = cols[i]!;
    if (code === 0) {
      empties++;
      continue;
    }
    const total = T.total[code]!;
    const cnt = T.count[code]!;
    const soft = T.soft[code] === 1;
    shape += soft ? w.totalSoft[total]! : w.totalHard[total]!;

    const base = code * NUM_RANKS;
    let safeW = 0;
    for (let r = 0; r < NUM_RANKS; r++) {
      const c = deck[r]!;
      if (c === 0) continue;
      const f = T.flags[base + r]!;
      if (f & F_BUST) continue;
      safeCount[r]!++;
      safeW += c;
      const p = T.points[base + r]!;
      if (p > 0) {
        const pb = p + cr.streakBonusAt(streak + 1, base + r);
        sumPts[r]! += pb;
        if (pb > bestPts[r]!) bestPts[r] = pb;
      }
    }
    const pSafe = safeW * invN;

    if (cnt === 1 && soft) {
      // Lone Ace: A + ten-value = 21. Scale by ten density vs a fresh deck.
      loneAce += w.loneAce * Math.min(1.5, (deck[TEN]! * invN) / ctx.fullTenDensity);
    } else if (T.allSevens[code] === 1) {
      const sevensLeft = deck[SEVEN]!;
      if (cnt === 2 && sevensLeft > 0) {
        sevens += w.pairOfSevens * Math.min(1, (sevensLeft * invN) / ctx.fullSevenDensity);
      } else if (cnt === 1 && sevensLeft >= 2) {
        sevens += w.singleSeven;
      }
    }

    if (cnt === 4) {
      fiveSetup += w.fourCardPotential * pSafe;
    } else if (cnt === 3 && n > 1) {
      // P(the next two cards placed here both fit) – exact for two draws without replacement.
      let p2 = 0;
      for (let r = 0; r < NUM_RANKS; r++) {
        const c = deck[r]!;
        if (c === 0) continue;
        const i1 = base + r;
        if (T.flags[i1]! & F_BUST) continue;
        const nextCode = T.next[i1]!;
        if (nextCode === 0) continue; // cleared as a 4-card 21 – already valued as readiness
        const b2 = nextCode * NUM_RANKS;
        let s2 = 0;
        for (let r2 = 0; r2 < NUM_RANKS; r2++) {
          const c2 = r2 === r ? deck[r2]! - 1 : deck[r2]!;
          if (c2 <= 0) continue;
          if (!(T.flags[b2 + r2]! & F_BUST)) s2 += c2;
        }
        p2 += c * s2;
      }
      fiveSetup += w.threeCardPotential * (p2 * invN) / (n - 1);
    }
  }

  let stuck = 0;
  let fragile = 0;
  let breadth = 0;
  let nextBest = 0;
  let readiness = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const c = deck[r]!;
    if (c === 0) continue;
    const k = safeCount[r]! + empties;
    if (k === 0) stuck += c;
    else if (k === 1) fragile += c;
    breadth += c * (k >= 3 ? 1 : k / 3);
    nextBest += c * bestPts[r]!;
    // Extra scoring options beyond the best one (no double counting with nextBest).
    readiness += c * (sumPts[r]! - bestPts[r]!);
  }
  stuck *= invN;
  fragile *= invN;
  breadth *= invN;
  nextBest *= invN;
  readiness *= invN;

  const reserve = holdReserveValue(holds, n, ctx);
  const stuckCost =
    holds > 0 ? -w.stuckWithHold * marginalHoldValue(holds, n, ctx) : w.stuckNoHold * bustCost(busts, n - 1, ctx);

  // Chain readiness: exact P(2- and 3-card scoring chains), expected streak bonus ahead, armed / dead lanes.
  let vChain = 0;
  if (w.streakBonusAhead !== 0 || w.chainPoints23 !== 0 || w.armedLane !== 0 || w.deadLane !== 0) {
    const C = computeChainStats(cols, deck, n, streak, cr, 3);
    vChain =
      w.streakBonusAhead * (C.eBonus2 + C.eBonus3) +
      w.chainPoints23 * (C.ePts2 + C.ePts3) +
      w.armedLane * Math.max(0, C.armedLanes - 1) +
      w.deadLane * C.deadLanes;
  }

  const vEmpty = empties * w.emptyColumn;
  const vReady = w.columnScoreReadiness * readiness;
  const vNext = w.nextBestScore * nextBest;
  const vStuck = stuck * stuckCost;
  const vFragile = w.fragile * fragile;
  const vBreadth = w.safeBreadth * breadth;

  if (bd) {
    bd[TERM.HOLD_RESERVE] += reserve;
    bd[TERM.EMPTY] += vEmpty;
    bd[TERM.SHAPE] += shape;
    bd[TERM.LONE_ACE] += loneAce;
    bd[TERM.SEVENS] += sevens;
    bd[TERM.FIVE_SETUP] += fiveSetup;
    bd[TERM.READINESS] += vReady;
    bd[TERM.NEXT_BEST] += vNext;
    bd[TERM.STUCK] += vStuck;
    bd[TERM.FRAGILE] += vFragile;
    bd[TERM.BREADTH] += vBreadth;
    bd[TERM.CHAIN] += vChain;
  }

  let total = reserve + vEmpty + shape + loneAce + sevens + fiveSetup + vReady + vNext + vStuck + vFragile + vBreadth + vChain;

  // Soft floor: continuing can never be worse than busting out every remaining life.
  const floor = livesFloor(busts, n, ctx);
  if (total < floor) {
    const k = Math.max(1, w.floorSoftness);
    const clamped = floor - k * (1 - Math.exp((total - floor) / k));
    if (bd) bd[TERM.STUCK] += clamped - total;
    total = clamped;
  }
  return total;
}

/** Diagnostic helper: probability the next card has no safe column. */
export function stuckProbability(cols: Int32Array, deck: Int32Array, n: number, ctx: EvalContext): number {
  if (n <= 0) return 0;
  const T = ctx.cr.table;
  let stuck = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const c = deck[r]!;
    if (c === 0) continue;
    let safe = false;
    for (let i = 0; i < cols.length && !safe; i++) {
      const code = cols[i]!;
      if (code === 0 || !(T.flags[code * NUM_RANKS + r]! & F_BUST)) safe = true;
    }
    if (!safe) stuck += c;
  }
  return stuck / n;
}
