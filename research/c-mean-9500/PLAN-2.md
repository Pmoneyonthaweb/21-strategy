# Fixed confirmation of the combined candidate

Written 2026-11-17 after all 21 screen configurations (baseline plus 20 variants) and the first 400-pair confirmation completed. This file is committed before generating any game on the second confirmation set.

The first selected candidate, `holdsPrecise`, failed confirmation: 8,874 versus baseline C 8,880.75, paired difference -6.75, paired 95% bootstrap interval [-72.13, +55.38]. Its settings are not promoted.

On the 80-deck development screen, the strongest candidate was `combined`: 8,965 versus 8,780.625, +184.375 with an unadjusted interval [+5.625, +421.25]. This is selection-biased exploratory evidence, not confirmation. The original requested mean of 9,500 has not been reached.

## Frozen configurations

- Baseline: `optimal@m=maze-lin-v2a` at commit `3dedb57178bde5dfa4567fce57bbb9f10f5b923b`, no overrides.
- Candidate: same model and rules, with `innerHoldsMaxPly: 2`, `tieEpsilon: 0`, `endgameTarget: undefined`, and endgame `{maxCards: 13, maxExpanded: 80000, ponderExpanded: 2000000, reductions: true}`. This is exactly the `combined` key in `run.mjs`. No training or parameter changes are allowed during confirmation.
- Same information restriction and no-avoidable-bust policy as original C. No future card or seed is available to the policy.

## Fixed data and analysis

- 400 paired deals: set seed **19300001**, absolute indices **0–399**.
- Eight shards of 50 per configuration, with identical shard boundaries. Separate fresh processes; all games retained, including errors.
- Write output to `results/confirm2/base-<0..7>.json` and `combined-<0..7>.json`.
- No game from this set has previously been generated, scored or used for tuning in this task.
- Mean score is primary. Compute the paired mean and a 95% percentile paired-bootstrap interval (10,000 replicates, analysis seed 950017). Secondary: median, P10, rates at 9,000/9,500/10,000, perfect/completion rates, failed games, avoidable busts and score/card accounting.
- Report the outcome at exactly 400 pairs regardless of its direction. Do not extend the sample or select another candidate using these results.

To call it a demonstrated mean-score improvement, require the paired lower 95% bound to exceed zero, no failed games or avoidable busts, P10 no more than 100 below baseline, and below-6,000 count no more than baseline × 1.2 + 2. A live deployment additionally needs a latency assessment on the actual worker path. No app default is changed by this research run.

Report the observed mean and its interval against 9,500 separately. A positive improvement is not equivalent to reaching the requested target.
