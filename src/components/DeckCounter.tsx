import { memo } from 'react';
import { RANKS } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { rankLabel } from '../engine/cards';

/** Compact remaining-deck strip: A 3 · 2 4 · … · 10 11 */
export const DeckCounter = memo(function DeckCounter({ remaining }: { remaining: readonly number[] }) {
  return (
    <section className="deckstrip" aria-label="Cards remaining by rank">
      {RANKS.map((r, i) => {
        const left = remaining[i] ?? 0;
        const full = GAME_RULES.deckComposition[i] ?? 0;
        return (
          <div key={r} className={`deckstrip__cell${left === 0 ? ' is-out' : ''}`}>
            <span className="deckstrip__rank">{rankLabel(r)}</span>
            <span className="deckstrip__n">{left}</span>
            <span className="deckstrip__bar" style={{ transform: `scaleX(${full ? left / full : 0})` }} />
          </div>
        );
      })}
    </section>
  );
});
