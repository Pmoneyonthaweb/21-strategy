/**
 * CHAIN READINESS – how well a board is positioned to score on CONSECUTIVE
 * upcoming cards (BUILD → ARM → FIRE).
 *
 * Everything is computed from the exact remaining deck:
 *   P(rank) = remaining copies / cards remaining, and the deck is updated
 *   recursively after each simulated card.
 *
 * Scoring outs are counted as UNIQUE next-card outcomes: a card that could
 * score in two lanes is still one outcome (`scoringOutCards`); the number of
 * (lane, card) scoring placements is reported separately
 * (`scoringPlacements`) and never used as a probability.
 *
 * The chain probabilities follow the "fire" policy – when a card can score it
 * is scored in the lane that pays most – and account for the board AFTER each
 * clear (the scoring lane becomes empty, the other lanes stay armed).
 * Premium hands (five-card, five-card 21, three 7s) participate with their
 * real points, and every step adds the real streak bonus for that position in
 * the chain (from the configured streak formula).
 *
 * Allocation-free: results are written into the shared CHAIN object.
 */
import { F_BUST, F_T5, F_T521, F_T777, NUM_RANKS } from './columnTable';
import type { CompactRules } from './compactGame';

export interface ChainStats {
  /** Remaining cards that would score somewhere if drawn next (unique outcomes). */
  scoringOutCards: number;
  /** Distinct ranks among those cards. */
  scoringRanks: number;
  /** (lane, card) scoring placements – a card that scores in two lanes counts twice here. */
  scoringPlacements: number;
  /** Lanes that have at least one live scoring out. */
  armedLanes: number;
  /** Armed lanes whose best out completes a premium hand (five-card / five-card 21 / 7-7-7). */
  premiumArmed: number;
  /** Σ over lanes of their scoring ranks − distinct scoring ranks (lanes waiting for the same rank). */
  redundancy: number;
  /** Non-empty hard lanes ≥ 12 with no live scoring out. */
  deadLanes: number;
  /** P(next card scores), P(next two both score), P(next three all score). */
  p1: number;
  p2: number;
  p3: number;
  /** Expected base points paid on the 1st / 2nd / 3rd upcoming card while the chain is alive. */
  ePts1: number;
  ePts2: number;
  ePts3: number;
  /** Expected STREAK BONUS paid on the 1st / 2nd / 3rd upcoming card while the chain is alive. */
  eBonus1: number;
  eBonus2: number;
  eBonus3: number;
}

export const CHAIN: ChainStats = {
  scoringOutCards: 0,
  scoringRanks: 0,
  scoringPlacements: 0,
  armedLanes: 0,
  premiumArmed: 0,
  redundancy: 0,
  deadLanes: 0,
  p1: 0,
  p2: 0,
  p3: 0,
  ePts1: 0,
  ePts2: 0,
  ePts3: 0,
  eBonus1: 0,
  eBonus2: 0,
  eBonus3: 0,
};

const PREMIUM = F_T5 | F_T521 | F_T777;
const MAX_LANES = 8;
/**
 * Per rank: the lanes where that rank scores, best-paying first (ties: lowest lane index).
 * A cleared lane is empty and an empty lane can never score with one card, so the best scoring
 * lane after earlier clears is simply the first entry that has not been cleared yet – no rescans.
 */
const laneOrder = new Int8Array(NUM_RANKS * MAX_LANES);
const laneCount = new Int8Array(NUM_RANKS);

/**
 * Fill CHAIN for a chance-node state (before the next card is drawn).
 * `levels` = how many consecutive cards to model (1–3); 3 is the full model.
 */
export function computeChainStats(cols: Int32Array, deck: Int32Array, n: number, streak: number, cr: CompactRules, levels: 1 | 2 | 3 = 3): ChainStats {
  const C = CHAIN;
  C.scoringOutCards = 0;
  C.scoringRanks = 0;
  C.scoringPlacements = 0;
  C.armedLanes = 0;
  C.premiumArmed = 0;
  C.redundancy = 0;
  C.deadLanes = 0;
  C.p1 = C.p2 = C.p3 = 0;
  C.ePts1 = C.ePts2 = C.ePts3 = 0;
  C.eBonus1 = C.eBonus2 = C.eBonus3 = 0;
  if (n <= 0) return C;
  const T = cr.table;
  const nc = cols.length;

  // ---- per-lane: armed / premium / dead, placements; per-rank: scoring lanes, best first -----
  laneCount.fill(0);
  let laneRankSum = 0;
  for (let c = 0; c < nc; c++) {
    const code = cols[c]!;
    if (code === 0) continue;
    const base = code * NUM_RANKS;
    let laneRanks = 0;
    let lanePremium = false;
    for (let r = 0; r < NUM_RANKS; r++) {
      const k = deck[r]!;
      if (k === 0) continue;
      const f = T.flags[base + r]!;
      if (f & F_BUST) continue;
      const p = T.points[base + r]!;
      if (p > 0) {
        laneRanks++;
        C.scoringPlacements += k;
        if (f & PREMIUM) lanePremium = true;
        // insert lane c into rank r's list, best-paying first (stable: earlier lanes win ties)
        const o = r * MAX_LANES;
        let j = laneCount[r]!;
        while (j > 0 && T.points[cols[laneOrder[o + j - 1]!]! * NUM_RANKS + r]! < p) {
          laneOrder[o + j] = laneOrder[o + j - 1]!;
          j--;
        }
        laneOrder[o + j] = c;
        laneCount[r]!++;
      }
    }
    if (laneRanks > 0) {
      C.armedLanes++;
      laneRankSum += laneRanks;
      if (lanePremium) C.premiumArmed++;
    } else if (T.soft[code] === 0 && T.total[code]! >= 12) {
      C.deadLanes++;
    }
  }

  // ---- chain probabilities (exact, deck updated recursively) --------------------------------
  const invN = 1 / n;
  const inv2 = n > 1 ? 1 / (n - 1) : 0;
  const inv3 = n > 2 ? 1 / (n - 2) : 0;
  for (let r1 = 0; r1 < NUM_RANKS; r1++) {
    if (laneCount[r1] === 0) continue;
    const k1 = deck[r1]!;
    const l1 = laneOrder[r1 * MAX_LANES]!;
    C.scoringOutCards += k1;
    C.scoringRanks++;
    const i1 = cols[l1]! * NUM_RANKS + r1;
    const w1 = k1 * invN;
    C.p1 += w1;
    C.ePts1 += w1 * T.points[i1]!;
    C.eBonus1 += w1 * cr.streakBonusAt(streak + 1, i1);
    if (levels < 2 || n < 2) continue;

    // Board after the first score: lane l1 is cleared, the rest stay as they are.
    for (let r2 = 0; r2 < NUM_RANKS; r2++) {
      const c2 = laneCount[r2]!;
      if (c2 === 0) continue;
      const k2 = r2 === r1 ? deck[r2]! - 1 : deck[r2]!;
      if (k2 <= 0) continue;
      const o2 = r2 * MAX_LANES;
      let l2 = -1;
      for (let j = 0; j < c2; j++) {
        const c = laneOrder[o2 + j]!;
        if (c !== l1) {
          l2 = c;
          break;
        }
      }
      if (l2 < 0) continue;
      const i2 = cols[l2]! * NUM_RANKS + r2;
      const w2 = w1 * k2 * inv2;
      C.p2 += w2;
      C.ePts2 += w2 * T.points[i2]!;
      C.eBonus2 += w2 * cr.streakBonusAt(streak + 2, i2);
      if (levels < 3 || n < 3) continue;

      for (let r3 = 0; r3 < NUM_RANKS; r3++) {
        const c3 = laneCount[r3]!;
        if (c3 === 0) continue;
        let k3 = deck[r3]!;
        if (r3 === r1) k3--;
        if (r3 === r2) k3--;
        if (k3 <= 0) continue;
        const o3 = r3 * MAX_LANES;
        let l3 = -1;
        for (let j = 0; j < c3; j++) {
          const c = laneOrder[o3 + j]!;
          if (c !== l1 && c !== l2) {
            l3 = c;
            break;
          }
        }
        if (l3 < 0) continue;
        const i3 = cols[l3]! * NUM_RANKS + r3;
        const w3 = w2 * k3 * inv3;
        C.p3 += w3;
        C.ePts3 += w3 * T.points[i3]!;
        C.eBonus3 += w3 * cr.streakBonusAt(streak + 3, i3);
      }
    }
  }
  C.redundancy = Math.max(0, laneRankSum - C.scoringRanks);
  return C;
}
