import type React from 'react';

/**
 * Handlers for "act on press" buttons: fire on pointerdown (no click delay,
 * no waiting for release) and ignore the click that follows. Keyboard
 * activation of a focused button (Enter/Space → click with detail 0) still works.
 */
export function press(action: (source: 'pointer' | 'key') => void) {
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      action('pointer');
    },
    onClick: (e: React.MouseEvent) => {
      if (e.detail === 0) action('key');
    },
  };
}
