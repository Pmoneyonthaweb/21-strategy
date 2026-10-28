# Maze worker 4 — state-dependent tail correction to B: **screen failed, confirmation unspent**

Branch `research/freebuff-maze-worker-4` (from `research/maze-loop-automation` @ `d57c3bb`), plan frozen in
`maze/scripts/WORKER-4-PLAN.md` at `97602d9` **before** any training outcome, ranking decision or game.
B = `maze-lin-v1c`, **unmodified**. PR #12 stays open and unmerged. Nothing deployed; Premium untouched.

**Verdict.** The correction is real, supported and non-inert — and it does not help. On 300 fresh paired decks it
changed the mean by −0.8 points, cost 295 points at the 10th percentile, produced two more sub-6,000 games and lost
2.0 pp of Perfect rate. Four of the seven predeclared screen gates fail, so per §6.4 of the plan the run stops here
and **the 5,000 confirmation decks are not spent** (file untouched since it was generated; mtime 22:30, before the
screen).

## 1. What was built

`Δ(s) = κ · [ β₁ · (p_forcedBust(s) − 0.006812) + β₂ · (armedLanes(s) − 2.38125) ]`, features 83 and 87 of the
103 that B uses, applied as **data only**: a new generated model equal to B with `κ·β_j` added to feature `j`'s weight
in all six phases (12 changed numbers). No `src/engine/*` change, feature count stays 103, B never edited.

| arm | model | role |
|---|---|---|
| B | `maze-lin-v1c` | benchmark, untouched |
| candidate | `maze-lin-v1c-w4` | `p_forcedBust` −208.914905, `armedLanes` +18.675014 in all 6 phases |
| constant | `maze-lin-v1c-w4const` | `bias` +656.040414 — ranking comparison only, never in a game |

Fit on **480 new states** (source seed `6600001`, games `[0,160)`, card indices 8/20/32, K = 48 complete
continuations under the same 800-node B policy, futures `deriveSeed(6700001, stateIndex)`):

- mean residual **+656.0** (median +670.4, sd 282.7, **98.0 % of states positive**) — B's leaf consistently
  under-predicts the remaining score;
- Bellman gap −16.4 (v1 above estimate on 53.5 % of states) — **no** measurable search uplift, so the residual is
  not double-counted look-ahead;
- OLS slopes `β₁ = −417.83` (90 % bootstrap `[−699.65, −126.17]`), `β₂ = +37.35` (`[+15.48, +59.30]`), 10,000
  resamples seed `20261028` → **supported**; `κ = 0.5`; max |Δ| over all training states **100.3** (guard ±300 ok).
- Fit compute: **25 min 0 s** (cap 45 min), resumable in four parts with per-state checkpoints.

## 2. Held-out ranking demonstration (the "constant is insufficient" test)

360 decisions, source seed `6800001`, games `[0,120)`, indices 6/18/30 — **never used for fitting**, disjoint from
PR #12's 48 evaluation states. Same search configuration for all arms (`optimal`).

| arm | decisions changed | rate |
|---|---|---|
| `B+c` (constant +656 on bias) | **0 / 360** | **0.00 %** |
| candidate `B+Δ` | **8 / 360** | **2.22 %** (gate ≥ 2 % → pass) |

The constant is provably inert: for a linear profile `stateValue = banked + F`, adding `c` to every leaf shifts the
max and its argmax together, and the safety filter never compares absolute levels. This is the empirical answer to
"a constant offset is insufficient" — it does not even change a decision.

Moves that changed (all candidate-only, all `(hold −1 = plain play)` target swaps between adjacent columns):

| game | card | n rem | banked | B target | candidate target | root value B → cand | Δ |
|---|---|---|---|---|---|---|---|
| 20 | 6 | 46 | 400 | 1 | 3 | 8537 → 8581 | −24.4 |
| 45 | 6 | 46 | 400 | 0 | 2 | 7614 → 7675 | −5.7 |
| 47 | 6 | 46 | 400 | 0 | 3 | 7972 → 8011 | −24.4 |
| 53 | 6 | 46 | 0 | 3 | 2 | 8163 → 8214 | −5.7 |
| 62 | 18 | 34 | 4150 | 0 | 1 | 9499 → 9522 | −24.4 |
| 71 | 30 | 22 | 4200 | 2 | 1 | 8152 → 8195 | −24.4 |
| 84 | 30 | 22 | 3700 | 3 | 1 | 7222 → 7281 | +13.0 |
| 85 | 6 | 46 | 0 | 3 | 1 | 7890 → 7909 | +13.0 |

Five of the eight are at card 6 of the deck, where all four columns sit within a few points of each other in B's
ranking — the correction only ever breaks near-ties, it never reverses a clear preference. Δ over the 360 decisions
ranges `[−85.1, +31.7]`, mean +0.06.

## 3. Development screen — 300 fresh decks (`9000001 … 9000300`), paired, 4 threads

`npx tsx scripts/pairedBenchmark.ts --engines "optimal@m=maze-lin-v1c,optimal@m=maze-lin-v1c-w4"
 --decks maze/decks/worker4-dev-300.json --games 300 --threads 4
 --out maze/results/worker4/dev-300.json --replays maze/results/worker4/replays/dev-300`

| metric | B | candidate | gate (plan §7) | verdict |
|---|---|---|---|---|
| **Mean score** | **8,835** | **8,834** | ≥ +20 and CI lower > 0 | **FAIL** (−0.8) |
| Paired difference (95 % CI) | — | **−0.8** `[−104.2, +100.5]` | lower bound > 0 | **FAIL** |
| Median | 8,900 | 9,000 | — | — |
| **10th percentile** | **7,245** | **6,950** | ≥ B − 50 | **FAIL** (−295) |
| **Games < 6,000** | **5** | **7** | ≤ B | **FAIL** |
| **Perfect (no-bust)** | **77.7 %** | **75.7 %** | ≥ B − 1.0 pp | **FAIL** (−2.0 pp) |
| Avoidable busts / game | 0.00 | 0.00 | ≤ B | pass |
| Busts / game (forced) | 0.28 | 0.31 | — | — |
| Failed games · depth-0 fallbacks | 0 · 0.00 | 0 · 0.00 | zero | pass |
| **Live move latency** p95 / max | **39.5 / 49.2 ms** | **40.0 / 49.2 ms** | p95 ≤ 60, max ≤ 200 | **pass** |
| SD of score | 1,296 | 1,432 | — | — |
| Min / max | 2,400 / 12,050 | 1,600 / 12,450 | — | — |
| Games ≥ 9,000 | 48.3 % | 51.0 % | — | — |

Paired higher / tied / lower: **67 / 178 / 55** of 300. The declared screen bootstrap seed was `20261029`; the
committed `compare.ts` uses its own fixed `20261005`. Both are reported: `[−104.2, +100.5]` vs `[−105.3, +99.0]` —
the verdict is identical under either, so the discrepancy is recorded, not papered over.

**What the correction actually does:** it trades safety for upside. The top of the distribution improves (≥ 9,000:
+2.7 pp, max +400) while the bottom falls (P10 −295, < 6,000 races 5 → 7, Perfect −2.0 pp, SD +136). It is a
variance-increasing change dressed as a calibration fix.

### Independent replay of every game

`npx tsx maze/scripts/verifyReplays.ts --decks maze/decks/worker4-dev-300.json
 --replays maze/results/worker4/replays/dev-300
 --engines "optimal@m=maze-lin-v1c,optimal@m=maze-lin-v1c-w4" --out maze/results/worker4/verify-dev-300.csv`

600 games re-simulated through the **UI game engine** (`applyCard`), a different implementation from the compact
simulator: **0 problems** — every deck exactly once, dealt cards identical to the deck file, every move legal,
re-simulated score equal to the recorded score, game ends where the replay ends. The per-deck CSV reproduces the
benchmark independently (mean 8,835.0 / 8,834.2; P10 7,200 / 6,950; < 6,000: 5 / 7; Perfect 77.7 %).

## 4. Seed ledger (nothing reused, nothing spent twice)

| stage | seed | range |
|---|---|---|
| training states | `6600001` | games `[0,160)`, indices 8/20/32 → 480 states |
| training futures | `6700001` | `deriveSeed(6700001, stateIndex)`, K = 48 |
| ranking decisions | `6800001` | games `[0,120)`, indices 6/18/30 → 360 |
| fit bootstrap | `20261028` | 10,000 resamples |
| dev decks | `9000001` | `[9000001, 9000301)`, 300 — **played** |
| confirmation decks | `9100001` | `[9100001, 9105001)`, 5,000 — **generated, never played** |
| PR #12 states | `6000001` | not read, regenerated or used |

All ranges are above every range in `maze/config/seeds.json` (≤ `8500001`) and above PR #10's reserved
`[8640001, 8645001)`; the generator asserts zero deck-hash overlap before writing.

## 5. Hashes

| artifact | sha256 |
|---|---|
| candidate `maze-lin-v1c-w4.ts` | `1bd63717d53a61c004a4cda322f577bf5e705e68df7530e98b1582b9f1c74052` |
| candidate weights | `4dc3dded24531d5470cb66c3451f95c951687c56927d33fa38ed3ea05b1492ae` |
| constant arm `maze-lin-v1c-w4const.ts` | `30b90ffb3817d9fce334c582187f24ceb8a8c7123cf710c521bcd65d311b19e8` |
| B `maze-lin-v1c` weights (unchanged) | `e7154130c4523d9064dd45e1b57fd8cc8571b22d120c496f0b413f0b5083206d` |
| dev decks file | `935bc6f0a97d47ea6996b2ed04a0f07bf56a33890da67e0610df29b39a4dee68` (set `47306dc8…5533ba4`) |
| confirmation decks file | `b2b500e08d64b3485dc1a531937f63ca8262e9ca65fb357a3155e9be1a5ba19d` (set `b605dbf7e2edd89e9f47452f594fed2996a6c7ebc774e3bf7f82e25a6f86ab5f`, **unspent**) |
| `dev-300.json` | `da7fa3c6f719c2313b199da3872b88dfae89846dce7ccbd7ae43a20fd3694d36` |
| replays B / candidate | `24d95b9b…c308b` / `74f04f72…d4b7c` |
| re-simulation CSV | `782e9602b42d158e05869604595223b901e81636948b770e9c7d4e207ab6ff14` |
| fit summary | `maze/results/worker4/fit-summary.json` (manifest `dbe625cd…afc5e`) |

## 6. Compute time

| stage | time |
|---|---|
| fit (480 states × 48 continuations) | 25 min 0 s |
| ranking screen (360 decisions × 3 arms) | ≤ 1 min 25 s — bounded by the `models.json` → `rank.json` timestamps; the script records no elapsed time |
| dev screen (600 game-runs, 4 threads) | 9 min 12 s wall (257.5 s + 254.2 s per engine) |
| independent replay verification | 0.4 s |
| latency measurement (2 × 20 games) | ~25 s |

Machine: AMD Ryzen 5 5600X (12 logical), 48 GB, Node v24.15.0, win32.

## 7. Why it failed, and the next distinct hypothesis

The fit is not noise — both slopes' intervals exclude zero, and the residual is overwhelmingly positive. But the
diagnosis it supports is narrower than it looks: **the leaf bias is almost uniform across sibling states** (sd 283
against a mean of 656, 98 % positive), so it cannot systematically prefer one legal move over another. The two terms
that survive fitting move 2.2 % of decisions, and only inside near-ties worth ±25 points; below that grain, the
safety filter and the search's own comparisons dominate. Correcting the level of a value function that is used only
through *differences* changes almost nothing — and the little it does change adds variance, not accuracy.

**Next hypothesis (distinct, not a repeat of this one):** the ranking error, if any remains, lives in the **search
budget**, not the leaf. Test: replay the same 360 held-out decisions with the exact endgame solver where it fits and a
much larger node budget where it does not, and measure how often B's 800/8,000-node choice differs from the
large-budget choice and by how much root value. If B's move already equals the deep-search move, the model is not the
binding constraint and no leaf correction can matter; if it does not, the fix is a budget or pruning change, not a
weight. This needs no training, no new decks, and no confirmation range.

## 8. Limitations

- 300 decks is a *screen*, not a verdict about B; the null here is "this correction does not pass", not "B is
  optimal". No score-improvement claim is made anywhere in this report.
- Continuations under B are a noisy reference, not an oracle; the training targets inherit B's policy bias.
- PR #12's frozen manifest hashes 2 of its 15 files differently from its branch head (plan text and summariser; the
  runner, labels, engine and model files all match). Documented in `AUDIT.md`; not repaired, and this study reuses
  none of its states or seeds.
- The screen's CI is recomputed under the declared seed as well as `compare.ts`'s fixed seed; both are shown.
