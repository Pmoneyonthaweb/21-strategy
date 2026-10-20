/**
 * THE 21 Blitz preset of the Optimal engine ("Optimal 8 for 21 Blitz"). One place for: the search configurations the
 * preset runs with, the value model it evaluates leaves with (and whether that model was trained under the Blitz
 * rules), and the time model the planner assumes for Undo / peek decisions.
 *
 * Decision procedure = Optimal 8's: safety filter at the root, inside the tree and in the exact endgame solver (a bust
 * is only ever played when every legal action busts), look-ahead search over a learned value estimate, exact solver for
 * the last cards. Differences from the Triumph preset, all deliberate:
 *  - no 9,000-target objective in the endgame (Triumph-specific product goal; Blitz maximises the expected final
 *    displayed score – base + terminal awards + time – see docs/blitz/DESIGN.md §2.8);
 *  - no Holds (BLITZ_RULES.maxHolds = 0 – enumerateMoves never lists one);
 *  - a known next card and a one-step Undo are planning inputs (engine/blitzPlanning.ts).
 */
import { OPTIMAL_LIVE_SEARCH, OPTIMAL_SIM_SEARCH, OPTIMAL_WORKER_SEARCH, type SearchConfig } from '../engine/strategyEngineV2';
import type { ValueModelData } from '../engine/valueModel';
import { MODEL as TRIUMPH_PRODUCTION_MODEL } from '../strategies/generated/streak-full-v2';
import { BLITZ_EXTENSION } from './blitzRules';

/** Simulation / benchmark search (deterministic node budgets). */
export const BLITZ_SIM_SEARCH: SearchConfig = { ...OPTIMAL_SIM_SEARCH, endgameTarget: undefined };
/** Live input path (clock-bounded). */
export const BLITZ_LIVE_SEARCH: SearchConfig = { ...OPTIMAL_LIVE_SEARCH, endgameTarget: undefined };
/** Background pre-search worker. */
export const BLITZ_WORKER_SEARCH: SearchConfig = { ...OPTIMAL_WORKER_SEARCH, endgameTarget: undefined };

export interface BlitzEvaluator {
  readonly model: ValueModelData;
  /** 'trained': fitted under BLITZ_RULES; 'fallback': the Triumph production model, evaluating Blitz leaves (labelled). */
  readonly status: 'trained' | 'fallback';
  readonly note: string;
}

/**
 * The leaf evaluator of the Blitz preset: the Triumph production model, as a clearly labelled FALLBACK. Its features
 * are rules-agnostic (lane shapes, remaining counts, streak, busts) but its weights were fitted to Triumph's awards
 * (2-card 21 = 500 … perfect 1,000 on no busts), so Blitz leaf values are approximate. The exact endgame solver and
 * every immediate reward in the tree use the Blitz rules exactly regardless.
 *
 * MEASURED 2026-10-04: a model trained under the Blitz rules by the existing pipeline (`blitz-lin-v1`, 3,000 TRAIN
 * games, 32 V1-heuristic rollouts per state, hold-out R² 0.76; src/strategies/generated/blitz-lin-v1.ts) did NOT beat
 * this fallback inside the full search – base arm, 400 identical dev decks (600,000–600,399): displayed 9,083 vs
 * 9,193, paired −110 ± 152 (95 %), 158 wins / 185 losses (sim-results/blitz/dev-400-blitz-lin-v1-base.json). It is
 * kept in the registry (benchmark `--model blitz-lin-v1`) and not promoted. A better Blitz model needs targets from the
 * search policy itself (the phase-5 pipeline, training-data/), not one V1-rollout iteration.
 */
export function blitzEvaluator(): BlitzEvaluator {
  return {
    model: TRIUMPH_PRODUCTION_MODEL,
    status: 'fallback',
    note: `fallback: Triumph production model "${TRIUMPH_PRODUCTION_MODEL.name}" (features rules-agnostic, weights fitted under Triumph awards); the Blitz-trained blitz-lin-v1 measured −110 ± 152 against it on 400 paired dev decks and was not promoted`,
  };
}

/**
 * TIME MODEL (ASSUMED – not measured on the real client; see docs/blitz/DESIGN.md §2.7 and BLITZ_CALIBRATION_CHECKLIST
 * 'time-formula'). Seconds the planner charges for actions; the game clock itself is the rules' 180 s at 10 pts/s.
 */
export interface BlitzTimeModel {
  readonly limitSec: number;
  readonly pointsPerSecond: number;
  /** Think + enter + place one card. */
  readonly secondsPerCard: number;
  /** Tap Undo. */
  readonly secondsPerUndo: number;
  /** Place the undone card again. */
  readonly secondsPerReplace: number;
  readonly evidence: 'ASSUMED';
}

export const BLITZ_TIME_MODEL: BlitzTimeModel = {
  limitSec: BLITZ_EXTENSION.time.limitSec,
  pointsPerSecond: BLITZ_EXTENSION.time.pointsPerSecond,
  secondsPerCard: 2.0,
  secondsPerUndo: 0.5,
  secondsPerReplace: 0.8,
  evidence: 'ASSUMED',
};

/** Points one undo + re-place costs under the time model (the price of changing a provisional placement). */
export function undoReplaceCostPoints(t: BlitzTimeModel = BLITZ_TIME_MODEL): number {
  return (t.secondsPerUndo + t.secondsPerReplace) * t.pointsPerSecond;
}

/**
 * LIVE UNDO-RECOVERY BUDGET (input path, 2026-10-12). When every placement of a card busts, the app evaluates undoing the
 * previous card under ONE budget shared by every alternative and every nested search / exact solve: a total wall-clock
 * deadline, a hard cap on search nodes and a cap on newly expanded exact-solver states. When the evaluation cannot
 * finish inside it, no recovery is offered and the base recommendation (the legal forced bust) stands. Before this the
 * planner ran with infinite budgets on the input path (product-audit/report/02-undo-results.md §6).
 */
export interface BlitzRecoveryBudget {
  /** Total computation deadline for one recovery evaluation, in ms. */
  readonly deadlineMs: number;
  /** Total search nodes across all alternatives and nested searches. */
  readonly nodes: number;
  /** Total newly expanded exact-solver states across all alternatives and nested solves. */
  readonly states: number;
}

export const BLITZ_RECOVERY_BUDGET: BlitzRecoveryBudget = { deadlineMs: 50, nodes: 8_000, states: 40_000 };

export interface BlitzEngine {
  readonly id: string;
  readonly label: string;
  readonly timeBudgetMs: number;
  readonly description: string;
}

export const BLITZ_ENGINE: BlitzEngine = {
  id: 'blitz-optimal-8-v1',
  label: 'Optimal · 21 Blitz',
  timeBudgetMs: 28,
  description:
    'Optimal 8 under the 21 Blitz rules (Tether Studios / Skillz): wild black Jacks, 400 / 600 awards, consecutive-clear bonuses to 1,250, no-bust and empty-board awards, 10 points per remaining second. Never busts on purpose; when every placement busts it checks whether undoing the previous card avoids it. Can condition its advice on the next card when you have looked at it. Standalone trainer – it does not read or control the game.',
};
