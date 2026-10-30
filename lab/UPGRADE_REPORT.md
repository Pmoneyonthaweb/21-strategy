# 52 Research Lab — Sol implementation and research upgrade

**Date:** October 30, 2026. **Status:** materially upgraded local engineering preview; not the entire long-term mission completed. **No validated stronger engine.**

Repository: `Pmoneyonthaweb/21-strategy`; branch `research/52-autonomous-lab`. Recovered head `7ca39f7822d535eeb47d40f58654ae9a6e658b76`. Implementation milestone **`63c20fa98e4d44cb623e22fa1b055d633cbc8ac4`**. Documentation/evidence are committed immediately after this milestone; `git log -- lab` resolves their exact hash without a self-hash in this file. No production merge/deploy. Protected production sources, package manifest/lockfile and historical evidence unchanged. Original October29 report preserved in parent workspace and included in the download bundle.

## Delivered capability

### Correct evaluation and recoverable operation

- Audited existing rules/identities: A Optimal-8/streak-full-v2 production anchor; B maze-lin-v1c reference; C experimental and historically inconclusive; D unconfirmed finalist. Did not turn old smoke tests into strength evidence or touch old windows-v3 final5.
- Policies receive copied visible CompactState and a deck-independent random stream, not private shuffle/seed. Independent unknown-continuation rollouts use remaining multiset counts without replacement. Trusted worker IPC still includes evaluator seed: this is declarative-policy discipline, **not hostile-code sandboxing**.
- Preserved unchanged verified search/exact solver, no-avoidable-bust filter and full independent immutable replay for every evaluated game. Exact solver is chance expectimax, not hindsight of actual future order. Accumulated-score target distance matters for its target utility key; truncated root results are not certified exact.
- Canonical effective model/search identity collapses default-equivalent configurations; includes source/build/rules/evaluator fingerprints. Frozen comparator and candidate checked before dispatch. Changed evaluator work is retained but refused for silent resume.
- Actual deck-content manifests/registry separate roles and reject current-registry overlap. Historical independence remains UNKNOWN where original manifests are unavailable.
- Exclusive local controller lease acquired before database recovery; live/reused PID never stolen; dead local PID serialized reclaim; foreign/corrupt locks fail closed. SQLite WAL/FULL pair transaction, duplicate protection, frozen restart, bounded retries/quarantine, heartbeat/stall/resource states.
- Migration backup before v1→v2; SQLite backup API writes checked temporary DB before replacing rolling backup. Exports include training content/global allowance and frozen evidence. No runtime DBs in commits.

### Actual learning, not renamed perturbation

- Complete replay-checked development trajectories from safe greedy projections of frozen reference/parent models, plus bounded legal exploration. These are **not full production-search trajectories**.
- Independent observation-conditioned shuffled continuations under a frozen safe greedy reference label future incremental score, no discount, including terminal Perfect. Labels are noisy/policy-conditional, not optimal oracle values.
- Whole-source-deck grouped split; explicit policy/feature/deck/state/stream lineage and label variance. Regularized Givens QR residual fit avoids matrix inverse; scaling/intercept fold into raw model weights; constant columns handled; finite/magnitude/shape checks; inference/preprocessing equality verified. No new dependency/framework.
- Saved actual model/data/report; holdout bias/MAE/RMSE and slices; noisy same-continuation action-ranking probes. Parent validation tags removed from new weights.
- Bounded scheduler training iterations (default2); reference remains in mixture; trained candidate enters full-game screening; later parent only from positive development training screens. Playing-strength validation remains separate.

### Useful research scheduling and controls

- Fixed development state probes skip apparently inactive configurations, with every-fifth audit. Reduced-depth agreement is not global equivalence; real false-negative relationship remains unmeasured.
- Portfolio 20% random **proposal** floor, under-sampled family rotation, positive conservative development gain/completed-task CPU heuristic with diminishing-return exploration. Not exact CPU allocation, Bayesian posterior or guaranteed discovery.
- Persistent evidence-linked backlog/proposal records; larger development stage; bounded failure retries/quarantine; continuous queue refill without AI.
- Balanced/Maximum presets, campaign toggle, real settings/start/pause/stop/resume/restart/backup/export/candidate/shutdown endpoints and CLI. UI exposes controller/training/resource/evidence fields, search and filters. New React controls compiled; their HTTP counterparts exercised. No new visual/browser interaction test was requested/performed.
- Real sampled controller+owned-child CPU/RSS, available memory/disk, last completed pair, rough ETA, phase latency and exact memo footprint. CPU units corrected: completed pairs/wall-hour and games/measured CPU-hour. Unsampled exit tails and Windows cooperative-only accounting disclosed. CPU preference/heap limits are not hard OS quotas. Thermal unavailable, not unrelated ACPI treated as certified CPU temperature.

### Defensible non-promotion

Frozen campaign plan, per-campaign0–3 finals, global database-persistent max3, alpha k=`0.05/[k(k+1)]`, no refunds on cancel/restart. Fixed-sample conservative bounded paired-mean lower bound, Perfect non-inferiority lower bound and score<6000 risk upper bound. Exact zero-event binomial bound avoids zero-risk claims. Bootstrap tail-resolution checks for development. Final rules are deliberately too conservative for many practical budgets; no fake powered default.

**Automatic promotion stays locked.** A qualifying final becomes MANUAL_RESEARCH_REVIEW_REQUIRED, never automatically champion/production. Historical overlap, meaningful calibration/power, representative target-machine latency and long-run release checks remain outstanding. The lower-tail confirmatory rule is threshold risk, not a newly implemented P10 confidence interval. No validation or final strength claim arose here; B retained.

## Evidence actually executed

Host: **Apple M1, macOS arm64, 8 logical CPUs, 8GiB RAM, Node v26.9.0**. Windows unavailable. Existing installed dependencies used; no optional installation/API service.

| Check | Executed result |
|---|---|
| Strict lab TypeScript and standalone build | PASS, rerun after final source edits |
| Existing rules/safety/simulator/exact-solver tests | **98 tests / 6 files, 273.24s, exit0** |
| Focused upgrade groups | **8 PASS**: action probes/exploration, canonical declarative validation, observation prefix safety, tiny/tied/resolution/zero-event bounds, 100-trial bounded null sanity, independently derivable QR, lease/frozen allowance/transaction/backup, reproducible grouped training/inference |
| Three distinct real full-game candidate cycles | PASS, two paired decks each, complete replay; demonstration71.24s |
| Process-backed fit→artifact→screen | PASS, 42.01s; three initial history summaries explicitly synthetic, following training and two paired games real |
| Isolated live latency | PASS engineering gate, 3 paired decks, 156 candidate decisions, 5.16s harness |
| 1/2 worker layout repeats | PASS identical traces, four runs total11.44s; measured CPU and wall separate |
| Actual HTTP/security/controller SIGKILL/lease/backup/interrupted-training recovery | Four groups PASS; rerun after provenance repair, approximately20–30s per bounded run; exact duration in evidence |
| Bounded fault injection | PASS: allocation retry/quarantine, scorer-integrity pause, synthetic storage pressure, transactional ENOSPC rollback; no host RAM/disk exhaustion |
| Detached launch | Launcher exited, controller PPID1 remained alive and HTTP-ready; stopped prepared state verified |
| Production preservation / diff hygiene / reviewed source secret-pattern scan | PASS; no protected production diff, no matching key patterns |

Initial conformance log had only a banner, so was not counted as passed. Rerun showed CPU-active long exact-solver tests and completed successfully. Declaration/import compile repairs from interrupted work were retained. Final review caught fingerprint accidentally including runtime/work-ledger data; repaired exclusions and **verified stable across real operations/rebuild**. Policy/scoring unchanged by that repair; affected focused/recovery checks rerun.

Evidence bundle: [sol-upgrade-20261030.json](evidence/sol-upgrade-20261030.json), [conformance log](evidence/sol-conformance-20261030.log), [trained candidate/report](evidence/sol-trained-candidate.json). Detailed private runtime traces/databases remain under ignored `lab/.verify`; do not commit them. Tested build records original dirty head plus source fingerprint honestly. Main numerical demos used fingerprint `93615b6dd01828f21d8dbd65275cb83c56b79770964cc855ffad8e6821c05f9f`; final provenance-only build is **`05e750ea250506325dd66a933df26e7dc8cfc6cd2384b8beb9c8c2386eb3db64`**.

## New measured results (engineering/development only)

### Fresh anchor

Seed2026103001, new indices0/1, current per-deck/per-arm memo reset/full replay: A **7550 / 10100**, B **7800 / 8600**. N2 is a fresh engineering baseline, not a stable estimate of engine strength or a powered B baseline. Never pool historical/current protocols.

### Complete fitted model cycle

`trained-0aa462103566`, dataset hash `0aa462103566eb1cc991fca1c5c80dedc449ec09d1015904b69e84053a280390`. 20 complete trajectories,159 states,16 train source decks/4 holdout source decks,32 holdout states,2 continuation labels/state. Holdout residual mean **-18.60**, MAE**472.90**, RMSE**590.04** versus parent**662.03** on these noisy targets. Numerical weights/holdout diagnostics exactly match pre-optimization implementation.

Three distinct candidates on separate fresh N2 paired datasets: coordinate Δ**0**; 16000-node search Δ**0**; trained Δ**+625**, descriptive bootstrap interval[0,1250], **DEVELOPMENT_WINNER / selection only**, not superiority. Larger development follow-on queued in the demonstration database and left stopped. Separate process-scheduler model `trained-22d112ded573` had Δ+125 on its own N2 screen. These small selected samples cannot rank policies credibly. No completed validation/final; incumbent B unchanged.

Historical C-B5000 mean+24 interval crossing zero remains inconclusive; no new5000-game simulation or old final rerun.

### Profile / speed / live behavior

33.955s profile,27041 self-CPU samples: exact best22.3%, chance18.5%, memoGet17.7%, boardKey11.5%; GC0.45%. Exact expansion/memo work dominates, not UI/SQLite. Verified TypeScript solver preserved; no risky native rewrite or claimed simulator speedup.

Training scratch/model reuse, three repeated same-plan runs: before248.02/209.67/200.47ms; after245.34/199.68/195.30ms. Warm mean about3.7% lower is a tiny noisy host observation, not universal performance improvement.

Fixed two-pair easy scaling workload: 1worker **3.516/3.508s**, 2workers **2.256/2.161s**, identical action hashes. Two workers improve this workload's wall throughput but worsen task CPU efficiency: about3981→3223–3401 games/measured-task CPU-hour. Startup included in wall, excluded from task CPU. Not sustained capacity forecast. Balanced remains1worker M1; Maximum2.

Actual live path (no simulated pondering): candidate p50/p95/p99/max **9.565/49.221/49.283/49.352ms**,156 decisions; zero>150ms; phase breakdown saved; setup separate. Engineering M1 gate only. Untimed simulation endgame pondering can take seconds and is not interactive latency.

## Install / operate independently

From `research-workspace`:

```sh
npm ci
node lab/build.mjs
# Prepared data path; use it consistently on every command.
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs launch
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs status
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs start
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs pause
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs stop
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs resume
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs backup
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs export lab/runtime-sol-20261030/review.json
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs candidate EXPERIMENT_ID lab/runtime-sol-20261030/candidate.json
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs restart FAILED_EXPERIMENT_ID
LAB_DATA_DIR=lab/runtime-sol-20261030 node lab/manage.mjs shutdown
```

On a fresh install without the prepared DB: `node lab/manage.mjs launch`, `preset Balanced`, `campaign`, then `start`. Do not create duplicate campaigns on resume. Windows uses `$env:LAB_DATA_DIR='lab/runtime-sol-20261030'` then plain node commands; see [WINDOWS_SETUP.md](WINDOWS_SETUP.md).

Dashboard **http://127.0.0.1:52152**, also shown in Freebuff Preview. Left **STOPPED**, Balanced1worker/2048MiB/60%preference/lowPower=true/**30min session cap**/autoResume=false. Prepared campaign **548fb531-33fb-4381-aa5d-f9c6aaec99e4**, B/portfolio,32screen/256validation/2048final, practical20, **confirmationLimit0**, trainingIterations2. No final allocated, no unbounded job. Duration cap drains current task, so finishing may exceed cap by its bounded timeout.

Closing browser does not stop a separately detached backend; actual detached survival after launcher exit was verified. Closing Freebuff itself was not used as a destructive test; its owned Preview can terminate a registered server. Independently launch the CLI if needed. Computer sleep/off stops compute; internet disconnect does not. Native wrapper lifecycle differs. Never claim Freebuff-owned background jobs survive its restart.

Backups use consistent SQLite context; restore only under a stopped writer in a new directory. Do not erase original DB/WAL/SHM/locks. Old `lab/runtime` and all previous evidence preserved. See [RECOVERY_GUIDE.md](RECOVERY_GUIDE.md).

## Readiness / incomplete work

| Area | Judgment |
|---|---|
| Supervised local research | **Usable engineering preview**; offline local full cycle implemented |
| Bounded unattended trial | Tested short paths; monitor early runs |
| One-hour / overnight unattended | **Not verified**; no such job passed or left running |
| Automatic local promotion | **LOCKED**, conservative gates not sufficient practical evidence |
| Native Windows/Ryzen | **Unverified**, no new installer/native run |
| Production integration | **Not done / not ready**, no production changes |

Outstanding: statistically practical mean/tail/Perfect coverage/power and historical manifests; broader action-filter auditing; exact CPU/peak-RSS/hard resource enforcement; realistic long-run throughput/observer overhead; structured editable backlog/full evidence pagination/retention; stronger label policies/full-search trajectories; Windows fallback/installer/native lifecycle; one-hour then overnight soak. Optional TD/RL/nonlinear/native/WASM/GPU work was not started as unfinished scaffolding. Unsupported temperature explicitly unavailable.

Next isolated soak (not automatically launched):

```sh
LAB_VERIFY_DIR=lab/.verify/one-hour-UNIQUE node lab/dist/verify.mjs soak 3600
```

Do not co-run latency/confirmation with soak. Review resulting integrity/retries/resources, not just uptime. Then consider overnight on the intended host. Exact frozen experiment/dataset identities and next actions are in [CONTINUATION.md](CONTINUATION.md); persistent application memory is in SQLite/exports/ledger, not chat recollection.
