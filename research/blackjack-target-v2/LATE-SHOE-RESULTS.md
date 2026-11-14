# 3,000-chip Blackjack policy tests

The control is the live practice policy with a 3,000 starting bankroll, 5,000 target, and an automatic finish after a settled hand with four or fewer undealt cards or insufficient funds for another wager. Bets are 200, 350, or 500. Across 32 deterministic shoes, the simulation matched every recommended bet, every recommended action, and every final score of the archived deployed build. This is a practice-rule benchmark. The earlier 39.11% result used the 4,000-chip start and 12-card cutoff.

## Results

Every policy saw the same initial shuffle for each seed. Decisions receive only public state, which can diverge after different plays. The screening range was 9,300,000–9,300,999 and the fresh range was 9,320,000–9,329,999. Calibration used 8,400,000–8,409,999. Terminal score includes the existing ending penalty. Confidence intervals apply to paired target-hit differences on fresh shoes, with the last column adjusted across the four comparisons.

| Policy | Screen 5,000+ (1,000) | Fresh 5,000+ (10,000) | Fresh mean score | Fresh below 2,000 | Fresh gain, adjusted 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Live targetActions | 20.60% | 20.71% | 3,096.93 | 27.21% | Reference |
| Exact late-shoe betting | 21.00% | 21.34% | 3,167.05 | 24.70% | +0.63 pp (+0.43 to +0.83) |
| Upcard-aware future betting | 20.60% | 20.69% | 3,107.07 | 26.89% | −0.02 pp (−0.26 to +0.22) |
| Bankroll-limited doubles and splits | 20.60% | 20.71% | 3,097.14 | 27.25% | 0 observed target changes |
| Earlier target-aware actions | 22.60% | 22.83% | 3,070.86 | 27.30% | +2.12 pp (+1.53 to +2.71) |

## Tested implementations

- **Exact late-shoe betting.** At 5–12 physical cards before the opening deal, with just the two current hidden cards, enumerate the legal stakes and the reachable draw and settlement outcomes. If another round is possible, branch over its two visible opening ranks before taking the best legal stake. Keep the chart policy when the live action search has yet to trigger and use a 24,000-node budget per decision with fallback to live betting. On fresh shoes it completed 8,875 of 13,862 late-offer searches and averaged 18.80 ms across all bets in the parallel run. It converted 63 paired misses to successes with zero losses at the threshold in this sample. Mean score increased by 70.12 chips (unadjusted paired 95% interval +65.03 to +75.22) and below-2,000 finishes fell by 251. Matches unable to fund further play rose from 513 to 538.
- **Upcard-aware future betting.** For continuation states with at most 20 cards before the deal, take an empirical average of the best stake for each player opening card and dealer upcard, using pooled offer frequencies and conditional outcomes from calibration. The current hand still uses the observed ranks and a count tier. It raised average score by 10.14 chips but made 44 new target finishes and lost 46.
- **Bankroll-limited doubles and splits.** Calibrate separate distributions for 0, 1 and 2 affordable extra stake units, with the unrestricted model covering at least three units. Choose a distribution for each candidate stake and each modeled continuation bankroll. There was no change to the target result on any fresh pair. Bankroll-outs fell by 24, while below-2,000 finishes increased by four.
- **Earlier target-aware actions.** With a pre-round bankroll from 3,500 through 6,000 and before the normal action cutoff, enumerate the current hand when up to 12 ranks are unseen, then use the current pooled continuation. Otherwise use the live action policy. Betting is identical to the control at identical states. The new search applied 5,862 times across the fresh shoes and averaged 1.80 ms across all action calls. At the threshold, it produced 390 new successes and lost 178 for a net 212. It cost 26.07 mean score and increased below-2,000 finishes by nine.

For maximizing the 5,000 finish rate, the earlier action search is the best standalone change. For average chips and the below-2,000 rate, exact late betting offers the strongest standalone change. The two were evaluated separately and their combined effect is unmeasured. The test did not deploy any of the variants.

## Reproduce

From the repository root, with dependencies installed, choose an output directory that already exists. The runner checkpoints every 50 shoes and rejects mismatched inputs on resume.

```bash
mkdir -p out
node --import tsx research/blackjack-target-v2/lateBench.ts out/screen 9300000 1000
node --import tsx research/blackjack-target-v2/lateBench.ts out/fresh 9320000 10000
python3 research/blackjack-target-v2/summarizeLate.py 'out/screen.json' 1000 out/screen-summary.json
python3 research/blackjack-target-v2/summarizeLate.py 'out/fresh.json' 10000 out/fresh-summary.json
node node_modules/vitest/vitest.mjs run src/tests/blackjackTargetResearch.test.ts src/tests/blackjackLateExperiments.test.ts
```

The measured run used 100-shoe screen shards and 500-shoe fresh shards. Pass the same parameters with each shard's seed start and output prefix, then pass a glob covering only that cohort to the summarizer. The evidence directory has matched terminal scores, hashes, paired counts, drawdowns, and latency.
