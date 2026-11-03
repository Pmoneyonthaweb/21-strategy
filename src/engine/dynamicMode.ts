/**
 * DYNAMIC STRATEGY MODE (phase 4 experiment).
 *
 * Instead of one strategy for the whole game, pick the expert per decision from MEASURABLE state
 * variables – never from the card number. A "regime" is a predicate over those variables; a dynamic
 * policy is an ordered list of (regime → expert) rules on top of a default expert.
 *
 * An expected-score maximiser is already risk-neutral-optimal given its own value estimates, so a
 * different expert can only help where the default's estimates are systematically off. Whether that
 * is the case in any regime is an empirical question – answered with paired benchmarks
 * (README, phase 4). Nothing here is enabled in the live app unless such a benchmark says so.
 */
import { F_BUST, RANK_STRIDE } from './columnTable';
import type { CompactRules, CompactState } from './compactGame';
import { computeChainStats } from './chainReadiness';

export interface StateVars {
  readonly cardsRemaining: number;
  readonly livesRemaining: number;
  readonly holdsRemaining: number;
  readonly streak: number;
  readonly perfectAlive: boolean;
  readonly armedLanes: number;
  readonly premiumArmed: number;
  readonly deadLanes: number;
  readonly emptyLanes: number;
  /** Immediate scoring outs / cards remaining, and the exact 2- and 3-card chain probabilities. */
  readonly p1: number;
  readonly p2: number;
  readonly p3: number;
  /** P(the next card has no safe lane) – the threat to the Perfect run / a life. */
  readonly pStuck: number;
  /** P(the next card has at most one safe lane). */
  readonly pFragile: number;
}

export function stateVars(s: CompactState, cr: CompactRules): StateVars {
  const T = cr.table;
  const C = computeChainStats(s.cols, s.deck, s.n, s.streak, cr, 3);
  const armedLanes = C.armedLanes;
  const premiumArmed = C.premiumArmed;
  const deadLanes = C.deadLanes;
  const p1 = C.p1;
  const p2 = C.p2;
  const p3 = C.p3;
  let empties = 0;
  for (let c = 0; c < s.cols.length; c++) if (s.cols[c] === 0) empties++;
  let stuck = 0;
  let fragile = 0;
  for (let r = 0; r < cr.nr; r++) {
    const k = s.deck[r]!;
    if (k === 0) continue;
    let safe = empties;
    for (let c = 0; c < s.cols.length; c++) if (s.cols[c] !== 0 && !(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) safe++;
    if (safe === 0) stuck += k;
    if (safe <= 1) fragile += k;
  }
  const inv = s.n > 0 ? 1 / s.n : 0;
  return {
    cardsRemaining: s.n,
    livesRemaining: cr.maxLives - s.busts,
    holdsRemaining: s.holds,
    streak: s.streak,
    perfectAlive: s.busts === 0 && (!cr.perfectRequiresNoHolds || s.holdsUsed === 0),
    armedLanes,
    premiumArmed,
    deadLanes,
    emptyLanes: empties,
    p1,
    p2,
    p3,
    pStuck: stuck * inv,
    pFragile: fragile * inv,
  };
}

export const REGIMES = {
  /** The Perfect bonus is alive and the next card has a real chance of having no safe lane. */
  PERFECT_IN_DANGER: (v: StateVars) => v.perfectAlive && (v.pStuck >= 0.08 || (v.holdsRemaining === 0 && v.pStuck >= 0.03)),
  /** No STAY left, or down to the last life. */
  LOW_RESOURCES: (v: StateVars) => v.holdsRemaining === 0 || v.livesRemaining <= 1,
  /** Everything in hand and a healthy board: room for ambitious chain construction. */
  HIGH_RESOURCES: (v: StateVars) => v.holdsRemaining >= 2 && v.livesRemaining >= 3 && v.deadLanes === 0 && v.pFragile < 0.15,
  /** A streak is alive: the next score pays a bonus. */
  ACTIVE_STREAK: (v: StateVars) => v.streak >= 1,
  /** Nothing armed yet: development / flexibility decisions. */
  BUILDING: (v: StateVars) => v.streak === 0 && v.armedLanes <= 1,
  /** A premium hand (five-card / five-card 21 / 7-7-7) is one card away. */
  PREMIUM_PENDING: (v: StateVars) => v.premiumArmed >= 1,
  /** Two or more lanes armed with a meaningful 2-chain probability: chain-firing decisions. */
  CHAIN_READY: (v: StateVars) => v.armedLanes >= 2 && v.p2 >= 0.1,
} as const;
export type RegimeId = keyof typeof REGIMES;

/** Ordered (regime → expert index) rules; the first matching rule wins, otherwise expert 0. */
export type DynamicRules = readonly (readonly [RegimeId, number])[];

export function pickExpert(rules: DynamicRules, s: CompactState, cr: CompactRules): number {
  if (rules.length === 0) return 0;
  const v = stateVars(s, cr);
  for (const [regime, expert] of rules) if (REGIMES[regime](v)) return expert;
  return 0;
}
