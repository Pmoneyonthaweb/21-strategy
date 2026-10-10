/**
 * THE SERVER-SIDE ENGINE REGISTRY – the only place an engine id becomes code, a model and a configuration.
 * A customer-supplied id is looked up in this fixed table; it is never turned into a module or file path.
 *
 *   engine_a      A – original Optimal-8 (production model streak-full-v2, maze/docs/IDENTITIES.md)
 *   engine_b      B – maze-lin-v1c leaf model inside Optimal-8's search (the "Maze knowledge engine")
 *   engine_c      C – the experimental candidate. NOT PRESENT in this repository (no maze-lin-v2a model file,
 *                 no benchmark record): registered as UNAVAILABLE so it can neither be assigned nor requested.
 *   engine_blitz  the 21 Blitz preset of Optimal-8 (a different game; assignable through Custom plans only)
 *
 * Search settings: the app's own live configuration of each preset (OPTIMAL_LIVE_SEARCH / BLITZ_LIVE_SEARCH – the
 * same selective deepening, safety rules, exact endgame and 9,000-target the browser app runs), with the time budget
 * set by ENGINE_TIME_BUDGET_MS (outside the 12-card window) and ENGINE_ENDGAME_BUDGET_MS (inside it, where the exact
 * solver needs the time). There is no background pre-search on the server; every request is one bounded search.
 *
 * This module is imported by the server and its engine workers only. The browser bundle must never include it
 * (src/tests and server/test audit the production assets for it).
 */
import type { EngineId, GameKind } from '../../../shared/api';
import { GAME_RULES, type GameRules } from '../../../src/config/gameRules';
import { BLITZ_RULES } from '../../../src/config/blitzRules';
import { OPTIMAL_ENGINE, optimalModel } from '../../../src/config/optimalEngine';
import { mazeEvaluator } from '../../../src/config/mazeEngine';
import { BLITZ_ENGINE, BLITZ_LIVE_SEARCH, blitzEvaluator } from '../../../src/config/blitzEngine';
import { OPTIMAL_LIVE_SEARCH, type SearchConfig } from '../../../src/engine/strategyEngineV2';
import type { ValueModelData } from '../../../src/engine/valueModel';

export interface EngineDefinition {
  readonly id: EngineId;
  /** Internal identity (never sent to a customer). */
  readonly internalId: string;
  readonly game: GameKind;
  readonly rules: GameRules;
  readonly available: boolean;
  /** Why the engine is unavailable (operator-facing). */
  readonly unavailableReason: string | null;
  readonly model: ValueModelData | null;
  readonly search: SearchConfig;
}

function build(): Readonly<Record<EngineId, EngineDefinition>> {
  const maze = mazeEvaluator();
  const blitz = blitzEvaluator();
  return {
    engine_a: {
      id: 'engine_a',
      internalId: `${OPTIMAL_ENGINE.id}:${optimalModel().name}`,
      game: 'triumph',
      rules: GAME_RULES,
      available: true,
      unavailableReason: null,
      model: optimalModel(),
      search: OPTIMAL_LIVE_SEARCH,
    },
    engine_b: {
      id: 'engine_b',
      internalId: `optimal-8-maze:${maze.model.name}`,
      game: 'triumph',
      rules: GAME_RULES,
      // the maze evaluator falls back to the production model when its model cannot be loaded; that fallback must
      // never be sold as B, so B is unavailable in that case
      available: maze.status === 'maze',
      unavailableReason: maze.status === 'maze' ? null : maze.note,
      model: maze.status === 'maze' ? maze.model : null,
      search: OPTIMAL_LIVE_SEARCH,
    },
    engine_c: {
      id: 'engine_c',
      internalId: 'maze-lin-v2a (not integrated)',
      game: 'triumph',
      rules: GAME_RULES,
      available: false,
      unavailableReason: 'engine C (maze-lin-v2a) is not present in this repository: no model file under src/strategies/generated and no benchmark record. It cannot be assigned until it is integrated and validated.',
      model: null,
      search: OPTIMAL_LIVE_SEARCH,
    },
    engine_blitz: {
      id: 'engine_blitz',
      internalId: `${BLITZ_ENGINE.id}:${blitz.model.name}`,
      game: 'blitz',
      rules: BLITZ_RULES,
      available: true,
      unavailableReason: null,
      model: blitz.model,
      search: BLITZ_LIVE_SEARCH,
    },
  };
}

let cached: Readonly<Record<EngineId, EngineDefinition>> | null = null;

export function engineRegistry(): Readonly<Record<EngineId, EngineDefinition>> {
  cached ??= build();
  return cached;
}

export function engineDefinition(id: EngineId): EngineDefinition {
  return engineRegistry()[id];
}

/** Operator-facing availability summary (admin dashboard, readiness endpoint). */
export function engineAvailability(): readonly { id: EngineId; game: GameKind; available: boolean; reason: string | null }[] {
  return Object.values(engineRegistry()).map((e) => ({ id: e.id, game: e.game, available: e.available, reason: e.unavailableReason }));
}
