import { describe, expect, it } from 'vitest';
import { PRESETS, PRESET_IDS, presetForRulesVersion } from '../config/presets';
import { rulesVersion } from '../config/gameRules';
import { PERSISTENT_STREAK_RULES as rules } from '../config/persistentStreakRules';
import { evaluateColumn } from '../engine/scoringEngine';
import { createOptimalRecommender } from '../engine/optimalRecommender';
import { createInitialState } from '../engine/gameEngine';

describe('persistent game preset', () => {
  it('has separate storage and compatible trained values', () => {
    const preset = PRESETS.persistent;
    expect(PRESET_IDS).toContain('persistent');
    expect(preset.sessionKey).not.toBe(PRESETS.triumph.sessionKey);
    expect(preset.rulesVersion).toBe(rulesVersion(rules));
    expect(preset.model.rulesVersion).toBe(preset.rulesVersion);
    expect(presetForRulesVersion(preset.rulesVersion)).toBe(preset);
    expect(preset.liveSearch.endgameTarget).toBeUndefined();
    const recommend = createOptimalRecommender({ model: preset.model, rules, search: preset.liveSearch, timeBudgetMs: 80 });
    expect(recommend(createInitialState(rules), 'T').move.type).toBe('PLAY');
  });

  it('awards 800 for a five-card 21 and 400 for a regular 21', () => {
    expect(evaluateColumn(['A', 'T'], rules).points).toBe(400);
    expect(evaluateColumn(['2', '3', '4', '5', '7'], rules).points).toBe(800);
  });
});
