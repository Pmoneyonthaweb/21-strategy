/**
 * Tunable strategy parameters – ONE table shared by the CLI tuner
 * (scripts/tune.ts) and the in-app Simulation Lab, so both mutate weights on
 * the right scale and inside the right bounds (fractions stay in [0, 1], costs
 * stay ≤ 0, …).
 */
import { cloneWeights, type StrategyWeights } from '../config/strategyWeights';

export interface TunableParam {
  readonly key: keyof StrategyWeights;
  /** Index for array-valued weights (totalHard / totalSoft). */
  readonly index?: number;
  /** Typical mutation step, in the parameter's own units. */
  readonly step: number;
  readonly min?: number;
  readonly max?: number;
}

const SCALARS: readonly TunableParam[] = [
  { key: 'bust', step: 800, max: 0 },
  { key: 'losePerfectRun', step: 2000, max: 0 },
  { key: 'gameOverPerCard', step: 60, max: 0 },
  { key: 'deliberateBust', step: 800, max: 0 },
  { key: 'holdReserve', step: 400, min: 0 },
  { key: 'lastHoldExtra', step: 300, min: 0 },
  { key: 'holdReserveMinFraction', step: 0.1, min: 0, max: 1 },
  { key: 'emptyColumn', step: 100 },
  { key: 'loneAce', step: 100 },
  { key: 'pairOfSevens', step: 150 },
  { key: 'singleSeven', step: 40 },
  { key: 'fourCardPotential', step: 150 },
  { key: 'threeCardPotential', step: 120 },
  { key: 'columnScoreReadiness', step: 0.1, min: 0, max: 1 },
  { key: 'nextBestScore', step: 0.1, min: 0, max: 1 },
  { key: 'stuckWithHold', step: 0.5, min: 0 },
  { key: 'stuckNoHold', step: 0.5, min: 0 },
  { key: 'fragile', step: 150 },
  { key: 'safeBreadth', step: 100 },
  { key: 'streakBonusAhead', step: 0.25, min: 0, max: 3 },
  { key: 'chainPoints23', step: 0.1, min: 0, max: 1.5 },
  { key: 'armedLane', step: 40 },
  { key: 'deadLane', step: 40, max: 0 },
];

const ARRAYS: readonly TunableParam[] = [
  ...Array.from({ length: 19 }, (_, i): TunableParam => ({ key: 'totalHard', index: i + 2, step: 80 })), // totals 2..20
  ...Array.from({ length: 10 }, (_, i): TunableParam => ({ key: 'totalSoft', index: i + 11, step: 80 })), // soft 11..20
];

export const TUNABLE_PARAMS: readonly TunableParam[] = [...SCALARS, ...ARRAYS];

export function paramLabel(p: TunableParam): string {
  return p.index !== undefined ? `${p.key}[${p.index}]` : p.key;
}

export function getParam(w: StrategyWeights, p: TunableParam): number {
  const v = w[p.key];
  return Array.isArray(v) ? v[p.index!]! : (v as number);
}

/** Returns a new weight set with `p` set to `value` (clamped to its bounds, rounded to 3 decimals). */
export function setParam(w: StrategyWeights, p: TunableParam, value: number): StrategyWeights {
  const c = cloneWeights(w);
  let v = value;
  if (p.min !== undefined) v = Math.max(p.min, v);
  if (p.max !== undefined) v = Math.min(p.max, v);
  v = Math.round(v * 1000) / 1000;
  const rec = c as unknown as Record<string, number | number[]>;
  if (p.index !== undefined) (rec[p.key] as number[])[p.index] = v;
  else rec[p.key] = v;
  return c;
}

/** Randomly perturb `count` parameters by 0.5–2 steps each (used by the Lab's auto-tune). */
export function mutateWeights(w: StrategyWeights, rng: () => number, count = 3): { weights: StrategyWeights; changes: string[] } {
  let out = cloneWeights(w);
  const changes: string[] = [];
  for (let i = 0; i < count; i++) {
    const p = TUNABLE_PARAMS[Math.floor(rng() * TUNABLE_PARAMS.length)]!;
    const before = getParam(out, p);
    const delta = (rng() < 0.5 ? -1 : 1) * p.step * (0.5 + rng() * 1.5);
    out = setParam(out, p, before + delta);
    const after = getParam(out, p);
    if (after !== before) changes.push(`${paramLabel(p)} ${before} → ${after}`);
  }
  return { weights: out, changes };
}
