/**
 * Deck-aware setup tie-break (research candidate S1).
 *
 * Within the search's own confidence band, compare the immediate reward plus
 * the whole board's setup potential after each action. The potential is built
 * from the real remaining counts and the verified clear rules:
 *
 *   expected target points (base 21 / five-card-21 points, weighted by exact
 *   without-replacement path probability) + half the fallback clear value +
 *   a small bonus for distinct finishing ranks and immediate target lanes +
 *   a small penalty for dead lanes.
 *
 * It never sees the shuffled suffix, never relaxes the no-avoidable-bust
 * filter, and never replaces a search choice that is more than `epsilon`
 * points ahead. This is a heuristic, not a probability of the full board
 * because lanes compete for the same cards.
 */
import {
  compactApply,
  copyCompact,
  createCompactState,
  STEP,
  type CompactRules,
  type CompactState,
} from '../../src/engine/compactGame';
import { F_BUST } from '../../src/engine/columnTable';
import { boardSetups } from './setupPaths';

export function setupPotential(s: CompactState): number {
  const b = boardSetups(s.cols, s.deck, undefined, 2);
  let points = 0;
  for (const c of b.columns) {
    points += c.expectedTargetPoints + 0.5 * c.fallbackProbability * 800;
  }
  return points + 25 * b.flexibility + 100 * (b.five21Ready + b.regular21Ready) - 50 * b.deadLanes;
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

export interface SetupPick {
  readonly index: number;
  readonly score: number;
  readonly baseScore: number;
}

/**
 * Pick the highest `reward + setupPotential` among actions within `epsilon`
 * of the base search value. Busting actions are never selected by this rule;
 * if every alternative busts, the base move is returned.
 */
export function setupFlexPick(
  s: CompactState,
  r: number,
  moves: ArrayLike<number>,
  values: ArrayLike<number>,
  base: number,
  epsilon: number,
  cr: CompactRules,
): SetupPick {
  const baseValue = values[base]!;
  const baseAfter = afterMove(s, r, moves[base]!, cr);
  const baseScore = baseAfter.reward + setupPotential(baseAfter.state);
  let best = base;
  let bestScore = baseScore;
  for (let i = 0; i < moves.length; i++) {
    if (i === base) continue;
    if (baseValue - values[i]! > epsilon) continue;
    const after = afterMove(s, r, moves[i]!, cr);
    if (after.flags & F_BUST) continue;
    const score = after.reward + setupPotential(after.state);
    if (score > bestScore + 1e-9) {
      best = i;
      bestScore = score;
    }
  }
  return { index: best, score: bestScore, baseScore };
}
