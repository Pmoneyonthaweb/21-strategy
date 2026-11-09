# Discovery lab — unattended research readiness report

Date: 2026-11-09 (UTC)

Verdict: **ready for unattended operation on this machine.** The continuous
configuration has generated new generations beyond the three-generation soak,
the full validation → confirmation → champion-artifact → pause path passes a
deterministic fixture with the real statistical gates, and a fresh-seed
24-hour trial is running under launchd with crash recovery enabled.

Repository: `Pmoneyonthaweb/21-strategy`, branch `research/decision-lab`.
Code commit for this report: `bcf797c` (the preceding discovery work is
`b8cbe41`). Both are pushed to `origin/research/decision-lab`.

Host: macOS 27.0.1, 8 cores, 8 GB RAM, Node v26.9.0.

## 1. Commit and push — EXECUTED

- `b8cbe41` — discovery campaign, reconciliation, setup × streak × Hold
  evidence, soak/budget artifacts.
- `bcf797c` — continuous budgets, heartbeat/progress, launchd supervisor,
  deterministic acceptance fixture, 8-generation verification evidence.
- `git push origin research/decision-lab` succeeded; the branch is new on the
  remote (no pull request opened).

## 2. Continuous configuration beyond three generations — EXECUTED

Run: `lab/evidence/discovery-continuous-v1`, using the actual
`lab/experiments/discovery-continuous-24h.json` config, seed 2111071.

| Measurement | Result |
|---|---|
| Generations completed | **8** (soak was 3) |
| Candidates screened | 16 |
| Candidates validated | 1 |
| Candidates confirmed | 0 |
| Games | 296 |
| Search nodes | 69,956,967 of 22,000,000,000 |
| Player time | 447 s |
| Storage | 1.3 MB of 1 GiB |
| Wall clock | 0.12 h of 24 h |
| Final state | `stopped` by the normal stop command |

The search moved from negative screens to the first positive one:
generation 4 `d13-g4-lane-swap` screened **+18.75** (95% CI 0.0…56.25). The
campaign opened validation on the disjoint role, where the same candidate
returned **0.0 (0.0…0.0)**. Validation failed, the candidate was retired, and
the continuous campaign kept generating through generation 8. This is a real
rejected candidate, not a fixture: the screen was not promoted.

The 8-generation evidence includes `heartbeat.json` with both limits and usage,
`campaign.json`, every shard checkpoint, `REPORT.md`, and the frozen `STOP`
marker. The run confirms that `maxGenerations` continues past 3, that resource
limits are recorded per job, and that a failed validation does not stop a
continuous campaign.

## 3. Acceptance fixture — EXECUTED

Command:

```sh
npx vitest run src/tests/discoveryAcceptance.test.ts
```

Result: **5/5 passed**. The fixture injects only the diagnosis and job runner;
the campaign state machine, `paired()` bootstrap, guardrails and gates are the
production code.

| Case | Assertion |
|---|---|
| Champion path | 2 screens → validation (+70, alpha 0.025 = 0.05/2) → confirmation (+65) → `champion.json` → status `champion`; a second run starts no jobs and spends nothing |
| Frozen gate | confirmation +10 (< +25) produces status `complete`, no champion, no artifact |
| Wall-clock limit | stops before the first job with `stopReason` containing `wall-clock budget` |
| Storage limit | stops before the first job with `stopReason` containing `storage budget` |
| Stagnation | two continuous non-improving generations with `stagnationWindow: 1` record a progress warning |

The fixture does not weaken any threshold: validation still requires mean ≥ +25,
95% CI above zero, P10 loss within the configured guardrail and below-6,000
increase within the configured guardrail; confirmation still requires mean ≥ +25
and a 95% interval above zero.

## 4. Persistent runner — EXECUTED on this Mac

LaunchAgent:

- Label: `com.pmoneyonthaweb.decision-lab-discovery`
- Plist: `~/Library/LaunchAgents/com.pmoneyonthaweb.decision-lab-discovery.plist`
- Domain: `gui/501` (per-user; no sudo)
- `RunAtLoad` = true, `KeepAlive.SuccessfulExit` = false, `ThrottleInterval` = 30 s
- Program: `/bin/sh -c 'unset NODE_OPTIONS; exec node …/tsx …/supervise.ts --config … --out …'`
- Logs: `lab/runtime/discovery-trial-24h/logs/launchd.{out,err}.log`

Crash recovery was tested by `kill -9` on the supervisor:

| Observation | Value |
|---|---|
| launchd `runs` | 3 |
| launchd `last exit code` | 137 (SIGKILL) |
| New service pid | 4071 |
| New supervisor pid | 4072 |
| Campaign result | resumed at the next generation; pair records stayed unique |

Reboot recovery is configured through `RunAtLoad`; a physical reboot was **not**
performed, so this is configuration plus login-load behavior, not a completed
reboot test. The LaunchAgent needs a logged-in user session (normal for a
desktop). A Linux systemd equivalent is documented in `lab/runner/README.md`.

## 5. 24-hour trial — STARTED and RUNNING

Fresh seed 2111072 (not the verification seed), so it explores new genomes.

| Field | Value |
|---|---|
| Config | `lab/experiments/discovery-continuous-trial.json` |
| Output | `lab/runtime/discovery-trial-24h` |
| Started | 2026-11-09T02:45:08.034Z |
| Service state | `running` (launchd) |
| Service pid / supervisor pid | 4071 / 4072 |
| Generations at snapshot | 4 / 2400 |
| Games | 112 of 90,000 |
| Search nodes | 26,221,657 of 22,000,000,000 |
| Player time | 369 s |
| Storage | 828 KB (heartbeat 0.6 MB) of 1 GiB |
| Wall clock | 0.08 h of 24 h |
| Best screen | `d13-g4-lane-swap` **+18.75** (95% CI 0.0…56.25), generation 4 |
| Validated / confirmed | 0 / 0 |
| Champion | none |
| Pair records | 58, duplicates 0 |
| Progress | best screen before generation 4 was −18.75; stagnant 0; no-positive generations 3; duplicate genomes rejected 3; families setup 3, hold 3 |

Rejected screens so far: `d01-g1-setup-completion` −125.0, `d02-g1-hold-reset`
−593.8, `d05-g2-tighten` −206.3, `d06-g2-lane-swap` −806.3,
`d10-g3-lane-swap` −18.8, `d11-g3-interaction` −212.5. The generation-4 screen
+18.75 and its sibling are still pending selection at this snapshot.

Snapshot taken 2026-11-09T02:49:55Z. The trial continues after this report; the
counters above are a point-in-time record, not the final 24-hour result.

## 6. Normal commands — EXECUTED

On the operational-test campaign (`lab/runtime/discovery-continuous-24h`):

- `status` printed generations, spend, limits, storage, wall clock, best screen
  and progress.
- `stop` moved the campaign to `stopped`, left the service loaded and paused,
  started no new jobs, and left **0 duplicate pair records**.
- `resume` detected the live supervisor through `runner.lock`, returned
  immediately, and the supervisor continued (status `running`, new heartbeat).
- A separate `kill -9` test (section 4) recovered through launchd.

Commands for the live trial:

```sh
npx tsx lab/research/discovery/cli.ts status --out lab/runtime/discovery-trial-24h
npx tsx lab/research/discovery/cli.ts stop   --out lab/runtime/discovery-trial-24h
npx tsx lab/research/discovery/cli.ts resume --out lab/runtime/discovery-trial-24h
./lab/runner/status-launchd.sh lab/runtime/discovery-trial-24h
```

## 7. Equivalent candidates and no-progress reporting — EXECUTED

`progress` now records the best screen, last improvement generation, stagnant
generations, no-positive generations, duplicate genomes rejected by mutation,
and generated family counts. It is written to `campaign.json`,
`heartbeat.json`, `status` and `REPORT.md`. After `stagnationWindow` (12 in the
continuous configs) the campaign emits `PROGRESS WARNING … expand strategy
families` while continuing to run; it does not silently stop.

The 8-generation verification recorded 11 duplicate genomes rejected and
3 stagnant generations before it was stopped, below the 12-generation warning
threshold. The trial snapshot records 3 duplicates and 0 stagnant generations.
The warning path itself is exercised by the fixture with window 1. If the trial
reaches 12 generations without a new best or without a positive screen, the
warning will appear in `status`/`REPORT.md` and should trigger a strategy-family
expansion rather than a threshold change.

## 8. Champion status

No real candidate has passed independent confirmation in this cycle. The only
champion artifact produced is in the deterministic fixture, which exists to
prove the path and does not change any engine. A stronger engine still requires
a separate candidate that passes the real validation and confirmation gates;
screening and the fixture are not substitutes.

## Limitations

- The 24-hour trial had run ~5 minutes at the snapshot; it was not observed for
  the full 24 hours in this session. Launchd keeps it running.
- A physical reboot was not performed. `RunAtLoad` is configured; login-load
  and crash restart were verified.
- The launchd service prints `getcwd: Operation not permitted` because the
  checkout is under `~/Downloads`, a TCC-protected folder. Reads, writes and
  shard execution succeed in this trial; moving the checkout outside Downloads
  removes the warning.
- A logged-in user session is required for a LaunchAgent. A LaunchDaemon would
  need administrator approval and is not installed.
- Resource figures are point-in-time samples; the heartbeat is authoritative
  for campaign spend.
