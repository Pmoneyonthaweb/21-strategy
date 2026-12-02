import { withRules } from './gameRules';

/** 52-card, four-column game: a streak survives placements and ends on a bust or Hold. */
export const PERSISTENT_STREAK_RULES = withRules({
  scoreFiveCard21: 800,
  streak: {
    resetOnNonScoringCard: false,
    resetOnBust: true,
    resetOnHold: true,
  },
});
