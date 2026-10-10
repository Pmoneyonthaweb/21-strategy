/**
 * The small red countdown: HHH:MM:SS to the subscription's expiry, counted against the SERVER clock. A display only –
 * when it reaches zero the app re-asks the server, which is the authority; a device clock that is wrong changes
 * nothing because the offset to the server clock is measured on every response.
 */
import { useEffect, useState } from 'react';
import { authStore, serverNow } from '../authStore';

function parts(ms: number): { h: string; m: string; s: string } {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return { h: String(h).padStart(3, '0'), m: String(m).padStart(2, '0'), s: String(s).padStart(2, '0') };
}

export function SubscriptionTimer({ expiresAt, compact = false }: { expiresAt: string | null; compact?: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!expiresAt) return;
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  useEffect(() => {
    if (!expiresAt) return;
    const left = Date.parse(expiresAt) - serverNow();
    if (left <= 0) {
      void authStore.refresh();
      return;
    }
    const id = setTimeout(() => void authStore.refresh(), left + 250);
    return () => clearTimeout(id);
  }, [expiresAt]);
  if (!expiresAt) return null;
  const left = Date.parse(expiresAt) - serverNow();
  const t = parts(left);
  const low = left < 3_600_000;
  return (
    <div className={`sp-timer${low ? ' is-low' : ''}${compact ? ' is-compact' : ''}`} role="timer" aria-label={`Access remaining: ${Number(t.h)} hours, ${Number(t.m)} minutes, ${Number(t.s)} seconds`} title="Time left on your access">
      <span className="sp-timer__part">
        <b>{t.h}</b>
        <small>Hours</small>
      </span>
      <span className="sp-timer__sep">:</span>
      <span className="sp-timer__part">
        <b>{t.m}</b>
        <small>Minutes</small>
      </span>
      <span className="sp-timer__sep">:</span>
      <span className="sp-timer__part">
        <b>{t.s}</b>
        <small>Seconds</small>
      </span>
    </div>
  );
}
