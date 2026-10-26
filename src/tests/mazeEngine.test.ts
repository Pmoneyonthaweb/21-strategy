/**
 * The maze engine preset: same game as Triumph (rules, saved session), another leaf model, and a safe
 * fallback to the production model when the maze artifact is incompatible.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES, rulesVersion } from '../config/gameRules';
import { DEFAULT_PRESET, PRESETS, PRESET_IDS, isPresetId } from '../config/presets';
import { mazeEvaluator } from '../config/mazeEngine';
import { parsePresetId } from '../hooks/presetStore';
import { optimalModel } from '../config/optimalEngine';
import { environmentSnapshot } from '../replay/recorder';
import { engineTagLabel, filterResults, isGameForEngine, newOptimalGame } from '../hooks/realResults';
import { MAZE_SIM } from '../config/mazeEngine';

describe('maze engine preset', () => {
  it('plays the same Triumph game with the same saved session, only the model differs', () => {
    const t = PRESETS.triumph;
    const m = PRESETS['triumph-maze'];
    expect(m.game).toBe('triumph');
    expect(m.rules).toBe(t.rules);
    expect(m.sessionKey).toBe(t.sessionKey);
    expect(m.features).toEqual(t.features);
    expect(m.liveSearch).toBe(t.liveSearch);
    expect(m.workerSearch).toBe(t.workerSearch);
    expect(m.engineId).not.toBe(t.engineId);
    expect(isPresetId('triumph-maze')).toBe(true);
    expect(PRESET_IDS).toEqual(['triumph-maze', 'blitz']); // the engine version is a switch, not a third game
    expect(DEFAULT_PRESET).toBe('triumph-maze');
  });
  it('defaults new users to maze and preserves an existing Original Optimal-8 selection', () => {
    expect(parsePresetId(null)).toBe('triumph-maze');
    expect(parsePresetId(JSON.stringify('triumph'))).toBe('triumph');
  });
  it('the shipped maze model is compatible (no fallback) and carries the app rules version', () => {
    const e = mazeEvaluator();
    expect(e.status).toBe('maze');
    expect(e.model.rulesVersion).toBe(rulesVersion(GAME_RULES));
  });
  it('falls back to the production model for an incompatible artifact', () => {
    const bad = { ...optimalModel(), name: 'broken', rulesVersion: 'r00000000' };
    const e = mazeEvaluator(bad);
    expect(e.status).toBe('fallback');
    expect(e.model).toBe(optimalModel());
    expect(e.note).toMatch(/r00000000/);
    const corrupt = { ...optimalModel(), name: 'corrupt', rulesVersion: rulesVersion(GAME_RULES), weights: [1, 2, 3] };
    expect(mazeEvaluator(corrupt).status).toBe('fallback');
  });
  it('tags real scores by engine and compares only against that engine', () => {
    const a = newOptimalGame(9000, null, '', new Date(1), PRESETS.triumph.engineId);
    const b = newOptimalGame(9100, null, '', new Date(2), PRESETS['triumph-maze'].engineId);
    expect(isGameForEngine(a, PRESETS['triumph-maze'].engineId)).toBe(false);
    expect(isGameForEngine(b, PRESETS['triumph-maze'].engineId)).toBe(true);
    expect(filterResults([a, b], 'OPTIMAL', PRESETS['triumph-maze'].engineId)).toEqual([b]);
    expect(filterResults([a, b], 'LEGACY', PRESETS['triumph-maze'].engineId)).toEqual([a]);
    expect(engineTagLabel(b)).toBe(PRESETS['triumph-maze'].engineLabel);
    expect(MAZE_SIM.mean).toBe(8840.83);
    expect(MAZE_SIM.atLeast9k).toBe(0.516);
  });
  it('records which engine played the game', () => {
    expect(environmentSnapshot(GAME_RULES, 'triumph-maze').engineId).toBe(PRESETS['triumph-maze'].engineId);
    expect(environmentSnapshot(GAME_RULES).engineId).toBe(PRESETS['triumph-maze'].engineId);
  });
});
