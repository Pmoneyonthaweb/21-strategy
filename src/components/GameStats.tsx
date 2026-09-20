import { memo, type ReactNode } from 'react';
import { GAME_RULES } from '../config/gameRules';

export interface GameStatsProps {
  readonly score: number;
  readonly lives: number;
  readonly holds: number;
  readonly deckLeft: number;
  readonly streak: number;
  readonly perfectAlive: boolean;
  readonly onMenu: () => void;
  readonly timer: ReactNode;
  /** Extra control before the menu button (e.g. re-open a dismissed result sheet). */
  readonly extra?: ReactNode;
}

export const GameStats = memo(function GameStats(p: GameStatsProps) {
  return (
    <header className="topbar">
      <div className="brand" aria-label="21 Strategy">
        <span className="brand__21">21</span>
        <span className="brand__word">STRATEGY</span>
      </div>
      <div className="stats">
        <div className="stat stat--score" aria-label={`Score ${p.score}`}>
          <span className="stat__k">SCORE</span>
          <span className="stat__v">{p.score.toLocaleString('en-US')}</span>
        </div>
        <div className="stat" aria-label={`${p.lives} lives`}>
          <span className="stat__k">LIVES</span>
          <span className="stat__v hearts">
            {Array.from({ length: GAME_RULES.maxLives }, (_, i) => (
              <span key={i} className={i < p.lives ? 'on' : 'off'}>
                {i < p.lives ? '♥' : '♡'}
              </span>
            ))}
          </span>
        </div>
        <div className="stat" aria-label={`${p.holds} holds`}>
          <span className="stat__k">HOLDS</span>
          <span className="stat__v dots">
            {Array.from({ length: GAME_RULES.maxHolds }, (_, i) => (
              <span key={i} className={i < p.holds ? 'on' : 'off'}>
                {i < p.holds ? '●' : '○'}
              </span>
            ))}
          </span>
        </div>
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
      {p.perfectAlive && <span className="perfect-pill" title="No busts yet – perfect-deck bonus still possible">PERFECT</span>}
      <button type="button" className="menu-btn" aria-label="Menu" onClick={p.onMenu}>
        <span />
        <span />
        <span />
      </button>
    </header>
  );
});
