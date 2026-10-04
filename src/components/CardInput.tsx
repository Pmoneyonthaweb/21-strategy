import { memo } from 'react';
import { RANKS, type Rank } from '../types/game';
import { rankLabel } from '../engine/cards';
import { gameStore } from '../hooks/gameStore';
import { press } from './press';

const HINT: Record<Rank, string> = { A: 'A', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9', T: '0', W: 'B' };

const CardButton = memo(function CardButton({ rank, remaining, showCount }: { rank: Rank; remaining: number; showCount: boolean }) {
  return (
    <button
      type="button"
      className={`card-btn${remaining === 0 ? ' is-empty' : ''}${rank === 'T' ? ' is-ten' : ''}`}
      aria-label={`${rank === 'T' ? '10, J, Q or K' : rank === 'A' ? 'Ace' : rank} – ${remaining} left`}
      {...press((src) => gameStore.enterCard(rank, src))}
    >
      <span className="card-btn__label">{rankLabel(rank)}</span>
      {showCount && <span className="card-btn__count">{remaining}</span>}
      <span className="card-btn__hint" aria-hidden="true">
        [{HINT[rank]}]
      </span>
    </button>
  );
});

export const CardInput = memo(function CardInput({ remaining, showCount }: { remaining: readonly number[]; showCount: boolean }) {
  return (
    <section className="pad" aria-label="Next card">
      {RANKS.map((r, i) => (
        <CardButton key={r} rank={r} remaining={remaining[i] ?? 0} showCount={showCount} />
      ))}
    </section>
  );
});
