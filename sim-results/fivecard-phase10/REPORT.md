# Phase 10 — "go for five-card 21s instead of short 21s": tested, rejected

Date: 2026-09-26. 300 paired decks, VALIDATION 460,000–460,299 (never used before), every game scored with the
real rules. Criteria were written before the run (`ACCEPTANCE.md`). Per-game data: `screen-300.json`.

Each candidate is the production engine (optimal-6) deciding with different BELIEVED hand values
(`scripts/engines.ts`, overrides `p21` / `p5` / `p521`): its search and its exact 12-card endgame plan with those
values, while the game pays the real ones. The learned value model at the search leaves is unchanged.

## Result

| | production | chase-mild | chase-strong | short-half | five-first | five-only |
|---|---:|---:|---:|---:|---:|---:|
| engine string | `optimal` | `@p5=1100+p521=1500` | `@p5=1600+p521=2500` | `@p21=200` | `@p21=-2000` | `@p21=-100000+filter=0+inner=0` |
| **Average** | **8,742** | 8,496 | 8,003 | 8,583 | 2,108 | 1,942 |
| vs production (95 % CI) | — | **−247** (−375 … −118) | **−740** (−908 … −571) | −160 (−322 … +3) | −6,634 | −6,800 |
| Games won : lost | — | 88 : 139 | 76 : 208 | 129 : 150 | 0 : 300 | 0 : 300 |
| Median / P10 | 9,000 / 7,150 | 8,800 / 6,600 | 8,150 / 6,100 | 8,800 / 6,500 | 2,000 / 800 | 1,800 / 800 |
| ≥ 9,000 / ≥ 10,000 | 50.7 % / 15.0 % | 41.3 % / 9.3 % | 27.3 % / 6.7 % | 44.3 % / 17.0 % | 0 / 0 | 0 / 0 |
| Short 21s / game | 13.11 | 12.11 | 10.59 | 11.80 | 0.42 | 0.00 |
| Five-card hands / game | 0.80 | 0.79 | 0.71 | 0.93 | 1.16 | 1.25 |
| **Five-card 21s / game** | 0.61 | 1.03 | **1.57** | 0.97 | 0.97 | 0.89 |
| Streak bonus / game | 1,458 | 1,281 | 1,050 | 1,403 | 24 | 17 |
| Busts / game | 0.31 | 0.41 | 0.64 | 0.42 | 3.00 | 3.00 |
| Perfect (no-bust) decks | 77.3 % | 69.3 % | 55.3 % | 72.3 % | 0 % | 0 % |
| Cards scored / game | 44.75 | 43.94 | 42.00 | 43.63 | 12.06 | 10.88 |

The idea WORKS at what it aims for — chase-strong makes 2.6 × as many five-card 21s (1.57 vs 0.61 per game) — and
loses anyway: each extra five-card 21 cost about two and a half short 21s (−2.52 short 21s for +0.96 five-card
21s per game), broken chains and a higher bust risk. "Never make a short 21" is a disaster: 300 of 300 games end
on a third bust, around card 34 (cards scored + stranded + held + busted = 34 of 52).

## Why (the arithmetic, independent of any engine)

- **A deck cannot hold many five-card hands.** Five cards must total 21 or less, so k five-card hands need 5k
  cards summing to at most 21k. The 30 smallest cards of a deck sum to 128 > 6 × 21 = 126, so no deck — sorted
  however you like — holds more than **5** five-card hands. Five five-card 21s are worth 5,000; production already
  earns ~5,200 from short 21s alone, plus ~1,460 of streak bonus and ~770 of Perfect bonus.
- **The sixteen tens have nowhere else to go.** A five-card hand can contain at most one ten (the other four
  cards must then sum to at most 11); a 21 can absorb two (10 + 10 + A). Refusing short 21s leaves lanes stuck at
  17–20 with 2–4 cards; the next ten busts everywhere and the two STAYs run out by card 12.
- **The streak pays for tempo.** A short 21 clears a lane in 2–3 cards; a five-card hand needs 5. Faster clears
  mean more lanes ready at the same time and more 2-, 3- and 4-in-a-row bonuses (+250 / +500 / +1,000). Chasing
  five-card hands cut the streak bonus by 177–408 points per game.

## Verdict

Rejected at every strength. The production engine already takes a five-card 21 when it is worth it (0.61 per
game, plus 0.80 five-card hands), exactly where the search values it higher than the short 21 plus the tempo.
The only variant within noise of production, short-half (−160, CI −322 … +3), has a higher spread — more games
≥ 10,000 (17.0 % vs 15.0 %) but a lower average, median and floor — which is the "chance at a high score" the
user has said they do not want.
