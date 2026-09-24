/**
 * THE EXPORT LAYER: replay records in, one self-describing ZIP out. Pure — no DOM, no storage, no
 * clock of its own (the caller passes `at`), so it runs identically in the browser, in a worker and
 * in a Node test.
 *
 * Invariants this file guards:
 *  - NOTHING IS SILENTLY DROPPED. Every input is run through `normaliseReplay`; anything it rejects
 *    is reported twice — in `BundleResult.omitted` (for the UI) and in `manifest.omitted` (for whoever
 *    opens the ZIP later) — with a reason that says what was wrong.
 *  - The input records are never modified. `normaliseReplay` returns fresh objects and we only read.
 *  - FILE NAMES ARE UNIQUE inside the archive, even when two games share a score, a timestamp and the
 *    first bytes of their game id: collisions get `-2`, `-3`, … A name never contains a path
 *    separator, a space or anything a filesystem would object to.
 *  - The ZIP is readable without this app: manifest.json (machine), summary.csv (spreadsheet),
 *    README.txt (human), replays/*.json (the portable records themselves).
 *  - Missing values stay missing. An unknown timestamp is an EMPTY csv field, never 0 — the same rule
 *    the record schema itself follows.
 */
import { REPLAY_SCHEMA_VERSION, normaliseReplay } from './schema';
import type { ReplayRecord } from './schema';
import { buildZip } from './zip';
import type { ZipEntry } from './zip';

/** Bump when the LAYOUT of the bundle changes (file names, csv columns), not when a record changes. */
export const EXPORT_SCHEMA_VERSION = 1;

export interface BundleOmission {
  readonly gameId: string | null;
  readonly reason: string;
}

export interface BundleResult {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly included: number;
  readonly omitted: readonly BundleOmission[];
}

export interface BundleOptions {
  /** Export time, as Date.now(). A parameter, never a hidden clock, so an export is reproducible. */
  readonly at?: number;
  readonly appVersion?: string | null;
  readonly compress?: boolean;
  /**
   * Rows the CALLER already knows could not be read (for example database rows that no longer parse, which a
   * store's list() skips). They are reported exactly like rows rejected here: in `omitted`, `manifest.omitted`
   * and the README count – never silently left out.
   */
  readonly omitted?: readonly BundleOmission[];
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Filesystem-safe: letters, digits, dot, dash, underscore; no runs; never empty. */
function safeSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[\\/]+/g, '-')
    // Whitespace collapses to a separator BEFORE control characters are dropped, so a tab inside a
    // pasted game id is a word break rather than a character that silently disappears.
    .replace(/\s+/g, '-')
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+/, '')
    .replace(/[-.]+$/, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

/** `2026-09-24T03-10-00Z`, or 'undated' when the record carries no usable timestamp. */
function stampOf(at: number | null): string {
  if (at === null || !Number.isFinite(at)) return 'undated';
  try {
    return `${new Date(at).toISOString().slice(0, 19).replace(/:/g, '-')}Z`;
  } catch {
    return 'undated';
  }
}

/** The best timestamp a record has for "when was this game": saved, else ended, else started. */
function recordTime(rec: ReplayRecord): number | null {
  return rec.savedAt ?? rec.endedAt ?? rec.startedAt;
}

function scoreSegment(score: number): string {
  const n = Math.round(Number.isFinite(score) ? score : 0);
  return n < 0 ? `neg${Math.abs(n)}` : String(n);
}

/** e.g. `21-replay-2026-09-24T03-10-00Z-7500-ab12cd34.json`. Safe on every platform. */
export function replayFileName(rec: ReplayRecord): string {
  const id = safeSegment(rec.gameId.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toLowerCase(), 'game');
  return safeSegment(`21-replay-${stampOf(recordTime(rec))}-${scoreSegment(rec.summary.finalScore)}-${id}.json`, '21-replay.json');
}

/** The portable record itself, pretty-printed so a human can read the file in any editor. */
export function replayDocument(rec: ReplayRecord): string {
  return `${JSON.stringify(rec, null, 2)}\n`;
}

/** Same base name twice? The second one becomes `…-2.json`, the third `…-3.json`. */
function uniqueFileName(base: string, used: Set<string>): string {
  const claim = (name: string): string => {
    used.add(name.toLowerCase());
    return name;
  };
  if (!used.has(base.toLowerCase())) return claim(base);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  for (let n = 2; n < 100_000; n++) {
    const candidate = `${stem}-${n}${ext}`;
    if (!used.has(candidate.toLowerCase())) return claim(candidate);
  }
  return claim(`${stem}-${used.size + 1}${ext}`);
}

// ---------------------------------------------------------------------------
// Rejections
// ---------------------------------------------------------------------------

function gameIdOf(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const id = (raw as Record<string, unknown>).gameId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Why `normaliseReplay` refused this input, in words a user can act on. */
function rejectionReason(raw: unknown): string {
  if (raw === null) return 'not a replay record (null)';
  if (typeof raw !== 'object') return `not a replay record (${typeof raw})`;
  if (Array.isArray(raw)) return 'not a replay record (array)';
  const r = raw as Record<string, unknown>;
  const version = r.schemaVersion;
  if (typeof version !== 'number' || !Number.isFinite(version)) return 'missing or non-numeric schemaVersion';
  if (version > REPLAY_SCHEMA_VERSION) return `schemaVersion ${version} is newer than this build reads (max ${REPLAY_SCHEMA_VERSION})`;
  if (typeof r.gameId !== 'string' || r.gameId.length === 0) return 'missing gameId';
  if (!Array.isArray(r.moves)) return 'moves is missing or not an array';
  return 'record could not be validated';
}

// ---------------------------------------------------------------------------
// summary.csv
// ---------------------------------------------------------------------------

const CSV_COLUMNS: readonly string[] = [
  'gameId',
  'revision',
  'savedAt',
  'outcome',
  'source',
  'finalScore',
  'cardsPlayed',
  'busts',
  'holdsUsed',
  'twentyOnes',
  'fiveCards',
  'fiveCard21s',
  'threeSevens',
  'longestStreak',
  'streakBonusPoints',
  'perfectBonusAwarded',
  'completionReason',
  'elapsedMs',
  'corrections',
  'engineId',
  'rulesVersion',
  'fileName',
];

/** RFC 4180: quote when the value contains a comma, a quote or a newline; double the quotes. */
function csvCell(value: string | number | boolean | null): string {
  if (value === null) return '';
  const text = typeof value === 'string' ? value : String(value);
  if (text.length === 0) return '';
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvRow(cells: readonly (string | number | boolean | null)[]): string {
  return cells.map(csvCell).join(',');
}

/** An ISO string, or null when the app never knew the time (→ an EMPTY csv field, not 1970). */
function isoOrNull(at: number | null): string | null {
  if (at === null || !Number.isFinite(at)) return null;
  try {
    return new Date(at).toISOString();
  } catch {
    return null;
  }
}

function summaryCsv(games: readonly IncludedGame[]): string {
  const lines = [csvRow(CSV_COLUMNS)];
  for (const { rec, fileName } of games) {
    const s = rec.summary;
    lines.push(
      csvRow([
        rec.gameId,
        rec.revision,
        isoOrNull(rec.savedAt),
        rec.outcome,
        rec.source,
        s.finalScore,
        s.cardsPlayed,
        s.busts,
        s.holdsUsed,
        s.twentyOnes,
        s.fiveCards,
        s.fiveCard21s,
        s.threeSevens,
        s.longestStreak,
        s.streakBonusPoints,
        s.perfectBonusAwarded,
        s.completionReason,
        s.elapsedMs,
        s.corrections,
        rec.environment.engineId,
        rec.environment.rulesVersion,
        fileName,
      ]),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------
// README.txt
// ---------------------------------------------------------------------------

function readme(createdAt: string, included: number, omitted: number): string {
  const lines = [
    '21 Strategy - replay export',
    '',
    `Created: ${createdAt}`,
    `Games in this archive: ${included}${omitted > 0 ? ` (plus ${omitted} record(s) that could not be read - see manifest.json)` : ''}`,
    '',
    'WHAT IS IN HERE',
    '',
    '  manifest.json   The machine-readable index: one entry per game (game id, revision, file name,',
    '                  outcome, source, final score, saved-at), the schema versions this export was',
    '                  written with, and an "omitted" list naming every record that could NOT be read.',
    '',
    '  summary.csv     One row per game, for a spreadsheet. Opens in Excel / Numbers / Sheets. An empty',
    '                  cell means the app never recorded that value - it does NOT mean zero.',
    '',
    '  replays/*.json  The full record of each game: the starting layout, every card and where it was',
    '                  played, the engine decision behind each move (where one was captured), a journal',
    '                  of what happened including corrections, and the end-of-game summary.',
    '',
    '  README.txt      This file.',
    '',
    'THE NUMBERS',
    '',
    '  finalScore, twentyOnes, fiveCards, fiveCard21s, threeSevens, longestStreak, streakBonusPoints and',
    '  the perfect bonus are the SCORES THIS APP CALCULATED with its own engine from the cards that were',
    '  entered. They are not read off the real game screen, so they match the real table only as far as',
    '  the entered cards and the rules snapshot in each record do.',
    '',
    '  busts, holdsUsed and corrections count what happened while the game was played; "corrections" is',
    '  how many times the column was changed after the engine had already applied its recommendation.',
    '',
    '  An empty savedAt or elapsedMs means the time was never recorded, not that it was zero.',
    '',
    'PARTIAL GAMES',
    '',
    '  A game whose outcome is IN_PROGRESS or ABANDONED was never finished: it is a snapshot of a game',
    '  still running, or of one that was replaced by a new game. Its score and tallies are correct only',
    '  as far as it got - do not compare them with completed games.',
    '',
    'RE-IMPORTING',
    '',
    '  Reading these files back into the app is NOT supported yet. Today the export is one-way: for',
    '  keeping, for sharing, and for offline analysis. Each JSON file is a complete record, so keep the',
    '  archive as it is and a later build can import it.',
    '',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------
// The bundle
// ---------------------------------------------------------------------------

interface IncludedGame {
  readonly rec: ReplayRecord;
  readonly fileName: string;
}

/**
 * Build the whole export in memory. Includes EVERY record handed in (partial games too — the caller
 * decides what to pass); anything unreadable lands in `omitted` instead of vanishing.
 */
export async function buildExportBundle(records: readonly unknown[], options: BundleOptions = {}): Promise<BundleResult> {
  const at = options.at ?? Date.now();
  const appVersion = options.appVersion ?? null;
  const createdAt = isoOrNull(at) ?? new Date(0).toISOString();

  const included: IncludedGame[] = [];
  const omitted: BundleOmission[] = (options.omitted ?? []).map((o) => ({ gameId: o.gameId, reason: o.reason }));
  const used = new Set<string>();

  for (const raw of records) {
    const rec = normaliseReplay(raw);
    if (rec === null) {
      omitted.push({ gameId: gameIdOf(raw), reason: rejectionReason(raw) });
      continue;
    }
    included.push({ rec, fileName: uniqueFileName(replayFileName(rec), used) });
  }

  const manifest = {
    exportSchemaVersion: EXPORT_SCHEMA_VERSION,
    replaySchemaVersion: REPLAY_SCHEMA_VERSION,
    createdAt,
    appVersion,
    gameCount: included.length,
    games: included.map(({ rec, fileName }) => ({
      gameId: rec.gameId,
      revision: rec.revision,
      fileName,
      outcome: rec.outcome,
      source: rec.source,
      finalScore: rec.summary.finalScore,
      savedAt: isoOrNull(rec.savedAt),
    })),
    omitted,
  };

  const entries: ZipEntry[] = [
    { path: 'manifest.json', data: `${JSON.stringify(manifest, null, 2)}\n` },
    { path: 'summary.csv', data: summaryCsv(included) },
    { path: 'README.txt', data: readme(createdAt, included.length, omitted.length) },
    ...included.map(({ rec, fileName }) => ({ path: `replays/${fileName}`, data: replayDocument(rec) })),
  ];

  const bytes = await buildZip(entries, { at, compress: options.compress });
  const count = included.length;
  return {
    bytes,
    fileName: `21-replays-${stampOf(at)}-${count}-game${count === 1 ? '' : 's'}.zip`,
    included: count,
    omitted,
  };
}
