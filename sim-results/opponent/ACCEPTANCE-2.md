# Phase 14 — "match him, then beat him": criteria declared BEFORE any candidate is measured (2026-09-27)

## Starting point (scripts/opponentMatch.ts, deterministic simulation budgets)
| engine | his five decks, total (his 47,500) | agrees with his 260 decisions | his 11 clearly-better moves reproduced |
|---|---:|---:|---:|
| production `optimal` (optimal-6) | 42,800 (−4,700, −940/deck) | 221 | 0 |
| `optimal@nodes=32000` | 44,350 | 223 | 0 |
| `optimal@s2=150+s3=300+s4=600` | 42,250 | 225 | 2 |

(Our LIVE games on these decks scored 44,450 – they were played by optimal-7, the no-bust rule off.)

## What "matched" means
1. **Decisions:** the candidate reproduces at least 7 of his 11 clearly-better moves (rollout mean − 2·SE > 0,
   `sim-results/opponent/rollout-v*.json`) and keeps at least 5 of the 6 where production is clearly better.
2. **Scores on his decks:** the candidate's five-deck total is within 1,000 of his 47,500 – reported, never optimised
   directly (five decks are a diagnosis, not a benchmark).
3. **Fresh decks – the only thing that promotes:** paired against production on decks never used before.
   - screening: VALIDATION 490,000–490,199 (200 decks) – a candidate goes on only if its paired mean is > 0;
   - confirmation: VALIDATION 500,000–500,999 (1,000 decks) – ship only if the 95 % CI lower bound is > 0,
     avoidable busts stay 0.00/game, the perfect rate does not fall by more than 1 pp, and the live input path stays
     under the 49 ms ceiling (worker cost measured with scripts/liveLatency.ts --ponder).
   Nothing is trained, tuned or selected on the confirmation decks or on any range used before (0–120,000,
   300,000–319,999, 400,000–400,099, 410,000–410,999, 420,000–420,299, 430,000–430,999, 440,000–440,299,
   450,000–450,999, 460,000–470,999, 480,000–480,399, 481,000–481,020).

## Guardrails
- Every candidate is a named engine in scripts/engines.ts (or an `@knob=` override) so every number is reproducible
  with one command; every run's command line, deck range and output file are recorded next to the numbers.
- A candidate that copies his moves by lookup, or that is selected on the five decks alone, is not a result.
- Losers are reported with their numbers, not dropped.

## Outcome (same day, evening)
- Decisions: met – `optimal@rules=abcd` reproduces 10 of 11 and keeps 5 of 5 real clearly-ours positions (235/260 agreement).
- Scores on his decks: 46,200 (within 1,300 of 47,500; `ab:300` 47,100).
- Fresh decks: NOT met – rules=abcd −104.5 ± 67.1, rules=a −65.0 ± 46.7, rules=ab:300 −5.3 ± 41.2, leaf4 −103.5 ± 65.7,
  leaf4x −100.3 ± 70.6 on 490,000–490,199; confirmation 500,000–500,999: nodes=32000 +20.1 ± 24.3, holdsPly=2 −19.3 ± 24.3.
  Nothing promoted. All candidates remain as opt-in research knobs (default off; production bit-identical, asserted by tests).
