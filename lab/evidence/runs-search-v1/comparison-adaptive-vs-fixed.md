# Adaptive vs fixed compute — paired comparison

Plan **search-round-v1**, 400/400 matched pairs.

- Adaptive: `close-boost-4` — production 2× close-decision boost raised to 4×.
- Fixed: `fixed-nodes-matched` — uniform 25700 node cap, no close boost.

**Paired mean difference (adaptive − fixed): 18.0 points/game** (95% CI -40.8 … 81.0, SE 30.9).
Deck pairs: 44 wins / 322 ties / 34 losses. Direction: **INCONCLUSIVE**.

| Metric | Fixed | Adaptive |
|---|---:|---:|
| Mean score | 8875.6 | 8893.6 |
| Median | 9000.0 | 9050.0 |
| P10 | 7200.0 | 7150.0 |
| Search nodes/game | 442236 | 436114 |
| Node ratio (adaptive/fixed) | | 0.986 |
| Close boosts/game | 0.0 | 15.3 |
| Policy ms/game | 4743 | 4381 |
| Games with a bust | 21.8% | 22.0% |
| Perfect decks | 78.3% | 78.0% |
| Completed | 99.0% | 99.0% |

## Reading this

- This is the predeclared primary test. If adaptive does not beat the equal-node fixed control, the gain is from doing more work, not from allocating it to close decisions.
- The node ratio is measured, not assumed. A ratio far from 1 means the match failed and the comparison is not equal-compute.
- These are screening decks (search-tuning); the confirmation set is untouched.

