# Engine-improvement campaign – final report (2026-09-24)

**Bottom line.** No candidate beat the current engine by a margin the data can support, so **nothing was promoted and
the app keeps "Optimal" = `optimal-4` (`p4`)**. Tuning stopped under the predeclared plateau rule after three rounds.
The frozen candidate is the no-deliberate-bust engine with 4 × the search and deeper STAY planning. It was evaluated
once on 1,000 fresh decks: **8,788 vs 8,775 for the current engine, a difference of +13.8 (95 % CI −46.9 … +76.9)**.
That is a statistical tie. It achieves this with **0 deliberate busts vs 188**, fewer busts, more bust-free games and
fewer games lost on the 3rd bust. Its costs are a lower 10th-percentile score (7,095 vs 7,195) and more compute per
move: about 4.5 × on average, about 6 × at the 95th percentile.

The minimum target of 8,750 was reached on the final decks (8,788), but not with statistical support (CI lower end
8,707). The current engine also averaged 8,775 on the same decks, so the campaign did not create that result. The
9,500 stretch target was not reached.

## Baseline vs final

All figures are full-deck simulator scores under the verified rules. None are timed-play scores (human card entry is
not modelled). CIs are percentile bootstraps over whole games, 10,000 resamples.

| | baseline at the start (`p4`, batch `baseline`) | **final: baseline `p4`** | **final: frozen candidate** |
|---|---|---|---|
| games (technical failures) | 1,000 (0) | 1,000 (0) | 1,000 (0) |
| mean (95 % CI) | 8,745 (8,668 … 8,821) | 8,775 (8,698 … 8,850) | **8,788 (8,707 … 8,867)** |
| median | 8,850 | 8,900 | 8,900 |
| P10 / P90 | 7,250 / 10,200 | 7,195 / 10,250 | 7,095 / 10,300 |
| zero-bust games (95 % CI) | 75.8 % (73.1 … 78.5) | 73.2 % (70.5 … 75.9) | **75.9 % (73.3 … 78.5)** |
| mean busts per game | 0.387 | 0.422 | **0.313** |
| deliberate (avoidable) / forced busts, total | 185 / 202 | 188 / 234 | **0** / 313 |
| games ended by the 3rd bust | 17 | 12 | 5 |
| ≥ 8,750 / ≥ 9,500 | 55.3 % / 26.9 % | 55.3 % / 29.1 % | 57.2 % / 29.2 % |
| paired vs baseline (same decks) | – | – | **+13.8 (−46.9 … +76.9)** · W/T/L 365 / 303 / 332 |
| decision latency p50 / p95 / p99 / max (ms) | 6.2 / 58.5 / 80.4 / 94,409 ¹ | 10.8 / 96.4 / 117.9 / 360 ² | 37.0 / 601.6 / 730.9 / 978 ² |
| legality (games replayed through the app's game engine) | – | – | 1,000 / 1,000, 0 problems |

¹ Three decisions, in three worker threads at the same moment, spanned a machine stall (94.4 s each). ² The final ran
on AC power with the battery at 8–25 %, and the machine was about 1.7 × slower than during the rounds (`p4`'s p95 was
96 ms here, 56–58 ms in rounds 1–3). Latency is the engine's compute time per card, on 7 worker threads on this M1,
with the simulated idle endgame pre-solve excluded.

Final deck set: master seed 940,000,000, set SHA-256 `b0d5be66d40b6bb72ae70590abac0d0cc502d546cb6ebf1c5024267bc38e2b35`.
The decks were generated only after the freeze and run once.

## Targets (brief §6)

| target | result | |
|---|---|---|
| minimum average 8,750, observed | 8,788 | **passed**. The baseline itself: 8,775 |
| minimum, statistically supported (CI lower end ≥ 8,750) | 8,707 | missed |
| stretch 9,500 | 8,788 | missed |
| zero-bust games ≥ 95 % | 75.9 % | missed. No engine tried came close: the current engine had 73.2 %. The candidate's remaining busts are all "forced" (every legal action busted at that moment), but earlier play decides how often such positions arise, so this does not prove 95 % is impossible |
| zero-bust not below baseline | 75.9 % vs 73.2 % | **passed** |
| improvement over baseline (CI > 0) | +13.8 (−46.9 … +76.9) | not supported |
| weak games: P10 ≥ baseline | 7,095 vs 7,195 | missed |
| legality 100 %, no technical failures | 1,000 / 1,000, 0 failures | **passed** |
| latency p95 ≤ 1,000 ms | 602 ms (max 978) | **passed**. Compute is 4.5 × the baseline's on average and 6 × at p95 |
| no deliberate busts | 0 | **passed** |
| 6-hour budget including final and export | final done at 202 min | **passed** |

## The rounds (development data, not untouched tests)

Each round played the candidate and the current best on 1,000 new development decks plus the fixed 1,000 validation
decks. It was judged mechanically on the pooled 2,000 (PLAN.md): (a) mean difference vs the current best with CI lower
end > 0, (b) zero-bust ≥ baseline, (c) P10 ≥ baseline, (d) no failures, (e) p95 ≤ 1,000 ms, (f) no avoidable busts.

| round | candidate | one change | mean | vs current best (`p4`) | zero-bust | P10 | p95 | decision |
|---|---|---|---|---|---|---|---|---|
| 1 | `safeall` | no-bust rule also INSIDE the look-ahead and the exact endgame (not only at the root) | 8,762 | **−52.9** (−81.0 … −24.9) | 78.1 % | 7,000 | 51 ms | rejected (a, c) |
| 2 | `safeall@nodes=32000` | 4 × the search nodes | 8,785 | +23.1 (−21.5 … +68.4) | 76.8 % | 7,100 | 316 ms | rejected (a, c) |
| 3 | `safeall@nodes=32000+holdsPly=2` | every STAY searched at the 2nd reply ply too | 8,818 | +8.3 (−37.6 … +53.3) | 78.0 % | 7,200 | 359 ms | rejected (a only) |

Reference, the plain no-bust filter (`p4safe`, 8,000 nodes): about −60 on dev-r1 and −67 on validation (pooled −63).
Stop reason: plateau, 3 consecutive completed rounds without an accepted improvement.

## What helped, and what did not

- **Nothing produced a supported score gain.** Rounds 2 and 3 and the final measured +23, +8 and +14 vs the current
  engine. Read that as "about equal", not "better".
- **The round-to-round swings came mostly from the decks, not the changes.** Each round's pooled figure mixes a new
  development batch with the fixed validation batch. The development batches differed a lot: the current engine
  averaged 8,757 on dev-r2 and 8,853 on dev-r3. The clean step-by-step view is the SAME 1,000 validation decks,
  paired (development data, so exploratory):

  | step (validation decks, paired) | effect | 95 % CI | W / T / L |
  |---|---|---|---|
  | plain no-bust filter (`p4safe`) vs current engine | −67.3 | −103.3 … −32.5 | 51 / 861 / 88 |
  | + rule inside the search (round 1) | +41.1 | +8.9 … +73.6 | 113 / 805 / 82 |
  | + 4 × nodes (round 2) | −0.1 | −58.6 … +56.3 | 262 / 491 / 247 |
  | + every STAY searched 2 plies deep (round 3) | +36.8 | −12.9 … +87.2 | 229 / 562 / 209 |
  | round 3 vs current engine | +10.5 | −57.3 … +78.3 | 345 / 312 / 343 |

  The in-search rule's +41 on these decks did not hold up on round 1's own development decks (−19.9, CI −52.4 … +11.5).
  Pooled over both it is +10.6 (−12.2 … +33.3). **4 × the nodes changed nothing measurable.** The deeper STAY search
  looked promising (+37) but is not significant.
- **Where the no-bust engine wins and loses** (round 2's candidate against the current engine, dev-r2 + validation).
  On the 316 decks (15.8 %) where the current engine busts on purpose, the no-bust engine averaged **+204 points**,
  mostly the kept Perfect bonus. It still lost 127 of those decks (W/T/L 164 / 25 / 127). On the other 1,684 decks it
  averaged −11. It also loses fewer games to the 3rd bust (5 vs 12 in the final).

## Weaknesses of the frozen candidate

- **Weakest games.** P10 was 100 points lower on the final decks (7,095 vs 7,195); in round 3 it was equal. Its
  weakest 10 % are games where both STAYs are gone and forced busts follow (1.4 busts per game in that tail in round 3,
  1.5 in the final).
- **Compute.** p95 602 ms per decision on this Mac in the final (359 ms in round 3). That is about 6 × the current
  engine at p95 and 4.5 × on average.
  Phones would be slower still. That was not measured, and shipping it would need the background pre-search or
  smaller budgets.
- **The 95 % zero-bust target was far off for every engine tried** (73–78 %). All of the candidate's busts are locally
  forced (every legal action busted), about 0.3 per game. Avoiding them would take earlier play that avoids those
  positions, and none of the changes tried did that enough.

## How trustworthy these numbers are

- **Same rules as the app.** 400 simulated games were replayed card by card through the app's game engine with
  0 mismatches (`verify-rules.json`). All 2,000 round-3 candidate games and all 1,000 final candidate games were
  replayed the same way with 0 problems, and the 1,000 exported replays reproduce the simulator's scores exactly.
  Rounds 1–2 had no per-game replay (it was added before round 3); they rely on the 400-game rules check.
- **No hidden information.** Pairs of decks that share a prefix but differ afterwards produce identical decisions
  within the prefix: 16 pairs, 566 decisions, **0 differences** for the frozen candidate and for `p4`. Eight of the
  pairs share 42–49 cards, so the exact-endgame and idle pre-solve paths are covered. **Order:** the check before the
  final ran on `p4` by mistake. The frozen candidate was checked only after the final (and after the first export).
  The result does not depend on the order, but the planned freeze → leakage → final sequence was not followed.
- **Deterministic.** `p4` on the validation decks was re-run under the changed code: 1,000 / 1,000 games identical.
  Both final runs were re-played from scratch (`reproduce`): the frozen candidate reproduced **1,000 of 1,000 games, every move identical**; the current engine reproduced **1,000 of 1,000 games**. Both used the frozen engine code `0491ef97c15b`.
- **Fair comparisons.** Every comparison is paired on identical decks, with every game counted. The criteria were
  written in PLAN.md before the clock started, and the final decks were generated after the freeze and used once.
- **Independent checks.** Two read-only adversarial reviews (a finder plus a skeptic per area) confirmed 10 and then
  13 findings in the campaign tooling and the history code. All were fixed, each history fix with a test that fails
  without it. None of them changed a reported number.

**Deviations and incidents (also in `checkpoint.json` → notes):**

1. The campaign tooling was hardened after rounds 2 and 3, following the reviews, and again after the final. The
   post-final changes are the `reproduce` command, the leakage default and the export contents. The engine code was
   not touched after the freeze: its fingerprint is identical in the freeze, the final runs and the reproductions.
   The changes:
   - run fingerprints and refusal of stale runs, with `recheck` / `reproduce`
   - legality replay (round 3 and the final; rounds 1–2 relied on `verify-rules`)
   - the PLAN's freeze rule implemented literally (it had defaulted to the current best)
   - the final made run-once and pinned to the frozen code
   - failed-game records kept aligned
2. **Freeze rule.** The PLAN rule ("strongest safe candidate by pooled dev + validation mean") picked round 3 (8,818).
   Ranking by paired difference vs the baseline would have picked round 2 (+23.1 vs +8.3); both differences are
   within noise. On the shared validation decks, round 3 scored 8,776 and round 2 8,739.
3. **Machine incidents:**
   - a stall during the baseline run (three decisions of 94.4 s, in three threads at once)
   - the Mac slept with the lid closed for 63 min during round 3. In the candidate's validation run, 44 decisions
     recorded 120–1,016 s, from about seven sleep episodes that each caught 5–7 worker threads. Scores are unaffected
     because every budget is node- or state-based, and p95 was 358.6 ms with those decisions vs 357.9 ms without.
   - the final ran on a nearly empty battery (slower machine; see ² above)
4. The first post-freeze leakage check defaulted to `p4` instead of the frozen candidate. This was fixed and re-run.

## Reproduce / resume

Every run is deterministic for the same code, decks and thread count (7). Keep the Mac on power with the lid open:
`caffeinate` does not stop lid-close sleep.

```bash
npx tsx scripts/campaign/campaign.ts status
```

```bash
npx tsx scripts/campaign/campaign.ts reproduce --engine "safeall@nodes=32000+holdsPly=2" --batch final
```

```bash
npx tsx scripts/campaign/campaign.ts reproduce --engine p4 --batch final
```

`reproduce` works on any saved run and changes nothing but a note.

`recheck` re-plays a saved run after code changes. It refuses the final batch. It keeps the original run only if every
game matches, and otherwise REPLACES it with the new run.

`analyze --engine <e> --batch <b> --vs p4` lists the weakest games, and `leakage` checks the frozen candidate.
`export` writes `21-campaign-final-<date>.zip` from the checkpoint as it is at that moment (a later export is a new
file with the notes of that time).

To run a new campaign, move `sim-results/campaign` away and then run: `init` → `verify-rules` → `pilot` → `baseline`
→ `round --candidate <engine> --hypothesis "…" --change "…"` (repeat) → `freeze --reason "…"` → `leakage` →
`final` → `export`. Re-running the same command resumes: finished runs are loaded, and an interrupted round resumes
with the same candidate (or `abandon` it).

## Where everything is

- `sim-results/campaign/`: `PLAN.md` (predeclared), `config.effective.json`, `checkpoint.json` (every decision,
  provenance, notes), `ROUNDS.md` and `rounds/`, `FINAL.md`, `runs/` (per-game results), `decks/` (every deck with its
  seed and hash), `analysis/`, `verify-rules.json`, `leakage-*.json`, the logs
- **`sim-results/campaign/21-campaign-final-2026-09-24.zip`** (about 4.5 MB): all 1,000 final candidate games
  as replays; `final-games.csv` (per game: ids, seed, hash, both scores and the difference, busts, STAYs, cards, end
  reason, compute time, strategy and rules versions); timing summary; failure cases; decks; checkpoint; PLAN; ROUNDS
- Engine code for the candidates: `scripts/engines.ts` (`safeall`, the `inner=` override),
  `src/engine/strategyEngineV2.ts` (`safetyInner`), `src/engine/endgameSolver.ts` (`noAvoidableBust`,
  `resetEndgameSolvers`); tests in `src/tests/safetyFirst.test.ts`
- The app's engine is unchanged (`src/config/optimalEngine.ts` → `optimal-4`)

## If you want the no-bust engine in the app anyway

By the predeclared rules the answer is no: its average is a tie, not a supported gain, and its P10 was lower on the
final decks. As a product choice it is defensible, because it never busts on purpose at no measurable cost to the
average. Shipping it would need two things first: the background pre-search at this budget, and a latency measurement
on the devices you play on. Say the word and I'll set that up as its own measured step.
