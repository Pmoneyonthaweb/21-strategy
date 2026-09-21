/**
 * ============================================================================
 *  GAME RULES – the ONLY place rule values and rule assumptions live.
 * ============================================================================
 *
 * Every engine (live game, strategy search, simulator, training pipeline,
 * workers) reads rules from here. If a rule turns out to be different in the
 * real game, change it here and everything else follows automatically.
 *
 * Items marked `ASSUMPTION` are not confirmed; see RULE_ASSUMPTIONS below.
 */

import type { ScoreType } from '../types/game';

/** Information handed to the pluggable streak formula when a card scores. */
export interface StreakContext {
  /** Streak length INCLUDING this scoring card (1 = first score after a reset). */
  readonly streak: number;
  /** Points the card earned from combinations, before any streak bonus. */
  readonly basePoints: number;
  readonly scores: readonly ScoreType[];
}

/** Returns EXTRA points awarded for a streak (already bound to a rule set). Pure and deterministic. */
export type StreakBonusRule = (ctx: StreakContext) => number;

/** A streak formula: extra points for a scoring card, given the streak context and the rules. */
export type StreakFormula = (ctx: StreakContext, rules: GameRules) => number;

/**
 * What happens to the bonus after the last entry of `streakBonusTable`:
 *  - 'REPEAT_LAST': the last bonus keeps being paid (4th, 5th… consecutive score = "ON FIRE" again)
 *  - 'ZERO'       : no bonus beyond the table
 *  - 'RESTART'    : the table starts over (4th consecutive score pays the 1st entry, …)
 */
export type StreakBeyondTable = 'REPEAT_LAST' | 'ZERO' | 'RESTART';

/** Bonus for the `streak`-th consecutive scoring card under the table rule. */
export function streakTableBonus(streak: number, table: readonly number[], beyond: StreakBeyondTable): number {
  if (streak <= 0 || table.length === 0) return 0;
  if (streak <= table.length) return table[streak - 1]!;
  if (beyond === 'REPEAT_LAST') return table[table.length - 1]!;
  if (beyond === 'RESTART') return table[(streak - 1) % table.length]!;
  return 0;
}

/**
 * Registry of streak formulas.
 *
 * 'ON_A_ROLL' is the OBSERVED real-game behaviour (2nd consecutive scoring card
 * "ON A ROLL" +250, 3rd "ON FIRE" +500); its numbers live in
 * GAME_RULES.streakBonusTable so they can be corrected in one place. The
 * strategy search, the simulator, the training pipeline and the UI all read
 * the selected rule from here – after changing it, retrain (`npm run train`).
 *
 * The HYPOTHETICAL_* entries exist so the streak-research tools can measure
 * how the optimal strategy changes under other formulas; they are NOT claims
 * about the real game.
 */
export const STREAK_RULES = {
  /** No streak points (the pre-discovery configuration; kept for comparisons). */
  NONE: () => 0,
  /** OBSERVED: bonus by position in the chain, from GAME_RULES.streakBonusTable / streakBeyondTable. */
  ON_A_ROLL: (ctx: StreakContext, rules: GameRules) => streakTableBonus(ctx.streak, rules.streakBonusTable, rules.streakBeyondTable),
  /** HYPOTHETICAL: +100 points per consecutive scoring card beyond the first. */
  HYPOTHETICAL_FLAT_100: (ctx: StreakContext) => (ctx.streak > 1 ? 100 * (ctx.streak - 1) : 0),
  /** HYPOTHETICAL: base points × (streak − 1) × 25 %. */
  HYPOTHETICAL_MULTIPLIER_25: (ctx: StreakContext) =>
    ctx.streak > 1 ? Math.round(ctx.basePoints * 0.25 * (ctx.streak - 1)) : 0,
  /** HYPOTHETICAL: +200 for the 2nd consecutive score, +400 for the 3rd, +600 … (capped at +1,000). */
  HYPOTHETICAL_ESCALATING_200: (ctx: StreakContext) => (ctx.streak > 1 ? Math.min(1000, 200 * (ctx.streak - 1)) : 0),
} satisfies Record<string, StreakFormula>;

export type StreakRuleId = keyof typeof STREAK_RULES;

/**
 * How simultaneous scoring combinations combine on one column.
 *  - 'HIGHEST_ONLY': only the single highest-value combination is awarded
 *                    (7-7-7 → 600, five-card 21 → 1,000).
 *  - 'ADDITIVE'    : every matching combination is awarded and summed.
 *  - 'CUSTOM'      : per-pair flags below decide.
 */
export type StackingMode = 'HIGHEST_ONLY' | 'ADDITIVE' | 'CUSTOM';

export interface StackingRules {
  readonly mode: StackingMode;
  /** CUSTOM: three 7s also pays the normal-21 award (600 + 400). */
  readonly threeSevensPlus21: boolean;
  /** CUSTOM: a five-card 21 also pays the five-card award (1,000 + 800). */
  readonly fiveCard21PlusFiveCard: boolean;
  /** CUSTOM: a five-card 21 also pays the normal-21 award (1,000 + 400). */
  readonly fiveCard21Plus21: boolean;
}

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
  /** ASSUMPTION: see StackingRules. */
  readonly stacking: StackingRules;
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
  /** The streak formula in force (one of STREAK_RULES). */
  readonly streakFormula: StreakRuleId;
  /**
   * 'ON_A_ROLL' formula: bonus for the 1st, 2nd, 3rd… consecutive scoring card.
   * OBSERVED: 1st +0, 2nd "ON A ROLL" +250, 3rd "ON FIRE" +500.
   */
  readonly streakBonusTable: readonly number[];
  /** ASSUMPTION: what the 4th, 5th… consecutive scoring card pays (not yet observed). */
  readonly streakBeyondTable: StreakBeyondTable;
  readonly streak: {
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
  stacking: {
    mode: 'HIGHEST_ONLY',
    threeSevensPlus21: false,
    fiveCard21PlusFiveCard: false,
    fiveCard21Plus21: false,
  },
  fiveCardCount: 5,

  maxLives: 3,
  maxHolds: 2,
  bustClearsColumn: true,
  perfectBonusRequiresNoHolds: false,

  streakFormula: 'ON_A_ROLL',
  streakBonusTable: [0, 250, 500],
  streakBeyondTable: 'REPEAT_LAST', // ASSUMPTION – confirm what a 4th consecutive score pays
  streak: {
    resetOnNonScoringCard: true,
    resetOnBust: true,
    resetOnHold: false,
  },
};

export interface RuleOverrides extends Partial<Omit<GameRules, 'streak' | 'stacking'>> {
  readonly streak?: Partial<GameRules['streak']>;
  readonly stacking?: Partial<StackingRules>;
}

/** Build a rules variant (Simulation Lab / streak research / sensitivity tests). */
export function withRules(overrides: RuleOverrides): GameRules {
  return {
    ...GAME_RULES,
    ...overrides,
    streak: { ...GAME_RULES.streak, ...(overrides.streak ?? {}) },
    stacking: { ...GAME_RULES.stacking, ...(overrides.stacking ?? {}) },
  };
}

export function totalDeckSize(rules: GameRules = GAME_RULES): number {
  let n = 0;
  for (const c of rules.deckComposition) n += c;
  return n;
}

/** The streak formula bound to a rule set (what every engine calls). */
export function streakRule(rules: GameRules = GAME_RULES): StreakBonusRule {
  const formula: StreakFormula = STREAK_RULES[rules.streakFormula];
  return (ctx) => formula(ctx, rules);
}

/**
 * HYPOTHESES for the UNVERIFIED part of the streak rule – what the 4th, 5th… consecutive scoring card
 * pays. Only the 2nd (+250) and 3rd (+500) bonuses have been observed. Everything that depends on the
 * rule (live game, search, exact endgame solver, chain model, simulator, training) reads the table, so
 * adopting the real behaviour once it is observed is a one-line change here (then retrain – see README).
 *   A  repeats +500 (current assumption)      B  keeps increasing (+750, +1,000, then +1,000)
 *   C  capped: 4th+ pays nothing              D  the table restarts (4th = +0, 5th = +250, …)
 * Any other table is equally valid: set `streakBonusTable` / `streakBeyondTable` directly.
 */
export const STREAK_HYPOTHESES = {
  A_REPEAT_500: { streakBonusTable: [0, 250, 500], streakBeyondTable: 'REPEAT_LAST' },
  B_INCREASING: { streakBonusTable: [0, 250, 500, 750, 1000], streakBeyondTable: 'REPEAT_LAST' },
  C_CAPPED_AT_3: { streakBonusTable: [0, 250, 500], streakBeyondTable: 'ZERO' },
  D_RESTART: { streakBonusTable: [0, 250, 500], streakBeyondTable: 'RESTART' },
} as const satisfies Record<string, { readonly streakBonusTable: readonly number[]; readonly streakBeyondTable: StreakBeyondTable }>;
export type StreakHypothesisId = keyof typeof STREAK_HYPOTHESES;

export function rulesForStreakHypothesis(id: StreakHypothesisId): GameRules {
  return withRules({ streakFormula: 'ON_A_ROLL', ...STREAK_HYPOTHESES[id] });
}

/** The longest streak whose bonus has actually been OBSERVED in the real game (3rd consecutive score, +500). */
export const LONGEST_VERIFIED_STREAK = 3;

/** Display label for the streak bonus a card earned ("ON A ROLL" / "ON FIRE"). */
export function streakLabel(streakAfter: number): string {
  if (streakAfter === 2) return 'ON A ROLL';
  if (streakAfter >= 3) return 'ON FIRE';
  return '';
}

/**
 * Human-readable list of every rule the app had to ASSUME. Shown in Settings
 * and in the developer report. Each one maps to a single field above.
 */
export const RULE_ASSUMPTIONS: readonly { readonly id: string; readonly text: string; readonly setting: string }[] = [
  {
    id: 'streak-formula',
    text: 'Streak bonus (observed): 2nd consecutive scoring card "ON A ROLL" +250, 3rd "ON FIRE" +500. ASSUMED: the 4th, 5th… consecutive score also pays +500.',
    setting: 'streakFormula / streakBonusTable / streakBeyondTable',
  },
  {
    id: 'streak-definition',
    text: 'A streak = consecutive cards that each score/clear a column. A non-scoring placement or a bust resets it; a Hold (STAY) does not.',
    setting: 'streak.resetOnNonScoringCard / resetOnBust / resetOnHold',
  },
  {
    id: 'combo-stacking',
    text: 'Only the highest award applies: 7-7-7 scores 600 (not 600+400) and a five-card 21 scores 1,000 (not 1,000+800+400).',
    setting: 'stacking.mode (+ per-pair flags for CUSTOM)',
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
