/**
 * Engine tournament – play-style belief overrides (scripts/engines.ts): `@s2= / @s3= / @s4=` (believed streak bonus of
 * the 2nd / 3rd / 4th consecutive clear) and `@perfect=` (believed perfect-deck bonus). Like every belief override they
 * reach only the POLICY's rules; games are scored with the real rules.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES } from '../config/gameRules';
import { getCompactRules } from '../engine/compactGame';

describe('play-style beliefs', () => {
  it('s4 / perfect reach only the policy rules and compose with the other overrides', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const chain = engineSpec('optimal@s4=1500');
    expect(chain.policyRules!.streakBonusTable).toEqual([0, 250, 500, 1500]);
    expect(chain.policyRules!.perfectDeckBonus).toBe(GAME_RULES.perfectDeckBonus);
    const both = engineSpec('optimal@perfect=2000+s2=300+pcard=60+p21=350');
    expect(both.policyRules!.perfectDeckBonus).toBe(2000);
    expect(both.policyRules!.streakBonusTable).toEqual([0, 300, 500, 1000]);
    expect(both.policyRules!.researchBonusPerClearedCard).toBe(60);
    expect(both.policyRules!.score21).toBe(350);
    // the real rules are untouched and production believes the real rules
    expect(GAME_RULES.streakBonusTable).toEqual([0, 250, 500, 1000]);
    expect(GAME_RULES.perfectDeckBonus).toBe(1000);
    expect(engineSpec('optimal').policyRules).toBeUndefined();
    expect(JSON.stringify(chain.search)).toBe(JSON.stringify(engineSpec('optimal').search));
    expect(() => engineSpec('optimal@s4=')).toThrow();
    expect(() => engineSpec('optimal@perfect=x')).toThrow();
  });

  it('the believed values are what the policy search sees', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const cr = getCompactRules(engineSpec('optimal@s4=1500+perfect=500').policyRules!);
    expect(cr.streakBonusAt(4, 0)).toBe(1500);
    expect(cr.streakBonusAt(3, 0)).toBe(500);
    expect(cr.perfectBonus).toBe(500);
    const real = getCompactRules(GAME_RULES);
    expect(real.streakBonusAt(4, 0)).toBe(1000);
    expect(real.perfectBonus).toBe(1000);
  });
});
