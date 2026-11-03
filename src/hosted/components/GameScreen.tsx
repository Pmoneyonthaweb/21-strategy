/**
 * The main screen: stats bar with the countdown, engine tabs (only when more than one engine is permitted), the
 * recommendation, the card pad, the board and the controls. Nothing else.
 */
import { useEffect, useRef, useState } from 'react';
import type { GameState } from '../../types/game';
import type { EngineInfo } from '../../../shared/api';
import { hostedStore, useHostedGame, useHostedHistoryStatus } from '../hostedGameStore';
import { useHostedKeyboard } from '../useHostedKeyboard';
import { serverNow, useAuth } from '../authStore';
import { navigate } from '../router';
import { HBoard, HCardPad, HControls, HRecommendation, HStats } from './GameParts';
import { SubscriptionTimer } from './SubscriptionTimer';
import { LobbyDrawer } from './LobbyDrawer';
import { replayDocument, replayFileName } from '../../replay/exportBundle';
import { downloadFile } from '../../lib/download';
import type { HistoryStatus } from '../hostedHistory';

const f0 = (n: number) => Math.round(n).toLocaleString('en-US');

function EngineTabs({ engines, current }: { engines: readonly EngineInfo[]; current: EngineInfo | null }) {
  if (engines.length <= 1) return null;
  return (
    <nav className="sp-tabs" aria-label="Engine">
      {engines.map((e) => (
        <button key={e.id} type="button" role="tab" aria-selected={current?.id === e.id} className={`sp-tab${current?.id === e.id ? ' is-on' : ''}`} onClick={() => void hostedStore.selectEngine(e.id)}>
          {e.name}
          {e.game === 'blitz' && <small>Blitz</small>}
        </button>
      ))}
    </nav>
  );
}

function GameOverSheet({ game, blitz, saveStatus, onHide }: { game: GameState; blitz: boolean; saveStatus: HistoryStatus; onHide: () => void }) {
  const t = game.tally;
  const complete = game.gameOverReason === 'DECK_COMPLETE';
  const notSaved = saveStatus.phase === 'failed' || saveStatus.phase === 'unavailable';
  const [downloadFailed, setDownloadFailed] = useState(false);
  const download = () => {
    const rec = hostedStore.history?.buildCurrent() ?? null;
    if (!rec) return setDownloadFailed(true);
    setDownloadFailed(!downloadFile(replayFileName(rec), replayDocument(rec), 'application/json'));
  };
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="false" aria-label="Game over" onClick={onHide}>
      <div className={`sheet sheet--result${game.perfectBonusAwarded ? ' is-perfect' : complete ? '' : ' is-lost'}`} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="icon-btn sheet__close" onClick={onHide} aria-label="Show board">
          ✕
        </button>
        <div className="sheet__kicker">{complete ? (game.perfectBonusAwarded ? (blitz ? 'PERFECT · BOARD CLEARED' : 'PERFECT DECK') : blitz && game.bustsUsed === 0 ? 'DECK COMPLETE · NO BUSTS' : 'DECK COMPLETE') : 'OUT OF LIVES'}</div>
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
        {blitz && <p className="sheet__note">Board points only – the real client adds 10 points per remaining second.</p>}
        <div className="sheet__save">
          {saveStatus.phase === 'saved' && <span className="is-saved">Saved to History</span>}
          {saveStatus.phase === 'pending' && <span>Saving…</span>}
          {notSaved && <span className="is-failed">{saveStatus.message ?? 'Not saved to History.'}</span>}
          {notSaved && (
            <button type="button" className="btn btn--sm" onClick={() => hostedStore.history?.retry()}>
              Retry
            </button>
          )}
          <button type="button" className="btn btn--sm" onClick={download}>
            Download replay
          </button>
          {downloadFailed && <span className="is-failed">The browser would not take the file.</span>}
        </div>
        <div className="sheet__actions">
          <button type="button" className="btn btn--primary" onClick={() => hostedStore.newGame()}>
            NEW GAME
          </button>
          <button type="button" className="btn" onClick={() => hostedStore.undo()}>
            UNDO
          </button>
          <button type="button" className="btn" onClick={() => navigate('history')}>
            HISTORY
          </button>
        </div>
      </div>
    </div>
  );
}

export function GameScreen({ onMenu, lobbyOpen, onLobbyToggle }: { onMenu: () => void; lobbyOpen: boolean; onLobbyToggle: () => void }) {
  const snap = useHostedGame();
  const auth = useAuth();
  const saveStatus = useHostedHistoryStatus();
  const [resultHidden, setResultHidden] = useState(false);
  const [armed, setArmed] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { session, kindInfo } = snap;
  const game = session.game;
  const resultOpen = game.gameOver && !resultHidden;
  const drawerOpen = lobbyOpen && !resultOpen;
  const usageReady = auth.me?.account.role === 'owner' || !!(auth.me?.access.counting && auth.me.access.countingUntil && Date.parse(auth.me.access.countingUntil) > serverNow());

  useHostedKeyboard(!resultOpen && snap.ready && usageReady);

  useEffect(() => {
    if (!game.gameOver) setResultHidden(false);
  }, [game.gameOver]);
  useEffect(() => {
    if (!snap.error) return;
    const id = setTimeout(() => hostedStore.dismissError(), 2600);
    return () => clearTimeout(id);
  }, [snap.error]);
  useEffect(() => () => {
    if (armTimer.current) clearTimeout(armTimer.current);
  }, []);
  useEffect(() => {
    if (!resultOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setResultHidden(true);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [resultOpen]);

  const onNewGame = () => {
    if (armed) {
      if (armTimer.current) clearTimeout(armTimer.current);
      setArmed(false);
      hostedStore.newGame();
      return;
    }
    setArmed(true);
    armTimer.current = setTimeout(() => setArmed(false), 2500);
  };

  const last = game.actionHistory[game.actionHistory.length - 1];
  const lastMove = last?.kind === 'CARD' && last.actualMove.type !== 'HOLD' ? last.actualMove : null;
  const recMove = last?.kind === 'CARD' && last.followedRecommendation !== false ? (last.recommendedMove ?? lastMove) : null;
  const deckLeft = game.remainingDeck.reduce((a, b) => a + b, 0);
  const siteName = auth.me?.site.name ?? '52 Private';
  const saveLabel = saveStatus.phase === 'pending' ? 'Saving…' : saveStatus.phase === 'saved' ? 'Saved' : saveStatus.phase === 'failed' || saveStatus.phase === 'unavailable' ? 'Not saved' : '';

  return (
    <div className={`app sp-game has-lobby-drawer${drawerOpen ? ' is-lobby-open' : ''}${!snap.holdMode && recMove?.type === 'HOLD_AND_PLAY' ? ' is-hold-alert' : ''}`}>
      <main className="game">
        <HStats
          siteName={siteName}
          gameLabel={kindInfo.label}
          score={game.currentScore}
          lives={game.livesRemaining}
          holds={game.holdsRemaining}
          deckLeft={deckLeft}
          streak={game.currentStreak}
          perfectAlive={game.perfectRunStillPossible && game.cardsProcessed > 0 && (kindInfo.features.holds || game.bustsUsed === 0)}
          maxLives={kindInfo.rules.maxLives}
          maxHolds={kindInfo.rules.maxHolds}
          knownNext={session.knownNext ?? null}
          nextCardMode={snap.nextCardMode}
          timer={<SubscriptionTimer compact />}
          menu={
            <button type="button" className="menu-btn" aria-label="Menu" onClick={onMenu}>
              <span />
              <span />
              <span />
            </button>
          }
        />
        <EngineTabs engines={snap.engines} current={snap.engine} />
        {snap.ready && !usageReady && <div className="sp-banner">Connecting access timer…</div>}
        {!snap.ready && <div className="sp-banner">Loading your game…</div>}
        {snap.ready && !snap.engine && <div className="sp-banner is-warn">No engine is available to your account right now.</div>}
        <HRecommendation
          game={game}
          rec={session.lastRecommendation}
          pending={snap.pending}
          error={snap.error}
          holdMode={snap.holdMode}
          nextCardMode={snap.nextCardMode}
          knownNext={session.knownNext ?? null}
          recovery={session.lastRecovery ?? null}
          recoveryOffer={session.recoveryOffer ?? null}
          blitz={kindInfo.features.wild}
        />
        <HCardPad remaining={game.remainingDeck} rankCount={kindInfo.rules.deckComposition.length} tenLabel={kindInfo.tenLabel} nextCardMode={snap.nextCardMode} waiting={snap.pending !== null || !snap.ready || !usageReady} />
        <HBoard columns={game.columns} deck={game.remainingDeck} lastMove={lastMove} recommendedMove={snap.holdMode ? null : recMove} holdMode={snap.holdMode} flashes={snap.flashes} />
        <div className="sp-statusline" aria-live="polite">
          <span className={`sp-save sp-save--${saveStatus.phase}`} title={saveStatus.message ?? ''}>
            {saveLabel}
          </span>
          {(saveStatus.phase === 'failed' || saveStatus.phase === 'unavailable') && (
            <button type="button" className="sp-link" onClick={() => hostedStore.history?.retry()}>
              retry
            </button>
          )}
          {snap.engine && <span className="sp-engine">{snap.engine.name}</span>}
        </div>
        <HControls
          canUndo={session.past.length > 0 || snap.pending !== null}
          holdsLeft={game.holdsRemaining}
          holdMode={snap.holdMode}
          hasHolds={kindInfo.features.holds}
          hasNextCard={kindInfo.features.nextCard}
          nextCardMode={snap.nextCardMode}
          knownNext={!!session.knownNext}
          hasGameUndo={kindInfo.features.gameUndo}
          canGameUndo={hostedStore.canGameUndo()}
          onHistory={() => navigate('history')}
          newGameArmed={armed}
          onNewGame={onNewGame}
        />
      </main>
      <LobbyDrawer open={drawerOpen} onToggle={onLobbyToggle} />
      {resultOpen && <GameOverSheet game={game} blitz={kindInfo.features.wild} saveStatus={saveStatus} onHide={() => setResultHidden(true)} />}
      {game.gameOver && resultHidden && (
        <button type="button" className="result-pill sp-result-pill" onClick={() => setResultHidden(false)}>
          RESULT
        </button>
      )}
    </div>
  );
}

