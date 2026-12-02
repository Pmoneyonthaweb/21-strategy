/**
 * GAME PRESETS – the one place that says which game the app is helping with. A preset bundles the rules, the engine
 * configuration and model that play them, the storage keys that keep the two games' saved sessions apart, and the
 * client features the UI exposes (Holds exist only in Triumph; the wild black Jack, the observed next card and the
 * in-game Undo exist only in 21 Blitz).
 *
 *   triumph – the original Triumph "21" (config/gameRules.ts GAME_RULES, engine optimal-8). UNCHANGED: its rules object,
 *             its rules version, its session key and its recorded games are exactly what they were before presets existed.
 *   blitz   – 21 Blitz by Tether Studios / Skillz (config/blitzRules.ts BLITZ_RULES, engine blitz-optimal-8-v1).
 *
 * The active preset is a separate persisted key (not an AppSettings boolean – settings are display preferences only).
 */
import type { GameRules } from './gameRules';
import { GAME_RULES, rulesVersion } from './gameRules';
import { BLITZ_RULES } from './blitzRules';
import { PERSISTENT_STREAK_RULES } from './persistentStreakRules';
import { PERSISTENT_STREAK_ENGINE } from './persistentStreakEngine';
import { OPTIMAL_ENGINE, optimalModel } from './optimalEngine';
import { MAZE_ENGINE, mazeEvaluator } from './mazeEngine';
import { BLITZ_ENGINE, BLITZ_LIVE_SEARCH, BLITZ_WORKER_SEARCH, blitzEvaluator } from './blitzEngine';
import { OPTIMAL_LIVE_SEARCH, OPTIMAL_WORKER_SEARCH, type SearchConfig } from '../engine/strategyEngineV2';
import type { ValueModelData } from '../engine/valueModel';

export type PresetId = 'triumph' | 'triumph-maze' | 'persistent' | 'blitz';
/** The game a preset plays (presets of one game share its saved session and history). */
export type GameId = 'triumph' | 'persistent' | 'blitz';

export interface PresetFeatures {
  /** The Hold ("STAY") action exists (Triumph). */
  readonly holds: boolean;
  /** The wild black Jack exists (Blitz) – key B, shown as "WILD J". */
  readonly wild: boolean;
  /** The player may look at the next card before placing the current one (Blitz) – key N. */
  readonly nextCard: boolean;
  /** A one-step in-game Undo exists (Blitz) – key Z (distinct from the app's input correction, Backspace / U). */
  readonly gameUndo: boolean;
  /** The displayed final score includes a remaining-time award (Blitz). */
  readonly timeAward: boolean;
}

export interface GamePreset {
  readonly id: PresetId;
  readonly game: GameId;
  readonly label: string;
  readonly publisher: string;
  readonly rules: GameRules;
  readonly rulesVersion: string;
  readonly engineId: string;
  readonly engineLabel: string;
  readonly engineDescription: string;
  readonly timeBudgetMs: number;
  readonly model: ValueModelData;
  /** Null when the model was trained under this preset's rules; otherwise says what is being used instead and why. */
  readonly evaluatorNote: string | null;
  readonly liveSearch: SearchConfig;
  readonly workerSearch: SearchConfig;
  /** localStorage key of the saved session (reload recovery). Triumph keeps its historical key. */
  readonly sessionKey: string;
  readonly features: PresetFeatures;
  /** How the ten-value button is labelled for this game. */
  readonly tenLabel: string;
}

const blitzEval = blitzEvaluator();
const mazeEval = mazeEvaluator();

export const PRESETS: Readonly<Record<PresetId, GamePreset>> = {
  triumph: {
    id: 'triumph',
    game: 'triumph',
    label: 'Triumph 21',
    publisher: 'Triumph',
    rules: GAME_RULES,
    rulesVersion: rulesVersion(GAME_RULES),
    engineId: OPTIMAL_ENGINE.id,
    engineLabel: OPTIMAL_ENGINE.label,
    engineDescription: OPTIMAL_ENGINE.description,
    timeBudgetMs: OPTIMAL_ENGINE.timeBudgetMs,
    model: optimalModel(),
    evaluatorNote: null,
    liveSearch: OPTIMAL_LIVE_SEARCH,
    workerSearch: OPTIMAL_WORKER_SEARCH,
    sessionKey: 'twentyone.session.v1',
    features: { holds: true, wild: false, nextCard: false, gameUndo: false, timeAward: false },
    tenLabel: '10 / J / Q / K',
  },
  // the SAME game as `triumph` (same rules, saved session and history), another engine: the maze-trained leaf model
  'triumph-maze': {
    id: 'triumph-maze',
    game: 'triumph',
    label: 'Triumph 21',
    publisher: 'Triumph',
    rules: GAME_RULES,
    rulesVersion: rulesVersion(GAME_RULES),
    engineId: `optimal-8-maze:${mazeEval.model.name}`,
    engineLabel: MAZE_ENGINE.label,
    engineDescription: MAZE_ENGINE.description,
    timeBudgetMs: OPTIMAL_ENGINE.timeBudgetMs,
    model: mazeEval.model,
    evaluatorNote: mazeEval.status === 'maze' ? null : mazeEval.note,
    liveSearch: OPTIMAL_LIVE_SEARCH,
    workerSearch: OPTIMAL_WORKER_SEARCH,
    sessionKey: 'twentyone.session.v1',
    features: { holds: true, wild: false, nextCard: false, gameUndo: false, timeAward: false },
    tenLabel: '10 / J / Q / K',
  },
  persistent: {
    id: 'persistent',
    game: 'persistent',
    label: '21 Streak',
    publisher: 'New game · provisional name',
    rules: PERSISTENT_STREAK_RULES,
    rulesVersion: rulesVersion(PERSISTENT_STREAK_RULES),
    engineId: PERSISTENT_STREAK_ENGINE.id,
    engineLabel: PERSISTENT_STREAK_ENGINE.label,
    engineDescription: PERSISTENT_STREAK_ENGINE.description,
    timeBudgetMs: PERSISTENT_STREAK_ENGINE.timeBudgetMs,
    model: PERSISTENT_STREAK_ENGINE.model,
    evaluatorNote: null,
    liveSearch: PERSISTENT_STREAK_ENGINE.liveSearch,
    workerSearch: PERSISTENT_STREAK_ENGINE.workerSearch,
    sessionKey: 'twentyone.session.persistent.v1',
    features: { holds: true, wild: false, nextCard: false, gameUndo: false, timeAward: false },
    tenLabel: '10 / J / Q / K',
  },
  blitz: {
    id: 'blitz',
    game: 'blitz',
    label: '21 Blitz',
    publisher: 'Tether Studios / Skillz',
    rules: BLITZ_RULES,
    rulesVersion: rulesVersion(BLITZ_RULES),
    engineId: BLITZ_ENGINE.id,
    engineLabel: BLITZ_ENGINE.label,
    engineDescription: BLITZ_ENGINE.description,
    timeBudgetMs: BLITZ_ENGINE.timeBudgetMs,
    model: blitzEval.model,
    evaluatorNote: blitzEval.status === 'trained' ? null : blitzEval.note,
    liveSearch: BLITZ_LIVE_SEARCH,
    workerSearch: BLITZ_WORKER_SEARCH,
    sessionKey: 'twentyone.session.blitz.v1',
    features: { holds: false, wild: true, nextCard: true, gameUndo: true, timeAward: true },
    tenLabel: '10 / Q / K / red J',
  },
};

/** The GAMES offered in the menu (the engine version of Triumph is a separate switch). */
export const PRESET_IDS: readonly PresetId[] = ['triumph', 'persistent', 'blitz'];
export const DEFAULT_PRESET: PresetId = 'triumph';
/** Persisted active preset. Separate from the settings store (which holds booleans only). */
export const PRESET_KEY = 'twentyone.preset.v1';

export function isPresetId(x: unknown): x is PresetId {
  return x === 'triumph' || x === 'triumph-maze' || x === 'persistent' || x === 'blitz';
}

export function presetById(id: PresetId): GamePreset {
  return PRESETS[id];
}

/** The preset whose rules version matches, or null (recorded games carry the rules version, not the preset id). */
export function presetForRulesVersion(version: string | null | undefined): GamePreset | null {
  if (!version) return null;
  for (const id of PRESET_IDS) if (PRESETS[id].rulesVersion === version) return PRESETS[id];
  return null;
}

