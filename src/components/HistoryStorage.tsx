/**
 * WHERE HISTORY LIVES, and how to get it out and back in – the storage panel of the History screen, plus the small
 * save indicator on the play screen.
 *
 *  - States plainly where the games are kept (this browser + the disk folder, when the app's local server provides
 *    one) and what the browser said about persistent storage. Never claims more than is true.
 *  - "Back up all history" is the existing one-file ZIP export; "Restore from backup" reads that ZIP (or single replay
 *    .json files), validates every record and merges by game id – importing the same file twice adds nothing.
 */
import { useRef, useState, useSyncExternalStore } from 'react';
import { gameStore } from '../hooks/gameStore';
import type { HistoryStatus } from '../replay/historyService';
import { getStorageHealth, subscribeStorageHealth, type StorageHealth } from '../replay/historySync';
import { parseBackupFile } from '../replay/importBackup';
import './historyStorage.css';

export function useStorageHealth(): StorageHealth {
  return useSyncExternalStore(subscribeStorageHealth, getStorageHealth, getStorageHealth);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function HistoryStoragePanel({ total, zipping, onBackup, onImported }: { total: number; zipping: boolean; onBackup: () => void; onImported: () => void }) {
  const health = useStorageHealth();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [problems, setProblems] = useState<readonly string[]>([]);

  const restore = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setNote(null);
    setProblems([]);
    try {
      const candidates: unknown[] = [];
      const issues: string[] = [];
      for (const file of Array.from(files)) {
        const parsed = await parseBackupFile(file.name, new Uint8Array(await file.arrayBuffer()));
        candidates.push(...parsed.records);
        issues.push(...parsed.problems);
      }
      const r = await gameStore.history.importBackup(candidates);
      issues.push(...r.rejected);
      setProblems(issues);
      setNote(
        `Restored ${plural(r.added, 'new game', 'new games')}` +
          (r.updated ? `, updated ${plural(r.updated, 'game', 'games')} to a newer revision` : '') +
          `; ${plural(r.duplicates, 'game was', 'games were')} already here` +
          (r.skippedActive ? `; the game on screen was left as it is` : '') +
          (health.disk === 'on' ? `; ${plural(r.diskCopies, 'game', 'games')} copied to the disk folder` : '') +
          '. Nothing was removed.',
      );
      onImported();
    } catch (error) {
      setProblems([`Restore failed – nothing was changed by the failed step: ${error instanceof Error ? error.message : String(error)}`]);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <section className="lab__card">
      <h3>Where your history is kept</h3>
      <ul className="hstore__facts">
        <li>
          <b>On this computer (disk):</b>{' '}
          {health.disk === 'on' && <>yes – <code className="hstore__path">{health.dir}</code>. Every launch of the app reads it, in any browser.</>}
          {health.disk === 'checking' && <>checking…</>}
          {health.disk === 'off' && <span className="hstore__warn">no. {health.diskMessage}</span>}
          {health.disk === 'error' && <span className="hstore__warn">problem: {health.diskMessage}</span>}
        </li>
        <li>
          <b>In this browser:</b>{' '}
          {health.persisted === true
            ? 'yes, as persistent storage (the browser will not clear it on its own).'
            : health.persisted === false
              ? 'yes, but the browser did not grant persistent storage, so it may clear it (low disk space, clearing site data, private windows).'
              : 'yes (the browser does not say whether it may clear it).'}
        </li>
        {(health.restoredGames > 0 || health.restoredLocal) && (
          <li>
            <b>At this launch:</b> {health.restoredGames > 0 ? `${plural(health.restoredGames, 'game was', 'games were')} brought back from the disk copy` : ''}
            {health.restoredGames > 0 && health.restoredLocal ? ', and ' : ''}
            {health.restoredLocal ? 'the game in progress and your settings were restored from the disk copy' : ''}.
          </li>
        )}
      </ul>
      <div className="lab__actions">
        <button type="button" className="btn btn--sm btn--primary" disabled={zipping || total === 0} onClick={onBackup}>
          {zipping ? 'Building the backup…' : `Back up all history (${plural(total, 'game', 'games')}, .zip)`}
        </button>
        <button type="button" className="btn btn--sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? 'Restoring…' : 'Restore from backup…'}
        </button>
        <input ref={input} type="file" accept=".zip,.json,application/zip,application/json" multiple hidden onChange={(e) => void restore(e.target.files)} />
      </div>
      <p className="lab__hint">
        Restore accepts this app&rsquo;s backup .zip and single replay .json files. Games are matched by their id: importing the same backup twice adds
        nothing, and an older copy never replaces a newer one.
      </p>
      {note && <p className="lab__hint hstore__ok">{note}</p>}
      {problems.length > 0 && (
        <ul className="hstore__problems">
          {problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A quiet corner indicator: Saving… / Saved / Not saved. "Saved" only after the browser transaction committed. */
export function SaveStatusChip({ status, onOpenHistory }: { status: HistoryStatus; onOpenHistory: () => void }) {
  const health = useStorageHealth();
  if (status.gameId === null && status.phase !== 'failed' && status.phase !== 'unavailable') return null;
  const onDisk = status.gameId !== null && (health.diskRevisions[status.gameId] ?? -1) >= status.savedRevision && status.savedRevision > 0;
  let text: string;
  let cls = '';
  if (status.phase === 'failed' || status.phase === 'unavailable') {
    text = 'Not saved – open History';
    cls = ' is-error';
  } else if (status.phase === 'pending' || status.phase === 'idle') text = 'Saving…';
  else if (health.disk === 'on') text = onDisk ? 'Saved · on disk' : 'Saved · copying to disk…';
  else if (health.disk === 'error') {
    text = 'Saved in browser · disk copy failed';
    cls = ' is-warn';
  } else text = 'Saved in browser';
  return (
    <button type="button" className={`savechip${cls}`} onClick={onOpenHistory} title={status.message ?? health.diskMessage ?? 'Game history – open History'} aria-live="polite">
      {text}
    </button>
  );
}
