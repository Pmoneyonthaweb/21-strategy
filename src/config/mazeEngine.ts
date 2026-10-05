/**
 * THE MAZE ENGINE (experimental, selected explicitly in the menu): Optimal-8's search, settings, safety rules and exact
 * endgame, with the leaf value model replaced by a model trained offline on "maze" labels (maze/ – counterfactual
 * action values for every allowed action, exact small endings). Default engine stays Optimal-8 unless the predeclared
 * final comparison (maze/docs/REPORT.md) says otherwise.
 *
 * SINGLE SWITCH POINT for which maze model the app ships: the import below (exported by maze/scripts/exportModel.ts,
 * hashes in maze/artifacts/MANIFEST.json). If the model is missing its rules tag, was trained under other rules, or the
 * app cannot evaluate it, the engine FALLS BACK to the production model and says so (`status: 'fallback'`).
 */
import { GAME_RULES, rulesVersion } from './gameRules';
import { optimalModel } from './optimalEngine';
import { loadValueModel, type ValueModelData } from '../engine/valueModel';
import { MODEL as MAZE_MODEL } from '../strategies/generated/maze-pilot-v0';

export interface MazeEvaluator {
  readonly model: ValueModelData;
  readonly status: 'maze' | 'fallback';
  readonly note: string;
}

let cached: MazeEvaluator | null = null;

export function mazeEvaluator(candidate: ValueModelData = MAZE_MODEL): MazeEvaluator {
  if (cached && candidate === MAZE_MODEL) return cached;
  let result: MazeEvaluator;
  try {
    if (candidate.rulesVersion !== rulesVersion(GAME_RULES)) throw new Error(`trained under rules ${candidate.rulesVersion ?? 'untagged'}, the app plays ${rulesVersion(GAME_RULES)}`);
    loadValueModel(candidate); // throws on a shape the app cannot evaluate
    result = { model: candidate, status: 'maze', note: `maze model ${candidate.name} v${candidate.version}` };
  } catch (e) {
    result = { model: optimalModel(), status: 'fallback', note: `maze model unavailable (${e instanceof Error ? e.message : String(e)}) – using the Optimal-8 model` };
  }
  if (candidate === MAZE_MODEL) cached = result;
  return result;
}

export const MAZE_ENGINE = {
  label: 'Optimal · maze knowledge (experimental)',
  description:
    "Optimal-8's search, safety rules and exact endgame with a leaf value model trained offline on maze labels (every allowed action valued on shared sampled futures, exact small endings). Experimental: it is only the default if it beats Optimal-8 on the reserved 1,000-deck test",
} as const;
