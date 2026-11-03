/**
 * THE EXPORT IS READABLE WITHOUT THIS APP, AND NOTHING THE USER RECORDED IS LOST.
 *
 * These tests do not trust the writer's own view of what it wrote: they take the produced bytes,
 * walk the ZIP central directory by hand (inflating with node:zlib where the entry is deflated) and
 * assert on the files a spreadsheet, a text editor or a future importer would actually see:
 *  - every replays/*.json parses and re-normalises to the record it came from;
 *  - manifest.json lists exactly the files that are in the archive, under the same names;
 *  - summary.csv is one header + one row per included game, correctly quoted, with MISSING values
 *    left empty rather than reported as 0;
 *  - a record that cannot be read is named in `omitted` and in the manifest, and is NOT in replays/;
 *  - file names collide-and-survive (score + date + id prefix are not unique; the names are).
 *
 * Runs in vitest's 'node' environment: there is no DOM here, which is also what makes the
 * `downloadFile` no-DOM case testable.
 */
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { downloadFile, safeFileName } from '../lib/download';
import { buildExportBundle, replayDocument, replayFileName } from '../replay/exportBundle';
import { normaliseReplay } from '../replay/schema';
import type { ReplayOutcome, ReplayRecord, ReplaySource } from '../replay/schema';
import type { GameOverReason } from '../types/game';

// ---------------------------------------------------------------------------
// A ZIP reader that knows nothing about the writer
// ---------------------------------------------------------------------------

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

interface ParsedZip {
  /** Entry names in central-directory order. */
  readonly names: readonly string[];
  readonly text: ReadonlyMap<string, string>;
}

function readZip(bytes: Uint8Array): ParsedZip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  expect(eocd, 'end of central directory record').toBeGreaterThanOrEqual(0);
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const names: string[] = [];
  const text = new Map<string, string>();
  for (let n = 0; n < count; n++) {
    expect(view.getUint32(offset, true), 'central directory header').toBe(SIG_CENTRAL);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    expect(view.getUint32(localOffset, true), `local header of ${name}`).toBe(SIG_LOCAL);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const stored = bytes.subarray(dataStart, dataStart + compressedSize);
    expect([0, 8], `compression method of ${name}`).toContain(method);
    const plain = method === 8 ? new Uint8Array(inflateRawSync(stored)) : stored;
    expect(plain.length, `uncompressed size of ${name}`).toBe(uncompressedSize);
    names.push(name);
    text.set(name, decoder.decode(plain));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return { names, text };
}

/** One CSV record → its fields, undoing RFC 4180 quoting. */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      fields.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields;
}

/** The csv as rows of fields; the trailing CRLF is not a row. */
function csvRows(csv: string): string[][] {
  return csv.split('\r\n').filter((line) => line.length > 0).map(parseCsvLine);
}

// ---------------------------------------------------------------------------
// Records, built by hand (no engine needed)
// ---------------------------------------------------------------------------

interface Fixture {
  readonly gameId: string;
  readonly revision?: number;
  /** Used for startedAt / endedAt / savedAt alike. null = the app never knew the time. */
  readonly at?: number | null;
  readonly outcome?: ReplayOutcome;
  readonly source?: ReplaySource;
  readonly finalScore?: number;
  readonly elapsedMs?: number | null;
  readonly completionReason?: GameOverReason | null;
  readonly engineId?: string | null;
  readonly rulesVersion?: string | null;
}

function fixture(f: Fixture): ReplayRecord {
  const at = f.at === undefined ? Date.UTC(2026, 8, 24, 1, 0, 0) : f.at;
  return {
    schemaVersion: 1,
    gameId: f.gameId,
    revision: f.revision ?? 1,
    startedAt: at,
    endedAt: at,
    savedAt: at,
    outcome: f.outcome ?? 'DECK_COMPLETE',
    source: f.source ?? 'real',
    provenance: 'app · live play',
    environment: {
      appVersion: '1.0.0',
      engineId: f.engineId === undefined ? 'optimal-4' : f.engineId,
      engineLabel: 'Optimal',
      modelName: null,
      searchConfig: 'p4',
      liveTimeBudgetMs: 60,
      rulesVersion: f.rulesVersion === undefined ? 'rules-1' : f.rulesVersion,
      rules: null,
      deck: null,
    },
    initialState: {
      columns: [[], [], [], []],
      remainingDeck: [4, 4, 4, 4, 4, 4, 4, 4, 4, 16],
      score: 0,
      streak: 0,
      livesRemaining: 3,
      holdsRemaining: 2,
      perfectRunStillPossible: true,
    },
    journal: [],
    moves: [],
    decisions: [],
    summary: {
      finalScore: f.finalScore ?? 7500,
      cardsPlayed: 52,
      deckSize: 52,
      busts: 1,
      holdsUsed: 2,
      livesRemaining: 2,
      twentyOnes: 9,
      fiveCards: 3,
      fiveCard21s: 1,
      threeSevens: 0,
      longestStreak: 4,
      streakBonusPoints: 900,
      perfectBonusAwarded: false,
      perfectRunStillPossible: false,
      completionReason: f.completionReason === undefined ? 'DECK_COMPLETE' : f.completionReason,
      elapsedMs: f.elapsedMs === undefined ? 421_000 : f.elapsedMs,
      corrections: 2,
      engineErrors: 0,
    },
    analysis: null,
  };
}

const AT_EXPORT = Date.UTC(2026, 8, 24, 3, 20, 0);

/** A whole game with the timestamp and score from the brief's example file name. */
const GOOD = fixture({ gameId: 'ab12cd34-0001-4f00-9abc-000000000001', at: Date.UTC(2026, 8, 24, 3, 10, 0), finalScore: 7500 });
/** Two games that agree on score, date AND the first 8 characters of the id. */
const DUP_A = fixture({ gameId: 'dup12345-aaa', at: Date.UTC(2026, 8, 24, 2, 0, 0), finalScore: 4200, revision: 3 });
const DUP_B = fixture({ gameId: 'dup12345-bbb', at: Date.UTC(2026, 8, 24, 2, 0, 0), finalScore: 4200, revision: 7 });
/** Unfinished: no timestamps, no completion reason, no elapsed time, no engine tag. */
const PARTIAL = fixture({
  gameId: 'inprogress-9',
  at: null,
  outcome: 'IN_PROGRESS',
  source: 'practice',
  finalScore: 1200,
  elapsedMs: null,
  completionReason: null,
  engineId: null,
});
/** A different rules snapshot, and an id full of things a file name and a csv both hate. */
const WEIRD = fixture({
  gameId: 'a/b,"c" d',
  at: Date.UTC(2026, 8, 23, 23, 45, 30),
  finalScore: 6100,
  rulesVersion: 'rules-2.0.0-beta',
  source: 'imported',
});
const FROM_THE_FUTURE = { schemaVersion: 99, gameId: 'future-1', moves: [] };

const ALL: readonly unknown[] = [GOOD, DUP_A, DUP_B, PARTIAL, WEIRD, FROM_THE_FUTURE, null];

const GOOD_NAME = '21-replay-2026-09-24T03-10-00Z-7500-ab12cd34.json';
const DUP_NAME = '21-replay-2026-09-24T02-00-00Z-4200-dup12345.json';

describe('replay export bundle', () => {
  it('writes a manifest, a csv, a readme and one json per game, under the names the manifest promises', async () => {
    const bundle = await buildExportBundle([GOOD, DUP_A, DUP_B], { at: AT_EXPORT, appVersion: '1.0.0' });
    expect(bundle.included).toBe(3);
    expect(bundle.omitted).toEqual([]);
    expect(bundle.fileName).toBe('21-replays-2026-09-24T03-20-00Z-3-games.zip');

    const zip = readZip(bundle.bytes);
    expect(zip.names).toEqual([
      'manifest.json',
      'summary.csv',
      'README.txt',
      `replays/${GOOD_NAME}`,
      `replays/${DUP_NAME}`,
      'replays/21-replay-2026-09-24T02-00-00Z-4200-dup12345-2.json',
    ]);

    const manifest = JSON.parse(zip.text.get('manifest.json')!) as {
      exportSchemaVersion: number;
      replaySchemaVersion: number;
      createdAt: string;
      appVersion: string | null;
      gameCount: number;
      games: { gameId: string; revision: number; fileName: string; outcome: string; source: string; finalScore: number; savedAt: string | null }[];
      omitted: unknown[];
    };
    expect(manifest.exportSchemaVersion).toBe(2);
    expect(manifest.replaySchemaVersion).toBe(2);
    expect(manifest.createdAt).toBe('2026-09-24T03:20:00.000Z');
    expect(manifest.appVersion).toBe('1.0.0');
    expect(manifest.gameCount).toBe(3);
    expect(manifest.omitted).toEqual([]);
    expect(manifest.games.map((g) => g.fileName)).toEqual(zip.names.filter((n) => n.startsWith('replays/')).map((n) => n.slice('replays/'.length)));
    expect(manifest.games[0]).toEqual({
      gameId: GOOD.gameId,
      revision: 1,
      fileName: GOOD_NAME,
      outcome: 'DECK_COMPLETE',
      source: 'real',
      finalScore: 7500,
      savedAt: '2026-09-24T03:10:00.000Z',
    });
    expect(manifest.games[1]!.revision).toBe(3);
    expect(manifest.games[2]!.revision).toBe(7);

    const readme = zip.text.get('README.txt')!;
    expect(readme).toContain('manifest.json');
    expect(readme).toContain('summary.csv');
    expect(readme).toContain('replays/*.json');
    expect(readme).toContain('IN_PROGRESS');
    expect(readme).toContain('NOT supported yet');
  });

  it('every replay json in the archive parses and re-normalises to the record it came from', async () => {
    const bundle = await buildExportBundle(ALL, { at: AT_EXPORT });
    const zip = readZip(bundle.bytes);
    const byId = new Map<string, ReplayRecord>();
    for (const rec of [GOOD, DUP_A, DUP_B, PARTIAL, WEIRD]) byId.set(rec.gameId, rec);

    const replayNames = zip.names.filter((n) => n.startsWith('replays/'));
    expect(replayNames).toHaveLength(5);
    for (const name of replayNames) {
      const document = zip.text.get(name)!;
      const parsed = JSON.parse(document) as unknown;
      const round = normaliseReplay(parsed);
      expect(round, `${name} re-normalises`).not.toBeNull();
      const original = byId.get(round!.gameId);
      expect(original, `${name} belongs to a record we exported`).toBeDefined();
      expect(round).toEqual(normaliseReplay(original));
      expect(document).toBe(replayDocument(normaliseReplay(original)!));
      expect(document.includes('\n  "gameId"'), 'pretty printed').toBe(true);
    }
  });

  it('gives unique file names when score, date and id prefix all collide', async () => {
    const bundle = await buildExportBundle([DUP_A, DUP_B, DUP_A, DUP_B], { at: AT_EXPORT });
    const zip = readZip(bundle.bytes);
    const replayNames = zip.names.filter((n) => n.startsWith('replays/'));
    expect(replayNames).toEqual([
      `replays/${DUP_NAME}`,
      'replays/21-replay-2026-09-24T02-00-00Z-4200-dup12345-2.json',
      'replays/21-replay-2026-09-24T02-00-00Z-4200-dup12345-3.json',
      'replays/21-replay-2026-09-24T02-00-00Z-4200-dup12345-4.json',
    ]);
    expect(new Set(replayNames).size).toBe(replayNames.length);
    expect(replayFileName(DUP_A)).toBe(replayFileName(DUP_B));
  });

  it('writes one csv header plus one row per included game, quoted correctly, with missing values empty and never 0', async () => {
    const bundle = await buildExportBundle(ALL, { at: AT_EXPORT });
    const zip = readZip(bundle.bytes);
    const csv = zip.text.get('summary.csv')!;
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.includes('\n\r')).toBe(false);

    const rows = csvRows(csv);
    expect(rows).toHaveLength(1 + bundle.included);
    const header = rows[0]!;
    expect(header[0]).toBe('gameId');
    expect(header).toHaveLength(22);
    expect(header[header.length - 1]).toBe('fileName');
    for (const row of rows) expect(row).toHaveLength(header.length);

    const at = (row: readonly string[], column: string): string => row[header.indexOf(column)]!;
    const rowFor = (gameId: string): string[] => {
      const found = rows.slice(1).find((r) => at(r, 'gameId') === gameId);
      expect(found, `csv row for ${gameId}`).toBeDefined();
      return found!;
    };

    const good = rowFor(GOOD.gameId);
    expect(at(good, 'finalScore')).toBe('7500');
    expect(at(good, 'savedAt')).toBe('2026-09-24T03:10:00.000Z');
    expect(at(good, 'outcome')).toBe('DECK_COMPLETE');
    expect(at(good, 'source')).toBe('real');
    expect(at(good, 'engineId')).toBe('optimal-4');
    expect(at(good, 'rulesVersion')).toBe('rules-1');
    expect(at(good, 'perfectBonusAwarded')).toBe('false');
    expect(at(good, 'elapsedMs')).toBe('421000');
    expect(at(good, 'corrections')).toBe('2');
    expect(at(good, 'fileName')).toBe(GOOD_NAME);

    // The unfinished game: what was never recorded is EMPTY, not zero.
    const partial = rowFor(PARTIAL.gameId);
    expect(at(partial, 'outcome')).toBe('IN_PROGRESS');
    expect(at(partial, 'savedAt')).toBe('');
    expect(at(partial, 'elapsedMs')).toBe('');
    expect(at(partial, 'completionReason')).toBe('');
    expect(at(partial, 'engineId')).toBe('');
    expect(at(partial, 'finalScore')).toBe('1200');

    // A different rules snapshot travels with the row, and the nasty id survives quoting.
    const weird = rowFor(WEIRD.gameId);
    expect(at(weird, 'rulesVersion')).toBe('rules-2.0.0-beta');
    expect(at(weird, 'source')).toBe('imported');
    expect(csv).toContain('"a/b,""c"" d"');
    expect(at(weird, 'fileName')).toBe('21-replay-2026-09-23T23-45-30Z-6100-abcd.json');
    expect(zip.names).toContain(`replays/${at(weird, 'fileName')}`);
  });

  it('reports a record it cannot read instead of dropping it, in the result AND in the manifest', async () => {
    const bundle = await buildExportBundle(ALL, { at: AT_EXPORT });
    expect(bundle.included).toBe(5);
    expect(bundle.omitted).toHaveLength(2);
    expect(bundle.omitted[0]!.gameId).toBe('future-1');
    expect(bundle.omitted[0]!.reason).toContain('schemaVersion 99');
    expect(bundle.omitted[1]!.gameId).toBeNull();
    expect(bundle.omitted[1]!.reason).toContain('null');

    const zip = readZip(bundle.bytes);
    const manifest = JSON.parse(zip.text.get('manifest.json')!) as { gameCount: number; omitted: { gameId: string | null; reason: string }[]; games: { gameId: string }[] };
    expect(manifest.gameCount).toBe(5);
    expect(manifest.omitted).toEqual([...bundle.omitted]);
    expect(manifest.games.map((g) => g.gameId)).not.toContain('future-1');

    const replayText = zip.names.filter((n) => n.startsWith('replays/')).map((n) => zip.text.get(n)!);
    expect(replayText).toHaveLength(5);
    for (const document of replayText) expect(document).not.toContain('future-1');
    const csv = zip.text.get('summary.csv')!;
    expect(csv).not.toContain('future-1');
  });

  it('never modifies the records it is given', async () => {
    const before = JSON.stringify(ALL);
    const bundle = await buildExportBundle(ALL, { at: AT_EXPORT });
    expect(bundle.included).toBe(5);
    expect(JSON.stringify(ALL)).toBe(before);
  });

  it('produces file names that no filesystem can misread', async () => {
    expect(replayFileName(GOOD)).toBe(GOOD_NAME);
    expect(replayFileName(PARTIAL)).toBe('21-replay-undated-1200-inprogre.json');
    for (const rec of [GOOD, DUP_A, PARTIAL, WEIRD]) {
      const name = replayFileName(rec);
      expect(name).toMatch(/^[A-Za-z0-9._-]+\.json$/);
      expect(name).not.toContain('/');
      expect(name).not.toContain('\\');
      expect(name).not.toContain(' ');
      expect(name.length).toBeLessThanOrEqual(120);
    }
    const bundle = await buildExportBundle([WEIRD], { at: AT_EXPORT });
    expect(bundle.fileName).toBe('21-replays-2026-09-24T03-20-00Z-1-game.zip');
    for (const name of readZip(bundle.bytes).names) expect(name).toMatch(/^[A-Za-z0-9._/-]+$/);
  });

  it('exports an empty selection as a valid, honest archive', async () => {
    const bundle = await buildExportBundle([], { at: AT_EXPORT });
    expect(bundle.included).toBe(0);
    expect(bundle.fileName).toBe('21-replays-2026-09-24T03-20-00Z-0-games.zip');
    const zip = readZip(bundle.bytes);
    expect(zip.names).toEqual(['manifest.json', 'summary.csv', 'README.txt']);
    expect(csvRows(zip.text.get('summary.csv')!)).toHaveLength(1);
  });
});

describe('downloadFile', () => {
  it('reports false instead of throwing when there is no DOM to click in', () => {
    expect(typeof document).toBe('undefined');
    expect(downloadFile('21-replays.zip', new Uint8Array([1, 2, 3]))).toBe(false);
    expect(downloadFile('notes.txt', 'hello')).toBe(false);
  });

  it('hands a safely named blob to an injected trigger', async () => {
    const seen: { name: string; blob: Blob }[] = [];
    const ok = downloadFile('replays/my export "v2".json', '{"a":1}', 'application/json', (name, blob) => {
      seen.push({ name, blob });
    });
    expect(ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.name).toBe('replays-my-export-v2-.json');
    expect(seen[0]!.blob.type).toBe('application/json');
    await expect(seen[0]!.blob.text()).resolves.toBe('{"a":1}');
  });

  it('carries the export bundle through to the trigger byte for byte', async () => {
    const bundle = await buildExportBundle([GOOD], { at: AT_EXPORT });
    const seen: { name: string; blob: Blob }[] = [];
    expect(downloadFile(bundle.fileName, bundle.bytes, 'application/zip', (name, blob) => seen.push({ name, blob }))).toBe(true);
    expect(seen[0]!.name).toBe('21-replays-2026-09-24T03-20-00Z-1-game.zip');
    expect(seen[0]!.blob.size).toBe(bundle.bytes.length);
    const roundTripped = new Uint8Array(await seen[0]!.blob.arrayBuffer());
    expect(readZip(roundTripped).names).toEqual(['manifest.json', 'summary.csv', 'README.txt', `replays/${GOOD_NAME}`]);
  });

  it('refuses to let a hostile name escape the downloads folder', () => {
    expect(safeFileName('../../etc/passwd')).toBe('etc-passwd');
    expect(safeFileName('C:\\Users\\rania\\Desktop\\x.json')).toBe('C-Users-rania-Desktop-x.json');
    expect(safeFileName('a b\tc.json')).toBe('a-b-c.json');
    expect(safeFileName('report\r\nrm -rf.zip')).toBe('report-rm-rf.zip');
    expect(safeFileName('')).toBe('download');
    expect(safeFileName('///')).toBe('download');
    expect(safeFileName(`x${'y'.repeat(400)}.json`).length).toBeLessThanOrEqual(120);
  });
});
