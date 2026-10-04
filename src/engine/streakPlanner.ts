/**
 * STREAK PLANNER (phase 14) – exact, choice-aware value of the streak that can start (or continue) from a board,
 * and union-based "the next card scores somewhere" coverage. Pure functions of the VISIBLE state: the lanes, the
 * remaining counts (never the order of the unseen cards), the current streak.
 *
 * exactStreakValue: the expected points (hand points + streak bonus) of the run of CONSECUTIVE scoring cards that
 * begins with the next card, when every revealed rank is played in whichever scoring lane maximises the value of the
 * rest of that run – not in the lane that pays most right now. For every possible next rank (weighted by its unseen
 * count, drawn without replacement) it compares every lane that clears on that rank and recurses with that rank
 * removed and that lane emptied. A branch ends when the revealed rank clears nowhere (the auxiliary calculation
 * stops there: a non-scoring card resets the streak) or after `maxCards` consecutive scoring cards.
 *
 * Why at most four: every clear empties a lane and an empty lane cannot clear on one card (no one-card scoring hand
 * exists in these rules), so four lanes give at most four consecutive clears from any board. The default horizon is
 * therefore exact for the whole run. It is an AUXILIARY measure: it values the streak alone, not the position after
 * the run ends – the outer whole-game search owns that.
 *
 * Equivalent lanes (same contents) are evaluated once; results map back to physical lanes via `bestLaneFor`.
 */
import { F_BUST, F_CLEARS, RANK_STRIDE } from './columnTable';
import { TEN } from './cards';
import type { CompactRules } from './compactGame';

const MAX_LANES = 8;
const MAX_DEPTH = 4;
/** Scratch lanes per recursion level (depth ≤ MAX_DEPTH). */
const levelCols: Int32Array[] = Array.from({ length: MAX_DEPTH + 1 }, () => new Int32Array(MAX_LANES));

function clears(cr: CompactRules, code: number, r: number): boolean {
  if (code === 0) return false;
  const f = cr.table.flags[code * RANK_STRIDE + r]!;
  return !(f & F_BUST) && (f & F_CLEARS) !== 0;
}

function chanceValue(cr: CompactRules, cols: Int32Array, nc: number, deck: Int32Array, n: number, streak: number, left: number, level: number): number {
  if (left <= 0 || n <= 0) return 0;
  let sum = 0;
  for (let r = 0; r < cr.nr; r++) {
    const c = deck[r]!;
    if (c === 0) continue;
    deck[r] = c - 1;
    const v = decisionValue(cr, cols, nc, deck, n - 1, streak, r, left, level);
    deck[r] = c;
    sum += c * v;
  }
  return sum / n;
}

/** Best value of the run when rank `r` has just been revealed (already removed from `deck`). 0 when it clears nowhere. */
function decisionValue(cr: CompactRules, cols: Int32Array, nc: number, deck: Int32Array, nAfter: number, streak: number, r: number, left: number, level: number): number {
  const T = cr.table;
  let best = 0;
  let found = false;
  const next = levelCols[level + 1]!;
  for (let t = 0; t < nc; t++) {
    const code = cols[t]!;
    if (!clears(cr, code, r)) continue;
    let dup = false;
    for (let p = 0; p < t; p++) if (cols[p] === code) { dup = true; break; }
    if (dup) continue;
    const i = code * RANK_STRIDE + r;
    const now = T.points[i]! + cr.streakBonusAt(streak + 1, i);
    for (let k = 0; k < nc; k++) next[k] = cols[k]!;
    next[t] = 0;
    const v = now + chanceValue(cr, next, nc, deck, nAfter, streak + 1, left - 1, level + 1);
    if (!found || v > best) best = v;
    found = true;
  }
  return best;
}

/**
 * Expected points of the consecutive-scoring run starting with the next card (choice-aware, exact over at most
 * `maxCards` ≤ 4 cards). `streak` = the current streak (the next clear is streak + 1).
 */
export function exactStreakValue(cols: Int32Array, deck: Int32Array, n: number, streak: number, cr: CompactRules, maxCards = MAX_DEPTH): number {
  const nc = cols.length;
  const c0 = levelCols[0]!;
  for (let k = 0; k < nc; k++) c0[k] = cols[k]!;
  const d = Int32Array.from(deck);
  return chanceValue(cr, c0, nc, d, n, streak, Math.min(MAX_DEPTH, maxCards), 0);
}

/**
 * Value of playing the already-revealed rank `r` in each lane that clears on it, over the rest of the run:
 * returns [lane, value] pairs (physical lanes, duplicates included) – the choice-aware counterpart of "the lane that
 * pays most now". `deck` must already exclude `r`.
 */
export function scoringChoices(cols: Int32Array, deck: Int32Array, nAfter: number, streak: number, r: number, cr: CompactRules, maxCards = MAX_DEPTH): { lane: number; now: number; value: number }[] {
  const T = cr.table;
  const nc = cols.length;
  const out: { lane: number; now: number; value: number }[] = [];
  const d = Int32Array.from(deck);
  for (let t = 0; t < nc; t++) {
    if (!clears(cr, cols[t]!, r)) continue;
    const i = cols[t]! * RANK_STRIDE + r;
    const now = T.points[i]! + cr.streakBonusAt(streak + 1, i);
    const next = levelCols[1]!;
    for (let k = 0; k < nc; k++) next[k] = cols[k]!;
    next[t] = 0;
    out.push({ lane: t, now, value: now + chanceValue(cr, next, nc, d, nAfter, streak + 1, Math.min(MAX_DEPTH, maxCards) - 1, 1) });
  }
  return out;
}

/** The physical lane the choice-aware planner plays `r` in (−1 when it clears nowhere). Ties keep the lowest lane. */
export function bestLaneFor(cols: Int32Array, deck: Int32Array, nAfter: number, streak: number, r: number, cr: CompactRules): number {
  let lane = -1;
  let best = -Infinity;
  for (const c of scoringChoices(cols, deck, nAfter, streak, r, cr)) if (c.value > best) { best = c.value; lane = c.lane; }
  return lane;
}

export interface Coverage {
  /** P(the next card clears in at least one lane) – the UNION over lanes, weighted by remaining counts. */
  readonly pFire: number;
  /** Σ over lanes of P(the next card clears that lane) – double-counts ranks several lanes wait for (not a probability). */
  readonly laneSum: number;
  /** Remaining cards that have no safe landing anywhere (lock danger). */
  readonly lockedCards: number;
  /** Remaining ten-valued cards and the number of them the board can absorb without a bust (safe landing slots). */
  readonly tensLeft: number;
  readonly tenSlots: number;
}

/** Union-based coverage of the board for the next card (see Coverage). */
export function coverage(cols: Int32Array, deck: Int32Array, n: number, cr: CompactRules): Coverage {
  const T = cr.table;
  let fire = 0;
  let laneSum = 0;
  let locked = 0;
  for (let r = 0; r < cr.nr; r++) {
    const c = deck[r]!;
    if (c === 0) continue;
    let any = false;
    let safe = false;
    for (let t = 0; t < cols.length; t++) {
      const code = cols[t]!;
      if (clears(cr, code, r)) {
        any = true;
        laneSum += c;
      }
      if (code === 0 || !(T.flags[code * RANK_STRIDE + r]! & F_BUST)) safe = true;
    }
    if (any) fire += c;
    if (!safe) locked += c;
  }
  // ten slots: how many tens in a row the lanes take without a bust (a ten clears or lands on hard ≤ 11 / empty)
  let slots = 0;
  for (let t = 0; t < cols.length; t++) {
    let code = cols[t]!;
    for (let k = 0; k < 3; k++) {
      const i = code * RANK_STRIDE + TEN;
      const f = T.flags[i]!;
      if (f & F_BUST) break;
      slots++;
      if (f & F_CLEARS) break; // a clear empties the lane; count it once
      code = T.next[i]!;
    }
  }
  return { pFire: n > 0 ? fire / n : 0, laneSum: n > 0 ? laneSum / n : 0, lockedCards: locked, tensLeft: deck[TEN]!, tenSlots: slots };
}
