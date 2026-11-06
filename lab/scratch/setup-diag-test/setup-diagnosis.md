# Setup diagnosis

Engine **B · optimal-8 search + maze-lin-v1c (frozen reference)** on 3 fresh discovery decks (seed 2111020); 156 decisions, 148 with a visible setup, 16 shared continuations.

Baseline mean 8517, SD 321.

| Pattern | Decisions | Games | Mean regret | Impact/game (95% cluster interval) | Evidence |
|---|---:|---:|---:|---:|---|
| `regular21-taken` | 12 | 3 | 2 | 7.3 (-1.6 … 16.2) | weak |

## Largest examples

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

### seed 2111020 index 1 turn 4 — `regular21-taken`

Card 6; score 0; streak 0; holds 2; 48 cards left.
Chosen **6 → col 2** (TWENTY_ONE), best sampled **6 → col 2** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 1 --turn 4 --rollouts 32 --out lab/evidence/replays/setup-1-4.json
```

### seed 2111020 index 1 turn 13 — `regular21-taken`

Card 8; score 400; streak 0; holds 2; 39 cards left.
Chosen **8 → col 2** (TWENTY_ONE), best sampled **8 → col 2** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 1 --turn 13 --rollouts 32 --out lab/evidence/replays/setup-1-13.json
```

### seed 2111020 index 1 turn 20 — `regular21-taken`

Card T; score 1200; streak 0; holds 2; 32 cards left.
Chosen **T → col 3** (TWENTY_ONE), best sampled **T → col 3** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 1 --turn 20 --rollouts 32 --out lab/evidence/replays/setup-1-20.json
```

### seed 2111020 index 2 turn 9 — `regular21-taken`

Card T; score 0; streak 0; holds 2; 43 cards left.
Chosen **T → col 3** (TWENTY_ONE), best sampled **T → col 1** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 2 --turn 9 --rollouts 32 --out lab/evidence/replays/setup-2-9.json
```

### seed 2111020 index 2 turn 12 — `regular21-taken`

Card T; score 400; streak 0; holds 2; 40 cards left.
Chosen **T → col 1** (TWENTY_ONE), best sampled **T → col 1** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 2 --turn 12 --rollouts 32 --out lab/evidence/replays/setup-2-12.json
```

### seed 2111020 index 2 turn 18 — `regular21-taken`

Card A; score 1200; streak 0; holds 2; 34 cards left.
Chosen **A → col 2** (TWENTY_ONE), best sampled **A → col 2** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 2 --turn 18 --rollouts 32 --out lab/evidence/replays/setup-2-18.json
```

### seed 2111020 index 2 turn 26 — `regular21-taken`

Card A; score 2400; streak 0; holds 1; 26 cards left.
Chosen **A → col 4** (TWENTY_ONE), best sampled **A → col 4** (TWENTY_ONE); regret 0.0 (95% lower 0.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 2 --turn 26 --rollouts 32 --out lab/evidence/replays/setup-2-26.json
```

### seed 2111020 index 0 turn 23 — `regular21-taken`

Card A; score 2000; streak 0; holds 1; 29 cards left.
Chosen **A → col 1** (TWENTY_ONE), best sampled **A → col 4** (no clear); regret 6.3 (95% lower -786.0).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 0 --turn 23 --rollouts 32 --out lab/evidence/replays/setup-0-23.json
```

### seed 2111020 index 1 turn 16 — `regular21-taken`

Card T; score 800; streak 0; holds 2; 36 cards left.
Chosen **T → col 2** (TWENTY_ONE), best sampled **STAY col 1, T → col 2** (TWENTY_ONE); regret 15.6 (95% lower -840.7).

```sh
npx tsx lab/research/cli.ts replay --seed 2111020 --index 1 --turn 16 --rollouts 32 --out lab/evidence/replays/setup-1-16.json
```

## Reading this

- `five21-clear-taken` is the opposite direction: clearing a 4-card 18 with a non-3 (800) while a 3 was live, and the continuation says taking the 800 was right.
- `* -abandoned` means the chosen action cleared/broke a lane whose live target was a 21 or five-card 21 and the forced-action lower bound was positive. A single replay is not proof; the pattern interval is the evidence.
- Hindsight is not used here. All values are without-replacement continuations under the fixed safe-greedy policy, or exact expectimax in the 12-card window.
