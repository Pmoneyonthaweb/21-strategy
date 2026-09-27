/**
 * CHALLENGER ENGINES of the Coach – variants of the production engine ("Optimal") that the Coach can run on the side:
 * on the recorded deck of a finished game (what would this engine have scored?) and in paired practice against
 * production on identical fresh decks. None of them touches the live input path. Every challenger is the production
 * search (OPTIMAL_SIM_SEARCH, deterministic node budgets) with ONE documented change – the test suite checks that the
 * configurations differ from production in the intended fields only.
 *
 *  optimal6      the engine shipped 2026-09-25/26 (optimal-6): production's search WITH the no-avoidable-bust rule at
 *                every ply – exactly benchmark engine `optimal6` of scripts/engines.ts (OPTIMAL_SIM_SEARCH without the
 *                explicit `safetyTieBreak: false` of OPEN_STREAK – optimal-6 left it unset, so it follows
 *                safetyFilter – plus SAFE_STREAK);
 *  search2x      twice the search nodes per decision (16,000 instead of 8,000);
 *  endgame13     the exact endgame solver takes over with 13 cards left instead of 12;
 *  perfectGuard  the same search, but the POLICY believes the Perfect bonus pays 2,000 instead of 1,000 (it guards
 *                the no-bust run harder). Games are always SCORED with the real rules.
 */
import type { ChallengerId, ChallengerInfo } from '../coach/types';
import { OPTIMAL_SIM_SEARCH, SAFE_STREAK, type SearchConfig } from '../engine/strategyEngineV2';
import { withRules, type GameRules } from './gameRules';

export interface ChallengerConfig {
  readonly search: SearchConfig;
  /** The rules the POLICY decides with when they differ from the real rules (the game is scored with the real rules). */
  readonly policyRules?: GameRules;
}

export const CHALLENGERS: readonly ChallengerInfo[] = [
  {
    id: 'optimal6',
    label: 'Never bust on purpose',
    description: 'The engine that shipped before the current one: it never takes a bust while a safe lane or a STAY exists.',
    costFactor: 1,
  },
  {
    id: 'search2x',
    label: 'Twice the search',
    description: 'Thinks twice as long on every card (16,000 search nodes instead of 8,000); otherwise identical.',
    costFactor: 2,
  },
  {
    id: 'endgame13',
    label: 'Exact endgame from 13 cards',
    description: 'Solves the end of the deck exactly one card earlier (from 13 cards left instead of 12).',
    costFactor: 3,
  },
  {
    id: 'perfectGuard',
    label: 'Guard the Perfect run',
    description: 'Plays as if the Perfect bonus were worth 2,000 instead of 1,000, so it protects a bust-free deck harder.',
    costFactor: 1,
  },
];

const PERFECT_GUARD_RULES = withRules({ perfectDeckBonus: 2000 });

/** Search configuration (and, for a belief challenger, the policy's rules) of a challenger. Throws on an unknown id. */
export function challengerConfig(id: ChallengerId): ChallengerConfig {
  switch (id) {
    case 'optimal6': {
      const { safetyTieBreak: _open, ...open } = OPTIMAL_SIM_SEARCH;
      return { search: { ...open, ...SAFE_STREAK } };
    }
    case 'search2x':
      return { search: { ...OPTIMAL_SIM_SEARCH, nodeBudget: OPTIMAL_SIM_SEARCH.nodeBudget * 2 } };
    case 'endgame13':
      return { search: { ...OPTIMAL_SIM_SEARCH, endgame: { ...OPTIMAL_SIM_SEARCH.endgame!, maxCards: 13 } } };
    case 'perfectGuard':
      return { search: OPTIMAL_SIM_SEARCH, policyRules: PERFECT_GUARD_RULES };
    default: {
      const never: never = id;
      throw new Error(`Unknown challenger "${String(never)}"`);
    }
  }
}

export function challengerInfo(id: ChallengerId): ChallengerInfo {
  const info = CHALLENGERS.find((c) => c.id === id);
  if (!info) throw new Error(`Unknown challenger "${id}"`);
  return info;
}
