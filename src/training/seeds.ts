/**
 * Fixed, disjoint deck sets. Deck i of a set is `deriveSeed(set.seed, i)`
 * (see engine/cards.ts), so every set is a reproducible stream of shuffles and
 * every strategy evaluated on a set faces IDENTICAL decks (paired comparison).
 *
 *   TRAIN      – data generation, tuning, policy iteration
 *   VALIDATION – model selection / accepting a new policy
 *   TEST       – final untouched evaluation. Never tune on it.
 *
 * Different base seeds give unrelated streams; the sets never share a deck
 * in practice (the mixing function is a 32-bit hash of seed and index).
 */
export interface DeckSet {
  readonly name: 'TRAIN' | 'VALIDATION' | 'TEST';
  readonly seed: number;
  readonly description: string;
}

export const DECK_SETS: Readonly<Record<DeckSet['name'], DeckSet>> = {
  TRAIN: { name: 'TRAIN', seed: 1_000_001, description: 'training / tuning / policy iteration' },
  VALIDATION: { name: 'VALIDATION', seed: 2_000_001, description: 'model selection, acceptance of a new policy' },
  TEST: { name: 'TEST', seed: 3_000_001, description: 'final untouched evaluation – never tune on these decks' },
};

/** The fixed baseline set: the first N decks of TEST. */
export const BASELINE_GAMES = 100_000;

export function deckSetByName(name: string): DeckSet {
  const key = name.toUpperCase() as DeckSet['name'];
  const set = DECK_SETS[key];
  if (!set) throw new Error(`Unknown deck set "${name}" (TRAIN | VALIDATION | TEST)`);
  return set;
}
