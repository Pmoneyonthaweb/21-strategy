import { memo, type ReactNode } from 'react';
import type { ActionRecord, GameState, Rank, Recommendation as Rec } from '../types/game';
import type { UndoRecoveryApplied, UndoRecoveryOffer } from '../engine/session';
import { rankLabel } from '../engine/cards';
import { scoreTypeLabel } from '../engine/scoringEngine';
import { LONGEST_VERIFIED_STREAK, streakLabel } from '../config/gameRules';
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
  /** 21 Blitz: the next rank key is the observed next card. */
  readonly nextCardMode?: boolean;
  /** 21 Blitz: the observed next card (the next recommendation is conditioned on it). */
  readonly knownNext?: Rank | null;
  /** 21 Blitz: the last card was entered through an undo recovery (previous card undone and re-placed). */
  readonly recovery?: UndoRecoveryApplied | null;
  /** 21 Blitz: every column busted and the game's Undo could do better – the three steps, applied only on confirmation. */
  readonly recoveryOffer?: UndoRecoveryOffer | null;
  readonly blitz?: boolean;
  readonly persistentStreak?: boolean;
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'ST' : n % 10 === 2 && n !== 12 ? 'ND' : n % 10 === 3 && n !== 13 ? 'RD' : 'TH'}`;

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
    } else if (e.type === 'NO_BUST_BONUS') {
      parts.push(`NO BUSTS +${e.points.toLocaleString('en-US')}`);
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
  } else if (p.nextCardMode) {
    panelTone = 'is-next';
    body = (
      <div className="rec__main">
        <div className="rec__line rec__line--next">NEXT CARD YOU SAW?</div>
        <div className="rec__small">Tap the rank of the card that comes AFTER the one in hand · Esc to cancel</div>
      </div>
    );
  } else if (!last) {
    body = (
      <div className="rec__main rec__idle">
        <div className="rec__line">TAP A CARD</div>
        <div className="rec__small">{p.blitz ? 'or type A · 2–9 · 0 for 10/Q/K · J red Jack · B wild black Jack · N saw next card' : 'or type A · 2–9 · 0 for 10/J/Q/K'}</div>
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
      // A Hold must be impossible to miss: it is the ONLY recommendation that needs two actions, and
      // placing the card without holding first busts the column. Solid warning block, step numbers,
      // full-size type, pulsing panel (the board and the screen edge light up too – see styles.css).
      panelTone = 'is-hold is-hold-alert';
      body = (
        <div className="rec__main rec__main--hold">
          <div className="rec__holdflag" role="alert">
            <span className="rec__holdflag-icon" aria-hidden="true">
              ✋
            </span>
            <span className="rec__holdflag-text">
              <small>STOP · DON'T PLACE YET</small>
              <b>
                <i>1</i> HOLD C{mv.holdColumn + 1}
              </b>
            </span>
          </div>
          <div className="rec__line rec__line--then">
            <span className="rec__step">2</span> <span className="rec__then">THEN PLAY</span> <span className="rec__col">C{mv.column + 1}</span>
          </div>
          <button type="button" className="rec__minor" {...press(() => gameStore.playedWithoutHold())}>
            I DIDN'T HOLD
          </button>
        </div>
      );
    } else if (p.recovery && p.recovery.card === last.incomingCard) {
      // 21 Blitz: the player confirmed the undo recovery – the board now shows the three actions they performed
      const r = p.recovery;
      panelTone = busted ? 'is-bust' : 'is-hold';
      body = (
        <div className="rec__main rec__main--hold">
          <div className="rec__holdflag" role="status">
            <span className="rec__holdflag-icon" aria-hidden="true">
              ⟲
            </span>
            <span className="rec__holdflag-text">
              <small>UNDO RECOVERY APPLIED</small>
              <b>
                <i>1</i> UNDID the {rankLabel(r.undoneCard)}
              </b>
            </span>
          </div>
          <div className="rec__line rec__line--then">
            <span className="rec__step">2</span> <span className="rec__then">{rankLabel(r.undoneCard)} →</span> <span className="rec__col">C{r.replaceMove.column + 1}</span>
          </div>
          <div className="rec__line rec__line--then">
            <span className="rec__step">3</span> <span className="rec__then">{rankLabel(r.card)} →</span> <span className="rec__col">C{mv.column + 1}</span>
            {busted && <span className="rec__small"> · busts anyway · the {rankLabel(r.undoneCard)} is kept</span>}
          </div>
        </div>
      );
    } else if (p.recoveryOffer && p.recoveryOffer.card === last.incomingCard) {
      // 21 Blitz: every column busts; the game's Undo could do better. The board shows the bust as played; the three
      // actions are an OFFER, applied only when the player says they did them in the game.
      const o = p.recoveryOffer;
      panelTone = 'is-hold is-hold-alert';
      body = (
        <div className="rec__main rec__main--hold">
          <div className="rec__line rec__line--bust">
            <span className="rec__verb">BUST</span> <span className="rec__col">C{mv.column + 1}</span>
          </div>
          <div className="rec__holdflag" role="alert">
            <span className="rec__holdflag-icon" aria-hidden="true">
              ⟲
            </span>
            <span className="rec__holdflag-text">
              <small>{o.stillBusts ? `EVERY COLUMN BUSTS · THE GAME'S UNDO SAVES THE ${rankLabel(o.undoneCard)}` : "EVERY COLUMN BUSTS · THE GAME'S UNDO AVOIDS IT"}</small>
              <b>
                <i>1</i> UNDO the {rankLabel(o.undoneCard)}
              </b>
            </span>
          </div>
          <div className="rec__line rec__line--then">
            <span className="rec__step">2</span> <span className="rec__then">{rankLabel(o.undoneCard)} →</span> <span className="rec__col">C{o.replaceMove.column + 1}</span>
          </div>
          <div className="rec__line rec__line--then">
            <span className="rec__step">3</span> <span className="rec__then">{rankLabel(o.card)} →</span> <span className="rec__col">C{o.thenMove.column + 1}</span>
            {o.stillBusts && <span className="rec__small"> · busts anyway</span>}
          </div>
          <button type="button" className="rec__minor" {...press(() => gameStore.acceptRecovery())}>
            I DID THE UNDO
          </button>
          <div className="rec__small">or leave it – the board stays as you played it</div>
        </div>
      );
    } else if (busted) {
      panelTone = 'is-bust';
      body = (
        <div className="rec__main">
          <div className="rec__line rec__line--bust">
            <span className="rec__verb">BUST</span> <span className="rec__col">C{mv.column + 1}</span>
          </div>
          <div className="rec__small">{p.blitz ? "no safe column · the game's Undo would not help" : `no safe column${p.game.holdsRemaining === 0 ? ' · no Holds left' : ''}`}</div>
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

    // The bonus for a 4th+ consecutive score has never been observed in the real game: ask for it.
    const unverified = p.persistentStreak ? undefined : last.events.find((e) => e.type === 'SCORE' && e.streak > LONGEST_VERIFIED_STREAK);
    sub = (
      <div className="rec__sub">
        {ev.text && <div className={`rec__event tone-${ev.tone}`}>{ev.text}</div>}
        {recForThis?.knownNext && <div className="rec__event tone-info">conditioned on the next card: {rankLabel(recForThis.knownNext)}</div>}
        {p.knownNext && <div className="rec__event tone-info">next card seen: {rankLabel(p.knownNext)} · the next recommendation will use it</div>}
        {unverified && unverified.type === 'SCORE' && (
          <div className="rec__verify" role="status">
            ★ {ordinal(unverified.streak)} SCORE IN A ROW – what bonus does the real game show? The app assumes +{unverified.streakBonus}. Please note it (README → rule assumptions).
          </div>
        )}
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

