/**
 * BLACKJACK ARENA – card alphabet. Deliberately separate from the four-column game's `RANKS` (which merges every
 * ten-value card into one "T"): blackjack needs 10 / J / Q / K apart for pair legality, while every numerical
 * calculation groups them as one ten-value class. Suits never matter (no confirmed rule uses them).
 */
export const BJ_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
export type BjRank = (typeof BJ_RANKS)[number];
/** Index into BJ_RANKS / 13-entry count arrays. */
export type BjRankIndex = number;
export const BJ_RANK_COUNT = 13;

/** The ten numerical groups used by every probability calculation: A, 2…9, T (= 10/J/Q/K together). */
export const GROUP_COUNT = 10;
export const GROUP_ACE = 0;
export const GROUP_TEN = 9;
/** Blackjack value of a group with the Ace counted as 1 (soft totals are a property of a hand, not a card). */
export const GROUP_VALUE: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function bjRankIndex(rank: BjRank): BjRankIndex {
  const i = (BJ_RANKS as readonly string[]).indexOf(rank);
  if (i < 0) throw new Error(`Unknown blackjack rank ${rank}`);
  return i;
}

export function bjRankAt(index: BjRankIndex): BjRank {
  const r = BJ_RANKS[index];
  if (r === undefined) throw new Error(`Invalid blackjack rank index ${index}`);
  return r;
}

export function isBjRank(x: unknown): x is BjRank {
  return typeof x === 'string' && (BJ_RANKS as readonly string[]).includes(x);
}

/** Group (0 = A … 8 = 9, 9 = ten-value) of a rank index. */
export function groupOf(rankIndex: BjRankIndex): number {
  return rankIndex >= 9 ? GROUP_TEN : rankIndex;
}

export function isTenValueIndex(rankIndex: BjRankIndex): boolean {
  return rankIndex >= 9;
}

/** Hard value (Ace = 1) of a rank index. */
export function rankIndexValue(rankIndex: BjRankIndex): number {
  return GROUP_VALUE[groupOf(rankIndex)]!;
}

/** 13-entry rank counts → 10-entry group counts. */
export function groupCounts(unseen: readonly number[]): number[] {
  const g = new Array<number>(GROUP_COUNT).fill(0);
  for (let i = 0; i < BJ_RANK_COUNT; i++) g[groupOf(i)]! += unseen[i] ?? 0;
  return g;
}

/** Fresh shoe: 4 copies of every rank per deck. */
export function fullShoe(decks: number): number[] {
  return new Array<number>(BJ_RANK_COUNT).fill(4 * decks);
}

export function sumArray(xs: readonly number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s;
}

/**
 * Keyboard → rank. A = Ace, 2–9, 0 / T = 10, J, Q, K. "1" is deliberately not accepted (typing "10" must not enter
 * an Ace and a 10). Works for upper and lower case.
 */
export function keyToBjRank(key: string): BjRank | null {
  switch (key) {
    case 'a':
    case 'A':
      return 'A';
    case '0':
    case 't':
    case 'T':
      return '10';
    case 'j':
    case 'J':
      return 'J';
    case 'q':
    case 'Q':
      return 'Q';
    case 'k':
    case 'K':
      return 'K';
    case '2':
    case '3':
    case '4':
    case '5':
    case '6':
    case '7':
    case '8':
    case '9':
      return key;
    default:
      return null;
  }
}

export const KEY_HINT: Readonly<Record<BjRank, string>> = { A: 'A', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9', '10': '0', J: 'J', Q: 'Q', K: 'K' };
