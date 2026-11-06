# Decision diagnosis

Engine **B · optimal-8 search + maze-lin-v1c (frozen reference)** (`95126ced9cac`) on 12 `discovery` decks (seed 2111011, indices 0–11).

- 624 decisions, 23 with actionable evidence (32 shared without-replacement continuations, or exact expectimax in the 12-card window).
- Baseline mean 8729, SD 1256, median 8800, P10 7150.

## Patterns

| Pattern | Decisions | Games | Per game | Mean regret | Impact/game (95% cluster interval) | Evidence |
|---|---:|---:|---:|---:|---:|---|
| `root-ordering` | 15 | 8 | 1.25 | 452 | 565 (344 … 799) | moderate |
| `dead-lane-hold` | 2 | 2 | 0.17 | 564 | 94 (78 … 110) | weak |
| `missed-hold-reset` | 2 | 2 | 0.17 | 480 | 80 (73 … 87) | weak |
| `endgame-ordering` | 2 | 2 | 0.17 | 215 | 36 (10 … 62) | weak |
| `endgame-target-tradeoff` | 2 | 2 | 0.17 | 22 | 4 (3 … 4) | weak |

Observed decisions by primary label (including actionably insignificant tails): `root-ordering`: 612/12 games, `dead-lane-hold`: 2/2 games, `endgame-ordering`: 3/3 games, `missed-hold-reset`: 2/2 games, `endgame-target-tradeoff`: 2/2 games, `late-forced-bust`: 3/3 games.

## Largest examples

### seed 2111011 index 7 turn 42 — `endgame-ordering`

Board: [1] 8   [2] T   [3] 2 2 4   [4] —

Card 2; score 6050; streak 0; holds 1; 10 cards left.
Chosen **2 → col 4**; best sampled **2 → col 3**; regret 373 (95% lower 373, exact true).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 7 --turn 42 --rollouts 32 --out lab/evidence/replays/2111011-7-42.json
```

### seed 2111011 index 8 turn 23 — `root-ordering`

Board: [1] 5 8   [2] 6 T   [3] 3 6   [4] —

Card 6; score 2900; streak 1; holds 2; 29 cards left.
Chosen **6 → col 4**; best sampled **6 → col 3**; regret 589 (95% lower 253, exact false).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 8 --turn 23 --rollouts 32 --out lab/evidence/replays/2111011-8-23.json
```

### seed 2111011 index 1 turn 38 — `root-ordering`

Board: [1] 9   [2] 2 2   [3] 6   [4] —

Card A; score 4500; streak 0; holds 0; 14 cards left.
Chosen **A → col 2**; best sampled **A → col 4**; regret 480 (95% lower 239, exact false).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 1 --turn 38 --rollouts 32 --out lab/evidence/replays/2111011-1-38.json
```

### seed 2111011 index 0 turn 32 — `root-ordering`

Board: [1] 2 2   [2] 5 T   [3] 5 5 7   [4] A

Card A; score 3700; streak 0; holds 2; 20 cards left.
Chosen **A → col 1**; best sampled **A → col 3**; regret 588 (95% lower 220, exact false).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 0 --turn 32 --rollouts 32 --out lab/evidence/replays/2111011-0-32.json
```

### seed 2111011 index 9 turn 23 — `root-ordering`

Board: [1] A A 2   [2] 5 T   [3] 7   [4] 7

Card 10; score 2250; streak 0; holds 2; 29 cards left.
Chosen **T → col 3**; best sampled **T → col 1**; regret 570 (95% lower 147, exact false).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 9 --turn 23 --rollouts 32 --out lab/evidence/replays/2111011-9-23.json
```

### seed 2111011 index 0 turn 29 — `dead-lane-hold`

Board: [1] 2   [2] 5 T   [3] 5 5 7   [4] T T

Card 2; score 3300; streak 0; holds 2; 23 cards left.
Chosen **2 → col 1**; best sampled **STAY col 4, 2 → col 4**; regret 466 (95% lower 146, exact false).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 0 --turn 29 --rollouts 32 --out lab/evidence/replays/2111011-0-29.json
```

### seed 2111011 index 7 turn 19 — `root-ordering`

Board: [1] 5 9   [2] T   [3] —   [4] T 9

Card A; score 1850; streak 0; holds 1; 33 cards left.
Chosen **A → col 2**; best sampled **A → col 3**; regret 261 (95% lower 139, exact false).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 7 --turn 19 --rollouts 32 --out lab/evidence/replays/2111011-7-19.json
```

### seed 2111011 index 5 turn 5 — `root-ordering`

Board: [1] 9   [2] —   [3] 7   [4] —

Card 10; score 400; streak 1; holds 2; 47 cards left.
Chosen **T → col 2**; best sampled **T → col 3**; regret 448 (95% lower 99, exact false).

```sh
npx tsx lab/research/cli.ts replay --seed 2111011 --index 5 --turn 5 --rollouts 32 --out lab/evidence/replays/2111011-5-5.json
```

## Reading this

- `hindsight` values in a replay use the real deck suffix and are diagnosis only. They never enter a ranking, a benchmark, or a live decision.
- A positive regret on one decision is not proof of a bad move. Patterns are ranked by clustered per-game impact, which still does not prove that a fix will raise the mean.
- `endgame-target-tradeoff` is not an error: the production exact endgame deliberately trades mean score for P(final ≥ 9,000).
