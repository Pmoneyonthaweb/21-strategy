# 52 Research Lab

An isolated local companion to 21 Strategy. **Engineering preview, not a completed Windows release.** It reuses the existing Triumph/Hold rules, simulator and search engine without changing any production source files. Research runs without Freebuff, GitHub, internet, AI APIs or an LLM once dependencies/build assets are installed.

## Launch

Requires Node **24.15+** (built-in SQLite) and the repository's npm dependencies. From the repository root:

```sh
npm ci
node lab/launch.mjs
```

Open http://127.0.0.1:52152. Click **Start**, or create a campaign and configure resources first. The Node process owns research; closing a browser/Freebuff does not stop it if launched independently. Keep the terminal running, or use the Windows detached launcher. Pause/Stop finish in-flight paired games. Closing the backend preserves committed pairs; reopening can resume missing pairs. Runtime data defaults to `%LOCALAPPDATA%\52ResearchLab` on Windows; set `LAB_DATA_DIR` to override.

```sh
node lab/build.mjs
node lab/dist/server.mjs
node lab/dist/verify.mjs acceptance
node lab/dist/verify.mjs benchmark
node lab/dist/verify.mjs historical
node lab/dist/verify.mjs soak 3600
```

`LAB_VERIFY_DIR` overrides the verification output directory (default `lab/.verify`). Builds are bundled JavaScript with no Node module installation needed at runtime, provided Node itself is available.

## Real implemented core

- Frozen A/B/C/D model adapters, deterministic paired decks, per-arm/per-deck solver resets, independent immutable UI-engine replay of every game.
- SQLite WAL/FULL transactions, schema migration, per-pair checkpoints, uniqueness constraints, backups, exports, interrupted-job recovery.
- Autonomous queue refill; random, kernel-surrogate model-based, evolutionary, coordinate, search-configuration and weight-perturbation proposals.
- Fixed-sample paired bootstrap intervals, inconclusive classification, validation and one-use final partitions; conservative candidate gates and research rollback. Automatic champion assignment is locked pending complete uncertainty-aware tail/Perfect and Windows live checks.
- Child-process workers, low priority, configured worker cap/heap caps, sampled memory/disk safety pause, best-effort CPU duty cycle, optional Windows ACPI thermal zone.
- Local React dashboard with real HTTP controls, campaign creation, settings, logs, results and distributions.

## Not complete / not claimed

Native Windows Tauri installer and Windows execution are unverified (Tauri Rust cargo check passes on macOS). This session runs on macOS, not the specified Ryzen Windows PC. No new strategy improvement has been established. Long historical benchmark simulations are not fully rerun; archived final4 statistics are independently recalculated. Kernel surrogate is not Optuna/GP Bayesian optimization. Weight perturbation is not retraining. TD/RL, optional local AI, GPU acceleration/detection and objective-specific optimizers are unfinished. No untrusted-code execution is enabled. No speedup is claimed. See the release checklist and evidence for exact executed checks.

Production source/config/model registries are untouched. New research models live under `lab/models`; the new branch is `research/52-autonomous-lab`. Original downloaded files outside `research-workspace` were not edited.
