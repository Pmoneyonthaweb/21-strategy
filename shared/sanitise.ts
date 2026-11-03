/**
 * CUSTOMER-FACING REPLAY RECORDS. The hosted client never receives engine internals, so the records it builds
 * contain none – this module is the server's guarantee of that regardless of what a client sends: every record
 * written to app.games passes through `sanitiseRecord`, which keeps the replay (moves, events, scores, journal)
 * and blanks every field the research schema reserves for search telemetry, values, alternatives and reasons.
 * Imports go through the same function, with the owner forced to the authenticated account.
 */
import type { ActionRecord, AnyMove, CardMove, GameEvent, Rank } from '../src/types/game';
import { RANKS } from '../src/types/game';
import { normaliseReplay, type JournalEntry, type ReplayDecision, type ReplayRecord } from '../src/replay/schema';
import { isEngineId, type EngineId, type GameKind } from './api';

export interface SanitiseContext {
  /** Engine display names (config); the stored engineLabel is always taken from here. */
  readonly engineNames: Readonly<Record<string, string>>;
  readonly maxBytes: number;
  /** Maximum moves per record (a 52-card deck plus holds and corrections never reaches this). */
  readonly maxMoves?: number;
}

export interface SanitisedRecord {
  readonly record: ReplayRecord;
  readonly engineId: EngineId | null;
  readonly gameKind: GameKind;
  readonly bytes: number;
}

const GAME_ID = /^[A-Za-z0-9_-]{8,64}$/;

function isRank(x: unknown): x is Rank {
  return typeof x === 'string' && (RANKS as readonly string[]).includes(x);
}

function isColumn(x: unknown): x is readonly Rank[] {
  return Array.isArray(x) && x.length <= 6 && x.every(isRank);
}

function isCardMove(x: unknown): x is CardMove {
  if (typeof x !== 'object' || x === null) return false;
  const m = x as Record<string, unknown>;
  if (m['type'] === 'PLAY') return Number.isInteger(m['column']) && (m['column'] as number) >= 0 && (m['column'] as number) < 8;
  if (m['type'] === 'HOLD_AND_PLAY') return Number.isInteger(m['column']) && Number.isInteger(m['holdColumn']) && (m['column'] as number) >= 0 && (m['holdColumn'] as number) >= 0 && (m['column'] as number) < 8 && (m['holdColumn'] as number) < 8;
  return false;
}

function isAnyMove(x: unknown): x is AnyMove {
  if (isCardMove(x)) return true;
  if (typeof x !== 'object' || x === null) return false;
  const m = x as Record<string, unknown>;
  return m['type'] === 'HOLD' && Number.isInteger(m['column']) && (m['column'] as number) >= 0 && (m['column'] as number) < 8;
}

function fin(x: unknown): number | null {
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
}

function cleanEvent(e: unknown): GameEvent | null {
  if (typeof e !== 'object' || e === null) return null;
  const v = e as Record<string, unknown>;
  switch (v['type']) {
    case 'SCORE':
      if (!Number.isInteger(v['column']) || !Array.isArray(v['scores']) || !isColumn(v['cards'])) return null;
      return { type: 'SCORE', column: v['column'] as number, scores: (v['scores'] as unknown[]).filter((s) => typeof s === 'string').slice(0, 4) as GameEvent extends { scores: infer S } ? S : never, points: fin(v['points']) ?? 0, streakBonus: fin(v['streakBonus']) ?? 0, streak: fin(v['streak']) ?? 0, cards: v['cards'] };
    case 'BUST':
      if (!Number.isInteger(v['column']) || !isColumn(v['cards'])) return null;
      return { type: 'BUST', column: v['column'] as number, cards: v['cards'], livesRemaining: fin(v['livesRemaining']) ?? 0 };
    case 'HOLD':
      if (!Number.isInteger(v['column']) || !isColumn(v['cleared'])) return null;
      return { type: 'HOLD', column: v['column'] as number, cleared: v['cleared'] };
    case 'PERFECT_BONUS':
      return { type: 'PERFECT_BONUS', points: fin(v['points']) ?? 0 };
    case 'NO_BUST_BONUS':
      return { type: 'NO_BUST_BONUS', points: fin(v['points']) ?? 0 };
    case 'GAME_OVER':
      return v['reason'] === 'DECK_COMPLETE' || v['reason'] === 'OUT_OF_LIVES' ? { type: 'GAME_OVER', reason: v['reason'] } : null;
    default:
      return null;
  }
}

function cleanMove(m: ActionRecord): ActionRecord | null {
  const r = m as unknown as Record<string, unknown>;
  if (r['kind'] !== 'CARD' && r['kind'] !== 'HOLD') return null;
  if (!isAnyMove(r['actualMove'])) return null;
  if (r['incomingCard'] !== null && !isRank(r['incomingCard'])) return null;
  if (r['recommendedMove'] !== null && !isCardMove(r['recommendedMove'])) return null;
  if (!Array.isArray(r['columnsBefore']) || !Array.isArray(r['columnsAfter'])) return null;
  if (!(r['columnsBefore'] as unknown[]).every(isColumn) || !(r['columnsAfter'] as unknown[]).every(isColumn)) return null;
  const events = Array.isArray(r['events']) ? (r['events'] as unknown[]).map(cleanEvent).filter((e): e is GameEvent => e !== null) : [];
  return {
    kind: r['kind'],
    incomingCard: (r['incomingCard'] as Rank | null) ?? null,
    recommendedMove: (r['recommendedMove'] as CardMove | null) ?? null,
    actualMove: r['actualMove'],
    followedRecommendation: typeof r['followedRecommendation'] === 'boolean' ? r['followedRecommendation'] : null,
    scoreBefore: fin(r['scoreBefore']) ?? 0,
    scoreAfter: fin(r['scoreAfter']) ?? 0,
    columnsBefore: r['columnsBefore'] as readonly (readonly Rank[])[],
    columnsAfter: r['columnsAfter'] as readonly (readonly Rank[])[],
    events,
    reason: typeof r['reason'] === 'string' ? r['reason'].slice(0, 160) : '',
    decisionTimeMs: fin(r['decisionTimeMs']),
    timestamp: fin(r['timestamp']) ?? 0,
  };
}

/** Only the fields that describe WHAT happened survive; every telemetry / evaluation field is null. */
function cleanDecision(d: ReplayDecision | null, index: number): ReplayDecision | null {
  if (!d) return null;
  const r = d as unknown as Record<string, unknown>;
  const src = r['actionSource'];
  const actionSource = src === 'engine-auto' || src === 'player-corrected' || src === 'player-hold' ? src : 'unknown';
  const action = r['action'] === 'PLAY' || r['action'] === 'HOLD_AND_PLAY' || r['action'] === 'BUST_ACCEPTED' ? r['action'] : null;
  return {
    moveIndex: index,
    engine: null,
    engineLabel: null,
    action,
    recommendedMove: isCardMove(r['recommendedMove']) ? r['recommendedMove'] : null,
    appliedMove: isCardMove(r['appliedMove']) ? r['appliedMove'] : null,
    actionSource,
    value: null,
    valueUnits: null,
    confidence: null,
    depth: null,
    retrievalMs: fin(r['retrievalMs']),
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
    bustClass: r['bustClass'] === 'locally_forced_bust' || r['bustClass'] === 'safety_override' ? r['bustClass'] : null,
    knownNext: isRank(r['knownNext']) ? r['knownNext'] : null,
  };
}

function cleanJournal(e: JournalEntry): JournalEntry {
  const r = e as unknown as Record<string, unknown>;
  return {
    id: fin(r['id']) ?? 0,
    at: fin(r['at']),
    type: r['type'] as JournalEntry['type'],
    moveIndex: fin(r['moveIndex']),
    card: isRank(r['card']) ? r['card'] : null,
    move: isCardMove(r['move']) ? r['move'] : null,
    supersedes: fin(r['supersedes']),
    note: typeof r['note'] === 'string' ? r['note'].slice(0, 160) : null,
  };
}

/**
 * Validate and strip a record a client sent. Returns null when it is not a usable replay (the caller answers
 * INVALID_REQUEST). Never throws.
 */
export function sanitiseRecord(raw: unknown, ctx: SanitiseContext): SanitisedRecord | null {
  const rec = normaliseReplay(raw);
  if (!rec || !GAME_ID.test(rec.gameId)) return null;
  const maxMoves = ctx.maxMoves ?? 400;
  if (rec.moves.length > maxMoves) return null;
  const moves: ActionRecord[] = [];
  for (const m of rec.moves) {
    const c = cleanMove(m);
    if (!c) return null;
    moves.push(c);
  }
  const engineId = isEngineId(rec.environment.engineId) ? rec.environment.engineId : null;
  const gameKind: GameKind = rec.environment.preset === 'blitz' ? 'blitz' : 'triumph';
  const record: ReplayRecord = {
    ...rec,
    provenance: rec.provenance ? rec.provenance.slice(0, 120) : null,
    environment: {
      appVersion: rec.environment.appVersion ? rec.environment.appVersion.slice(0, 40) : null,
      engineId,
      engineLabel: engineId ? (ctx.engineNames[engineId] ?? null) : null,
      modelName: null,
      searchConfig: null,
      liveTimeBudgetMs: null,
      rulesVersion: rec.environment.rulesVersion ? rec.environment.rulesVersion.slice(0, 40) : null,
      rules: rec.environment.rules,
      deck: rec.environment.deck,
      preset: gameKind,
    },
    journal: rec.journal.slice(0, 2000).map(cleanJournal),
    moves,
    decisions: moves.map((_, i) => cleanDecision(rec.decisions[i] ?? null, i)),
    analysis: null,
  };
  const bytes = Buffer.byteLength(JSON.stringify(record), 'utf8');
  if (bytes > ctx.maxBytes) return null;
  return { record, engineId, gameKind, bytes };
}
