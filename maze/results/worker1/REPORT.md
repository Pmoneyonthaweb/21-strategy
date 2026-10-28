# Maze worker 1 — K64 close-decision refit

**Verdict: inconclusive / development screen failed. Do not promote.** No confirmation or deployment was performed. A 32-deck exploratory screen cannot establish either improvement or equivalence. Scores are untimed simulations, not evidence of paid-game outcomes.

## Hypothesis and integrity

The [predeclared plan](../../scripts/WORKER-1-PLAN.md), committed at `ea2430e` before generation, asked whether increasing paired luck-corrected H6 labels from K16 to K64 can reduce close-move ranking noise and improve a B-prior refit. H6 truncation bias remains. Candidate `maze-worker1-k64` was frozen in commit `7c07bea11e96b8c450df40cfd100f925a4015c73` at 00:16:46 UTC, before development play started 00:17:09 UTC.

| Item | Identity / SHA-256 |
|---|---|
| B model JSON (canonical Git bytes) | `b2c29f43a044cfe832fe09a53e7f6d7b203fdff776ba1685a6282380c35031c1` |
| B generated TS (canonical Git bytes) | `9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a` |
| Candidate model JSON | `2d74a803cea4ec45d2f6bc5261b3d0095be917722c3f90c5590fa346bc97cf1d` |
| Candidate weights JSON array | `7b7eb7a204186ce54d344045b037c264e71c2608cdf7788fa749b05306acd787` |
| Candidate generated TS | `8f4d65895e96b091ebdb88ed003a567f03c4aa0cef74ab291dec5ee21ca165c9` |
| Generator config file | `1303b42afa317a525a847b26188ad3b09ea0d362fdd0a7919b22a61699e176d3` (generator canonical-object hash `6b472f0005f25c50`) |
| New shard SHA-256 list joined with newline | `90d79bdeebd5e8bea990ce49647c4639c210a9213920dd73b3bd2960637aac2c` |
| Development deck set hash, canonical JSON array | `e3e75f29b8cb206babf77992139d0f3c8abb920eae72b1713ea3eae468b68c31` |
| Development deck file | `33120c84129965382b873375c5b872399f2fa78688d9366c922137f5272a99f4` |
| Independent replay CSV | `5aec2cb8210685a996714ad23b222ee4db424b44e6d4911f5d658a7bf5724888` |

On Windows Git may check out tracked text as CRLF, making filesystem byte hashes differ from canonical Git bytes; compare the latter with `git show 7c07bea:<path> | sha256sum`. Newly generated artifacts were written LF in this run. Worker checkpoint verification normalizes CRLF to LF for text hashes, so a fresh Windows checkout remains resumable. Binary shards have per-unit `.done.json` hashes. All 600 gen-v4 and 16 new input shards were hash-checked; 0 mismatches. All 32 development rank sequences were unique and 0 matched the 1,848 source decks from the two training ranges. The standard leakage checker also found 0 matches for 1,847 source games with samples versus 34,800 older reserved decks.

## Ranges and samples

* Reused `gen-v4`: train seed `6000001`, games [200000, 201800), 600 units, 11,170 decisions. New `gen-worker1-k64`: same train seed, games [400000, 400048), 16 units, 309 decisions: 279 training / 30 held-out. Source-game split `% 10 == 7`; total fit 10,307 train / 1,172 held-out samples. K64 labels use rollout seed 6100001 and shared futures across actions, H6 with B continuation/tail and B one-ply luck control. Existing exact labels remain exact; search labels remain diagnostic only. Fit λ=10, β=1, α=0.1, 103 features, B prior. Dataset is small relative to gen-v4; this is not a clean K16-versus-K64-only refit.
* Independent diagnostic: first two H6-labelled decisions in four held-out games `400007, 400017, 400027, 400037` (8 total). Reference H6 uses K64 paired futures with `deriveSeed(6100001 XOR 742020, game*64 + cardIndex)` and B continuation. K16 pilot disagreed with reference on **3/8**; original K64 disagreed **2/8**. These are a tiny dependent subset and the K64 reference is noisy; no meaningful precision or game-score gain follows. [Raw returns and summaries](probe/summary.json) are retained per decision.
* Development seed `2000001`, global index [8630001, 8630033), 32 paired decks; four shards of eight, four threads each. The ledger also reserves confirmation [8640001, 8645001), **unconsumed**. The fixed candidate was committed before the dev deck file was made. See [ledger](maze-development-ranges.json), [manifest](screen/manifest.json), [decks](screen/decks.json), [per-shard scores and replays](screen/), and [independent replay CSV](screen/verified.csv).

## Paired full-game development results

Rules `r130489e2`; equal 8,000-node Optimal-8 simulation search, exact endgame ≤12 cards and production no-avoidable-bust safety. P10 uses linear interpolation. Both engines face the same decks; median/bootstrap resample the paired deck indices.

| Metric | B | Candidate |
|---|---:|---:|
| Games | 32 | 32 |
| Mean score | 8,970.31 | 9,026.56 |
| 10th percentile | 8,020 | 7,725 |
| Games < 6,000 | 0/32 (0%) | 0/32 (0%) |
| Perfect | 29/32 (90.625%) | 28/32 (87.5%) |
| Total busts, all forced | 3 | 5 |
| Avoidable busts, independent replay | 0 | 0 |
| Completed decks | 32/32 | 32/32 |
| Failed games | 0 | 0 |
| Total Holds | 58 | 57 |

Candidate − B: **+56.25 points/game, 95% paired percentile bootstrap [−218.75, +295.31]**, higher/tied/lower = 13/13/6. Bootstrap uses 10,000 paired resamples, NumPy `default_rng(8630001)`, quantiles 0.025/0.975. Low-score difference 0 percentage points [0, 0], Perfect difference −3.125 pp [−9.375, 0]. The small sample's low-score CI of [0,0] is a degenerate empirical bootstrap, not proof of safety. `screenPass=false`: mean CI crosses zero, P10 is 295 points lower (limit −100), and Perfect's lower CI fails −1 pp. No confirmation is warranted by the fixed rule.

All 64 replays were independently reconstructed using the UI game engine: **0 problems** (deck order, legal actions, scores and termination), with 0 avoidable busts for both. The runner compares each replay-derived score to its simulator score. Four shard runtimes 15–27 seconds each, total screen wall time 81.1 seconds; generator 375.1 seconds (16 units, four workers); independent diagnostic sum 33.8 seconds. Fit was run once. Screen and probe resume checks skipped existing checkpoints and reproduced the same summary. See [progress](screen/progress.txt); generator per-unit timings remain in each `.done.json`.

## Live-path latency

App-path recommender, five **consumed dev-400** games each (not the game-score screen), Windows 11 / Ryzen 5 5600X, Node 24.15.0, no pre-search. Ran while development simulation was active; this is not an idle-machine comparison, is one run rather than the three-round confirmation protocol, and is not a hosted-server benchmark.

| Model | decisions incl. undo | p50 | p95 | max | avoidable / errors / fallbacks |
|---|---:|---:|---:|---:|---:|
| B | 262 | 7.43 ms | 39.56 ms | 49.68 ms | 0 / 0 / 0 |
| Candidate | 270 | 7.61 ms | 41.38 ms | 49.23 ms | 0 / 0 / 0 |

[Raw latency B](latency-B.json) · [candidate](latency-candidate.json). Both generated 5 replay documents and passed 10 undo checks. An intentionally injected fallback succeeded for each, separately from the zero real errors above.

## Reproduction / checkpoints

From repository root, after `npm ci`; optional `npm install --no-save --no-package-lock playwright` is needed by the branch's pre-existing maze typecheck, and `py -3.14` requires NumPy. Existing data and output directories must be the committed versions; never retrain over the frozen artifact for an evaluation. Exporting a *new* fit changes the training timestamp and file hash.

```bash
node --import tsx maze/scripts/gen.ts --config maze/config/gen-worker1-k64.json --workers 4 --units 0:16
node --import tsx maze/scripts/checkLeakage.ts --data maze/data/gen-v4,maze/data/gen-worker1-k64
node --import tsx maze/scripts/worker1Probe.ts
node --import tsx maze/scripts/train.ts --data maze/data/gen-v4,maze/data/gen-worker1-k64 --name maze-worker1-k64 --lambda 10 --beta 1 --alpha 0.1 --base maze-lin-v1c
node --import tsx maze/scripts/exportModel.ts --name maze-worker1-k64
py -3.14 maze/scripts/worker1Run.py
node --import tsx maze/scripts/appPath.ts --model maze-lin-v1c --games 5 --out maze/results/worker1/latency-B.json
node --import tsx maze/scripts/appPath.ts --model maze-worker1-k64 --games 5 --out maze/results/worker1/latency-candidate.json
npm run maze:typecheck
npm run maze:test
```

Generator units and diagnostic records use atomic per-item checkpoints; screen validates frozen model/config/deck identity, writes shard results atomically, validates records and replay scores, and resumes completed shards. The stock loop's global-vs-local replay indexing mismatch motivated the worker-specific runner; see the plan. Maze tests: 10 passed, 1 skipped (Rust binary unavailable). Initial typecheck failed due to the existing unlisted `playwright` import; optional local install corrected it, and the final typecheck passed. The regular application build passed with an existing Vite native-loader warning about an extensionless import. No app deployment or production model change.

**Next distinct hypothesis:** examine whether a separately sampled complete-continuation residual can correct the *H6 tail bias* for a predeclared, source-game-held-out subset, rather than merely increasing K on the same biased target. First establish paired independent ranking precision and cost before fitting or selecting anything; the earlier H12 recheck does not justify reusing H12.
