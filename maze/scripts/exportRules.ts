/**
 * Export the app's rules (GAME_RULES, the single source of truth) to the JSON the Rust maze core reads, plus the app's
 * generated column table summary for parity checks. Re-run whenever src/config/gameRules.ts changes; the file name and
 * content carry the rules version, and the Rust loader refuses an unsupported shape.
 *   npx tsx maze/scripts/exportRules.ts
 */
import { writeFileSync } from 'node:fs';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';

const r = GAME_RULES;
if (r.streakFormula !== 'ON_A_ROLL') throw new Error('maze core supports the ON_A_ROLL table formula only');
if (r.stacking.mode !== 'HIGHEST_ONLY' && r.stacking.mode !== 'ADDITIVE') throw new Error('maze core supports HIGHEST_ONLY / ADDITIVE stacking');
const out = {
  schema: 'maze-rules/1',
  rulesVersion: rulesVersion(r),
  deckComposition: r.deckComposition,
  columnCount: r.columnCount,
  score21: r.score21,
  scoreThreeSevens: r.scoreThreeSevens,
  scoreFiveCard: r.scoreFiveCard,
  scoreFiveCard21: r.scoreFiveCard21,
  perfectDeckBonus: r.perfectDeckBonus,
  stacking: r.stacking.mode,
  fiveCardCount: r.fiveCardCount,
  maxLives: r.maxLives,
  maxHolds: r.maxHolds,
  bustClearsColumn: r.bustClearsColumn,
  perfectBonusRequiresNoHolds: r.perfectBonusRequiresNoHolds,
  streakBonusTable: r.streakBonusTable,
  streakBeyondTable: r.streakBeyondTable,
  resetOnNonScoringCard: r.streak.resetOnNonScoringCard,
  resetOnBust: r.streak.resetOnBust,
  resetOnHold: r.streak.resetOnHold,
};
const file = `maze/config/rules-${out.rulesVersion}.json`;
writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
console.log(`written ${file}`);
