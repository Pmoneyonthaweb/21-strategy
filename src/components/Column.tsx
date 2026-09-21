import { memo } from 'react';
import type { Column as ColumnCards } from '../types/game';
import { rankLabel } from '../engine/cards';
import { evaluateHand } from '../engine/handEvaluator';
import { gameStore, type Flash } from '../hooks/gameStore';
import { press } from './press';

export type ColumnTone = 'empty' | 'safe' | 'mid' | 'warn' | 'danger';

export function columnTone(cards: ColumnCards): ColumnTone {
  if (cards.length === 0) return 'empty';
  const v = evaluateHand(cards);
  if (v.soft || v.total <= 11) return 'safe';
  if (v.total <= 16) return 'mid';
  if (v.total <= 19) return 'warn';
  return 'danger';
}

const TONE_LABEL: Record<ColumnTone, string> = { empty: '', safe: 'SAFE', mid: '', warn: 'HIGH', danger: 'DANGER' };

export interface ColumnProps {
  readonly index: number;
  readonly cards: ColumnCards;
  readonly recommended: boolean;
  readonly holdTarget: boolean;
  /** The recommendation is "Hold first, then play": the play column is step 2. */
  readonly holdFirst: boolean;
  readonly lastLanded: boolean;
  readonly holdMode: boolean;
  readonly bustRisk: number | null;
  readonly flash: Flash | null;
}

export const Column = memo(function Column(p: ColumnProps) {
  const v = evaluateHand(p.cards);
  const tone = columnTone(p.cards);
  const cls = [
    'col',
    `tone-${tone}`,
    p.recommended ? 'is-rec' : '',
    p.holdTarget ? 'is-held' : '',
    p.holdMode && p.cards.length > 0 ? 'is-holdable' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type="button"
      className={cls}
      aria-label={`Column ${p.index + 1}: ${p.cards.length ? `${p.cards.map(rankLabel).join(', ')}, total ${v.total}` : 'empty'}${p.holdTarget ? ' – HOLD this column first' : ''}${p.recommended ? (p.holdFirst ? ' – then play here' : ' – recommended') : ''}`}
      {...press((src) => gameStore.tapColumn(p.index, src))}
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
