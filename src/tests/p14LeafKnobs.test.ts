/**
 * PHASE 14 – leaf-value knobs (four / four18 / gamma). Research-only: absent from production (phase9.test.ts pins that),
 * parsed by scripts/engines.ts into SearchConfig fields, applied at the search leaf only.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES } from '../config/gameRules';
import { getCompactRules } from '../engine/compactGame';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { STRATEGY_MODELS } from '../strategies/index';
import { engineSpec } from '../../scripts/engines';

const vm = () => loadValueModel(STRATEGY_MODELS['streak-full-v2']!);
const cr = getCompactRules(GAME_RULES);

describe('phase-14 leaf-value knobs', () => {
  it('parse into the three SearchConfig fields and change nothing else of the production search', () => {
    const { fourLowBonus, fourMidBonus, leafFutureScale, ...rest } = engineSpec('optimal@four=200+four18=100+gamma=0.95').search!;
    expect(fourLowBonus).toBe(200);
    expect(fourMidBonus).toBe(100);
    expect(leafFutureScale).toBe(0.95);
    expect(JSON.stringify(rest)).toBe(JSON.stringify(OPTIMAL_SIM_SEARCH));
    expect(engineSpec('optimal@four=200').policyRules).toBeUndefined();
  });

  it('named candidates are exactly their @knob forms', () => {
    const norm = (s: unknown) => JSON.stringify(s, Object.keys(s as object).sort());
    expect(norm(engineSpec('leaf4').search)).toBe(norm(engineSpec('optimal@four=200+four18=100+gamma=0.9').search));
    expect(norm(engineSpec('leaf4x').search)).toBe(norm(engineSpec('optimal@four=200+four18=200+gamma=0.95').search));
    expect(norm(engineSpec('leaf18').search)).toBe(norm(engineSpec('optimal@four18=100').search));
  });

  it('reject a non-numeric value and a leaf scale outside (0, 1]', () => {
    expect(() => engineSpec('optimal@four=abc')).toThrow();
    expect(() => createSearchV2(vm(), cr, { ...OPTIMAL_SIM_SEARCH, leafFutureScale: 0 })).toThrow(/leafFutureScale/);
    expect(() => createSearchV2(vm(), cr, { ...OPTIMAL_SIM_SEARCH, leafFutureScale: 1.2 })).toThrow(/leafFutureScale/);
    expect(() => createSearchV2(vm(), cr, { ...OPTIMAL_SIM_SEARCH, leafFutureScale: 1 })).not.toThrow();
  });
});
