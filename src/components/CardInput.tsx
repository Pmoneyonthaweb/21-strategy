import { memo } from 'react';
import { RANKS, type Rank } from '../types/game';
import { rankLabel } from '../engine/cards';
import { gameStore } from '../hooks/gameStore';
import { press } from './press';

const HINT: Record<Rank, string> = { A: 'A', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9', T: '0', W: 'B' };

const CardButton = memo(function CardButton({ rank, remaining, showCount, tenLabel, wild }: { rank: Rank; remaining: number; showCount: boolean; tenLabel: string; wild: boolean }) {
  const label = rank === 'T' ? tenLabel : rank === 'A' ? 'Ace' : rank === 'W' ? 'wild black Jack' : rank;
  return (
    <button
      type="button"
      className={`card-btn${remaining === 0 ? ' is-empty' : ''}${rank === 'T' ? ' is-ten' : ''}${rank === 'W' ? ' is-wild' : ''}`}
      aria-label={`${label} – ${remaining} left`}
      {...press((src) => gameStore.enterCard(rank, src))}
    >
      <span className="card-btn__label">{rank === 'T' && wild ? '10' : rank === 'W' ? 'WILD' : rankLabel(rank)}</span>
      {rank === 'T' && wild && <span className="card-btn__sub">Q K J♥♦</span>}
      {rank === 'W' && <span className="card-btn__sub">J♠♣</span>}
      {showCount && <span className="card-btn__count">{remaining}</span>}
      <span className="card-btn__hint" aria-hidden="true">
        [{rank === 'T' && wild ? '0/J' : HINT[rank]}]
      </span>
    </button>
  );
});

/**
 * The card pad: one button per rank of the ACTIVE rules (Triumph: A…10; 21 Blitz adds the wild black Jack). In Blitz a
 * red Jack is an ordinary ten (key J) and a black Jack the wild (key B) – the colour decides, so a plain "J" is never a
 * button: it has to be typed as one or the other.
 */
export const CardInput = memo(function CardInput({ remaining, showCount, rankCount = 10, tenLabel = '10 / J / Q / K', nextCardMode = false }: { remaining: readonly number[]; showCount: boolean; rankCount?: number; tenLabel?: string; nextCardMode?: boolean }) {
  const wild = rankCount > 10;
  return (
    <section className={`pad${wild ? ' pad--blitz' : ''}${nextCardMode ? ' is-next' : ''}`} aria-label={nextCardMode ? 'The next card you saw' : 'Next card'}>
      {RANKS.slice(0, rankCount).map((r, i) => (
        <CardButton key={r} rank={r} remaining={remaining[i] ?? 0} showCount={showCount} tenLabel={tenLabel} wild={wild} />
      ))}
    </section>
  );
});
