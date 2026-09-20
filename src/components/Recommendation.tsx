import { memo, type ReactNode } from 'react';
import type { ActionRecord, GameState, Recommendation as Rec } from '../types/game';
import { rankLabel } from '../engine/cards';
import { scoreTypeLabel } from '../engine/scoringEngine';
import { streakLabel } from '../config/gameRules';
import { gameStore } from '../hooks/gameStore';
import { press } from './press';

export interface RecommendationProps {
  readonly game: GameState;
  readonly rec: Rec | null;
  readonly error: { readonly message: string; readonly key: number } | null;
  readonly showExplanation: boolean;
  readonly debug: boolean;
  readonly decisionMs: number | null;
  readonly depth: number;
  readonly holdMode: boolean;
}

function eventLine(r: ActionRecord): { text: string; tone: 'gold' | 'danger' | 'hold' | '' } {
  const parts: string[] = [];
  let tone: 'gold' | 'danger' | 'hold' | '' = '';
  for (const e of r.events) {
    if (e.type === 'SCORE') {
      parts.push(
        `${e.scores.map(scoreTypeLabel).join(' + ')}  +${e.points.toLocaleString('en-US')}${e.streakBonus > 0 ? `  ${streakLabel(e.streak)} +${e.streakBonus.toLocaleString('en-US')}` : ''}`,
      );
      tone = 'gold';
    } else if (e.type === 'BUST') {
      parts.push(`BUST · −1 ♥ (${e.livesRemaining} left)`);
      tone = 'danger';
    } else if (e.type === 'PERFECT_BONUS') {
      parts.push(`PERFECT DECK +${e.points.toLocaleString('en-US')}`);
      tone = 'gold';
    }
  }
  return { text: parts.join(' · '), tone };
}

export const Recommendation = memo(function Recommendation(p: RecommendationProps) {
  const hist = p.game.actionHistory;
  const last = hist[hist.length - 1] ?? null;

  let body: ReactNode;
  let sub: ReactNode = null;
  let panelTone = '';

  if (p.holdMode) {
    panelTone = 'is-hold';
    body = (
      <div className="rec__main">
        <div className="rec__line rec__line--hold">HOLD WHICH?</div>
        <div className="rec__small">Tap a column to clear it · Esc to cancel</div>
      </div>
    );
  } else if (!last) {
    body = (
      <div className="rec__main rec__idle">
        <div className="rec__line">TAP A CARD</div>
        <div className="rec__small">or type A · 2–9 · 0 for 10/J/Q/K</div>
      </div>
    );
  } else if (last.kind === 'HOLD' && last.actualMove.type === 'HOLD') {
    panelTone = 'is-hold';
    body = (
      <div className="rec__main">
        <div className="rec__line rec__line--hold">HELD C{last.actualMove.column + 1}</div>
        <div className="rec__small">{p.game.holdsRemaining} Hold{p.game.holdsRemaining === 1 ? '' : 's'} left · enter the next card</div>
      </div>
    );
  } else if (last.kind === 'CARD' && last.incomingCard && last.actualMove.type !== 'HOLD') {
    const mv = last.actualMove;
    const followed = last.followedRecommendation !== false;
    const busted = last.events.some((e) => e.type === 'BUST');
    const ev = eventLine(last);
    const recForThis = p.rec && p.rec.incomingCard === last.incomingCard && followed ? p.rec : null;

    if (!followed) {
      panelTone = 'is-moved';
      const recd = last.recommendedMove;
      const recText = recd ? (recd.type === 'HOLD_AND_PLAY' ? `HOLD C${recd.holdColumn + 1} → C${recd.column + 1}` : `C${recd.column + 1}`) : '—';
      const keptHold = mv.type === 'HOLD_AND_PLAY';
      const droppedHold = recd?.type === 'HOLD_AND_PLAY' && mv.type === 'PLAY';
      body = (
        <div className="rec__main">
          <div className="rec__line">
            {keptHold && <span className="rec__then">HOLD C{mv.holdColumn + 1} → </span>}
            <span className="rec__verb">{droppedHold ? 'PLAYED' : 'MOVED'}</span> <span className="rec__col">C{mv.column + 1}</span>
          </div>
          <div className="rec__small">
            {droppedHold ? 'without the Hold · ' : keptHold ? 'Hold kept · ' : ''}recommended {recText} · recalculated
          </div>
        </div>
      );
    } else if (mv.type === 'HOLD_AND_PLAY') {
      panelTone = 'is-hold';
      body = (
        <div className="rec__main">
          <div className="rec__line rec__line--hold">HOLD C{mv.holdColumn + 1}</div>
          <div className="rec__line rec__line--then">
            <span className="rec__then">THEN PLAY →</span> <span className="rec__col">C{mv.column + 1}</span>
          </div>
          <button type="button" className="rec__minor" {...press(() => gameStore.playedWithoutHold())}>
            I DIDN'T HOLD
          </button>
        </div>
      );
    } else if (busted) {
      panelTone = 'is-bust';
      body = (
        <div className="rec__main">
          <div className="rec__line rec__line--bust">
            <span className="rec__verb">BUST</span> <span className="rec__col">C{mv.column + 1}</span>
          </div>
          <div className="rec__small">no safe column{p.game.holdsRemaining === 0 ? ' · no Holds left' : ''}</div>
        </div>
      );
    } else {
      body = (
        <div className="rec__main">
          <div className="rec__line">
            <span className="rec__verb">PLAY</span> <span className="rec__col">C{mv.column + 1}</span>
          </div>
        </div>
      );
    }

    sub = (
      <div className="rec__sub">
        {ev.text && <div className={`rec__event tone-${ev.tone}`}>{ev.text}</div>}
        {p.showExplanation && recForThis && (
          <div className="rec__why">
            {recForThis.reasons.slice(0, ev.text ? 1 : 2).map((r, i) => (
              <span key={i} className={r.startsWith('Warning') ? 'is-warn' : ''}>
                {r}
              </span>
            ))}
          </div>
        )}
      </div>
    );

    body = (
      <>
        <div className={`rec__card${last.incomingCard === 'T' ? ' is-ten' : ''}`} aria-label={`Card ${rankLabel(last.incomingCard)}`}>
          {rankLabel(last.incomingCard)}
        </div>
        {body}
      </>
    );
  }

  return (
    <section className={`rec ${panelTone}${p.error ? ' has-error' : ''}`} aria-live="polite">
      <div className="rec__row">{body}</div>
      {sub}
      {p.error && (
        <div key={p.error.key} className="rec__error" role="alert">
          {p.error.message}
        </div>
      )}
      {p.debug && p.decisionMs !== null && (
        <div className="rec__perf">
          Decision: {p.decisionMs.toFixed(2)}ms{p.depth > 0 ? ` · depth ${p.depth}` : ' · fast'}
        </div>
      )}
    </section>
  );
});
