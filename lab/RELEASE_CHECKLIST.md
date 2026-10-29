# Release checklist — engineering preview, NOT complete Windows release

## Verified

- [x] Authenticated GitHub repository access; all branches fetched into separate research-workspace; original files preserved.
- [x] Branch research/52-autonomous-lab; production sources/configs unmodified.
- [x] Source engine/model identities, historical findings and incomplete final5 identified.
- [x] 66 existing scoring/state/safety/simulator conformance tests passed.
- [x] TypeScript strict check and standalone backend/worker/React build.
- [x] Real baseline and candidate deterministic paired replay, independent immutable scoring/safety checks.
- [x] Seeded proposal methods, automatic queue refill and next experiment execution.
- [x] Paired bootstrap inference; weaker synthetic candidate rejected; inconclusive never promoted.
- [x] SQLite persistence/integrity, duplicate rejection, backup/export.
- [x] Actual backend SIGKILL/restart and worker failure/restart evidence.
- [x] Browser dashboard Start/Pause/Resume/Stop and saved worker settings exercised through actual controls.
- [x] Loopback HTTP assets/types, foreign-Origin rejection, JSON-only mutations, invalid settings rejection.
- [x] Configurable worker/heap/disk/CPU controls, with measured limitations disclosed.
- [x] Tiny A/B/C/D baseline measurements saved, no strength or speedup claim.
- [x] Archived 5000-game paired scores independently recalculated; C-B remains inconclusive.
- [x] Configurable soak harness; 30-second smoke soak completed (not days/weeks).
- [x] Tauri native Rust cargo check on macOS after bundling Node sidecar resources and icon; Windows not tested.

## Blocking full success definition

- [ ] Run and package on actual Windows 11/Ryzen PC; validate installer, independent launch, startup/resume and native controls.
- [ ] Full requested Windows resource verification, GPU detection, supported real CPU temperature sensor.
- [ ] Representative live-path p50/p95/p99/max checks and decision-budget implementation verification for every algorithm/model.
- [ ] Exact historical 1000/5000 benchmark simulation reruns in historical memo/worker layout.
- [ ] Independent tail/Perfect uncertainty gates, alpha/resample-resolution safeguard, complete historical deck overlap check. Automatic champion assignment LOCKED until done.
- [ ] Training-data generation/value retraining/TD or offline RL comparison; true Bayesian optimizer or explicitly rename kernel surrogate.
- [ ] Optional local AI assistant with bounded summaries only; no unrestricted generated code execution.
- [ ] Objective-specific campaign behavior, structured editable research backlog, full experiment filter set.
- [ ] Profiling/worker scaling/storage throughput and measured optimization, long unattended soak.
- [ ] Real disk-full/OOM/thermal/stalled-worker recovery injection, OS reboot/power loss.
- [ ] Tauri graceful shutdown signal/exit handling verified on Windows; native wrapper currently kills its owned backend and relies on WAL recovery.

No production deployment/merge is authorized by this work. User authorized research-branch commits and push only. Do not claim release completion from cargo check, HTTP 200, tiny samples or statistical unit tests.
