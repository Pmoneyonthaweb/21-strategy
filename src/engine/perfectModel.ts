/**
 * Calibrated estimate of P(the rest of the deck is completed WITHOUT losing the Perfect bonus | state).
 *
 * A logistic model per cards-remaining phase over the value model's feature vector (deck composition,
 * lives, STAYs, board flexibility, dangerous ranks, capacity two cards ahead …), fitted on TRAIN games of
 * the deployed engine and checked on unseen VALIDATION games: in the bucket "predicted 75 %", 74 % of the
 * games really ended Perfect (expected calibration error ≈ 1.2 pp – scripts/perfectCalibration.ts).
 *
 * It is INFORMATION for the player and a state variable for experiments. It is not part of the move
 * choice: the search already carries the bonus inside its values, and no benchmark showed a gain from
 * adding it again.
 */
import { PERFECT_MODEL } from '../strategies/generated/perfectModel';
import type { CompactRules, CompactState } from './compactGame';
import { extractFeatures, NF, phaseOf } from './features';

const feat = new Float64Array(NF);

/**
 * P(no FURTHER bust from this chance node to the end of the deck), from the same calibrated model applied to
 * the board as if no life had been lost yet: the hazard of busting depends on the board, the remaining cards
 * and the STAYs, not on how many busts already happened. Used by the safety-first search as its leaf estimate
 * of future bust risk. `feat` must already hold the features of the state (NF of them); the busts block is
 * overridden here. Returns 1 when the model does not match this build.
 */
export function noFurtherBustProbabilityFromFeatures(features: Float64Array, n: number): number {
  if (n <= 0) return 1;
  if (PERFECT_MODEL.featureCount !== NF) return 1;
  const off = phaseOf(n) * NF;
  const w = PERFECT_MODEL.weights;
  let a = 0;
  for (let f = 0; f < NF; f++) a += w[off + f]! * features[f]!;
  // features 3–8 are the busts block (busts0/1/2 and their × cards-remaining terms): evaluate as busts = 0
  const nFrac = features[1]!;
  a += w[off + 3]! * (1 - features[3]!) - w[off + 4]! * features[4]! - w[off + 5]! * features[5]!;
  a += w[off + 6]! * (nFrac - features[6]!) - w[off + 7]! * features[7]! - w[off + 8]! * features[8]!;
  return 1 / (1 + Math.exp(-a));
}

/** 0 when the bonus is already lost; null when the stored model does not match this build's feature set. */
export function perfectProbability(s: CompactState, cr: CompactRules): number | null {
  if (s.busts > 0 || (cr.perfectRequiresNoHolds && s.holdsUsed > 0)) return 0;
  if (s.n <= 0) return 1;
  if (PERFECT_MODEL.featureCount !== NF) return null;
  extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, false, cr, feat);
  const off = phaseOf(s.n) * NF;
  const w = PERFECT_MODEL.weights;
  let a = 0;
  for (let f = 0; f < NF; f++) a += w[off + f]! * feat[f]!;
  return 1 / (1 + Math.exp(-a));
}
