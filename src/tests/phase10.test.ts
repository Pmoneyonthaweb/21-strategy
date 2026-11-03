/**
 * Phase 10 – "chase five-card 21s instead of short 21s". The benchmark engines can decide with different BELIEVED
 * hand values (`@p21=`, `@p5=`, `@p521=`, `@p777=` in scripts/engines.ts) while every game is still scored with the
 * real rules. These tests pin that plumbing: the override reaches the policy's rules and nothing else.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES } from '../config/gameRules';
import { getCompactRules } from '../engine/compactGame';
import { F_CLEARS, packSummary, RANK_STRIDE } from '../engine/columnTable';
import { summarizeColumn } from '../engine/handEvaluator';
import type { Rank } from '../types/game';

const code = (cards: Rank[]) => packSummary(summarizeColumn(cards));

describe('believed hand values (five-card chase research)', () => {
  it('an override changes only what the policy believes, never the real rules', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const spec = engineSpec('optimal@p21=-2000+p5=1100+p521=1500');
    expect(spec.policyRules!.score21).toBe(-2000);
    expect(spec.policyRules!.scoreFiveCard).toBe(1100);
    expect(spec.policyRules!.scoreFiveCard21).toBe(1500);
    expect(spec.policyRules!.scoreThreeSevens).toBe(GAME_RULES.scoreThreeSevens);
    expect(spec.policyRules!.streakBonusTable).toEqual(GAME_RULES.streakBonusTable);
    // the search itself is the production one
    expect(JSON.stringify(spec.search)).toBe(JSON.stringify(engineSpec('optimal').search));
    expect(GAME_RULES.score21).toBe(400);
    expect(engineSpec('optimal').policyRules).toBeUndefined();
    expect(() => engineSpec('optimal@p21=abc')).toThrow();
  });

  it('a negative short-21 value still clears the lane, and a five-card 21 keeps its own (higher) award', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const cr = getCompactRules(engineSpec('optimal@p21=-2000').policyRules!);
    const t = cr.table;
    const short = code(['T', '9']) * RANK_STRIDE + 1; // + a 2 → 21 with three cards
    expect(t.flags[short]! & F_CLEARS).toBeTruthy();
    expect(t.points[short]).toBe(-2000);
    const five = code(['2', '3', '4', '5']) * RANK_STRIDE + 6; // + a 7 → five-card 21
    expect(t.flags[five]! & F_CLEARS).toBeTruthy();
    expect(t.points[five]).toBe(GAME_RULES.scoreFiveCard21);
  });
});
