/**
 * The board, the card pad, the recommendation panel, the controls and the stats bar – wired to the hosted store.
 * Same markup and classes as the local app (styles.css), minus explanations, research controls and diagnostics.
 */
import { memo, type ReactNode } from 'react';
import type { ActionRecord, CardMove, Column as ColumnCards, GameState, Rank, Recommendation as Rec } from '../../types/game';
import { RANKS } from '../../types/game';
import type { UndoRecoveryApplied, UndoRecoveryOffer } from '../../engine/session';
import { rankLabel } from '../../engine/cards';
import { evaluateHand } from '../../engine/handEvaluator';
import { scoreTypeLabel } from '../../engine/scoringEngine';
import { streakLabel } from '../../config/gameRules';
import { F_BUST, RANK_STRIDE, columnToCode, getColumnTable } from '../../engine/columnTable';
import { press } from '../../components/press';
import { hostedStore, type Flash, type PendingInput } from '../hostedGameStore';

// ---- columns ----------------------------------------------------------------------------------------

type ColumnTone = 'empty' | 'safe' | 'mid' | 'warn' | 'danger';

function columnTone(cards: ColumnCards): ColumnTone {
  if (cards.length === 0) return 'empty';
  const v = evaluateHand(cards);
  if (v.soft || v.total <= 11) return 'safe';
  if (v.total <= 16) return 'mid';
  if (v.total <= 19) return 'warn';
  return 'danger';
}

const TONE_LABEL: Record<ColumnTone, string> = { empty: '', safe: 'SAFE', mid: '', warn: 'HIGH', danger: 'DANGER' };

/** P(next card busts this column) from the remaining deck – a rules fact shown on the column, not advice. */
function bustRisk(cards: ColumnCards, deck: readonly number[]): number {
  const T = getColumnTable();
  const code = columnToCode(cards);
  let n = 0;
  let bust = 0;
  for (let r = 0; r < T.nr; r++) {
    const c = deck[r] ?? 0;
    n += c;
    if (T.flags[code * RANK_STRIDE + r]! & F_BUST) bust += c;
  }
  return n === 0 ? 0 : bust / n;
}

const HColumn = memo(function HColumn(p: { index: number; cards: ColumnCards; recommended: boolean; holdTarget: boolean; holdFirst: boolean; lastLanded: boolean; holdMode: boolean; bustRisk: number | null; flash: Flash | null }) {
  const v = evaluateHand(p.cards);
  const tone = columnTone(p.cards);
  const cls = ['col', `tone-${tone}`, p.recommended ? 'is-rec' : '', p.holdTarget ? 'is-held' : '', p.holdMode && p.cards.length > 0 ? 'is-holdable' : ''].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      className={cls}
      aria-label={`Column ${p.index + 1}: ${p.cards.length ? `${p.cards.map(rankLabel).join(', ')}, total ${v.total}` : 'empty'}${p.holdTarget ? ' – HOLD this column first' : ''}${p.recommended ? (p.holdFirst ? ' – then play here' : ' – recommended') : ''}`}
      {...press((src) => hostedStore.tapColumn(p.index, src))}
    >
      {p.holdTarget && (
        <span className="col__holdband" aria-hidden="true">
          <b>✋ HOLD</b>
          <small>FIRST</small>
        </span>
      )}
      <div className="col__head">
        <span className="col__name">C{p.index + 1}</span>
        {p.holdTarget && (
          <span className="col__tag tag-hold">
            ①<span className="col__tag-word"> HOLD</span>
          </span>
        )}
        {p.recommended && (
          <span className="col__tag tag-rec">
            {p.holdFirst ? '②' : '▼'}
            <span className="col__tag-word"> PLAY</span>
          </span>
        )}
        {p.holdMode && p.cards.length > 0 && (
          <span className="col__tag tag-hold">
            ?<span className="col__tag-word"> HOLD</span>
          </span>
        )}
      </div>
      <div className="col__chips">
        {p.cards.length === 0 ? (
          <span className="col__empty">—</span>
        ) : (
          p.cards.map((c, i) => (
            <span key={i} className={`chip${p.lastLanded && i === p.cards.length - 1 ? ' is-new' : ''}${c === 'T' ? ' is-ten' : ''}`}>
              {rankLabel(c)}
            </span>
          ))
        )}
      </div>
      <div className="col__foot">
        <div className="col__total">
          {p.cards.length === 0 ? '—' : v.total}
          {v.soft && <span className="col__soft">soft</span>}
        </div>
        <div className="col__meta">
          {p.cards.length} {p.cards.length === 1 ? 'CARD' : 'CARDS'}
        </div>
        <div className={`col__risk risk-${tone}`}>
          {p.bustRisk !== null && p.cards.length > 0 ? (
            <>
              {TONE_LABEL[tone] && <b>{TONE_LABEL[tone]} </b>}
              {p.bustRisk === 0 ? 'no bust' : `bust ${Math.round(p.bustRisk * 100)}%`}
            </>
          ) : (
            <>&nbsp;</>
          )}
        </div>
      </div>
      {p.flash && (
        <span key={p.flash.key} className={`col__flash flash-${p.flash.kind}`}>
          {p.flash.text}
        </span>
      )}
    </button>
  );
});

export const HBoard = memo(function HBoard(p: { columns: readonly ColumnCards[]; deck: readonly number[]; lastMove: CardMove | null; recommendedMove: CardMove | null; holdMode: boolean; flashes: readonly Flash[] }) {
  return (
    <section className={`board${p.holdMode ? ' is-holdmode' : ''}`} aria-label="Columns">
      {p.columns.map((cards, i) => {
        const flash = p.flashes.find((f) => f.column === i && f.kind !== 'hold') ?? p.flashes.find((f) => f.column === i) ?? null;
        return (
          <HColumn
            key={i}
            index={i}
            cards={cards}
            recommended={p.recommendedMove?.column === i}
            holdTarget={p.recommendedMove?.type === 'HOLD_AND_PLAY' && p.recommendedMove.holdColumn === i}
            holdFirst={p.recommendedMove?.type === 'HOLD_AND_PLAY'}
            lastLanded={p.lastMove?.column === i}
            holdMode={p.holdMode}
            bustRisk={bustRisk(cards, p.deck)}
            flash={flash}
          />
        );
      })}
    </section>
  );
});

// ---- card pad ---------------------------------------------------------------------------------------

const HINT: Record<Rank, string> = { A: 'A', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9', T: '0', W: 'B' };

const CardButton = memo(function CardButton({ rank, remaining, tenLabel, wild, disabled }: { rank: Rank; remaining: number; tenLabel: string; wild: boolean; disabled: boolean }) {
  const label = rank === 'T' ? tenLabel : rank === 'A' ? 'Ace' : rank === 'W' ? 'wild black Jack' : rank;
  return (
    <button
      type="button"
      className={`card-btn${remaining === 0 ? ' is-empty' : ''}${rank === 'T' ? ' is-ten' : ''}${rank === 'W' ? ' is-wild' : ''}${disabled ? ' is-waiting' : ''}`}
      aria-label={`${label} – ${remaining} left`}
      aria-disabled={disabled}
      {...press((src) => hostedStore.enterCard(rank, src))}
    >
      <span className="card-btn__label">{rank === 'T' && wild ? '10' : rank === 'W' ? 'WILD' : rankLabel(rank)}</span>
      {rank === 'T' && wild && <span className="card-btn__sub">Q K J♥♦</span>}
      {rank === 'W' && <span className="card-btn__sub">J♠♣</span>}
      <span className="card-btn__count">{remaining}</span>
      <span className="card-btn__hint" aria-hidden="true">
        [{rank === 'T' && wild ? '0/J' : HINT[rank]}]
      </span>
    </button>
  );
});

export const HCardPad = memo(function HCardPad({ remaining, rankCount, tenLabel, nextCardMode, waiting }: { remaining: readonly number[]; rankCount: number; tenLabel: string; nextCardMode: boolean; waiting: boolean }) {
  const wild = rankCount > 10;
  return (
    <section className={`pad${wild ? ' pad--blitz' : ''}${nextCardMode ? ' is-next' : ''}`} aria-label={nextCardMode ? 'The next card you saw' : 'Next card'}>
      {RANKS.slice(0, rankCount).map((r, i) => (
        <CardButton key={r} rank={r} remaining={remaining[i] ?? 0} tenLabel={tenLabel} wild={wild} disabled={waiting} />
      ))}
    </section>
  );
});

// ---- controls ---------------------------------------------------------------------------------------

export const HControls = memo(function HControls(p: { canUndo: boolean; holdsLeft: number; holdMode: boolean; hasHolds: boolean; hasNextCard: boolean; nextCardMode: boolean; knownNext: boolean; hasGameUndo: boolean; canGameUndo: boolean; onHistory: () => void; newGameArmed: boolean; onNewGame: () => void }) {
  return (
    <footer className="controls">
      <button type="button" className="ctl ctl--undo" aria-label={p.hasGameUndo ? 'Fix input' : 'Undo'} disabled={!p.canUndo} {...press(() => hostedStore.undo())}>
        <span aria-hidden="true">↶</span>
        <span className="lbl-long">{p.hasGameUndo ? ' FIX INPUT' : ' UNDO'}</span>
        <span className="kbd">⌫</span>
      </button>
      {p.hasHolds && (
        <button type="button" className={`ctl ctl--hold${p.holdMode ? ' is-active' : ''}`} disabled={p.holdsLeft === 0 && !p.holdMode} {...press(() => hostedStore.toggleHoldMode())}>
          {p.holdMode ? 'CANCEL' : `HOLD ${'●'.repeat(p.holdsLeft)}${'○'.repeat(Math.max(0, 2 - p.holdsLeft))}`}
          <span className="kbd">H</span>
        </button>
      )}
      {p.hasGameUndo && (
        <button type="button" className="ctl ctl--gameundo" aria-label="The game's Undo" disabled={!p.canGameUndo} {...press(() => hostedStore.gameUndo())}>
          <span aria-hidden="true">⟲</span>
          <span className="lbl-long"> GAME UNDO</span>
          <span className="lbl-short"> UNDO</span>
          <span className="kbd">Z</span>
        </button>
      )}
      {p.hasNextCard && (
        <button type="button" className={`ctl ctl--next-card${p.nextCardMode ? ' is-active' : ''}${p.knownNext ? ' is-known' : ''}`} {...press(() => hostedStore.toggleNextCardMode())}>
          {p.nextCardMode ? 'WHICH CARD?' : p.knownNext ? 'CLEAR NEXT' : 'SAW NEXT'}
          <span className="kbd">N</span>
        </button>
      )}
      <button type="button" className="ctl ctl--history" aria-label="History" onClick={p.onHistory}>
        <span className="lbl-long">HISTORY</span>
        <span className="lbl-short">HIST</span>
      </button>
      <button type="button" className={`ctl ctl--new${p.newGameArmed ? ' is-armed' : ''}`} {...press(p.onNewGame)}>
        {p.newGameArmed ? (
          <>
            <span className="lbl-long">TAP AGAIN TO RESET</span>
            <span className="lbl-short">SURE?</span>
          </>
        ) : (
          <>
            <span className="lbl-long">NEW GAME</span>
            <span className="lbl-short">NEW</span>
          </>
        )}
      </button>
    </footer>
  );
});

// ---- recommendation panel --------------------------------------------------------------------------

function eventLine(r: ActionRecord): { text: string; tone: 'gold' | 'danger' | 'hold' | '' } {
  const parts: string[] = [];
  let tone: 'gold' | 'danger' | 'hold' | '' = '';
  for (const e of r.events) {
    if (e.type === 'SCORE') {
      parts.push(`${e.scores.map(scoreTypeLabel).join(' + ')}  +${e.points.toLocaleString('en-US')}${e.streakBonus > 0 ? `  ${streakLabel(e.streak)} +${e.streakBonus.toLocaleString('en-US')}` : ''}`);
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

export const HRecommendation = memo(function HRecommendation(p: { game: GameState; rec: Rec | null; pending: PendingInput | null; error: { message: string; key: number } | null; holdMode: boolean; nextCardMode: boolean; knownNext: Rank | null; recovery: UndoRecoveryApplied | null; recoveryOffer: UndoRecoveryOffer | null; blitz: boolean }) {
  const hist = p.game.actionHistory;
  const last = hist[hist.length - 1] ?? null;
  let body: ReactNode;
  let sub: ReactNode = null;
  let panelTone = '';

  if (p.pending) {
    panelTone = 'is-thinking';
    body = (
      <>
        <div className={`rec__card${p.pending.card === 'T' ? ' is-ten' : ''}`} aria-label={`Card ${rankLabel(p.pending.card)}`}>
          {rankLabel(p.pending.card)}
        </div>
        <div className="rec__main">
          <div className="rec__line rec__line--wait">THINKING…</div>
          <div className="rec__small">⌫ cancels</div>
        </div>
      </>
    );
  } else if (p.holdMode) {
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
        <div className="rec__small">{p.blitz ? 'or type A · 2–9 · 0 for 10/Q/K · J red Jack · B wild · N saw next' : 'or type A · 2–9 · 0 for 10/J/Q/K'}</div>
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
            {droppedHold ? 'without the Hold · ' : keptHold ? 'Hold kept · ' : ''}recommended {recText}
          </div>
        </div>
      );
    } else if (mv.type === 'HOLD_AND_PLAY') {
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
          <button type="button" className="rec__minor" {...press(() => hostedStore.playedWithoutHold())}>
            I DIDN'T HOLD
          </button>
        </div>
      );
    } else if (p.recovery && p.recovery.card === last.incomingCard) {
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
          <button type="button" className="rec__minor" {...press(() => hostedStore.acceptRecovery())}>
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

    sub = (
      <div className="rec__sub">
        {ev.text && <div className={`rec__event tone-${ev.tone}`}>{ev.text}</div>}
        {recForThis?.knownNext && <div className="rec__event tone-info">conditioned on the next card: {rankLabel(recForThis.knownNext)}</div>}
        {p.knownNext && <div className="rec__event tone-info">next card seen: {rankLabel(p.knownNext)} · the next recommendation will use it</div>}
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
    </section>
  );
});

// ---- stats bar --------------------------------------------------------------------------------------

export const HStats = memo(function HStats(p: { siteName: string; gameLabel: string; score: number; lives: number; holds: number; deckLeft: number; streak: number; perfectAlive: boolean; maxLives: number; maxHolds: number; knownNext: Rank | null; nextCardMode: boolean; timer: ReactNode; menu: ReactNode }) {
  const words = p.siteName.toUpperCase().split(' ');
  return (
    <header className="topbar">
      <div className="brand" aria-label={`${p.siteName} · ${p.gameLabel}`}>
        <span className="brand__21">{words[0]}</span>
        <span className="brand__word">{words.slice(1).join(' ')}</span>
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
      {p.perfectAlive && <span className="perfect-pill">{p.maxHolds > 0 ? 'PERFECT' : 'NO BUST'}</span>}
      {p.menu}
    </header>
  );
});
