/**
 * BLACKJACK ARENA – the count state. Three quantities are kept apart because the game's own counters define them
 * differently:
 *
 *   unseen[rank]   – copies of each rank whose identity has NOT been observed yet (the game's ace / ten counters);
 *   undealt        – physical cards still in the shoe (the game's deck counter: it drops on a face-down deal too);
 *   unknownDealt   – cards already dealt whose rank is still unknown (hidden second card, hole card, a card the
 *                    dealer never revealed, a burned card).
 *
 * Invariant: Σ unseen = undealt + unknownDealt. The unseen pool is what every probability is computed from; a
 * hidden card is one of its members, never zero, and never subtracted twice.
 */
import { BJ_RANK_COUNT, bjRankAt, fullShoe, groupCounts, sumArray, type BjRankIndex } from './cards';

export interface CountState {
  readonly unseen: readonly number[];
  readonly undealt: number;
  readonly unknownDealt: number;
  /** Every rank observed so far, in the order it was observed. */
  readonly seen: readonly BjRankIndex[];
}

export function initialCount(decks: number): CountState {
  const unseen = fullShoe(decks);
  return { unseen, undealt: sumArray(unseen), unknownDealt: 0, seen: [] };
}

export class CountError extends Error {}

/** A card leaves the shoe face down: the deck counter drops, the pool does not change. */
export function dealHidden(c: CountState, n = 1): CountState {
  if (c.undealt < n) throw new CountError(`Shoe exhausted: ${c.undealt} undealt, ${n} needed`);
  return { ...c, undealt: c.undealt - n, unknownDealt: c.unknownDealt + n };
}

/** A card already dealt face down is turned over: its rank leaves the pool, the deck counter is unchanged. */
export function revealRank(c: CountState, rank: BjRankIndex): CountState {
  if (c.unknownDealt < 1) throw new CountError('No hidden card to reveal');
  const left = c.unseen[rank] ?? 0;
  if (left < 1) throw new CountError(`No ${bjRankAt(rank)} remains unseen`);
  const unseen = c.unseen.slice();
  unseen[rank] = left - 1;
  return { unseen, undealt: c.undealt, unknownDealt: c.unknownDealt - 1, seen: [...c.seen, rank] };
}

/** A card is dealt face up: deck counter and pool both drop by one. */
export function dealVisible(c: CountState, rank: BjRankIndex): CountState {
  return revealRank(dealHidden(c, 1), rank);
}

/** Σ unseen must equal undealt + unknownDealt and nothing may be negative. Returns the violation, or null. */
export function countInvariant(c: CountState): string | null {
  if (c.unseen.length !== BJ_RANK_COUNT) return `unseen has ${c.unseen.length} ranks`;
  if (c.undealt < 0) return 'undealt is negative';
  if (c.unknownDealt < 0) return 'unknown dealt is negative';
  for (let i = 0; i < BJ_RANK_COUNT; i++) if ((c.unseen[i] ?? -1) < 0) return `${bjRankAt(i)} count is negative`;
  const pool = sumArray(c.unseen);
  if (pool !== c.undealt + c.unknownDealt) return `pool ${pool} ≠ undealt ${c.undealt} + unknown ${c.unknownDealt}`;
  return null;
}

export function poolSize(c: CountState): number {
  return c.undealt + c.unknownDealt;
}

export function unseenAces(c: CountState): number {
  return c.unseen[0] ?? 0;
}

export function unseenTens(c: CountState): number {
  return (c.unseen[9] ?? 0) + (c.unseen[10] ?? 0) + (c.unseen[11] ?? 0) + (c.unseen[12] ?? 0);
}

export function unseenGroups(c: CountState): number[] {
  return groupCounts(c.unseen);
}
