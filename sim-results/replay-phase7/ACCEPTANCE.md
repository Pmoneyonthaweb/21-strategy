# Phase 7 engine screening — acceptance criteria, declared BEFORE the runs

Production engine: `optimal` (= optimal-4 = p4). Everything below is measured on decks no engine
has been tuned or selected on (VALIDATION 400,000+; earlier work used 0–120,000 and 300,000–319,999).

## Candidates (all config-only; no new search code, no retraining)
- `c-close`  `optimal@close=200+boost=4` — targeted deeper evaluation of CLOSE root decisions
  (a bigger budget only when the two best moves are within 200 points, instead of 100/×2).
- `c-easy`   `optimal@easy=150` — stop deepening only on a clearer lead (150 instead of 300),
  i.e. spend the budget on decisions that are not obvious.
- `c-tie`    `optimal@filter=1+tie=25` — risk-aware tie handling: when two root moves are within
  25 points, prefer the one that does not bust immediately. NOT the phase-6 blanket rule
  (that was `tieEpsilon` 1 with the filter always on, measured at −53 points/game).

## Screening (100 paired decks, VALIDATION 400,000–400,099)
Purpose: catch bugs and clearly bad candidates. No promotion decision is made here.
A candidate is dropped if its paired mean is worse than the baseline by more than 100 points,
or its average busts are worse by more than 0.10, or it errors.

## Final test (1,000 fresh paired decks, VALIDATION 410,000–410,999)
At most ONE finalist, chosen from the screening, is run against production on decks used nowhere else.

PROMOTE only if ALL of:
1. paired mean difference > 0 AND the lower bound of its 95 % confidence interval > 0;
2. average busts not worse by more than 0.05 per game;
3. P10 (the bad-game tail) not worse by more than 100 points;
4. perfect-run rate not worse by more than 1 percentage point;
5. live decision latency unchanged in kind (config-only candidates keep the same node and time
   budgets; a candidate that spends more nodes must still fit the 28 ms live budget).

Otherwise: KEEP optimal-4 and report the result as-is. No re-rolling on other decks, no
cherry-picking a seed, no 10,000-deck fishing expedition.
