/**
 * THE SERVER-SIDE ENGINE REGISTRY – the only place an engine id becomes code, a model and a configuration.
 * A customer-supplied id is looked up in this fixed table; it is never turned into a module or file path.
 *
 *   engine_a      A – original Optimal-8 (production leaf model streak-full-v2, maze/docs/IDENTITIES.md)
 *   engine_b      B – maze-lin-v1c leaf model inside Optimal-8's search (the "Maze knowledge engine")
 *   engine_c      C – maze-lin-v2a leaf model inside Optimal-8's search (round-2 refit of B; maze/docs/IDENTITIES.md,
 *                 maze/docs/REPORT.md Part 7: C − B +24.0 [−1.8, +50.2] on 5,000 decks – NOT proven better than B;
 *                 C − A +77 [+43, +113]). Available only when its model file loads, carries the app's rules version
 *                 and has the shape the evaluator expects (checked at start-up; the test suite also pins the file hash
 *                 and compares the server path with the in-process recommender decision by decision).
 *   engine_blitz  the 21 Blitz preset of Optimal-8 (a different game; assignable through Custom plans only)
 *
 * Search settings: the app's own live configuration of each preset (OPTIMAL_LIVE_SEARCH / BLITZ_LIVE_SEARCH – the
 * same selective deepening, safety rules, exact endgame and 9,000-target the browser app runs), with the time budget
 * set by ENGINE_TIME_BUDGET_MS (outside the 12-card window) and ENGINE_ENDGAME_BUDGET_MS (inside it, where the exact
 * solver needs the time). There is no background pre-search on the server; every request is one bounded search.
 *
 * This module is imported by the server and its engine workers only. The browser bundle must never include it
 * (server/test/bundleAudit.test.ts audits the production assets).
 */
import type { EngineId, GameKind } from '../../../shared/api';
import { GAME_RULES, rulesVersion, type GameRules } from '../../../src/config/gameRules';
import { BLITZ_RULES } from '../../../src/config/blitzRules';
import { OPTIMAL_ENGINE, optimalModel } from '../../../src/config/optimalEngine';
import { MODEL as MAZE_V1C_MODEL } from '../../../src/strategies/generated/maze-lin-v1c';
import { MODEL as MAZE_V2A_MODEL } from '../../../src/strategies/generated/maze-lin-v2a';
import { BLITZ_ENGINE, BLITZ_LIVE_SEARCH, blitzEvaluator } from '../../../src/config/blitzEngine';
import { OPTIMAL_LIVE_SEARCH, type SearchConfig } from '../../../src/engine/strategyEngineV2';
import { loadValueModel, type ValueModelData } from '../../../src/engine/valueModel';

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

/** The leaf models B and C ship as-is: no fallback to another model – an engine whose model cannot load is unavailable. */
export function validateLeafModel(candidate: ValueModelData, rules: GameRules): { ok: true } | { ok: false; reason: string } {
  try {
    if (candidate.rulesVersion !== rulesVersion(rules)) return { ok: false, reason: `model ${candidate.name} was trained under rules ${candidate.rulesVersion ?? 'untagged'}; the server plays ${rulesVersion(rules)}` };
    loadValueModel(candidate); // throws on a feature count / phase / weight shape the evaluator cannot use
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: `model ${candidate.name} cannot be loaded: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function leafEngine(id: EngineId, candidate: ValueModelData): EngineDefinition {
  const v = validateLeafModel(candidate, GAME_RULES);
  return {
    id,
    internalId: `optimal-8-maze:${candidate.name}@${candidate.version}`,
    game: 'triumph',
    rules: GAME_RULES,
    available: v.ok,
    unavailableReason: v.ok ? null : v.reason,
    model: v.ok ? candidate : null,
    search: OPTIMAL_LIVE_SEARCH,
  };
}

function build(): Readonly<Record<EngineId, EngineDefinition>> {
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
    engine_b: leafEngine('engine_b', MAZE_V1C_MODEL),
    engine_c: leafEngine('engine_c', MAZE_V2A_MODEL),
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
