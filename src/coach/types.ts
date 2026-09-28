/**
 * COACH – the "side engine" contract. Everything the Coach view, the workers and the analysis code share.
 *
 * The Coach never touches the live input path. It works AFTER a game, on the recorded replay (the exact card
 * order that was dealt), and on practice decks in the background:
 *  · EngineLine     – what an engine scores when it plays the same recorded deck (deterministic simulation budget);
 *  · ForesightResult – the most ANY player could have scored on that deck knowing the whole order in advance
 *                      (exact DP, `src/engine/clairvoyant.ts`);
 *  · Practice        – a challenger engine vs the production engine on identical fresh decks, paired.
 */

/** Challenger engines the Coach can run on the side (definitions: src/config/challengers.ts). */
export type ChallengerId = 'optimal7' | 'optimal6' | 'p4open' | 'search2x' | 'endgame13' | 'perfectGuard';
export type CoachEngineId = 'optimal' | ChallengerId;

export interface ChallengerInfo {
  readonly id: ChallengerId;
  readonly label: string;
  /** One sentence, plain language: what is different from the production engine. */
  readonly description: string;
  /** Rough compute cost relative to the production engine (1 = same). */
  readonly costFactor: number;
}

/** One engine's game on one explicit deck order (rank indices 0 = A … 8 = 9, 9 = ten; length ≤ 52). */
export interface EngineLine {
  readonly engine: CoachEngineId;
  /** Cards in the deck the engine was given (52 for a finished game, fewer for a game that ended on a third bust). */
  readonly cardsDealt: number;
  readonly score: number;
  readonly busts: number;
  readonly holdsUsed: number;
  readonly cardsPlayed: number;
  /** All dealt cards were placed (no third bust). */
  readonly completed: boolean;
  readonly perfect: boolean;
  readonly chains4: number;
  readonly chains3: number;
  readonly chains2: number;
  readonly streakPoints: number;
  /** The engine's move for each dealt card, encoded as compactGame.encodeMove (hold, target). */
  readonly moves: readonly number[];
}

export interface ForesightResult {
  /** The most any player could score on these cards knowing the whole order (exact when `complete`). */
  readonly score: number;
  /** False when the state/time budget ran out: `score` is then the best line found so far, a LOWER bound. */
  readonly complete: boolean;
  readonly cardsKnown: number;
  readonly statesExpanded: number;
  readonly ms: number;
  /** Structure of one best line (tie-break: most 4-chains, then most five-card 21s). */
  readonly chains4: number;
  readonly chains3: number;
  readonly chains2: number;
  readonly fiveCard21s: number;
  readonly staysUsed: number;
}

export interface ForesightBudget {
  /** Stop after this many DP states have been expanded (memory and time guard). */
  readonly maxStates: number;
  readonly maxMs: number;
}

export interface DeckReplayJob {
  readonly engine: CoachEngineId;
  readonly deck: readonly number[];
}

/** Paired practice: engineA and engineB play the SAME seeded decks (deckOf(seed, startIndex + g)). */
export interface PracticeJob {
  readonly engineA: CoachEngineId;
  readonly engineB: CoachEngineId;
  readonly seed: number;
  readonly startIndex: number;
  readonly games: number;
}

export interface PracticeResult {
  readonly job: PracticeJob;
  readonly scoresA: readonly number[];
  readonly scoresB: readonly number[];
  readonly perfectA: number;
  readonly perfectB: number;
  readonly bustsA: number;
  readonly bustsB: number;
  readonly ms: number;
}
