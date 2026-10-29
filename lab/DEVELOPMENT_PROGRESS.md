# Development progress

## Finished and verified here

Repository isolation/audit; core local process-backed scheduler; source-backed A/B/C/D adapters; deterministic replay and scoring/safety checks; seeded proposals; SQLite WAL/checkpoint/recovery/export/backup; fixed-sample paired statistics and heldout dataset lifecycle; working browser controls/settings; Windows launch/build scripts; Tauri code compile-checked on macOS; measured tiny baseline/reanalysis/acceptance/recovery/30s-soak artifacts.

The running local dashboard is a real engine interface, not a fake demo. Backend remains functional without Freebuff/browser/AI when independently launched. No production file changed. All additions under lab/. Original downloaded project is untouched. Companion clone branch research/52-autonomous-lab.

## Incomplete (do not claim complete release)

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
