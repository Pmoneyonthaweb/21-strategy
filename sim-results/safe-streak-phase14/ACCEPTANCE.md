# Phase 14 — safe streak planning and more 9,000+ games (declared BEFORE any screening or test run)

Date: 2026-09-28. Source revision of the declaration: the commit that adds this file. Rules: `GAME_RULES`
(rulesVersion `r130489e2`: 21 = 400, 7-7-7 = 600, five-card = 800, five-card 21 = 1,000, highest award only; streak
bonus 0 / 250 / 500 / 1,000; 2 STAYs, 3 lives, Perfect +1,000 for a completed deck with no bust, STAYs allowed).
Every engine is scored with these rules; no engine may change them.

## Requirement

"No deliberate bust when a legal non-busting action exists." The frozen baseline (optimal-7) violates it (≈ 0.19
deliberate busts per game) and is therefore NOT eligible for production, whatever its mean. It stays as a reference.

## Engines (benchmark names, scripts/engines.ts)

| role | engine | what it is |
|---|---|---|
| frozen baseline | `optimal7` | optimal-7 exactly as shipped 2026-09-26 (FROZEN_OPTIMAL7_SIM_SEARCH): no safety rule |
| safety-compliant control | `safectl` | the same search with SAFE_EVERYWHERE: busting moves removed at the root, at every ply of the tree, and inside the exact endgame solver (safe-only move lists) whenever a non-busting action exists |
| candidates (screen) | see below | the control + ONE change each |

Screened candidates (each isolates one idea of the brief; all are the control plus the listed knob):

| candidate | idea tested |
|---|---|
| `safectl@tbonus=500` | 9,000-target objective in the exact endgame: E[final] + 500 × P(final ≥ 9,000) |
| `safectl@tbonus=1500` | same, bonus 1,500 |
| `safectl@tbonus=4000` | same, bonus 4,000 |
| `safectl@streakw=0.25` | exact choice-aware streak value (streakPlanner) as leaf shaping, weight 0.25 |
| `safectl@cover=150` | union P(next card scores somewhere) as leaf shaping, 150 points per unit probability (11/ten preparation, congestion) |
| `safectl@chain=1` | phase-9 choice-aware chain readiness inside the model features (semantics change without refit — ablation only) |
| `safectl@p5=700+p521=900` | five-card-DISCOURAGING belief (policy only; scoring unchanged) — ablation |

## Seeds (VALIDATION set, seed 2,000,001; deck g = shuffledDeckIndices(createRng(deriveSeed(seed, g))))

- Development screen: **VALIDATION 480,000–480,399** (400 decks), never used before this phase.
- Final test: **VALIDATION 490,000–490,999** (1,000 decks), never used before; touched only once, after the
  finalist is frozen. If the final test informs any further change, it becomes development data.
- Smoke tests during development used TRAIN 900,000+ only.

## Finalist selection (mechanical, on the 400-deck screen)

Eligible: zero avoidable immediate busts, paired mean vs `safectl` ≥ −30 points/game, Perfect rate vs `safectl`
≥ −1.0 pp. Among eligible candidates, the finalist is the one with the highest 9,000+ rate; ties → higher mean.
If no candidate beats the control's 9,000+ rate on the screen, the finalist is still the best eligible candidate
by that rule (the final test then decides), and if no candidate is eligible the finalist is the eligible one with the
highest mean — or none, in which case the final test compares only the baseline and the control.

## Final test (1,000 paired decks, VALIDATION 490,000–490,999): `optimal7`, `safectl`, finalist

Promotion gates for the finalist, all versus `safectl` (paired 95 % intervals over whole games, bootstrap with
10,000 resamples of decks, seed fixed in the report script; Wilson intervals for single proportions):

1. Zero avoidable immediate busts; no rule or information-integrity failure (policy sees only the visible state).
2. Lower endpoint of the paired 95 % interval for the change in the 9,000+ rate > 0.
3. Lower endpoint of the paired 95 % interval for the mean-score change > −50 points/game.
4. Lower endpoint of the paired 95 % interval for the Perfect-rate change > −2 pp.
5. Observed P10 no more than 100 points below the control's (sampling uncertainty reported).
6. Live latency within the existing budget (28 ms base / 49 ms tactical, background pre-search), fallback rate
   reported.

If every gate passes, the finalist becomes production. Otherwise the control (`safectl`) becomes production — it is the
best validated safety-compliant policy — and the finalist stays experimental. The control is compared with the
frozen baseline openly (the cost of the safety requirement). No gate is a claim of optimality; an observed 80 %
9,000+ rate is an aspirational target, reported with its Wilson interval, not a prediction.
