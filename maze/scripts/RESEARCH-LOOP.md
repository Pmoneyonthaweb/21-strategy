# Resumable maze development loop

This is a development runner, not an automatic engine updater. It is intended to remove repeated manual deck generation, shard recovery, independent replay verification, and score aggregation while keeping B (`maze-lin-v1c`) unchanged.

From the repo root, with dependencies installed (`npm ci`, Python `numpy`):

```bash
python maze/scripts/researchLoop.py --candidate 'optimal@m=maze-lin-v2a' --start 8620010 --games 100 --shard 50 --threads 4 --out maze/results/loop/c-vs-b-100
```

It reserves the half-open index range in `maze/results/loop/maze-development-ranges.json`, records immutable settings in `manifest.json`, generates and hashes the shuffled deck ranks, runs B and the candidate on each paired shard with full 8,000-node search and exact 12-card endgame, resumes completed shards, replays all moves through the app game engine, checks scores, and writes `summary.json` and `verified.csv`. Re-running the same command skips finished shards. A changed command or overlapping new range is rejected. Save the ledger, manifest, report, and raw shards in the research branch so a future session does not accidentally reuse decks.

The starting range is deliberately restricted to development seed 2,000,001 and index 8,620,001 or above; `final5` is reserved. `screenPass` is a conservative screen (positive lower 95% bootstrap bound, no avoidable busts, P10 within 100, low-score rate CI upper ≤ +0.5 percentage points, Perfect CI lower ≥ −1 percentage point). Passing it does not authorize a live change. Freeze a promising model, predeclare a fresh independent confirmation, check live latency, then review deployment separately. A failed or inconclusive screen is still recorded.

Verified smoke run: two paired decks, two one-deck shards, zero independent replay problems; rerun skipped both shards. Its +125-point mean is meaningless at n=2 and must never be used as evidence of an improvement. The local smoke used research-only `maze-c-early` registration, which is not part of the source branch.

Caveats: `maze-development-ranges.json` is a per-parent ledger; use a shared committed results parent across iterations, not separate temporary roots. The runner refuses changes to a frozen output manifest, but it does not verify a git commit of the candidate or prevent two concurrent invocations from reserving the same range. Run one reservation at a time and record model file hash before a serious test. Uniform shuffle and untimed simulation remain the benchmark assumptions.
