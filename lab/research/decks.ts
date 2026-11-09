/**
 * Frozen deck roles.
 *
 * Each role has its own seed, so the deck sets are disjoint by construction; the
 * guard below also compares every generated deck hash and refuses overlapping
 * sets. Seeds are stored in the run manifest and never regenerated implicitly.
 */
import { GAME_RULES } from '../../src/config/gameRules';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { hash } from './hash';

export const DECK_ROLES = [
  'smoke',
  'discovery',
  'tuning',
  'validation',
  'holdout',
  'setup-discovery',
  'setup-tuning',
  'setup-confirm',
  'hold-discovery',
  'hold-tuning',
  'hold-confirm',
  'search-discovery',
  'search-tuning',
  'search-confirm',
  'discover-diagnosis',
  'discover-development',
  'discover-validation',
  'discover-confirmation',
] as const;
export type DeckRole = (typeof DECK_ROLES)[number];

/**
 * Seeds allocated for the November 2026 decision-lab. None of these seeds appears
 * in the archived verified runs (which used 520260029, 520260030, 2026103001/2
 * and the validation ranges 110000+, 310000+, 450000+, 470000+, 490000+).
 */
export const ROLE_SEEDS: Readonly<Record<DeckRole, number>> = Object.freeze({
  smoke: 2_111_010,
  discovery: 2_111_011,
  tuning: 2_111_012,
  validation: 2_111_013,
  holdout: 2_111_014,
  'setup-discovery': 2_111_020,
  'setup-tuning': 2_111_021,
  'setup-confirm': 2_111_022,
  'hold-discovery': 2_111_030,
  'hold-tuning': 2_111_031,
  'hold-confirm': 2_111_032,
  'search-discovery': 2_111_040,
  'search-tuning': 2_111_041,
  'search-confirm': 2_111_042,
  'discover-diagnosis': 2_111_050,
  'discover-development': 2_111_051,
  'discover-validation': 2_111_052,
  'discover-confirmation': 2_111_053,
});

export interface DeckSet {
  readonly role: DeckRole;
  readonly seed: number;
  readonly startIndex: number;
  readonly count: number;
}

export function deckFor(seed: number, index: number): Uint8Array {
  if (!Number.isInteger(seed) || !Number.isInteger(index) || index < 0) throw new Error('Invalid deck seed/index');
  return shuffledDeckIndices(createRng(deriveSeed(seed, index)), GAME_RULES);
}

export function deckHash(order: Uint8Array): string {
  return hash([...order]);
}

export function deckHashes(set: DeckSet): string[] {
  if (!Number.isInteger(set.count) || set.count < 1) throw new Error('Invalid deck count');
  return Array.from({ length: set.count }, (_, i) => deckHash(deckFor(set.seed, set.startIndex + i)));
}

export interface DeckCollision {
  readonly role: DeckRole;
  readonly other: DeckRole;
  readonly count: number;
}

/** Throws when two roles share any deck. Returns the number of decks compared. */
export function assertDisjoint(sets: readonly DeckSet[]): { compared: number; byRole: Record<string, number> } {
  const seen = new Map<string, DeckRole>();
  const byRole: Record<string, number> = {};
  let compared = 0;
  for (const set of sets) {
    byRole[set.role] = set.count;
    for (let i = 0; i < set.count; i++) {
      const h = deckHash(deckFor(set.seed, set.startIndex + i));
      const owner = seen.get(h);
      if (owner !== undefined && owner !== set.role) {
        throw new Error(`Deck collision between roles "${owner}" and "${set.role}" at index ${i}`);
      }
      seen.set(h, set.role);
      compared++;
    }
  }
  return { compared, byRole };
}

/** True when the deck multiset is exactly the rules' composition (no missing/extra rank). */
export function deckCompositionOk(order: Uint8Array): boolean {
  const counts = new Array<number>(GAME_RULES.deckComposition.length).fill(0);
  for (const r of order) {
    if (!Number.isInteger(r) || r < 0 || r >= counts.length) return false;
    counts[r]!++;
  }
  return counts.every((n, r) => n === GAME_RULES.deckComposition[r]);
}
