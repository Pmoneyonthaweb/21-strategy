/**
 * Recorded real games (performance analysis only – never feeds the strategy). Pure data functions
 * for the results tracker: loading / normalising what is in localStorage, tagging, and the statistics.
 *
 * New entries are tagged with the engine that played them. Entries
 * recorded by earlier builds carry the strategy MODE that was selectable then ('SCORE', 'SAFE',
 * 'HIGH_ROLL', 'CLASSIC', …). Those are kept untouched and shown as "Legacy · <mode>"; they are
 * never compared against a different engine's simulated distribution.
 */
import { OPTIMAL_ENGINE } from '../config/optimalEngine';
import { MAZE_ENGINE } from '../config/mazeEngine';
import { PRESETS } from '../config/presets';

export interface RealGame {
  readonly id: number;
  readonly at: string;
  readonly score: number;
  readonly opponent: number | null;
  /** Engine tag of entries recorded since the single production engine. */
  readonly engine?: string;
  /** Legacy entries only: the strategy mode string stored by the build that recorded the game. */
  readonly mode?: string;
  readonly notes: string;
}

export const RESULTS_KEY = 'twentyone.results.v1';

export type ResultsFilter = 'ALL' | 'OPTIMAL' | 'LEGACY';

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * PURE: the stored text → a clean list. Tolerates anything: malformed JSON, a non-array, entries
 * that are not objects, missing or mistyped fields, any `mode` string. Entries without a numeric
 * score are dropped; every other problem is repaired field by field. Ids are made unique (they
 * key the list and address deletions). Never throws.
 */
export function normaliseResults(raw: string | null): RealGame[] {
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: RealGame[] = [];
  const ids = new Set<number>();
  let nextId = 1;
  for (const entry of parsed as unknown[]) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const e = entry as Readonly<Record<string, unknown>>;
    if (!isFiniteNumber(e.score)) continue;
    let id = isFiniteNumber(e.id) ? e.id : NaN;
    if (Number.isNaN(id) || ids.has(id)) {
      while (ids.has(nextId)) nextId++;
      id = nextId;
    }
    ids.add(id);
    out.push({
      id,
      at: typeof e.at === 'string' ? e.at : '',
      score: e.score,
      opponent: isFiniteNumber(e.opponent) ? e.opponent : null,
      ...(typeof e.engine === 'string' ? { engine: e.engine } : {}),
      ...(typeof e.mode === 'string' ? { mode: e.mode } : {}),
      notes: typeof e.notes === 'string' ? e.notes : '',
    });
  }
  return out;
}

type ResultsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function loadResults(storage: ResultsStorage): RealGame[] {
  try {
    return normaliseResults(storage.getItem(RESULTS_KEY));
  } catch {
    return [];
  }
}

export function saveResults(storage: ResultsStorage, list: readonly RealGame[]): void {
  try {
    storage.setItem(RESULTS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

/** Preserve the original Optimal-8 predicate for existing callers and saved results. */
export function isOptimalGame(g: RealGame): boolean {
  return g.engine === OPTIMAL_ENGINE.id;
}

/** Only games tagged with this exact engine may enter its simulated comparison. */
export function isGameForEngine(g: RealGame, engineId: string): boolean {
  return g.engine === engineId;
}

export function newOptimalGame(score: number, opponent: number | null, notes: string, now: Date = new Date(), engineId: string = OPTIMAL_ENGINE.id): RealGame {
  return { id: now.getTime(), at: now.toISOString(), score, opponent, engine: engineId, notes };
}

/**
 * PURE: pasted text → games, one per line, "me - opponent" (also "me vs opponent", "me, opponent", "me opponent",
 * or just "me"). Thousands separators and stray spaces are tolerated; lines without a leading number are skipped.
 * Returns the parsed games (my score first) and the lines it could not read, so the view can show them.
 */
export function parseScoreLines(text: string): { games: { score: number; opponent: number | null }[]; skipped: string[] } {
  const games: { score: number; opponent: number | null }[] = [];
  const skipped: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\d[\d,]*)(?:\s*(?:-|–|—|vs\.?|v|,|:|\/|\s)\s*(\d[\d,]*))?\s*$/i.exec(line.replace(/\s+/g, ' '));
    if (!m) {
      skipped.push(line);
      continue;
    }
    const score = Number(m[1]!.replace(/,/g, ''));
    const opponent = m[2] ? Number(m[2].replace(/,/g, '')) : null;
    if (!Number.isFinite(score) || (opponent !== null && !Number.isFinite(opponent))) {
      skipped.push(line);
      continue;
    }
    games.push({ score, opponent });
  }
  return { games, skipped };
}

/** Display names of the modes earlier builds stored. A Map: an arbitrary stored string can never reach a prototype key. */
const LEGACY_MODE_LABELS: ReadonlyMap<string, string> = new Map([
  ['CLASSIC', 'Classic'],
  ['SCORE', 'SCORE'],
  ['SAFE', 'SAFE'],
  ['HIGH_ROLL', 'HIGH-ROLL'],
  // earlier builds of the Optimal engine (the id is bumped whenever its expected distribution changes)
  ['optimal-2', 'Optimal (safety-first build)'],
  ['optimal-3', 'Optimal (no-bust build)'],
  ['optimal-4', 'Optimal (deliberate busts allowed)'],
  ['optimal-5', 'Optimal (10-card exact endgame)'],
  ['optimal-6', 'Optimal (never busts when a safe move exists)'],
  ['optimal-7', 'Optimal (busts on purpose allowed)'],
]);

/** Known engine name, or "Legacy · <whatever the entry says it was played with>". */
export function engineTagLabel(g: RealGame): string {
  if (g.engine === PRESETS['triumph-maze'].engineId) return MAZE_ENGINE.label;
  if (isOptimalGame(g)) return OPTIMAL_ENGINE.label;
  const stored = (g.mode ?? g.engine ?? '').trim();
  const name = LEGACY_MODE_LABELS.get(stored) ?? stored.slice(0, 24);
  return name ? `Legacy · ${name}` : 'Legacy';
}

export function filterResults(games: readonly RealGame[], filter: ResultsFilter, engineId: string = OPTIMAL_ENGINE.id): RealGame[] {
  if (filter === 'ALL') return [...games];
  return games.filter((g) => isGameForEngine(g, engineId) === (filter === 'OPTIMAL'));
}

export interface ResultsStats {
  readonly n: number;
  readonly mean: number;
  readonly median: number;
  readonly roll10: number | null;
  readonly roll20: number | null;
  readonly best: number;
  readonly worst: number;
  readonly ge8: number;
  readonly ge9: number;
  readonly ge10: number;
  readonly oppMean: number | null;
  /** Wins ÷ games with an opponent score (a tie is not a win). */
  readonly winRate: number | null;
  readonly withOpp: number;
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  /** Mean of (my score − opponent) over games with an opponent score. */
  readonly avgMargin: number | null;
  /** Wins ÷ opponent games among the last 10 games that have an opponent score. */
  readonly roll10WinRate: number | null;
}

export type Outcome = 'WIN' | 'LOSS' | 'TIE';

/** The outcome of a recorded game against its opponent score, or null when no opponent score was recorded. */
export function outcomeOf(g: Pick<RealGame, 'score' | 'opponent'>): Outcome | null {
  if (g.opponent === null) return null;
  return g.score > g.opponent ? 'WIN' : g.score < g.opponent ? 'LOSS' : 'TIE';
}

function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
}

export function summariseResults(games: readonly RealGame[]): ResultsStats {
  const scores = games.map((g) => g.score);
  const n = scores.length;
  const mean = n ? scores.reduce((a, b) => a + b, 0) / n : 0;
  const last = (k: number) => {
    const s = scores.slice(-k);
    return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
  };
  const withOpp = games.filter((g) => g.opponent !== null);
  const wins = withOpp.filter((g) => outcomeOf(g) === 'WIN').length;
  const losses = withOpp.filter((g) => outcomeOf(g) === 'LOSS').length;
  const ties = withOpp.length - wins - losses;
  const last10 = withOpp.slice(-10);
  return {
    wins,
    losses,
    ties,
    avgMargin: withOpp.length ? withOpp.reduce((a, g) => a + g.score - (g.opponent as number), 0) / withOpp.length : null,
    roll10WinRate: last10.length ? last10.filter((g) => outcomeOf(g) === 'WIN').length / last10.length : null,
    n,
    mean,
    median: median(scores),
    roll10: last(10),
    roll20: last(20),
    best: n ? Math.max(...scores) : 0,
    worst: n ? Math.min(...scores) : 0,
    ge8: n ? scores.filter((s) => s >= 8000).length / n : 0,
    ge9: n ? scores.filter((s) => s >= 9000).length / n : 0,
    ge10: n ? scores.filter((s) => s >= 10000).length / n : 0,
    oppMean: withOpp.length ? withOpp.reduce((a, g) => a + (g.opponent as number), 0) / withOpp.length : null,
    winRate: withOpp.length ? wins / withOpp.length : null,
    withOpp: withOpp.length,
  };
}

function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * x);
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  return 1 - d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
}

/** Two-sided z-test of the recorded mean against the simulated mean/sd. */
export function zTest(realMean: number, simMean: number, simSd: number, n: number): { z: number; p: number } {
  if (n === 0 || simSd <= 0) return { z: 0, p: 1 };
  const z = (realMean - simMean) / (simSd / Math.sqrt(n));
  const p = 2 * (1 - normalCdf(Math.abs(z)));
  return { z, p };
}
