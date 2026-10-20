/**
 * HISTORY: every game this app recorded, newest first – what was played, how it ended, and a way to
 * get it out of the browser.
 *
 * Rules this screen follows:
 *  - It only READS the recorder (list / buildCurrent / activeId) and asks it to remove or retry; the
 *    recording itself belongs to the store, never to a view.
 *  - "Download all" is ONE .zip built once, never N downloads, and whatever the bundle could not read
 *    is named on screen instead of vanishing.
 *  - A storage problem is stated plainly and the game in progress stays downloadable, so nothing is
 *    lost. 'failed' and 'unavailable' NEVER read as "saved".
 *  - The averages cover COMPLETED games only; partial and filtered-out games are excluded and the
 *    exclusion is written next to the numbers.
 *  - Loading is idempotent (React 19 StrictMode runs effects twice) and nothing downloads on mount.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ActionRecord } from '../types/game';
import { gameStore, useHistoryStatus } from '../hooks/gameStore';
import { buildExportBundle, replayDocument, replayFileName } from '../replay/exportBundle';
import type { BundleOmission } from '../replay/exportBundle';
import { downloadFile } from '../lib/download';
import type { ReplayOutcome, ReplayRecord, ReplaySource } from '../replay/schema';
import { ReplayView } from './ReplayView';
import { HistoryStoragePanel } from './HistoryStorage';
import { diskMirror } from '../replay/historySync';
import { normaliseReplay } from '../replay/schema';

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

const JSON_MIME = 'application/json';
const ZIP_MIME = 'application/zip';

/** Completed = the deck ran out, or the lives did. Everything else is a partial game. */
function isCompleted(outcome: ReplayOutcome): boolean {
  return outcome === 'DECK_COMPLETE' || outcome === 'OUT_OF_LIVES';
}

const OUTCOME_LABEL: Record<ReplayOutcome, string> = {
  DECK_COMPLETE: 'finished · deck complete',
  OUT_OF_LIVES: 'finished · out of lives',
  IN_PROGRESS: 'partial · unfinished',
  TIMER_EXPIRED: 'partial · time ran out',
  ABANDONED: 'partial · replaced by a new game',
};

const SOURCE_LABEL: Record<ReplaySource, string> = {
  real: 'real',
  practice: 'practice',
  unknown: 'unknown',
  imported: 'imported',
};

type Population = 'ALL' | ReplaySource;

function isPopulation(value: string): value is Population {
  return value === 'ALL' || value === 'real' || value === 'practice' || value === 'unknown' || value === 'imported';
}

/** The best timestamp a record has for "when was this game", or null when it never knew one. */
function recordTime(rec: ReplayRecord): number | null {
  return rec.startedAt ?? rec.endedAt ?? rec.savedAt;
}

/** Date + time of day, or an honest "date unknown" – never a made-up 1970. */
function whenLabel(rec: ReplayRecord): string {
  const at = recordTime(rec);
  if (at === null) return 'date unknown';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return 'date unknown';
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function engineLabel(rec: ReplayRecord): string | null {
  const engine = rec.environment.engineLabel ?? rec.environment.engineId;
  // v2 records say which game they belong to; v1 records are all Triumph
  return rec.environment.preset === 'blitz' ? `21 Blitz · ${engine ?? 'engine unknown'}` : engine;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function median(sorted: readonly number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = n >> 1;
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

interface CompletedStats {
  readonly n: number;
  readonly mean: number;
  readonly median: number;
  readonly perfect: number;
  readonly withBust: number;
  readonly busts: number;
}

function summarise(records: readonly ReplayRecord[]): CompletedStats {
  const scores = records.map((r) => r.summary.finalScore).sort((a, b) => a - b);
  const n = scores.length;
  return {
    n,
    mean: n === 0 ? 0 : scores.reduce((a, b) => a + b, 0) / n,
    median: median(scores),
    perfect: records.filter((r) => r.summary.perfectBonusAwarded).length,
    withBust: records.filter((r) => r.summary.busts > 0).length,
    busts: records.reduce((a, r) => a + r.summary.busts, 0),
  };
}

export function HistoryView({ onBack }: { onBack: () => void }) {
  const status = useHistoryStatus();
  const [records, setRecords] = useState<readonly ReplayRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Population>('ALL');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [open, setOpen] = useState<{ moves: readonly ActionRecord[]; title: string } | null>(null);
  const [zipping, setZipping] = useState(false);
  const [zipNote, setZipNote] = useState<string | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const [omitted, setOmitted] = useState<readonly BundleOmission[]>([]);

  const [fromDisk, setFromDisk] = useState(false);
  const [reload, setReload] = useState(0);
  const load = useCallback(() => setReload((n) => n + 1), []);

  // Read-only and idempotent: StrictMode's second run simply reads the same list again, and `alive`
  // makes sure the mount that is still on screen is the one that sets the state. A failed read is NOT an empty
  // history: the list stays unknown (null), the error is shown, and nothing is written.
  useEffect(() => {
    let alive = true;
    gameStore.history.list().then(
      (list) => {
        if (!alive) return;
        setRecords(list);
        setFromDisk(false);
        setLoadError(null);
      },
      (error: unknown) => {
        if (!alive) return;
        setRecords(null);
        setLoadError(`History could not be read from this browser: ${message(error)}`);
      },
    );
    return () => {
      alive = false;
    };
  }, [reload]);

  /** Read-only view of the disk copy when the browser's database cannot be read. */
  const showDiskCopy = async () => {
    const disk = diskMirror();
    if (!disk) return;
    try {
      const listing = await disk.list();
      const recs = listing.records.map((r) => normaliseReplay(r)).filter((r): r is ReplayRecord => r !== null);
      recs.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
      setRecords(recs);
      setFromDisk(true);
    } catch (error) {
      setLoadError(`The disk copy could not be read either: ${message(error)}. Nothing was deleted.`);
    }
  };

  const activeId = gameStore.history.activeId();
  const storageBroken = status.phase === 'failed' || status.phase === 'unavailable';

  const all = records ?? [];
  const shown = useMemo(() => (filter === 'ALL' ? all : all.filter((r) => r.source === filter)), [all, filter]);
  const completed = useMemo(() => shown.filter((r) => isCompleted(r.outcome)), [shown]);
  const stats = useMemo(() => summarise(completed), [completed]);
  const partial = shown.length - completed.length;

  const downloadOne = (rec: ReplayRecord) => {
    const ok = downloadFile(replayFileName(rec), replayDocument(rec), JSON_MIME);
    setRowError(ok ? null : 'The browser would not take the file – the game is still saved here.');
  };

  /** Always EVERY saved game, never just the filtered view: an archive that quietly skipped games would be a trap. */
  const downloadAll = async () => {
    if (zipping || all.length === 0) return;
    setZipping(true);
    setZipError(null);
    setZipNote(null);
    setOmitted([]);
    try {
      const bundle = await buildExportBundle(all, { at: Date.now() });
      const ok = downloadFile(bundle.fileName, bundle.bytes, ZIP_MIME);
      setOmitted(bundle.omitted);
      if (ok) setZipNote(`${bundle.fileName} · ${bundle.included} ${plural(bundle.included, 'game', 'games')} in one archive.`);
      else setZipError('The archive was built but the browser would not take the file. Nothing was deleted.');
    } catch (error: unknown) {
      setZipError(`The archive could not be built: ${message(error)}`);
    } finally {
      setZipping(false);
    }
  };

  /** Deleting history deletes the user's own data: the first click only arms the button. */
  const remove = (gameId: string) => {
    if (confirmId !== gameId) {
      setConfirmId(gameId);
      return;
    }
    setConfirmId(null);
    setRowError(null);
    void gameStore.history.remove(gameId).then(
      () => setRecords((prev) => (prev === null ? prev : prev.filter((r) => r.gameId !== gameId))),
      (error: unknown) => setRowError(`That game could not be deleted: ${message(error)}`),
    );
  };

  const downloadInProgress = () => {
    const rec = gameStore.history.buildCurrent();
    if (rec === null) {
      setRowError('There is no game in progress to download.');
      return;
    }
    downloadOne(rec);
  };

  if (open) return <ReplayView history={open.moves} title={open.title} onBack={() => setOpen(null)} />;

  return (
    <div className="lab">
      <div className="lab__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← Play
        </button>
        <h2>History</h2>
        <span className="lab__sub">
          {records === null
            ? loadError
              ? 'History could not be read – nothing was deleted'
              : 'Reading saved games…'
            : `${all.length} ${plural(all.length, 'game', 'games')} saved · every game is kept here automatically`}
        </span>
        <button type="button" className="btn btn--sm btn--primary" disabled={zipping || all.length === 0} onClick={() => void downloadAll()}>
          {zipping ? 'Building the ZIP…' : `Download all (${all.length} ${plural(all.length, 'game', 'games')})`}
        </button>
      </div>

      {zipping && (
        <p className="lab__hint">
          Packing {all.length} {plural(all.length, 'game', 'games')} into one .zip – this happens on your device and can take a moment.
        </p>
      )}
      {!zipping && filter !== 'ALL' && all.length > shown.length && (
        <p className="lab__hint">The archive always holds every saved game ({all.length}), not just the {shown.length} shown by the filter below.</p>
      )}
      {zipNote && <p className="lab__hint">Downloaded {zipNote}</p>}
      {zipError && <p className="lab__error">{zipError}</p>}
      {omitted.length > 0 && (
        <section className="lab__card">
          <h3>Left out of the archive</h3>
          <p className="lab__hint">These records could not be read, so they are named here instead of being dropped silently.</p>
          <ul className="lab__strategies">
            {omitted.map((o, i) => (
              <li key={`${o.gameId ?? 'unknown'}-${i}`}>
                <span className="hist__game">
                  <b>{o.gameId ?? 'unknown game id'}</b>
                  <small>{o.reason}</small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {storageBroken && (
        <section className="lab__card">
          <h3>History storage</h3>
          <p className="lab__error">{status.message ?? 'The game in progress is not being saved.'}</p>
          <p className="lab__hint">
            The game in progress is still complete in memory. Download it now and nothing is lost, whatever happens to the browser&rsquo;s storage.
          </p>
          <div className="lab__actions">
            <button type="button" className="btn btn--sm btn--primary" onClick={() => gameStore.history.retry()}>
              Retry
            </button>
            <button type="button" className="btn btn--sm" onClick={downloadInProgress}>
              Download replay
            </button>
          </div>
        </section>
      )}

      {loadError && (
        <section className="lab__card">
          <p className="lab__error">{loadError}</p>
          <p className="lab__hint">Your saved games were not deleted. Retry, or look at the copy kept on disk.</p>
          <div className="lab__actions">
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                gameStore.history.reconnect();
                load();
              }}
            >
              Retry
            </button>
            {diskMirror() && (
              <button type="button" className="btn btn--sm" onClick={() => void showDiskCopy()}>
                Show the disk copy
              </button>
            )}
          </div>
        </section>
      )}
      {fromDisk && <p className="lab__hint">Showing the copy kept on disk (read-only) because this browser&rsquo;s database could not be read.</p>}
      {rowError && <p className="lab__error">{rowError}</p>}

      <HistoryStoragePanel total={all.length} zipping={zipping} onBackup={() => void downloadAll()} onImported={load} />

      <section className="lab__card">
        <h3>Completed games</h3>
        <div className="lab__form">
          <label>
            Show
            <select value={filter} onChange={(e) => setFilter(isPopulation(e.target.value) ? e.target.value : 'ALL')}>
              <option value="ALL">All</option>
              <option value="real">Real</option>
              <option value="practice">Practice</option>
              <option value="unknown">Unknown</option>
              <option value="imported">Imported</option>
            </select>
          </label>
        </div>
        {stats.n === 0 ? (
          <p className="lab__hint">
            No completed games in this selection
            {partial > 0 && ` – ${partial} partial ${plural(partial, 'game is', 'games are')} left out of the averages`}.
          </p>
        ) : (
          <>
            <table className="lab__table hist__stats">
              <tbody>
                <tr>
                  <td>Games counted</td>
                  <td>{stats.n}</td>
                </tr>
                <tr>
                  <td>Average</td>
                  <td>
                    {f0(stats.mean)} <small>(n = {stats.n})</small>
                  </td>
                </tr>
                <tr>
                  <td>Median</td>
                  <td>
                    {f0(stats.median)} <small>(n = {stats.n})</small>
                  </td>
                </tr>
                <tr>
                  <td>Perfect runs</td>
                  <td>
                    {pct(stats.perfect / stats.n)}{' '}
                    <small>
                      ({stats.perfect} of {stats.n})
                    </small>
                  </td>
                </tr>
                <tr>
                  <td>Games with a bust</td>
                  <td>
                    {pct(stats.withBust / stats.n)}{' '}
                    <small>
                      ({stats.withBust} of {stats.n} · {stats.busts} busts in total)
                    </small>
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="lab__hint">
              Completed games only{filter === 'ALL' ? '' : ` · ${SOURCE_LABEL[filter]} games only`}.
              {partial > 0 &&
                ` ${partial} partial ${plural(partial, 'game (unfinished, out of time or replaced) is', 'games (unfinished, out of time or replaced) are')} excluded: a part-played score is not comparable with a full deck.`}
              {filter === 'ALL' && ' Real, practice, unknown and imported games are mixed together here – use Show to separate them.'}
            </p>
          </>
        )}
      </section>

      <section className="lab__card">
        <h3>Saved games</h3>
        {records === null ? (
          <p className="lab__hint">{loadError ? 'Not available – see the message above.' : 'Loading saved games…'}</p>
        ) : shown.length === 0 ? (
          <p className="lab__hint">
            {all.length > 0
              ? 'No games of this kind – change Show above.'
              : storageBroken
                ? 'Nothing could be read from history storage. The game in progress can still be downloaded above.'
                : 'No saved games yet — play a game and it is saved here automatically.'}
          </p>
        ) : (
          <ul className="lab__strategies">
            {shown.map((rec) => {
              const live = rec.gameId === activeId;
              const engine = engineLabel(rec);
              return (
                <li key={rec.gameId}>
                  <span className="hist__game">
                    <b>{f0(rec.summary.finalScore)}</b>
                    <small>{whenLabel(rec)}</small>
                  </span>
                  <span className="hist__facts">
                    {/* "the game on screen" – but never call a finished game in progress, its outcome says otherwise */}
                    {live && <span className="is-live">{rec.outcome === 'IN_PROGRESS' ? 'in progress' : 'on screen'}</span>}
                    <span>{OUTCOME_LABEL[rec.outcome]}</span>
                    <span>{SOURCE_LABEL[rec.source]}</span>
                    <span>{rec.summary.cardsPlayed} cards</span>
                    <span>{rec.summary.busts} busts</span>
                    <span>{rec.summary.holdsUsed} holds</span>
                    {engine && <span>{engine}</span>}
                  </span>
                  <span className="lab__sactions hist__actions">
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => setOpen({ moves: rec.moves, title: `${f0(rec.summary.finalScore)} · ${whenLabel(rec)}` })}
                    >
                      Open replay
                    </button>
                    <button type="button" className="btn btn--sm" onClick={() => downloadOne(rec)}>
                      Download replay
                    </button>
                    {/* The game on screen is still being recorded: deleting it would only bring it back on the next card. */}
                    {live ? (
                      <span className="lab__hint">on screen – start a new game to delete it</span>
                    ) : (
                      <button
                        type="button"
                        className={`btn btn--sm${confirmId === rec.gameId ? ' hist__confirm' : ''}`}
                        onClick={() => remove(rec.gameId)}
                      >
                        {confirmId === rec.gameId ? 'Confirm delete' : 'Delete'}
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
