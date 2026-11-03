/**
 * WILD placement (21 Blitz black Jack) – the ONE place that decides what placing a wild on a column does. Used by the
 * column-table generator (compact engines) and by the game engine (actual cards) so both agree.
 *
 * Under the rules as transcribed a wild "clears" the column it is placed on: the column empties and pays
 * `blitz.scoreWildClear` (200). Open questions are behind fields of the BlitzExtension (see BLITZ_RULE_EVIDENCE):
 *   - `wildClearsEmptyColumn` (INFERRED true): a wild on an EMPTY column is a scoring clear too (how a 5th / 6th
 *     consecutive clear is possible with four columns);
 *   - `wildCountsTowardsTotal` (PROVISIONAL false): whether the wild ALSO pays the 21 award when it can complete 21
 *     (any column total 11..20, or a soft column) and the five-card award when it is the fifth card. Conservative
 *     default: the wild pays exactly scoreWildClear.
 * A wild never busts and never remains in a column, so the compact column code needs no wild bit.
 */
import type { ColumnEvaluation, ScoreType } from '../types/game';
import type { GameRules } from '../config/gameRules';
import { bestTotal, isSoft, type ColumnSummary } from './handEvaluator';

/** Evaluation of placing a wild on a column with summary `s` (before the wild). Returns null for a non-Blitz rule set. */
export function resolveWildPlacement(s: ColumnSummary, rules: GameRules): ColumnEvaluation | null {
  const bz = rules.blitz;
  if (!bz) return null;
  const total = bestTotal(s.hardTotal, s.hasAce);
  const soft = isSoft(s.hardTotal, s.hasAce);
  const base = { total, hardTotal: s.hardTotal, soft, cardCount: s.cardCount + 1, busted: false };
  if (s.cardCount === 0 && !bz.wildClearsEmptyColumn) {
    // PROVISIONAL alternative: a wild on an empty column just sits there as a worthless card. Not representable in the
    // compact column code (no wild bit), so this configuration is refused loudly rather than modelled wrongly.
    throw new Error('wildClearsEmptyColumn = false is not supported by the compact column representation');
  }
  const scores: ScoreType[] = ['WILD'];
  let points = bz.scoreWildClear;
  if (bz.wildCountsTowardsTotal && s.cardCount > 0) {
    // the wild takes whatever value completes 21 when one exists (a hard total of 11..20, or any soft column ≤ 20 –
    // its Ace can switch to 1), and it is the fifth card when the column holds four
    const canMake21 = s.hardTotal <= 20 && (s.hardTotal >= 11 || s.hasAce);
    if (canMake21) {
      scores.push('TWENTY_ONE');
      points += rules.score21;
    }
    if (s.cardCount + 1 >= rules.fiveCardCount) {
      scores.push('FIVE_CARD');
      points += rules.scoreFiveCard;
      if (canMake21) {
        scores.push('FIVE_CARD_21');
        points += rules.scoreFiveCard21;
      }
    }
  }
  return { ...base, scores, points, clears: true };
}
