# Blackjack 5,000-chip target results

## 1,000 paired development shoes

Starts at 4,000 with bets of 200/350/500. Simulator scenario fingerprint SHA-256 `4057f273f76e6391c217422c3175ed56ea673ea20405c8e0a4e38ddf9c13da9e`. Training indices `8400000–8409999`; development indices `8420000–8420999`; derived seed base `2000003`. Paired intervals use the sample variance of the per-shoe differences in the terminal success indicator. Absolute rates have Wilson intervals in the machine-readable summaries. The paired intervals are unadjusted for screening multiple candidates.

| Policy | 5K+ finish | vs current, pp (95% CI) | Mean score | Median | P10 | Worst | Bankrupt | Mean drawdown | Mean decision ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Current engine, actual UI floor | 30.7% | Reference | 4,320 | 4,300 | 2,750 | 600 | 0.0% | — | 449.23 |
| Dealer-aware stand override | 39.2% | +8.5 (5.7 to 11.3) | 4,107 | 4,300 | 2,000 | −300 | 0.2% | 1,180 | 0.45 |
| Trap diagnostic and optimized betting | 39.5% | +8.8 (6.0 to 11.6) | 4,104 | 4,300 | 2,000 | −300 | 0.2% | 1,176 | 0.02 |
| Target-aware actions and optimized betting | 40.9% | +10.2 (7.4 to 13.0) | 4,096 | 4,300 | 2,000 | −300 | 0.2% | 1,180 | 2.30 |
| Exact-composition current-round betting rollout | 41.7% | +11.0 (8.1 to 13.9) | 4,118 | 4,325 | 1,900 | −300 | 0.1% | 1,170 | 2.73 |
| Full-match sampled-shoe optimizer | 41.4% | +10.7 (7.6 to 13.8) | 4,013 | 4,100 | 1,850 | −300 | 0.2% | 1,293 | 6.30 |

The legacy runner logs terminal score and bankroll but omits round peaks and drawdown. Its 1,000 shoes averaged 4,319.55 chips at settlement, equal to mean final score under that sample. The target-aware actions candidate gave up 223.15 mean score versus current on the paired shoes. The trap layer is diagnostic and `dp` is the policy it audits. The dealer override had three fewer successes than `dp` with the same wager policy. The results above are end-to-end and include different action engines. The exact-action control below addresses that confound at smaller scale. Latency runs shared CPU and have long tails. Candidate p95 and the isolated engine position timings are reported below.

| Betting comparator, common chart actions | 5K+ finish | Mean score |
| --- | ---: | ---: |
| Fixed 200 | 8.6% | 4,010 |
| Fixed 500 | 32.8% | 4,022 |
| Hi-Lo three-tier bet | 22.2% | 4,038 |
| Visible-cards empirical EV | 31.0% | 4,272 |
| Half-Kelly proxy | 22.1% | 4,188 |
| Smallest bet covering target gap | 37.3% | 3,997 |
| Max below target and min at target | 37.4% | 3,993 |
| Four-unit bankroll-preservation filter | 37.3% | 4,002 |
| Estimated hands remaining | 23.1% | 4,017 |
| Empirical target DP | 39.5% | 4,104 |
| Hybrid target DP and EV | 38.2% | 4,222 |
| Exact endgame betting and actions | 40.9% | 4,098 |
| Exact current round plus empirical continuation | 40.9% | 4,098 |

The same-action development control used 64 paired shoes. Current exact-EV actions with the UI floor finished 19/64 (29.69%). `dpExact`, which keeps those actions and substitutes target DP bets, finished 27/64 (42.19%), a paired +12.50 pp (95% CI +3.24 to +21.76). `targetActionsExact` finished 28/64 (43.75%), and the simple lock betting policy with exact actions also finished 28/64. The result helps isolate the value of changing bets and is too small to select among the exact-action candidates. The three exact-action candidates averaged 4,248, 4,248, and 4,082 terminal chips respectively, versus 4,431 for the current engine on those same shoes.

## Fresh candidate comparisons

The current engine was measured on the preceding 1,000 paired development shoes. The larger fresh trials measure candidate improvements against their declared comparators.

| Stage and seeds | Lock | Target DP bets | Target DP + endgame | Current-round rollout | Other |
| --- | ---: | ---: | ---: | ---: | --- |
| 10,000, `8440000–8449999` | 37.01% | 38.39% | **39.92%** | — | Hybrid 37.17% |
| 10,000, `8460000–8469999` | 35.64% | 37.69% | **38.93%** | 38.31% | — |

First 10,000 run, target-aware actions versus lock was +2.91 pp (95% CI +2.37 to +3.45). Second 10,000 run, improvement versus lock was +3.29 pp (95% CI +2.74 to +3.84). In the second run, direct paired target-aware actions versus rollout was +0.62 pp (95% CI +0.25 to +0.99). Its terminal 38.93% success rate had a 95% Wilson interval of 37.98%–39.89%. There were 5,017 matches that reached 5,000 at a settled-round checkpoint and 3,893 that finished at or above it. The candidate's final bankroll averaged 4,081.87; final score averaged 4,081.76, median 4,100, P10 2,200, worst −400, and mean drawdown 1,182 chips. Nineteen matches ended unable to afford a 200 bet.

The full sampled-shoe policy's +0.50 pp versus `targetActions` on 1,000 shoes had a paired interval of −1.91 to +2.91 pp. It averaged 83 fewer chips and had larger drawdowns and latency. This version did not advance. The 64-sample current-round rollout had screened +0.80 pp (−0.56 to +2.16), but lost the direct fresh comparison. The defensive dealer override and hybrid EV fallback did not improve the primary objective sufficiently to advance. The full optimizer remains an approximation because search begins from sampled shoes only in late states and commits to a fixed public continuation policy.

## Assumption sensitivity

Each row uses 300 common sensitivity indices `8560000–8560299`, calibration indices `8400000–8402999`, and the indicated rule variant for every policy. The samples can highlight ranking changes and are too small to select a rule-specific winner.

| Variant | Lock | Target DP bets | Target DP + endgame | Rollout |
| --- | ---: | ---: | ---: | ---: |
| No peek | 31.33% | 37.00% | 38.67% | 37.33% |
| Even-money naturals | 31.00% | 33.00% | 34.67% | 36.33% |
| Cut at 8 cards | 34.67% | 34.33% | 38.33% | 40.33% |
| Cut at 21, tutorial penalty | 29.00% | 29.67% | 29.67% | 31.67% |
| Cut at 21, zero penalty | 31.33% | 30.00% | 30.00% | 32.33% |
| 110 s clock, 2.4 s/card and 2 s/decision | 30.67% | 31.00% | 31.00% | 33.33% |

## Performance and decision evidence

`targetActions` averaged 1.39 ms per decision, with a 0.13 ms per-decision p95 in the second 10,000-shoe run. Most decisions are chart calls or memoized bet calls. The remaining decisions include the bounded exact search. The four-policy run peaked at 379,432 KiB RSS, about 371 MiB, including accumulated rows. The heavier full-shoe policy averaged 6.30 ms and had a 9.28 ms p95 in screening. An isolated position probe on the current source took 9.4 ms for 8+8 versus 7 with split removed, 567 ms with split and a 150,000-node budget, and 752 ms for the 5 versus 6 bet. These CPU times are independent of the game's UI and automated input path.

In seed index `8420000`, with 5,000 chips, 38 cards physically undealt after the opening deal, player 3 and dealer 6, the current path chose 500 on exact-composition chip EV (+11.66 chips versus +4.67 at 200). `targetActionsExact` chose 200. Its empirical continuation estimated 66.62% target probability on 200 and 65.94% on 500. The 0.68 pp state difference is model-based and has no sampling interval. Seed `8420001` contains a reverse tradeoff at 3,000 chips, 19 undealt, player 7 versus a dealer ten. The empirical target policy priced 500 at 0.69% versus 0.08% at 200, while sacrificing approximately 129 immediate expected chips. The exact terminal hard-18 example in the regression test offers a case with an analytically verified threshold probability.

## Improvement ledger

| Change | Mechanism | Decision |
| --- | --- | --- |
| Exact hand EV with original floor | Bankroll preservation and comparison baseline | Keep as reference. Mean and downside were stronger on the screening sample. |
| Hi-Lo, gap, locking, horizon and four-unit floor | Cheap exposure control | Retain as controls. Lock was strongest among the very cheap comparators. |
| Empirical target DP | Wager by terminal score probability | Advance with terminal action enumeration. |
| Defensive dealer stand override | Use high modeled bust risk to allow close hard-hand stands | Reject this override. It lost three target finishes versus unchanged chart play on common bets. |
| Bounded exact final-round actions | Use correct split, peek and settlement math to maximize the terminal indicator | Advance. Improved on the same betting policy in fresh runs. |
| Exact late betting plus approximate continuation | Buy marginal precision close to the cutoff | Keep for research. Same success count as simpler final-round actions, with greater cost. |
| 64-rollout exact-composition betting | Preserve effects Hi-Lo and the empirical model cannot see | Hold. Lost the fresh 10,000-shoe comparison. |
| Full sampled-shoe optimizer | Estimate effect through future rounds | Hold. No statistically resolved improvement and higher compute and drawdown. |
| Memo hash replacement | Reduce potential open-addressing collisions | Discard. Eight smoke scores matched and no controlled speed result supported the change. |
| Split-card reserve and chunked checkpoints | Keep exhausted split hands solvable and interrupted runs reproducible | Keep inside research. Existing engine path remains at its pinned revision. |

Initial harness commit `99616aab67f9657f17f97a94d297f276da5f7186`. Full sampled-shoe and audit commit `3898afe8d5cf30ae86d1078d4bafe6880af90351`. Follow-up evidence and clock-cache changes are in the commits that add this results file and the machine-readable evidence. Current branch tests: 72 existing tests. Older research branch: 10 tests. Research addition: 9 tests and strict TypeScript check. Chunked resume was exercised by running the same four-shoe command twice.

## 50,000-shoe holdout and recommendation

The frozen `targetActions` policy and its identical betting policy with chart actions were evaluated on unused indices `8600000–8649999`, both from calibration `8400000–8409999`. Model SHA-256 `53e442821c4183d5f49e902a70d565a42161adfaebc754d3cb2074b5e212771c`. Holdout implementation fingerprint `ce79a167276afafea37c8cda4dcb6c5b3fcd3621c956ad110a9fda243b844bd9`. Original-engine performance comes from the separate development baseline above.

| Policy | 5K+ finish (Wilson 95% CI) | Ever hit 5K | Mean score | Median | P10 | Worst | Bankrupt | Mean drawdown | Mean decision ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Target DP bets, chart actions | 37.70% (37.28%–38.13%) | 49.92% | 4,096 | 4,200 | 2,100 | −600 | 0.204% | 1,179 | 0.015 |
| Target DP bets, exact endgame | **39.11% (38.68%–39.54%)** | 50.84% | 4,093 | 4,200 | 2,150 | −600 | 0.206% | 1,184 | 1.064 |

The gain was **+1.41 percentage points** (paired 95% CI **+1.27 to +1.55**). The exact endgame was the only success on 975 shoes and chart actions were the only success on 270. Mean final bankroll after the candidate was 4,092.73 chips, and mean bankroll before adding the endgame solver was 4,096.44 chips. The candidate's decision p95 was 0.096 ms while the mean was 1.064 ms because the exact search appears in the long tail. Maximum RSS across the five 10,000-shoe processes was 290,688 KiB. Every process used Node 24.22.1.

`targetActions` is the selected research candidate for 4,000→5,000 under this scenario. Its betting choices balance the gap, horizon, visible cards, and current bankroll, and its late-hand decisions include the payout distribution and the chance of preserving a threshold score. The cutoff and penalty sensitivity runs show how rule changes can alter policy rankings. The current engine preserves a stronger mean, better lower tail, and fewer bankroll failures on its 1,000 matched development shoes. The larger holdout establishes the improvement from exact endgame actions with betting held fixed. With an interval already about 0.28 pp wide for that isolated effect, a further 100,000 shoes on the same two policies was deferred in favor of testing the comparison with the current engine. The production controls and inputs were excluded from the experiment.

Each `heldout-*.csv` records seed index and both terminal scores. `heldout-final-summary.json` contains the rule, model and implementation fingerprints, paired discordance counts, performance and absolute success intervals. The `comparison-*.csv`, `validation-*.csv`, and `screen-*.csv` files contain aligned terminal scores for the earlier samples. Full per-decision examples are in the adjacent JSON audit extracts. The included runner reproduces complete match records and detailed decision logs.

### Fresh direct comparison with the current engine

On 120 additional paired shoes (`8660000–8660119`), the current UI policy finished at 5,000+ on 36 shoes (30.00%) and `targetActions` finished there on 43 (35.83%). The paired gain was +5.83 pp with a 95% interval of −1.96 to +13.63 pp. The mean was 4,238 for current versus 4,010 for the candidate. Mean peak-to-trough drawdown at round settlements was 1,063 versus 1,240 chips. Worst final scores were 1,150 and 600, respectively. This direct fresh check favors the candidate on the primary measure and remains inconclusive at this sample size. The 50,000-shoe estimate supports the narrower claim that exact endgame actions improve the fixed target-betting policy. Current-engine throughput makes the larger direct comparison the next research priority if the rule assumptions are confirmed.
