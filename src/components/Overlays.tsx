import { memo, useEffect, useState } from 'react';
import type { GameState } from '../types/game';
import { gameStore, type TimerSummary } from '../hooks/gameStore';
import type { HistoryStatus } from '../replay/historyService';
import { presetStore } from '../hooks/presetStore';
import { PRESETS } from '../config/presets';
import { loadResults, newOptimalGame, outcomeOf, saveResults, summariseResults, type Outcome } from '../hooks/realResults';

const f0 = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

function browserStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * "Record this game" on the game-over sheet: the opponent's score (optional) → the game goes into Real results
 * (localStorage, the same list the Results view edits) and the sheet shows WON / LOST / TIED plus the running record.
 * One save per finished game: the form resets when a different game ends.
 */
function RecordResult({ score, gameKey }: { score: number; gameKey: string }) {
  const [opponent, setOpponent] = useState('');
  const [saved, setSaved] = useState<{ outcome: Outcome | null; wins: number; losses: number; ties: number; winRate: number | null } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setOpponent('');
    setSaved(null);
    setFailed(false);
  }, [gameKey]);
  const store = browserStorage();
  if (!store) return null;
  const opp = opponent.trim() === '' ? null : Number(opponent);
  const oppValid = opp === null || (Number.isFinite(opp) && opp >= 0);
  const save = () => {
    if (!oppValid) return;
    try {
      const games = loadResults(store);
      const g = newOptimalGame(score, opp, '', new Date(), PRESETS[presetStore.get()].engineId);
      const next = [...games, g];
      saveResults(store, next);
      const s = summariseResults(next);
      setSaved({ outcome: outcomeOf(g), wins: s.wins, losses: s.losses, ties: s.ties, winRate: s.winRate });
    } catch {
      setFailed(true);
    }
  };
  if (saved) {
    const label = saved.outcome === 'WIN' ? 'WON' : saved.outcome === 'LOSS' ? 'LOST' : saved.outcome === 'TIE' ? 'TIED' : 'SAVED';
    return (
      <div className="sheet__record" role="status">
        <span className={`sheet__outcome is-${(saved.outcome ?? 'none').toLowerCase()}`}>{label}</span>
        <span>
          Saved to Real results
          {saved.wins + saved.losses + saved.ties > 0 && ` · record ${saved.wins}–${saved.losses}${saved.ties ? `–${saved.ties}` : ''} · win rate ${pct(saved.winRate ?? 0)}`}
        </span>
      </div>
    );
  }
  return (
    <div className="sheet__record">
      <label>
        Opponent's score
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={opponent}
          onChange={(e) => setOpponent(e.target.value)}
          placeholder="e.g. 8200"
          aria-label="Opponent's score"
        />
      </label>
      <button type="button" className="btn btn--sm btn--primary" disabled={!oppValid} onClick={save}>
        {opp === null ? 'Save score' : opp < score ? 'Save as WIN' : opp > score ? 'Save as LOSS' : 'Save as TIE'}
      </button>
      {failed && <span className="is-failed">Could not save (browser storage blocked).</span>}
    </div>
  );
}

export const GameOverSheet = memo(function GameOverSheet({
  game,
  onReplay,
  onCoach,
  onHide,
  saveStatus,
  onRetrySave,
  onDownloadReplay,
}: {
  game: GameState;
  onReplay: () => void;
  /** Opens the Coach view (what better play on this deck was worth). Optional: the sheet works without it. */
  onCoach?: () => void;
  onHide: () => void;
  /** Saving state of the automatic history. 'saved' means the write transaction completed – nothing else does. */
  saveStatus: HistoryStatus;
  onRetrySave: () => void;
  /** Hands the finished game to the browser as one JSON file; false when the browser refused it. */
  onDownloadReplay: () => boolean;
}) {
  const t = game.tally;
  const complete = game.gameOverReason === 'DECK_COMPLETE';
  const blitz = presetStore.get() === 'blitz';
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
        <div className="sheet__kicker">
          {complete ? (game.perfectBonusAwarded ? (blitz ? 'PERFECT · BOARD CLEARED' : 'PERFECT DECK') : blitz && game.bustsUsed === 0 ? 'DECK COMPLETE · NO BUSTS' : 'DECK COMPLETE') : 'OUT OF LIVES'}
        </div>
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
          {!blitz && (
            <div>
              <b>{game.holdsUsed}</b>
              <span>holds used</span>
            </div>
          )}
          {blitz && (
            <div>
              <b>{t.wildClears}</b>
              <span>wild clears</span>
            </div>
          )}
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
          {!blitz && (
            <div>
              <b>{t.threeSevens}</b>
              <span>three 7s</span>
            </div>
          )}
          <div>
            <b>{t.longestStreak}</b>
            <span>best streak</span>
          </div>
        </div>
        {blitz ? (
          <p className="sheet__note">Board points only – the real client adds 10 points per remaining second. Blitz scores are not entered into the (Triumph) results tracker.</p>
        ) : (
          <RecordResult score={game.currentScore} gameKey={`${game.cardsProcessed}:${game.currentScore}:${game.bustsUsed}:${game.holdsUsed}`} />
        )}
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
          {onCoach && (
            <button type="button" className="btn" onClick={onCoach}>
              COACH
            </button>
          )}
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
