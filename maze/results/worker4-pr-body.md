# Maze worker — state-dependent tail correction to B: screen failed, confirmation unspent

B = `maze-lin-v1c`, **unchanged**. Plan frozen in `maze/scripts/WORKER-4-PLAN.md` (commit `97602d9`) before any
training outcome, ranking decision or game. PR #12 untouched and unmerged. Nothing deployed; Premium untouched.

## Outcome in one line

A two-term, state-dependent correction to B's leaf tail value is supported by fresh fits and provably changes move
rankings where a constant cannot — and it **fails the predeclared screen**, so the 5,000 confirmation decks were not
spent.

## What was built (data only, no engine change)

`Δ(s) = κ·[β₁·(p_forcedBust − μ₁) + β₂·(armedLanes − μ₂)]`, κ = 0.5, applied as a new generated model
`maze-lin-v1c-w4` equal to B with 12 changed weights (`p_forcedBust` −208.914905, `armedLanes` +18.675014 in all six
phases). A constant-offset comparison arm `maze-lin-v1c-w4const` (bias +656.040414) exists for the ranking test only.

Fit: 480 new states (seed `6600001`), K = 48 complete B-policy continuations each, futures `deriveSeed(6700001, i)`.
Residual mean **+656.0** (sd 282.7, 98.0 % positive), Bellman gap −16.4 (no search uplift to double-count). Slopes
`β₁ = −417.83` `[−699.65, −126.17]`, `β₂ = +37.35` `[+15.48, +59.30]` (90 % bootstrap, 10,000 resamples, seed
`20261028`) → supported; max |Δ| 100.3 within the ±300 guard. Fit time 25 min (cap 45).

## Held-out ranking demonstration — constant vs state-dependent

360 decisions (seed `6800001`), disjoint from the fit and from PR #12's 48 evaluation states:

- constant arm changed **0 / 360** decisions (**0.00 %**);
- candidate changed **8 / 360** (**2.22 %**, gate ≥ 2 % → pass).

All eight are adjacent-column target swaps in near-ties worth ±25 points, five of them at card 6 of the deck. This is
the empirical form of "a constant offset is insufficient": under a linear profile `banked + F` a uniform leaf shift
moves the max and its argmax together, so it cannot re-rank anything.

## Development screen — 300 fresh paired decks (`9000001…9000300`)

| metric | B | candidate | gate | verdict |
|---|---|---|---|---|
| Mean score | 8,835 | 8,834 | ≥ +20, CI lower > 0 | **FAIL** (−0.8, 95 % CI `[−104.2, +100.5]`) |
| 10th percentile | 7,245 | 6,950 | ≥ B − 50 | **FAIL** (−295) |
| Games < 6,000 | 5 | 7 | ≤ B | **FAIL** |
| Perfect (no-bust) | 77.7 % | 75.7 % | ≥ B − 1.0 pp | **FAIL** (−2.0 pp) |
| Avoidable busts / game | 0.00 | 0.00 | ≤ B | pass |
| Failed games · fallbacks | 0 · 0.00 | 0 · 0.00 | zero | pass |
| Live move latency p95 / max | 39.5 / 49.2 ms | 40.0 / 49.2 ms | p95 ≤ 60, max ≤ 200 | pass |

Paired higher/tied/lower 67/178/55 of 300. SD 1,296 → 1,432; ≥ 9,000 48.3 % → 51.0 %; max 12,050 → 12,450. The
correction buys upside and pays for it in the left tail — it is variance-increasing, not accuracy-improving. The
declared screen bootstrap seed `20261029` gives `[−104.2, +100.5]`; `compare.ts`'s fixed `20261005` gives
`[−105.3, +99.0]`. Same verdict; both reported.

**Every game independently re-simulated** through the UI engine (`maze/scripts/verifyReplays.ts`): 600 games,
**0 problems**, every re-simulated score equal to the recorded score.

## Artifacts (all committed)

- Plan `maze/scripts/WORKER-4-PLAN.md`; audit `maze/results/worker4/AUDIT.md`; report `maze/results/worker4/REPORT.md`.
- Fit ledger + 480 per-state checkpoints `maze/results/worker4/fit-*.json`, `fit-summary.json`, `fit-manifest.json`.
- Ranking `maze/results/worker4/rank.json` (per-decision chosen move, root values, Δ, changed moves).
- Dev run `maze/results/worker4/dev-300.json` + `dev-300-compare.{csv,md,summary.json}` + per-game replays
  `maze/results/worker4/replays/dev-300/` + independent re-simulation `verify-dev-300.csv`.
- Deck files `maze/decks/worker4-dev-300.json` (set `47306dc8…`), `maze/decks/worker4-conf-5000.json`
  (set `b605dbf7…`, **generated and never played**).

## Limits

300 decks is a screen, not a verdict on B; no score-improvement claim is made. Continuations under B are a noisy
reference, not an oracle. PR #12's manifest hashes 2 of 15 files differently from its branch head (plan text and
summariser; runner, labels, engine and model files all match) — documented in `AUDIT.md`, not repaired, and no PR #12
state or seed is reused. Next distinct hypothesis: the residual ranking error, if any, is in the search budget rather
than the leaf — replay the same 360 decisions at a much larger budget and see whether B's move already agrees.
