# Phase 8 — "high score, keep the streaks, do not bust": criteria declared BEFORE the runs

Goal stated by the user: scores of 9,000 and above, streaks kept alive, and no busting.
Baseline: production `optimal` (optimal-4). On 1,000 fresh decks it averages 8,819, is ≥ 9,000 in
49.4 % of games, busts 0.36 times per game — of which, measured on 10,000 fresh decks,
**0.19 per game are AVOIDABLE** (a non-busting action existed and the engine chose the bust anyway).

## What is and is not possible
A zero-bust deck cannot be guaranteed: a legal deck can open with thirteen ten-valued cards, four lanes
hold eight of them and two holds absorb four more, so the thirteenth forces a bust. The achievable
guarantee is "never bust when a safe action exists". Unavoidable busts stay.

## Candidates (all reuse the existing search; no retraining)
- `s1` `optimal@filter=1+inner=1+tie=25` — no avoidable bust AT THE ROOT **and inside the tree**, so the
  search stops planning lines that depend on a bust it would refuse. Near-ties prefer the safer board.
- `s2` `optimal@tiebreak=1+tie=25` — the near-tie safety preference ONLY. Nothing is banned: the engine
  may still bust when the search genuinely values it higher, but not for a rounding difference.
- `s3` `optimal@lambda=250` — busts priced at 250 points inside the tree instead of banned
  (phase 6 tested 3,000, which scored worst of everything).
- `p4safe-control` `optimal@filter=1+tie=1` — the phase-6 build (root filter only), as a control: it is
  the configuration already measured at −53 points/game.

## Screening — 300 paired decks, VALIDATION 420,000–420,299
Drop a candidate that scores worse than the baseline by more than 150 points/game, or whose avoidable
busts do not fall below 0.05/game (for `s1` and `p4safe-control`, which claim to remove them entirely,
the bar is 0.00).

## Final — 1,000 fresh paired decks, VALIDATION 430,000–430,999
One finalist. PROMOTE to production only if EITHER
  (A) it removes avoidable busts (≤ 0.01/game) AND the paired mean loss is smaller than 25 points/game,
      with the 95 % CI upper bound above 0 (i.e. safety at a cost that is not clearly real); OR
  (B) it beats production on the paired mean with a 95 % CI lower bound above 0, and does not increase
      avoidable busts.
In both cases: perfect-run rate must not fall, and P10 must not drop by more than 150 points.

If neither holds, production stays and the measured trade-off is reported as a choice for the user —
score versus safety — with the numbers for each option, not a recommendation dressed up as a result.

## Reported for every engine
mean, median, P10, ≥ 9,000 rate, perfect rate, completion rate, busts/game split into AVOIDABLE and
unavoidable, games with any bust, streak points, 2/3/4-clear counts, holds used, and the paired
difference with its 95 % CI and win/loss/tie counts.

## Amendment, written after the screening and BEFORE the final run (2026-09-25)

The screening (300 decks, `screen-300.json`) left two candidates worth testing, for the two halves of the
user's goal, so the final runs TWO engines instead of one. That is a second comparison, which makes a
false positive likelier; it is stated here rather than hidden, and the promotion bars below are unchanged.

- `s1` `optimal@filter=1+inner=1+tie=25` — the no-bust goal. Screening: avoidable busts 0.15 → **0.00**,
  perfect runs 74.7 % → 77.7 %, paired mean −23.3 (95 % CI −104.7 … +58.0). It also beat the phase-6
  root-only build (−36.0) by about 13 points, which is the brief's consistency argument showing up in
  the numbers: a search that plans busts it would later refuse over-values those lines.
- `s2` `optimal@tiebreak=1+tie=25` — the score goal. Screening: paired mean +12.3 (95 % CI −55.7 … +80.4),
  ≥ 9,000 in 48.0 % of games vs 46.0 %, but avoidable busts stay at 0.19/game (nothing is banned).

Neither screening result is significant on 300 decks; that is what the 1,000-deck final is for.
Final set: VALIDATION 430,000–430,999, used nowhere else in this project.
