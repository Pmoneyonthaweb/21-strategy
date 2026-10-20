/**
 * Global keyboard input – works without focusing anything.
 *   A = Ace, 2-9, 0 / T = ten-value card
 *   Q W E R = move the most recent card to C1-C4 (or pick the Hold column)
 *   H = Hold mode, Backspace / U = Undo (input correction), Esc = cancel, Space / Enter = practice NEXT
 *   21 Blitz preset only: B = wild black Jack, J = red Jack (a ten), N = "I looked at the next card" (the next rank
 *   key entered is the observed next card), Z = the game's own Undo (the latest placement taken back)
 * Held keys (event.repeat) and browser shortcuts (Ctrl/Cmd/Alt) never touch the game.
 * Space/Enter on a focused button keep their native meaning (activate the button).
 */
import { useEffect } from 'react';
import { keyToRankFor } from '../engine/cards';
import { gameStore } from './gameStore';
import { presetStore } from './presetStore';

const COLUMN_KEYS: Record<string, number> = { q: 0, w: 1, e: 2, r: 3 };

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

export function useGameKeyboard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if ((e.key === ' ' || e.key === 'Enter') && e.target instanceof HTMLElement && e.target.closest('button, a[href], [role="button"]')) {
        return; // native button activation
      }
      const features = presetStore.preset().features;
      const rank = keyToRankFor(e.key, features.wild);
      const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const col = COLUMN_KEYS[lower];
      const handled =
        rank !== null ||
        col !== undefined ||
        (lower === 'h' && features.holds) ||
        (lower === 'n' && features.nextCard) ||
        (lower === 'z' && features.gameUndo) ||
        lower === 'u' ||
        e.key === 'Backspace' ||
        e.key === 'Escape' ||
        ((e.key === ' ' || e.key === 'Enter') && gameStore.getSnapshot().practice !== null);
      if (!handled) return;
      e.preventDefault();
      if (e.repeat) return; // a held key must never enter extra cards
      if (rank) return gameStore.enterCard(rank, 'key');
      if (col !== undefined) return gameStore.tapColumn(col, 'key');
      if (lower === 'h') return gameStore.toggleHoldMode();
      if (lower === 'n') return gameStore.toggleNextCardMode();
      if (lower === 'z') return gameStore.gameUndo();
      if (lower === 'u' || e.key === 'Backspace') return gameStore.undo();
      if (e.key === 'Escape') return gameStore.cancelModes();
      return gameStore.enterPracticeCard();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
