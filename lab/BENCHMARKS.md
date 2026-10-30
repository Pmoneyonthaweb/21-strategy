# Benchmarks / engineering evidence

## October 30 actual host

Apple M1, macOS arm64, 8 logical CPUs, 8 GiB RAM, Node v26.9.0. No Windows/Ryzen execution. New curated evidence: [sol-upgrade-20261030.json](evidence/sol-upgrade-20261030.json); conformance: [sol-conformance-20261030.log](evidence/sol-conformance-20261030.log). All sample results below are **engineering/development only**, not validated strength.

## Profile and optimization decision

Saved 33.955-second CPU profile: 27,041 samples. Largest self-sample functions: exact solver best 6026 (22.3%), chance 4991 (18.5%), memoGet 4795 (17.7%), boardKey 3104 (11.5%), place 1829 (6.8%), hash 1636 (6.1%); feature extraction 1336 (4.9%), chain statistics 1053 (3.9%), GC 121 (0.45%). Bundled function names came from `lab/.verify/upgrade/CPU.20261030.075523.1862.0.001.cpuprofile`. These are sampled self CPU shares, not wall-clock component timers. React/SQLite/model loading were not the dominant measured evaluation cost. No risky unverified exact-solver rewrite was made.

Low-risk training scratch/model reuse: same 20-trajectory, two-rollout plan repeated three times before/after. Before wall ms: 248.02 cold / 209.67 / 200.47; after: 245.34 cold / 199.68 / 195.30. Warm average 205.07→197.49 ms (~3.7% lower) is a tiny noisy local observation, **not a universal speedup**. CPU user+system measured directly; startup/JIT differ. Source fingerprint changed between builds, so candidate identity hashes differ intentionally; numerical training/holdout output remained consistent. No simulator algorithm speedup is claimed. Proposal probes avoid some apparently inactive full screens, but false-negative/full-budget relationship still needs meaningful audit evidence.

## Repeated worker scaling (fixed workload)

Seed 2026103002, indices 0,1; two pairs / four games per run; both arms B; same deterministic node budget; complete replay; startup included in wall. Two repeats per layout, no competing lab job. Both layouts produced identical action/score trace hash `d3615d665eb99cd24cbe6507b303b78ff783690ea19a871f2d20f7e3265e0263`.

| Workers | Repeat | Wall seconds | Completed task CPU seconds | Pairs / wall hour | Games / measured task CPU-hour |
|---|---:|---:|---:|---:|---:|
| 1 | 1 | 3.516 | 3.617 | 2047.7 | 3980.9 |
| 1 | 2 | 3.508 | 3.617 | 2052.4 | 3981.0 |
| 2 | 1 | 2.256 | 4.467 | 3191.1 | 3223.4 |
| 2 | 2 | 2.161 | 4.235 | 3331.2 | 3400.6 |

Two workers improved wall throughput on this **small easy workload**, at worse CPU efficiency. Not a universal 1.6× speedup or a sustained capacity forecast; harder endgames dominate other decks. Balanced stays one M1 worker to preserve interactive headroom. Completed-task CPU excludes fork startup and lost tasks; never multiply wall time by worker count. Runtime status adds controller exact CPU and cumulative cooperative/POSIX child samples including startup/in-flight work, with unsampled exit-tail gaps disclosed. No exact all-platform process-tree accounting claim.

## Fresh A/B anchor under current evaluator

New development seed **2026103001**, two decks, explicit per-arm/per-deck memo reset and independent replay:

| Index | A Optimal-8 score | B maze-lin-v1c score | A wall s | B wall s |
|---|---:|---:|---:|---:|
| 0 | 7550 | 7800 | 3.511 | 3.454 |
| 1 | 10100 | 8600 | 0.940 | 0.605 |

This is a fresh **two-deck engineering baseline**, not a stable estimate of B's mean or A/B strength. Do not pool with historical results. New three-candidate demo: coordinate mean Δ0; 16000-node search mean Δ0; trained candidate mean Δ+625 on its **own two paired development decks**, descriptive interval [0,1250], classified DEVELOPMENT_WINNER / selection only. Different candidate datasets are not directly rank-comparable. No validation/final completed; B retained.

## Real model training

20 complete development trajectories, 159 sampled states; 16 train-source decks / 4 holdout-source decks; 32 holdout states; two independent continuations/state. Model `trained-0aa462103566`, full dataset hash `0aa462103566eb1cc991fca1c5c80dedc449ec09d1015904b69e84053a280390`. Holdout residual mean -18.60, MAE472.90, RMSE590.04 versus parent662.03 on the same noisy targets. This is development prediction diagnostics, not a proof of stronger play. The process-backed scheduler demonstration fit another distinct artifact and screened two real paired decks (+125 point estimate); initial scheduler history explicitly used three synthetic summaries.

## Actual interactive latency, separately measured

Three fresh paired **latency-development** decks, trained candidate, isolated single active worker even with configured workers=2. 156 candidate decisions, no simulated between-card pondering. Final run: p50 **9.565 ms**, p95 **49.221**, p99 **49.283**, max **49.352**; zero >150 ms. Early/middle/late p95:49.269/48.750/36.617 ms. Cold model/setup time reported separately in evidence; no OS-wide hard real-time guarantee. One small M1 probe passes configured engineering gate; Windows and broad per-candidate eligibility remain unverified. Offline simulator pondering can take seconds and must not be labeled live latency.

## Historical report retained, not pooled

October 29 original two-deck smoke seed520260029: A9450/7400, B9450/8600, C9450/9400, D9450/9400. Earlier timing and full traces remain in baseline-smoke evidence and the original work report. Archived 5000-deck C-B mean+24, interval crossing zero, remains **INCONCLUSIVE**. No old final dataset or complete historical 5000-game simulation rerun was used for this upgrade.

## Remaining measurements

Representative broader throughput/latency distributions, component-specific IPC/DB/dashboard polling overhead, hard process-tree resource peaks, CPU temperature, Windows scaling, and one-hour/overnight soak. No one-hour/overnight job passed or was left running. Fixed memo footprint is measured (32MiB); auxiliary cache/hit/eviction telemetry is incomplete.
