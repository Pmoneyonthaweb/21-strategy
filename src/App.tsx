import { useEffect, useState } from 'react';
import { gameStore, useGameSnapshot, useHistoryStatus } from './hooks/gameStore';
import { settingsStore, useSettings } from './hooks/settingsStore';
import { useGameKeyboard } from './hooks/useKeyboard';
import { GameStats } from './components/GameStats';
import { Recommendation } from './components/Recommendation';
import { CardInput } from './components/CardInput';
import { ColumnBoard } from './components/ColumnBoard';
import { DeckCounter } from './components/DeckCounter';
import { Controls } from './components/Controls';
import { DebugPanel } from './components/DebugPanel';
import { PracticeBar } from './components/PracticeBar';
import { TimerDisplay } from './components/TimerDisplay';
import { GameOverSheet, TimerSummarySheet } from './components/Overlays';
import { MenuSheet, type View } from './components/MenuSheet';
import { ReplayView } from './components/ReplayView';
import { SimulationLab } from './components/SimulationLab';
import { ResultsTracker } from './components/ResultsTracker';
import { HistoryView } from './components/HistoryView';
import { CoachView } from './components/CoachView';
import { replayDocument, replayFileName } from './replay/exportBundle';
import { downloadFile } from './lib/download';
import { BlackjackArena } from './blackjack/BlackjackArena';

/** The game in progress as a single JSON file – the escape hatch when saving to History failed. */
function downloadCurrentReplay(): boolean {
  const record = gameStore.history.buildCurrent();
  if (record === null) return false;
  return downloadFile(replayFileName(record), replayDocument(record), 'application/json');
}

export function App() {
  const snap = useGameSnapshot();
  const settings = useSettings();
  const saveStatus = useHistoryStatus();
  const [requestedView, setView] = useState<View>('play');
  // The Simulation Lab is development tooling: it only exists behind the developer toggle.
  const view: View = requestedView === 'lab' && !settings.debug ? 'play' : requestedView;
  const [menu, setMenu] = useState(false);
  /** The result sheet can be dismissed to inspect the final board; it stays dismissed until the game restarts. */
  const [resultHidden, setResultHidden] = useState(false);

  const { session } = snap;
  const game = session.game;
  const resultOpen = game.gameOver && !resultHidden;
  const sheetOpen = resultOpen || snap.timerSummary !== null;

  // Gameplay keys are off while a sheet hides the board (nothing should be entered blind).
  useGameKeyboard(view === 'play' && !menu && !sheetOpen);

  useEffect(() => {
    if (!game.gameOver) setResultHidden(false);
  }, [game.gameOver]);

  useEffect(() => {
    if (!snap.error) return;
    const id = setTimeout(() => gameStore.dismissError(), 2200);
    return () => clearTimeout(id);
  }, [snap.error]);

  useEffect(() => {
    if (!menu && !sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (menu) setMenu(false);
      else if (snap.timerSummary) gameStore.dismissTimerSummary();
      else setResultHidden(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, sheetOpen, snap.timerSummary]);

  const last = game.actionHistory[game.actionHistory.length - 1];
  const lastMove = last?.kind === 'CARD' && last.actualMove.type !== 'HOLD' ? last.actualMove : null;
  const recMove = last?.kind === 'CARD' && last.followedRecommendation !== false ? (last.recommendedMove ?? lastMove) : null;
  const deckLeft = game.remainingDeck.reduce((a, b) => a + b, 0);
  const stateBefore = session.lastRecommendation && last?.kind === 'CARD' ? (session.past[session.past.length - 1] ?? null) : null;

  const menuSheet = menu && <MenuSheet view={view} onView={setView} onClose={() => setMenu(false)} practiceActive={snap.practice !== null} />;

  if (view === 'lab') {
    return (
      <div className="page">
        <SimulationLab onBack={() => setView('play')} />
      </div>
    );
  }
  if (view === 'replay') {
    return (
      <div className="page">
        <ReplayView history={game.actionHistory} title="Current game – replay" onBack={() => setView('play')} />
      </div>
    );
  }
  if (view === 'results') {
    return (
      <div className="page">
        <ResultsTracker onBack={() => setView('play')} />
      </div>
    );
  }
  if (view === 'history') {
    return (
      <div className="page">
        <HistoryView onBack={() => setView('play')} />
      </div>
    );
  }
  if (view === 'coach') {
    return (
      <div className="page">
        <CoachView onBack={() => setView('play')} />
      </div>
    );
  }
  if (view === 'blackjack') {
    return <BlackjackArena onBack={() => setView('play')} />;
  }

  return (
    <div className={`app${settings.debug ? ' has-debug' : ''}${!snap.holdMode && recMove?.type === 'HOLD_AND_PLAY' ? ' is-hold-alert' : ''}`}>
      <main className="game">
        <GameStats
          score={game.currentScore}
          lives={game.livesRemaining}
          holds={game.holdsRemaining}
          deckLeft={deckLeft}
          streak={game.currentStreak}
          perfectAlive={game.perfectRunStillPossible && game.cardsProcessed > 0}
          onMenu={() => setMenu(true)}
          timer={snap.timer ? <TimerDisplay timer={snap.timer} /> : null}
          extra={
            game.gameOver && resultHidden ? (
              <button type="button" className="result-pill" onClick={() => setResultHidden(false)}>
                RESULT
              </button>
            ) : null
          }
        />
        {snap.practice && <PracticeBar practice={snap.practice} index={game.cardsProcessed} gameOver={game.gameOver} />}
        <Recommendation
          game={game}
          rec={session.lastRecommendation}
          error={snap.error}
          showExplanation={settings.showExplanation}
          debug={settings.debug}
          decisionMs={snap.perf.count > 0 ? snap.perf.lastMs : null}
          depth={snap.perf.lastDepth}
          holdMode={snap.holdMode}
        />
        <CardInput remaining={game.remainingDeck} showCount={settings.showDeck} />
        <ColumnBoard
          columns={game.columns}
          deck={game.remainingDeck}
          lastMove={lastMove}
          recommendedMove={snap.holdMode ? null : recMove}
          holdMode={snap.holdMode}
          flashes={snap.flashes}
          showRisk={settings.showExplanation}
        />
        {settings.showDeck && <DeckCounter remaining={game.remainingDeck} />}
        <Controls
          canUndo={session.past.length > 0}
          holdsLeft={game.holdsRemaining}
          holdMode={snap.holdMode}
          practice={snap.practice !== null}
          practiceAuto={snap.practice?.mode === 'auto'}
          timerEnabled={settings.practiceTimer}
          timerRunning={snap.timer !== null}
        />
      </main>
      {settings.debug && (
        <DebugPanel rec={session.lastRecommendation} stateBefore={stateBefore} perf={snap.perf} onClose={() => settingsStore.set({ debug: false })} />
      )}
      {resultOpen && (
        <GameOverSheet
          game={game}
          onReplay={() => setView('replay')}
          onCoach={() => setView('coach')}
          onHide={() => setResultHidden(true)}
          saveStatus={saveStatus}
          onRetrySave={() => gameStore.history.retry()}
          onDownloadReplay={downloadCurrentReplay}
        />
      )}
      {snap.timerSummary && <TimerSummarySheet summary={snap.timerSummary} />}
      {menuSheet}
    </div>
  );
}

