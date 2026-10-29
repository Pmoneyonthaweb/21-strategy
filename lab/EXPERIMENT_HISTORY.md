# Experiment history

## Source audit (not new simulations)

Read main history, remote branch heads, engine and model contracts, maze identities/baseline/rules/handoff, windows-v3 plan/runbook/report, final4 paired CSV, latest independent-close result. Did NOT read partial final5 outcome files; 18 of 80 shards recorded, acceptance unresolved. No historical seeds/acceptance plan altered.

## New measured engineering runs

- Existing conformance: 66/66 tests passed.
- Historical reanalysis: 5000 archived paired C-B scores, +24.0, lab bootstrap CI [-2.211,+49.670], inconclusive. Not a new simulation.
- Deterministic A/B/C/D smoke: two decks each, seed520260029 indices0,1. A9450/7400, B9450/8600, C9450/9400, D9450/9400. Independent replay/safety agreement. N=2 is not strength evidence.
- Acceptance: real source-backed baseline/candidate repeat, frozen datasets, persistence, duplicate safety, automatic continuation, pause/resume/stop, backups/exports. Details and actual screening scores/intervals in evidence/acceptance.json. No validated improvement; small engineering runs labelled INCONCLUSIVE or selection evidence.
- UI operations: actual React browser Start/Pause/Resume/Stop, worker setting2→1 saved; seven pairs (14 games) checkpointed before stop. evidence/dashboard-controls.json.
- Recovery: actual controller SIGKILL/restart preserved one committed pair; worker failure recorded, explicit restart retained dataset/progress. evidence/reliability.json.
- Soak: 30s configurable smoke run plus drain, database integrity ok. Not long-duration reliability evidence.

## Failed checks and repairs

- Native esbuild filesystem build hung without explicit absWorkingDir in this environment; fixed builder working directory/tsconfig configuration. No package/lockfile alteration.
- Initial acceptance resource pause under macOS low free-page count; fixed guard to use process.availableMemory (available including reclaimable memory), not os.freemem. Resource safety not disabled.
- A adapter initially rejected untagged historical model; pinned A source hash and allowed only known frozen A without tag, all research models still require correct rules version.
- Identified repository shared endgame memo: explicitly clear every arm/deck; deterministic repeat retained. Historical layout differences documented.
- Initial Tauri cargo check lacked sidecar then icon; supplied generated assets and correct host sidecar, final macOS cargo check passes. Windows build not attempted/claimed.
- Secret pattern scan first attempted rg unavailable; Python scan executed successfully with no matches. Runtime databases and local binaries ignored.

No automatic production deployment, no strategy superiority claim, no speedup claim. More research is required; automatic champion assignment stays locked pending complete final safeguards.
