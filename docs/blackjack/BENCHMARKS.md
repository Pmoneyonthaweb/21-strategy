# Blackjack Arena provisional match benchmark — 2026-10-28

This is an **offline scenario**, not a verified reproduction of the live game. The environment uses one shuffled 52-card deck, 3,000 starting chips, 200/350/500 initial bets, dealer standing on soft 17, 3:2 natural payout, no peek, and a match ending before a new hand when 12 or fewer physical cards remain. It does not simulate a timer. The exact cut and natural payout rules are still unconfirmed. The same fixed, documented basic action policy plays each betting candidate; its split/double decisions are not the exact solver. Candidate policies receive only visible first cards and bankroll, never the shuffled future deck or hidden cards.

Commands from repo root:

```bash
node --import tsx scripts/blackjackBench.ts 2000 1234567 sim-results/blackjack/development-2000.jsonl
node --import tsx scripts/blackjackBench.ts 3000 2234567 sim-results/blackjack/validation-3000.jsonl
npx vitest run src/tests/blackjack*.test.ts
npm run build
```

The first range was used to compare and add a balanced policy. The second range was separate and used to check the frozen set. Both runs use each seed for every policy while allowing their play to consume different later cards. Raw rows contain the seed and each policy's terminal score. The simulator asserts that its dealt-card cursor equals the reducer's physical card count after every settled hand.

| Policy | Development N=2,000 mean | 4,000+ | 5,000+ | Validation N=3,000 mean | 4,000+ | 5,000+ | Validation 10th percentile |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 200 | 2,996 | 5.7% | 0.0% | 3,000 | 5.7% | 0.03% | 2,200 |
| Fixed 500 | 2,975 | 28.9% | 11.9% | 2,993 | 28.7% | 10.8% | 1,000 |
| First-card 200/500 | 3,162 | 18.0% | 1.5% | 3,168 | 16.4% | 2.1% | 2,100 |
| Target 4,000: 500 until reached, then 200 | 2,977 | 33.6% | 2.1% | 3,002 | 33.9% | 2.5% | 1,000 |
| Target 5,000: 500 until reached, then 200 | 2,982 | 29.5% | 13.3% | 2,994 | 29.0% | 12.1% | 1,000 |
| Balanced: 500 with a favorable first-card/upcard pairing; otherwise 350 below 4,000 or 200 above | 3,086 | 25.5% | 3.0% | 3,095 | 24.8% | 3.5% | 1,600 |

On validation, target 4,000 exceeds fixed 500 by **5.23 percentage points** in 4,000+ finishes (paired approximate 95% interval **4.44 to 6.03 points**). Target 5,000 exceeds fixed 500 by **1.33 points** in 5,000+ finishes (paired interval **0.92 to 1.74 points**). These intervals describe uncertainty under this fixed simulator, not uncertainty about its unverified rules. The balanced policy exceeds the first-card policy by **8.43 points** for 4,000+ (paired interval **7.36 to 9.50**) and **1.43 points** for 5,000+ (paired interval **0.96 to 1.91**), but its lower tail is worse.

The target policies deliberately accept a low 10th percentile to raise threshold rates. The balanced policy has a stronger mean and better 10th percentile than the target policies, while reaching 5,000 much less often. These are separate preferences, not a single universal winner. The actual game's timer, cut rule, blackjack payout, peek behavior, and manual input speed could materially change the ordering.

Raw data SHA-256: development `5db60391dd2f45b8862ba27a93836252233b27e20aa58ce826cbb6552e5f7ebd`; validation `a00f1272f36ef3f1c1a29f7b7e3245642fedac2efc7e6a74c1052f6f986da3c5`. Script SHA-256 at this run: `40433b78b519845f779b3857ef95d3bae364fb36894728cf19b774624f105a9b`. Source revision is the draft PR branch including the script and shared `betPolicy.ts` as of this report; Git commit identifiers are in the PR history.

Next: confirm ending/peek/payout rules; independently validate the simulator against more observed matches; implement bankroll-aware finite-shoe action selection and measure decision latency. Freeze a new candidate before evaluating it on a third untouched seed range. Do not tune further on the validation rows reported here.
