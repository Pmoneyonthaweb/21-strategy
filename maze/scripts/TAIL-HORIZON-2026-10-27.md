# Maze engine: six-card versus twelve-card training labels

October 27, 2026. Research branch: `research/maze-loop-automation`. Production Premium baseline remains `maze-lin-v1c` (B).

## Question and method

The `gen-v5` trainer stops rollout labels after six future cards and fills in the remainder with the `maze-lin-v2a` value model. I reconstructed 18 sampled decisions from units 0–3 (12 source games, game indices 300000–300011), spanning 18–50 cards remaining. Each move was evaluated with the same first 16 sampled future card orders under H=6, H=12, and complete continuation rollouts. Each horizon uses the same policy and luck correction. The generator's stored H=6 returns were reproduced exactly for the first 16 futures (maximum absolute difference 0). A full K=16 rollout is a noisy reference, not an optimal-move oracle.

The 18 pairs `(unit, line index)` were (0,0), (0,1), (0,2), (0,3), (0,7), (0,8), (1,0), (1,3), (1,11), (1,17), (1,18), (2,1), (2,7), (2,13), (3,0), (3,3), (3,8), (3,16). The three apparent H=12 corrections were rechecked with a separately derived seed (salt 742019) and K=64; the correct cases were (0,0), (0,1), and (1,18). An initial recheck accidentally used (1,11) instead of (1,18); its result is excluded from the three-case conclusion.

## Results

| Measure, 18 decisions / K=16 | H=6 | H=12 |
|---|---:|---:|
| Move choice different from full rollout | 7 | 4 |
| Average score gap of chosen move under full rollout | 85.7 | 33.7 |
| Mean absolute action-advantage difference versus full | 120.1 | 121.7 |
| Label compute for this sample | 36.7 seconds | 61.9 seconds |

The apparent average gap reduction was 52.0 points *per selected decision under the noisy full-rollout reference*, not an improvement in game score. The paired bootstrap over 18 selected positions was [0, 129.6]. H=12 took 1.68 times the H=6 compute here; complete rollout took 148.7 seconds. The action-advantage error did not improve.

On all three decisions where H=12 had appeared to correct H=6, the independent K=64 recheck picked the **same move under H=6, H=12, and full rollout**. Thus zero of three apparent corrections replicated. This is a selected-case check, not a population estimate.

## Decision

Do not change the training horizon or promote a new engine from these results. The original K=16 comparison overstated a benefit that disappeared under independent futures. The next useful experiment should improve label precision on *independent* close decisions, with enough futures to resolve ranking uncertainty, and then train one candidate and compare complete games on fresh paired decks. Keep game score, low-tail performance, Perfect rate, avoidable busts, and live latency as promotion gates. No score gain is claimed from this label probe.

Reproduction: `node --import tsx maze/scripts/probeTailBias.ts <unit.jsonl.gz> <line-index> 16 [seed-salt]`; summarize JSONL with `python maze/scripts/analyzeTailBias.py <probe.jsonl>`. Probe script and analyzer are committed on the research branch at commits `6daf03c` and `9370402`.
