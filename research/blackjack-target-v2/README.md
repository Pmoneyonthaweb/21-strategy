# Blackjack Arena research, 4,000 to 5,000 chips

The objective is the probability that the reducer's terminal `score` is at least 5,000. The runner reports the final bankroll before penalties separately and measures temporary 5,000 peaks after settled rounds. Max drawdown is measured between settled-round bankrolls, with the initial bankroll as the first peak.

## Source audit

| Inspected ref | Pinned revision | Blackjack implementation and checks |
| --- | --- | --- |
| `blackjack-arena` | `670360cf654c7adf9d0087e689b633d973d46c74` | `engine.ts` enumerates dealer outcomes and whole-round EV over rank groups. `count.ts` tracks exact visible rank counts, physical undealt cards and dealt unknowns. `match.ts` owns play, settlement, and event replay. `recommend.ts` translates public states to engine requests. `BlackjackView.tsx` calls `recommendedStake`, the EV-plus-bankroll-floor policy. Six focused files passed 72 tests in this workspace. |
| `research/blackjack-arena-core-20261028` | `9687d63604c806d9165bacdbc96550c3884d253b` | `core.ts` has a smaller event reducer. `ev.ts` covers exact single-hand evaluation and `splitEV.ts` covers a bounded two-hand split. `blackjackBench.ts` compares betting heuristics under chart play. Three focused files passed 10 tests in this workspace. |

The branches diverge from `991da58654a025204afe3305139e4d71e0b30ef9`. The Arena branch is the more complete reference for exact composition, joint split play, worker integration, and benchmark coverage. Its raw `evaluateBet.best` maximizes immediate EV. The UI filters that evaluation through the doubled-loss floor and picks the smallest affordable bet if the floor excludes every stake. In a split with two doubles the liability can reach four original units. The October 19 study used 3,000 chips and a strict `score > 5,100`, with a 7.5% result for the floor policy. The October 28 branch reported 12.1% at `score >= 5,000` for its target-5,000 lock policy on 3,000 validation shoes, also from 3,000 starting chips, with no peek and chart actions. Sources are the pinned branches' `docs/blackjack-arena/README.md` and `docs/blackjack/BENCHMARKS.md`.

The evaluator computes dealer totals, busts, and naturals using without-replacement draws and a latent dealer hole. The largest cost in the checked-in benchmark is the repeated dealer recursion across reachable compositions. The full joint split is budgeted at 400,000 nodes for action evaluation and 150,000 inside a bet and can fall back to independent split hands. Betting also computes alternative-peek sensitivity; that cost belongs in current-engine timings. A temporary hash-mixing change preserved all eight smoke scores and took 50 s versus 53 s in separate, contended runs. It was discarded because that comparison did not isolate a reliable speedup.

Other limitations found in source. The producer groups all ten-value cards for EV except where exact same-rank split legality requires detail. The current evaluator marginalizes never-revealed cards as exchangeable, which may omit historical conditioning when a previously unrevealed hole was known to pass a peek. Both this research runner and the existing benchmark always reveal dealer holes. The source exposes several rule fields beyond the validated evaluator scope, including resplits and `splitTwentyOneIsNatural`. The benchmark profile uses two hands and ordinary split 21 payouts. The reducer can offer a hit or double on the first split hand when the only remaining card is needed by the queued hand. The research guard keeps that card available. The original reducer and production input paths are untouched.

## Rule profile

| Evidence | Behavior |
| --- | --- |
| Recorded practice match or table text | One deck, both first cards visible before betting, 200/350/500 bets, dealer stands on soft 17, split aces receive one card each, two-card 21 after split pays normally, double after split observed. |
| Tutorial | Final penalty is `100 * max(undealt - 20, 0)`. |
| Research override | Start at 4,000; target final score at least 5,000. |
| Assumed in starting scenario | Dealer peeks with Ace or ten; naturals pay 3:2; double on any two cards; two player hands maximum; any-ten splits; no insurance or surrender. |
| Assumed match ending | Play through the current hand, then end at 12 or fewer undealt cards, below the minimum affordable stake, or with fewer than four cards. Dealer stands if the shoe runs out. The benchmark has no clock by default. Early manual stopping is excluded. |
| Clock simulations | Fixed seconds per exposed card and decision. The cutoff is applied at settlement. Observed computation latency is recorded separately. |

An observed last-hand warning around 12 cards supports testing a cut of 12 but does not settle the true cut. The timing, peek, natural payout, and treatment of unrevealed holes need additional recorded evidence before use as live parameters.

## Methods and audit

* `dp` fits joint round outcomes and card consumption from 10,000 calibration shoes. The immediate wager histogram is conditioned on both visible first cards and a three-tier public Hi-Lo count. A backward recursion over bankroll, physical cards, and optional elapsed time maximizes the terminal indicator. Future rounds use pooled outcomes. The timed continuation rounds elapsed values to a five-second grid to limit the state space; actual simulated round deadlines use measured input-duration assumptions at full precision. Low-bankroll losses are clipped because training allowed every extra stake. `edge` uses the same histogram's chip EV. `kelly` solves a discrete log-objective with two-times exposure as a half-Kelly proxy. `hybrid` moves back to chip EV for a model target gap under two percentage points. Fixed, gap, preservation, horizon and Hi-Lo comparators use the same chart.
* `targetActions` couples `dp` with exact final-round hit, stand, double, and split enumeration at up to 12 unseen cards and a 12,000-node guard. It explores the public information tree and reuses the application reducer for every action and settlement. A peek conditions the probability of a physical reveal by subtracting the chance that rank is the dealer hole before dividing by the non-hole pool size. The recursion tracks net round win, push, loss, immediate chip EV, and terminal target probability. An EV tiebreak helps choose among actions with identical target probability.
* `dealer` changes a chart hit on hard 12–16 only when the exact composition implies dealer bust probability at least 33% and exact round EV makes standing competitive within 0.02 units. It records the dealer outcome distribution and stand win/push/loss. The paired screen measures the actual change in 5K finishes. The existing engine already accounts for dealer bust risk through its EV computation.
* `endgame` applies the small-state solver to late bets as well. `fullApprox` can splice exact current-round transitions into the empirical continuation. `rollout` samples 64 completions of the current round from exact visible composition and scores those settlements against the empirical continuation. The same samples are reused across bets and each reported simulation SE is paired. Sampling uncertainty excludes model error.
* `shoeRollout` scores all legal first actions or bets on full sampled publicly indistinguishable shoes in states with at most 24 unseen cards. Its simulated future hand decisions use chart play and a gap-based bet. It is a finite-shoe rollout with fixed continuation and early-state fallbacks, so it makes no claim of finding the full-game optimum.
* `audit.ts` extracts largest model-estimated EV tradeoffs, target regret, latency, and realized losses from any benchmark checkpoint created with `--audit`. Alternatives use the decision-time information set. A sampled loss is evidence about the outcome only. Large model estimates can still reflect sparse calibration bins or sampling noise.

The synthetic hard 18 versus 10 test exhibits a threshold tradeoff. At 4,700 before posting a 200 bet, the terminal two-card pool has a 2 and 7, with one reserved as the hole. Standing has positive chip EV and a zero target chance. Doubling has zero chip EV and a 50% chance of finishing at 5,100. Other regressions cover soft-to-hard Ace transitions, natural pushes, exact threshold equality, peek conditioning with dead unknowns, deterministic replay, hidden-card sampling, and split-card reservations.

## Reproduction

```bash
npm ci
npm run bj:test
node node_modules/vitest/vitest.mjs run src/tests/blackjackTargetResearch.test.ts
node --import tsx research/blackjack-target-v2/bench.ts --games 1000 --start 8420000 --policies lock,min,max,hiLo,edge,kelly,gap,preserve,horizon,dp,hybrid,targetActions --audit 12 --out sim-results/blackjack-target-v2/screen.json
node --import tsx research/blackjack-target-v2/audit.ts sim-results/blackjack-target-v2/screen.json.checkpoint.json
node --import tsx research/blackjack-target-v2/bench.ts --games 50000 --start 8600000 --policies dp,targetActions --checkpoint 1000 --chunked --out sim-results/blackjack-target-v2/heldout.json
```

Re-run the same command to resume. Each checkpoint is written atomically and verified against its seed range, rules, policy list, model, and source hash. `--chunked` writes separate files instead of rewriting the prior rows. Reported decision latency is end-to-end inside the research policy, including diagnostic construction. Memory is maximum process RSS and includes the Node runtime, the calibration histogram, retained benchmark rows, and loaded engine code. The browser, screen recognition, and input transport require separate measurements.

For an untouched current-engine run use `node --import tsx scripts/blackjackBenchmark.ts --rules startingBankroll=4000 --target 4999.99 --policies floor --quiet --games N --start S --out FILE` on each disjoint seed shard. The legacy script implements a strict `>` comparison. All scores under the baseline profile are integral, so `>4999.99` implements `>=5000`. `merge.ts` verifies seed identity, the exact threshold, timing and rules before comparing the legacy rows against research checkpoints. Use at most four concurrent legacy workers in this environment. The `tsx` CLI requires an IPC socket the workspace rejected, so the measured runs used the Node import path.
