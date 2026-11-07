# Earlier-game continuation sensitivity

Engine **B · optimal-8 search + maze-lin-v1c (frozen reference)** on 16 decks (seed 2111030); 32 sampled pre-endgame decisions (6th eligible decision, at most 3 per game), 16 shared continuations per action, search continuation at 300 nodes. 16 skipped.

Each action is valued twice from the same visible state on the same rank orders: once with the fixed safe-greedy continuation used by every replay, once with the production search at a small node budget (no exact endgame). `gain = best action − recorded action` under each policy.

| Metric | Value |
|---|---:|
| Mean greedy gain | 216.7 |
| Mean search gain | 109.5 |
| Mean difference (search − greedy) | -107.2 |
| 95% interval of that difference | -204.4 … -10.0 |
| Mean absolute difference | 173.2 |
| Same argmax under both policies | 40.6% |
| Decisions with greedy gain > 100 | 40.6% |
| Decisions with search gain > 100 | 28.1% |

## Reading this

- A negative mean difference means the greedy continuation inflated the apparent local regret. That is the policy-error direction the exact-window check cannot see.
- This is a policy sensitivity measure, not a validation: the search continuation is itself a policy. A claim that survives here is "not greedy-specific", not "correct".
- The interval is paired over decisions, so it answers whether the inflation is systematic in this sample, not whether any single replay was wrong.
