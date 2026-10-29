# Benchmarks

## Measured engineering baseline, not strength evidence

Host **Apple M1 macOS arm64**, 8 logical CPUs, 8GiB RAM, Node v26.9.0. NOT Ryzen/Windows. Two games per engine, seed **520260029**, indices 0,1. Shared machine with dashboard work/other programs, so timings are noisy; no controlled speedup claim. Each game independently replay-verified with zero avoidable busts.

| Engine | Scores on deck 0 / 1 | Total wall time (2 games) | games/sec | games/CPU-hour |
|---|---|---:|---:|---:|
| A Optimal-8 | 9450 / 7400 | 14.151s | 0.1413 | 512.9 |
| B maze-lin-v1c | 9450 / 8600 | 13.835s | 0.1446 | 524.4 |
| C maze-lin-v2a | 9450 / 9400 | 12.922s | 0.1548 | 562.8 |
| D maze-lin-v3b | 9450 / 9400 | 11.634s | 0.1719 | 627.8 |

Only 2 decks: **no inference about superiority**. Raw decisions, latency samples, seed/hash/model identities, source rules and traces in evidence/baseline-smoke.json. Peak verifier RSS recorded ~102MiB. Untimed simulator decision times include simulated between-card pondering, up to ~5.8s in this probe; they must NOT be presented as live input latency. Historical live contract is p95 ≤78ms / max≤150ms; a separate real live-path gate is implemented but a representative Windows verification is still pending.

## Historical independent reanalysis

Source 5000-deck UI-resimulation CSV at windows-v3 fffa41b: C-B +24.0, SD935.768, SE13.234; this lab's deterministic bootstrap CI [-2.211,+49.670], **INCONCLUSIVE**. Historical reported CI [-1.84025,+50.2005]. Different RNG stream explains modest endpoint differences. This reproduces the paired mean and uncertainty conclusion, **not a new 5000-deck simulation**. Historical reference 1000-game scores are not claimed independently rerun.

## Performance investigation / remaining work

Existing source profiler identifies endgame memo probing as memory-bound; reused exact reductions remain research knobs. New throughput probe shows untimed pondering dominates extreme decision durations. No simulator rewrite or unmeasured optimization was performed. Per-deck memo reset trades historical cross-game reuse for determinism independent of scheduling. A controlled before/after measurement is required before claiming its performance effect.

Worker scaling, average simulation latency by batch, storage bandwidth, process-wide peak memory, p50/p95/p99 live latency across representative states, GPU detection and Ryzen desktop profiling remain outstanding. Current UI throughput is measured over backend session wall time (includes pauses/idle time), not a guaranteed sustained rate. Resource samples disclose limitations. Soak duration and executed reliability tests are in evidence, not inferred from uptime claims.
