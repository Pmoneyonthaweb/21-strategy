/**
 * THE REPLAY RECORD – one versioned shape shared by recording, history, export, replay rendering and
 * offline analysis. Everything that writes or reads a saved game goes through this file.
 *
 * Design rules (from the brief, and from how this codebase already stores things):
 *  - `moves` is the CANONICAL final move sequence after corrections, and it is exactly the app's own
 *    `ActionRecord[]`, so a stored replay renders in <ReplayView> with no translation.
 *  - `journal` is the append-only trail of what actually happened to the record (cards, holds,
 *    corrections, undos, finalisation). A correction references the event it superseded.
 *  - Missing information is `null`, never a misleading 0 (JSON.stringify drops `undefined`, so every
 *    optional field is explicitly `| null`; `exactOptionalPropertyTypes` is off in this repo).
 *  - Reading is TOTAL: `normaliseReplay` returns null for anything unusable and repairs what it can,
 *    the same contract as `deserializeSession` (engine/session.ts) and `normaliseResults`
 *    (hooks/realResults.ts). A newer schemaVersion is rejected rather than misread.
 *  - Nothing here imports the engine, the store or the DOM: it must stay usable in Node (tests,
 *    offline analysis) and inside a worker.
 */
import type { ActionRecord, CardMove, ChainInfo, Column, DeckCounts, EngineId, GameOverReason, GameState, Rank, RecommendedAction } from '../types/game';

/** Bump ONLY for a breaking change; readers reject a higher version instead of guessing. */
export const REPLAY_SCHEMA_VERSION = 1;

/** How the game ended (or that it has not). `ABANDONED` = a nonempty game replaced by a new one. */
export type ReplayOutcome = 'IN_PROGRESS' | 'DECK_COMPLETE' | 'OUT_OF_LIVES' | 'TIMER_EXPIRED' | 'ABANDONED';

/** Where the cards came from. `unknown` is honest for a session restored after a refresh. */
export type ReplaySource = 'real' | 'practice' | 'unknown' | 'imported';

/**
 * Who chose the applied move:
 *  - 'engine-auto'      the app applied its own recommendation (the default path – NOT evidence that the
 *                       player played it that way on the real table);
 *  - 'player-corrected' the player tapped a different column afterwards;
 *  - 'player-hold'      a standalone Hold the player performed (no engine decision exists);
 *  - 'unknown'          legacy/imported data.
 */
export type ActionSource = 'engine-auto' | 'player-corrected' | 'player-hold' | 'unknown';

export type JournalType =
  | 'GAME_START'
  | 'CARD'
  | 'HOLD'
  | 'CORRECTION'
  | 'UNDO'
  | 'NEW_GAME'
  | 'TIMER_END'
  | 'RESTORED'
  | 'FINALISED';

/** One thing that happened to this game, in order. Never rewritten – a correction supersedes, it does not edit. */
export interface JournalEntry {
  readonly id: number;
  /** Date.now() when the app recorded it, or null when unknown (restored/imported records). */
  readonly at: number | null;
  readonly type: JournalType;
  /** Index into `moves` this entry concerns, or null for lifecycle entries. */
  readonly moveIndex: number | null;
  readonly card: Rank | null;
  readonly move: CardMove | null;
  /** The journal id this entry replaces (a correction points at the card entry it corrected). */
  readonly supersedes: number | null;
  readonly note: string | null;
}

/** What the engine considered, as it was at decision time. Values are ESTIMATES in game points. */
export interface ReplayAlternative {
  readonly move: CardMove;
  readonly label: string;
  readonly value: number;
  readonly busts: boolean;
  readonly clearsColumn: boolean;
  readonly usesHold: boolean;
  readonly points: number;
  readonly streakBonus: number;
}

/**
 * Per-decision diagnostics, index-aligned with `moves`. Captured at decision time – the live
 * Recommendation object is overwritten by the next card, and re-running the engine later gives
 * DIFFERENT numbers (it is deadline-driven), so anything missing here stays missing.
 */
export interface ReplayDecision {
  readonly moveIndex: number;
  readonly engine: EngineId | null;
  readonly engineLabel: string | null;
  readonly action: RecommendedAction | null;
  readonly recommendedMove: CardMove | null;
  readonly appliedMove: CardMove | null;
  readonly actionSource: ActionSource;
  /** Estimated expected FINAL score of the chosen move (`valueUnits` says what the number means). */
  readonly value: number | null;
  readonly valueUnits: 'score' | 'utility' | null;
  /** 0..1, how clearly the best move beat the runner-up. */
  readonly confidence: number | null;
  readonly depth: number | null;
  /** Main-thread latency the player waited for (a pre-searched decision is a lookup: sub-millisecond). */
  readonly retrievalMs: number | null;
  /** Compute time of the search itself. For a pre-searched decision this happened in the background worker. */
  readonly computeMs: number | null;
  readonly computeWasBackground: boolean | null;
  /** 'ponder' = pre-searched in the background, 'search' = searched on the input path, 'endgame' = exact solver, 'instant' = one ply only. */
  readonly searchSource: 'ponder' | 'search' | 'endgame' | 'instant' | null;
  /** True only when the decision is exact under the rules (the endgame solver, or a search that reached the deck's end). */
  readonly exact: boolean | null;
  readonly nodes: number | null;
  /** What `nodes` counts for this decision – it is NOT the same quantity across sources. */
  readonly nodesMeaning: 'search-nodes' | 'worker-search-nodes' | 'endgame-states' | null;
  readonly ttHitRate: number | null;
  readonly leafEvals: number | null;
  readonly extensions: number | null;
  readonly tacticalBudget: boolean | null;
  readonly timedOut: boolean | null;
  /** The V2 search did not complete depth 1 (a slow moment), as opposed to `engineThrew`. */
  readonly searchIncomplete: boolean | null;
  /** The search engine threw and the built-in fast heuristic answered this card. */
  readonly engineThrew: boolean | null;
  readonly alternatives: readonly ReplayAlternative[] | null;
  readonly reasons: readonly string[] | null;
  readonly risk: ReplayRisk | null;
  readonly endgame: { readonly expectedRemaining: number; readonly planRows: number } | null;
}

/** Risk estimates recorded with a decision. Every field is `null` when the estimate was unavailable. */
export interface ReplayRisk {
  /** P(the Perfect bonus survives to the end of the deck) after the applied move. */
  readonly perfectProbability: number | null;
  /** How it was produced, e.g. 'perfectModel (calibrated, engine p4s)'. Never invented. */
  readonly perfectMethod: string | null;
  /** P(the next card scores) / next two / next three, after the applied move (exact remaining-deck counts). */
  readonly pScoreNext: number | null;
  readonly pChain2: number | null;
  readonly pChain3: number | null;
  /** P(the next card has no safe column) – a ONE-CARD horizon, not a whole-game bust probability. */
  readonly pNoSafeColumnNext: number | null;
  readonly horizonCards: number | null;
  readonly method: string | null;
}

export interface ReplayEnvironment {
  readonly appVersion: string | null;
  readonly engineId: string | null;
  readonly engineLabel: string | null;
  readonly modelName: string | null;
  /** Named search configuration(s) in force – the configs themselves contain Infinity and do not round-trip through JSON. */
  readonly searchConfig: string | null;
  readonly liveTimeBudgetMs: number | null;
  readonly rulesVersion: string | null;
  /** The ACTUAL rules snapshot the game was scored with (plain JSON, not a reference). */
  readonly rules: unknown | null;
  readonly deck: { readonly size: number; readonly counts: DeckCounts } | null;
}

export interface ReplayInitialState {
  readonly columns: readonly Column[];
  readonly remainingDeck: DeckCounts;
  readonly score: number;
  readonly streak: number;
  readonly livesRemaining: number;
  readonly holdsRemaining: number;
  readonly perfectRunStillPossible: boolean;
}

export interface ReplaySummary {
  readonly finalScore: number;
  readonly cardsPlayed: number;
  readonly deckSize: number | null;
  readonly busts: number;
  readonly holdsUsed: number;
  readonly livesRemaining: number;
  readonly twentyOnes: number;
  readonly fiveCards: number;
  readonly fiveCard21s: number;
  readonly threeSevens: number;
  readonly longestStreak: number;
  readonly streakBonusPoints: number;
  readonly perfectBonusAwarded: boolean;
  readonly perfectRunStillPossible: boolean;
  readonly completionReason: GameOverReason | null;
  /** First to last recorded action, or null when the timestamps are unusable. */
  readonly elapsedMs: number | null;
  readonly corrections: number;
  readonly engineErrors: number;
}

/**
 * Optional, separately-labelled later analysis. NEVER mixed into the observation fields: a hindsight
 * result is not what the engine recommended at the time.
 */
export interface ReplayAnalysis {
  readonly method: string;
  readonly version: string | null;
  readonly status: 'ok' | 'partial' | 'failed';
  readonly ranAt: number | null;
  readonly scope: string | null;
  readonly result: unknown;
}

export interface ReplayRecord {
  readonly schemaVersion: number;
  readonly gameId: string;
  /** Bumped on every persisted change of this game; a stale write must never overwrite a newer one. */
  readonly revision: number;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly savedAt: number | null;
  readonly outcome: ReplayOutcome;
  readonly source: ReplaySource;
  /** Free-form provenance, e.g. 'app · live play' or 'imported from 21-replay-….json'. */
  readonly provenance: string | null;
  readonly environment: ReplayEnvironment;
  readonly initialState: ReplayInitialState;
  readonly journal: readonly JournalEntry[];
  /** The canonical move sequence after corrections – renders directly in <ReplayView>. */
  readonly moves: readonly ActionRecord[];
  /** Index-aligned with `moves`; an entry is null where no diagnostics were captured (holds, legacy). */
  readonly decisions: readonly (ReplayDecision | null)[];
  readonly summary: ReplaySummary;
  readonly analysis: readonly ReplayAnalysis[] | null;
}

/** A record as stored, plus whatever the store needs that is not part of the portable document. */
export interface StoredReplay extends ReplayRecord {}

// ---------------------------------------------------------------------------
// Derivation helpers (pure)
// ---------------------------------------------------------------------------

export function initialStateOf(game: GameState, rules: { readonly maxLives: number; readonly maxHolds: number }): ReplayInitialState {
  const first = game.actionHistory[0];
  return {
    columns: first ? first.columnsBefore : game.columns,
    remainingDeck: startingDeck(game),
    score: 0,
    streak: 0,
    livesRemaining: rules.maxLives,
    holdsRemaining: rules.maxHolds,
    perfectRunStillPossible: true,
  };
}

/** The deck as it was before the first card: current counts plus every card seen. */
function startingDeck(game: GameState): DeckCounts {
  const counts = [...game.remainingDeck];
  for (const card of game.cardsSeen) {
    const i = RANK_ORDER.indexOf(card);
    if (i >= 0) counts[i] = (counts[i] ?? 0) + 1;
  }
  return counts;
}

const RANK_ORDER: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];

export function summaryOf(game: GameState, extra: { readonly corrections: number; readonly engineErrors: number; readonly deckSize: number | null }): ReplaySummary {
  const stamps = game.actionHistory.map((r) => r.timestamp).filter((t) => Number.isFinite(t) && t > 0);
  const elapsed = stamps.length >= 2 ? Math.max(0, stamps[stamps.length - 1]! - stamps[0]!) : null;
  return {
    finalScore: game.currentScore,
    cardsPlayed: game.cardsProcessed,
    deckSize: extra.deckSize,
    busts: game.bustsUsed,
    holdsUsed: game.holdsUsed,
    livesRemaining: game.livesRemaining,
    twentyOnes: game.tally.twentyOnes,
    fiveCards: game.tally.fiveCards,
    fiveCard21s: game.tally.fiveCard21s,
    threeSevens: game.tally.threeSevens,
    longestStreak: game.tally.longestStreak,
    streakBonusPoints: game.tally.streakBonusPoints,
    perfectBonusAwarded: game.perfectBonusAwarded,
    perfectRunStillPossible: game.perfectRunStillPossible,
    completionReason: game.gameOverReason,
    elapsedMs: elapsed,
    corrections: extra.corrections,
    engineErrors: extra.engineErrors,
  };
}

/** True when the game has no actions at all – such a session is never written to history. */
/**
 * Two recorded moves are the same card ENTRY: same kind, card and entry time. A correction keeps all three and changes
 * only the placement, so this is what identifies a game and its moves; `sameMove` adds the placement.
 */
export function sameEntry(a: ActionRecord, b: ActionRecord): boolean {
  return a.kind === b.kind && a.incomingCard === b.incomingCard && a.timestamp === b.timestamp;
}

/** Two recorded moves are the same move: same entry (kind, card, time) and the same placement. */
export function sameMove(a: ActionRecord, b: ActionRecord): boolean {
  return sameEntry(a, b) && JSON.stringify(a.actualMove) === JSON.stringify(b.actualMove);
}

/** How many leading card ENTRIES two move lists share (placements may differ – see `sameEntry`). */
export function commonEntryPrefixLength(a: readonly ActionRecord[], b: readonly ActionRecord[]): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && sameEntry(a[i]!, b[i]!)) i++;
  return i;
}

/**
 * How many leading moves two move lists share. 0 with both nonempty means two DIFFERENT games; equal to the
 * shorter length means one continues the other; anything in between means they share a start and then branch.
 */
export function commonPrefixLength(a: readonly ActionRecord[], b: readonly ActionRecord[]): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && sameMove(a[i]!, b[i]!)) i++;
  return i;
}

export function isEmptyGame(game: GameState): boolean {
  return game.actionHistory.length === 0 && game.cardsProcessed === 0;
}

/** The outcome implied by a state on its own (the caller adds ABANDONED / TIMER_EXPIRED, which the engine cannot know). */
export function outcomeOf(game: GameState): ReplayOutcome {
  if (!game.gameOver) return 'IN_PROGRESS';
  return game.gameOverReason === 'OUT_OF_LIVES' ? 'OUT_OF_LIVES' : 'DECK_COMPLETE';
}

export function isFinal(outcome: ReplayOutcome): boolean {
  return outcome !== 'IN_PROGRESS';
}

// ---------------------------------------------------------------------------
// Tolerant reading. Never throws; returns null for anything that cannot be used.
// ---------------------------------------------------------------------------

const OUTCOMES: readonly ReplayOutcome[] = ['IN_PROGRESS', 'DECK_COMPLETE', 'OUT_OF_LIVES', 'TIMER_EXPIRED', 'ABANDONED'];
const SOURCES: readonly ReplaySource[] = ['real', 'practice', 'unknown', 'imported'];

function num(x: unknown): number | null {
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
}

function str(x: unknown): string | null {
  return typeof x === 'string' ? x : null;
}

function bool(x: unknown): boolean | null {
  return typeof x === 'boolean' ? x : null;
}

/**
 * Validate and repair a record read from storage, an export file or an import.
 * Returns null when the essentials are missing or the schema is from the future.
 */
export function normaliseReplay(raw: unknown): ReplayRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const version = num(r.schemaVersion);
  if (version === null || version > REPLAY_SCHEMA_VERSION) return null;
  const gameId = str(r.gameId);
  if (!gameId) return null;
  if (!Array.isArray(r.moves)) return null;
  const moves = r.moves.filter((m): m is ActionRecord => typeof m === 'object' && m !== null && 'actualMove' in (m as object));
  const summaryRaw = (typeof r.summary === 'object' && r.summary !== null ? r.summary : {}) as Record<string, unknown>;
  const outcome = OUTCOMES.includes(r.outcome as ReplayOutcome) ? (r.outcome as ReplayOutcome) : 'IN_PROGRESS';
  const source = SOURCES.includes(r.source as ReplaySource) ? (r.source as ReplaySource) : 'unknown';
  const envRaw = (typeof r.environment === 'object' && r.environment !== null ? r.environment : {}) as Record<string, unknown>;
  const initRaw = (typeof r.initialState === 'object' && r.initialState !== null ? r.initialState : {}) as Record<string, unknown>;
  const decisions = Array.isArray(r.decisions) ? r.decisions.map((d) => (typeof d === 'object' && d !== null ? (d as ReplayDecision) : null)) : moves.map(() => null);
  const journal = Array.isArray(r.journal)
    ? r.journal.filter((e): e is JournalEntry => typeof e === 'object' && e !== null && typeof (e as JournalEntry).type === 'string')
    : [];
  return {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    gameId,
    revision: num(r.revision) ?? 0,
    startedAt: num(r.startedAt),
    endedAt: num(r.endedAt),
    savedAt: num(r.savedAt),
    outcome,
    source,
    provenance: str(r.provenance),
    environment: {
      appVersion: str(envRaw.appVersion),
      engineId: str(envRaw.engineId),
      engineLabel: str(envRaw.engineLabel),
      modelName: str(envRaw.modelName),
      searchConfig: str(envRaw.searchConfig),
      liveTimeBudgetMs: num(envRaw.liveTimeBudgetMs),
      rulesVersion: str(envRaw.rulesVersion),
      rules: envRaw.rules ?? null,
      deck: typeof envRaw.deck === 'object' && envRaw.deck !== null ? (envRaw.deck as ReplayEnvironment['deck']) : null,
    },
    initialState: {
      columns: Array.isArray(initRaw.columns) ? (initRaw.columns as readonly Column[]) : [],
      remainingDeck: Array.isArray(initRaw.remainingDeck) ? (initRaw.remainingDeck as DeckCounts) : [],
      score: num(initRaw.score) ?? 0,
      streak: num(initRaw.streak) ?? 0,
      livesRemaining: num(initRaw.livesRemaining) ?? 0,
      holdsRemaining: num(initRaw.holdsRemaining) ?? 0,
      perfectRunStillPossible: bool(initRaw.perfectRunStillPossible) ?? true,
    },
    journal,
    moves,
    decisions: decisions.length === moves.length ? decisions : moves.map((_, i) => decisions[i] ?? null),
    summary: {
      finalScore: num(summaryRaw.finalScore) ?? lastScore(moves),
      cardsPlayed: num(summaryRaw.cardsPlayed) ?? moves.filter((m) => m.kind === 'CARD').length,
      deckSize: num(summaryRaw.deckSize),
      busts: num(summaryRaw.busts) ?? 0,
      holdsUsed: num(summaryRaw.holdsUsed) ?? 0,
      livesRemaining: num(summaryRaw.livesRemaining) ?? 0,
      twentyOnes: num(summaryRaw.twentyOnes) ?? 0,
      fiveCards: num(summaryRaw.fiveCards) ?? 0,
      fiveCard21s: num(summaryRaw.fiveCard21s) ?? 0,
      threeSevens: num(summaryRaw.threeSevens) ?? 0,
      longestStreak: num(summaryRaw.longestStreak) ?? 0,
      streakBonusPoints: num(summaryRaw.streakBonusPoints) ?? 0,
      perfectBonusAwarded: bool(summaryRaw.perfectBonusAwarded) ?? false,
      perfectRunStillPossible: bool(summaryRaw.perfectRunStillPossible) ?? false,
      completionReason: (summaryRaw.completionReason as GameOverReason | null) ?? null,
      elapsedMs: num(summaryRaw.elapsedMs),
      corrections: num(summaryRaw.corrections) ?? 0,
      engineErrors: num(summaryRaw.engineErrors) ?? 0,
    },
    analysis: Array.isArray(r.analysis) ? (r.analysis as readonly ReplayAnalysis[]) : null,
  };
}

function lastScore(moves: readonly ActionRecord[]): number {
  const last = moves[moves.length - 1];
  return last ? last.scoreAfter : 0;
}

/** The chain-readiness fields of a candidate, mapped onto the risk block (one-card horizon probabilities). */
export function riskFromChain(chain: ChainInfo | null | undefined, perfect: { readonly p: number | null; readonly method: string | null }): ReplayRisk {
  return {
    perfectProbability: perfect.p,
    perfectMethod: perfect.method,
    pScoreNext: chain ? chain.pScoreNext : null,
    pChain2: chain ? chain.pChain2 : null,
    pChain3: chain ? chain.pChain3 : null,
    pNoSafeColumnNext: chain ? chain.pNoSafeColumn : null,
    horizonCards: chain ? 1 : null,
    method: chain ? 'exact remaining-deck counts (chainReadiness), one-card horizon' : null,
  };
}
