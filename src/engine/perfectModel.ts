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
