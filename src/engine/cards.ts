import { RANKS, type Rank, type RankIndex } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';

/**
 * Blackjack value with Aces counted as 1 (the "hard" value). W (the wild black Jack) is 0: a wild never stays in a
 * column, so its value is never summed – the wild semantics come with the Blitz preset, not with this table.
 */
export const RANK_VALUES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0];

export const ACE: RankIndex = 0;
export const SEVEN: RankIndex = 6;
export const TEN: RankIndex = 9;
/** The wild black Jack (only present in presets with an 11-entry deckComposition). */
export const WILD: RankIndex = 10;

const RANK_TO_INDEX: Readonly<Record<Rank, RankIndex>> = {
  A: 0,
  '2': 1,
  '3': 2,
  '4': 3,
  '5': 4,
  '6': 5,
  '7': 6,
  '8': 7,
  '9': 8,
  T: 9,
  W: 10,
};

export function rankIndex(rank: Rank): RankIndex {
  return RANK_TO_INDEX[rank];
}

export function rankAt(index: RankIndex): Rank {
  const r = RANKS[index];
  if (r === undefined) throw new Error(`Invalid rank index ${index}`);
  return r;
}

export function rankValue(rank: Rank): number {
  return RANK_VALUES[RANK_TO_INDEX[rank]]!;
}

/** Display label: T is shown as "10", W as "WILD J". */
export function rankLabel(rank: Rank): string {
  if (rank === 'T') return '10';
  if (rank === 'W') return 'WILD J';
  return rank;
}

/** Plural label used in error messages, e.g. "7s", "Aces", "10-value cards". */
export function rankPlural(rank: Rank): string {
  if (rank === 'A') return 'ACES';
  if (rank === 'T') return '10-VALUE CARDS';
  if (rank === 'W') return 'WILD JACKS';
  return `${rank}s`;
}

export function isRank(value: unknown): value is Rank {
  return typeof value === 'string' && (RANKS as readonly string[]).includes(value);
}

/**
 * Keyboard → rank. Works without any focused input.
 * A = Ace, 2-9, 0 / T = ten-value card.
 * "1" is deliberately NOT Ace: someone typing "10" for a ten must not enter two cards.
 */
/**
 * Keyboard → rank. `blitz`: the 21 Blitz keys as well – B = the wild black Jack (W), J = a RED Jack (an ordinary
 * ten-value card, T). A generic "J" is never accepted for a wild: the colour decides the type, so it must be typed.
 */
export function keyToRankFor(key: string, blitz: boolean): Rank | null {
  if (blitz) {
    if (key === 'b' || key === 'B') return 'W';
    if (key === 'j' || key === 'J') return 'T';
  }
  return keyToRank(key);
}

export function keyToRank(key: string): Rank | null {
  switch (key) {
    case 'a':
    case 'A':
      return 'A';
    case '0':
    case 't':
    case 'T':
      return 'T';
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

export function fullDeckCounts(rules: GameRules = GAME_RULES): number[] {
  return [...rules.deckComposition];
}

export function sumCounts(counts: readonly number[]): number {
  let n = 0;
  for (const c of counts) n += c;
  return n;
}

// ---------------------------------------------------------------------------
// Deterministic RNG (for practice decks, simulations and reproducible tests)
// ---------------------------------------------------------------------------

/** mulberry32 – tiny, fast, good enough for card shuffling. Returns [0,1). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mix a base seed with a game index so each simulated game has an independent, reproducible deck. */
export function deriveSeed(baseSeed: number, index: number): number {
  let h = (baseSeed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Shuffled deck as rank indices (Fisher–Yates). Writes into `out` when provided. */
export function shuffledDeckIndices(rng: () => number, rules: GameRules = GAME_RULES, out?: Uint8Array): Uint8Array {
  const size = sumCounts(rules.deckComposition);
  const deck = out && out.length === size ? out : new Uint8Array(size);
  let k = 0;
  for (let r = 0; r < rules.deckComposition.length; r++) {
    const c = rules.deckComposition[r]!;
    for (let i = 0; i < c; i++) deck[k++] = r;
  }
  for (let i = size - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i]!;
    deck[i] = deck[j]!;
    deck[j] = tmp;
  }
  return deck;
}

export function shuffledDeck(rng: () => number, rules: GameRules = GAME_RULES): Rank[] {
  return Array.from(shuffledDeckIndices(rng, rules), (i) => rankAt(i));
}

const SUITS = ['♠', '♥', '♦', '♣'] as const;
const TEN_FACES = ['10', 'J', 'Q', 'K'] as const;

/** Cosmetic face for practice mode (suits never matter to the strategy). A wild is always a black Jack. */
export function cosmeticFace(rank: Rank, rng: () => number, blitz = false): { face: string; suit: string; red: boolean } {
  if (rank === 'W') return { face: 'J', suit: rng() < 0.5 ? '♠' : '♣', red: false };
  let suit = SUITS[Math.floor(rng() * 4)]!;
  const face = rank === 'T' ? TEN_FACES[Math.floor(rng() * 4)]! : rank;
  // 21 Blitz: an ordinary ten-value Jack is RED (the black Jacks are the wilds) – two red Jacks among 14 ten-value cards
  if (blitz && face === 'J') suit = rng() < 0.5 ? '♥' : '♦';
  return { face, suit, red: suit === '♥' || suit === '♦' };
}
