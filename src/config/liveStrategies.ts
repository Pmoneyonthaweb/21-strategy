/**
 * Which strategy powers each live mode, and the simulated score distribution
 * each mode is expected to produce (for the real-results comparison view).
 *
 * The default mode is only changed here after a candidate has beaten the
 * incumbent on IDENTICAL unseen decks with statistical significance
 * (see sim-results/ and the README optimisation report).
 */
import type { ValueModelData } from '../engine/valueModel';
import { STRATEGY_MODELS } from '../strategies/index';

export type StrategyMode = 'CLASSIC' | 'SAFE' | 'SCORE' | 'HIGH_ROLL';

export interface SimDistribution {
  readonly set: string;
  readonly games: number;
  readonly mean: number;
  readonly sd: number;
  readonly median: number;
  readonly p10: number;
  readonly p25: number;
  readonly p75: number;
  readonly p90: number;
  readonly atLeast8k: number;
  readonly atLeast9k: number;
  readonly atLeast10k: number;
  readonly perfectRate: number;
}

export interface LiveStrategy {
  readonly mode: StrategyMode;
  readonly label: string;
  readonly description: string;
  /** null = the V1 expectimax engine. */
  readonly modelName: string | null;
  /** Live search time budget (ms). */
  readonly timeBudgetMs: number;
  /** Expected distribution on untouched TEST decks (null until measured). */
  readonly sim: SimDistribution | null;
}

/** V1 Expectimax d2 – baseline-v1-expectimax-d2-live.json (100,000 TEST decks). */
const CLASSIC_SIM: SimDistribution = {
  set: 'TEST 0–99,999',
  games: 100_000,
  mean: 7174.6,
  sd: 904.2,
  median: 7400,
  p10: 5800,
  p25: 6800,
  p75: 7800,
  p90: 8000,
  atLeast8k: 0.1559,
  atLeast9k: 0,
  atLeast10k: 0,
  perfectRate: 0.7778,
};

export const LIVE_STRATEGIES: Readonly<Record<StrategyMode, LiveStrategy>> = {
  CLASSIC: {
    mode: 'CLASSIC',
    label: 'Classic',
    description: 'V1 hand-tuned evaluation + Expectimax depth 2 (35 ms cap)',
    modelName: null,
    timeBudgetMs: 35,
    sim: CLASSIC_SIM,
  },
  SCORE: {
    mode: 'SCORE',
    label: 'SCORE',
    description: 'Learned value function + adaptive search; maximises expected final score',
    modelName: 'score-v2',
    timeBudgetMs: 40,
    /** score-v2-search8k-100k.json: +163.8 ± 6.2 points/game vs Classic on the same 100,000 TEST decks. */
    sim: {
      set: 'TEST 0–99,999',
      games: 100_000,
      mean: 7338.4,
      sd: 846.5,
      median: 7600,
      p10: 6200,
      p25: 6800,
      p75: 8000,
      p90: 8200,
      atLeast8k: 0.287,
      atLeast9k: 0,
      atLeast10k: 0,
      perfectRate: 0.7389,
    },
  },
  SAFE: {
    mode: 'SAFE',
    label: 'SAFE',
    description: 'Learned value function trained on utility = score − 2 × every point below 7,000 (lower-tail penalty); consistency first',
    modelName: 'safe-b-v1',
    timeBudgetMs: 40,
    /** safe-b-v1-search8k-100k.json: +124.6 vs Classic but −39.2 ± 5.2 vs SCORE on the same 100,000 TEST decks. */
    sim: {
      set: 'TEST 0–99,999',
      games: 100_000,
      mean: 7299.2,
      sd: 858.3,
      median: 7600,
      p10: 6200,
      p25: 6600,
      p75: 8000,
      p90: 8200,
      atLeast8k: 0.2745,
      atLeast9k: 0,
      atLeast10k: 0,
      perfectRate: 0.72,
    },
  },
  HIGH_ROLL: {
    mode: 'HIGH_ROLL',
    label: 'HIGH-ROLL',
    description: 'Learned value function trained on utility = score + 1,000 at 8k, +3,000 at 9k, +5,000 at 10k; accepts variance',
    modelName: 'highroll-b-v1',
    timeBudgetMs: 40,
    /** highroll-b-v1-search8k-100k.json: +157.2 vs Classic, −6.6 ± 5.1 vs SCORE on the same 100,000 TEST decks. */
    sim: {
      set: 'TEST 0–99,999',
      games: 100_000,
      mean: 7331.7,
      sd: 854.7,
      median: 7600,
      p10: 6200,
      p25: 6800,
      p75: 8000,
      p90: 8200,
      atLeast8k: 0.2836,
      atLeast9k: 0,
      atLeast10k: 0,
      perfectRate: 0.7556,
    },
  },
};

/**
 * The recommended default mode. Changed from CLASSIC to SCORE on 2026-09-20 after
 * score-v2 + search beat Classic by +163.8 points/game (95 % CI +157.7…+170.0,
 * wins 53.6 % / losses 33.0 %) on 100,000 paired, untouched TEST decks.
 */
export const DEFAULT_STRATEGY_MODE: StrategyMode = 'SCORE';

export function liveModelFor(mode: StrategyMode): ValueModelData | null {
  const name = LIVE_STRATEGIES[mode].modelName;
  if (!name) return null;
  return STRATEGY_MODELS[name] ?? null;
}

/** Modes that actually have a trained model behind them in this build. */
export function availableModes(): StrategyMode[] {
  return (Object.keys(LIVE_STRATEGIES) as StrategyMode[]).filter((m) => m === 'CLASSIC' || liveModelFor(m) !== null);
}
