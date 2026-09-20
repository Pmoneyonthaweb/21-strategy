/**
 * ============================================================================
 *  GAME RULES – the ONLY place rule values and rule assumptions live.
 * ============================================================================
 *
 * Every engine (live game, strategy search, simulator, workers) reads rules
 * from here. If a rule turns out to be different in the real game, change it
 * here and everything else – including the strategy – follows automatically.
 *
 * Items marked `ASSUMPTION` are not confirmed; see RULE_ASSUMPTIONS below.
 */

import type { ScoreType } from '../types/game';

/**
 * How multiple simultaneous scoring combinations combine on one column.
 *  - 'EXCLUSIVE': only the single highest-value combination is awarded.
 *                 (7-7-7 → 600, not 600+400. Five-card 21 → 1000, not 1000+800+400.)
 *  - 'ADDITIVE' : every matching combination is awarded and summed.
 */
export type ComboStacking = 'EXCLUSIVE' | 'ADDITIVE';

/** Information handed to the pluggable streak rule when a card scores. */
export interface StreakContext {
  /** Streak length INCLUDING this scoring card (1 = first score after a reset). */
  readonly streak: number;
  /** Points the card earned from combinations, before any streak bonus. */
  readonly basePoints: number;
  readonly scores: readonly ScoreType[];
}

/** Returns EXTRA points awarded for a streak. Must be pure and deterministic. */
export type StreakBonusRule = (ctx: StreakContext) => number;

/**
 * Registry of streak formulas. The real formula is NOT known yet.
 *
 * TODO(confirm): replace/extend with the real rule, then set
 * GAME_RULES.streak.ruleId to it. The strategy engine, simulator and UI all
 * call the selected rule automatically – nothing else needs to change.
 *
 * Only 'NONE' is active by default. The HYPOTHETICAL_* entries exist purely
 * so the Simulation Lab can measure how sensitive the strategy is to a streak
 * rule; they are NOT claims about the real game.
 */
export const STREAK_RULES = {
  /** Default: streak is tracked and displayed but awards no extra points. */
  NONE: () => 0,
  /** HYPOTHETICAL: +100 points per consecutive scoring card beyond the first. */
  HYPOTHETICAL_FLAT_100: (ctx: StreakContext) => (ctx.streak > 1 ? 100 * (ctx.streak - 1) : 0),
  /** HYPOTHETICAL: base points × (streak − 1) × 25 %. */
  HYPOTHETICAL_MULTIPLIER_25: (ctx: StreakContext) =>
    ctx.streak > 1 ? Math.round(ctx.basePoints * 0.25 * (ctx.streak - 1)) : 0,
} satisfies Record<string, StreakBonusRule>;

export type StreakRuleId = keyof typeof STREAK_RULES;

export interface GameRules {
  /** Copies of each rank: A,2,3,4,5,6,7,8,9,T(10/J/Q/K). */
  readonly deckComposition: readonly number[];
  readonly columnCount: number;

  // ---- Scoring -------------------------------------------------------------
  readonly score21: number;
  readonly scoreThreeSevens: number;
  readonly scoreFiveCard: number;
  readonly scoreFiveCard21: number;
  readonly perfectDeckBonus: number;
  /** ASSUMPTION: see ComboStacking. */
  readonly comboStacking: ComboStacking;
  /** Cards that make a "five-card" column (it scores and clears on reaching this). */
  readonly fiveCardCount: number;

  // ---- Lives / Holds -------------------------------------------------------
  readonly maxLives: number;
  readonly maxHolds: number;
  /** ASSUMPTION: a busted column is emptied (the busting card is discarded with it). */
  readonly bustClearsColumn: boolean;
  /** ASSUMPTION: using Holds does not forfeit the perfect-deck bonus (only busts do). */
  readonly perfectBonusRequiresNoHolds: boolean;

  // ---- Streak --------------------------------------------------------------
  readonly streak: {
    /** TODO(confirm): the real streak formula. */
    readonly ruleId: StreakRuleId;
    /** ASSUMPTION: a card that is placed without scoring ends the streak. */
    readonly resetOnNonScoringCard: boolean;
    /** ASSUMPTION: a bust ends the streak. */
    readonly resetOnBust: boolean;
    /** ASSUMPTION: a Hold does not affect the streak. */
    readonly resetOnHold: boolean;
  };
}

export const GAME_RULES: GameRules = {
  deckComposition: [4, 4, 4, 4, 4, 4, 4, 4, 4, 16],
  columnCount: 4,

  score21: 400,
  scoreThreeSevens: 600,
  scoreFiveCard: 800,
  scoreFiveCard21: 1000,
  perfectDeckBonus: 1000,
  comboStacking: 'EXCLUSIVE',
  fiveCardCount: 5,

  maxLives: 3,
  maxHolds: 2,
  bustClearsColumn: true,
  perfectBonusRequiresNoHolds: false,

  streak: {
    ruleId: 'NONE', // TODO: confirm exact streak formula
    resetOnNonScoringCard: true,
    resetOnBust: true,
    resetOnHold: false,
  },
};

/** Build a rules variant (used by the Simulation Lab for sensitivity tests). */
export function withRules(overrides: Partial<Omit<GameRules, 'streak'>> & { streak?: Partial<GameRules['streak']> }): GameRules {
  return {
    ...GAME_RULES,
    ...overrides,
    streak: { ...GAME_RULES.streak, ...(overrides.streak ?? {}) },
  };
}

export function totalDeckSize(rules: GameRules = GAME_RULES): number {
  let n = 0;
  for (const c of rules.deckComposition) n += c;
  return n;
}

export function streakRule(rules: GameRules = GAME_RULES): StreakBonusRule {
  return STREAK_RULES[rules.streak.ruleId];
}

/**
 * Human-readable list of every rule the app had to ASSUME. Shown in Settings
 * and in the developer report. Each one maps to a single field above.
 */
export const RULE_ASSUMPTIONS: readonly { readonly id: string; readonly text: string; readonly setting: string }[] = [
  {
    id: 'streak-formula',
    text: 'Streak bonus formula is unknown – streak is tracked but currently awards 0 extra points.',
    setting: 'streak.ruleId',
  },
  {
    id: 'streak-definition',
    text: 'A streak = consecutive cards that each score/clear a column. A non-scoring placement or a bust resets it; a Hold does not.',
    setting: 'streak.resetOnNonScoringCard / resetOnBust / resetOnHold',
  },
  {
    id: 'combo-stacking',
    text: 'Combinations do not stack: 7-7-7 scores 600 (not 600+400) and a five-card 21 scores 1,000 (not 1,000+800+400).',
    setting: 'comboStacking',
  },
  {
    id: 'soft-21',
    text: 'A soft 21 (e.g. A+10, A+A+9) counts as 21 and clears the column immediately.',
    setting: '(hand evaluator – Blackjack Ace rule as specified)',
  },
  {
    id: 'five-card-clears',
    text: 'A column clears (and scores) the moment it holds five cards without busting.',
    setting: 'fiveCardCount',
  },
  {
    id: 'bust-clears',
    text: 'A busted column is emptied and the busting card is discarded with it.',
    setting: 'bustClearsColumn',
  },
  {
    id: 'hold-scoring',
    text: 'A Hold scores nothing, costs no life and does not forfeit the perfect-deck bonus.',
    setting: 'perfectBonusRequiresNoHolds',
  },
  {
    id: 'end-of-deck',
    text: 'Cards still sitting in columns when the deck runs out score nothing.',
    setting: '(game engine – no end-of-deck column scoring)',
  },
  {
    id: 'three-sevens-shape',
    text: 'Three 7s can only ever be exactly [7,7,7] (any other card would push past 21), so it is always also a 21.',
    setting: '(derived fact)',
  },
];
