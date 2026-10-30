# Development progress

## 2026-10-30 recovery / active critical path

Checkout recovered at `7ca39f7822d535eeb47d40f58654ae9a6e658b76`, branch `research/52-autonomous-lab`. Interrupted changes are present in `lab/`; production sources remain read-only. Host: Apple M1 / 8 GiB / macOS arm64, Node v26.9.0. No former process is assumed alive.

1. **Correctness/recovery:** finish frozen-plan and latency isolation checks; retain conservative confirmation/manual lock and all old evidence. Existing saved upgrade checks and three two-deck candidate cycles are engineering evidence, not a strength claim. Conformance log contains only a startup banner and is **not a pass**.
2. **Measured useful throughput:** saved CPU profile is `lab/.verify/upgrade/CPU.20261030.075523.1862.0.001.cpuprofile`; inspect hot paths before choosing an optimization. Keep exact solver semantics unchanged. Measure repeatable before/after and worker layouts.
3. **Actual learning:** audit existing residual QR trainer, group holdouts and independent continuation labels; test process-backed artifact-to-screen cycle and interrupted training.
4. **Operations/evidence:** complete resource/CPU accounting, standalone commands, bounded HTTP-control/recovery demonstration; update launch/readiness and downloadable report. No unlimited job, production merge or deployment.

Verification commands (new output directories; never overwrite old final evidence):

```sh
./node_modules/.bin/tsc --noEmit -p lab/tsconfig.json
node lab/build.mjs
LAB_VERIFY_DIR=lab/.verify/<unique-run> node lab/dist/upgrade.mjs checks
LAB_VERIFY_DIR=lab/.verify/<unique-run> node lab/dist/upgrade.mjs scheduler
./node_modules/.bin/vitest run src/tests/compactGame.test.ts src/tests/scoring.test.ts src/tests/gameEngine.test.ts src/tests/phase14Safety.test.ts src/tests/simulator.test.ts
```

Outstanding blockers: full OS process-tree CPU (current partial task measure excludes lost work); non-isolated latency workers; incomplete settings/confirmation-plan freeze; no progressive long soak; Windows unavailable; automatic promotion remains locked. Archived October 29 report stays available in the parent workspace as `52-Research-Lab-Results.md`.

## October 30 milestone outcome (supersedes historical snapshot below)

Implemented and tested actual grouped residual-QR training, source-fingerprinted frozen evaluation, global/campaign confirmation allowance, conservative finite-sample guards, single-owner recovery, development action probes/audits, bounded portfolio scheduling, process CPU/RSS evidence, standalone commands/presets and evidence-linked UI. 98 conformance tests passed; eight focused groups; three real candidate cycles; process training/screen; isolated live latency; repeated 1/2-worker deterministic layouts; actual crash/lease/interrupted-training/backup tests. See UPGRADE_REPORT.md and evidence/sol-upgrade-20261030.json.

Current readiness: supervised engineering research, not verified one-hour/overnight unattended, automatic promotion locked, Windows/native/production not ready. Prepared campaign is STOPPED and confirmation-disabled; exact identity/launch in CONTINUATION.md. No superiority or universal speedup claimed. Earlier sections below describe the original October 29 milestone, not missing features after this upgrade.

## Historical October 29: finished and verified here

Repository isolation/audit; core local process-backed scheduler; source-backed A/B/C/D adapters; deterministic replay and scoring/safety checks; seeded proposals; SQLite WAL/checkpoint/recovery/export/backup; fixed-sample paired statistics and heldout dataset lifecycle; working browser controls/settings; Windows launch/build scripts; Tauri code compile-checked on macOS; measured tiny baseline/reanalysis/acceptance/recovery/30s-soak artifacts.

The running local dashboard is a real engine interface, not a fake demo. Backend remains functional without Freebuff/browser/AI when independently launched. No production file changed. All additions under lab/. Original downloaded project is untouched. Companion clone branch research/52-autonomous-lab.

## Historical October 29 incomplete list (superseded by RELEASE_CHECKLIST.md)

Actual Windows installation/execution and native UI control acceptance; GPU detection/acceleration; reliable CPU thermal provider; hard RAM/CPU enforcement; representative per-candidate live benchmarks; full historical benchmark reruns; uncertainty-aware Perfect/tail final gates and extreme-alpha handling; exact deck overlap against all historical manifests; supervised retraining/RL; optional AI; objective-specific optimization; complete campaign/backlog UI/filter coverage; scaling/profiling/measured speed improvements; days/weeks soak and real OOM/disk-full/reboot injection.

Automatic final champion assignment is LOCKED: passing current final metrics yields manual research review required, never falsely validated champion. Production has no mutation/deployment path. This intentionally prevents weaker incomplete statistical safeguards from promoting a policy.

## Checks / evidence

- 66 existing conformance tests pass (five relevant files).
- Strict lab TypeScript + bundled backend/worker/dashboard build pass.
- 11 acceptance groups pass, real games and autonomous continuation included; final edits rerun.
- Three actual process-failure/restart checks pass.
- 30s soak completed, SQLite integrity ok.
- Real browser start/pause/resume/graceful stop/settings checked; console empty at time of check.
- Tauri cargo check passes macOS; not a Windows installer/launch test.
- Archived C-B mean/uncertainty recomputed; +24, CI crosses zero.
- Source/secret pattern review and exact production-diff check completed before commits.

See WORK_LEDGER.json for reproducible commands, current phase and next task. All documents are scoped inside lab/ so the historical root README and research records remain intact.
