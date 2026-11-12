/**
 * THE MAZE ENGINE (default for new Triumph selections): Optimal-8's search, settings, safety rules and exact
 * endgame, with the leaf value model replaced by a model trained offline on "maze" labels (maze/ – counterfactual
 * action values for every allowed action, exact small endings). The predeclared fresh 5,000-deck confirmation in
 * maze/docs/REPORT.md qualified this model as the default.
 *
 * SINGLE SWITCH POINT for which maze model the app ships: the import below (exported by maze/scripts/exportModel.ts,
 * hashes in maze/artifacts/MANIFEST.json). If the model is missing its rules tag, was trained under other rules, or the
 * app cannot evaluate it, the engine FALLS BACK to the production model and says so (`status: 'fallback'`).
 */
import { GAME_RULES, rulesVersion } from './gameRules';
import { optimalModel, type SimDistribution } from './optimalEngine';
import { loadValueModel, type ValueModelData } from '../engine/valueModel';
import { MODEL as MAZE_MODEL } from '../strategies/generated/maze-lin-v1c';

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

/** Frozen 5,000-deck confirmation, maze/results/final2/final2-compare.csv. */
export const MAZE_SIM: SimDistribution = {
  set: 'maze final2 (5,000 reserved decks)',
  games: 5_000,
  mean: 8840.83,
  sd: 1307.62,
  median: 9000,
  p10: 7150,
  p25: 8150,
  p75: 9700,
  p90: 10300,
  atLeast8k: 0.7902,
  atLeast9k: 0.516,
  atLeast10k: 0.1734,
  perfectRate: 0.7912,
};

export const MAZE_ENGINE = {
  label: 'Optimal · maze knowledge',
  description:
    "Optimal-8's search, safety rules and exact endgame with a leaf value model trained offline on maze labels (every allowed action valued on shared sampled futures, exact small endings). On 5,000 reserved deals it averaged 59 more points than Original Optimal-8, with fewer busts",
} as const;
