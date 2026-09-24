import { memo, useState } from 'react';
import type { GameState } from '../types/game';
import { gameStore, type TimerSummary } from '../hooks/gameStore';
import type { HistoryStatus } from '../replay/historyService';

const f0 = (n: number) => Math.round(n).toLocaleString('en-US');

export const GameOverSheet = memo(function GameOverSheet({
  game,
  onReplay,
  onHide,
  saveStatus,
  onRetrySave,
  onDownloadReplay,
}: {
  game: GameState;
  onReplay: () => void;
  onHide: () => void;
  /** Saving state of the automatic history. 'saved' means the write transaction completed – nothing else does. */
  saveStatus: HistoryStatus;
  onRetrySave: () => void;
  /** Hands the finished game to the browser as one JSON file; false when the browser refused it. */
  onDownloadReplay: () => boolean;
}) {
  const t = game.tally;
  const complete = game.gameOverReason === 'DECK_COMPLETE';
  const [downloadFailed, setDownloadFailed] = useState(false);
  const notSaved = saveStatus.phase === 'failed' || saveStatus.phase === 'unavailable';
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="false" aria-label="Game over" onClick={onHide}>
      <div
        className={`sheet sheet--result${game.perfectBonusAwarded ? ' is-perfect' : complete ? '' : ' is-lost'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="icon-btn sheet__close" onClick={onHide} aria-label="Show board">
          ✕
        </button>
        <div className="sheet__kicker">{complete ? (game.perfectBonusAwarded ? 'PERFECT DECK' : 'DECK COMPLETE') : 'OUT OF LIVES'}</div>
        <div className="sheet__score">{f0(game.currentScore)}</div>
        <div className="sheet__grid">
          <div>
            <b>{game.cardsProcessed}</b>
            <span>cards</span>
          </div>
          <div>
            <b>{game.bustsUsed}</b>
            <span>busts</span>
          </div>
          <div>
            <b>{game.holdsUsed}</b>
            <span>holds used</span>
          </div>
          <div>
            <b>{t.twentyOnes}</b>
            <span>21s</span>
          </div>
          <div>
            <b>{t.fiveCards}</b>
            <span>five-card</span>
          </div>
          <div>
            <b>{t.fiveCard21s}</b>
            <span>five-card 21</span>
          </div>
          <div>
            <b>{t.threeSevens}</b>
            <span>three 7s</span>
          </div>
          <div>
            <b>{t.longestStreak}</b>
            <span>best streak</span>
          </div>
        </div>
        <div className="sheet__save">
          {saveStatus.phase === 'saved' && <span className="is-saved">Saved to History</span>}
          {saveStatus.phase === 'pending' && <span>Saving…</span>}
          {notSaved && <span className="is-failed">{saveStatus.message ?? 'Not saved to History.'}</span>}
          {notSaved && (
            <button type="button" className="btn btn--sm" onClick={onRetrySave}>
              Retry
            </button>
          )}
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setDownloadFailed(!onDownloadReplay())}
          >
            Download replay
          </button>
          {downloadFailed && <span className="is-failed">The browser would not take the file.</span>}
        </div>
        <div className="sheet__actions">
          <button type="button" className="btn btn--primary" onClick={() => gameStore.newGame()}>
            NEW GAME
          </button>
          <button type="button" className="btn" onClick={() => gameStore.undo()}>
            UNDO
          </button>
          <button type="button" className="btn" onClick={onReplay}>
            REPLAY
          </button>
        </div>
      </div>
    </div>
  );
});

export const TimerSummarySheet = memo(function TimerSummarySheet({ summary }: { summary: TimerSummary }) {
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="false" aria-label="Practice timer summary" onClick={() => gameStore.dismissTimerSummary()}>
      <div className="sheet sheet--result" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="icon-btn sheet__close" onClick={() => gameStore.dismissTimerSummary()} aria-label="Close">
          ✕
        </button>
        <div className="sheet__kicker">TIME · {Math.round(summary.durationMs / 1000)}s</div>
        <div className="sheet__score">{f0(summary.finalScore)}</div>
        <div className="sheet__grid sheet__grid--3">
          <div>
            <b>{summary.cardsProcessed}</b>
            <span>cards processed</span>
          </div>
          <div>
            <b>{summary.avgInputIntervalMs === null ? '—' : `${(summary.avgInputIntervalMs / 1000).toFixed(2)}s`}</b>
            <span>avg input interval</span>
          </div>
          <div>
            <b>{summary.avgDecisionMs === null ? '—' : `${summary.avgDecisionMs.toFixed(2)}ms`}</b>
            <span>avg decision latency</span>
          </div>
        </div>
        <div className="sheet__actions">
          <button type="button" className="btn btn--primary" onClick={() => gameStore.dismissTimerSummary()}>
            OK
          </button>
          <button type="button" className="btn" onClick={() => gameStore.newGame()}>
            NEW GAME
          </button>
        </div>
      </div>
    </div>
  );
});
