/**
 * COACH · practice ledger – the running, PAIRED record of every challenger against the production engine.
 *
 * Paired means both engines played the same decks, so the statistic is the per-deck difference
 * (challenger − production). The ledger keeps the sufficient statistics (n, Σd, Σd²) so the mean, its
 * standard error and a 95 % interval can be recomputed after every batch without storing every deck.
 *
 * No deck is ever replayed: practice decks are deckOf(PRACTICE_SEED, index) with the index starting at
 * 1,000,000 (far above anything the Simulation Lab uses) and advancing by the number of games run.
 * The "my recorded decks" record lists the gameIds it already covers for the same reason.
 *
 * Reading is TOTAL (never throws); unknown challenger ids are dropped, mistyped fields fall back to 0.
 */
import type { ChallengerId, PracticeResult } from './types';

export const PRACTICE_KEY = 'twentyone.coach.practice.v1';
export const PRACTICE_SEED = 7_654_321;
export const PRACTICE_START_INDEX = 1_000_000;

export const CHALLENGER_IDS: readonly ChallengerId[] = ['optimal7', 'optimal6', 'p4open', 'search2x', 'endgame13', 'perfectGuard'];

export interface LedgerEntry {
  readonly games: number;
  /** Σ (challenger − production) and Σ (challenger − production)². */
  readonly sumDiff: number;
  readonly sumDiffSq: number;
  readonly sumChallenger: number;
  readonly sumEngine: number;
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  /** Practice record only: the next fresh deck index (never replay a deck). */
  readonly nextStartIndex: number;
  readonly perfectChallenger: number;
  readonly perfectEngine: number;
  readonly bustsChallenger: number;
  readonly bustsEngine: number;
  /** "My decks" record only: recorded games already replayed with this challenger. */
  readonly replayedGameIds: readonly string[];
  readonly updatedAt: number | null;
}

export type LedgerRecords = Readonly<Partial<Record<ChallengerId, LedgerEntry>>>;

export interface PracticeLedger {
  /** Fresh seeded decks, challenger vs production engine. */
  readonly practice: LedgerRecords;
  /** My recorded decks: challenger's line vs the production engine's stored line. */
  readonly myDecks: LedgerRecords;
}

export const EMPTY_LEDGER: PracticeLedger = { practice: {}, myDecks: {} };

export function emptyEntry(): LedgerEntry {
  return {
    games: 0,
    sumDiff: 0,
    sumDiffSq: 0,
    sumChallenger: 0,
    sumEngine: 0,
    wins: 0,
    losses: 0,
    ties: 0,
    nextStartIndex: PRACTICE_START_INDEX,
    perfectChallenger: 0,
    perfectEngine: 0,
    bustsChallenger: 0,
    bustsEngine: 0,
    replayedGameIds: [],
    updatedAt: null,
  };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown, fallback: number): number => (isNum(v) ? v : fallback);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function isChallengerId(v: unknown): v is ChallengerId {
  return typeof v === 'string' && (CHALLENGER_IDS as readonly string[]).includes(v);
}

export function normaliseEntry(raw: unknown): LedgerEntry | null {
  const e = obj(raw);
  if (!e) return null;
  const empty = emptyEntry();
  const games = Math.max(0, Math.floor(num(e.games, 0)));
  return {
    ...empty,
    games,
    sumDiff: num(e.sumDiff, 0),
    sumDiffSq: Math.max(0, num(e.sumDiffSq, 0)),
    sumChallenger: num(e.sumChallenger, 0),
    sumEngine: num(e.sumEngine, 0),
    wins: num(e.wins, 0),
    losses: num(e.losses, 0),
    ties: num(e.ties, 0),
    // A stored index below the floor would replay decks: clamp up. The floor plus games played is the safe minimum.
    nextStartIndex: Math.max(PRACTICE_START_INDEX + games, Math.floor(num(e.nextStartIndex, PRACTICE_START_INDEX))),
    perfectChallenger: num(e.perfectChallenger, 0),
    perfectEngine: num(e.perfectEngine, 0),
    bustsChallenger: num(e.bustsChallenger, 0),
    bustsEngine: num(e.bustsEngine, 0),
    replayedGameIds: Array.isArray(e.replayedGameIds) ? e.replayedGameIds.filter((id): id is string => typeof id === 'string') : [],
    updatedAt: isNum(e.updatedAt) ? e.updatedAt : null,
  };
}

function normaliseRecords(raw: unknown): LedgerRecords {
  const r = obj(raw);
  if (!r) return {};
  const out: Partial<Record<ChallengerId, LedgerEntry>> = {};
  for (const [k, v] of Object.entries(r)) {
    if (!isChallengerId(k)) continue;
    const entry = normaliseEntry(v);
    if (entry) out[k] = entry;
  }
  return out;
}

/** PURE: stored text → a clean ledger. Never throws. */
export function normaliseLedger(raw: string | null): PracticeLedger {
  if (raw === null) return EMPTY_LEDGER;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_LEDGER;
  }
  const p = obj(parsed);
  if (!p) return EMPTY_LEDGER;
  return { practice: normaliseRecords(p.practice), myDecks: normaliseRecords(p.myDecks) };
}

type LedgerStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function loadLedger(storage: LedgerStorage): PracticeLedger {
  try {
    return normaliseLedger(storage.getItem(PRACTICE_KEY));
  } catch {
    return EMPTY_LEDGER;
  }
}

export function saveLedger(storage: LedgerStorage, ledger: PracticeLedger): boolean {
  try {
    storage.setItem(PRACTICE_KEY, JSON.stringify(ledger));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Accumulation (pure)
// ---------------------------------------------------------------------------

export interface PairedGame {
  readonly challenger: number;
  readonly engine: number;
  readonly perfectChallenger?: boolean;
  readonly perfectEngine?: boolean;
  readonly bustsChallenger?: number;
  readonly bustsEngine?: number;
}

/** Add paired games (same decks) to an entry. Does NOT advance nextStartIndex – see addPracticeResult. */
export function addPairedGames(entry: LedgerEntry, games: readonly PairedGame[], now: number = Date.now()): LedgerEntry {
  let { sumDiff, sumDiffSq, sumChallenger, sumEngine, wins, losses, ties, perfectChallenger, perfectEngine, bustsChallenger, bustsEngine } = entry;
  for (const g of games) {
    const d = g.challenger - g.engine;
    sumDiff += d;
    sumDiffSq += d * d;
    sumChallenger += g.challenger;
    sumEngine += g.engine;
    if (d > 0) wins++;
    else if (d < 0) losses++;
    else ties++;
    if (g.perfectChallenger) perfectChallenger++;
    if (g.perfectEngine) perfectEngine++;
    bustsChallenger += g.bustsChallenger ?? 0;
    bustsEngine += g.bustsEngine ?? 0;
  }
  return {
    ...entry,
    games: entry.games + games.length,
    sumDiff,
    sumDiffSq,
    sumChallenger,
    sumEngine,
    wins,
    losses,
    ties,
    perfectChallenger,
    perfectEngine,
    bustsChallenger,
    bustsEngine,
    updatedAt: now,
  };
}

/**
 * Fold a finished practice batch into the entry. The job must have engineA = the challenger and
 * engineB = the production engine; nextStartIndex moves past every deck the batch used.
 */
export function addPracticeResult(entry: LedgerEntry, result: PracticeResult, now: number = Date.now()): LedgerEntry {
  const n = Math.min(result.scoresA.length, result.scoresB.length);
  const games: PairedGame[] = [];
  for (let i = 0; i < n; i++) games.push({ challenger: result.scoresA[i]!, engine: result.scoresB[i]! });
  const next = addPairedGames(entry, games, now);
  return {
    ...next,
    perfectChallenger: entry.perfectChallenger + result.perfectA,
    perfectEngine: entry.perfectEngine + result.perfectB,
    bustsChallenger: entry.bustsChallenger + result.bustsA,
    bustsEngine: entry.bustsEngine + result.bustsB,
    nextStartIndex: Math.max(entry.nextStartIndex, result.job.startIndex + result.job.games),
  };
}

/** Fold one replayed recorded deck into the "my decks" entry; a deck already listed is ignored. */
export function addDeckReplay(entry: LedgerEntry, gameId: string, game: PairedGame, now: number = Date.now()): LedgerEntry {
  if (entry.replayedGameIds.includes(gameId)) return entry;
  const next = addPairedGames(entry, [game], now);
  return { ...next, replayedGameIds: [...entry.replayedGameIds, gameId] };
}

export function withEntry(ledger: PracticeLedger, kind: keyof PracticeLedger, id: ChallengerId, entry: LedgerEntry): PracticeLedger {
  return { ...ledger, [kind]: { ...ledger[kind], [id]: entry } };
}

export function entryOf(ledger: PracticeLedger, kind: keyof PracticeLedger, id: ChallengerId): LedgerEntry {
  return ledger[kind][id] ?? emptyEntry();
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

export const Z95 = 1.96;
/** The half-width the plain sentence aims for ("about N more decks needed for ±25"). */
export const TARGET_HALF_WIDTH = 25;

export interface Verdict {
  readonly games: number;
  readonly meanDiff: number | null;
  /** Sample standard deviation of the per-deck difference. */
  readonly sd: number | null;
  readonly se: number | null;
  /** 95 % half-width (Z95 · se). */
  readonly ci95: number | null;
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  readonly meanChallenger: number | null;
  readonly meanEngine: number | null;
  /** The interval excludes 0. */
  readonly decisive: boolean;
  readonly leader: 'challenger' | 'engine' | 'even' | null;
  /** More decks needed for a ±TARGET_HALF_WIDTH interval at the current spread (0 when already there). */
  readonly decksForTarget: number | null;
  readonly sentence: string;
}

const signed = (x: number): string => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.round(Math.abs(x)).toLocaleString('en-US')}`;

export function verdictOf(entry: LedgerEntry, challengerLabel = 'Challenger', engineLabel = 'the engine'): Verdict {
  const n = entry.games;
  const wlt = `${entry.wins}–${entry.losses}–${entry.ties}`;
  if (n === 0) {
    return {
      games: 0,
      meanDiff: null,
      sd: null,
      se: null,
      ci95: null,
      wins: entry.wins,
      losses: entry.losses,
      ties: entry.ties,
      meanChallenger: null,
      meanEngine: null,
      decisive: false,
      leader: null,
      decksForTarget: null,
      sentence: `No decks yet – run a batch to start the paired comparison of ${challengerLabel} against ${engineLabel}.`,
    };
  }
  const meanDiff = entry.sumDiff / n;
  const variance = n > 1 ? Math.max(0, (entry.sumDiffSq - n * meanDiff * meanDiff) / (n - 1)) : null;
  const sd = variance === null ? null : Math.sqrt(variance);
  const se = sd === null ? null : sd / Math.sqrt(n);
  const ci95 = se === null ? null : Z95 * se;
  const decisive = ci95 !== null && Math.abs(meanDiff) > ci95;
  const leader = meanDiff > 0 ? 'challenger' : meanDiff < 0 ? 'engine' : 'even';
  const decksForTarget = sd === null ? null : Math.max(0, Math.ceil(((Z95 * sd) / TARGET_HALF_WIDTH) ** 2) - n);
  const who = leader === 'challenger' ? `${challengerLabel} leads by ${signed(meanDiff)}` : leader === 'engine' ? `${engineLabel} leads by ${signed(-meanDiff)}` : 'Dead even';
  const pm = ci95 === null ? ' (one deck – no interval yet)' : ` ± ${Math.round(ci95).toLocaleString('en-US')}`;
  const tail =
    ci95 === null
      ? ''
      : decisive
        ? ` – decisive (the 95 % interval excludes 0).`
        : ` – not yet decisive${decksForTarget && decksForTarget > 0 ? `; about ${decksForTarget.toLocaleString('en-US')} more decks needed for ±${TARGET_HALF_WIDTH}` : ''}.`;
  return {
    games: n,
    meanDiff,
    sd,
    se,
    ci95,
    wins: entry.wins,
    losses: entry.losses,
    ties: entry.ties,
    meanChallenger: entry.sumChallenger / n,
    meanEngine: entry.sumEngine / n,
    decisive,
    leader,
    decksForTarget,
    sentence: `${who}${pm} after ${n.toLocaleString('en-US')} ${n === 1 ? 'deck' : 'decks'} (${wlt})${tail || '.'}`,
  };
}

export interface Leader {
  readonly id: ChallengerId;
  readonly verdict: Verdict;
}

/** The challenger with the best mean difference among those with any decks, or null when none has played. */
export function leaderOf(records: LedgerRecords): Leader | null {
  let best: Leader | null = null;
  for (const id of CHALLENGER_IDS) {
    const entry = records[id];
    if (!entry || entry.games === 0) continue;
    const verdict = verdictOf(entry);
    if (best === null || (verdict.meanDiff as number) > (best.verdict.meanDiff as number)) best = { id, verdict };
  }
  return best;
}
