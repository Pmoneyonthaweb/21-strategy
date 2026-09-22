import type { GameState, Rank } from '../types/game';
import type { StrategyWeights } from '../config/strategyWeights';
import type { StackingMode, StreakRuleId } from '../config/gameRules';
import type { PolicyId, RolloutResult, SimAccumulator } from '../engine/simulator';

/** Serializable subset of rule overrides (the Lab's sensitivity / streak-research runs). */
export interface RuleOverrides {
  readonly stackingMode?: StackingMode;
  readonly streakFormula?: StreakRuleId;
}

export interface SimJob {
  readonly games: number;
  readonly seed: number;
  readonly startIndex: number;
  readonly policy: PolicyId;
  readonly depth: number;
  readonly weights: StrategyWeights;
  readonly rules?: RuleOverrides;
  /** 'optimal' = the production engine (value model + search + exact endgame); policy / depth / weights are then ignored. */
  readonly engine?: 'optimal';
}

export interface BenchJob {
  readonly decisions: number;
  readonly seed: number;
  readonly engine: 'fast' | 'expectimax';
  readonly depth: number;
  readonly budgetMs: number;
  readonly weights: StrategyWeights;
}

export type WorkerRequest =
  | { readonly type: 'sim'; readonly id: number; readonly job: SimJob; readonly progressEvery: number }
  | {
      readonly type: 'rollout';
      readonly id: number;
      readonly state: GameState;
      readonly card: Rank;
      readonly moves: readonly number[];
      readonly samples: number;
      readonly weights: StrategyWeights;
      readonly policy: PolicyId;
    }
  | { readonly type: 'bench'; readonly id: number; readonly job: BenchJob };

export interface BenchResult {
  readonly samples: number[];
}

export type WorkerResponse =
  | { readonly type: 'progress'; readonly id: number; readonly done: number }
  | { readonly type: 'sim-done'; readonly id: number; readonly acc: SimAccumulator }
  | { readonly type: 'rollout-done'; readonly id: number; readonly results: RolloutResult[] }
  | { readonly type: 'bench-done'; readonly id: number; readonly result: BenchResult }
  | { readonly type: 'error'; readonly id: number; readonly message: string };
