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
   * 'ON_A_ROLL' formula: bonus for the 1st, 2nd, 3rd, 4th consecutive scoring card.
   * OBSERVED: 1st +0, 2nd "ON A ROLL" +250, 3rd "ON FIRE" +500, 4th "CRAZY RUN" +1,000 (the recorded
   * 11,000-point game, regressions/human/human-11000.json).
   */
  readonly streakBonusTable: readonly number[];
  /**
   * What a 5th, 6th… consecutive scoring card would pay. UNREACHABLE under the configured rules: with 4 lanes a
   * streak cannot exceed 4 (every score empties its lane, one card never scores on an empty lane, a non-scoring
   * card resets the streak). Kept for rule variants.
   */
  readonly streakBeyondTable: StreakBeyondTable;
  readonly streak: {
    /** ASSUMPTION: a card that is placed without scoring ends the streak. */
    readonly resetOnNonScoringCard: boolean;
    /** ASSUMPTION: a bust ends the streak. */
    readonly resetOnBust: boolean;
    /** ASSUMPTION: a Hold does not affect the streak. */
    readonly resetOnHold: boolean;
  };

  // ---- Research knobs (POLICY-ONLY – never part of the real game) -----------
  /**
   * RESEARCH, POLICY-ONLY: extra points the scoring engine adds to a scoring clear for EVERY card in the cleared lane
   * (a 3-card 21 = score21 + 3 × X, a five-card 21 = scoreFiveCard21 + 5 × X). A bust gets nothing. It exists so a
   * benchmark engine can decide "as if every card that ends in a scoring clear were worth X more" – i.e. as if cards
   * thrown away by a STAY, lost in a bust or stranded at the end of the deck cost X each (scripts/engines.ts
   * `@pcard=<X>`, set on the policy's rules only; every game is still SCORED with GAME_RULES).
   * NEVER set in GAME_RULES – not even as 0 / undefined: rulesVersion hashes the key set, so adding the key would change
   * the production rules version (src/tests/cardUsageTilt.test.ts pins it). Absent = no bonus.
   * Must be an INTEGER in [0, RESEARCH_BONUS_PER_CARD_MAX] (why: see there); anything else throws when the rules are
   * first scored (checkResearchBonusPerClearedCard, called by scoringEngine.resolveColumnSummary).
   * Research caveat: the value only changes what the policy BELIEVES, but the search's root thresholds (easyGap,
   * closeGap, rootPruneMargin, tieEpsilon) are absolute points, so a tilted policy also searches differently (stops
   * early more often). Benchmark sweeps control for that with `gapscale=` / `easy=inf` arms (scripts/engines.ts).
   */
  readonly researchBonusPerClearedCard?: number;

  // ---- Game-variant extension (21 Blitz) ------------------------------------
  /**
   * PRESENT ONLY on the 21 Blitz rule set (src/config/blitzRules.ts). Everything a Blitz game does that Triumph's rules
   * cannot express: the wild rank and its award, the no-bust and board-empty terminal awards, the clock, and the game's
   * own one-step Undo. ABSENT (not `undefined` – absent) on GAME_RULES: rulesVersion hashes the key set, so adding the
   * key to the Triumph rules would change the production rules version and every engine path that branches on
   * `rules.blitz` must keep Triumph's behaviour byte for byte when it is absent.
   */
  readonly blitz?: BlitzExtension;
}

/**
 * 21 Blitz (Tether Studios / Skillz) specifics. Evidence per field: see BLITZ_RULE_EVIDENCE in blitzRules.ts –
 * TRANSCRIBED (from the published rules as transcribed in the brief), INFERRED (derived from them) or PROVISIONAL
 * (unspecified; a conservative default behind the field; listed in the calibration checklist).
 */
export interface BlitzExtension {
  /** Rank index of the wild (black Jack); its deckComposition entry is its copy count. */
  readonly wildRank: number;
  /** Award for a wild clear (TRANSCRIBED 200). */
  readonly scoreWildClear: number;
  /** A wild placed on an EMPTY column clears it (scores, extends the streak). INFERRED from the 5th/6th streak bonus. */
  readonly wildClearsEmptyColumn: boolean;
  /**
   * PROVISIONAL (false = conservative): whether the wild also counts as the value that completes 21 (400 + 200) or as
   * a fifth card (600 + 200). With false a wild pays exactly scoreWildClear.
   */
  readonly wildCountsTowardsTotal: boolean;
  /** Terminal award for completing the deck with zero busts (TRANSCRIBED 100). */
  readonly noBustBonus: number;
  /** Perfect (perfectDeckBonus) requires every column empty after the last card (TRANSCRIBED "all cards cleared from board"). */
  readonly perfectRequiresEmptyBoard: boolean;
  /** PROVISIONAL (false): whether a bust earlier in the game forfeits Perfect. */
  readonly perfectRequiresNoBusts: boolean;
  readonly time: {
    /** Seconds on the clock at the start (TRANSCRIBED 180). */
    readonly limitSec: number;
    /** Points per second left on the clock when the game ends (TRANSCRIBED 10). */
    readonly pointsPerSecond: number;
    /**
     * PROVISIONAL formula for an EARLY ending (third bust, or a timeout): the time award is scaled by deck progress
     * (cards played / deck size). 'none' = full remaining time regardless; 'deck-progress' = scaled. The published text
     * says the award "scales with deck progress" without a formula.
     */
    readonly earlyEndScaling: 'none' | 'deck-progress';
  };
  readonly undo: {
    /** Only the latest action can be reversed (TRANSCRIBED "unlimited but only reverses the latest action"). */
    readonly depth: 1;
    /** PROVISIONAL (false = never planned on): whether a clearing placement can be undone. */
    readonly afterClear: boolean;
    /** PROVISIONAL (false): whether a busting placement can be undone. */
    readonly afterBust: boolean;
    /** PROVISIONAL (false): whether the final card / the third bust can be undone. Never assumed. */
    readonly afterTerminal: boolean;
  };
}

/**
 * Largest accepted GameRules.researchBonusPerClearedCard. The value must be a NON-NEGATIVE INTEGER no larger than this:
 *  - integer: the compact column table stores points in an Int32Array (columnTable.ts), so a fraction would be cut off
 *    per HAND (X = 0.3 gives a 3-card 21 no bonus at all, 400.9 → 400) while evaluateColumn / resolveColumnSummary kept
 *    it – the search, the exact solver and the features would each see a different bonus;
 *  - non-negative: with X < 0 short clears fall to 0 points or below (X = −150: a 3-card 21 = −50), and every leaf and
 *    feature test that means "this card scores" is written as `points > 0` (features, valueNet, chainReadiness,
 *    boardEvaluator, laneTables, the endgame solver's streak canon), so those clears would silently count as
 *    non-scoring placements. With X ≥ 0 every scoring clear keeps at least its real award;
 *  - ≤ 10,000: ten times the largest real award per card, far past any sensible research value, and the largest table
 *    entry (5 × 10,000 + 1,000) stays far inside Int32.
 */
export const RESEARCH_BONUS_PER_CARD_MAX = 10_000;

/** Returns `x` when it is a valid researchBonusPerClearedCard (see RESEARCH_BONUS_PER_CARD_MAX), throws otherwise. */
export function checkResearchBonusPerClearedCard(x: unknown): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > RESEARCH_BONUS_PER_CARD_MAX) {
    throw new RangeError(`researchBonusPerClearedCard must be an integer from 0 to ${RESEARCH_BONUS_PER_CARD_MAX}, got ${String(x)}`);
  }
  return x;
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
  // OBSERVED 2026-09-21 in the recorded 11,000 game: 4th consecutive clear = 400 + 1,000 ("CRAZY RUN").
  // Until then the 4th bonus was ASSUMED to be +500 (phases 3–5 decided and reported with that value).
  streakBonusTable: [0, 250, 500, 1000],
  streakBeyondTable: 'REPEAT_LAST', // unreachable (a streak cannot exceed 4 with 4 lanes)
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

/**
 * RULES VERSION – a short stable hash of EVERY rule value (scoring, stacking, lives, STAYs, bust
 * behaviour, streak formula / table / resets, deck). Learned models, training data, benchmark results
 * and background-search caches are tagged with it: values learned or cached under one rule set are
 * meaningless under another. Changing any rule changes the hash.
 */
const rulesVersionCache = new WeakMap<GameRules, string>();
export function rulesVersion(rules: GameRules = GAME_RULES): string {
  const hit = rulesVersionCache.get(rules);
  if (hit) return hit;
  const canonical = (v: unknown): string =>
    Array.isArray(v)
      ? `[${v.map(canonical).join(',')}]`
      : v !== null && typeof v === 'object'
        ? `{${Object.keys(v as Record<string, unknown>)
            .sort()
            .map((k) => `${k}:${canonical((v as Record<string, unknown>)[k])}`)
            .join(',')}}`
        : String(v);
  const text = canonical(rules);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  const id = `r${(h >>> 0).toString(16).padStart(8, '0')}`;
  rulesVersionCache.set(rules, id);
  return id;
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

/** The longest streak whose bonus has actually been OBSERVED in the real game (4th consecutive score, +1,000 – also the longest possible). */
export const LONGEST_VERIFIED_STREAK = 4;

/**
 * The rules the engine BELIEVED in phases 3–5 (4th consecutive clear +500). Only for the frozen baseline policy
 * `p4frozen`, which must keep deciding exactly as it did; every game is SCORED with GAME_RULES.
 */
export const HISTORICAL_PHASE5_RULES: GameRules = withRules({ streakBonusTable: [0, 250, 500] });

/** Display label for the streak bonus a card earned ("ON A ROLL" / "ON FIRE"). */
export function streakLabel(streakAfter: number): string {
  if (streakAfter === 2) return 'ON A ROLL';
  if (streakAfter === 3) return 'ON FIRE';
  if (streakAfter >= 4) return 'CRAZY RUN';
  return '';
}

/**
 * How well each rule is supported (phase-5 audit):
 *   VERIFIED – stated as a fact of the game in the original specification (card values, lives, STAYs,
 *              hand values, Perfect bonus);
 *   OBSERVED – seen in real matches (the 2nd / 3rd streak bonus) – consistent with the two observed
 *              finals, which does NOT make it unique (other rule sets reconcile them too);
 *   ASSUMED  – not confirmed; the engine plays as if it were true. Change the setting if it is wrong.
 */
export type RuleEvidence = 'VERIFIED' | 'OBSERVED' | 'ASSUMED';

/**
 * Human-readable list of every rule the app had to ASSUME or could only OBSERVE. Shown in the app
 * menu and in the README. Each one maps to a single field above.
 */
export const RULE_ASSUMPTIONS: readonly { readonly id: string; readonly evidence: RuleEvidence; readonly text: string; readonly setting: string }[] = [
  {
    id: 'streak-formula',
    evidence: 'OBSERVED',
    text: 'Streak bonus: 2nd consecutive clear "ON A ROLL" +250, 3rd "ON FIRE" +500, 4th "CRAZY RUN" +1,000 – all seen in real games (the 4th in the recorded 11,000 game). A 5th cannot happen with 4 lanes.',
    setting: 'streakFormula / streakBonusTable',
  },
  {
    id: 'streak-definition',
    evidence: 'ASSUMED',
    text: 'A streak = consecutive cards that each score/clear a column. A non-scoring placement or a bust resets it; a Hold (STAY) does not.',
    setting: 'streak.resetOnNonScoringCard / resetOnBust / resetOnHold',
  },
  {
    id: 'combo-stacking',
    evidence: 'ASSUMED',
    text: 'Only the highest award applies. OBSERVED for the five-card 21: it paid 1,000 + its streak bonus, not an extra 400 (recorded 11,000 game). ASSUMED for 7-7-7 (600, not 600+400) and for a plain five-card hand.',
    setting: 'stacking.mode (+ per-pair flags for CUSTOM)',
  },
  {
    id: 'soft-21',
    evidence: 'VERIFIED',
    text: 'A soft 21 (e.g. A+10, A+A+9) counts as 21 and clears the column immediately (Blackjack Ace rule as specified).',
    setting: '(hand evaluator – Blackjack Ace rule as specified)',
  },
  {
    id: 'five-card-clears',
    evidence: 'ASSUMED',
    text: 'A column clears (and scores) the moment it holds five cards without busting.',
    setting: 'fiveCardCount',
  },
  {
    id: 'bust-clears',
    evidence: 'ASSUMED',
    text: 'A busted column is emptied and the busting card is discarded with it. (About a quarter of simulated games contain a bust, so every average depends on this.)',
    setting: 'bustClearsColumn',
  },
  {
    id: 'hold-scoring',
    evidence: 'OBSERVED',
    text: 'A Hold (STAY) scores nothing, costs no life and does not forfeit the perfect-deck bonus (the recorded 11,000 game used one STAY and was paid the Perfect bonus).',
    setting: 'perfectBonusRequiresNoHolds',
  },
  {
    id: 'end-of-deck',
    evidence: 'ASSUMED',
    text: 'Cards still sitting in columns when the deck runs out score nothing; the game ends at once on the third bust, keeping the points already scored.',
    setting: '(game engine – no end-of-deck column scoring)',
  },
  {
    id: 'no-time-scoring',
    evidence: 'ASSUMED',
    text: 'The game clock only sets the pace: no time bonus, no penalty, no early end. The recorded 11,000 game is fully accounted for without a time bonus; other effects of time are not known and not modelled.',
    setting: '(not modelled – GameRules has no time field)',
  },
  {
    id: 'three-sevens-shape',
    evidence: 'VERIFIED',
    text: 'Three 7s can only ever be exactly [7,7,7] (any other card would push past 21), so it is always also a 21.',
    setting: '(derived fact)',
  },
];
