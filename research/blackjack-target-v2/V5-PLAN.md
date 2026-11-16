# Blackjack v5 confirmation protocol

Parent comparator: the v4 combined research policy, using the unchanged 3,000-chip start, 5,000 final-score threshold, legal 200/350/500 stakes, four-card finish after settlement, and no clock. Dealer peek and 3:2 player natural remain provisional rules. No deployment is authorized.

The five frozen v5 variants were screened on paired seeds 9,500,000–9,500,999. Only `wideActions`, which extended the approximate target-aware action search to 13–14 unseen cards, advanced. Four others did not show a worthwhile target gain in screening. The first fresh comparison used paired seeds 9,520,000–9,529,999 and gave 2,261 versus 2,236 target finishes; the family-adjusted 95% interval crossed zero.

Before reading the final confirmation, the candidate and test are fixed:

- New paired confirmation seeds: 9,540,000–9,589,999 (50,000 shoes), disjoint from calibration, screening, and the first fresh comparison.
- Both policies receive the same deterministic shuffle per seed and only public state. Record final score after the ending penalty.
- Primary endpoint: mean paired difference of indicators `score >= 5000`.
- Accept `wideActions` as a research successor only if the Bonferroni-adjusted 95% interval for the five screened variants has a lower bound above zero, all decisions are legal, and mean action time stays below five milliseconds in this benchmark. Report mean, median, P10, worst, drawdown, bankroll-out, and latency whether accepted or rejected.
- If the interval includes zero, retain v4 combined. Do not optimize or redefine the candidate using these confirmation seeds.

The confidence interval uses a normal approximation to the paired per-shoe differences and a two-sided family-wise 0.05 threshold. The software checkpoints every 50 shoes and rejects mismatched configuration hashes on resume.
