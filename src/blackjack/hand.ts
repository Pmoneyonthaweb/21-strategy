/** BLACKJACK ARENA – hand totals. Cards are rank indexes (0 = A … 12 = K). */
import { rankIndexValue, type BjRankIndex } from './cards';

export interface HandTotal {
  /** Best total (one Ace counted as 11 when that does not bust). */
  readonly total: number;
  /** Hard total with every Ace as 1. */
  readonly hard: number;
  readonly soft: boolean;
  readonly bust: boolean;
}

export function handTotal(cards: readonly BjRankIndex[]): HandTotal {
  let hard = 0;
  let aces = 0;
  for (const c of cards) {
    hard += rankIndexValue(c);
    if (c === 0) aces++;
  }
  const soft = aces > 0 && hard + 10 <= 21;
  const total = soft ? hard + 10 : hard;
  return { total, hard, soft, bust: total > 21 };
}

/** Total from the (hard, hasAce) pair the engine works with. */
export function totalOf(hard: number, hasAce: boolean): { total: number; soft: boolean } {
  const soft = hasAce && hard + 10 <= 21;
  return { total: soft ? hard + 10 : hard, soft };
}

/** A two-card 21 of an un-split hand. */
export function isNatural(cards: readonly BjRankIndex[], splitHand: boolean): boolean {
  return !splitHand && cards.length === 2 && handTotal(cards).total === 21;
}

/** Two cards of equal blackjack value (10/J/Q/K count as a pair under the any-ten rule; same rank under same-rank). */
export function isPair(cards: readonly BjRankIndex[], sameRankTens: boolean): boolean {
  if (cards.length !== 2) return false;
  const [a, b] = cards as [BjRankIndex, BjRankIndex];
  if (a === b) return true;
  if (sameRankTens) return false;
  return rankIndexValue(a) === 10 && rankIndexValue(b) === 10;
}
