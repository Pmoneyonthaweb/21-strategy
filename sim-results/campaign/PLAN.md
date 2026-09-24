# Engine-improvement campaign – the plan, written BEFORE the budget clock starts (2026-09-24)

## Starting point
- Code: branch `phase7-history-fixes`, commit `67652c1` (main) plus the uncommitted history fixes and the campaign tooling;
  every run records the commit and a SHA-256 of `git diff HEAD -- src scripts` at run time.
- **Baseline = the frozen current strategy**: benchmark engine `p4` = the app's `optimal-4` (phase-4 search, model
  `streak-full-v2`, 8,000 nodes, exact endgame ≤ 10 cards; a unit test pins `optimal` ≡ `p4` field by field). `p4` is a
  frozen constant in `scripts/engines.ts`, so it stays the baseline whatever the app ships later.
- Rules version `r130489e2`. Scoring: 21 = 400, 7-7-7 = 600, five-card = 800, five-card 21 = 1,000, streak bonus 2nd / 3rd /
  4th consecutive clear +250 / +500 / +1,000, Perfect deck +1,000; 2 STAYs, 3 lives, 4 columns, 52 cards (A–9 ×4, ten-valued ×16).
  **Verified** that the simulator and the app's game engine agree: 400 simulated games (200 per engine, `p4` and `p4safe`)
  replayed through `applyCard` card by card – score after every card, busts, STAYs, cards, Perfect bonus and the end
  reason all identical (`verify-rules.json`). Rules that are still ASSUMED about the real game (not verified against
  it): streak definition, combo stacking (highest award only), five-card clears, bust empties the column, end-of-deck,
  no time scoring (`src/config/gameRules.ts` RULE_ASSUMPTIONS). The campaign optimises under these stated simulator rules.
- Scoring stays fixed for the whole campaign.

## Parameters (effective values also in `config.effective.json`)
| parameter | value |
|---|---|
| minimum average final score | 8,750 |
| stretch average | 9,500 |
| zero-bust target | 95 % of games (target); promoted candidate never below baseline |
| weak-game protection | candidate P10 ≥ baseline P10 |
| decision latency | p95 ≤ 1,000 ms; median, p99, max reported |
| legality | 100 %; any technical failure disqualifies |
| baseline games | 1,000 (batch `baseline`) |
| new development games per round | 1,000 (batch `dev-r<k>`, new each round) |
| fixed development-validation batch | 1,000 (batch `validation` – development data, inspected repeatedly, NOT an untouched test) |
| final evaluation | 1,000 decks, generated only after the freeze, run once |
| maximum rounds | 10 |
| plateau stop | 3 consecutive completed rounds without an accepted improvement |
| wall-clock budget | 6 h from `init`, final evaluation and export included; 45 min reserved for them |
| threads | 7 (fixed for every run: the endgame memo lives per worker, so the thread count is part of the setup) |

## Decks
Generator: xoshiro128** seeded `splitmix32(masterSeed + i)`, Fisher–Yates over 52 card identities with rejection sampling
(no modulo bias), SHA-256 per deck and per set. Master seeds (spaced 10⁶ apart so no two batches can share a seed):
baseline 924,000,000 · validation 925,000,000 · development round k 926,000,000 + k·10⁶ · **final 940,000,000, fixed now,
its decks generated only after the candidate is frozen**. Every new batch is checked for 52 distinct cards, the rule's rank
counts and no shared rank order with any other campaign batch.

## Fair information and safety (every candidate)
- The strategy sees only the dealt card, the board, STAYs/lives left, score/streak and the remaining-card COUNTS (inferred
  from the known deck composition and the cards seen). It never sees the deck order, seeds or simulator state; the search is
  deterministic (no strategy RNG), so "same seed" is automatic. `leakage` checks identical histories with different hidden
  suffixes give identical decisions.
- **No deliberate busts**: a candidate must never bust while a non-busting placement or STAY-then-placement exists
  (the `safetyFilter` rule, counted per game as "avoidable busts"; any avoidable bust disqualifies). Forced busts are recorded.
- Latency = the engine's compute time per card (simulator, 7 worker threads on this M1), with the simulated idle endgame
  pre-solve excluded (the app runs it between cards). Human card-entry time is not modelled: all scores are full-deck
  simulator scores, not scores of timed real play.

## Each round
1. Inspect the weakest 10 % of development games, the bust cases and the largest regressions (`analyze`).
2. Name the recurring cause; make ONE focused change or ONE documented parameter experiment.
3. `round`: candidate, current best and baseline on the round's NEW 1,000 development decks, plus the candidate on the
   fixed validation batch (baseline/best validation runs are reused).
4. **Promotion rule (mechanical)** – on the pooled 2,000 decks of that round (new development + validation):
   a. paired mean difference candidate − current best > 0 with the 95 % bootstrap CI's lower end > 0;
   b. zero-bust share ≥ the baseline's; c. P10 ≥ the baseline's; d. no technical failure;
   e. latency p95 ≤ 1,000 ms; f. zero avoidable busts.
   All met → the candidate becomes the current best; otherwise it is logged as rejected with the failed criteria.

## Stopping and the frozen candidate
Stop tuning when the validation stretch target and all other targets are met, when the plateau rule triggers, at the
round cap, or when the budget leaves only the final reserve. **Frozen candidate** = the current best if any candidate was
promoted; if none was, the strongest SAFE candidate by pooled development+validation mean – reported as NOT promoted
(the final evaluation then only measures it; the app keeps its strategy).

## Final evaluation (once)
Generate the final decks (seed above), run the frozen candidate and the baseline on exactly those decks with identical
rules and setup, once. Report: games; mean, median, P10, P90; zero-bust share with CI; mean busts; share ≥ 8,750 and
≥ 9,500; paired mean improvement with CI; W/T/L; decision latency (median, p95, p99, max); technical failures.
- **Minimum observed**: final mean ≥ 8,750. **Minimum supported**: lower end of the two-sided 95 % CI of the final mean ≥ 8,750
  (otherwise, if the mean is ≥ 8,750, "promising but statistically unconfirmed"). **Stretch observed**: mean ≥ 9,500.
- CIs: percentile bootstrap, 10,000 resamples of whole games (paired: of whole-deck differences), seed 20,260,924.
- No second final batch, no tuning on final outcomes, every scheduled game counted (technical failures reported separately).
