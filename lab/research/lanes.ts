/**
 * Shared lane-shape predicates for diagnosis and the Hold-reset candidate.
 *
 * These are descriptions of the visible board only. They never enter the game
 * score and never change the legality of a move; they decide whether a lane is
 * worth spending a Hold on, and whether a diagnosis cares about it.
 */
import { unpackCode } from '../../src/engine/columnTable';

/** A lane that can only still take an ace: 2+ cards at a hard total of 20. */
export function isDeadLane(code: number): boolean {
  if (code === 0) return false;
  const u = unpackCode(code);
  return u.cardCount >= 2 && u.hardTotal === 20;
}

/**
 * A lane is a defensible Hold target when its useful futures are nearly gone:
 * a dead 20, a short lane already at 19+, or a clogged lane at 17+.
 * A four-card lane under 12 is explicitly NOT weak: it is a five-card award
 * opportunity, and clearing it would spend a Hold to destroy value.
 */
export function isWeakLane(code: number): boolean {
  if (code === 0) return false;
  const u = unpackCode(code);
  if (u.cardCount >= 4 && u.hardTotal <= 11) return false;
  if (u.hardTotal === 20) return true;
  if (u.cardCount >= 2 && u.hardTotal >= 19) return true;
  return u.cardCount >= 3 && u.hardTotal >= 17;
}

/** Lanes with >=3 cards and a hard total >= 18 (the diagnosis' clogged column). */
export function cloggedLanes(codes: Int32Array): number {
  let n = 0;
  for (const code of codes) {
    if (code === 0) continue;
    const u = unpackCode(code);
    if (u.cardCount >= 3 && u.hardTotal >= 18) n++;
  }
  return n;
}

export function deadLaneCount(codes: Int32Array): number {
  let n = 0;
  for (const code of codes) if (isDeadLane(code)) n++;
  return n;
}
