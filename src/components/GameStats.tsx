import { memo, type ReactNode } from 'react';
import type { Rank } from '../types/game';
import { rankLabel } from '../engine/cards';

export interface GameStatsProps {
  readonly score: number;
  readonly lives: number;
  readonly holds: number;
  readonly deckLeft: number;
  readonly streak: number;
  readonly perfectAlive: boolean;
  readonly maxLives: number;
  /** 0 hides the Holds block (21 Blitz has no Hold). */
  readonly maxHolds: number;
  /** Short game name shown under the brand ("TRIUMPH" / "21 BLITZ"). */
  readonly gameLabel: string;
  /** 21 Blitz: the observed next card, when the player has looked at it. */
  readonly knownNext?: Rank | null;
  /** 21 Blitz: the next key entered is the observed next card. */
  readonly nextCardMode?: boolean;
  /** What the PERFECT pill means for this game. */
  readonly perfectTitle?: string;
  readonly onMenu: () => void;
  readonly timer: ReactNode;
  /** Extra control before the menu button (e.g. re-open a dismissed result sheet). */
  readonly extra?: ReactNode;
}

export const GameStats = memo(function GameStats(p: GameStatsProps) {
  return (
    <header className="topbar">
      <div className="brand" aria-label={`21 Strategy · ${p.gameLabel}`}>
        <span className="brand__21">21</span>
        <span className="brand__word">STRATEGY</span>
        <span className="brand__game">{p.gameLabel}</span>
      </div>
      <div className="stats">
        <div className="stat stat--score" aria-label={`Score ${p.score}`}>
          <span className="stat__k">SCORE</span>
          <span className="stat__v">{p.score.toLocaleString('en-US')}</span>
        </div>
        <div className="stat" aria-label={`${p.lives} lives`}>
          <span className="stat__k">LIVES</span>
          <span className="stat__v hearts">
            {Array.from({ length: p.maxLives }, (_, i) => (
              <span key={i} className={i < p.lives ? 'on' : 'off'}>
                {i < p.lives ? '♥' : '♡'}
              </span>
            ))}
          </span>
        </div>
        {p.maxHolds > 0 && (
          <div className="stat" aria-label={`${p.holds} holds`}>
            <span className="stat__k">HOLDS</span>
            <span className="stat__v dots">
              {Array.from({ length: p.maxHolds }, (_, i) => (
                <span key={i} className={i < p.holds ? 'on' : 'off'}>
                  {i < p.holds ? '●' : '○'}
                </span>
              ))}
            </span>
          </div>
        )}
        {(p.knownNext || p.nextCardMode) && (
          <div className={`stat stat--next${p.nextCardMode ? ' is-armed' : ''}`} aria-label={p.knownNext ? `Next card seen: ${rankLabel(p.knownNext)}` : 'Enter the next card you saw'}>
            <span className="stat__k">NEXT</span>
            <span className="stat__v">{p.knownNext ? rankLabel(p.knownNext) : '?'}</span>
          </div>
        )}
        <div className="stat" aria-label={`${p.deckLeft} cards left`}>
          <span className="stat__k">DECK</span>
          <span className="stat__v">{p.deckLeft}</span>
        </div>
        <div className="stat" aria-label={`Streak ${p.streak}`}>
          <span className="stat__k">STREAK</span>
          <span className="stat__v">×{p.streak}</span>
        </div>
      </div>
      {p.timer}
      {p.extra}
      {p.perfectAlive && <span className="perfect-pill" title={p.perfectTitle ?? 'No busts yet – perfect-deck bonus still possible'}>{p.maxHolds > 0 ? 'PERFECT' : 'NO BUST'}</span>}
      <button type="button" className="menu-btn" aria-label="Menu" onClick={p.onMenu}>
        <span />
        <span />
        <span />
      </button>
    </header>
  );
});
