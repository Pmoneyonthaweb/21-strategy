# Blackjack target research: composition, continuation, and combined search

Research branch: `research/blackjack-target-v4`. No candidate was deployed. The comparator is the currently hosted private practice policy, `targetActions`, as reproduced by `lateExperiments.ts`; the earlier parity check matched all bets, actions, and scores on 32 deterministic shoes.

## Rules and measurement

One 52-card deck; 3,000 starting chips; target **final score** at least 5,000; legal bets 200, 350, and 500. The simulation stops after a settled hand with four or fewer undealt cards, with less than 200 chips, or at a configured clock. This run has no clock. It applies `100 × max(undealt − 20, 0)` as the final penalty. The model uses stand on soft 17, natural payout 3:2, dealer peek, double on any two cards, and at most two split hands. The natural payout and dealer peek remain unconfirmed live rules; the four-card finish is the private practice setup, not proof of the actual game's end condition. Full scenario and the model/source hashes are saved in [fresh-summary.json](v4-evidence/fresh-summary.json).

The fixed calibration range was 8,400,000–8,409,999. Screening used 9,360,000–9,360,999. The **fresh paired** comparison used 9,380,000–9,389,999, never used for selection or calibration. Each policy receives the same initial shuffle at each seed, with only the public card count, visible cards, bankroll, and legal actions. Gameplay may diverge after a different decision. The primary measure is the final score, including any end penalty, rather than a temporary bankroll peak. Confidence intervals are based on the per-shoe paired difference; the interval in the table below uses Bonferroni adjustment for six screened variants.

| Policy | Screen 5K+ (1,000) | Fresh 5K+ (10,000) | Gain vs live, pp (adjusted 95% CI) | Mean score | Median | P10 | Worst | Bankrupt | Mean drawdown | Mean bet/action ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Live practice `targetActions` | 20.50% | 20.66% | — | 3,093.18 | 3,050 | 850 | −1,200 | 5.08% | 1,449.3 | 0.05 / 0.02 |
| Exact late betting | 20.90% | 21.34% | +0.68 (+0.46 to +0.90) | 3,159.33 | 3,100 | 800 | −1,200 | 5.40% | 1,469.9 | 8.13 / 0.02 |
| Earlier target actions | 21.80% | 22.41% | +1.75 (+1.11 to +2.39) | 3,064.89 | 2,950 | 850 | −1,200 | 5.08% | 1,479.2 | 0.04 / 0.77 |
| Combined earlier actions + exact late betting | 22.00% | **22.89%** | **+2.23 (+1.57 to +2.89)** | **3,134.38** | 3,000 | 800 | −1,200 | 5.40% | 1,500.2 | 8.19 / 0.75 |

Mean final bankroll (before the ending penalty) was 3,100.50 for live and 3,141.70 for combined, a gain of 41.20 chips in final score. Combined reduced finishes below 2,000 from 2,772 to 2,548, while the median and P10 fell by 50 chips each and bankroll-out rose by 32 shoes. The maximum observed drawdown was 4,400 chips under each of these four policies. Combined beat live on 425 paired target outcomes and lost on 202. Against earlier actions alone, combined gained 53 and lost five, for +0.48 pp with an unadjusted paired 95% CI of +0.33 to +0.63 pp. This tests the interaction; the standalone gains should not be simply added.

## Five hypotheses tested

1. **Exact composition for bets.** A 32-world, publicly seeded current-round rollout sampled the precise unseen ranks without replacement and compared all legal bets on matched worlds. It applied when 13–28 cards remained before the opening deal and bankroll was 3,400–6,200. In 1,000 paired screening shoes, 20.00% finished at 5K+, versus 20.50% live; mean score was 3,047.55 versus 3,052.98. Five new hits and ten lost hits. This particular noisy rollout with pooled continuation did not pass screening.
2. **Conditioned card predictions after dealer peek.** On 10,000 separate shoes (seed range 9,350,000–9,359,999), the chart policy encountered 30,886 negative peek events and 4,456 dealer naturals. For the actual hidden card following a negative peek, mean negative log likelihood fell from 2.26385 using unconditional card counts to 2.13919 using the correct conditional distribution; the next physical draw improved from 2.25640 to 2.25371. This is a prediction diagnostic, not a target-hit comparison. The exact solver already conditions on known negative peeks, and this gain assumes the game really performs a peek.
3. **Composition-conditioned continuation.** A deterministic ridge logistic model learned final target outcomes from 27,247 bet decisions over 3,000 training shoes (8,410,000–8,412,999). A second model added public ace/ten densities and bankroll interactions to a bankroll and cards-left baseline. On 18,053 decisions from 2,000 held-out shoes (9,450,000–9,451,999), Brier score changed from 0.115942 to 0.115926 and log loss from 0.366033 to 0.365944. The paired per-shoe Brier difference was −0.000015, 95% CI −0.000114 to +0.000084. This tiny uncertain prediction gain was **not integrated into gameplay**. A separate 48-world full-shoe rollout with a fixed chart/target-gap continuation scored 20.20% in the 1,000-shoe strategy screen versus 20.50% live (three gains, six losses); it was not advanced.
4. **Evaluate bets and actions together.** The two previously successful changes were frozen and combined. Exact late betting branches over legal stakes, revealed opening cards, current outcomes, and possible subsequent rounds in the final 5–12 physical cards, with a 24,000-node budget and a live fallback. Earlier actions enumerate current round outcomes for bankroll 3,500–6,000 and at most 12 unseen ranks, then use pooled continuation. The fresh paired result is in the main table; the combination improves both target rate and mean score relative to live, with the downside distribution noted above.
5. **Adaptive search allocation.** If a late bet's pooled target-probability spread over legal stakes is at most 0.07 and bankroll is 3,500–6,000, raise the exact search limit from 24,000 to 48,000 nodes. On 1,000 screened shoes it had exactly the same 220 target finishes as combined, increased mean score only 0.60 chips, and raised mean bet time from 7.39 to 9.75 ms. Six more late searches completed (888 versus 882). It was rejected at screening and did not consume fresh validation seeds.

## Decision audit

These fresh-seed examples are reproducible but individual sampled outcomes do not prove the recommendation correct. At seed 9,382,552, with 4,000 chips and two undealt cards after the opening deal, live bet 200 and combined bet 500; the exact late solver estimated target probabilities 0, 0, and 0.5 for bets 200, 350, and 500. Final scores were 4,400 and 5,000. At seed 9,382,555, live hit and combined stood; estimated target probabilities were 0.176 versus 0.219 and the final scores were 3,050 versus 5,050. At seed 9,382,581, combined doubled where live stood, estimating 0.091 versus 0.021 with the approximate continuation; the sampled final scores were 2,900 versus 5,000. The latter is a useful reminder that the continuation estimate can be wrong. Additional public states and alternatives are in [decision-audit.json](v4-evidence/decision-audit.json).

## Engineering and next gate

The core Blackjack test suite passed 72 tests; the targeted research suites passed 17 tests. Focused TypeScript checking of the v4 research files passed. The full repository typecheck is blocked in this checkout by two missing unrelated UI modules (`src/components/press` and `src/lib/download`). These are research policy modules only and preserve the production controls. The 10,000-shoe timing used four concurrent workers, so mean decision latency includes contention and should be checked in the actual UI before any release. A separate 100-shoe process for live and combined took 7.86 seconds including startup and model loading; after completion it occupied 344 MB of resident memory and 113 MB of heap (an endpoint observation, not a peak measurement). The evidence stores exact per-shoe terminal scores, scenario, hashes, source, and paired summaries. No 50,000-shoe or 100,000-shoe final confirmation, live latency validation, or alternate-rule sensitivity was run for this combination.

**Recommendation:** Keep the combined policy as the best validated *research candidate* for the specified practice profile. Do not ship it until the uncertain rules and live latency are verified and a larger untouched validation run is completed. The exact composition rollout, learned density adjustment, sampled full-shoe continuation, and extra adaptive budget did not establish a new strategy gain in their tested forms.

## Reproduce

```bash
node --import tsx research/blackjack-target-v2/v4Bench.ts out/screen 9360000 1000 live exactLateBet earlyActions compositionBet shoeContinuation combined adaptive
node --import tsx research/blackjack-target-v2/v4Bench.ts out/fresh-0 9380000 2500 live exactLateBet earlyActions combined
node --import tsx research/blackjack-target-v2/v4Bench.ts out/fresh-1 9382500 2500 live exactLateBet earlyActions combined
node --import tsx research/blackjack-target-v2/v4Bench.ts out/fresh-2 9385000 2500 live exactLateBet earlyActions combined
node --import tsx research/blackjack-target-v2/v4Bench.ts out/fresh-3 9387500 2500 live exactLateBet earlyActions combined
python3 research/blackjack-target-v2/summarizeV4.py 'out/fresh-?.json' 10000 out/fresh-summary.json
node node_modules/vitest/vitest.mjs run src/tests/blackjackV4Research.test.ts src/tests/blackjackTargetResearch.test.ts src/tests/blackjackLateExperiments.test.ts
```

Copy the identical calibrated model JSON to each run prefix as `PREFIX.models.json` before running; otherwise each runner deterministically retrains it from the calibration range. Runs checkpoint every 50 shoes. The model SHA-256 is `4ed887764b2aab66876bd13b29cf0a16958530813c5208c7ccf6215fef679974`; source SHA-256 is `2b0f22b7bafcb2375d0cde7ac800cc72451f7981b70d668d69bba44a02637798`.
