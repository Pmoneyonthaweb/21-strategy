# Experimental C: mean-score research, 2026-11-17

This experiment targets the original Triumph single-deck engine C, `optimal@m=maze-lin-v2a`, with a requested mean of 9,500. It does not target the multi-deck black-Jack-wild practice game.

The source is pinned to repository commit `3dedb57178bde5dfa4567fce57bbb9f10f5b923b`. Engine C's model and game-rules blobs are unchanged at the inspected everyday-branch head `160c0e407c165e69234880f396ab487e19b9aba5`. The current search file adds other APIs and telemetry; this experiment uses the frozen benchmark implementation so that its baseline has a precise identity.

Production source and defaults are not modified. `run.mjs` clones the search configuration and, in four explicitly named tests, scales four hold-resource model features. It uses the original simulator and real game rules. A benchmark seed creates reproducible deals; it is never passed to the chooser. The chooser receives the current card, visible board and remaining composition. It receives no future card or unknown game seed.

## Rules and objective

- Four lanes, one standard 52-card deck, two holds and three bust strikes.
- Aces use 1/11. Exact 21 scores 400; 7-7-7 scores 600; five cards score 800; five-card 21 scores 1,000. The highest applicable hand award is used; awards are not added together.
- Consecutive-clear bonuses are 0, 250, 500, then 1,000. A non-scoring placement resets the streak.
- Completing the deck without busting awards 1,000. The original restriction against an avoidable bust is preserved at the root, in the search tree and in the endgame.
- Scores contain only actual rule awards. The baseline endgame's planning bonus for reaching 9,000 is not an awarded score. Candidates removing that planning bonus aim at mean score directly.

The simulator does not model the game clock, manual input time, device latency or an opponent. Its mean is not a cash-game win-rate estimate.

## Data and selection

1. Pilot: five baseline games, set seed 19,000,001. Used to check execution, not candidate selection or confirmation.
2. Exploratory screen: the same 80 games, set seed 19,100,001, indices 0–79, for each candidate. Screen intervals are descriptive and unadjusted for multiple candidates.
3. `holdsPrecise` was selected from the first completed screen batch: search optional holds through reply ply two, set tie epsilon to zero, and use mean-only endgame utility. No model-weight change.
4. Confirmation: 400 fresh paired games, set seed 19,200,001, indices 0–399, in eight shards of 50. The baseline run began before candidate selection; some baseline output was visible then. No candidate confirmation result was used to select `holdsPrecise`. The confirmation count was fixed at 400; all games, including failures, are retained.
5. Later screen variants remain exploratory and do not inherit the selected candidate's confirmation result. A newly selected variant needs its own fresh comparison.

Promotion requires a positive lower paired 95% bound, no failures or avoidable busts, acceptable low-tail results, and a separate live-path latency check. Reaching the requested target requires evidence about the mean itself, not a high score, median, or a selected small screen.

## Reproduction

Use a complete checkout of the pinned commit plus this directory. Node 24.22.1 was used; no package installation was needed for the benchmark's TypeScript imports.

```bash
node --disable-warning=ExperimentalWarning --experimental-transform-types --loader ./research/c-mean-9500/resolve.mjs research/c-mean-9500/run.mjs base 80 0 19100001 /tmp/base.json
node --disable-warning=ExperimentalWarning --experimental-transform-types --loader ./research/c-mean-9500/resolve.mjs research/c-mean-9500/run.mjs holdsPrecise 80 0 19100001 /tmp/holdsPrecise.json
```

Run all keys in the runner's `changes` object for the screen. For confirmation, use count 50, seed 19200001, starts 0, 50, 100, 150, 200, 250, 300 and 350, for both `base` and `holdsPrecise`. Write each output to `results/confirm/<name>-<shard>.json` and screen files to `results/screen/<name>.json`. Each process creates a fresh chooser and cache; retain the same shard layout when reproducing the confirmation. Wall-clock telemetry will vary with CPU contention.

```bash
python research/c-mean-9500/analyze.py research/c-mean-9500/results > /tmp/independent-summary.json
```

The Python analysis imports no game code. It checks indices and seeds, includes every game and calculates 10,000 paired-bootstrap replicates with a fixed analysis RNG. A manifest records SHA-256 hashes of the source files used and result files.

## Rejected dynamic-programming approach

`diagnostic/solve.cc` computes finite-horizon Bellman values for sorted four-lane states, holds, bust strikes and streaks under an IID card-distribution approximation. `verify.cc` compares 72 small-horizon states with a separate literal hand evaluator and brute force. `play.cc` tests a greedy table policy and a policy that adds one exact-composition chance ply before that table. This approximation differs from the real finite deck and is not an optimality bound for Triumph.

The two policies scored 7,696.15 and 8,041.85 over 1,000 single-deck deals, respectively, and were rejected. The IID root value of 7,002.93 is an expectation under its own distribution, not an upper bound on C. The 72 verification cases passed with maximum observed quantization difference 0.122781 points. The multi-gigabyte generated table is not committed; it is reproducible from source.

```bash
g++ -O3 -march=native -fopenmp research/c-mean-9500/diagnostic/solve.cc -o /tmp/c-solve
g++ -O3 -march=native -fopenmp research/c-mean-9500/diagnostic/verify.cc -o /tmp/c-verify
g++ -O3 -march=native -fopenmp research/c-mean-9500/diagnostic/play.cc -o /tmp/c-play
```

See the solver's `main` for its output-file argument and `REPORT.md` for completed results and the decision.
