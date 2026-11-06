# Setup diagnosis

Engine **B · optimal-8 search + maze-lin-v1c (frozen reference)** on 24 fresh discovery decks (seed 2111020); 1248 decisions, 1131 with a visible setup, 32 shared continuations.

Baseline mean 8719, SD 1133.

| Mistake pattern | Decisions | Games | Mean regret | Impact/game (95% cluster interval) | Evidence |
|---|---:|---:|---:|---:|---|
| `setup-completion-missed` | 2 | 1 | 743 | 34.6 (-33.2 … 102.3) | moderate |
| `setup-flexibility-lost` | 1 | 1 | 281 | 11.7 (-11.3 … 34.7) | weak |

Correct setup choices observed: `five21-taken` 12, `regular21-taken` 221, `five21-clear-taken` 3. These are not counted as mistakes or added to the impact table.

## Largest examples

### seed 2111020 index 22 turn 16 — `setup-completion-missed`

Card T; score 1200; streak 1; holds 2; 36 cards left.
Chosen **T → col 4** (no clear), best sampled **T → col 2** (TWENTY_ONE); regret 829.7 (95% lower 324.4).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 22 --turn 16 --rollouts 32 --out lab/evidence/replays/setup-22-16.json
```

### seed 2111020 index 22 turn 20 — `setup-completion-missed`

Card T; score 1200; streak 0; holds 1; 32 cards left.
Chosen **T → col 3** (no clear), best sampled **T → col 2** (TWENTY_ONE); regret 656.3 (95% lower 205.5).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 22 --turn 20 --rollouts 32 --out lab/evidence/replays/setup-22-20.json
```

### seed 2111020 index 4 turn 33 — `setup-flexibility-lost`

Card 7; score 4500; streak 1; holds 2; 19 cards left.
Chosen **7 → col 3** (no clear), best sampled **7 → col 1** (no clear); regret 281.3 (95% lower 82.3).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 4 --turn 33 --rollouts 32 --out lab/evidence/replays/setup-4-33.json
```

### seed 2111020 index 5 turn 47 — `regular21-taken`

Card A; score 5650; streak 1; holds 0; 5 cards left.
Chosen **A → col 1** (TWENTY_ONE), best sampled **A → col 2** (no clear); regret 25.0 (95% lower 25.0, exact).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 5 --turn 47 --rollouts 32 --out lab/evidence/replays/setup-5-47.json
```

### seed 2111020 index 0 turn 13 — `regular21-taken`

Card T; score 800; streak 0; holds 2; 39 cards left.
Chosen **T → col 4** (TWENTY_ONE), best sampled **T → col 4** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 13 --rollouts 32 --out lab/evidence/replays/setup-0-13.json
```

### seed 2111020 index 0 turn 17 — `regular21-taken`

Card 7; score 1200; streak 0; holds 2; 35 cards left.
Chosen **7 → col 3** (TWENTY_ONE), best sampled **7 → col 3** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 17 --rollouts 32 --out lab/evidence/replays/setup-0-17.json
```

### seed 2111020 index 0 turn 20 — `regular21-taken`

Card 8; score 1600; streak 0; holds 2; 32 cards left.
Chosen **8 → col 1** (TWENTY_ONE), best sampled **8 → col 1** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 20 --rollouts 32 --out lab/evidence/replays/setup-0-20.json
```

### seed 2111020 index 0 turn 23 — `regular21-taken`

Card A; score 2000; streak 0; holds 1; 29 cards left.
Chosen **A → col 1** (TWENTY_ONE), best sampled **A → col 1** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 23 --rollouts 32 --out lab/evidence/replays/setup-0-23.json
```

### seed 2111020 index 0 turn 24 — `regular21-taken`

Card 5; score 2400; streak 1; holds 1; 28 cards left.
Chosen **5 → col 4** (TWENTY_ONE), best sampled **5 → col 4** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 24 --rollouts 32 --out lab/evidence/replays/setup-0-24.json
```

### seed 2111020 index 0 turn 28 — `regular21-taken`

Card 8; score 3050; streak 0; holds 1; 24 cards left.
Chosen **8 → col 1** (TWENTY_ONE), best sampled **8 → col 1** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 28 --rollouts 32 --out lab/evidence/replays/setup-0-28.json
```

### seed 2111020 index 0 turn 30 — `regular21-taken`

Card 9; score 3450; streak 0; holds 1; 22 cards left.
Chosen **9 → col 2** (TWENTY_ONE), best sampled **9 → col 2** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 30 --rollouts 32 --out lab/evidence/replays/setup-0-30.json
```

### seed 2111020 index 0 turn 31 — `regular21-taken`

Card T; score 3850; streak 1; holds 1; 21 cards left.
Chosen **T → col 4** (TWENTY_ONE), best sampled **T → col 4** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 31 --rollouts 32 --out lab/evidence/replays/setup-0-31.json
```

## Reading this

- `five21-clear-taken` is the opposite direction: clearing a 4-card 18 with a non-3 (800) while a 3 was live, and the continuation says taking the 800 was right.
- `* -abandoned` means the chosen action cleared/broke a lane whose live target was a 21 or five-card 21 and the forced-action lower bound was positive. A single replay is not proof; the pattern interval is the evidence.
- Hindsight is not used here. All values are without-replacement continuations under the fixed safe-greedy policy, or exact expectimax in the 12-card window.
