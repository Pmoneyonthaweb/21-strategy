/**
 * Desktop shortcuts – the same keys as the local app: A, 2–9, 0/T = ten (Blitz: J red Jack, B wild, N next card,
 * Z game Undo), Q W E R = move the last card to C1–C4 (or pick the Hold column), H = Hold mode,
 * Backspace / U = Undo, Esc = cancel. Held keys and browser shortcuts never touch the game.
 */
import { useEffect } from 'react';
import { keyToRankFor } from '../engine/cards';
import { hostedStore } from './hostedGameStore';

const COLUMN_KEYS: Record<string, number> = { q: 0, w: 1, e: 2, r: 3 };

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

export function useHostedKeyboard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (e.target instanceof HTMLElement && e.target.closest('[data-lobby-controls]')) return;
      if ((e.key === ' ' || e.key === 'Enter') && e.target instanceof HTMLElement && e.target.closest('button, a[href], [role="button"]')) return;
      const features = hostedStore.getSnapshot().kindInfo.features;
      const rank = keyToRankFor(e.key, features.wild);
      const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const col = COLUMN_KEYS[lower];
      const handled = rank !== null || col !== undefined || (lower === 'h' && features.holds) || (lower === 'n' && features.nextCard) || (lower === 'z' && features.gameUndo) || lower === 'u' || e.key === 'Backspace' || e.key === 'Escape';
      if (!handled) return;
      e.preventDefault();
      if (e.repeat) return;
      if (rank) return hostedStore.enterCard(rank, 'key');
      if (col !== undefined) return hostedStore.tapColumn(col, 'key');
      if (lower === 'h') return hostedStore.toggleHoldMode();
      if (lower === 'n') return hostedStore.toggleNextCardMode();
      if (lower === 'z') return hostedStore.gameUndo();
      if (lower === 'u' || e.key === 'Backspace') return hostedStore.undo();
      if (e.key === 'Escape') return hostedStore.cancelModes();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}

