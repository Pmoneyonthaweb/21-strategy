# HANDOFF – 21-maze-engine

**Repository:** `Pmoneyonthaweb/21-strategy`, directory `maze/` (a separate `21-maze-engine` repo could not be created
from the cloud session: GitHub integration 403). **Branch:** `claude/affectionate-lovelace-nph8by`.
**Machine:** everything so far ran in the Claude Code cloud container (Xeon 2.1 GHz × 4, 15.7 GiB, Linux, Node 22).
Nothing has run on the Windows desktop; no timing here is a desktop timing.

## Identities (docs/IDENTITIES.md)
* **A** Optimal-8 – `optimal` – the app's DEFAULT engine (unchanged, and not to be changed by research tasks).
* **B** maze-lin-v1c – `optimal@m=maze-lin-v1c` – the current best model; selectable in the app as "Maze knowledge
  engine" (`src/config/mazeEngine.ts`). B − A: +58.8 [+28.1, +91.0] on 5,000 decks, independently verified
  (docs/VERIFICATION.md).
* **C** maze-lin-v2a – `optimal@m=maze-lin-v2a` – frozen 2026-10-06 (commit 1f38ea7) for the v2 evaluation; benchmark
  engine only (not in the app menu).

## Status (2026-10-06 17:00 UTC) – v2 testing milestone COMPLETE, no jobs running
* v1 results independently verified (docs/VERIFICATION.md). All deck sets dev / dev2 / final / final2 / final3 / final4
  are now consumed – a new candidate needs freshly reserved decks (next seeds: 8,400,001 and up).
* v2 bottleneck work (EXPERIMENTS V2-E1 … E10): search depth is not the limit; label precision was; luck control variate
  (unbiased, ÷2.2 full / ÷7.6 truncated); round-2 dataset gen-v4 (11,170 decisions); representation-only and capacity
  tests found nothing; B's deep search is significantly wrong in only ≈ 3 % of close decisions.
* v2 evaluation (REPORT Parts 5 – 7): final3-1000 preliminary C − B +9.8 [−48, +69]; **final4-5000 primary C − B +24.0
  [−1.8, +50.2] → criterion 2 FAILS (narrowly)**; C − A +77.2 [+43, +113]; B − A +53.2 [+22, +85] (B confirmed again).
  **B stays the best model; app unchanged** (default A, selectable maze engine B).
* Desktop (Windows) timing and the browser app path on the desktop are still PENDING – commands in docs/WINDOWS.md §10.

## Desktop verification (2026-10-07) – tooling ready, DESKTOP MEASUREMENTS PENDING
The session asked to verify on the Windows desktop ran in the cloud container again (Ubuntu 24.04, Xeon 2.8 GHz × 4) –
there is no connection from this session to the desktop. Built and tested instead (docs/WINDOWS.md §11):
* `maze/scripts/desktop-verify.ps1` – one command on the desktop: safe fast-forward pull, `npm ci`, tests, alternating
  A / B / C app-path benchmark, browser UI check; results to `maze/results/desktop/`.
* `maze/scripts/desktopVerify.ts`, `maze/scripts/browserCheck.ts`, `maze/scripts/slowDecisions.ts`; `appPath.ts` now
  routes A through its real default preset, records RSS and the real machine, and injects an engine crash to test the
  fallback.
* Cloud reference run: no failures; A / B / C identical on the live path (p50 8–9 ms, p95 ≈ 49 ms = the tactical cap,
  0 fallbacks / errors / avoidable busts, cold first recommendation ≈ 30–35 ms, ≈ 73 MiB); one C decision at 129 ms in
  one run did not recur in 6,200 further decisions (machine jitter). Browser UI: all steps pass.
* Bugs found: only in the verification harness (A was pushed through the maze switch point; a test locator), fixed. No
  app or engine change, no model change – earlier results are unaffected. Defaults unchanged: A default, B selectable,
  C experimental.
* **Next:** run `powershell -ExecutionPolicy Bypass -File maze\scripts\desktop-verify.ps1` on the desktop and commit
  `maze/results/desktop/` – that is the only way to obtain desktop numbers.

## macOS verification (2026-10-07, Apple M1 MacBook Air) – MAC numbers; Windows desktop still PENDING
First run of the verification tooling on real local hardware (docs/WINDOWS.md §12): macOS 27.0.1, Apple M1 × 8, 8 GB,
Node v26.9.0, npm 11.19.1, commit 85c682a. The machine was NOT idle (Chrome open; from 16:23 UTC another session's 7-thread
benchmark ran throughout run 2, the browser check and the slow-decision probe).
* Tests: maze 10/11 (+1 skipped: Rust parity, no Rust toolchain), app recommendation path 101/101.
* App path, A / B / C (3 alternating rounds × 20 games): p50 7.5 – 8.8 ms, p95 40 – 49 ms (49 = tactical cap), max ≤ 66.6 ms
  except one C decision at 80.3 ms in run 1; cold first recommendation 11.5 – 22.5 ms; RSS growth 72 – 88 MiB; 0 fallbacks,
  0 engine errors, 0 avoidable busts; 120 Undo / 60 replay / 3 injected-crash checks per identity per run.
* Slow decisions: none recurs at the same position (C 20 / 3,120 and B 5 / 3,096 above 60 ms under the 7-thread load) →
  machine contention, not a slow position.
* Browser (Chrome 154, Playwright 1.63): all 15 steps pass, 0 page errors; UI response p50 32 / p95 92 / max 160 ms.
* Harness fixes (no app / engine / model change, earlier results unaffected): (1) the Undo re-entry check now allows a
  different move only when the wall-clock search completed a different depth (`undoDepthVariations`; evidence:
  `maze/scripts/undoRepeatProbe.ts`, node budget 0 mismatches); (2) `browserCheck.ts` / `desktop-verify.ps1` install
  Playwright with `npm install --no-save playwright` (it was never a dependency, so the browser check could not start on a
  fresh checkout – Windows included).
* Verdict: A, B, C behave identically and well within budget on the Mac; defaults unchanged (A default, B selectable,
  C experimental).
* Idle rerun 2026-10-08 (mains power, no other jobs; WINDOWS.md §12): FULL app suite 666 passed / 1 expected fail / 1
  skipped; A / B / C p50 8.3 – 9.0 ms, p95 45 – 46 ms, max ≤ 51.3 ms, 0 overruns / fallbacks / errors / failures; 0 of
  9,336 decisions above 60 ms (slow-decision probe A, B, C); browser 15/15, UI p50 27 / max 73 ms.
* Still open: Rust parity test (no Rust toolchain on the Mac) and the Windows desktop run (§11 command).

## The one concrete next task (if research continues)
A decision-quality test of C vs B needs ≈ 4× the 5,000-deck sample for the effect size seen (+10 … +25, per-deck SD ≈ 936),
i.e. a predeclared ≈ 20,000-deck paired test of B vs C on freshly reserved decks (seeds 8,400,001+), run on the desktop
overnight in 250-deck shards (`confirmShards.ts --engines "optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a"`, ≈ 7 h at 8
threads). Write its criteria into REPORT Part 8 and commit BEFORE the first game. Alternatively stop here: B is verified,
C is at least as good as B and clearly better than A.

## Cloud lesson (2026-10-06)
The container was reclaimed three times while long jobs ran and no harness-tracked task was active (only scheduled
check-ins). Jobs survived whenever a background Bash task of the session was running. Keep a background wait/commit loop
(≤ 2 h, re-armed) alive for the whole of any long cloud job, and commit finished shards as they appear.

## Resume after an interruption (any machine)
```
git pull origin claude/affectionate-lovelace-nph8by
npm ci
sh maze/scripts/runV2Final.sh            # skips finished shards (committed ones too), re-runs an interrupted shard
```
Windows: see docs/WINDOWS.md §10. Shards may come from different machines / thread counts: both engines of a deck
always run in the same invocation, so every deck stays paired.

## How the v2 evaluation was analysed (reproduce)
```
for S in final3:final3-1000 final4:final4-5000; do D=${S%%:*}; F=${S##*:}
  for P in "optimal@m=maze-lin-v1c C-vs-B" "optimal C-vs-A"; do set -- $P
    npx tsx maze/scripts/compare.ts --result maze/results/$D/merged.json --decks maze/decks/$F.json --old $1 --new optimal@m=maze-lin-v2a --out maze/results/$D/$2; done
  npx tsx maze/scripts/compare.ts --result maze/results/$D/merged.json --decks maze/decks/$F.json --old optimal --new optimal@m=maze-lin-v1c --out maze/results/$D/B-vs-A
  npx tsx maze/scripts/verifyReplays.ts --decks maze/decks/$F.json --replays maze/results/$D/replays --engines optimal,optimal@m=maze-lin-v1c,optimal@m=maze-lin-v2a --out maze/results/$D/verify-resim.csv
done
python3 maze/scripts/stats_independent.py maze/results/final4/verify-resim.csv optimal@m=maze-lin-v1c optimal@m=maze-lin-v2a maze/decks/final4-5000.json
```
Then: latency criterion (three alternating `latency.ts` runs of B and C on an idle CPU, median), app tests, and
REPORT Part 6 against Part 5's criteria. Do NOT change the app default. If C passes everything, PROPOSE (in the report)
making C the selectable maze engine; if not, B stays.

## Commands
```
npx vitest run --config maze/vitest.config.ts                  # maze tests (11)
(cd maze/rust/maze-core && cargo test --release)               # Rust core tests (6)
npx tsx maze/scripts/parityRust.ts --positions 150             # Rust vs app solver
npx tsx maze/scripts/gen.ts --config maze/config/gen-v4.json --workers 3     # (re)build / resume a dataset
npx tsx maze/scripts/checkLeakage.ts --data maze/data/gen-v2,maze/data/gen-v3,maze/data/gen-v4
npx tsx maze/scripts/train.ts --data maze/data/gen-v4 --name <model> --lambda 10 --beta 1 --alpha 0.1 --base maze-lin-v1c
npx tsx maze/scripts/exportModel.ts --name <model>
npx tsx maze/scripts/appPath.ts --model <model> --games 20     # app path: session, undo, reset, replay, fallback, latency
npx tsx maze/scripts/latency.ts --model <model> --decks maze/decks/dev-400.json --games 30
npx tsx maze/scripts/probeCV.ts --data maze/data/gen-v3 --n 24 --K 32 [--H 6]                 # label-noise probe
npx tsx maze/scripts/decisionStudy.ts --sets … --old … --new … --perStratum 30 --cv 1 --part i/n   # decision study
```
Stop any job by its PID (never `pkill -f`, which can match the shell running it). Datasets (`maze/data/gen-v*`,
manifest `maze/data/MANIFEST.json`), results and models are committed in git – nothing exists only in the container.

## Freebuff Maze worker 3 — stage-wise absolute-tail calibration diagnostic (2026-10-28)

Branch `research/freebuff-maze-worker-3` is based on `research/maze-loop-automation` at `d57c3bb6078efe1b3ee48f0d48e01f31934a042f`. The plan was committed first at `c26022d` before generating continuation outcomes. It tests whether B (`maze-lin-v1c`) underestimates absolute remaining score at fixed early/middle/late states; it is not the earlier close-move ranking diagnostic, and it does not change B or the hosted engine.

The frozen design selected the first 16 eligible held-out source games from IDs `200007 + 10*j`, `j=0..63`, at card indices 8/24/35 (43/27/16 cards remaining). Every position used B's 800-node continuation policy for the source prefix and estimate; complete future continuations were sampled from visible rank counts only. Each state got independent K=64 and K=128 streams, with 20-minute compute cap and 20,000 source-game-cluster bootstrap replicates per stage/stream. The run completed 48 selected states and 9,216 continuations in 506,231 ms (~8m26s). Raw returns/residuals and exact per-stream seeds are in `maze/results/worker3/`; `REPORT.md` contains stage results and caveats. Summary reproduction: `node maze/scripts/summarizeWorker3.cjs`; runner resume command: `node --import tsx maze/scripts/worker3AbsoluteTailDiagnostic.ts`; typecheck: `npm run maze:typecheck`.

Mean residuals (complete B-policy return minus B estimate) were +715.6/+722.5 early, +668.0/+645.0 middle, and +638.6/+611.7 late (screen/recheck). All six adjusted 98.33% cluster-bootstrap intervals exclude zero and each stage passes the predeclared ≥100-point same-sign gate. These are calibration findings only relative to noisy B-policy references on conditional held-out positions—not an oracle, move-ranking defect, or game-score improvement. No training/correction, merge, deployment, or PR #10 confirmation decks were used. B/model hash remains `9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`; manifest SHA-256 is `cfd18227c3f46d4626e2b5971e9e92d146137012ac1842ad2409df8f17b95b50`; regenerated summary SHA-256 is `95b8104458747c3c6576cbd9355e85cdcc2237217cde7e6e6345b358362f82af`. Provenance caveat: the manifest's summarizer hash does not match the final included verifier and the final plan differs from its committed version; see `maze/results/worker3/REPORT.md`. The saved raw results and summary reproduce, but fresh resume with the final code is not verified.

A new unmerged “Maze worker” PR into `research/maze-loop-automation` is intended for this branch. If it has not yet been opened, use the PR body in `maze/results/worker3-pr-body.md`; only stage the worker-3 plan, code, report, manifest, estimate ledger, run status, summary and 96 raw checkpoint files. Preserve unrelated untracked files. The current checkout has no configured Git remote, so restore the authenticated `Pmoneyonthaweb/21-strategy` remote before pushing/opening the PR; do not merge it.
