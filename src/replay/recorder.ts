/**
 * PURE BUILDERS for a ReplayRecord: game state + captured decisions -> the versioned document.
 *
 * Everything here is a total function of its inputs (no clock, no storage, no DOM), so the same game
 * always produces the same record and the whole thing is testable in Node.
 *
 * What is captured and what is NOT:
 *  - The full `Recommendation` exists only for the card that was just entered (session.lastRecommendation
 *    is overwritten by the next one), so `decisionFrom` must be called at that moment. Re-running the
 *    engine later would give DIFFERENT numbers – it is deadline-driven – and that would be a later
 *    analysis, not the original recommendation.
 *  - `nodes` means different things per search source; `nodesMeaning` records which, so nobody plots
 *    endgame states against search nodes.
 *  - The perfect-run probability is the calibrated model's estimate for the state AFTER the applied
 *    move, or null when the model is unavailable. Never 0 as a stand-in.
 */
import type { ActionRecord, CardMove, GameState, Rank, Recommendation } from '../types/game';
import { GAME_RULES, rulesVersion, totalDeckSize, type GameRules } from '../config/gameRules';
import { OPTIMAL_ENGINE } from '../config/optimalEngine';
import { compactFromGame, getCompactRules } from '../engine/compactGame';
import { perfectProbability } from '../engine/perfectModel';
import { PERFECT_MODEL } from '../strategies/generated/perfectModel';
import {
  REPLAY_SCHEMA_VERSION,
  initialStateOf,
  riskFromChain,
  summaryOf,
  type ActionSource,
  type JournalEntry,
  type ReplayAlternative,
  type ReplayDecision,
  type ReplayEnvironment,
  type ReplayOutcome,
  type ReplayRecord,
  type ReplaySource,
} from './schema';

/** Recorded as `environment.appVersion`; bump with the app, not with the schema. */
export const APP_VERSION = '1.0.0';

const PERFECT_METHOD = `perfectModel (calibrated, trained on engine ${PERFECT_MODEL.engine}, ${PERFECT_MODEL.trainGames} games, calibration error ${PERFECT_MODEL.calibrationErrorPp} pp)`;

export function environmentSnapshot(rules: GameRules = GAME_RULES): ReplayEnvironment {
  return {
    appVersion: APP_VERSION,
    engineId: OPTIMAL_ENGINE.id,
    engineLabel: OPTIMAL_ENGINE.label,
    modelName: OPTIMAL_ENGINE.modelName,
    // The configs themselves hold Infinity (nodeBudget, endgame.maxExpanded) and do not survive JSON.
    searchConfig: 'OPTIMAL_LIVE_SEARCH on the input path, OPTIMAL_PONDER_SEARCH in the background worker',
    liveTimeBudgetMs: OPTIMAL_ENGINE.timeBudgetMs,
    rulesVersion: rulesVersion(rules),
    rules: JSON.parse(JSON.stringify(rules)) as unknown,
    deck: { size: totalDeckSize(rules), counts: [...rules.deckComposition] },
  };
}

/** The perfect-run probability of a state, or null when the model cannot answer for it. */
export function perfectChance(game: GameState, rules: GameRules = GAME_RULES): number | null {
  try {
    return perfectProbability(compactFromGame(game, null, rules), getCompactRules(rules));
  } catch {
    return null;
  }
}

function alternativesOf(rec: Recommendation): readonly ReplayAlternative[] {
  return rec.alternatives.map((a) => ({
    move: a.move,
    label: a.label,
    value: a.value,
    busts: a.outcome.busts,
    clearsColumn: a.outcome.clearsColumn,
    usesHold: a.outcome.usesHold,
    points: a.outcome.points,
    streakBonus: a.outcome.streakBonus,
  }));
}

function nodesMeaning(source: ReplayDecision['searchSource']): ReplayDecision['nodesMeaning'] {
  if (source === 'endgame') return 'endgame-states';
  if (source === 'ponder') return 'worker-search-nodes';
  if (source === 'search') return 'search-nodes';
  return null;
}

/** P(Perfect survives) after a state: the model's estimate, 0 once the Perfect bonus is lost, null with no state. */
function perfectAfter(afterState: GameState | null, rules: GameRules): { readonly p: number | null; readonly method: string | null } {
  const p = afterState && afterState.perfectRunStillPossible ? perfectChance(afterState, rules) : afterState ? 0 : null;
  return { p, method: p === null ? null : PERFECT_METHOD };
}

/**
 * Snapshot one live decision. `afterState` is the state the applied move produced – its perfect-run
 * probability is the risk estimate recorded with the decision.
 */
export function decisionFrom(moveIndex: number, rec: Recommendation, afterState: GameState | null, rules: GameRules = GAME_RULES): ReplayDecision {
  const search = rec.search ?? null;
  const source = search?.source ?? null;
  const pondered = source === 'ponder';
  const best = rec.alternatives[0];
  return {
    moveIndex,
    engine: rec.engine,
    engineLabel: search?.engineLabel ?? null,
    action: rec.action,
    recommendedMove: rec.move,
    appliedMove: rec.move,
    actionSource: 'engine-auto',
    value: rec.value,
    valueUnits: search?.valueUnits ?? null,
    confidence: rec.confidence,
    depth: rec.depth,
    retrievalMs: rec.decisionMs,
    computeMs: search ? search.timeMs : null,
    computeWasBackground: search ? pondered : null,
    searchSource: source,
    exact: search ? search.exact : null,
    nodes: search ? search.nodes : null,
    nodesMeaning: nodesMeaning(source),
    ttHitRate: search ? search.ttHitRate : null,
    leafEvals: search ? search.leafEvals : null,
    extensions: search ? search.extensions : null,
    tacticalBudget: search ? search.tactical : null,
    timedOut: search ? search.timedOut : null,
    // Two different things the app must not conflate: a slow search vs. the engine throwing.
    searchIncomplete: search ? rec.fellBack : false,
    engineThrew: search ? false : rec.fellBack,
    alternatives: alternativesOf(rec),
    reasons: [...rec.reasons],
    risk: riskFromChain(best?.chain ?? null, perfectAfter(afterState, rules)),
    endgame: rec.endgame ? { expectedRemaining: rec.endgame.expectedRemaining, planRows: rec.endgame.plan.length } : null,
  };
}

/**
 * The same decision after the player moved the card somewhere else. The search fields still describe the
 * RECOMMENDATION (that is what the engine said), but `risk` is documented as "after the applied move", so it is
 * recomputed for `afterState` – the state the correction produced: the perfect-run estimate of that state, and no
 * chain numbers (the engine computed those for the board ITS move would have left, not this one). With no state
 * given the old risk block cannot be trusted either, so it is dropped rather than kept.
 */
export function withCorrection(decision: ReplayDecision | null, applied: CardMove, afterState: GameState | null, rules: GameRules = GAME_RULES): ReplayDecision | null {
  if (!decision) return null;
  // tapped away and back again: the card now sits where the engine recommended
  const backToRecommended = decision.recommendedMove !== null && JSON.stringify(decision.recommendedMove) === JSON.stringify(applied);
  return { ...decision, appliedMove: applied, actionSource: backToRecommended ? 'engine-auto' : 'player-corrected', risk: afterState ? riskFromChain(null, perfectAfter(afterState, rules)) : null };
}

/** A standalone Hold has no engine decision – record the action source and nothing else. */
export function holdDecision(moveIndex: number): ReplayDecision {
  return {
    moveIndex,
    engine: null,
    engineLabel: null,
    action: null,
    recommendedMove: null,
    appliedMove: null,
    actionSource: 'player-hold',
    value: null,
    valueUnits: null,
    confidence: null,
    depth: null,
    retrievalMs: null,
    computeMs: null,
    computeWasBackground: null,
    searchSource: null,
    exact: null,
    nodes: null,
    nodesMeaning: null,
    ttHitRate: null,
    leafEvals: null,
    extensions: null,
    tacticalBudget: null,
    timedOut: null,
    searchIncomplete: null,
    engineThrew: null,
    alternatives: null,
    reasons: null,
    risk: null,
    endgame: null,
  };
}

export interface JournalInput {
  readonly type: JournalEntry['type'];
  readonly at: number | null;
  readonly moveIndex?: number | null;
  readonly card?: Rank | null;
  readonly move?: CardMove | null;
  readonly supersedes?: number | null;
  readonly note?: string | null;
}

export function journalEntry(id: number, input: JournalInput): JournalEntry {
  return {
    id,
    at: input.at,
    type: input.type,
    moveIndex: input.moveIndex ?? null,
    card: input.card ?? null,
    move: input.move ?? null,
    supersedes: input.supersedes ?? null,
    note: input.note ?? null,
  };
}

export interface RecordInput {
  readonly gameId: string;
  readonly revision: number;
  readonly game: GameState;
  readonly decisions: readonly (ReplayDecision | null)[];
  readonly journal: readonly JournalEntry[];
  readonly source: ReplaySource;
  readonly outcome: ReplayOutcome;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly savedAt: number | null;
  readonly provenance: string | null;
  readonly corrections: number;
  readonly engineErrors: number;
  readonly rules?: GameRules;
}

export function buildRecord(input: RecordInput): ReplayRecord {
  const rules = input.rules ?? GAME_RULES;
  const deckSize = totalDeckSize(rules);
  const moves: readonly ActionRecord[] = input.game.actionHistory;
  const decisions = moves.map((_, i) => input.decisions[i] ?? null);
  return {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    gameId: input.gameId,
    revision: input.revision,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    savedAt: input.savedAt,
    outcome: input.outcome,
    source: input.source,
    provenance: input.provenance,
    environment: environmentSnapshot(rules),
    initialState: initialStateOf(input.game, rules),
    journal: input.journal,
    moves,
    decisions,
    summary: summaryOf(input.game, { corrections: input.corrections, engineErrors: input.engineErrors, deckSize }),
    analysis: null,
  };
}

/** Human label for a record's action source mix (used by the History list). */
export function actionSourceLabel(source: ActionSource): string {
  if (source === 'engine-auto') return 'auto-applied recommendation';
  if (source === 'player-corrected') return 'corrected by the player';
  if (source === 'player-hold') return 'player Hold';
  return 'unknown';
}
