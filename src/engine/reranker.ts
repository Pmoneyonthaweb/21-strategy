/**
 * PHASE 15 RESEARCH – ROLLOUT-LABELLED ROOT RE-RANKER (line 1).
 *
 * Phase 14 found that the one instrument that exposes real errors of the value model is the PAIRED CAUSAL ROLLOUT: play the
 * same sampled continuations from the positions two root moves leave behind and compare the final scores. This module is
 * the engine side of a model fitted to such labels (scripts/labelPositions.ts → scripts/fitReranker.ts →
 * src/strategies/generated/reranker-v1.ts): a small linear function φ(position after the move, context) · w that predicts
 * the rollout advantage of a root move, and a re-ranking of the root decision among the near-tied moves:
 *
 *     choose  argmax_i  value_i + λ · (w · φ_i)     over the non-busting root moves within `maxGap` of the best value,
 *
 * only with ≥ RERANK_MIN_CARDS_TO_COME (13) cards still to come after the card – never inside the 12-card exact window, whose
 * solver values are exact – and applied in ONE place, SearchV2.pickBest, exactly where the phase-14 lane rules hook in, so
 * the simulation (chooseForSimulation), the background pre-search consumer and the live input path (recommendMoveV2) decide
 * identically. Mechanically the candidates are RE-VALUED relative to production's pick (`rerankValues`) and production's own
 * pick rule – argmax, then the safety tie-break within tieEpsilon – runs again on the adjusted values; with
 * `SearchConfig.rerank` undefined, λ = 0 or all-zero weights the decision is production's, bit for bit.
 *
 * FEATURES (≤ 40, all cheap: the column table, the remaining-deck counts and one compactApply per candidate). Lane terms are
 * sums over the four lanes AFTER the move (lanes are exchangeable, so no per-lane slots); board terms are the deck after the
 * card; move terms are what the move does now. Pure context terms (cards to come, densities, busts) are identical for every
 * candidate of one decision and cancel in the pairwise fit – they are here for the interactions and for documentation.
 *
 * RESULT (2026-09-28, sim-results/opponent/p15-rerank-fit.txt / .json): fitted on TRAIN decks 200,000–200,099, judged on the
 * held-out decks 200,100–200,159 – a NULL. The prediction does correlate with the rollout difference a little beyond the
 * search's value gap (partial r ≈ 0.11), but no λ of 0.25 / 0.5 / 1 / 2 gains on production (best +1.0 ± 1.3 points per close
 * decision). The weights in reranker-v1.ts are marked "not recommended"; the knob stays opt-in research, never shipped.
 */
import { F_BUST, F_CLEARS, F_T5, F_T521, NUM_RANKS } from './columnTable';
import { compactApply, copyCompact, createCompactState, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from './compactGame';

/** Cards that must still be to come AFTER the current card for the re-ranker to act (the exact window ends at 12). */
export const RERANK_MIN_CARDS_TO_COME = 13;
const TEN = NUM_RANKS - 1;

export const RERANK_FEATURE_NAMES: readonly string[] = [
  // lane shape after the move (counts over the four lanes)
  'empties', // 0  empty lanes
  'cols1', // 1  lanes with 1 card
  'cols2', // 2  lanes with 2 cards
  'cols3', // 3  lanes with 3 cards
  'cols4', // 4  lanes with 4 cards
  'fourLow', // 5  4-card lanes with hard total ≤ 12 (clear on ≥ 9 of 10 ranks)
  'fourMid', // 6  4-card lanes with hard total 13–18
  'fourHigh', // 7  4-card lanes with hard total ≥ 19
  'threeLow', // 8  3-card lanes with hard total ≤ 8 (one low card from a flexible finisher)
  'seeds', // 9  2-card lanes with hard total ≤ 8 and no Ace
  'tenCatchers', // 10 lanes that score on a ten: hard 11 without a usable Ace, or a lone Ace
  'tenRedundancy', // 11 max(0, tenCatchers − 1)
  'tenCatchers_x_tens', // 12 tenCatchers × tens density
  'softLanes', // 13 lanes with a usable soft Ace
  'loneAce', // 14 lanes holding exactly one card, an Ace
  'sumPScore', // 15 Σ lanes P(next card scores the lane)
  'maxPScore', // 16 max over lanes of that
  'sumPBust', // 17 Σ lanes P(next card busts the lane)
  'maxPBust', // 18 max over lanes of that
  'deadLanes', // 19 non-empty lanes with hard total ≥ 12 and no scoring out
  'stuckish', // 20 lanes with 2–3 cards and hard total 15–17 (a ten busts them, few outs)
  // board after the move
  'pStuck', // 21 P(next card has no safe lane)
  'pScoreAny', // 22 P(next card scores somewhere)
  'scoringRanks', // 23 distinct ranks that score somewhere / 10
  'eBestPoints', // 24 E[best immediate points of the next card, streak bonus included] / 1000
  'nFrac', // 25 cards to come / 52
  'tensDensity', // 26 tens left / cards to come
  'lowDensity', // 27 A–6 left / cards to come
  'streakAfter', // 28 min(streak after the move, 4) / 4
  'streakPos', // 29 streak after the move > 0
  'holdsLeft', // 30 STAYs left / 2
  'busts', // 31 busts used
  // the move itself
  'scoresNow', // 32 the move scores
  'pointsNow', // 33 points it scores now (streak bonus included) / 1000
  'cashesFive', // 34 the move cashes a five-card hand (800 or 1,000)
  'usesHold', // 35 the move spends a STAY
  'gapToBest', // 36 (best root value − this move's root value) / 1000
  // interactions
  'sumPScore_x_n', // 37 sumPScore × nFrac
  'fourLow_x_lowDensity', // 38 fourLow × lowDensity
  'pScoreAny_x_streakPos', // 39 pScoreAny × streakPos
];
export const RERANK_NF = RERANK_FEATURE_NAMES.length;

export interface RerankConfig {
  /** Weight of the predicted rollout advantage against the search value. */
  readonly lambda: number;
  /** Only root moves within this many points of the best root value take part. */
  readonly maxGap: number;
}

export interface RerankModel {
  readonly name: string;
  readonly features: readonly string[];
  readonly weights: readonly number[];
}

/** Parses "<lambda>[:<gap>]" (gap default RERANK_DEFAULT_GAP); throws on anything it does not understand. */
export const RERANK_DEFAULT_GAP = 200;
export function parseRerank(spec: string | undefined): RerankConfig | null {
  if (spec === undefined || spec === '') return null;
  const colon = spec.indexOf(':');
  const l = colon >= 0 ? spec.slice(0, colon) : spec;
  const g = colon >= 0 ? spec.slice(colon + 1) : undefined;
  if (!/^\d+(\.\d+)?$/.test(l) || !(Number(l) >= 0)) throw new Error(`Bad rerank lambda "${l}" in "${spec}" (want rerank=<lambda ≥ 0>[:<gap > 0>])`);
  let maxGap = RERANK_DEFAULT_GAP;
  if (g !== undefined) {
    if (!/^\d+(\.\d+)?$/.test(g) || !(Number(g) > 0)) throw new Error(`Bad rerank gap "${g}" in "${spec}" (want a number > 0)`);
    maxGap = Number(g);
  }
  return { lambda: Number(l), maxGap };
}

/**
 * Per-thread telemetry, touched only by a searcher with the knob on (a production searcher never calls `rerankValues`):
 * root decisions past the gate, decisions with ≥ 2 candidates, decisions whose move changed. Consumers report differences.
 */
export const RERANK_COUNTERS = { pastGate: 0, considered: 0, changed: 0 };

/** Module-level scratch; a worker thread loads its own copy of the module. */
let scratch: CompactState | null = null;
const FEAT = new Float64Array(64);

/**
 * φ for root move `m` (card `r` already removed from `s.deck`, so `s.n` = cards to come): the move is applied to a scratch
 * copy of `s` and the features of the resulting position are written to `out[0 … RERANK_NF)`. `gapToBest` = best root value
 * minus this move's root value (points). Returns `out`.
 */
export function rerankFeatures(cr: CompactRules, s: CompactState, r: number, m: number, gapToBest: number, out: Float64Array = FEAT): Float64Array {
  if (!scratch || scratch.cols.length !== s.cols.length) scratch = createCompactState(s.cols.length);
  const w = scratch;
  copyCompact(s, w);
  const hold = moveHold(m);
  compactApply(w, r, hold, moveTarget(m), cr);
  const scoresNow = STEP.scored && !STEP.bust ? 1 : 0;
  const pointsNow = STEP.bust ? 0 : STEP.points;
  const five = !STEP.bust && (STEP.flags & (F_T5 | F_T521)) !== 0 ? 1 : 0;
  const T = cr.table;
  const n = w.n;
  const deck = w.deck;
  const invN = n > 0 ? 1 / n : 0;
  out.fill(0, 0, RERANK_NF);
  let tens = 0;
  let low = 0;
  for (let r2 = 0; r2 < NUM_RANKS; r2++) {
    if (r2 === TEN) tens += deck[r2]!;
    else if (r2 <= 5) low += deck[r2]!;
  }
  const tensDensity = tens * invN;
  const lowDensity = low * invN;
  let tenCatchers = 0;
  let sumPScore = 0;
  let maxPScore = 0;
  let sumPBust = 0;
  let maxPBust = 0;
  for (let c = 0; c < w.cols.length; c++) {
    const code = w.cols[c]!;
    if (code === 0) {
      out[0]++;
      continue;
    }
    const cnt = T.count[code]!;
    const hard = T.hard[code]!;
    const soft = T.soft[code]!;
    if (cnt === 1) out[1]++;
    else if (cnt === 2) out[2]++;
    else if (cnt === 3) out[3]++;
    else if (cnt === 4) out[4]++;
    if (cnt === 4) {
      if (hard <= 12) out[5]++;
      else if (hard <= 18) out[6]++;
      else out[7]++;
    }
    if (cnt === 3 && hard <= 8) out[8]++;
    if (cnt === 2 && hard <= 8 && !T.hasAce[code]) out[9]++;
    if ((hard === 11 && soft === 0) || (cnt === 1 && T.hasAce[code])) tenCatchers++;
    if (soft) out[13]++;
    if (cnt === 1 && T.hasAce[code]) out[14]++;
    let sc = 0;
    let bu = 0;
    const base = code * NUM_RANKS;
    for (let r2 = 0; r2 < NUM_RANKS; r2++) {
      const k = deck[r2]!;
      if (k === 0) continue;
      const f = T.flags[base + r2]!;
      if (f & F_BUST) bu += k;
      else if (f & F_CLEARS) sc += k;
    }
    const pS = sc * invN;
    const pB = bu * invN;
    sumPScore += pS;
    sumPBust += pB;
    if (pS > maxPScore) maxPScore = pS;
    if (pB > maxPBust) maxPBust = pB;
    if (sc === 0 && hard >= 12) out[19]++;
    if ((cnt === 2 || cnt === 3) && hard >= 15 && hard <= 17) out[20]++;
  }
  out[10] = tenCatchers;
  out[11] = Math.max(0, tenCatchers - 1);
  out[12] = tenCatchers * tensDensity;
  out[15] = sumPScore;
  out[16] = maxPScore;
  out[17] = sumPBust;
  out[18] = maxPBust;
  // board: next-card outcomes over ranks
  let stuck = 0;
  let scoreAny = 0;
  let ranks = 0;
  let eBest = 0;
  const streakNext = w.streak + 1;
  for (let r2 = 0; r2 < NUM_RANKS; r2++) {
    const k = deck[r2]!;
    if (k === 0) continue;
    let safe = false;
    let best = 0;
    let scores = false;
    for (let c = 0; c < w.cols.length; c++) {
      const code = w.cols[c]!;
      if (code === 0) {
        safe = true;
        continue;
      }
      const i = code * NUM_RANKS + r2;
      const f = T.flags[i]!;
      if (f & F_BUST) continue;
      safe = true;
      if (f & F_CLEARS) {
        scores = true;
        const p = T.points[i]! + (cr.streakActive ? cr.streakBonusAt(streakNext, i) : 0);
        if (p > best) best = p;
      }
    }
    if (!safe) stuck += k;
    if (scores) {
      scoreAny += k;
      ranks++;
      eBest += k * best;
    }
  }
  out[21] = stuck * invN;
  out[22] = scoreAny * invN;
  out[23] = ranks / 10;
  out[24] = (eBest * invN) / 1000;
  out[25] = n / 52;
  out[26] = tensDensity;
  out[27] = lowDensity;
  out[28] = Math.min(w.streak, 4) / 4;
  out[29] = w.streak > 0 ? 1 : 0;
  out[30] = w.holds / 2;
  out[31] = w.busts;
  out[32] = scoresNow;
  out[33] = pointsNow / 1000;
  out[34] = five;
  out[35] = hold >= 0 ? 1 : 0;
  out[36] = gapToBest / 1000;
  out[37] = sumPScore * (n / 52);
  out[38] = out[5]! * lowDensity;
  out[39] = out[22]! * out[29]!;
  return out;
}

/** w · φ for one root move. */
export function rerankPrediction(model: RerankModel, cr: CompactRules, s: CompactState, r: number, m: number, gapToBest: number): number {
  const f = rerankFeatures(cr, s, r, m, gapToBest);
  const w = model.weights;
  let v = 0;
  for (let i = 0; i < RERANK_NF; i++) v += w[i]! * f[i]!;
  return v;
}

/**
 * The single entry point (from SearchV2.pickBest): given the root state (card already removed, so `s.n` = cards still to
 * come), the card, the enumerated root moves, their root values and the index production's value pick chose (`ref`, the
 * argmax after the safety tie-break), returns the ADJUSTED root values – `values` itself (the same reference) when nothing
 * applies. The caller then runs production's own pick rule (argmax, then the safety tie-break within tieEpsilon) on the
 * adjusted values, so with zero weights or λ = 0 the decision is production's by construction.
 *
 * Gate: ≥ 2 moves, ≥ RERANK_MIN_CARDS_TO_COME cards to come, a non-busting reference. Candidates: the non-busting moves within
 * `maxGap` of the best value, the reference among them. Each candidate i is re-valued RELATIVE to the reference,
 *     adjusted_i = value_i + λ · (w·φ_i − w·φ_ref),
 * i.e. the reference keeps its value and the others move by their predicted rollout advantage over it; moves outside the
 * gap (or busting) keep their raw values, so a move the search already rejected by more than the gap cannot enter the
 * decision through the adjustment of the others.
 */
export function rerankValues(cfg: RerankConfig, model: RerankModel, cr: CompactRules, s: CompactState, r: number, moves: ArrayLike<number>, values: ArrayLike<number>, ref: number): ArrayLike<number> {
  const k = moves.length;
  if (k <= 1 || s.n < RERANK_MIN_CARDS_TO_COME || cfg.lambda === 0) return values;
  RERANK_COUNTERS.pastGate++;
  const T = cr.table;
  let top = values[0]!;
  for (let i = 1; i < k; i++) if (values[i]! > top) top = values[i]!;
  const busts = (i: number): boolean => {
    const m = moves[i]!;
    const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
    return (T.flags[code * NUM_RANKS + r]! & F_BUST) !== 0;
  };
  if (busts(ref)) return values;
  let candidates = 0;
  for (let i = 0; i < k; i++) if (i === ref || (top - values[i]! <= cfg.maxGap && !busts(i))) candidates++;
  if (candidates < 2) return values;
  RERANK_COUNTERS.considered++;
  const predRef = rerankPrediction(model, cr, s, r, moves[ref]!, top - values[ref]!);
  const adjusted = new Float64Array(k);
  let changed = false;
  for (let i = 0; i < k; i++) {
    adjusted[i] = values[i]!;
    if (i === ref || top - values[i]! > cfg.maxGap || busts(i)) continue;
    const shift = cfg.lambda * (rerankPrediction(model, cr, s, r, moves[i]!, top - values[i]!) - predRef);
    if (shift !== 0) {
      adjusted[i] = values[i]! + shift;
      changed = true;
    }
  }
  // nothing moved (zero weights, identical predictions): the caller keeps production's pick without re-deciding
  return changed ? adjusted : values;
}
