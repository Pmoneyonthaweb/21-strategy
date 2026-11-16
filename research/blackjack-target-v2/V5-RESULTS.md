# Blackjack v5 lookahead experiments

**Decision: retain the v4 combined policy.** The v5 wider-action candidate produced a small positive raw target count, but its independent 50,000-shoe confirmation did not meet the [predeclared acceptance gate](V5-PLAN.md). Its average final score and lower-tail finish count worsened. No live or production engine was changed.

## Configuration and method

The comparator is the v4 combined research policy (earlier target-aware actions plus exact late-shoe bets), with 3,000 starting chips, 5,000 target final score, 200/350/500 legal stakes, one deck, and automatic finish after a settled hand with four or fewer undealt cards or too little money for another wager. No clock. Final score includes the ending penalty. Dealer peek and 3:2 naturals remain unconfirmed rules. The complete scenario, deterministic source hash `d86781967ef6d8146da07b5b478e5bcffbac8476a8d4047d806c4e951f722d90`, and calibration-model hash `4ed887764b2aab66876bd13b29cf0a16958530813c5208c7ccf6215fef679974` are in the evidence summaries. All policies receive the same initial shuffle per seed and only the public state.

Calibration: 8,400,000–8,409,999. Screening: 9,500,000–9,500,999. First fresh comparison: 9,520,000–9,529,999. **Independent final confirmation: 9,540,000–9,589,999.** The policy and acceptance rule were frozen before final confirmation.

## Candidate screen (1,000 paired shoes)

| Candidate | 5K+ finishes | Mean score | Mean bet/action time (ms) | Net target finishes vs v4 |
| --- | ---: | ---: | ---: | ---: |
| v4 combined | 214 | 3,120.45 | 8.20 / 0.80 | Reference |
| Coupled late bet and target actions | 215 | 3,120.90 | 16.01 / 0.79 | +1 |
| Exact future match at late actions | 214 | 3,127.45 | 8.15 / 5.71 | 0 |
| Both coupled bet and exact future action | 215 | 3,127.50 | 16.09 / 5.70 | +1 |
| **Wider action search (13–14 unseen)** | **220** | 3,120.38 | 8.09 / 1.51 | **+6** (13 new, seven lost) |
| Split-focused search budget | 214 | 3,118.45 | 8.05 / 1.84 | 0 (one gained, one lost) |

Only the wider-action search advanced. The coupled bet action search often hit its node budget and fell back to the v4 bet, so increasing computation in that form changed little. Exact match action search added substantial latency without target gain in this screen.

## Held-out and final confirmation

The first 10,000 fresh paired shoes produced 2,261 wider-action target finishes versus 2,236 v4 finishes: +0.25 percentage points. The family-adjusted interval for five screened variants was −0.066 to +0.566 points. Its mean score was 3,101.72 versus 3,105.60, with mean action time 1.35 versus 0.75 ms. This ambiguous result triggered the previously specified 50,000-shoe confirmation.

| Policy, final confirmation | 5K+ success | Mean score | Mean bankroll | Median | P10 | Worst | Below 2K | Bankrupt | Mean drawdown | Mean bet/action time (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v4 combined | 11,204 / 50,000 = **22.408%** | **3,124.35** | 3,133.21 | 3,000 | 800 | −1,500 | 12,390 | 2,739 | **1,501.99** | 9.28 / **0.87** |
| Wider actions | 11,261 / 50,000 = 22.522% | 3,119.70 | 3,128.56 | 3,000 | 800 | −1,500 | 12,492 | 2,739 | 1,509.86 | 9.25 / 1.62 |

The observed target difference was **+0.114 percentage points** (453 shoes switched from miss to hit; 396 from hit to miss). The unadjusted paired 95% interval is approximately **−0.0002 to +0.2282 points**. The predeclared five-variant family-adjusted interval is **−0.0361 to +0.2641 points**, which includes zero. Mean final score fell **4.65 chips** (paired 95% interval −7.27 to −2.03), while below-2,000 finishes increased by 102 and action latency rose about 0.76 ms. The candidate met the latency limit but **failed the target-probability evidence gate**.

## Decision audit

The widened solver sometimes chose a double with higher approximate target value. On first fresh seed 9,520,079, v4 hit while v5 doubled from a 4,000-chip bankroll with 12 undealt cards; the v5 approximate target estimates were 0.398 for hit and 0.573 for double. The observed final scores were 4,500 and 5,300. On seed 9,520,353, v4 hit while v5 doubled from 4,100 chips with 13 undealt cards; the estimates were 0.398 and 0.406, but the sampled final scores were 5,650 and 2,400. Individual outcomes do not establish decision quality. The examples expose how small, uncertain continuation differences can drive additional doubles. Public states and alternatives are in [decision-audit.json](v5-evidence/decision-audit.json).

## Recommendation and limits

Keep **v4 combined** as the best supported research policy for this rule profile. The 50,000-shoe confirmation did not show a dependable target gain from the wider 13–14-card action window, and it worsened the mean and below-2,000 finish count. This negative result narrows the next research target to improving the continuation value itself or estimating per-decision uncertainty, rather than merely expanding the same approximation to more cards.

The four targeted research suites passed 19 tests, and focused TypeScript checking of v5 source/tests passed. The live UI and automation timing were not validated. No rule sensitivity or production deployment occurred. The final 50,000-shoe [summary](v5-evidence/confirm-summary.json) includes scenario, hashes, paired intervals, latency, and terminal-score shard checksums.

## Reproduction

```bash
node --import tsx research/blackjack-target-v2/v5Bench.ts out/screen-0 9500000 250 combined coupledBet exactAction coupledBoth wideActions splitFocus
node --import tsx research/blackjack-target-v2/v5Bench.ts out/fresh-0 9520000 2500 combined wideActions
node --import tsx research/blackjack-target-v2/v5Bench.ts out/confirm-0 9540000 6250 combined wideActions
python3 research/blackjack-target-v2/summarizeV5.py 'out/confirm-?.json' 50000 out/confirm-summary.json
```

Repeat the screen at offsets of 250 for four shards, fresh at offsets of 2,500 for four shards, and confirmation at offsets of 6,250 for eight shards. Each runner checkpoints every 50 shoes and can resume unchanged. Reuse the identical calibration model file at `PREFIX.models.json` or allow deterministic retraining from the specified calibration seeds.
