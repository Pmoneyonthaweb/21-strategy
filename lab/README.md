# 52 Research Lab

**Local research engineering preview. No stronger engine, automatic promotion, Windows release or production integration is claimed.** Production `src/`, models and registry are unchanged. The October 29 work report remains preserved in the parent workspace. Current results: [UPGRADE_REPORT.md](UPGRADE_REPORT.md); remaining work: [CONTINUATION.md](CONTINUATION.md).

## Install / build

From this research repository (the `research-workspace` checkout in the supplied download):

```sh
npm ci
./node_modules/.bin/tsc --noEmit -p lab/tsconfig.json
node lab/build.mjs
```

Node **24.15+** with built-in SQLite is required; executed here on Node 26.9.0 / Apple M1 / macOS arm64 / 8 GiB. Installed dependencies and bundled assets are enough for offline execution: no Freebuff, cloud inference, API keys, paid services, GitHub or internet in the runtime path.

## Launch independently and prepare a conservative campaign

```sh
node lab/manage.mjs launch
node lab/manage.mjs preset Balanced
node lab/manage.mjs campaign
node lab/manage.mjs start
node lab/manage.mjs status
```

Open **http://127.0.0.1:52152**. `manage launch` starts a detached user-owned Node controller, writing `lab/runtime/controller.log`; it does not start research unless existing opt-in auto-resume applies. Set `LAB_DATA_DIR` and `LAB_PORT` consistently for all commands to select another database/port. Do not point a new build at frozen work expecting it to change protocol silently.

Balanced: M1/8 GiB **1 worker**, RAM budget 2048 MiB, CPU preference 60%, low-power duty cycle enabled, **30-minute session cap**, auto-resume off. Maximum-throughput: M1 2 workers / 90% / low-power off, still 30 minutes. Hosts >=12 GiB use 2 Balanced or up to 4 Maximum workers, capped by available parallelism. These are conservative starting points, not universal measured optima. Settings are visible and editable. Session limits drain an in-flight pair/training task, so actual stop can exceed the cap by its bounded task duration.

Default CLI campaign: B comparator; mean-score objective; 32 screening / 256 validation / 2048 final decks; practical gain 20; **zero confirmation attempts**; up to two 20-trajectory ridge iterations. The final sample is a placeholder, not a powered claim. Continuous refill runs only while the bounded session is active; Resume starts another bounded session. Do not create a duplicate campaign when resuming an existing one. Use `campaign plan.json` for an explicit plan; campaign rules are frozen on creation.

```sh
node lab/manage.mjs pause
node lab/manage.mjs stop
node lab/manage.mjs resume
node lab/manage.mjs settings '{"workers":1,"runMinutes":30,"autoResume":false}'
node lab/manage.mjs campaign-control CAMPAIGN_ID disable
node lab/manage.mjs campaign-control CAMPAIGN_ID enable
node lab/manage.mjs restart FAILED_EXPERIMENT_ID
node lab/manage.mjs backup
node lab/manage.mjs export lab/runtime/review-export.json
node lab/manage.mjs candidate EXPERIMENT_ID lab/runtime/candidate-review.json
node lab/manage.mjs shutdown
```

Pause/Stop prevent new dispatch and drain current tasks. `cancel` terminates current game experiments, preserving completed pairs. Settings/campaign enable changes require paused and drained work. Quarantined repeated failures require investigation rather than unlimited retries. Shutdown retains incomplete work for recovery. Never delete the database or lock to bypass a live owner.

Foreground alternative: `node lab/launch.mjs` (default data path differs: OS application-data directory). Use `LAB_DATA_DIR` explicitly to avoid ambiguity. Existing Windows PowerShell launcher remains available; see [WINDOWS_SETUP.md](WINDOWS_SETUP.md). Windows has not been executed here.

## Implemented research capability

- Source-pinned A/B/C/D adapters; separate private deck and copied policy observation; independent policy/deck random streams. Every evaluation game fully rescored through the immutable game engine, with no-avoidable-bust enforcement.
- Exact solver retained unchanged: without-replacement expectimax, not hindsight of the shuffled suffix; objective-specific target distance belongs in its key. Per-deck/per-arm memo reset; deterministic work budgets; live wall-clock mode separately labeled.
- Canonical effective model/search hashes, including default-equivalent configurations; build-source fingerprint; frozen comparator, deck-content registry/manifests, independent data roles. Historical overlap remains unknown where original manifests are unavailable.
- Development action probes skip apparently inactive proposals with every-fifth audits. Reduced-budget agreement is not global equivalence. Portfolio has a 20% random proposal floor, under-sampled-family rotation and positive conservative gain/completed-task CPU heuristic. Not a guarantee of useful discovery or exact CPU-share allocation.
- Actual development training: complete replay-checked safe greedy/reference-parent mixture trajectories; independent shuffled remaining-count continuations; future incremental score including terminal Perfect; whole-source-deck holdouts; regularized Givens QR residual fit; scaling folded into raw weights; reproducible model, data and diagnostics. Labels are noisy policy-conditional values, not optimal targets. Full-budget trained-policy screens are separate.
- Bounded training iterations and full-game stage progression; immutable lineage, training artifacts, sampled action diagnostics, evidence-linked backlog, retry/quarantine, single-controller lock, WAL/FULL pair transactions, checked backups and exports.
- Conservative fixed-sample confirmation: global alpha spending, finite attempt allowance, bounded mean/paired Perfect/below-threshold risk checks, no zero-event certainty. **Automatic promotion remains locked**; finite-sample bounds are deliberately too loose for many practical budgets.
- Real HTTP/UI controls, campaign toggle, presets, searchable recent evidence, training status, phase latency, game statistics, exact-memo footprint, process heartbeat/last pair, queue ETA and honest sampled CPU/RSS accounting.

## Evidence and limits

See [UPGRADE_REPORT.md](UPGRADE_REPORT.md), [BENCHMARKS.md](BENCHMARKS.md), [STATISTICAL_VALIDATION.md](STATISTICAL_VALIDATION.md), [RECOVERY_GUIDE.md](RECOVERY_GUIDE.md) and [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). No arbitrary executable candidate uploads, LLM calls, source rewriting, GPU requirement, thermal claim, native release or production deployment path.

Standalone verification (use unique output directories; do not rerun reserved historical finals):

```sh
LAB_VERIFY_DIR=lab/.verify/my-checks node lab/dist/upgrade.mjs checks
LAB_VERIFY_DIR=lab/.verify/my-demo node lab/dist/upgrade.mjs demo
LAB_VERIFY_DIR=lab/.verify/my-scheduler node lab/dist/upgrade.mjs scheduler
LAB_VERIFY_DIR=lab/.verify/my-latency node lab/dist/upgrade.mjs latency
LAB_VERIFY_DIR=lab/.verify/my-scaling node lab/dist/upgrade.mjs scaling
LAB_VERIFY_DIR=lab/.verify/my-faults node lab/dist/upgrade.mjs faults
LAB_VERIFY_DIR=lab/.verify/my-recovery node lab/operations.mjs
LAB_VERIFY_DIR=lab/.verify/my-soak node lab/dist/verify.mjs soak 3600
```

The scheduler verifier labels its three initial summaries as synthetic fixtures; the subsequent fit and full games are real. One-hour/overnight commands are a continuation path, not passed evidence. Do not share confirmation/latency compute with a soak. Closing a browser does not stop an independently launched controller; a sleeping/off computer does no research. Closing a Freebuff-owned preview may kill its server. The Tauri wrapper owns and terminates its own backend; detached launch is a different lifecycle.
