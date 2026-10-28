# Worker 1: predeclared K64 precision experiment

Base: `research/maze-loop-automation` at d57c3bb. Research only; B remains unchanged.

## Hypothesis

For close decisions, increasing the common-random-number, luck-corrected H6 labels from K16 to K64 while retaining B as the continuation and tail model may reduce action-difference noise and yield a better B-prior refit. This addresses variance, not H6 tail bias. An independent K64 reference on held-out source games can expose ranking instability but is itself noisy; neither ranking agreement nor a development game screen proves a score gain.

## Fixed partitions and budget

* Reuse `gen-v4` for the B refit, plus new dataset `gen-worker1-k64`: train seed 6000001, source game indices [400000, 400048), units [0,16), 3 games/unit; validation by source game % 10 == 7. Label futures use rollout seed 6100001 and the existing `deriveSeed` rule. Other generator settings match gen-v4 except K=64. All generated units and completion hashes are retained; never mix configs.
* Independent diagnostic: select the first two H6-labelled decisions in each held-out source game, in source-game/card order, at most eight. Compare each training-style first K16 estimate with K64 on a separate seed stream obtained by XOR salt 742020; same visible counts, paired across actions. Report raw per-action returns and disagreements, not an oracle or a selected-case gain estimate.
* Train exactly one model `maze-worker1-k64`, prior B, lambda 10, beta 1, alpha 0.1, same 103 features and trainer as C; using gen-v4 and the new dataset. Freeze the artifact and SHA-256 before generating or playing development decks.
* Development: validation seed 2000001, index [8630001, 8630033), 32 paired decks, four threads, eight-deck shards. A modest screen, with independent UI-engine replay. Reserve the separate confirmation range [8640001, 8645001) on the same validation stream, 5000 decks; never generate, inspect, or play it unless the fixed candidate passes the screen and an independently checked 5000-deck run is explicitly undertaken. No retuning or repeat of the dev range.
* Cap: 16 generator units, eight diagnostic decisions at K64, one fit, 32 paired development decks and live-path latency on 5 already-consumed `dev-400` games for each engine. Four workers/threads. Bound expected elapsed time to roughly 30 minutes on the named desktop; if exceeded or an integrity check fails, checkpoint and report the limitation, never loosen safety or silently change the range.

## Integrity note before first game

The existing `researchLoop.py` creates a local 32-deck file but passes global stream indices to the benchmark and verifier, which expects local deck indices; this would make replay verification fail (and its shard-directory discovery can also select unrelated directories). The worker-specific runner instead passes the identical explicit generated deck file to the benchmark and uses zero-based indices for both benchmark and verifier; no other directories are placed in the screen root. It retains the same seed, search, paired bootstrap and guardrails. The actual development-range reservation is recorded in `maze/results/worker1/maze-development-ranges.json` before any game.

## Evaluation and stop rule

Use unchanged Optimal-8 node and endgame budgets and `PRODUCTION_SAFETY` on both engines. Report paired score mean and a 10,000-resample percentile bootstrap, P10, score <6000, Perfect rate, avoidable busts, independent replay, and app-path per-move p50/p95/max. Apply `researchLoop.py`'s fixed screen guardrails (positive lower mean CI, zero candidate avoidable busts, P10 no worse than B minus 100, upper low-score difference CI ≤ +0.5 percentage points and lower Perfect difference CI ≥ −1 percentage point). At n=32 this is low power; a failed screen is inconclusive, not evidence of equivalence. A positive screen alone is never promotion evidence. Keep all negative results, hashes, commands and progress checkpoints.
