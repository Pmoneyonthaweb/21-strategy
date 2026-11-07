# Hold valuation diagnosis

Engine **B · optimal-8 search + maze-lin-v1c (frozen reference)** on 24 decks (seed 2111030); 1248 decisions, 799 with a legal plain placement AND a legal Hold+placement, 141 sampled with 24 shared continuations and 16 reserve continuations.

Every sampled decision compares the best safe **plain** placement with the best safe **Hold+placement** from the same visible state, paired on the same rank orders. `advantage = best Hold+placement − best plain placement`; positive means spending a Hold now was better.

The **option value** is the sampled worth of one available Hold at the post-placement state (`E[score | h] − E[score | h−1]`, same rank orders). Spending a Hold now is *justified* when the advantage exceeds that option value.

## Spend vs save by stage

| Cards left | Sampled | Mean advantage | Mean value of one saved Hold |
|---|---:|---:|---:|
| 37+ left | 71 | -331.1 | 419.5 |
| 27–36 left | 30 | -215.6 | 394.7 |
| 17–26 left | 18 | -191.1 | 480.2 |
| ≤16 left | 22 | 44.7 | 261.6 |
| **all** | 141 | -230.0 | 397.3 |

## Decisions

- Hold clearly better (advantage lower bound > 0): **4**
- Plain placement clearly better (advantage upper bound < 0): **30**
- Close / inconclusive: **107**
- Spending now beat saving (advantage > option value): **11**
- Saving was worth more than spending: **130**
- Hold beat the plain placement but not its own option cost: **1** (not counted as a mistake)

## Recurring mistakes

| Pattern | Decisions | Impact/game (95% cluster interval) |
|---|---:|---:|
| `hold-missed` (engine saved, spending was better) | 0 | 0.0 (0.0 … 0.0) |
| `hold-premature` (engine spent, saving was better) | 0 | 0.0 (0.0 … 0.0) |

A single replay is not proof. The cluster interval and the count are the evidence; both intervals include zero unless the lower bound is above it.

## Largest examples

### seed 2111030 index 6 turn 2 — save

Board [1] 7   [2] —   [3] —   [4] —; score 0; streak 0; Holds 2; 50 cards left.
Engine **2 → col 2**; best plain **2 → col 2**; best Hold+placement **STAY col 1, 2 → col 1**.
Advantage -1397.9 (95% -2398.0 … -397.8), one saved Hold worth 78.1 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 6 --turn 2 --rollouts 32
```

### seed 2111030 index 15 turn 2 — save

Board [1] 2   [2] —   [3] —   [4] —; score 0; streak 0; Holds 2; 50 cards left.
Engine **7 → col 2**; best plain **7 → col 2**; best Hold+placement **STAY col 1, 7 → col 1**.
Advantage -1347.9 (95% -2061.5 … -634.3), one saved Hold worth 300.0 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 15 --turn 2 --rollouts 32
```

### seed 2111030 index 9 turn 2 — save

Board [1] T   [2] —   [3] —   [4] —; score 0; streak 0; Holds 2; 50 cards left.
Engine **6 → col 2**; best plain **6 → col 2**; best Hold+placement **STAY col 1, 6 → col 1**.
Advantage -1160.4 (95% -1774.6 … -546.2), one saved Hold worth 678.1 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 9 --turn 2 --rollouts 32
```

### seed 2111030 index 21 turn 2 — save

Board [1] 7   [2] —   [3] —   [4] —; score 0; streak 0; Holds 2; 50 cards left.
Engine **3 → col 2**; best plain **3 → col 2**; best Hold+placement **STAY col 1, 3 → col 1**.
Advantage -1156.3 (95% -2117.2 … -195.3), one saved Hold worth 331.3 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 21 --turn 2 --rollouts 32
```

### seed 2111030 index 1 turn 44 — hold-now

Board [1] T T   [2] T T   [3] 5 2   [4] 3; score 5550; streak 0; Holds 1; 8 cards left.
Engine **STAY col 1, 9 → col 1** (spent a Hold); best plain **9 → col 3**; best Hold+placement **STAY col 1, 9 → col 1**.
Advantage 1151.7 (95% 1151.7 … 1151.7), one saved Hold worth 606.3 — spending justified.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 1 --turn 44 --rollouts 32
```

### seed 2111030 index 23 turn 2 — save

Board [1] 5   [2] —   [3] —   [4] —; score 0; streak 0; Holds 2; 50 cards left.
Engine **9 → col 2**; best plain **9 → col 2**; best Hold+placement **STAY col 1, 9 → col 1**.
Advantage -1033.3 (95% -1831.8 … -234.9), one saved Hold worth -528.1 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 23 --turn 2 --rollouts 32
```

### seed 2111030 index 0 turn 10 — save

Board [1] —   [2] 7 T   [3] 2   [4] 8; score 400; streak 1; Holds 1; 42 cards left.
Engine **7 → col 4**; best plain **7 → col 1**; best Hold+placement **STAY col 2, 7 → col 2**.
Advantage -1029.2 (95% -1630.8 … -427.5), one saved Hold worth 1268.8 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 0 --turn 10 --rollouts 32
```

### seed 2111030 index 1 turn 2 — save

Board [1] 4   [2] —   [3] —   [4] —; score 0; streak 0; Holds 2; 50 cards left.
Engine **T → col 2**; best plain **T → col 2**; best Hold+placement **STAY col 1, T → col 1**.
Advantage -989.6 (95% -1884.3 … -94.9), one saved Hold worth 334.4 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 1 --turn 2 --rollouts 32
```

### seed 2111030 index 17 turn 8 — save

Board [1] 7 4   [2] A 9   [3] 3 8   [4] A; score 0; streak 0; Holds 2; 44 cards left.
Engine **2 → col 2**; best plain **2 → col 2**; best Hold+placement **STAY col 2, 2 → col 4**.
Advantage -933.3 (95% -1618.0 … -248.7), one saved Hold worth 387.5 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 17 --turn 8 --rollouts 32
```

### seed 2111030 index 8 turn 2 — save

Board [1] 3   [2] —   [3] —   [4] —; score 0; streak 0; Holds 2; 50 cards left.
Engine **A → col 2**; best plain **A → col 2**; best Hold+placement **STAY col 1, A → col 1**.
Advantage -893.8 (95% -1608.9 … -178.6), one saved Hold worth 600.0 — saving was worth more.

```sh
npx tsx lab/research/cli.ts hold-replay --seed 2111030 --index 8 --turn 2 --rollouts 32
```

## Reading this

- `hold-missed` and `hold-premature` are the two directions of the same comparison; they can both be present and they are not symmetric evidence.
- The option value is an intervention (one fewer Hold) on the fixed safe-greedy continuation. It is a diagnostic of opportunity cost, not a legal move and never a benchmark input.
- The sampled comparison inherits the continuation-policy bias measured by `validate-sampler`; read it with that report.
