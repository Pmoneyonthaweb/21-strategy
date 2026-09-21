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

/*
 * All distributions below are under the REAL scoring rules (ON A ROLL +250 / ON FIRE +500). The
 * phase-2 numbers (means around 7,300) were measured with a zero streak bonus and no longer apply.
 *
 * Live time budget: 28 ms base, × 1.75 in tactical positions (live streak, 2+ armed lanes, premium
 * candidate, ≤ 16 cards, lock danger) = 49 ms; obvious decisions stop early, close ones may use the
 * ceiling, and the last 10 cards are answered by the exact solver (pre-solved while idle).
 * Phase 4, idle desktop (`npx tsx scripts/probeSearch.ts --model streak-full-v2 --deadline 28`):
 * mean 11.2 ms · median 6.9 ms · p90 33 ms · p95 43 ms · p99 49.0 ms · max 49.1 ms per decision
 * (phase 3: mean 20.7 / median 15.7 / max 49), 99.4 % of the endgame decisions answered exactly.
 */
export const LIVE_STRATEGIES: Readonly<Record<StrategyMode, LiveStrategy>> = {
  CLASSIC: {
    mode: 'CLASSIC',
    label: 'Classic',
    description: 'V1 hand-tuned evaluation (streak-aware weights) + Expectimax depth 2 (35 ms cap)',
    modelName: null,
    timeBudgetMs: 35,
    /** Not re-measured on TEST under the real rules (validation: 8,044 with the pre-tune weights). */
    sim: null,
  },
  SCORE: {
    mode: 'SCORE',
    label: 'SCORE',
    description: 'Streak-aware learned value + search (streak bonuses inside the tree, dominated STAYs pruned, root confidence) + EXACT solver for the last 10 cards; maximises expected final score',
    modelName: 'streak-full-v2',
    timeBudgetMs: 28,
    /**
     * Phase 4 (sim-results/paired/p4-final-test-10k.json): +125.4 points/game (95 % CI +106.8 … +144.0) over the
     * phase-3 SCORE engine on the same 10,000 TEST decks, which itself was +389.6 over the engine before it.
     */
    sim: {
      set: 'TEST 0–9,999',
      games: 10_000,
      mean: 8707.8,
      sd: 1182.0,
      median: 8850,
      p10: 7200,
      p25: 8000,
      p75: 9500,
      p90: 10050,
      atLeast8k: 0.754,
      atLeast9k: 0.468,
      atLeast10k: 0.119,
      perfectRate: 0.753,
    },
  },
  SAFE: {
    mode: 'SAFE',
    label: 'SAFE',
    description: 'Learned value trained on utility = score − 2 × every point below 7,500 (lower-tail penalty); consistency first',
    modelName: 'safe-c-v1',
    timeBudgetMs: 28,
    /** sim-results/paired/modes-test-2k.json: −168.8 ± 44 vs SCORE on the same 2,000 TEST decks, same P5/P10 – SCORE dominates it. */
    sim: {
      set: 'TEST 0–1,999',
      games: 2_000,
      mean: 8406.1,
      sd: 1070.2,
      median: 8550,
      p10: 7000,
      p25: 7750,
      p75: 9150,
      p90: 9600,
      atLeast8k: 0.695,
      atLeast9k: 0.3175,
      atLeast10k: 0.041,
      perfectRate: 0.7025,
    },
  },
  HIGH_ROLL: {
    mode: 'HIGH_ROLL',
    label: 'HIGH-ROLL',
    description: 'Learned value trained on utility = score + 1,000 at 9k, +3,000 at 10k, +5,000 at 11k; accepts variance',
    modelName: 'highroll-d-v1',
    timeBudgetMs: 28,
    /** sim-results/paired/modes-test-2k.json: −9.8 ± 37 vs SCORE on the same 2,000 TEST decks (not significant), no upper-tail gain. */
    sim: {
      set: 'TEST 0–1,999',
      games: 2_000,
      mean: 8565.2,
      sd: 1172.6,
      median: 8700,
      p10: 7000,
      p25: 7900,
      p75: 9350,
      p90: 9900,
      atLeast8k: 0.7345,
      atLeast9k: 0.408,
      atLeast10k: 0.0895,
      perfectRate: 0.7335,
    },
  },
};

/**
 * The recommended default mode. SCORE became the default on 2026-09-20 (phase 2); the same day its
 * engine was replaced by the streak-aware one after it beat the previous SCORE engine by +389.6
 * points/game (95 % CI +366…+413, wins 64.6 % / losses 32.3 %) on 10,000 paired, untouched TEST decks.
 * Phase 4 (2026-09-21) added +125.4 (95 % CI +107…+144) on the same decks; a DYNAMIC mode that switches
 * experts by game state was tested and rejected (7 of 8 variants significantly worse than SCORE alone).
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
