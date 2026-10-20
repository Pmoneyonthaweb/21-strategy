import { memo, useEffect, useRef, useState } from 'react';
import { gameStore } from '../hooks/gameStore';
import { press } from './press';

export interface ControlsProps {
  readonly canUndo: boolean;
  readonly holdsLeft: number;
  readonly holdMode: boolean;
  /** The preset has the Hold action (Triumph). */
  readonly hasHolds: boolean;
  /** 21 Blitz: the next-card and game-Undo controls. */
  readonly hasNextCard: boolean;
  readonly nextCardMode: boolean;
  readonly knownNext: boolean;
  readonly hasGameUndo: boolean;
  readonly canGameUndo: boolean;
  readonly practice: boolean;
  readonly practiceAuto: boolean;
  readonly timerEnabled: boolean;
  readonly timerRunning: boolean;
}

/** NEW GAME needs a second tap within 2.5 s – fast, but no accidental resets. */
function NewGameButton() {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const onPress = () => {
    if (armed) {
      if (timer.current) clearTimeout(timer.current);
      setArmed(false);
      gameStore.newGame();
      return;
    }
    setArmed(true);
    timer.current = setTimeout(() => setArmed(false), 2500);
  };
  return (
    <button type="button" className={`ctl ctl--new${armed ? ' is-armed' : ''}`} {...press(onPress)}>
      {armed ? (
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
  );
}

export const Controls = memo(function Controls(p: ControlsProps) {
  return (
    <footer className="controls">
      <button type="button" className="ctl ctl--undo" aria-label={p.hasGameUndo ? 'Fix input' : 'Undo'} disabled={!p.canUndo} {...press(() => gameStore.undo())}>
        <span aria-hidden="true">↶</span>
        <span className="lbl-long">{p.hasGameUndo ? ' FIX INPUT' : ' UNDO'}</span>
        <span className="kbd">⌫</span>
      </button>
      {p.hasHolds && (
        <button
          type="button"
          className={`ctl ctl--hold${p.holdMode ? ' is-active' : ''}`}
          disabled={p.holdsLeft === 0 && !p.holdMode}
          {...press(() => gameStore.toggleHoldMode())}
        >
          {p.holdMode ? 'CANCEL' : `HOLD ${'●'.repeat(p.holdsLeft)}${'○'.repeat(Math.max(0, 2 - p.holdsLeft))}`}
          <span className="kbd">H</span>
        </button>
      )}
      {p.hasGameUndo && (
        <button type="button" className="ctl ctl--gameundo" aria-label="The game's Undo" disabled={!p.canGameUndo} {...press(() => gameStore.gameUndo())}>
          <span aria-hidden="true">⟲</span>
          <span className="lbl-long"> GAME UNDO</span>
          <span className="lbl-short"> UNDO</span>
          <span className="kbd">Z</span>
        </button>
      )}
      {p.hasNextCard && (
        <button type="button" className={`ctl ctl--next-card${p.nextCardMode ? ' is-active' : ''}${p.knownNext ? ' is-known' : ''}`} {...press(() => gameStore.toggleNextCardMode())}>
          {p.nextCardMode ? 'WHICH CARD?' : p.knownNext ? 'CLEAR NEXT' : 'SAW NEXT'}
          <span className="kbd">N</span>
        </button>
      )}
      {p.practice && (
        <button type="button" className="ctl ctl--next" {...press(() => gameStore.enterPracticeCard())}>
          {p.practiceAuto ? 'SKIP' : 'NEXT'} ▸<span className="kbd">␣</span>
        </button>
      )}
      {p.timerEnabled && !p.timerRunning && (
        <button type="button" className="ctl ctl--timer" {...press(() => gameStore.startTimer())}>
          ⏱ 3:00
        </button>
      )}
      {p.timerEnabled && p.timerRunning && (
        <button type="button" className="ctl ctl--timer" aria-label="Stop timer" {...press(() => gameStore.endTimerIfRunning())}>
          ■<span className="lbl-long"> STOP</span>
        </button>
      )}
      <NewGameButton />
    </footer>
  );
});
