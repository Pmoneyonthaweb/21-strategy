/**
 * Strategy profiles = what the engine optimises.
 *
 * The search and the learned value function work in UTILITY units:
 *   V(state) = E[ utility(final score) | state ].
 * For the linear SCORE profile utility(x) = x, so maximising utility is
 * maximising expected final score. SAFE and HIGH-ROLL apply a non-linear
 * utility to the final score, which makes the value of a position depend on
 * the points already banked – those profiles therefore feed the banked score
 * into the value model (`usesBankedScore`).
 *
 * The bonus tables below are CANDIDATES that the training pipeline compares;
 * nothing here is assumed to be optimal.
 */

export type ProfileId = 'SAFE' | 'SCORE' | 'HIGH_ROLL';

export interface StrategyProfile {
  readonly id: ProfileId;
  readonly label: string;
  readonly description: string;
  /** utility(x) = x – expected final score is the objective. */
  readonly linear: boolean;
  readonly usesBankedScore: boolean;
  readonly utility: (finalScore: number) => number;
  /** Parameters (for reports / model metadata). */
  readonly params: Readonly<Record<string, number>>;
}

export function makeHighRoll(bonuses: Readonly<Record<number, number>>, label = 'HIGH-ROLL'): StrategyProfile {
  const thresholds = Object.keys(bonuses)
    .map(Number)
    .sort((a, b) => a - b);
  const params: Record<string, number> = {};
  for (const t of thresholds) params[`bonus${t}`] = bonuses[t]!;
  return {
    id: 'HIGH_ROLL',
    label,
    description: `Expected score plus bonuses for clearing ${thresholds.map((t) => `${t / 1000}k`).join(' / ')}`,
    linear: false,
    usesBankedScore: true,
    utility: (x) => {
      let u = x;
      for (const t of thresholds) if (x >= t) u += bonuses[t]!;
      return u;
    },
    params,
  };
}

export function makeSafe(floor: number, penaltyPerPoint: number, label = 'SAFE'): StrategyProfile {
  return {
    id: 'SAFE',
    label,
    description: `Expected score minus ${penaltyPerPoint}× every point below ${floor} (lower-tail / CVaR-style penalty)`,
    linear: false,
    usesBankedScore: true,
    utility: (x) => x - penaltyPerPoint * Math.max(0, floor - x),
    params: { floor, penaltyPerPoint },
  };
}

export const SCORE_PROFILE: StrategyProfile = {
  id: 'SCORE',
  label: 'SCORE',
  description: 'Maximise expected final score',
  linear: true,
  usesBankedScore: false,
  utility: (x) => x,
  params: {},
};

/** Candidate objectives evaluated by the training pipeline (`npm run train -- --profile …`). */
export const PROFILE_CANDIDATES: Readonly<Record<string, StrategyProfile>> = {
  SCORE: SCORE_PROFILE,
  SAFE_A: makeSafe(6500, 1.0, 'SAFE-A (floor 6.5k ×1)'),
  SAFE_B: makeSafe(7000, 2.0, 'SAFE-B (floor 7k ×2)'),
  HIGH_ROLL_A: makeHighRoll({ 9000: 1500, 10000: 2500, 12000: 4000 }, 'HIGH-ROLL-A'),
  HIGH_ROLL_B: makeHighRoll({ 8000: 1000, 9000: 3000, 10000: 5000 }, 'HIGH-ROLL-B'),
  HIGH_ROLL_C: makeHighRoll({ 9000: 6000 }, 'HIGH-ROLL-C (P≥9k)'),
  // Streak-era profiles: ON A ROLL / ON FIRE bonuses lift typical scores by ~1,000, so the floor and
  // the milestone thresholds move up with them.
  SAFE_C: makeSafe(7500, 2.0, 'SAFE-C (floor 7.5k ×2)'),
  HIGH_ROLL_D: makeHighRoll({ 9000: 1000, 10000: 3000, 11000: 5000 }, 'HIGH-ROLL-D'),
};

export function profileByName(name: string): StrategyProfile {
  const p = PROFILE_CANDIDATES[name.toUpperCase()];
  if (!p) throw new Error(`Unknown profile "${name}" (${Object.keys(PROFILE_CANDIDATES).join(', ')})`);
  return p;
}
