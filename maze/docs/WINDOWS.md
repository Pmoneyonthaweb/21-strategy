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
* `node --import tsx maze/scripts/browserCheck.ts [--chrome <chrome.exe or msedge.exe>]` (needs `npm install --no-save playwright` first – not an app dependency, see §12) – the real UI in Chromium:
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

## 12. macOS verification (Apple Mac, 2026-10-07) – MAC measurements, NOT the Windows desktop
First run of the §11 tooling on real local hardware (the user's Mac, run from a local Claude Code session – not a cloud
container). **These are Mac numbers. Windows desktop measurements remain PENDING (§11).**

**Machine:** MacBook Air, Apple M1 (8 cores: 4 performance + 4 efficiency), 8 GB RAM, macOS 27.0.1 (build 26A434, Darwin
27.0.0 arm64), Node v26.9.0 (Homebrew – meets ≥ 20, not the recommended 22 LTS; no Node 22 installed), npm 11.19.1, no Rust
toolchain. On battery (45 %, discharging). Checkout: fast-forwarded a15df05 → 85c682a (`git fetch` + `git merge --ff-only`);
the user's uncommitted app work (`src/…`, `product-audit/`, `scripts/winrateStudy.ts`, …) was left untouched and is not
part of any commit here.

**Machine state – NOT idle.** Nothing of the user's was closed. Run 1 had Chrome (one renderer ≈ 70 % CPU) and the
Claude app open, load average ≈ 2–4. From 16:23 UTC another Claude session on this Mac ran 7-thread `pairedBenchmark.ts`
jobs (`product-audit/`, 1,000 decks, 1 then 3 engines) for over an hour; run 2, the browser check and the slow-decision
probe ran entirely UNDER that load (load average 12 – 87, ≈ 1.3 GB swap in use on 8 GB). No idle-machine run was possible
in this session.

**Commands (as run):**
```
git fetch origin claude/affectionate-lovelace-nph8by && git merge --ff-only FETCH_HEAD
npm ci
node --import tsx maze/scripts/desktopVerify.ts --rounds 3 --games 20                       # run 1, then run 2 after the fix
npm install --no-save --no-audit --no-fund playwright                                        # see fix 2
node --import tsx maze/scripts/browserCheck.ts --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
npx tsx maze/scripts/slowDecisions.ts --model maze-lin-v2a --games 20 --repeat 3             # (+ maze-lin-v1c as control)
node --import tsx maze/scripts/undoRepeatProbe.ts --model <m> --games 20 --repeat 8          # new, see fix 1
```
Results: `maze/results/desktop/verify-Alexis-MacBook-Air_local-*.json/.md`, `browser-Alexis-MacBook-Air_local.json`,
`slow-decisions-Alexis-MacBook-Air_local.txt`, `undo-probe-Alexis-MacBook-Air_local.txt`.

**Tests:** maze 10 passed + 1 skipped (the Rust-core parity test runs only when `maze-solve` is built – no Rust here);
app recommendation-path tests 101/101 (both runs). `--full` was not run.

**App recommendation path** (live search, 28 ms budget / 49 ms tactical, engine-error fallback on; 3 alternating
fresh-process rounds × 20 dev-400 games per identity; medians across rounds, worst single run in brackets):

| run | | model | first rec. (cold) | p50 | p95 | max (worst run) | overruns > 78 ms | fallbacks | errors | avoidable busts | RSS growth |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 (light load) | A | streak-full-v2 | 12.9 ms | 7.5 ms | 42.9 ms | 53.6 (66.5) ms | 0 | 0 | 0 | 0 | 84 MiB |
| | B | maze-lin-v1c | 13.5 ms | 7.8 ms | 40.1 ms | 54.3 (58.8) ms | 0 | 0 | 0 | 0 | 87 MiB |
| | C | maze-lin-v2a | 11.5 ms | 7.5 ms | 44.9 ms | 70.1 (80.3) ms | 1 | 0 | 0 | 0 | 72 MiB |
| 2 (7-thread job running) | A | streak-full-v2 | 22.5 ms | 8.8 ms | 49.2 ms | 65.9 (66.6) ms | 0 | 0 | 0 | 0 | 88 MiB |
| | B | maze-lin-v1c | 19.0 ms | 8.7 ms | 49.2 ms | 49.9 (55.3) ms | 0 | 0 | 0 | 0 | 88 MiB |
| | C | maze-lin-v2a | 20.1 ms | 8.5 ms | 49.2 ms | 51.4 (54.0) ms | 0 | 0 | 0 | 0 | 87 MiB |

120 Undo checks, 60 replay documents and 3 injected-crash fallbacks per identity per run. Run 1 reported ONE failure
(C, game 18, card 30: different move after Undo + re-entry) – a harness false positive, see fix 1; run 2 (fixed harness):
**no failures**; 2 of A's 120 re-entries completed a different search depth (counted, not a failure), B 0, C 0.
"RSS growth" = `appPath.ts`'s `rssMiB`: process RSS growth from just before the recommender is built to the end of play
(the §11 cloud column is the same quantity).

**Slow decisions (step 5 – run 1 had one C decision at 80.3 ms).** `slowDecisions.ts`, 3 repeats × 20 games, run under
the 7-thread job (load 73 – 87): C 20 decisions > 60 ms of 3,120 (max 126 ms), B 5 of 3,096 (max 115 ms). No position is
slow in more than one repeat (each repeat's slow decisions are at different games / cards), B is affected as well, and
run 2 (same machine, slightly lower load) had none above 66.6 ms → **machine contention, not a slow position**, consistent
with the cloud finding in §11. A latency comparison of B vs C needs an idle machine; none of these numbers is one.

**Browser UI** (Chrome 154 via Playwright 1.63, Vite dev server, under the 7-thread job): **all 15 steps PASS** – default
engine A, 30 cards by keyboard with the recommendation applied, Undo (U) + re-entry, switch to B mid-game (game kept),
5 more cards with B, reload (game and engine choice kept), switch back to A, History → "Download replay" (135,908-byte
JSON containing the game), session intact after History, NEW GAME (two taps) → 52 cards, 0 page errors. Per-card UI
response p50 32 ms, p95 92 ms, max 160 ms (includes rendering and Playwright polling).

**Compared with the cloud reference (§11; Xeon 2.8 GHz × 4, idle container):** same verdicts everywhere – tests pass,
0 fallbacks / errors / avoidable busts, every injected crash answered by the fallback, Undo / replay / reset / stale-key
checks pass, browser 15/15. Timing: p50 7.5 – 8.8 ms on the M1 vs 8.3 – 8.8 ms cloud; p95 40 – 45 ms (light load) or
49 ms = the tactical cap (under load) vs 49 ms cloud; cold first recommendation 11.5 – 22.5 ms vs 29 – 35 ms cloud; RSS
growth 72 – 88 MiB vs 73 MiB; browser UI p50 32 / p95 92 / max 160 ms vs 46 / 91 / 120 ms. A, B and C are
indistinguishable in speed on this Mac, as in the cloud; the one overrun (C, 80 ms, run 1) is jitter like the cloud's
129 ms.

**Bugs found and fixed (verification tooling only – no app, engine, model, default or earlier result changed):**
1. *Undo check assumed a deterministic live search.* `appPath.ts` failed when re-entering a card after Undo gave another
   move. The live search is iterative deepening under a wall-clock deadline, so a re-search that completes a different
   depth may legitimately choose differently. New `maze/scripts/undoRepeatProbe.ts` re-asked every Undo-check position
   (cards 5 and 30 of 20 games) 8 more times: the failing position reproduced exactly (C game 18 card 30: 8 × depth 3 →
   column 0, 1 × depth 2 → column 1); A had the same at one position (depth 1 after a 49 ms stall); B none; with the
   deterministic node budget (`OPTIMAL_SIM_SEARCH`) 0 mismatches for A, B and C. Fix: `appPath.ts` now fails only if the
   move differs at the SAME completed depth, and counts other cases as `undoDepthVariations` (shown by `desktopVerify.ts`).
   Engine behaviour unchanged; earlier results unaffected (the cloud runs never hit the case).
2. *`browserCheck.ts` could not start on a fresh checkout* – `playwright` is not in `package.json`, so `import 'playwright'`
   failed (on Windows too: `desktop-verify.ps1` ran `npx playwright install chromium`, which downloads browsers but does not
   make the package importable). Fix: `browserCheck.ts` loads it dynamically with a clear install hint;
   `desktop-verify.ps1` runs `npm install --no-save --no-audit --no-fund playwright` (package.json / lockfile unchanged).

**Idle rerun (2026-10-08, same Mac – hostname now reported as `Alexis-Air` – on mains power, no other benchmark jobs,
load average 2 – 4, commit 5376bd5).** Everything that had not run on 2026-10-07, except Rust and Windows:
```
node --import tsx maze/scripts/desktopVerify.ts --rounds 3 --games 20 --full
node --import tsx maze/scripts/browserCheck.ts --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --out maze/results/desktop/browser-Alexis-Air-idle.json
npx tsx maze/scripts/slowDecisions.ts --model <maze-lin-v2a | maze-lin-v1c | streak-full-v2> --games 20 --repeat 3
```
* Tests: maze 10 passed + 1 skipped (Rust); FULL app suite 666 passed, 1 expected fail (`it.fails` – the documented
  "KNOWN WEAKNESS" five-card-21 test), 1 skipped (`skipIf` – optional data / tool absent). The full suite ran on the
  working tree, which includes the user's uncommitted app changes (`src/components/…`, `src/hooks/realResults.ts`,
  `src/tests/resultsEdit.test.ts`).
* App path (`verify-Alexis-Air-2026-10-08T17-21-14-551Z.md`) – **no failures**:

| run 3 (idle) | model | first rec. (cold) | p50 | p95 | max (worst run) | overruns > 78 ms | fallbacks | errors | avoidable busts | RSS growth |
|---|---|---|---|---|---|---|---|---|---|---|
| A | streak-full-v2 | 13.3 ms | 8.8 ms | 46.1 ms | 49.3 (49.4) ms | 0 | 0 | 0 | 0 | 89 MiB |
| B | maze-lin-v1c | 15.1 ms | 9.0 ms | 44.9 ms | 49.3 (51.3) ms | 0 | 0 | 0 | 0 | 88 MiB |
| C | maze-lin-v2a | 13.4 ms | 8.3 ms | 45.6 ms | 49.3 (49.3) ms | 0 | 0 | 0 | 0 | 87 MiB |

  120 Undo checks (0 depth variations), 60 replay documents, 3 injected-crash fallbacks per identity – all pass.
* Slow decisions (`slow-decisions-Alexis-Air-idle.txt`): **0 decisions above 60 ms** in 3,120 (C), 3,096 (B) and
  3,120 (A) – confirms the 2026-10-07 slow decisions (and C's 80 ms) were contention from the concurrent job.
* Browser UI (`browser-Alexis-Air-idle.json`): all 15 steps PASS, 0 page errors, replay download 149,412 bytes; per-card UI
  response p50 27 ms, p95 67 ms, max 73 ms.
* Against the cloud reference (§11): same verdicts; on the idle M1 the worst decision (51 ms) is below the cloud's (65 /
  129 ms), p50 8.3 – 9.0 ms ≈ cloud 8.3 – 8.8 ms, cold first recommendation 13 – 15 ms vs 29 – 35 ms, UI response faster.
  A, B and C remain indistinguishable in speed.

**Notes / remaining issues:**
* npm 11 skips the install scripts of esbuild and fsevents ("not yet covered by allowScripts") – harmless here: esbuild
  0.28.2 loads from `@esbuild/darwin-arm64` and tsx works.
* Idle-machine timing: done 2026-10-08 (above).
* Rust core parity test not run: no Rust toolchain on this Mac (`rustup` needed; `cd maze/rust/maze-core && cargo test --release`).
* Node 26 (current) rather than 22 LTS; all checks pass on it.
* Windows desktop: still PENDING – `powershell -ExecutionPolicy Bypass -File maze\scripts\desktop-verify.ps1` (§11).
