/**
 * CHALLENGER ENGINES of the Coach – variants of the production engine ("Optimal") that the Coach can run on the side:
 * on the recorded deck of a finished game (what would this engine have scored?) and in paired practice against
 * production on identical fresh decks. None of them touches the live input path. Every challenger is the production
 * search (OPTIMAL_SIM_SEARCH, deterministic node budgets) with ONE documented change – the test suite checks that the
 * configurations differ from production in the intended fields only.
 *
 *  optimal7      the engine shipped 2026-09-26/28 (optimal-7): the same search WITHOUT the no-deliberate-bust rule –
 *                exactly benchmark engine `optimal7` of scripts/engines.ts (FROZEN_OPTIMAL7_SIM_SEARCH). It shows what
 *                busting on purpose would have scored; production never does it (phase 14);
 *  optimal6      LEGACY id (kept so saved practice ledgers keep reading): optimal-6, production's search with the rule
 *                at every ply but a full-move-list endgame solver – benchmark engine `optimal6`. No longer offered;
 *  p4open        LEGACY id from main's Coach (optimal-7 as a challenger while optimal-6 was production) – same engine
 *                as `optimal7`; kept so saved practice ledgers keep reading;
 *  search2x      twice the search nodes per decision (16,000 instead of 8,000);
 *  endgame13     the exact endgame solver takes over with 13 cards left instead of 12;
 *  perfectGuard  the same search, but the POLICY believes the Perfect bonus pays 2,000 instead of 1,000 (it guards
 *                the no-bust run harder). Games are always SCORED with the real rules.
 */
import type { ChallengerId, ChallengerInfo } from '../coach/types';
import { FROZEN_OPTIMAL7_SIM_SEARCH, OPTIMAL_SIM_SEARCH, SAFE_STREAK, type SearchConfig } from '../engine/strategyEngineV2';
import { withRules, type GameRules } from './gameRules';

export interface ChallengerConfig {
  readonly search: SearchConfig;
  /** The rules the POLICY decides with when they differ from the real rules (the game is scored with the real rules). */
  readonly policyRules?: GameRules;
}

export const CHALLENGERS: readonly ChallengerInfo[] = [
  {
    id: 'optimal7',
    label: 'Busts on purpose',
    description: 'optimal-7: it may bust on purpose (usually late, with both STAYs spent) when the search values emptying a lane higher.',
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
    case 'optimal7':
      return { search: FROZEN_OPTIMAL7_SIM_SEARCH };
    case 'optimal6': {
      const { safetyTieBreak: _open, ...open } = FROZEN_OPTIMAL7_SIM_SEARCH;
      return { search: { ...open, ...SAFE_STREAK, endgameSafeOnly: false } };
    }
    case 'p4open':
      return { search: FROZEN_OPTIMAL7_SIM_SEARCH };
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

const LEGACY_CHALLENGERS: readonly ChallengerInfo[] = [
  { id: 'optimal6', label: 'Never bust on purpose (optimal-6)', description: 'The engine shipped 2026-09-25/26 and again 2026-09-27/28; kept for saved practice results.', costFactor: 1 },
  { id: 'p4open', label: 'Allow deliberate busts (optimal-7)', description: 'The same engine as "Busts on purpose"; kept for saved practice results.', costFactor: 1 },
];

export function challengerInfo(id: ChallengerId): ChallengerInfo {
  const info = CHALLENGERS.find((c) => c.id === id) ?? LEGACY_CHALLENGERS.find((c) => c.id === id);
  if (!info) throw new Error(`Unknown challenger "${id}"`);
  return info;
}
