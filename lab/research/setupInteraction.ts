/**
 * Setup × streak × Hold interaction (research candidate family `setup-streak`).
 *
 * Motivated by the discovery diagnosis: the plain setup tie-break values the
 * post-action board, but it treats a scoring card, the current streak and the
 * remaining Holds as if they were independent of that board. They are not:
 *
 *   - a scoring card both banks points and extends the streak multiplier, so
 *     its value rises with the streak it is protecting;
 *   - a saved Hold is only worth something when the board is actually exposed
 *     (low cover), because on a board where every rank still has a safe landing
 *     the reset has no job;
 *   - clogged lanes are the state the Hold exists to repair, so their cost
 *     belongs in the same score.
 *
 * The feature is a reranker inside the search's existing confidence band:
 *
 *   score = reward + setupPotential(after)
 *         + scoredBoost × min(1, streak/4) × [the card scores]
 *         + holdValue × holdsAfter × (1 − cover(after))
 *         − clogPenalty × cloggedLanes(after)
 *
 * It never selects a busting action, never sees the deck suffix, and only
 * compares actions the unchanged search already considers within `epsilon`.
 * With all weights zero it reduces exactly to `setup-flex`.
 */
import {
  compactApply,
  copyCompact,
  createCompactState,
  STEP,
  type CompactRules,
  type CompactState,
} from '../../src/engine/compactGame';
import { F_BUST, F_SCORED, NUM_RANKS } from '../../src/engine/columnTable';
import { cloggedLanes } from './lanes';
import { setupPotential } from './setupFlex';

export interface SetupInteractionWeights {
  readonly epsilon: number;
  /** Points added for a scoring action, scaled by streak pressure (0–1). */
  readonly scoredBoost: number;
  /** Points per saved Hold, scaled by the post-action board's exposure. */
  readonly holdValue: number;
  /** Points subtracted per clogged lane (3+ cards, hard total 17+). */
  readonly clogPenalty: number;
}

interface After {
  readonly state: CompactState;
  readonly reward: number;
  readonly flags: number;
}

function afterMove(s: CompactState, r: number, move: number, cr: CompactRules): After {
  const work = createCompactState(s.cols.length);
  copyCompact(s, work);
  const reward = compactApply(work, r, (move >> 3) - 1, move & 7, cr);
  return { state: work, reward, flags: STEP.flags };
}

/** Share of remaining copies that have a safe landing somewhere on the board. */
export function boardCover(s: CompactState, cr: CompactRules): number {
  const T = cr.table;
  let safeCopies = 0;
  let total = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const copies = s.deck[r]!;
    if (!copies) continue;
    total += copies;
    let safe = false;
    for (let c = 0; c < s.cols.length && !safe; c++) {
      if (!(T.flags[s.cols[c]! * NUM_RANKS + r]! & F_BUST)) safe = true;
    }
    if (!safe && s.holds > 0 && s.cols.some((code) => code !== 0)) safe = true;
    if (safe) safeCopies += copies;
  }
  return total === 0 ? 1 : safeCopies / total;
}

function interactionScore(after: After, streakBefore: number, cr: CompactRules, w: SetupInteractionWeights): number {
  const scored = (after.flags & F_SCORED) !== 0;
  const pressure = Math.min(1, streakBefore / 4);
  const cover = boardCover(after.state, cr);
  return (
    after.reward +
    setupPotential(after.state) +
    (scored ? w.scoredBoost * pressure : 0) +
    w.holdValue * after.state.holds * (1 - cover) -
    w.clogPenalty * cloggedLanes(after.state.cols)
  );
}

export interface InteractionPick {
  readonly index: number;
  readonly score: number;
  readonly baseScore: number;
}

export function setupInteractionPick(
  s: CompactState,
  r: number,
  moves: ArrayLike<number>,
  values: ArrayLike<number>,
  base: number,
  cr: CompactRules,
  weights: SetupInteractionWeights,
): InteractionPick {
  const baseValue = values[base]!;
  const baseAfter = afterMove(s, r, moves[base]!, cr);
  const baseScore = interactionScore(baseAfter, s.streak, cr, weights);
  let best = base;
  let bestScore = baseScore;
  for (let i = 0; i < moves.length; i++) {
    if (i === base) continue;
    if (baseValue - values[i]! > weights.epsilon) continue;
    const after = afterMove(s, r, moves[i]!, cr);
    if (after.flags & F_BUST) continue;
    const score = interactionScore(after, s.streak, cr, weights);
    if (score > bestScore + 1e-9) {
      best = i;
      bestScore = score;
    }
  }
  return { index: best, score: bestScore, baseScore };
}
