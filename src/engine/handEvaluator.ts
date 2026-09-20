/**
 * The ONE canonical hand evaluator (Blackjack Ace rule).
 *
 * Aces count as 11 whenever that does not push the hand past 21, otherwise 1.
 * Only one Ace can ever count as 11 (two would already be 22), so the rule is:
 *
 *     hard  = sum of cards with every Ace = 1
 *     total = hard + 10   if the hand has an Ace and hard + 10 ≤ 21   ("soft")
 *           = hard        otherwise
 *     bust  ⇔ hard > 21
 */

import type { Column, Rank } from '../types/game';
import { RANK_VALUES, rankIndex } from './cards';

export interface HandValue {
  readonly hardTotal: number;
  readonly total: number;
  readonly soft: boolean;
  readonly busted: boolean;
  readonly aces: number;
  readonly cardCount: number;
}

/** Best total from a hard total and whether any Ace is present. Used by every engine. */
export function bestTotal(hardTotal: number, hasAce: boolean): number {
  return hasAce && hardTotal + 10 <= 21 ? hardTotal + 10 : hardTotal;
}

export function isSoft(hardTotal: number, hasAce: boolean): boolean {
  return hasAce && hardTotal + 10 <= 21;
}

export function evaluateHand(cards: readonly Rank[]): HandValue {
  let hard = 0;
  let aces = 0;
  for (const card of cards) {
    const i = rankIndex(card);
    hard += RANK_VALUES[i]!;
    if (i === 0) aces++;
  }
  const soft = isSoft(hard, aces > 0);
  return {
    hardTotal: hard,
    total: soft ? hard + 10 : hard,
    soft,
    busted: hard > 21,
    aces,
    cardCount: cards.length,
  };
}

/**
 * Minimal sufficient description of a column for scoring purposes.
 * Two columns with the same summary score identically for every future card.
 */
export interface ColumnSummary {
  readonly cardCount: number;
  readonly hardTotal: number;
  readonly hasAce: boolean;
  /** Every card in the column is a 7 (needed for the three-7s combination). */
  readonly allSevens: boolean;
}

export const EMPTY_SUMMARY: ColumnSummary = { cardCount: 0, hardTotal: 0, hasAce: false, allSevens: false };

export function summarizeColumn(cards: Column): ColumnSummary {
  let hard = 0;
  let hasAce = false;
  let allSevens = cards.length > 0;
  for (const card of cards) {
    const i = rankIndex(card);
    hard += RANK_VALUES[i]!;
    if (i === 0) hasAce = true;
    if (card !== '7') allSevens = false;
  }
  return { cardCount: cards.length, hardTotal: hard, hasAce, allSevens };
}

/** Summary after adding one card (rank index) – shared by all engines. */
export function addCardToSummary(s: ColumnSummary, rank: number): ColumnSummary {
  return {
    cardCount: s.cardCount + 1,
    hardTotal: s.hardTotal + RANK_VALUES[rank]!,
    hasAce: s.hasAce || rank === 0,
    allSevens: (s.cardCount === 0 || s.allSevens) && rank === 6,
  };
}
