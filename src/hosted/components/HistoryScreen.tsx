/**
 * Personal history: every saved game of the signed-in account, newest first, with replay, download (one file or one
 * ZIP of everything), import of replay files, and delete. Reads come from the server; nothing here writes the
 * record that is being played (that belongs to the store).
 */
import { useEffect, useMemo, useState } from 'react';
import type { ActionRecord } from '../../types/game';
import type { GameSummaryDto } from '../../../shared/api';
import { api } from '../api';
import { buildExportBundle, replayDocument, replayFileName, type BundleOmission } from '../../replay/exportBundle';
import { downloadFile } from '../../lib/download';
import { normaliseReplay, type ReplayRecord } from '../../replay/schema';
import { hostedStore, useHostedHistoryStatus } from '../hostedGameStore';
import { HReplay } from './HReplay';

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

const OUTCOME_LABEL: Record<string, string> = {
  DECK_COMPLETE: 'finished · deck complete',
  OUT_OF_LIVES: 'finished · out of lives',
  IN_PROGRESS: 'unfinished',
  TIMER_EXPIRED: 'partial · time ran out',
  ABANDONED: 'partial · replaced by a new game',
};

function isCompleted(outcome: string): boolean {
  return outcome === 'DECK_COMPLETE' || outcome === 'OUT_OF_LIVES';
}

function whenLabel(iso: string | null): string {
  if (!iso) return 'date unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'date unknown';
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Server-side limits of one import request (shared/api: IMPORT_MAX_RECORDS, IMPORT_MAX_BYTES). */
const IMPORT_MAX_RECORDS = 100;
const IMPORT_MAX_BYTES = 1_000_000;

/** Split records into batches that stay under the per-request count and size limits (a single oversized record is sent alone and rejected by the server). */
export function batchRecords(records: readonly unknown[], maxRecords = IMPORT_MAX_RECORDS, maxBytes = IMPORT_MAX_BYTES): unknown[][] {
  const batches: unknown[][] = [];
  let current: unknown[] = [];
  let size = 0;
  for (const r of records) {
    const bytes = JSON.stringify(r).length;
    if (current.length > 0 && (current.length >= maxRecords || size + bytes > maxBytes)) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(r);
    size += bytes;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function HistoryScreen({ onBack, readOnly = false }: { onBack: () => void; readOnly?: boolean }) {
  const status = useHostedHistoryStatus();
  const [games, setGames] = useState<readonly GameSummaryDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [open, setOpen] = useState<{ moves: readonly ActionRecord[]; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [omitted, setOmitted] = useState<readonly BundleOmission[]>([]);

  const load = async () => {
    try {
      const r = await api.get<{ games: GameSummaryDto[] }>('/api/games');
      setGames(r.games);
      setLoadError(null);
    } catch (error) {
      setGames([]);
      setLoadError(`History could not be read: ${message(error)}`);
    }
  };
  useEffect(() => {
    let alive = true;
    void api.get<{ games: GameSummaryDto[] }>('/api/games').then(
      (r) => alive && (setGames(r.games), setLoadError(null)),
      (error: unknown) => alive && (setGames([]), setLoadError(`History could not be read: ${message(error)}`)),
    );
    return () => {
      alive = false;
    };
  }, []);

  const activeId = hostedStore.history?.activeId() ?? null;
  const all = games ?? [];
  const completed = useMemo(() => all.filter((g) => isCompleted(g.outcome)), [all]);
  const stats = useMemo(() => {
    const scores = completed.map((g) => g.finalScore).sort((a, b) => a - b);
    const n = scores.length;
    const mid = n >> 1;
    return { n, mean: n ? scores.reduce((a, b) => a + b, 0) / n : 0, median: n === 0 ? 0 : n % 2 ? scores[mid]! : (scores[mid - 1]! + scores[mid]!) / 2 };
  }, [completed]);

  const fetchRecord = async (gameId: string): Promise<ReplayRecord | null> => {
    const r = await api.get<{ game: { record: unknown } }>(`/api/games/${encodeURIComponent(gameId)}`);
    return normaliseReplay(r.game.record);
  };

  const openReplay = async (g: GameSummaryDto) => {
    setRowError(null);
    try {
      const rec = g.gameId === activeId ? (hostedStore.history?.buildCurrent() ?? (await fetchRecord(g.gameId))) : await fetchRecord(g.gameId);
      if (!rec) return setRowError('That game could not be read.');
      setOpen({ moves: rec.moves, title: `${f0(rec.summary.finalScore)} · ${whenLabel(g.startedAt ?? g.savedAt)}` });
    } catch (error) {
      setRowError(`That game could not be opened: ${message(error)}`);
    }
  };

  const downloadOne = async (g: GameSummaryDto) => {
    setRowError(null);
    try {
      const rec = g.gameId === activeId ? (hostedStore.history?.buildCurrent() ?? (await fetchRecord(g.gameId))) : await fetchRecord(g.gameId);
      if (!rec) return setRowError('That game could not be read.');
      if (!downloadFile(replayFileName(rec), replayDocument(rec), 'application/json')) setRowError('The browser would not take the file – the game is still saved.');
    } catch (error) {
      setRowError(`Download failed: ${message(error)}`);
    }
  };

  const downloadAll = async () => {
    if (busy || all.length === 0) return;
    setBusy(true);
    setNote(null);
    setOmitted([]);
    try {
      const r = await api.get<{ records: unknown[] }>('/api/games/export', { timeoutMs: 60_000 });
      const bundle = await buildExportBundle(r.records, { at: Date.now() });
      setOmitted(bundle.omitted);
      if (downloadFile(bundle.fileName, bundle.bytes, 'application/zip')) setNote(`${bundle.fileName} · ${bundle.included} game${bundle.included === 1 ? '' : 's'} in one archive.`);
      else setRowError('The archive was built but the browser would not take the file.');
    } catch (error) {
      setRowError(`The archive could not be built: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const importFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setRowError(null);
    setNote(null);
    try {
      const records: unknown[] = [];
      for (const file of Array.from(files)) {
        const text = await file.text();
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          continue;
        }
        if (Array.isArray(parsed)) records.push(...parsed);
        else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { records?: unknown[] }).records)) records.push(...(parsed as { records: unknown[] }).records);
        else records.push(parsed);
      }
      if (records.length === 0) return setRowError('No replay records found in those files (JSON replay files or the export file).');
      // batched: at most IMPORT_MAX_RECORDS records and ~IMPORT_MAX_BYTES per request (the server bounds both)
      const totals = { imported: 0, skipped: 0, rejected: 0 };
      for (const batch of batchRecords(records)) {
        const r = await api.post<{ imported: number; skipped: number; rejected: string[] }>('/api/games/import', { records: batch }, { timeoutMs: 60_000 });
        totals.imported += r.imported;
        totals.skipped += r.skipped;
        totals.rejected += r.rejected.length;
      }
      setNote(`Imported ${totals.imported}, already present ${totals.skipped}, unreadable ${totals.rejected}. Imported games belong to this account.`);
      await load();
    } catch (error) {
      setRowError(`Import failed: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (gameId: string) => {
    if (confirmId !== gameId) return setConfirmId(gameId);
    setConfirmId(null);
    if (gameId === activeId) return setRowError('This game is on screen and still being recorded – start a new game before deleting it.');
    try {
      await api.del(`/api/games/${encodeURIComponent(gameId)}`);
      setGames((prev) => (prev ? prev.filter((g) => g.gameId !== gameId) : prev));
    } catch (error) {
      setRowError(`That game could not be deleted: ${message(error)}`);
    }
  };

  if (open) return <HReplay history={open.moves} title={open.title} onBack={() => setOpen(null)} />;
  const storageBroken = status.phase === 'failed' || status.phase === 'unavailable';

  return (
    <div className="lab sp-doc">
      <div className="lab__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← {readOnly ? 'Back' : 'Play'}
        </button>
        <h2>History</h2>
        <span className="lab__sub">{games === null ? 'Reading saved games…' : `${all.length} game${all.length === 1 ? '' : 's'} saved to your account`}</span>
        <button type="button" className="btn btn--sm btn--primary" disabled={busy || all.length === 0} onClick={() => void downloadAll()}>
          {busy ? 'Working…' : `Download all (${all.length})`}
        </button>
      </div>

      {storageBroken && (
        <section className="lab__card">
          <h3>Saving</h3>
          <p className="lab__error">{status.message ?? 'The game in progress is not saved.'}</p>
          <div className="lab__actions">
            <button type="button" className="btn btn--sm btn--primary" onClick={() => hostedStore.history?.retry()}>
              Retry
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const rec = hostedStore.history?.buildCurrent();
                if (rec) downloadFile(replayFileName(rec), replayDocument(rec), 'application/json');
              }}
            >
              Download the game in progress
            </button>
          </div>
        </section>
      )}
      {loadError && <p className="lab__error">{loadError}</p>}
      {rowError && <p className="lab__error">{rowError}</p>}
      {note && <p className="lab__hint">{note}</p>}
      {omitted.length > 0 && (
        <p className="lab__hint">
          Left out of the archive: {omitted.map((o) => `${o.gameId ?? 'unknown'} (${o.reason})`).join('; ')}
        </p>
      )}

      <section className="lab__card">
        <h3>Completed games</h3>
        {stats.n === 0 ? (
          <p className="lab__hint">No completed games yet{all.length > stats.n ? ` – ${all.length - stats.n} unfinished or partial game${all.length - stats.n === 1 ? '' : 's'} left out` : ''}.</p>
        ) : (
          <table className="lab__table hist__stats">
            <tbody>
              <tr>
                <td>Games counted</td>
                <td>{stats.n}</td>
              </tr>
              <tr>
                <td>Average</td>
                <td>{f0(stats.mean)}</td>
              </tr>
              <tr>
                <td>Median</td>
                <td>{f0(stats.median)}</td>
              </tr>
              <tr>
                <td>Unfinished / partial (not counted)</td>
                <td>{all.length - stats.n}</td>
              </tr>
            </tbody>
          </table>
        )}
      </section>

      <section className="lab__card">
        <h3>Saved games</h3>
        {games === null ? (
          <p className="lab__hint">Loading…</p>
        ) : all.length === 0 ? (
          <p className="lab__hint">No saved games yet — play a game and it is saved here automatically.</p>
        ) : (
          <ul className="lab__strategies">
            {all.map((g) => {
              const live = g.gameId === activeId;
              return (
                <li key={g.gameId}>
                  <span className="hist__game">
                    <b>{f0(g.finalScore)}</b>
                    <small>{whenLabel(g.startedAt ?? g.savedAt)}</small>
                  </span>
                  <span className="hist__facts">
                    {live && <span className="is-live">{g.outcome === 'IN_PROGRESS' ? 'in progress' : 'on screen'}</span>}
                    <span>{OUTCOME_LABEL[g.outcome] ?? g.outcome}</span>
                    {g.source === 'imported' && <span>imported</span>}
                    <span>{g.cardsPlayed} cards</span>
                    {g.gameKind === 'blitz' && <span>Blitz</span>}
                  </span>
                  <span className="lab__sactions hist__actions">
                    <button type="button" className="btn btn--sm" onClick={() => void openReplay(g)}>
                      Open replay
                    </button>
                    <button type="button" className="btn btn--sm" onClick={() => void downloadOne(g)}>
                      Download
                    </button>
                    {!readOnly &&
                      (live ? (
                        <span className="lab__hint">on screen</span>
                      ) : (
                        <button type="button" className={`btn btn--sm${confirmId === g.gameId ? ' hist__confirm' : ''}`} onClick={() => void remove(g.gameId)}>
                          {confirmId === g.gameId ? 'Confirm delete' : 'Delete'}
                        </button>
                      ))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {!readOnly && (
          <div className="lab__form sp-import">
            <label className="btn btn--sm">
              Import replay files
              <input type="file" accept=".json,application/json" multiple hidden onChange={(e) => void importFiles(e.target.files)} />
            </label>
            <span className="lab__hint">JSON replay files or the “Download all” export of another device. Imported games are stored under this account; a ZIP has to be unpacked first.</span>
          </div>
        )}
      </section>
      <p className="lab__hint">{pct(stats.n ? completed.filter((g) => g.outcome === 'DECK_COMPLETE').length / stats.n : 0)} of completed games reached the end of the deck.</p>
    </div>
  );
}
