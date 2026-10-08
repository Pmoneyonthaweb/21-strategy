/**
 * RESTORE FROM BACKUP: reads what this app exports (the "Back up all history" ZIP, single replay .json downloads, raw
 * backups `{ replays: [...] }`) and merges it into the replay database.
 *
 * Invariants:
 *  - Every record is validated by `normaliseReplay` (the one reader of the format); anything else is rejected WITH a
 *    reason, never half-imported.
 *  - Merging is by the stable `gameId`: a game already present is replaced only by a HIGHER revision, so importing the
 *    same backup twice adds nothing, and an old backup can never roll a game back.
 *  - Existing games are never removed. The game currently being recorded is never overwritten from a file.
 *  - Records keep their own fields (source, environment, journal …) – nothing is invented for older files.
 */
import { normaliseReplay, type ReplayRecord } from './schema';
import type { ReplayDb } from './replayDb';
import { readZip } from './zipRead';

export interface ParsedBackup {
  readonly records: readonly unknown[];
  readonly problems: readonly string[];
}

export interface ImportReport {
  readonly added: number;
  readonly updated: number;
  readonly duplicates: number;
  readonly skippedActive: number;
  readonly rejected: readonly string[];
  /** The records that were written (added or updated), so the caller can mirror them. */
  readonly written: readonly ReplayRecord[];
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

/** Turn one chosen file into candidate records (not yet validated). */
export async function parseBackupFile(name: string, bytes: Uint8Array): Promise<ParsedBackup> {
  const problems: string[] = [];
  const records: unknown[] = [];
  const isZip = ZIP_MAGIC.every((b, i) => bytes[i] === b);
  if (isZip) {
    let files;
    try {
      files = await readZip(bytes);
    } catch (error) {
      return { records, problems: [`${name}: ${message(error)}`] };
    }
    for (const f of files) {
      if (!f.path.toLowerCase().endsWith('.json') || /(^|\/)manifest\.json$/i.test(f.path)) continue;
      collect(`${name} › ${f.path}`, new TextDecoder().decode(f.data), records, problems);
    }
    if (records.length === 0 && problems.length === 0) problems.push(`${name}: the archive contains no replay files`);
    return { records, problems };
  }
  collect(name, new TextDecoder().decode(bytes), records, problems);
  return { records, problems };
}

function collect(label: string, text: string, records: unknown[], problems: string[]): void {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    problems.push(`${label}: not valid JSON`);
    return;
  }
  if (Array.isArray(json)) records.push(...json);
  else if (json && typeof json === 'object' && Array.isArray((json as { replays?: unknown }).replays)) records.push(...(json as { replays: unknown[] }).replays);
  else if (json && typeof json === 'object' && 'gameId' in json) records.push(json);
  else problems.push(`${label}: not a replay or a history backup`);
}

/** Merge validated records into `db`. `activeId` = the game on screen (never overwritten from a file). */
export async function importRecords(db: ReplayDb, candidates: readonly unknown[], activeId: string | null = null): Promise<ImportReport> {
  const rejected: string[] = [];
  const newest = new Map<string, ReplayRecord>();
  for (const raw of candidates) {
    const rec = normaliseReplay(raw);
    if (rec === null) {
      const id = raw && typeof raw === 'object' && typeof (raw as { gameId?: unknown }).gameId === 'string' ? (raw as { gameId: string }).gameId : 'unknown game';
      rejected.push(`${id}: not a readable replay record (or a newer format than this app understands)`);
      continue;
    }
    const seen = newest.get(rec.gameId);
    if (!seen || seen.revision < rec.revision) newest.set(rec.gameId, rec);
  }
  let added = 0;
  let updated = 0;
  let duplicates = 0;
  let skippedActive = 0;
  const written: ReplayRecord[] = [];
  for (const rec of newest.values()) {
    if (rec.gameId === activeId) {
      skippedActive++;
      continue;
    }
    const existing = await db.get(rec.gameId);
    if (existing && existing.revision >= rec.revision) {
      duplicates++;
      continue;
    }
    await db.put(rec);
    written.push(rec);
    if (existing) updated++;
    else added++;
  }
  return { added, updated, duplicates, skippedActive, rejected, written };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
