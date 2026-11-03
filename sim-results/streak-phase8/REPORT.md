# Phase 8 — "very high scores, keep the streaks, do not bust"

Date: 2026-09-25. Starting point: `optimal-4` (phase-4 search, model `streak-full-v2`, no safety rule).
Criteria were written down before the runs — `ACCEPTANCE.md` beside this file, including the amendment
that was added after the screening and before the final.

## What the goal can and cannot be

A no-bust deck cannot be guaranteed. A legal deck can open with thirteen ten-valued cards; four lanes
hold eight of them, two Holds absorb four more, and the thirteenth forces a bust. What CAN be guaranteed
is never busting when a safe action exists. That is what shipped.

A 9,000 AVERAGE is also not what this engine does: it averages ~8,800 and clears 9,000 in roughly
46–47 % of games. Nothing measured in phases 4–8 moved the average past ~8,820, and three separate
attempts this phase moved it down, not up.

## The starting measurement that mattered

Production was busting **0.20 times per game avoidably** — a non-busting action existed and the search
chose the bust anyway (measured over 1,000 fresh decks; 0.19/game over an earlier 10,000-deck set).
That is about half of all its busts.

## Candidates, screened on 300 fresh decks (VALIDATION 420,000–420,299)

| | mean | paired vs production | avoidable busts | perfect | ≥ 9,000 |
|---|---:|---:|---:|---:|---:|
| production `optimal` | 8,816 | — | 0.15 | 74.7 % | 46.0 % |
| `s1` root + **tree** safety, ties ±25 | 8,792 | −23.3 (−104.7 … +58.0) | **0.00** | 77.7 % | 47.0 % |
| `s2` safe tie-break only | 8,828 | +12.3 (−55.7 … +80.4) | 0.19 | 75.7 % | 48.0 % |
| `s3` busts priced at 250 | 8,786 | −29.7 (−73.2 … +13.9) | 0.06 | 76.0 % | 46.3 % |
| phase-6 build (root filter only) | 8,780 | −36.0 (−77.0 … +5.0) | 0.00 | 77.7 % | 45.7 % |

The result that decided the phase: **the root-only safety rule of phase 6 scored 13 points/game worse
than the same rule applied inside the tree as well.** That is the research brief's consistency argument
showing up in the numbers — a search that plans lines depending on a bust it will later refuse
over-values those lines.

## Final — 1,000 fresh paired decks (VALIDATION 430,000–430,999)

| | production `optimal-4` | `s1` (shipped as optimal-5) | `s2` tie-break only |
|---|---:|---:|---:|
| Average score | 8,813 | 8,789 | 8,792 |
| Paired difference | — | **−24.9** (95 % CI −68.0 … +18.3) | −21.5 (95 % CI −55.0 … +12.0) |
| Games identical | — | 61.9 % | 82.3 % |
| Median | 8,900 | 8,900 | 8,900 |
| P10 | 7,250 | 7,150 | 7,200 |
| Avoidable busts / game | 0.20 | **0.00** | 0.21 |
| Busts / game | 0.39 | 0.29 | 0.41 |
| Games with any bust | 24.8 % | 21.8 % | 25.0 % |
| Perfect (no-bust) decks | 75.2 % | **78.2 %** | 75.0 % |
| Decks completed | 98.6 % | **99.2 %** | 98.5 % |
| ≥ 9,000 | 46.7 % | 46.4 % | 46.2 % |
| Streak points / game | 1,522 | 1,487 | 1,519 |
| 3-clear / 4-clear runs per game | 0.80 / 0.18 | 0.77 / 0.17 | 0.79 / 0.18 |
| STAYs used / game | 1.80 | 1.76 | 1.77 |

`s2`'s screening gain (+12.3) did NOT replicate (−21.5). It was noise, and it is reported here rather
than quietly dropped.

`s1` met the promotion bar declared in advance: avoidable busts ≤ 0.01 (it is 0.00), paired loss under
25 points/game (24.9 — by a tenth of a point), the confidence interval still containing zero, no fall in
perfect runs (+3.0 pp) and P10 within 150 points (−100). **Shipped as `optimal-5`.**

Honest reading of that: the score cost is −25 points per game as a point estimate, and the data cannot
distinguish it from zero either way. What is clearly real is the safety: 0.20 → 0.00 avoidable busts,
+3.0 pp perfect decks, +0.6 pp decks completed.

## What did not work, and is not being retried

- Pricing busts at 250 points (a gentler version of phase 6's 3,000): −29.7 on screening.
- The safe tie-break alone: gains did not survive a bigger sample.
- Raising the average toward 9,000: nothing tried in phases 4–8 has done it. The chain evaluator's
  greedy lane choice (confirmed: it is greedy from the second card of a chain onward) remains the most
  concrete untested idea, and the production search already overrides it in the case the research brief
  used as its example, which is why it was not shipped blind.
