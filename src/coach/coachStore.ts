/**
 * COACH · store – one analysis per recorded game, kept in localStorage, and the aggregate summary.
 *
 * Reading is TOTAL (the realResults.ts contract): malformed JSON, a non-array, entries that are not objects,
 * missing or mistyped fields – everything is repaired or dropped, nothing throws. An analysis without a
 * gameId or a finite myScore is unusable and dropped; every other field falls back to null / 0.
 *
 * The three numbers the Coach talks about, per game:
 *  · foresight − mine  = "left on the table"      (what ANY player could still have gained knowing the deck)
 *  · engine   − mine   = "cost of deviating"      (what the production engine would have scored on the same deck)
 *  · foresight − engine = "the engine's own gap"  (what even the engine cannot see without the future)
 * The summary averages each gap over the games where BOTH sides are known (paired), never over mixed sets.
 */
import type { EngineLine, ForesightResult } from './types';

export const COACH_KEY = 'twentyone.coach.v1';

export interface DeviationTotals {
  readonly count: number;
  readonly estimatedCost: number;
  readonly unknownCosts: number;
}

export interface CoachAnalysis {
  readonly gameId: string;
  readonly analysedAt: number;
  /** Cards of the deck the analysis saw (52 for a finished deck). */
  readonly cardsKnown: number;
  /** The whole deck was dealt (a third bust ends a game early: then the engine line / foresight cover only the cards seen). */
  readonly complete: boolean;
  readonly myScore: number;
  readonly engineLine: EngineLine | null;
  readonly foresight: ForesightResult | null;
  readonly deviations: DeviationTotals;
  /** Σ (best − actual) over the exactly solved last cards (replayOracle), or null when it was not run. */
  readonly exactEndgameLoss: number | null;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown, fallback: number): number => (isNum(v) ? v : fallback);
const numOrNull = (v: unknown): number | null => (isNum(v) ? v : null);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

const ENGINE_IDS = new Set(['optimal', 'optimal7', 'optimal6', 'p4open', 'search2x', 'endgame13', 'perfectGuard']);

function normaliseEngineLine(raw: unknown): EngineLine | null {
  const e = obj(raw);
  if (!e || !isNum(e.score) || typeof e.engine !== 'string' || !ENGINE_IDS.has(e.engine)) return null;
  return {
    engine: e.engine as EngineLine['engine'],
    cardsDealt: num(e.cardsDealt, 0),
    score: e.score,
    busts: num(e.busts, 0),
    holdsUsed: num(e.holdsUsed, 0),
    cardsPlayed: num(e.cardsPlayed, 0),
    completed: bool(e.completed, false),
    perfect: bool(e.perfect, false),
    chains4: num(e.chains4, 0),
    chains3: num(e.chains3, 0),
    chains2: num(e.chains2, 0),
    streakPoints: num(e.streakPoints, 0),
    moves: Array.isArray(e.moves) ? e.moves.filter(isNum) : [],
  };
}

function normaliseForesight(raw: unknown): ForesightResult | null {
  const f = obj(raw);
  if (!f || !isNum(f.score)) return null;
  return {
    score: f.score,
    complete: bool(f.complete, false),
    cardsKnown: num(f.cardsKnown, 0),
    statesExpanded: num(f.statesExpanded, 0),
    ms: num(f.ms, 0),
    chains4: num(f.chains4, 0),
    chains3: num(f.chains3, 0),
    chains2: num(f.chains2, 0),
    fiveCard21s: num(f.fiveCard21s, 0),
    staysUsed: num(f.staysUsed, 0),
  };
}

export function normaliseAnalysis(raw: unknown): CoachAnalysis | null {
  const a = obj(raw);
  if (!a || typeof a.gameId !== 'string' || a.gameId === '' || !isNum(a.myScore)) return null;
  const dev = obj(a.deviations);
  return {
    gameId: a.gameId,
    analysedAt: num(a.analysedAt, 0),
    cardsKnown: num(a.cardsKnown, 0),
    complete: bool(a.complete, false),
    myScore: a.myScore,
    engineLine: normaliseEngineLine(a.engineLine),
    foresight: normaliseForesight(a.foresight),
    deviations: { count: num(dev?.count, 0), estimatedCost: num(dev?.estimatedCost, 0), unknownCosts: num(dev?.unknownCosts, 0) },
    exactEndgameLoss: numOrNull(a.exactEndgameLoss),
  };
}

/** PURE: stored text → clean list, one analysis per gameId (the later entry wins). Never throws. */
export function normaliseCoach(raw: string | null): CoachAnalysis[] {
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const byId = new Map<string, CoachAnalysis>();
  for (const entry of parsed as unknown[]) {
    const a = normaliseAnalysis(entry);
    if (a) byId.set(a.gameId, a);
  }
  return [...byId.values()];
}

type CoachStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function loadCoach(storage: CoachStorage): CoachAnalysis[] {
  try {
    return normaliseCoach(storage.getItem(COACH_KEY));
  } catch {
    return [];
  }
}

export function saveCoach(storage: CoachStorage, list: readonly CoachAnalysis[]): boolean {
  try {
    storage.setItem(COACH_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Replace the analysis of the same game, or append. */
export function upsertAnalysis(list: readonly CoachAnalysis[], analysis: CoachAnalysis): CoachAnalysis[] {
  const i = list.findIndex((a) => a.gameId === analysis.gameId);
  if (i < 0) return [...list, analysis];
  const next = [...list];
  next[i] = analysis;
  return next;
}

export function analysisFor(list: readonly CoachAnalysis[], gameId: string): CoachAnalysis | null {
  return list.find((a) => a.gameId === gameId) ?? null;
}

// ---------------------------------------------------------------------------
// Aggregate summary
// ---------------------------------------------------------------------------

export interface GapBucket {
  readonly label: string;
  readonly count: number;
}

export interface CoachSummary {
  /** Games with any analysis. */
  readonly n: number;
  /** Games on which each pair of numbers exists (the denominators of the means below). */
  readonly withEngine: number;
  readonly withForesight: number;
  readonly withBoth: number;
  readonly meanMine: number | null;
  /** Mean of my score over the games that have an engine line / a foresight result (paired with the mean below it). */
  readonly meanMineVsEngine: number | null;
  readonly meanEngine: number | null;
  readonly meanMineVsForesight: number | null;
  readonly meanForesight: number | null;
  /** foresight − mine, engine − mine, foresight − engine: each averaged over its paired games. */
  readonly meanLeftOnTable: number | null;
  readonly meanCostOfDeviating: number | null;
  readonly meanEngineGap: number | null;
  /** Of the games with an engine line: how often my score was ≥ / < the engine's. */
  readonly mineAtLeastEngine: number;
  readonly engineBeatMine: number;
  /** Foresight results that ran out of budget (their score is a lower bound). */
  readonly foresightIncomplete: number;
  readonly partialDecks: number;
  readonly deviationCount: number;
  readonly deviationCost: number;
  readonly deviationUnknown: number;
  /** Distribution of (foresight − mine) over the games where both exist. */
  readonly leftOnTableBuckets: readonly GapBucket[];
  /** Distribution of (engine − mine) over the games with an engine line. */
  readonly costBuckets: readonly GapBucket[];
}

const mean = (xs: readonly number[]): number | null => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

const GAP_EDGES: readonly { label: string; test: (x: number) => boolean }[] = [
  { label: 'below 0', test: (x) => x < 0 },
  { label: '0', test: (x) => x === 0 },
  { label: '1–250', test: (x) => x > 0 && x <= 250 },
  { label: '251–1,000', test: (x) => x > 250 && x <= 1000 },
  { label: '1,001–2,500', test: (x) => x > 1000 && x <= 2500 },
  { label: 'over 2,500', test: (x) => x > 2500 },
];

export function bucketGaps(gaps: readonly number[]): GapBucket[] {
  return GAP_EDGES.map((b) => ({ label: b.label, count: gaps.filter(b.test).length }));
}

export function summariseCoach(list: readonly CoachAnalysis[]): CoachSummary {
  const withEngine = list.filter((a) => a.engineLine !== null);
  const withForesight = list.filter((a) => a.foresight !== null);
  const withBoth = list.filter((a) => a.engineLine !== null && a.foresight !== null);
  const engineGaps = withEngine.map((a) => (a.engineLine as EngineLine).score - a.myScore);
  const foresightGaps = withForesight.map((a) => (a.foresight as ForesightResult).score - a.myScore);
  return {
    n: list.length,
    withEngine: withEngine.length,
    withForesight: withForesight.length,
    withBoth: withBoth.length,
    meanMine: mean(list.map((a) => a.myScore)),
    meanMineVsEngine: mean(withEngine.map((a) => a.myScore)),
    meanEngine: mean(withEngine.map((a) => (a.engineLine as EngineLine).score)),
    meanMineVsForesight: mean(withForesight.map((a) => a.myScore)),
    meanForesight: mean(withForesight.map((a) => (a.foresight as ForesightResult).score)),
    meanLeftOnTable: mean(foresightGaps),
    meanCostOfDeviating: mean(engineGaps),
    meanEngineGap: mean(withBoth.map((a) => (a.foresight as ForesightResult).score - (a.engineLine as EngineLine).score)),
    mineAtLeastEngine: engineGaps.filter((g) => g <= 0).length,
    engineBeatMine: engineGaps.filter((g) => g > 0).length,
    foresightIncomplete: withForesight.filter((a) => !(a.foresight as ForesightResult).complete).length,
    partialDecks: list.filter((a) => !a.complete).length,
    deviationCount: list.reduce((s, a) => s + a.deviations.count, 0),
    deviationCost: list.reduce((s, a) => s + a.deviations.estimatedCost, 0),
    deviationUnknown: list.reduce((s, a) => s + a.deviations.unknownCosts, 0),
    leftOnTableBuckets: bucketGaps(foresightGaps),
    costBuckets: bucketGaps(engineGaps),
  };
}
