/**
 * Optional, subtle feedback (OFF by default). Short WebAudio blips + vibration
 * where supported. Never required to use the app; never awaited.
 */
export type FeedbackKind = 'place' | 'score' | 'bust' | 'hold' | 'error';

let ctx: AudioContext | null = null;

const TONES: Record<FeedbackKind, { f: number; ms: number; vib: number | number[]; gain: number }> = {
  place: { f: 660, ms: 28, vib: 8, gain: 0.03 },
  score: { f: 988, ms: 70, vib: [12, 30, 12], gain: 0.05 },
  bust: { f: 196, ms: 160, vib: [60, 40, 60], gain: 0.06 },
  // A Hold needs an extra action in the real game, so its cue is the longest and most distinctive one.
  hold: { f: 440, ms: 260, vib: [90, 50, 90, 50, 180], gain: 0.08 },
  error: { f: 147, ms: 90, vib: 40, gain: 0.05 },
};

export function feedback(kind: FeedbackKind): void {
  const t = TONES[kind];
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(t.vib);
  } catch {
    /* ignore */
  }
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = t.f;
    const start = ctx.currentTime;
    gain.gain.setValueAtTime(t.gain, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + t.ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + t.ms / 1000 + 0.02);
  } catch {
    /* audio unavailable */
  }
}
