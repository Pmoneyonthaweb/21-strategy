/** Replay of a saved game: every card, the move, the score and the scoring timeline. No engine analysis. */
import { memo, useState } from 'react';
import type { ActionRecord, Column } from '../../types/game';
import { rankLabel } from '../../engine/cards';
import { describeMove } from '../../engine/gameEngine';
import { evaluateHand } from '../../engine/handEvaluator';
import { scoreTypeLabel } from '../../engine/scoringEngine';
import { streakLabel } from '../../config/gameRules';

function MiniBoard({ columns }: { columns: readonly Column[] }) {
  return (
    <div className="mini-board">
      {columns.map((c, i) => (
        <div key={i} className="mini-col">
          <span className="mini-col__name">C{i + 1}</span>
          <span className="mini-col__cards">{c.length ? c.map(rankLabel).join(' ') : '—'}</span>
          <span className="mini-col__total">{c.length ? evaluateHand(c).total : ''}</span>
        </div>
      ))}
    </div>
  );
}

function eventsText(r: ActionRecord): string {
  return r.events
    .map((e) => {
      switch (e.type) {
        case 'SCORE':
          return `${e.scores.map(scoreTypeLabel).join('+')} +${e.points + e.streakBonus}`;
        case 'BUST':
          return `BUST C${e.column + 1}`;
        case 'HOLD':
          return `HOLD C${e.column + 1}`;
        case 'PERFECT_BONUS':
          return `PERFECT +${e.points}`;
        case 'NO_BUST_BONUS':
          return `NO BUSTS +${e.points}`;
        case 'GAME_OVER':
          return e.reason === 'DECK_COMPLETE' ? 'deck complete' : 'out of lives';
      }
    })
    .join(' · ');
}

function ScoringTimeline({ history }: { history: readonly ActionRecord[] }) {
  const rows: { card: number; hand: string; base: number; after: number; bonus: number; total: number }[] = [];
  let card = 0;
  let running = 0;
  for (const r of history) {
    if (r.kind !== 'CARD') continue;
    card++;
    const score = r.events.find((e) => e.type === 'SCORE');
    if (!score || score.type !== 'SCORE') {
      running = 0;
      continue;
    }
    const after = score.streak ?? running + 1;
    rows.push({ card, hand: score.scores.map(scoreTypeLabel).join(' + '), base: score.points, after, bonus: score.streakBonus, total: r.scoreAfter });
    running = after;
  }
  if (rows.length === 0) return null;
  return (
    <details className="replay__timeline" open>
      <summary>Scoring timeline · {rows.length} scoring events</summary>
      <table className="lab__table">
        <thead>
          <tr>
            <th>Card</th>
            <th>Hand</th>
            <th>Base</th>
            <th>Streak</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x, i) => (
            <tr key={i}>
              <td>#{x.card}</td>
              <td>{x.hand}</td>
              <td>+{x.base.toLocaleString('en-US')}</td>
              <td>{x.bonus > 0 ? `${streakLabel(x.after)} +${x.bonus}` : `×${x.after}`}</td>
              <td>{x.total.toLocaleString('en-US')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export const HReplay = memo(function HReplay({ history, title, onBack }: { history: readonly ActionRecord[]; title: string; onBack: () => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const cardRecs = history.filter((r) => r.kind === 'CARD').length;
  const followed = history.filter((r) => r.followedRecommendation === true).length;
  return (
    <div className="replay sp-doc">
      <div className="replay__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← Back
        </button>
        <h2>{title}</h2>
        <span className="replay__stats">
          {cardRecs} cards · followed {followed}/{cardRecs}
        </span>
      </div>
      <ScoringTimeline history={history} />
      {history.length === 0 ? (
        <p className="replay__empty">No actions.</p>
      ) : (
        <ol className="replay__list">
          {history.map((r, i) => (
            <li key={i} className={`replay__item${r.followedRecommendation === false ? ' is-deviated' : ''}${open === i ? ' is-open' : ''}`}>
              <button type="button" className="replay__row" onClick={() => setOpen(open === i ? null : i)}>
                <span className="replay__n">{i + 1}</span>
                <span className="replay__card">{r.incomingCard ? rankLabel(r.incomingCard) : 'H'}</span>
                <span className="replay__move">
                  {describeMove(r.actualMove)}
                  {r.followedRecommendation === false && r.recommendedMove && <small> (rec {describeMove(r.recommendedMove)})</small>}
                </span>
                <span className="replay__score">
                  {r.scoreBefore.toLocaleString('en-US')} → <b>{r.scoreAfter.toLocaleString('en-US')}</b>
                </span>
                <span className="replay__ev">{eventsText(r)}</span>
              </button>
              {open === i && (
                <div className="replay__detail">
                  <div className="replay__boards">
                    <div>
                      <small>before</small>
                      <MiniBoard columns={r.columnsBefore} />
                    </div>
                    <div>
                      <small>after</small>
                      <MiniBoard columns={r.columnsAfter} />
                    </div>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
});
