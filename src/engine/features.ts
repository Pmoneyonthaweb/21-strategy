/**
 * Feature extraction for the learned value function V(state).
 *
 * Every feature is computed from the compact state (column codes, exact
 * remaining deck, Holds, busts, streak, cards remaining) and is invariant to
 * column order. Allocation-free and tight: it runs at every search leaf.
 *
 * Groups:
 *   resources   – cards remaining, lives, Holds, streak (with interactions)
 *   banked      – points already banked (only used by non-linear profiles)
 *   deck        – exact remaining-rank densities
 *   board shape – column totals (hard/soft bins), card counts, empties,
 *                 lone Aces, 7-pairs, five-card readiness
 *   next card   – for every remaining rank weighted by its exact probability:
 *                 safe landings, scoring, bust, stuck, premium hands
 *   chain       – P(score next) and P(score next two in a row), expected points
 *
 * The value model is piecewise-linear over PHASE buckets of cards remaining,
 * which captures how all of these change meaning as the deck runs out.
 */
import { F_BUST, F_CLEARS, F_T5, F_T521, F_T777, RANK_STRIDE } from './columnTable';
import { SEVEN, TEN } from './cards';
import type { CompactRules } from './compactGame';
import { computeChainStats } from './chainReadiness';

export const FEATURE_NAMES: readonly string[] = [
  // resources
  'bias',
  'nFrac',
  'nFrac2',
  'busts0',
  'busts1',
  'busts2',
  'busts0_x_n',
  'busts1_x_n',
  'busts2_x_n',
  'holds1plus',
  'holds2',
  'holds1plus_x_n',
  'holds2_x_n',
  'streak',
  'streak_x_n',
  // banked (non-linear profiles only)
  'banked',
  'banked2',
  'banked_ge_5k',
  'banked_ge_7k',
  'banked_ge_8k',
  'banked_ge_9k',
  // deck densities (A..T)
  'dens_A',
  'dens_2',
  'dens_3',
  'dens_4',
  'dens_5',
  'dens_6',
  'dens_7',
  'dens_8',
  'dens_9',
  'dens_T',
  'dens_low',
  // board shape
  'empties',
  'empties_x_n',
  'hard_2',
  'hard_3',
  'hard_4',
  'hard_5',
  'hard_6',
  'hard_7',
  'hard_8',
  'hard_9',
  'hard_10',
  'hard_11',
  'hard_12',
  'hard_13',
  'hard_14',
  'hard_15',
  'hard_16',
  'hard_17',
  'hard_18',
  'hard_19',
  'hard_20',
  'soft_11',
  'soft_12',
  'soft_13',
  'soft_14',
  'soft_15',
  'soft_16',
  'soft_17',
  'soft_18',
  'soft_19',
  'soft_20',
  'cols_1card',
  'cols_2cards',
  'cols_3cards',
  'cols_4cards',
  'loneAce_x_tenDensity',
  'sevenPair_x_sevenDensity',
  'singleSeven_sevensLeft',
  'fourCard_safeProb',
  'fourCard_five21Prob',
  'threeCard_twoFitProb',
  // next card
  'p_stuck',
  'p_fragile',
  'e_safeLandings',
  'p_score',
  'e_bestPoints',
  'e_extraPoints',
  'p_premium',
  'e_dangerCols',
  'n_dangerCols',
  'p_forcedHold',
  'p_forcedBust',
  // chain
  'p_chain2',
  'e_points2',
  // ---- feature set v2 (appended; models trained on the first 86 features still load) ----
  // group CHAIN – chain readiness (BUILD → ARM → FIRE)
  'scoringRanks',
  'armedLanes',
  'armed2plus',
  'armed3plus',
  'p_chain3',
  'e_streakBonus1',
  'e_streakBonus2',
  'e_streakBonus3',
  'e_points3',
  'streak_is1',
  'streak_ge2',
  'p_score_x_n',
  'armed_x_n',
  // group SPECIAL – premium hands taking part in chains
  'premiumArmed',
  'premium_x_otherArmed',
  // group FLEX – board flexibility
  'outRedundancy',
  'deadLanes',
  // ---- feature set v3 (phase 4; appended – models with 103 features still load and do not pay for these) ----
  // group LONGCHAIN – chains beyond three cards (P4 / P5 are geometric extrapolations of the exact P2, P3)
  'chain_len_est',
  'e_bonus45',
  'p1_x_streak1',
  'p1_x_streak2',
  'armed_after_clear',
  'chain_capacity',
  'chain_diversity',
  // group CAPACITY – will the board still take cards two placements from now?
  'flex_lanes',
  'flex_lanes_x_n',
  'p_stuck2',
];
export const NF = FEATURE_NAMES.length;
/** Size of the first feature set (models with this featureCount predate the chain features). */
export const NF_V1 = 86;
/** Size of the second feature set (phase 3). */
export const NF_V2 = 103;

/** Feature groups that can be disabled (zeroed) for ablation studies. */
export const FEATURE_GROUP = { CHAIN: 1, SPECIAL: 2, FLEX: 4, LONGCHAIN: 8, CAPACITY: 16 } as const;
export function parseFeatureGroups(list: string | undefined): number {
  if (!list) return 0;
  let mask = 0;
  for (const name of list.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)) {
    const bit = (FEATURE_GROUP as Record<string, number>)[name];
    if (!bit) throw new Error(`Unknown feature group "${name}" (${Object.keys(FEATURE_GROUP).join(', ')})`);
    mask |= bit;
  }
  return mask;
}

const I = Object.fromEntries(FEATURE_NAMES.map((name, i) => [name, i])) as Record<string, number>;
// Hot-path feature indices as module constants (a string-keyed lookup per feature per leaf was measurable).


// Hot-path feature indices as module constants (a string-keyed lookup per feature per leaf was measurable).
const FI_loneAce_x_tenDensity = I['loneAce_x_tenDensity']!;
const FI_sevenPair_x_sevenDensity = I['sevenPair_x_sevenDensity']!;
const FI_singleSeven_sevensLeft = I['singleSeven_sevensLeft']!;
const FI_fourCard_safeProb = I['fourCard_safeProb']!;
const FI_fourCard_five21Prob = I['fourCard_five21Prob']!;
const FI_threeCard_twoFitProb = I['threeCard_twoFitProb']!;
const FI_empties = I['empties']!;
const FI_empties_x_n = I['empties_x_n']!;
const FI_e_dangerCols = I['e_dangerCols']!;
const FI_n_dangerCols = I['n_dangerCols']!;
const FI_p_stuck = I['p_stuck']!;
const FI_p_fragile = I['p_fragile']!;
const FI_e_safeLandings = I['e_safeLandings']!;
const FI_p_score = I['p_score']!;
const FI_e_bestPoints = I['e_bestPoints']!;
const FI_e_extraPoints = I['e_extraPoints']!;
const FI_p_premium = I['p_premium']!;
const FI_p_forcedHold = I['p_forcedHold']!;
const FI_p_forcedBust = I['p_forcedBust']!;
const FI_p_chain2 = I['p_chain2']!;
const FI_e_points2 = I['e_points2']!;
const FI_scoringRanks = I['scoringRanks']!;
const FI_armedLanes = I['armedLanes']!;
const FI_armed2plus = I['armed2plus']!;
const FI_armed3plus = I['armed3plus']!;
const FI_p_chain3 = I['p_chain3']!;
const FI_e_streakBonus1 = I['e_streakBonus1']!;
const FI_e_streakBonus2 = I['e_streakBonus2']!;
const FI_e_streakBonus3 = I['e_streakBonus3']!;
const FI_e_points3 = I['e_points3']!;
const FI_streak_is1 = I['streak_is1']!;
const FI_streak_ge2 = I['streak_ge2']!;
const FI_p_score_x_n = I['p_score_x_n']!;
const FI_armed_x_n = I['armed_x_n']!;
const FI_premiumArmed = I['premiumArmed']!;
const FI_premium_x_otherArmed = I['premium_x_otherArmed']!;
const FI_outRedundancy = I['outRedundancy']!;
const FI_deadLanes = I['deadLanes']!;

const FI_chain_len_est = I['chain_len_est']!;
const FI_e_bonus45 = I['e_bonus45']!;
const FI_p1_x_streak1 = I['p1_x_streak1']!;
const FI_p1_x_streak2 = I['p1_x_streak2']!;
const FI_armed_after_clear = I['armed_after_clear']!;
const FI_chain_capacity = I['chain_capacity']!;
const FI_chain_diversity = I['chain_diversity']!;
const FI_flex_lanes = I['flex_lanes']!;
const FI_flex_lanes_x_n = I['flex_lanes_x_n']!;
const FI_p_stuck2 = I['p_stuck2']!;
const HARD0 = I['hard_2']! - 2;
const SOFT0 = I['soft_11']! - 11;
const DENS0 = I['dens_A']!;
const COLS0 = I['cols_1card']! - 1;

/** Cards-remaining phase buckets (upper bounds, inclusive). */
export const PHASE_BOUNDS: readonly number[] = [6, 12, 20, 30, 40, 52];
export const NUM_PHASES = PHASE_BOUNDS.length;

export function phaseOf(n: number): number {
  for (let i = 0; i < PHASE_BOUNDS.length; i++) if (n <= PHASE_BOUNDS[i]!) return i;
  return PHASE_BOUNDS.length - 1;
}

const safeCount = new Int32Array(RANK_STRIDE);
const bestPts = new Float64Array(RANK_STRIDE);
const sumPts = new Float64Array(RANK_STRIDE);
const bestCol = new Int32Array(RANK_STRIDE);
const scratchCols = new Int32Array(8);

/**
 * P(the SECOND card from now has no safe lane), after the first one was placed the unimaginative way:
 * scored where it pays most, otherwise on the safe lane with the lowest resulting total, otherwise a
 * STAY on (or a bust of) the highest lane. A board can look safe now and be clogged two cards later.
 */
function stuckAfterNext(cols: Int32Array, deck: Int32Array, n: number, holds: number, cr: CompactRules): number {
  const T = cr.table;
  const nc = cols.length;
  let acc = 0;
  for (let r1 = 0; r1 < cr.nr; r1++) {
    const k1 = deck[r1]!;
    if (k1 === 0) continue;
    let lane = -1;
    let laneScore = -1;
    let laneTotal = 99;
    let highest = 0;
    for (let c = 0; c < nc; c++) {
      const code = cols[c]!;
      if (T.total[code]! > T.total[cols[highest]!]!) highest = c;
      const i = code * RANK_STRIDE + r1;
      if (T.flags[i]! & F_BUST) continue;
      const pts = T.points[i]!;
      const tot = pts > 0 ? 0 : T.total[T.next[i]!]!;
      if (pts > laneScore || (pts === laneScore && tot < laneTotal)) {
        laneScore = pts;
        laneTotal = tot;
        lane = c;
      }
    }
    let changed: number;
    let newCode: number;
    if (lane >= 0) {
      changed = lane;
      newCode = T.next[cols[lane]! * RANK_STRIDE + r1]!;
    } else {
      changed = highest;
      newCode = holds > 0 ? T.next[r1]! : 0; // STAY: the card starts the emptied lane · bust: the lane is cleared
    }
    for (let c = 0; c < nc; c++) scratchCols[c] = cols[c]!;
    scratchCols[changed] = newCode;
    let stuck = 0;
    for (let r2 = 0; r2 < cr.nr; r2++) {
      const k2 = r2 === r1 ? deck[r2]! - 1 : deck[r2]!;
      if (k2 <= 0) continue;
      let safe = false;
      for (let c = 0; c < nc && !safe; c++) if (!(T.flags[scratchCols[c]! * RANK_STRIDE + r2]! & F_BUST)) safe = true;
      if (!safe) stuck += k2;
    }
    acc += k1 * stuck;
  }
  return acc / (n * (n - 1));
}

/**
 * Fill `out` (length NF) with the features of a chance-node state (before the
 * next card is drawn). `banked` is only written when `useBanked` is set.
 */
export function extractFeatures(
  cols: Int32Array,
  deck: Int32Array,
  n: number,
  holds: number,
  busts: number,
  streak: number,
  banked: number,
  useBanked: boolean,
  cr: CompactRules,
  out: Float64Array,
  /** FEATURE_GROUP bitmask of groups to leave at zero (ablation). */
  disabledGroups = 0,
  /** Number of leading features actually needed (NF_V1 skips the chain model for old models). */
  needed = NF,
): void {
  out.fill(0);
  const T = cr.table;
  const invN = n > 0 ? 1 / n : 0;
  const nFrac = n / cr.deckSize;

  out[0] = 1;
  out[1] = nFrac;
  out[2] = nFrac * nFrac;
  const b = Math.min(2, busts);
  out[3 + b] = 1;
  out[6 + b] = nFrac;
  if (holds >= 1) {
    out[9] = 1;
    out[11] = nFrac;
  }
  if (holds >= 2) {
    out[10] = 1;
    out[12] = nFrac;
  }
  const st = Math.min(streak, 6);
  out[13] = st;
  out[14] = st * nFrac;
  if (useBanked) {
    const bk = banked / 10000;
    out[15] = bk;
    out[16] = bk * bk;
    if (banked >= 5000) out[17] = 1;
    if (banked >= 7000) out[18] = 1;
    if (banked >= 8000) out[19] = 1;
    if (banked >= 9000) out[20] = 1;
  }

  let low = 0;
  // the FIXED 10-slot density block (A..T); the slot after it, DENS0 + 10, is `dens_low`. A rule set with more ranks
  // (the Blitz wild at index 10) gets its density in an APPENDED feature, never here.
  const densRanks = Math.min(cr.nr, 10);
  for (let r = 0; r < densRanks; r++) {
    const d = deck[r]! * invN;
    out[DENS0 + r] = d;
    if (r <= 5) low += d;
  }
  out[DENS0 + 10] = low;
  const tenDensity = deck[TEN]! * invN;
  const sevenDensity = deck[SEVEN]! * invN;

  for (let r = 0; r < cr.nr; r++) {
    safeCount[r] = 0;
    bestPts[r] = 0;
    sumPts[r] = 0;
    bestCol[r] = -1;
  }

  let empties = 0;
  let eDanger = 0;
  let nDanger = 0;
  const nc = cols.length;
  for (let c = 0; c < nc; c++) {
    const code = cols[c]!;
    if (code === 0) {
      empties++;
      continue;
    }
    const total = T.total[code]!;
    const cnt = T.count[code]!;
    const soft = T.soft[code] === 1;
    if (soft) out[SOFT0 + Math.min(20, Math.max(11, total))]! += 1;
    else out[HARD0 + Math.min(20, Math.max(2, total))]! += 1;
    if (cnt >= 1 && cnt <= 4) out[COLS0 + cnt]! += 1;

    const base = code * RANK_STRIDE;
    let safeW = 0;
    let bustW = 0;
    for (let r = 0; r < cr.nr; r++) {
      const k = deck[r]!;
      if (k === 0) continue;
      const f = T.flags[base + r]!;
      if (f & F_BUST) {
        bustW += k;
        continue;
      }
      safeCount[r]!++;
      safeW += k;
      const p = T.points[base + r]!;
      if (p > 0) {
        const pb = p + cr.streakBonusAt(streak + 1, base + r);
        sumPts[r]! += pb;
        if (pb > bestPts[r]!) {
          bestPts[r] = pb;
          bestCol[r] = c;
        }
      }
    }
    const pBust = bustW * invN;
    eDanger += pBust;
    if (pBust > 0.5) nDanger++;
    const pSafe = safeW * invN;

    if (cnt === 1 && soft) {
      out[FI_loneAce_x_tenDensity]! += tenDensity;
    } else if (T.allSevens[code] === 1) {
      if (cnt === 2) out[FI_sevenPair_x_sevenDensity]! += sevenDensity;
      else if (cnt === 1 && deck[SEVEN]! >= 2) out[FI_singleSeven_sevensLeft]! += 1;
    }

    if (cnt === 4) {
      out[FI_fourCard_safeProb]! += pSafe;
      // P(next card makes exactly 21) for this 4-card column.
      let w21 = 0;
      for (let r = 0; r < cr.nr; r++) {
        const k = deck[r]!;
        if (k === 0) continue;
        if (T.flags[base + r]! & F_T521) w21 += k;
      }
      out[FI_fourCard_five21Prob]! += w21 * invN;
    } else if (cnt === 3 && n > 1) {
      let p2 = 0;
      for (let r = 0; r < cr.nr; r++) {
        const k = deck[r]!;
        if (k === 0) continue;
        const i1 = base + r;
        if (T.flags[i1]! & F_BUST) continue;
        const nextCode = T.next[i1]!;
        if (nextCode === 0) continue;
        const b2 = nextCode * RANK_STRIDE;
        let s2 = 0;
        for (let r2 = 0; r2 < cr.nr; r2++) {
          const k2 = r2 === r ? deck[r2]! - 1 : deck[r2]!;
          if (k2 <= 0) continue;
          if (!(T.flags[b2 + r2]! & F_BUST)) s2 += k2;
        }
        p2 += k * s2;
      }
      out[FI_threeCard_twoFitProb]! += (p2 * invN) / (n - 1);
    }
  }
  out[FI_empties] = empties;
  out[FI_empties_x_n] = empties * nFrac;
  out[FI_e_dangerCols] = eDanger;
  out[FI_n_dangerCols] = nDanger;

  // Next-card aggregates.
  let stuck = 0;
  let fragile = 0;
  let safeLand = 0;
  let pScore = 0;
  let eBest = 0;
  let eExtra = 0;
  let pPremium = 0;
  for (let r = 0; r < cr.nr; r++) {
    const k = deck[r]!;
    if (k === 0) continue;
    const kk = safeCount[r]! + empties;
    if (kk === 0) stuck += k;
    else if (kk === 1) fragile += k;
    safeLand += k * kk;
    if (bestPts[r]! > 0) {
      pScore += k;
      eBest += k * bestPts[r]!;
      eExtra += k * (sumPts[r]! - bestPts[r]!);
      // premium = five-card / five-card-21 / three 7s available for this rank
      const bc = bestCol[r]!;
      const f = T.flags[cols[bc]! * RANK_STRIDE + r]!;
      if (f & (F_T5 | F_T521 | F_T777)) pPremium += k;
    }
  }
  out[FI_p_stuck] = stuck * invN;
  out[FI_p_fragile] = fragile * invN;
  out[FI_e_safeLandings] = (safeLand * invN) / 4;
  out[FI_p_score] = pScore * invN;
  out[FI_e_bestPoints] = eBest * invN;
  out[FI_e_extraPoints] = eExtra * invN;
  out[FI_p_premium] = pPremium * invN;
  out[FI_p_forcedHold] = holds > 0 ? stuck * invN : 0;
  out[FI_p_forcedBust] = holds > 0 ? 0 : stuck * invN;

  // ---- feature set v2: the shared chain-readiness model (also yields the two legacy chain features) ----
  if (needed > NF_V1) {
    const C = computeChainStats(cols, deck, n, streak, cr, 3);
    out[FI_p_chain2] = C.p2;
    out[FI_e_points2] = C.ePts1 + C.eBonus1 + C.ePts2;
    if (!(disabledGroups & FEATURE_GROUP.CHAIN)) {
      out[FI_scoringRanks] = C.scoringRanks / cr.nr;
      out[FI_armedLanes] = C.armedLanes;
      out[FI_armed2plus] = C.armedLanes >= 2 ? 1 : 0;
      out[FI_armed3plus] = C.armedLanes >= 3 ? 1 : 0;
      out[FI_p_chain3] = C.p3;
      out[FI_e_streakBonus1] = C.eBonus1;
      out[FI_e_streakBonus2] = C.eBonus2;
      out[FI_e_streakBonus3] = C.eBonus3;
      out[FI_e_points3] = C.ePts3;
      out[FI_streak_is1] = streak === 1 ? 1 : 0;
      out[FI_streak_ge2] = streak >= 2 ? 1 : 0;
      out[FI_p_score_x_n] = C.p1 * nFrac;
      out[FI_armed_x_n] = C.armedLanes * nFrac;
    }
    if (!(disabledGroups & FEATURE_GROUP.SPECIAL)) {
      out[FI_premiumArmed] = C.premiumArmed;
      out[FI_premium_x_otherArmed] = C.premiumArmed * Math.max(0, C.armedLanes - 1);
    }
    if (!(disabledGroups & FEATURE_GROUP.FLEX)) {
      out[FI_outRedundancy] = C.redundancy;
      out[FI_deadLanes] = C.deadLanes;
    }
    if (needed > NF_V2) {
      if (!(disabledGroups & FEATURE_GROUP.LONGCHAIN)) {
        // P(4th) and P(5th) consecutive score: the exact P3 continued at the rate P3/P2 (bounded by 1).
        const rho = C.p2 > 1e-9 ? Math.min(1, C.p3 / C.p2) : 0;
        const p4 = C.p3 * rho;
        const p5 = p4 * rho;
        out[FI_chain_len_est] = C.p1 + C.p2 + C.p3 + p4 + p5;
        out[FI_e_bonus45] = p4 * cr.streakBonusAt(streak + 4, 0) + p5 * cr.streakBonusAt(streak + 5, 0);
        out[FI_p1_x_streak1] = streak >= 1 ? C.p1 : 0;
        out[FI_p1_x_streak2] = streak >= 2 ? C.p1 : 0;
        out[FI_armed_after_clear] = C.p1 * Math.max(0, C.armedLanes - 1);
        out[FI_chain_capacity] = Math.min(C.armedLanes, C.scoringOutCards, n) / 4;
        out[FI_chain_diversity] = C.armedLanes > 0 ? C.scoringRanks / C.armedLanes : 0;
      }
      if (!(disabledGroups & FEATURE_GROUP.CAPACITY)) {
        // lanes that take ANY remaining card without busting
        let flex = empties;
        for (let c = 0; c < nc; c++) {
          const code = cols[c]!;
          if (code === 0) continue;
          let anyBust = false;
          for (let r = 0; r < cr.nr && !anyBust; r++) if (deck[r]! > 0 && T.flags[code * RANK_STRIDE + r]! & F_BUST) anyBust = true;
          if (!anyBust) flex++;
        }
        out[FI_flex_lanes] = flex;
        out[FI_flex_lanes_x_n] = flex * nFrac;
        out[FI_p_stuck2] = n >= 2 ? stuckAfterNext(cols, deck, n, holds, cr) : 0;
      }
    }
    return;
  }

  // Legacy path (feature set v1 only): score now (best column) AND the following card can score.
  if (n >= 2) {
    let chain2 = 0;
    let pts2 = 0;
    const inv2 = 1 / (n - 1);
    for (let r = 0; r < cr.nr; r++) {
      const k = deck[r]!;
      if (k === 0 || bestPts[r]! <= 0) continue;
      const bc = bestCol[r]!;
      for (let c = 0; c < nc; c++) scratchCols[c] = cols[c]!;
      const i1 = cols[bc]! * RANK_STRIDE + r;
      scratchCols[bc] = T.flags[i1]! & F_CLEARS ? 0 : T.next[i1]!;
      let w = 0;
      let wp = 0;
      for (let r2 = 0; r2 < cr.nr; r2++) {
        const k2 = r2 === r ? deck[r2]! - 1 : deck[r2]!;
        if (k2 <= 0) continue;
        let best2 = 0;
        for (let c = 0; c < nc; c++) {
          const j = scratchCols[c]! * RANK_STRIDE + r2;
          if (T.flags[j]! & F_BUST) continue;
          const p = T.points[j]!;
          if (p > best2) best2 = p;
        }
        if (best2 > 0) {
          w += k2;
          wp += k2 * best2;
        }
      }
      chain2 += k * w * inv2;
      pts2 += k * (bestPts[r]! + wp * inv2);
    }
    out[FI_p_chain2] = chain2 * invN;
    out[FI_e_points2] = pts2 * invN;
  }
}
