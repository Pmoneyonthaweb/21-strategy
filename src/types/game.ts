/**
 * Core domain types. Suits never matter, and J/Q/K/10 are merged into one
 * ten-value rank "T". Everything else in the app builds on these types.
 */

/**
 * The full rank alphabet of every preset. W = the wild black Jack, only present in presets whose deckComposition has
 * 11 entries (it never appears in Triumph, whose composition has 10). A rules object's rank count is
 * `deckComposition.length`; everything that iterates ranks loops to that count, never to RANKS.length.
 */
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'W'] as const;
export type Rank = (typeof RANKS)[number];

/** Index of a rank inside RANKS / deck-count arrays: A=0, 2=1 … 9=8, T=9, W=10. */
export type RankIndex = number;

/** Remaining copies per rank, indexed by RankIndex. Length = the rules' rank count (deckComposition.length; 10 for Triumph). */
export type DeckCounts = readonly number[];

/** A column holds the ACTUAL cards in play order. Totals are always derived. */
export type Column = readonly Rank[];

/** 'WILD' = a 21 Blitz wild (black Jack) clear; never produced under Triumph rules. */
export type ScoreType = 'TWENTY_ONE' | 'THREE_SEVENS' | 'FIVE_CARD' | 'FIVE_CARD_21' | 'WILD';

export type GameOverReason = 'DECK_COMPLETE' | 'OUT_OF_LIVES';

/** Put the incoming card into `column`. */
export interface PlayMove {
  readonly type: 'PLAY';
  readonly column: number;
}

/** Spend a Hold on `holdColumn` (clearing it, no life lost), then put the card into `column`. */
export interface HoldAndPlayMove {
  readonly type: 'HOLD_AND_PLAY';
  readonly holdColumn: number;
  readonly column: number;
}

export type CardMove = PlayMove | HoldAndPlayMove;

/** Standalone Hold (not tied to a card) – used for manual corrections. */
export interface StandaloneHoldMove {
  readonly type: 'HOLD';
  readonly column: number;
}

export type AnyMove = CardMove | StandaloneHoldMove;

/** Explicit, inspectable result of evaluating a single column. */
export interface ColumnEvaluation {
  readonly total: number;
  readonly hardTotal: number;
  readonly soft: boolean;
  readonly cardCount: number;
  readonly busted: boolean;
  readonly scores: readonly ScoreType[];
  readonly points: number;
  readonly clears: boolean;
}

export type GameEvent =
  | {
      readonly type: 'SCORE';
      readonly column: number;
      readonly scores: readonly ScoreType[];
      readonly points: number;
      readonly streakBonus: number;
      /** Streak length after this scoring card (1 = first of a chain, 2 = "ON A ROLL", 3+ = "ON FIRE"). */
      readonly streak: number;
      readonly cards: Column;
    }
  | { readonly type: 'BUST'; readonly column: number; readonly cards: Column; readonly livesRemaining: number }
  | { readonly type: 'HOLD'; readonly column: number; readonly cleared: Column }
  | { readonly type: 'PERFECT_BONUS'; readonly points: number }
  /** Blitz: the terminal no-bust award (the Triumph preset never emits it). */
  | { readonly type: 'NO_BUST_BONUS'; readonly points: number }
  | { readonly type: 'GAME_OVER'; readonly reason: GameOverReason };

/** Per-game counters of what happened (derived only in the single transition function). */
export interface ScoreTally {
  readonly twentyOnes: number;
  readonly threeSevens: number;
  readonly fiveCards: number;
  readonly fiveCard21s: number;
  /** Blitz wild (black Jack) clears; always 0 under the Triumph preset. */
  readonly wildClears: number;
  readonly busts: number;
  readonly holdsUsed: number;
  readonly streakBonusPoints: number;
  readonly longestStreak: number;
}

/** One entry of the replay log. */
export interface ActionRecord {
  readonly kind: 'CARD' | 'HOLD';
  readonly incomingCard: Rank | null;
  readonly recommendedMove: CardMove | null;
  readonly actualMove: AnyMove;
  readonly followedRecommendation: boolean | null;
  readonly scoreBefore: number;
  readonly scoreAfter: number;
  readonly columnsBefore: readonly Column[];
  readonly columnsAfter: readonly Column[];
  readonly events: readonly GameEvent[];
  readonly reason: string;
  readonly decisionTimeMs: number | null;
  /** wall-clock ms (Date.now) when the action was entered – used for input-interval stats */
  readonly timestamp: number;
}

export interface GameState {
  readonly columns: readonly Column[];
  readonly remainingDeck: DeckCounts;
  readonly cardsSeen: readonly Rank[];
  readonly cardsProcessed: number;
  readonly currentScore: number;
  readonly currentStreak: number;
  readonly livesRemaining: number;
  readonly bustsUsed: number;
  readonly holdsRemaining: number;
  readonly holdsUsed: number;
  readonly gameOver: boolean;
  readonly gameOverReason: GameOverReason | null;
  readonly perfectRunStillPossible: boolean;
  readonly perfectBonusAwarded: boolean;
  readonly tally: ScoreTally;
  readonly actionHistory: readonly ActionRecord[];
}

export type RecommendedAction = 'PLAY' | 'HOLD_AND_PLAY' | 'BUST_ACCEPTED';

/** One named contribution to a candidate's evaluation (for the debug panel / reasons). */
export interface EvalTerm {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

/** Predicted immediate outcome of a candidate move. */
export interface MoveOutcome {
  readonly points: number;
  readonly streakBonus: number;
  readonly scores: readonly ScoreType[];
  readonly busts: boolean;
  readonly usesHold: boolean;
  readonly clearsColumn: boolean;
  readonly gameOver: boolean;
}

/** Chain readiness of the board AFTER a candidate move (exact remaining-deck probabilities). */
export interface ChainInfo {
  /** Lanes with at least one live scoring out. */
  readonly armedLanes: number;
  /** Remaining cards that would score next (unique next-card outcomes – never double counted). */
  readonly scoringOuts: number;
  readonly scoringRanks: number;
  readonly cardsRemaining: number;
  /** P(next card scores), P(next two both score), P(next three all score). */
  readonly pScoreNext: number;
  readonly pChain2: number;
  readonly pChain3: number;
  /** P(the next card has no safe column) – the threat to the perfect run. */
  readonly pNoSafeColumn: number;
  /** Streak after this move (0 = the chain is broken / not started). */
  readonly streakAfter: number;
}

export interface CandidateEvaluation {
  readonly move: CardMove;
  readonly label: string;
  readonly value: number;
  readonly outcome: MoveOutcome;
  readonly terms: readonly EvalTerm[];
  readonly chain?: ChainInfo;
}

export type EngineId = 'fast' | 'expectimax' | 'v2';

/** Search telemetry of the V2 engine (all EV numbers are ESTIMATES). */
export interface SearchInfo {
  readonly engineLabel: string;
  readonly depth: number;
  readonly exact: boolean;
  readonly nodes: number;
  readonly chanceNodes: number;
  readonly decisionNodes: number;
  readonly leafEvals: number;
  readonly ttHitRate: number;
  readonly timeMs: number;
  readonly timedOut: boolean;
  /** Horizon extensions performed because a simulated card scored at the search horizon. */
  readonly extensions: number;
  /** The position was tactical (live streak, 2+ armed lanes, premium candidate, late deck, lock danger) → larger budget. */
  readonly tactical: boolean;
  /** 'score' = values are expected final scores; 'utility' = profile utility units. */
  readonly valueUnits: 'score' | 'utility';
  /**
   * Where the values came from: 'ponder' = pre-searched in the background while the previous card was
   * being placed (larger budget, no waiting), 'search' = searched when the card was entered,
   * 'endgame' = exact solver, 'instant' = one-ply values only (the search did not finish depth 1).
   */
  readonly source?: 'ponder' | 'search' | 'endgame' | 'instant';
}

/** Exact endgame plan: what to do with each card that can still come next (debug / replay view). */
export interface EndgamePlanRow {
  readonly rank: Rank;
  readonly copies: number;
  readonly move: CardMove;
  /** Points this card will score immediately (hand + streak bonus). */
  readonly reward: number;
  /** Exact expected points still to come from this card on (incl. its own reward and the Perfect bonus). */
  readonly expectedRemaining: number;
}

export interface Recommendation {
  readonly action: RecommendedAction;
  readonly move: CardMove;
  readonly columnIndex: number;
  readonly holdColumnIndex: number | null;
  readonly incomingCard: Rank;
  readonly value: number;
  /** 0..1 – how clearly the best move beats the runner-up. */
  readonly confidence: number;
  readonly alternatives: readonly CandidateEvaluation[];
  readonly reasons: readonly string[];
  readonly outcome: MoveOutcome;
  readonly engine: EngineId;
  /** Search depth actually completed (0 = fast static evaluation). */
  readonly depth: number;
  readonly decisionMs: number;
  /** True when a deeper engine ran out of time and the fast result was used. */
  readonly fellBack: boolean;
  /** V2 engine only. */
  readonly search?: SearchInfo;
  /** Exact endgame only: expected points still to come after this move, and the plan for every possible next card. */
  readonly endgame?: { readonly expectedRemaining: number; readonly plan: readonly EndgamePlanRow[] };
  /**
   * Phase 14 safety telemetry. 'locally_forced_bust': the recommended move busts because EVERY legal action busts in
   * this position (not "unavoidable from the deal"). 'safety_override': an engine answer that busted while a
   * non-busting action existed was replaced by the best non-busting one (a safety-filter defect or a fallback).
   * Absent / null: the recommended move does not bust.
   */
  readonly bustClass?: 'locally_forced_bust' | 'safety_override' | null;
  /** 21 Blitz: the next card this recommendation was conditioned on (the player looked at it), else null / absent. */
  readonly knownNext?: Rank | null;
}

/** Per-decision context the UI / session passes to a Recommender (21 Blitz: the observed next card). */
export interface RecommendContext {
  readonly knownNext?: Rank | null;
}
