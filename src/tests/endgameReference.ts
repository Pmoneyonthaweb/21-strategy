/**
 * Reference solvers for the endgame tests. They deliberately share NOTHING with the optimised
 * solver except the rules themselves (compactApply + the engine's own move generator):
 *
 *  - bruteForce…  : plain recursion over every card order and every legal move (all Hold/target
 *                   pairs), no memo, no symmetry, no dominance, exact streak. Ground truth.
 *  - naiveMemo…   : the same recursion with a Map keyed on the FULL raw state (unsorted lanes, raw
 *                   codes, exact streak, exact deck). Used where brute force is too slow; it is itself
 *                   checked against brute force on small positions.
 *
 * Values are expected FUTURE points (relative to the banked score) – minus `bustPenalty` per bust when one is given
 * (the safety-first objective of the phase-6 engine).
 */
import { F_BUST, NUM_RANKS } from '../engine/columnTable';
import { compactApply, copyCompact, createCompactState, enumerateMoves, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from '../engine/compactGame';

function moveValueRef(s: CompactState, r: number, m: number, cr: CompactRules, chance: (s: CompactState) => number, bustPenalty = 0): number {
  const snap = createCompactState(s.cols.length);
  copyCompact(s, snap);
  const gained = compactApply(s, r, moveHold(m), moveTarget(m), cr) - (STEP.bust ? bustPenalty : 0);
  const over = STEP.gameOver;
  const v = gained + (over ? 0 : chance(s));
  copyCompact(snap, s);
  return v;
}

function makeChance(cr: CompactRules, memo: Map<string, number> | null, bustPenalty = 0, noAvoidableBust = false): (s: CompactState) => number {
  const chance = (s: CompactState): number => {
    if (s.n <= 0) return 0;
    let key = '';
    if (memo) {
      key = `${Array.from(s.cols).join(',')}|${Array.from(s.deck).join(',')}|${s.holds}|${s.holdsUsed}|${s.busts}|${s.streak}`;
      const hit = memo.get(key);
      if (hit !== undefined) return hit;
    }
    const n = s.n;
    let sum = 0;
    const buf = new Int32Array(64);
    for (let r = 0; r < NUM_RANKS; r++) {
      const c = s.deck[r]!;
      if (c === 0) continue;
      s.deck[r] = c - 1;
      s.n = n - 1;
      const k = enumerateMoves(s, r, 1, cr, buf);
      // the no-avoidable-bust rule: a busting move only when every legal move busts
      const busts = (m: number) => (cr.table.flags[(moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!) * NUM_RANKS + r]! & F_BUST) !== 0;
      let safeExists = false;
      if (noAvoidableBust) for (let i = 0; i < k; i++) if (!busts(buf[i]!)) safeExists = true;
      let best = -Infinity;
      for (let i = 0; i < k; i++) {
        if (safeExists && busts(buf[i]!)) continue;
        const v = moveValueRef(s, r, buf[i]!, cr, chance, bustPenalty);
        if (v > best) best = v;
      }
      s.deck[r] = c;
      s.n = n;
      sum += c * best;
    }
    const v = sum / n;
    if (memo) memo.set(key, v);
    return v;
  };
  return chance;
}

/** Exact expected future points of every move in `moves` for card `r` (already removed from `root.deck`). */
export function referenceValues(root: CompactState, r: number, moves: ArrayLike<number>, cr: CompactRules, useMemo: boolean, bustPenalty = 0, noAvoidableBust = false): number[] {
  const s = createCompactState(root.cols.length);
  copyCompact(root, s);
  const chance = makeChance(cr, useMemo ? new Map() : null, bustPenalty, noAvoidableBust);
  const out: number[] = [];
  for (let i = 0; i < moves.length; i++) out.push(moveValueRef(s, r, moves[i]!, cr, chance, bustPenalty));
  return out;
}
