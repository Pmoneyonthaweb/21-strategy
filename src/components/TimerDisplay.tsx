import { useEffect, useState } from 'react';
import { gameStore, type TimerState } from '../hooks/gameStore';

function fmt(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Self-ticking countdown: re-renders only itself, never the board. */
export function TimerDisplay({ timer }: { timer: TimerState }) {
  const [nowMs, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t - timer.startedAt >= timer.durationMs) gameStore.endTimerIfRunning();
    }, 200);
    return () => clearInterval(id);
  }, [timer]);
  const left = timer.durationMs - (nowMs - timer.startedAt);
  return (
    <div className={`timer${left < 30_000 ? ' is-low' : ''}`} role="timer" aria-label="Practice timer">
      {fmt(left)}
    </div>
  );
}
