# Running the maze jobs on the Windows desktop

Everything in this project runs on Windows with Node and (optionally) Rust. Nothing below has been run on the desktop
yet – the first results came from a cloud container (docs/EXPERIMENTS.md). Check the actual machine first.

## 1. Check the machine (PowerShell)
```powershell
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors
[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n='FreeGB';e={[math]::Round($_.Free/1GB)}}
node -v; git --version; cargo --version
```
Expected (from the user's description, **not verified**): Ryzen 5 5600X (6 cores / 12 threads), 128 GB RAM. The jobs are
CPU-only; the Radeon 6600 XT is not used (the model is a small linear model – a GPU would not help).

## 2. One-time setup
```powershell
winget install OpenJS.NodeJS.LTS          # Node 22 or newer
winget install Git.Git
winget install Rustlang.Rustup            # optional: only for the Rust core / parity checks
git clone https://github.com/Pmoneyonthaweb/21-strategy.git
cd 21-strategy
git checkout claude/affectionate-lovelace-nph8by
npm ci
npx vitest run --config maze/vitest.config.ts
```
Optional Rust core: `cd maze\rust\maze-core; cargo test --release; cd ..\..\..` (needs the "Desktop development with C++"
build tools that rustup offers to install).

## 3. Choose the worker count and data location
Each generator worker uses one core and ≈ 200 MB of RAM (measured on the cloud machine: 646 MB resident for one generator process with 3 workers). Leave two logical processors for Windows and the app:
on a 12-thread 5600X use `--workers 10`. Datasets are small (measured ≈ 0.2 KB per sample compressed, so 100,000 samples ≈ 20 MB),
so disk is not a constraint; put them outside the repository if you prefer: `--data D:\maze-data`.

## 4. Start a long job so it survives closing the terminal
```powershell
$job = "gen-v3"   # the dataset config name in maze\config\<name>.json
Start-Process -WindowStyle Hidden -FilePath "npx.cmd" `
  -ArgumentList "tsx maze/scripts/gen.ts --config maze/config/$job.json --workers 10 --data maze/data" `
  -RedirectStandardOutput "maze\data\logs\$job.out" -RedirectStandardError "maze\data\logs\$job.err"
```
(Create `maze\data\logs` first.) For jobs that must survive a reboot, register the same command as a Task Scheduler
task ("At startup", "Run whether user is logged on or not") – the generator resumes on its own.

## 5. Watch progress
```powershell
Get-Content maze\data\$job\progress.log -Tail 5 -Wait
(Get-ChildItem maze\data\$job\*.done.json).Count     # finished units
```

## 6. Stop safely and resume
```powershell
Select-String -Path maze\data\$job\progress.log -Pattern "START" | Select-Object -Last 1   # shows "pid NNNN"
Stop-Process -Id NNNN
```
Stopping loses at most the units in progress (each unit is written to a temp file and renamed only when complete).
Resume with exactly the same command as in step 4. The generator refuses to continue a dataset directory whose
`config.json` differs from the given config – copy the config to a new name instead of editing it.

## 7. Train, export, benchmark
```powershell
npx tsx maze/scripts/train.ts --data maze/data/gen-v2,maze/data/$job --name maze-lin-vN --lambda 1 --beta 1 --alpha 0.2
npx tsx maze/scripts/exportModel.ts --name maze-lin-vN
npx tsx scripts/pairedBenchmark.ts --engines "optimal@m=maze-lin-vN" --decks maze/decks/dev-400.json --games 400 --threads 1 --out maze/results/dev/maze-lin-vN-dev400-t1.json
npx tsx maze/scripts/compare.ts --resultOld maze/results/dev/optimal-dev400-t1.json --resultNew maze/results/dev/maze-lin-vN-dev400-t1.json --decks maze/decks/dev-400.json --old optimal --new "optimal@m=maze-lin-vN" --out maze/results/dev/maze-lin-vN
```
Dev runs use `--threads 1` per engine so that every candidate pairs with the one baseline run (results depend slightly
on how games are split across threads). To use the desktop's cores, run several candidates at the same time, each with
`--threads 1`.

## 8. Large datasets are not in Git
`maze/data/` is git-ignored. To move a dataset between machines, copy the whole `maze/data/<name>/` folder (shards +
`.done.json` + `config.json`); every shard's SHA-256 is in its `.done.json`.

## 9. Overnight: finish the 5,000-deck confirmation (docs/REPORT.md Part 3)
Pull the branch first (`git pull origin claude/affectionate-lovelace-nph8by`) – shards the cloud already finished are
in `maze\results\final2\shards\` and are skipped. Each shard (250 decks × 2 engines) takes about 21 core-minutes of a
2.1 GHz Xeon; use one thread per physical core minus one.
```powershell
New-Item -ItemType Directory -Force maze\data\logs | Out-Null
Start-Process -WindowStyle Hidden -FilePath "node" `
  -ArgumentList "--import tsx maze/scripts/confirmShards.ts --engines optimal,optimal@m=maze-lin-v1c --decks maze/decks/final2-5000.json --games 5000 --shard 250 --threads 7 --out maze/results/final2" `
  -RedirectStandardOutput "maze\data\logs\final2.out" -RedirectStandardError "maze\data\logs\final2.err"
Get-Content maze\data\logs\final2.out -Wait -Tail 5          # progress (START / END per shard)
```
Stop: `Get-Process node | Stop-Process` (only the unfinished shard is lost). Resume: the same Start-Process line.
When it prints `merged 20 shards`, run
`npx tsx maze/scripts/compare.ts --result maze/results/final2/merged.json --decks maze/decks/final2-5000.json --old optimal --new optimal@m=maze-lin-v1c --out maze/results/final2/final2-compare`
and commit `maze/results/final2`.

## 10. v2 (2026-10-06): resume the fresh evaluation, and the desktop-only measurements
**Resume / finish the A-B-C evaluation** (REPORT Part 5). Finished shards are committed, so a fresh pull skips them:
```powershell
git pull origin claude/affectionate-lovelace-nph8by
npm ci
New-Item -ItemType Directory -Force maze\data\logs | Out-Null
$E = "optimal,optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a"
Start-Process -WindowStyle Hidden -FilePath "node" `
  -ArgumentList "--import tsx maze/scripts/confirmShards.ts --engines $E --decks maze/decks/final3-1000.json --games 1000 --shard 250 --threads 7 --out maze/results/final3" `
  -RedirectStandardOutput "maze\data\logs\final3.out" -RedirectStandardError "maze\data\logs\final3.err"
# when final3.out says "merged 4 shards", the same line with final4-5000.json / --games 5000 / maze/results/final4
```
Stop: `Get-Process node | Stop-Process` (only the unfinished shard is lost); resume: the same line. Commit
`maze/results/final3` / `final4` afterwards.

**Desktop timing – PENDING (only the desktop can measure it; cloud numbers do not transfer).** On an idle desktop:
```powershell
foreach ($m in "maze-lin-v1c","maze-lin-v2a","maze-lin-v1c","maze-lin-v2a","maze-lin-v1c","maze-lin-v2a") {
  npx tsx maze/scripts/latency.ts --model $m --decks maze/decks/dev-400.json --games 30 }
npx tsx maze/scripts/appPath.ts --model maze-lin-v2a --games 20 --out maze/results/app-path-desktop-v2a.json
npx tsx maze/scripts/appPath.ts --model maze-lin-v1c --games 20 --out maze/results/app-path-desktop-v1c.json
npm test
```
Report p50 / p95 / max per run and the median of the three runs per model (REPORT Part 5, criterion 3). In the browser
(`npm run dev`), Menu → Engine → "Maze knowledge engine" plays model B; C is a benchmark engine only until a decision.

**Timed vs untimed.** Every score in REPORT is an UNTIMED simulator benchmark: no game clock, computation and card
input take no game time. A timed benchmark would have to define the clock (e.g. 3-minute game, clock charged with the
engine's measured decision time + a fixed input time per card, game ends when the clock reaches zero); none has been run.

## 11. Desktop verification of A / B / C (2026-10-07) – one command
No training, no datasets, no held-out decks: tests + the app's own recommendation path for A (Optimal-8, default),
B (maze-lin-v1c, selectable) and C (maze-lin-v2a, experimental – exercised through the same recommender, it is not in
the menu). Close heavy programs first; takes ~10–20 min.
```powershell
cd <your clone of 21-strategy>
powershell -ExecutionPolicy Bypass -File maze\scripts\desktop-verify.ps1            # pull (fast-forward only), npm ci, tests, benchmark, browser check
powershell -ExecutionPolicy Bypass -File maze\scripts\desktop-verify.ps1 -Full      # + the whole app test suite (~15 min more)
#   -Rounds 5  more alternating rounds · -NoPull  use the current checkout · -NoBrowser  skip the UI check
git add maze/results/desktop; git commit -m "maze: desktop verification"; git push origin claude/affectionate-lovelace-nph8by
```
The script refuses to pull over local changes (commit / stash first) and needs Node ≥ 20 (Node 22 LTS recommended).
What it runs (also usable directly on any OS):
* `node --import tsx maze/scripts/desktopVerify.ts --rounds 3 --games 20` – records OS / CPU / RAM / Node / npm / commit;
  maze tests + the app tests for engine selection & fallback (mazeEngine, optimalEngine), session (manual entry, Undo,
  reset), ponder (stale-result rejection), replay history / export / zip; then 3 rounds × A, B, C of `appPath.ts` in FRESH
  processes with the model order rotated each round: the app's recommender (live search, 28 ms budget, 49 ms tactical,
  engine-error fallback) driving the app session through 20 dev-400 games (manual card entry, 2 Undo + re-entry per game,
  reset, replay document per game, stale-key check, injected engine crash → fallback). Writes
  `maze/results/desktop/verify-<host>-<time>.json/.md`; exit 1 on any failure.
* `node --import tsx maze/scripts/browserCheck.ts [--chrome <chrome.exe or msedge.exe>]` – the real UI in Chromium:
  default engine A, 30 cards by keyboard, Undo, switch to B mid-game (game kept), reload (game and engine choice kept),
  switch back, History → "Download replay" (file checked), NEW GAME (two taps) → 52 cards, no page errors; per-card UI
  response (keypress → board updated, incl. rendering). Writes `maze/results/desktop/browser-<host>.json`.
* `npx tsx maze/scripts/slowDecisions.ts --model maze-lin-v2a --games 20 --repeat 3` – lists any decision > 60 ms with its
  position (to tell a slow position from machine jitter).

**Reference measurements – CLOUD container, NOT the desktop** (Ubuntu 24.04, Xeon 2.8 GHz × 4, 15.7 GiB, Node 22.22.2,
npm 10.9.7; `maze/results/desktop/verify-vm-*.md`, `browser-cloud-reference.json`):

| | model | first rec. (cold) | p50 | p95 | max (worst of 3 runs) | overruns > 78 ms | fallbacks | errors | avoidable busts | RSS |
|---|---|---|---|---|---|---|---|---|---|---|
| A | streak-full-v2 | 32 ms | 8.4 ms | 49.3 ms | 52 (65) ms | 0 | 0 | 0 | 0 | 73 MiB |
| B | maze-lin-v1c | 35 ms | 8.8 ms | 49.2 ms | 50 (52) ms | 0 | 0 | 0 | 0 | 73 MiB |
| C | maze-lin-v2a | 29 ms | 8.3 ms | 48.6 ms | 56 (129) ms | 1 | 0 | 0 | 0 | 73 MiB |

Tests: maze 11/11, app path 101/101. 120 Undo checks, 60 replay documents and 3 injected-crash fallbacks per identity, all
passed. C's single 129 ms decision did not recur: `slowDecisions.ts` found 0 decisions above 55 ms in 4,160 decisions of
C and 2,064 of B – a one-off pause of the shared machine, not a slow position. Browser check: all 15 steps pass;
per-card UI response p50 46 ms, p95 91 ms, max 120 ms (dev server, includes rendering and Playwright polling).
Budget semantics: the live search stops at 28 ms (49 ms in tactical positions); p95 ≈ 49 ms is the tactical cap, not
an overrun. All scores in REPORT remain an UNTIMED benchmark (no game clock).

**PENDING – desktop only:** every number above must be re-measured on the Windows desktop with the command above;
cloud timings do not transfer.
