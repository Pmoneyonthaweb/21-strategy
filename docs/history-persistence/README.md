# Game history that survives every launch (2026-10-08)

The bug: **every time the app was launched, the previous game history was gone.**

## 1. The cause (evidence, not a guess)

The app's history code was not deleting anything. No startup, New Game or reset path clears the database. Writes are only
reported after the IndexedDB transaction commits, there is no retention cap, and the database is still version 1 with no
migration. What failed is **where the history lived**: only in the browser storage of one *origin* (protocol + host +
port) in one browser profile. That storage did not survive the way the app is launched:

| Finding | Evidence (checked on this Mac, 2026-10-08) |
|---|---|
| The app is usually opened in the **Claude desktop app's built-in browser pane** at `http://localhost:5173` (Claude sessions start it with `npm run dev` / the `vite-dev` preview). | `.claude/launch.json`; CHAT-README / HANDOFF "Run it: npm run dev → http://localhost:5173". |
| That pane keeps **localhost storage in memory only**. | The pane held 7 games and a saved session for `localhost:5173`, yet its only on-disk partition (`~/Library/Application Support/Claude/Partitions/launch-preview-static`) has **no IndexedDB folder**, and its Local Storage log is 467 bytes. A unique marker written to IndexedDB + localStorage on that origin appeared in **none** of the 225 files changed in the following 6 minutes under `~/Library` and the temp folders. |
| So history lasted only as long as the Claude app kept running. | All 7 games in the pane were from 2026-10-08 (15:41–18:02 UTC); the Claude app had been started 2026-10-07 23:09 EDT. Older games existed but were gone from that store: a 4-game export from 2026-09-25 (Desktop) and two replays from 2026-10-05 (Downloads). |
| Other launch paths also create separate, empty histories. | `npm run dev` without `--strictPort` silently moves to 5174, 5175 … when 5173 is busy, which happens often with several Claude sessions and worktrees. Each port, `127.0.0.1` vs `localhost`, `vite preview` (4173), and every browser or profile is its own empty storage. (Probed in the pane: 5174–5177, 4173 and 127.0.0.1 held nothing, so the data had not just moved to another port.) |
| Disk space / eviction is not the cause. | 34 GB free. Chrome's own folder is protected by macOS privacy (not readable from the terminal), and the Claude-in-Chrome extension was not connected, so the history in the user's own Chrome could not be inspected. See §6. |

Two app-side weaknesses were also found and fixed. A database that failed to open was listed as an **empty** history
(`list()` returned `[]`, and History said "0 games saved"). And merely *reading* `indexedDB` could throw during start-up.

## 2. The fix

**A durable copy on disk, shared by every launch.** The app's own local server (the Vite dev/preview server, i.e.
`npm run app` / `npm run dev` / `npm run preview`) now keeps the history in the platform's application-data folder:

* macOS: `~/Library/Application Support/21-strategy/history/`
* Windows: `%APPDATA%\21-strategy\history\`
* Linux: `~/.local/share/21-strategy/history/`
* override: environment variable `TWENTYONE_HISTORY_DIR`

```
games/<gameId>.json      one file per game – the app's replay record, unchanged (all replay fields kept)
deleted/<gameId>.json    games deleted in History (moved here, recoverable by hand; never re-imported silently)
local-storage.json       snapshot of the app's localStorage: game in progress + recording id, settings, results, engine choice
```

* `server/historyStore.ts` – the store and its HTTP API (`/__history/…`). Writes are atomic (temp file, fsync, rename).
  A game is replaced only by an equal or **higher revision**; a stale writer is refused. Delete moves the file and
  leaves a tombstone. Only same-origin requests carrying the app header are served. An empty localStorage snapshot can
  never erase a non-empty one.
* `src/replay/historySync.ts` – `prepareStorage()` runs in `main.tsx` **before the app module loads** (the game store
  reads storage the moment it exists), so no empty initial state can replace saved data. It does four things:
  1. probes the disk store (with a timeout; on a static host the app says "no disk copy");
  2. restores the localStorage snapshot **only into an empty localStorage** (a fresh origin or profile), which brings
     back the game in progress with its recording id (no duplicate record), settings, results and engine choice;
  3. reconciles history both ways by gameId + revision (disk → browser and browser → disk), deleting nothing;
  4. requests persistent browser storage and reports the answer honestly.
  During play every **committed** IndexedDB write is mirrored to disk (latest revision per game, off the input path),
  and the session snapshot follows each persisted move.
* `src/replay/historyService.ts` – mirrors committed saves, mirrors explicit deletes, `list()` **fails** instead of
  returning `[]` when the database cannot be read, `reconnect()` for Retry, and `importBackup()`.
* `src/replay/replayDb.ts` – reading `indexedDB` can no longer crash start-up. Database name `twentyone-replays`,
  version 1, store `replays` (key `gameId`): **unchanged**, with no migration and no record id changes.
* `scripts/launchApp.mjs` + `npm run app` (+ `launchers/21 Strategy.command` for macOS, `launchers/21 Strategy.cmd` for
  Windows) – always `http://localhost:5173`. It reuses an app that is already running. If something else holds the port
  it stops with an explanation instead of moving to another port. It opens the default browser (an on-disk profile). A port counts as busy when
  anything answers on IPv4 *or* IPv6 (a first version only tested one and could start beside a foreign server; found and
  fixed during verification). If the app does not come up within 30 s, it stops and says so.
* `vite.config.ts` – `host: localhost`, port 5173 (dev) / 4173 (preview), `strictPort: true`, disk store plugin (not in
  the test runner). `public/sw.js` never caches `/__history`.

**Saving, unchanged where it was already right:** a stable gameId per game (kept with the session), a save after every
accepted card, Hold, correction and Undo (on an idle callback, ≤ 1 s), latest revision wins. Completion writes the final
summary and the full replay. New Game keeps the previous game (`ABANDONED` if unfinished, `DECK_COMPLETE` /
`OUT_OF_LIVES` otherwise). Records carry cards, placements, Holds, the Undo/correction journal, score, streak, lives,
timestamps, preset/mode and the actual engine id + model name. Nothing relies on tab-close events. `visibilitychange`
is only an extra flush.

**Visible status:** a small chip at the bottom-left of the play screen shows `Saving…`, `Saved · on disk`,
`Saved in browser`, `Saved in browser · disk copy failed` or `Not saved – open History`. "Saved" appears only after the
browser transaction committed, and "on disk" only after the server confirmed that revision. History has a **"Where your
history is kept"** panel: the disk folder, whether the browser granted persistent storage, what was restored at this
launch, **Back up all history (.zip)** and **Restore from backup…**. If the database cannot be read, History says so
(never "0 games"), offers Retry and "Show the disk copy", and nothing is written.

**Restore:** accepts this app's backup ZIP (new dependency-free reader `src/replay/zipRead.ts`, CRC-checked), single
replay `.json` downloads and raw backups `{ "replays": [...] }`. Every record is validated with `normaliseReplay`. Games
are merged by gameId: an equal or older revision is a duplicate (skipped), a newer one updates, the game on screen is
never overwritten, and nothing is removed. Restored games are also copied to the disk folder (an explicit restore brings
back a game deleted earlier).

**Limits (stated honestly):** browser storage alone cannot survive clearing site data, private windows or a lost
device. The disk folder survives all of those except losing or wiping the computer. Keep an occasional
"Back up all history" ZIP somewhere else (cloud drive or USB). Automatic *file* backups from the browser are not used,
because browsers require a user gesture for that. The disk copy is written by the app's own server instead. A build
served without that server (a static host or an installed offline copy) has no disk copy, and the panel says so.

## 3. Verification

**Unit / integration tests** (`src/tests/historyPersistence.test.ts`, 10 tests; real HTTP disk store in temp folders,
real game store and engine, fake-indexeddb):
* THE BUG: three launches, each into a brand-new empty browser storage. Finished, abandoned and unfinished games, the
  game in progress (same record id, no duplicate), engine B and the engine ids all come back.
* An existing browser history that the disk does not have yet is copied to disk (recovery of an old origin).
* Existing localStorage is never overwritten by the snapshot.
* Disk store: newest revision kept, stale write refused, delete moves the file (recoverable) and does not resurrect,
  explicit restore does, path traversal rejected, foreign origin / missing header refused, an empty snapshot never
  erases one.
* Restore: the real export ZIP round trip, imported twice → no duplicates, older never replaces newer, damaged input
  rejected with reasons, the game on screen left alone.
* Failures: a database that cannot be opened makes `list()` fail (not `[]`), deleting refuses, Retry reconnects to the
  intact data. A failing disk copy is reported while the browser copy stays "Saved", and the next save catches up.
* Previous schema: a version-1 database written before this change (with and without the `savedAt` index, including a
  `schemaVersion: 1` record) opens with every game intact.
* `src/tests/replayHistory.test.ts`: one assertion changed on purpose. "No IndexedDB" now expects `list()` to reject
  instead of returning `[]`, because `[]` was the misleading "empty history" behaviour.

**Real app, real Chrome, persistent on-disk profiles** (`scripts/historyE2E.ts`, all in isolated temp folders;
result `docs/history-persistence/e2e-Alexis-Air.json`): **30 / 30 checks pass**. Two complete games appear in History
and on disk ("Saved · on disk"). Refresh, close/reopen of the same profile, and stop/restart with `npm run app` all keep
the same records. Engine A → B + New Game keeps history, and records name the engine that played. After a restart the
unfinished game is restored on screen with engine B. Back up all history gives a 3-game ZIP. **A brand-new empty profile
gets all 3 games and the unfinished game back from disk.** Restore into a separate profile works, and restoring twice adds
nothing. A simulated database open failure shows an error (not "0 games"), offers the disk copy, and the stored game is
intact afterwards. A simulated write failure shows "Not saved", the replay stays downloadable, and earlier games are
intact. Stopping the server mid-game shows "disk copy failed"; after the restart the page (reloaded by the dev server) shows the same game, and the next card catches the disk copy up. No page errors.

**The real previous database** (Claude browser pane, `localhost:5173`, written by the previous build): it opened
unchanged (version 1, 7 games), and all 7 were copied to the real disk folder on first start of the new build.

**Not performed (cannot be done from this session):** restarting the Claude desktop app itself (it would end this
session) and restarting the computer. The disk copy is an ordinary file in the user's Library, so both are covered by
design and by the "fresh empty profile" checks above. Steps to confirm by hand are in §5.

## 4. History recovered on 2026-10-08

Before any change, the 7 games in the Claude pane were exported unmodified to
`~/21-strategy-history-backups/claude-browser-pane-localhost5173-2026-10-08T18-12-54Z.json`. Then, through the app's own
**Restore from backup** (real UI, duplicates skipped):
`~/Desktop/21-replays-2026-09-25T17-05-50Z-4-games.zip` (4 games: 8700, 9100, 8050, one abandoned),
`~/Downloads/21-replay-2026-10-05T18-26-48Z-9350-87b7ea92.json`, `~/Downloads/21-replay-2026-10-05T18-30-52Z-9600-781b97f5.json`.
**The disk folder now holds 13 games** (25 Sep: 4, 5 Oct: 2, 8 Oct: 7). Every launch shows them. Games played between
those dates that were never exported are not recoverable from this Mac.

## 5. How to launch, update and check

```bash
cd ~/21-strategy && git pull origin claude/affectionate-lovelace-nph8by && npm ci   # update
npm run app                                                                         # launch (always http://localhost:5173)
```
Or double-click `launchers/21 Strategy.command` (make a Finder alias on the Desktop). Keep the Terminal window open
while playing; Ctrl+C stops the app and the history stays. If it says port 5173 is busy, stop the other program
(often an old `npm run dev`) instead of using another port.

Confirm by hand once: play a game → chip says "Saved · on disk" → quit the browser (and/or the Claude app, or restart
the Mac) → `npm run app` → History lists the same games, and the "Where your history is kept" panel shows the folder.

## 6. Other browsers or profiles that may still hold old games

If you played in your own Chrome (or another browser) at `http://localhost:5173` before, that browser still has its own
copy. Open the app there **once** with the new build (`npm run app` opens the default browser). At start-up the app
copies every game that browser holds into the disk folder ("backfill"), and they then appear everywhere. If a game ever
lives only in an export file, use History → Restore from backup… (safe to repeat).
