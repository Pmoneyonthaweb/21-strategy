/**
 * ============================================================================
 *  STRATEGY WEIGHTS – every tuneable number the strategy engines use.
 * ============================================================================
 *
 * All values are in "points-equivalent" units so they can be compared with
 * real scores (a 21 is worth 400). They are starting values: the Simulation
 * Lab / `npm run tune` exist to replace guesses with measured optima.
 *
 * Nothing here is a hard-coded decision. The engine evaluates every legal
 * move against the actual board + remaining deck and these weights only set
 * how much each measured feature matters.
 */

export interface StrategyWeights {
  // ---- Costs applied when a move happens ----------------------------------
  /** Cost of losing a life (negative). */
  bust: number;
  /** Additional cost when a bust destroys the perfect-deck bonus (negative). */
  losePerfectRun: number;
  /** Additional cost per remaining card when a bust ends the game (negative). */
  gameOverPerCard: number;
  /**
   * Extra cost (negative) for CHOOSING a bust while a safe play or a Hold exists.
   * Encodes the requirement that deliberate busts are almost never recommended.
   */
  deliberateBust: number;
  /**
   * No position can be worse than losing every remaining life on the next cards.
   * Static values below that floor are softly clamped to within this many points of it.
   */
  floorSoftness: number;

  // ---- Hold economy --------------------------------------------------------
  /** Reserve value of each unused Hold with a full deck remaining. Using a Hold costs its reserve value. */
  holdReserve: number;
  /** Extra reserve value of the LAST remaining Hold (the final safety net). */
  lastHoldExtra: number;
  /** Hold value shrinks as the deck empties, but never below this fraction. */
  holdReserveMinFraction: number;

  // ---- Static board evaluation ----------------------------------------------
  /** Value of each empty column. */
  emptyColumn: number;
  /** Shape value of a non-empty HARD column by its total (index = total 0..21). */
  totalHard: number[];
  /** Shape value of a non-empty SOFT column by its total (index = total 0..21). */
  totalSoft: number[];
  /** A lone Ace, scaled by how rich the deck is in ten-value cards. */
  loneAce: number;
  /** [7,7] waiting for a third 7, scaled by 7s remaining. */
  pairOfSevens: number;
  /** A lone 7 while at least two 7s remain. */
  singleSeven: number;
  /** 4-card column × P(next card lands safely → five-card clear). */
  fourCardPotential: number;
  /** 3-card column × P(next two cards both fit). */
  threeCardPotential: number;
  /**
   * Fraction of the EXTRA scoring options (beyond the best column) the next card
   * would have. Kept separate from nextBestScore so potential is never counted twice.
   * Bounded to [0, 1].
   */
  columnScoreReadiness: number;
  /**
   * Fraction of the expected best score available for the next card. Bounded to
   * [0, 1]: an unrealised score must never be worth more than cashing it in
   * (values above 1 made the engine hoard ready five-card columns forever).
   */
  nextBestScore: number;
  /** Multiplier on the Hold's value when the next card could force a Hold (P × value). */
  stuckWithHold: number;
  /** Multiplier on bust cost when the next card could force a bust with no Hold left. */
  stuckNoHold: number;
  /** × P(next card has exactly one safe column). Negative. */
  fragile: number;
  /** × expected share of columns (capped at 3) that could safely take the next card. */
  safeBreadth: number;

  // ---- Chain readiness (BUILD → ARM → FIRE) -------------------------------------
  /**
   * × expected STREAK BONUS on the 2nd and 3rd upcoming cards (exact chain probabilities from
   * chainReadiness.ts). The bonus on the very next card is already inside nextBestScore.
   */
  streakBonusAhead: number;
  /** × expected BASE points of the 2nd and 3rd chained cards (P(chain) × points). */
  chainPoints23: number;
  /** Per armed lane beyond the first (a lane with at least one live scoring out). */
  armedLane: number;
  /** Per dead lane: hard total ≥ 12 with no scoring card left in the deck (negative). */
  deadLane: number;

  // ---- Presentation ---------------------------------------------------------
  /** Value gap that maps to 50 % confidence. */
  confidenceScale: number;
}

/*
 * Values below were found by `npm run tune` (coordinate descent, 20,000 paired
 * games per candidate, objective = mean score + 250 × perfect-run rate) starting
 * from hand-set guesses, with nextBestScore / columnScoreReadiness bounded to
 * [0, 1]. Validated on 20,000 fresh decks (seed 20260919 family):
 *
 *   engine / weights             mean score   perfect runs   avg busts   Holds used
 *   fast · hand-set guesses         4,768         9.3 %         1.80        2.00
 *   fast · tuned (these)            6,760        66.9 %         0.47        1.48
 *   expectimax d1 · tuned           7,081        76.0 %         0.32        1.32
 *   expectimax d2 · tuned           7,193        78.3 %         0.28        1.28
 *
 * The original hand-set guesses are kept in HAND_SET_WEIGHTS for comparison.
 */

/*
 * STREAK-AWARE RE-TUNE (2026-09-20, after the ON A ROLL +250 / ON FIRE +500 discovery).
 * Same coordinate-descent tuner, TRAIN decks only, 12,000 paired games per candidate, objective =
 * mean + 0.5 × median + 250 × perfect rate + 600 × P(score ≥ 9,000). On 12,000 FRESH decks (fast engine):
 *
 *   weights                      mean    median   ≥9k     perfect   streak pts   busts
 *   pre-tune (chain terms 0.6)   7,664   7,950    13.7 %  68.4 %       860       0.446
 *   tuned (these)                7,846   8,150    18.6 %  71.3 %     1,007       0.394
 *
 * What moved: a hard 11 became far more valuable (320 → 800: it is armed for sixteen 10-value
 * cards), a lone Ace too (320 → 520), a pair of 7s much less (570 → 60: parking a lane for a 777
 * costs chains), and the expected streak bonus two/three cards ahead is weighted 2.1×.
 */
const HARD_TOTALS: number[] = [
  0, 0, // 0-1 unused
  295, 293, 248, 232, 183, 120, // 2-7
  98, 31, -70, 800, // 8-11
  8, -51, -100, -130, -189, // 12-16
  -248, -308, -369, -433, // 17-20
  0, // 21 never persists (it clears)
];

const SOFT_TOTALS: number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // 0-10 unused (a soft total is ≥ 11)
  198, -20, 434, 360, 270, 199, // 11-16
  112, -123, -163, -69, // 17-20
  0, // 21 clears
];

export const STRATEGY_WEIGHTS: StrategyWeights = {
  bust: -1188,
  losePerfectRun: 0,
  gameOverPerCard: -186,
  deliberateBust: -1200,
  floorSoftness: 100,

  holdReserve: 1600,
  lastHoldExtra: 0,
  holdReserveMinFraction: 0.65,

  emptyColumn: 286,
  totalHard: HARD_TOTALS,
  totalSoft: SOFT_TOTALS,
  loneAce: 520,
  pairOfSevens: 60,
  singleSeven: 40,
  fourCardPotential: 900,
  threeCardPotential: 970,
  columnScoreReadiness: 0,
  nextBestScore: 1,
  stuckWithHold: 0.5,
  stuckNoHold: 0.5,
  fragile: -240,
  safeBreadth: 186,

  streakBonusAhead: 2.1,
  chainPoints23: 0.45,
  armedLane: 0,
  deadLane: -140,

  confidenceScale: 150,
};

/**
 * FROZEN: the tuned weights from BEFORE the streak discovery (chain terms off). Together with
 * `streakFormula: 'NONE'` as the policy's belief this reproduces the OLD engine exactly, so
 * OLD-vs-NEW comparisons stay honest after STRATEGY_WEIGHTS is re-tuned.
 */
export const PRE_STREAK_WEIGHTS: StrategyWeights = {
  bust: -1188,
  losePerfectRun: 0,
  gameOverPerCard: -186,
  deliberateBust: -2000,
  floorSoftness: 100,
  holdReserve: 1600,
  lastHoldExtra: 108,
  holdReserveMinFraction: 0.65,
  emptyColumn: 286,
  totalHard: [0, 0, 295, 293, 248, 232, 183, 120, 98, 31, -70, 320, 8, -51, -100, -130, -189, -248, -308, -369, -433, 0],
  totalSoft: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 198, -20, 354, 360, 270, 39, 192, -43, -163, -69, 0],
  loneAce: 320,
  pairOfSevens: 570,
  singleSeven: 40,
  fourCardPotential: 900,
  threeCardPotential: 1090,
  columnScoreReadiness: 0,
  nextBestScore: 1,
  stuckWithHold: 0.5,
  stuckNoHold: 0.5,
  fragile: -240,
  safeBreadth: 286,
  streakBonusAhead: 0,
  chainPoints23: 0,
  armedLane: 0,
  deadLane: 0,
  confidenceScale: 150,
};

/** The original hand-set starting guesses (kept for comparison in the Lab). */
export const HAND_SET_WEIGHTS: StrategyWeights = {
  bust: -2500,
  losePerfectRun: -6000,
  gameOverPerCard: -150,
  deliberateBust: -2000,
  floorSoftness: 100,
  holdReserve: 1200,
  lastHoldExtra: 600,
  holdReserveMinFraction: 0.15,
  emptyColumn: 250,
  totalHard: [0, 0, 40, 40, 40, 40, 40, 40, 50, 60, 90, 160, -40, -70, -100, -130, -160, -200, -260, -340, -450, 0],
  totalSoft: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 150, 60, 50, 40, 30, 20, 0, -40, -100, -180, 0],
  loneAce: 200,
  pairOfSevens: 300,
  singleSeven: 40,
  fourCardPotential: 450,
  threeCardPotential: 250,
  columnScoreReadiness: 0.3,
  nextBestScore: 0.35,
  stuckWithHold: 1.0,
  stuckNoHold: 1.0,
  fragile: -300,
  safeBreadth: 150,
  streakBonusAhead: 0,
  chainPoints23: 0,
  armedLane: 0,
  deadLane: 0,
  confidenceScale: 150,
};

/** Keys whose values are arrays (for import/export validation and the tuner). */
export const ARRAY_WEIGHT_KEYS = ['totalHard', 'totalSoft'] as const;

export function cloneWeights(w: StrategyWeights): StrategyWeights {
  return { ...w, totalHard: [...w.totalHard], totalSoft: [...w.totalSoft] };
}

/**
 * Validate + merge an imported JSON object onto the defaults. Unknown keys are
 * rejected, missing keys fall back to defaults. Throws with a readable message.
 */
export function parseWeights(json: unknown, base: StrategyWeights = STRATEGY_WEIGHTS): StrategyWeights {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new Error('Weights must be a JSON object');
  const out = cloneWeights(base);
  const record = json as Record<string, unknown>;
  const target = out as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (!(key in base)) throw new Error(`Unknown weight "${key}"`);
    const current = target[key];
    if (Array.isArray(current)) {
      if (!Array.isArray(value) || value.length !== current.length || !value.every((v) => typeof v === 'number' && Number.isFinite(v))) {
        throw new Error(`"${key}" must be an array of ${current.length} finite numbers`);
      }
      target[key] = [...(value as number[])];
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`"${key}" must be a finite number`);
      target[key] = value;
    }
  }
  return out;
}
