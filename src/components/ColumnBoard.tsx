import { memo } from 'react';
import type { CardMove, Column as ColumnCards } from '../types/game';
import type { Flash } from '../hooks/gameStore';
import { F_BUST, NUM_RANKS, columnToCode, getColumnTable } from '../engine/columnTable';
import { Column } from './Column';

/** P(next card busts this column) from the real remaining deck (display only). */
function bustRisk(cards: ColumnCards, deck: readonly number[]): number {
  const T = getColumnTable();
  const code = columnToCode(cards);
  let n = 0;
  let bust = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const c = deck[r] ?? 0;
    n += c;
    if (T.flags[code * NUM_RANKS + r]! & F_BUST) bust += c;
  }
  return n === 0 ? 0 : bust / n;
}

export interface BoardProps {
  readonly columns: readonly ColumnCards[];
  readonly deck: readonly number[];
  /** Move applied for the most recent card (highlight). */
  readonly lastMove: CardMove | null;
  readonly recommendedMove: CardMove | null;
  readonly holdMode: boolean;
  readonly flashes: readonly Flash[];
  readonly showRisk: boolean;
}

export const ColumnBoard = memo(function ColumnBoard(p: BoardProps) {
  return (
    <section className={`board${p.holdMode ? ' is-holdmode' : ''}`} aria-label="Columns">
      {p.columns.map((cards, i) => {
        const flash = p.flashes.find((f) => f.column === i && f.kind !== 'hold') ?? p.flashes.find((f) => f.column === i) ?? null;
        return (
          <Column
            key={i}
            index={i}
            cards={cards}
            recommended={p.recommendedMove?.column === i}
            holdTarget={p.recommendedMove?.type === 'HOLD_AND_PLAY' && p.recommendedMove.holdColumn === i}
            holdFirst={p.recommendedMove?.type === 'HOLD_AND_PLAY'}
            lastLanded={p.lastMove?.column === i}
            holdMode={p.holdMode}
            bustRisk={p.showRisk ? bustRisk(cards, p.deck) : null}
            flash={flash}
          />
        );
      })}
    </section>
  );
});
