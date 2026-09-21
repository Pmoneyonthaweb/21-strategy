# Phase 6 – safety first, corrected 4th-clear bonus, 1,000 fresh decks

Machine: Apple M1 (4 performance + 4 efficiency cores), 8 GB, macOS, Node v26.9.0. Working tree on top of commit
e4fc048 (uncommitted; result files record `e4fc048+dirty`). Rules version after the correction: `r130489e2`
(before: `rfa8610c3`).

## Rules correction
* 4th consecutive clear: +1,000 ("CRAZY RUN"), observed in the recorded 11,000 game (was ASSUMED +500).
  `streakBonusTable` [0, 250, 500, 1000]. A 5th consecutive clear is impossible with 4 lanes.
* The human replay (regressions/human/human-11000.json) scores exactly 11,000 under the corrected rules and 10,500
  under the old ones; every checkpoint matches.

## Development (100 decks: VALIDATION 110,000–110,099; + 4 decks 110,200–110,203 used for timing only)
All paired with `p4frozen` (the production policy before this phase, deciding with the old +500), scored with the
corrected rules. Files: dev-, dev2-, dev3-, dev4-val-110000-100.json.

| variant | mean | Perfect | busts/game | avoidable busts | worst-10 % avg |
|---|---|---|---|---|---|
| p4frozen | 8,947 | 77 % | 0.34 | 21 | 6,650 |
| p4 (corrected rewards, no rule) | 8,934 | 76 % | 0.36 | 23 | 6,625 |
| rule only (λ 0) | 8,895 | 77 % | 0.26 | 0 | 6,270 |
| λ 5,000/20,000/100,000, no leaf risk | 8,745 / 8,701 / 8,675 | 78 / 77 / 77 % | 0.28 / 0.27 / 0.27 | 0 | 5,610 / 5,740 / 5,730 |
| λ 2,000 + leaf | 8,833 | 80 % | 0.22 | 0 | 6,265 |
| **λ 3,000 + leaf** | 8,880 | **84 %** | **0.20** | 0 | 6,240 |
| λ 5,000 + leaf | 8,641 | 81 % | 0.25 | 0 | 6,055 |
| λ 20,000 / 100,000 + leaf | 7,848 / 7,446 | 64 / 66 % | 0.51 / 0.56 | 0 | 5,015 / 3,515 |
| **λ 3,000 + leaf, 4,300 nodes (equal time)** | 8,812 | **83 %** | **0.19** | 0 | 6,330 |

Reading: p4frozen's busts are mostly DELIBERATE (21 of 34 avoidable). Forbidding them removes second busts but costs
the low end. A large bust penalty lets the search exploit errors of the leaf risk model (it gets LESS safe).
λ 3,000 with the leaf risk is the best development candidate. Node cost: the candidate's leaf costs 1.86 × p4's per
node → equal-time budget 4,300 nodes (p4: 8,000).

## FROZEN before the final test (2026-09-21, before any final deck was generated)
* Candidate `sf`: λ 3,000, leaf risk on, no avoidable immediate bust, tie-breaks (ε 1 point), 4,300 nodes (× 1.75
  tactical, × 2 close), exact endgame ≤ 10 cards with the same penalty, 40,000 / 2,000,000 endgame budgets.
* Baseline `p4frozen`: phase-4/5 production policy, deciding with the historical 4th-clear +500.
* Evaluated fallback `p4safe`: p4 with the corrected rewards + the mandatory no-avoidable-bust rule (λ 0, 8,000 nodes).
  It is in the final run so that whatever ships has been evaluated.
* Environment: every game scored with the corrected rules (`r130489e2`).
* Final decks: 1,000 fresh decks from scripts/genSafeDecks.ts (seed documented there), checked against every known
  deck range; run ONCE.

### Promotion criteria (predeclared)
1. HARD: the promoted policy makes 0 avoidable immediate busts in all 1,000 games and has 0 failed games.
2. SAFETY: paired change in the Perfect (zero-bust completion) rate `sf − p4frozen`, 95 % paired bootstrap CI.
   Lower bound > 0 → `sf` is safer → PROMOTE `sf` (and report the score tradeoff, whatever its sign).
3. Safety indistinguishable (CI contains 0) → promote `sf` only if its paired mean score difference has a 95 %
   bootstrap CI with lower bound > 0.
4. Otherwise (`sf` not promoted): ship `p4safe` (the evaluated fallback – the no-avoidable-bust rule is a product
   requirement) and report its result against `p4frozen` as a safety/score tradeoff, not as an improvement.

### After the final test (not part of the predeclared procedure)
* Outcome of the criteria: (1) and (2) met → `sf` promoted (`optimal-2`).
* Then the user asked for "the best engine that doesn't bust" as the main engine. Among the two policies with zero
  avoidable busts, `p4safe` scored better on the same 1,000 decks (8,724 vs 8,645, +79.0, CI −4.6 … +163.8; ≥ 9,000
  47.1 % vs 41.8 %, +5.3 pp, CI +1.9 … +8.8) with 0.050 more forced busts per game (CI +0.012 … +0.087) and 3.2 pp
  fewer bust-free games. Production switched to `p4safe` (`optimal-3`). This is a post-hoc choice on data already
  seen: a fresh deck set would be the independent confirmation. REPORT.md section 10.
