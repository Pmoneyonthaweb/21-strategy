# Persistent-streak 21 experiment

## Rules used

This is a separate game preset. It uses Triumph's 52-card deck, four columns, two Holds, three lives, 400 points for a 21, 800 for five cards (including a five-card 21), 600 for three 7s, and 1,000 for a completed perfect deck. Awards do not stack. The new game's streak bonus is 0 / 250 / 500 / 1,000 for clears 1 / 2 / 3 / 4 and every clear after that. Ordinary placements preserve the streak; a bust or Hold resets it. There is no game clock or time award. The other awards are carried over from the user's confirmation and should be checked against a live scoring screen.

## Why a 25,000 average is impossible under these rules

Only Ace + ten can make a two-card 21, so a 52-card deck contains at most four two-card clears. Every other scoring clear needs at least three cards. Let `n` be scoring clears, `a ≤ 4` the two-card clears, and `f` the five-card clears. Then `3n − a + 2f ≤ 52`, with `a + f ≤ n`; thus `n ≤ 18`. Every ordinary 21 pays 400. A five-card clear can add at most 400 above that, and at most one three-7s clear can add 200. A streak of `n` clears can earn at most `250 + 500 + 1000(n − 3)` when `n ≥ 3`, achieved only if there is no reset. A perfect deck can add at most 1,000.

Maximizing those generous terms over the allowed integer `n, a, f` gives **24,550 points**, at `n = 18, a = 4, f = 1`. This is an upper bound, not a claim that such a deck and play sequence exist. Busts, Holds, stranded cards, and unavailable ranks only lower the achievable score.

## Model and development screen

`persistent-streak-v2` was fitted under the new rules using 1,000 training games, 24 rollouts per sampled state, and 17,369 sampled states. Held-out state-value R² was 0.7825. The baseline old experimental model was tested only as an explicitly untagged transplant; its weights were learned for another streak rule and were not shipped.

All development runs used identical shuffled decks, seed 7,234,511, indices 0–39, five worker threads, actual new-game scoring. Scores below are descriptive; this set selected the candidate.
Full per-deck scores and paired differences are in `sim-results/persistent-streak/dev-old40.json` and `dev-new40.json`; the training fit and validation are in `sim-results/training/persistent-streak-v2.json`.

| Policy | Mean | Difference from fast (paired 95% CI) |
| --- | ---: | ---: |
| Fast heuristic | 16,926 | reference |
| Old maze model transplanted | 17,490 | +564 [−541, +1,668] |
| Old maze model, deeper search | 17,883 | +956 [−163, +2,075] |
| Old production model transplanted | 17,019 | +93 [−1,352, +1,536] |
| New trained model, standard search | 17,631 | +705 [−364, +1,774] |
| New trained model, deeper search | **18,200** | **+1,274 [+178, +2,370]** |

Deeper search uses 24,000 nodes and a 120,000-state exact endgame attempt from 12 cards, with the 9,000-point target bonus removed. The live preset allows 80 ms per foreground decision and uses the deeper background budget. Its observed live decisions may differ from the fixed-node simulation on some positions.

## Fresh 120-deck confirmation

The development decks above were not reused. The confirmation used seed 7,234,511 at indices 10,000–10,119, five worker threads, with all policies scored on exactly the same decks. Raw per-deck scores are in `sim-results/persistent-streak/confirm120.json`.

| Policy | Mean | Paired difference versus fast (95% CI) | Perfect runs |
| --- | ---: | ---: | ---: |
| Fast heuristic | 16,273 | reference | 74.2% |
| Old maze transplant, deeper search | 17,582 | +1,309 [+571, +2,048] | 80.0% |
| **New tagged model, deeper search** | **17,588** | **+1,316 [+602, +2,030]** | 76.7% |

The new model and transplanted old maze model differed by only +7 points per game (paired 95% CI [−663, +676]), so this sample does not establish which search model is better. The new model is selected for the app because it was trained and tagged for the new rules; the old maze model's rules tag is incompatible. None of the 120 tested decks reached 25,000; the largest observed score for the new model was 23,150. These results estimate the fixed-node simulator, not a live game played through an external client.

## Reproduction

```bash
node --import tsx scripts/persistentStreakBound.ts
node --import tsx scripts/persistentStreakBenchmark.ts --games 40 --threads 5 --engines fast,maze-transplant,maze-deep,optimal-transplant --out dev-old.json
node --import tsx scripts/persistentStreakBenchmark.ts --games 40 --threads 5 --engines fast,new-v2,new-v2-deep --out dev-new.json
node --import tsx scripts/persistentStreakBenchmark.ts --games 120 --start 10000 --threads 5 --engines fast,maze-deep,new-v2-deep --out confirm.json
```

The benchmark `--start 10000` range is independent of the development range. The original Triumph preset and its saved games are unchanged.
