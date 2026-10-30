# Windows 11 setup

## Status

This build was developed/tested on macOS arm64. Native Windows installer, Ryzen 5600X throughput, GPU detection, thermal readings and Windows launch behavior **have not been executed**. Do not label this release Windows-verified. Use the local Node fallback now; run the acceptance verifier on the target PC before trusting unattended campaigns.

## One-command developer launch

Install Node 24.15+ from https://nodejs.org, then in the isolated repository:

```powershell
npm ci
node lab/launch.mjs
```

Open http://127.0.0.1:52152. All assets/engines are local. Once built, `node lab/dist/server.mjs` runs without npm/GitHub/internet. Data: `%LOCALAPPDATA%\52ResearchLab`. To use another disk, set `$env:LAB_DATA_DIR='D:\52ResearchLab'`. Do not put data inside the installation directory if permissions prevent writes.

## Independent background launch

```powershell
powershell -File lab/windows.ps1 -Action Detached
```

Starts an ordinary user-owned Node process with logs in the data directory. It does not require Freebuff or a web browser to stay open. Dashboard Pause/Stop control actual workers. Backend reopening recovers missing pairs; automatic resumption is opt-in in Resources. Default workers=2, RAM=2048MB, CPU target=60%; on the specified 6-core/12-thread 48GB PC, start with 4 workers and measure before increasing. CPU target is a duty-cycle preference, never a guaranteed utilization quota.

Optional Windows sign-in launch (explicit command required; not enabled during development):

```powershell
powershell -File lab/windows.ps1 -Action EnableStartup
powershell -File lab/windows.ps1 -Action DisableStartup
```

Uses current-user Run registry entry only; no administrator permissions or power/sleep changes. Enable autoResume separately if desired. PC sleeping pauses execution; last committed pairs survive.

## Native Tauri build (unverified)

Install Rust stable via rustup, Microsoft C++ Build Tools (Desktop development with C++), and WebView2. Then:

```powershell
powershell -File lab/windows.ps1 -Action BuildDesktop
```

This builds bundled frontend/backend, copies the installed Node executable into the target-triple sidecar path and runs Tauri v2 NSIS build. It installs the user-local cargo tauri CLI if missing. NSIS output should appear under `lab/desktop/target/release/bundle/nsis` after a successful Windows build. No installer success is claimed until actually executed. MSI packaging requires Windows; macOS cross-compilation is not substituted for Windows acceptance.

Official sources: https://v2.tauri.app/start/prerequisites/ · https://v2.tauri.app/develop/sidecar/ · https://v2.tauri.app/distribute/windows-installer/ · https://v2.tauri.app/develop/resources/

## October 30 upgrade CLI (Windows execution still unverified)

For the same workspace-local detached data directory used by the cross-platform management CLI:

```powershell
$env:LAB_DATA_DIR = 'lab/runtime-sol-20261030'
node lab/manage.mjs launch
node lab/manage.mjs preset Balanced
node lab/manage.mjs campaign
node lab/manage.mjs start
node lab/manage.mjs status
node lab/manage.mjs pause
node lab/manage.mjs stop
node lab/manage.mjs backup
node lab/manage.mjs export lab/runtime-sol-20261030/review.json
```

Create a campaign only on first setup, not every resume. On the 48GiB Ryzen host Balanced starts 2 workers, Maximum-throughput up to4 (available parallelism capped); both set a 30-minute session limit and autoResume=false. These are starting limits, not measured Windows optima. The default CLI campaign permits no confirmation and two real training iterations. Runtime works offline after build/install. PowerShell quoting for custom JSON settings differs from Bash; use the dashboard or a campaign JSON file. Existing `windows.ps1 Detached` uses OS application data and is a different data path unless explicitly configured.

## Verify

```powershell
node lab/build.mjs
node lab/dist/upgrade.mjs checks
node lab/operations.mjs
node lab/dist/upgrade.mjs latency
node lab/dist/upgrade.mjs scaling
node lab/dist/verify.mjs acceptance
node lab/dist/verify.mjs benchmark
node lab/dist/verify.mjs soak 3600
```

Reports default under `lab/.verify`; commit only reviewed nonsecret evidence, never runtime databases/customer information. Thermal source may be missing: ACPI zone is not guaranteed CPU-die temperature. No NVIDIA/GPU assumption; no accelerated workload yet implemented.
