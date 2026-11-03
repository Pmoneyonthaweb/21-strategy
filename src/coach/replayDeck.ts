/**
 * The deck a recorded game was dealt, in order – the input every Coach analysis needs.
 * A game that ended on the third bust knows only the cards it saw; the Coach then analyses that prefix
 * and says so (`complete` = all 52 cards were dealt).
 */
import type { ReplayRecord } from '../replay/schema';
import { rankIndex } from '../engine/cards';
import { totalDeckSize } from '../config/gameRules';

export interface ReplayDeck {
  /** Rank indices in dealt order (0 = A … 8 = 9, 9 = ten). */
  readonly deck: readonly number[];
  readonly complete: boolean;
}

export function deckOfReplay(record: Pick<ReplayRecord, 'moves' | 'outcome'>): ReplayDeck {
  const deck: number[] = [];
  for (const m of record.moves) if (m.kind === 'CARD' && m.incomingCard) deck.push(rankIndex(m.incomingCard));
  return { deck, complete: deck.length === totalDeckSize() && record.outcome === 'DECK_COMPLETE' };
}
