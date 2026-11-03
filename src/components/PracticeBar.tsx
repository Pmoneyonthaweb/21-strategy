import { memo, useEffect } from 'react';
import { gameStore, type PracticeState } from '../hooks/gameStore';

/** Practice Mode: shows the dealt card; the player enters it (or it auto-advances). */
export const PracticeBar = memo(function PracticeBar({ practice, index, gameOver }: { practice: PracticeState; index: number; gameOver: boolean }) {
  const face = practice.faces[index];
  useEffect(() => {
    if (practice.mode !== 'auto' || gameOver) return;
    const id = setTimeout(() => gameStore.enterPracticeCard(), practice.autoMs);
    return () => clearTimeout(id);
  }, [practice.mode, practice.autoMs, index, gameOver]);

  return (
    <section className="practice" aria-label="Practice card">
      <div className="practice__label">
        PRACTICE <span>{Math.min(index + 1, practice.order.length)}/{practice.order.length}</span>
      </div>
      {face && !gameOver ? (
        <div className={`practice__card${face.red ? ' is-red' : ''}`} key={index}>
          <span className="practice__face">{face.face}</span>
          <span className="practice__suit">{face.suit}</span>
        </div>
      ) : (
        <div className="practice__card is-done">✓</div>
      )}
      <div className="practice__modes">
        <button type="button" className={practice.mode === 'tap' ? 'is-on' : ''} onClick={() => gameStore.setPracticeMode('tap')}>
          Tap
        </button>
        <button type="button" className={practice.mode === 'auto' ? 'is-on' : ''} onClick={() => gameStore.setPracticeMode('auto')}>
          Auto
        </button>
        {practice.mode === 'auto' && (
          <select
            aria-label="Auto-advance interval"
            value={practice.autoMs}
            onChange={(e) => gameStore.setPracticeMode('auto', Number(e.target.value))}
          >
            {[1000, 1500, 2000, 2500, 3500, 5000].map((ms) => (
              <option key={ms} value={ms}>
                {ms / 1000}s
              </option>
            ))}
          </select>
        )}
        <button type="button" onClick={() => gameStore.stopPractice()}>
          Exit
        </button>
      </div>
    </section>
  );
});
