# Persistent discovery runner

The discovery campaign is a long-lived process that spawns one Node process per
shard. A chat session cannot keep it alive, so an unattended run is supervised
by launchd (macOS) or an equivalent service manager.

## What is supervised

`lab/research/discovery/supervise.ts` owns one output directory:

| Campaign state | Supervisor action |
|---|---|
| no `campaign.json` | start the configured campaign |
| `running` / `initializing` | run or resume; completed pairs are skipped |
| `stopped` | stay loaded and poll; `cli.ts resume` clears the marker and hands back |
| `complete`, `champion`, `budget-exhausted` | exit 0; the service pauses |
| runner exception | retry with exponential backoff (15 s … 5 min) |

Crash safety comes from the campaign, not the supervisor: each shard appends one
JSONL line per completed deck pair, `campaign.json` is written atomically after
every job, and the stop marker is checked between jobs. A SIGKILL loses at most
the pair in flight.

## Limits

`lab/experiments/discovery-continuous-24h.json` declares all four limits:

| Limit | Value | Checked |
|---|---:|---|
| games | 90,000 | before every job, from completed checkpoints |
| search nodes | 22,000,000,000 | before every job, from completed checkpoints |
| wall clock | 24 h | before every job, from `campaign.json` `createdAt` |
| storage | 1 GiB | before every job, recursive size of the output directory |

`heartbeat.json` records the used and allowed values, the current generation,
the best screen, rejected candidates, the stagnation warning and the process
RSS/CPU. `runner.lock` is the live supervisor pid; `runner.json` is its state.

## Install / operate (macOS, no sudo)

```sh
./lab/runner/install-launchd.sh \
  lab/runtime/discovery-continuous-24h \
  lab/experiments/discovery-continuous-24h.json

./lab/runner/status-launchd.sh lab/runtime/discovery-continuous-24h

npx tsx lab/research/discovery/cli.ts stop   --out lab/runtime/discovery-continuous-24h
npx tsx lab/research/discovery/cli.ts resume --out lab/runtime/discovery-continuous-24h
./lab/runner/uninstall-launchd.sh
```

`resume` detects the live supervisor through `runner.lock` and returns
immediately; the supervisor continues within its 15-second poll interval. If no
supervisor is loaded, `resume` runs the campaign in the foreground as usual.

The LaunchAgent uses `RunAtLoad` (starts at login) and
`KeepAlive.SuccessfulExit=false` (restarts after a crash or SIGKILL). An actual
reboot is exercised by the login load; the campaign resumes from checkpoints.
A deliberate `stop` survives a reboot because the stop marker remains on disk.

## Verified 2026-11-09

- The fresh-seed trial (`discovery-continuous-trial`, seed 2111072) is loaded as
  `com.pmoneyonthaweb.decision-lab-discovery`, state `running`.
- A SIGKILL of the supervisor left launchd `last exit code = 137`; launchd
  restarted the job (new pid) and the campaign resumed at the next generation
  with zero duplicate pair records.
- `stop` closed the campaign as `stopped`, left the service loaded and paused,
  and started no new jobs; `resume` handed the campaign back to the live
  supervisor within its poll interval.
- The shell warning `getcwd: Operation not permitted` appears when launchd
  starts in a TCC-protected folder (Downloads). File reads and writes still
  work in this trial; moving the checkout outside Downloads removes it.

## Linux equivalent

Use a systemd user unit with `Restart=on-failure` and `WorkingDirectory=` set to
the checkout; `ExecStart=` the same absolute `node …/tsx …/supervise.ts
--config … --out …` command. `loginctl enable-linger "$USER"` keeps it running
without an interactive login.
