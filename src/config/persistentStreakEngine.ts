/** Separate game preset: 21 scores 400, five-card 21 scores 800, streaks survive setup cards. */
import { MODEL as MODEL } from '../strategies/generated/persistent-streak-v2';
import { OPTIMAL_LIVE_SEARCH, OPTIMAL_SIM_SEARCH, OPTIMAL_WORKER_SEARCH } from '../engine/strategyEngineV2';

export const PERSISTENT_STREAK_ENGINE = {
  id: 'persistent-streak-v1',
  label: 'Persistent Streak · experimental',
  description: 'Search tuned for a streak that survives setup cards and ends on a bust or Hold. Five-card 21 pays 800. There is no game clock or 9,000-point target.',
  timeBudgetMs: 80,
  model: MODEL,
  liveSearch: { ...OPTIMAL_LIVE_SEARCH, endgameTarget: undefined },
  workerSearch: { ...OPTIMAL_WORKER_SEARCH, nodeBudget: 24_000, endgameTarget: undefined },
  simSearch: { ...OPTIMAL_SIM_SEARCH, nodeBudget: 24_000, endgameTarget: undefined },
} as const;
