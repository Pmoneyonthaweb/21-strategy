# 21 Strategy – all results in one place (as of 2026-10-12)

Repository `Pmoneyonthaweb/21-strategy` (private), branch `claude/affectionate-lovelace-nph8by`. Each section names the
files that hold the full data. Scores are **untimed simulator benchmarks** unless a section says otherwise. "±" or
"[a, b]" = 95 % interval of a paired (same-deck) difference.

## Engine identities (unchanged)

| | Name | Benchmark id | In the app |
|---|---|---|---|
| **A** | Optimal-8 | `optimal` | **default** |
| **B** | maze-lin-v1c | `optimal@m=maze-lin-v1c` | selectable: Menu → Engine → "Maze knowledge engine" |
| **C** | maze-lin-v2a | `optimal@m=maze-lin-v2a` | not in the app (experimental, not promoted) |

---

## 1. Engine strength – the maze project (`maze/results/`, `maze/docs/FULL-REPORT.md`)

### 1a. 5,000-deck confirmations (the decisive tests)

| Test | Decks | Result per game | Verdict |
|---|---|---|---|
| B − A | final2-5000 | **+58.8** [+28.1, +91.0] | B better (independently verified, `maze/docs/VERIFICATION.md`) |
| B − A | final4-5000 | **+53.2** [+22.0, +85.0] | B better (confirmed again) |
| C − A | final4-5000 | **+77.2** [+43.0, +113.2] | C better than A |
| C − B | final4-5000 | **+24.0** [−1.8, +50.2] | **not confirmed** (predeclared criterion failed narrowly) → B stays best |

### 1b. 1,000-deck results, A / B / C on the same decks (`maze/results/final3/`)

| | A Optimal-8 | B maze-lin-v1c | C maze-lin-v2a |
|---|---|---|---|
| Mean | 8,845 | 8,858 | 8,868 |
| Median | 9,000 | 9,000 | 9,000 |
| 10th percentile | 7,150 | 7,200 | 7,245 |
| SD | 1,331 | 1,302 | 1,280 |
| ≥ 9,000 | 52.6 % | 53.1 % | 52.2 % |
| Perfect (no bust) | 77.7 % | 79.2 % | 80.4 % |
| Busts / game (avoidable) | 0.28 (0) | 0.27 (0) | 0.26 (0) |
| Decks < 6,000 | 16 | 22 | 16 |

Paired: **B − A +13.2 [−58.3, +85.0] · C − A +22.9 [−55.0, +101.8] · C − B +9.8 [−48.0, +68.6]**. All are
inconclusive at 1,000 decks, which is why the 5,000-deck tests decide. (Earlier, the v1 final 1,000: B − A +49.8 [−23.9, +118.7],
inconclusive.)

### 1c. Independent engine audit, 1,000 fresh decks per engine (`product-audit/BENCHMARK_REPORT.md`, 2026-10-07)

A separate audit with its own deck set (`bust-final-1000`) and streak rule ON_A_ROLL: **6,000 recorded games, 0 crashes, 0 invalid
moves, 0 timeouts**. Every saved replay was re-scored by an independent Python scorer and re-played through the app's
rules engine.

| (benchmark revision 2) | Last Gen `optimal-6@6c036de` | Latest = A, Optimal-8 | Experimental = B, maze-lin-v1c |
|---|---|---|---|
| Mean | 8,755.55 | **8,770.65** | 8,763.00 |
| Median | 8,900 | 9,000 | 9,000 |
| ≥ 9,000 | 47.1 % | 50.4 % | 50.5 % |
| Perfect | 76.4 % | 76.4 % | 78.2 % |
| Busts / game (avoidable) | 0.320 (0) | 0.315 (0) | 0.297 (0) |

Paired: **Latest − Last Gen +15.1 [−3.75, +33.7]** · **Experimental − Latest −7.65 [−78.4, +60.15]** ·
Experimental − Last Gen +7.45 [−63.3, +76.15]. The 21 Blitz ("52 Card Undo") mode has one engine: recovery on vs
off −9.9 [−29.5, +9.05].

Audit conclusions:
- Latest has the same average as Last Gen, but more 9,000+ games (50.4 % vs 47.1 %), and uses about ⅓ less CPU.
- **Experimental shows no measurable difference on 1,000 decks.** The +53 to +59 was not replicated; the test was too
  small to confirm or rule it out.
- Default stays Latest.
- Tiers cannot be sold yet: every engine ships to the browser, and there is no backend or login.
- Hosting estimate: one small VPS, $8–22/month.
- Bugs it found – **all three repaired on 2026-10-12** (`docs/blitz-undo-reliability/README.md`; regression checks only,
  no engine-strength claim):
  - Blitz game-Undo accepts a second press, then tells the engine the wrong next card → a second consecutive Undo is
    now refused until another card is placed (the written one-step model, PROVISIONAL until the real client is
    observed); the guard survives save/reload; the next-card observation can no longer go stale.
  - The Undo simulator under-counts the points breakdown after a recovery → the re-placement is counted once;
    `undo-final-0287` now 6,800 hand points / 15 clears and `undo-final-0985` 6,400 / 16 (scores unchanged at 8,400 and
    7,750); new traces record the re-placement column.
  - The live Undo-recovery planner has no time or node limit → one shared budget of 50 ms, 8,000 search nodes and
    40,000 exact-solver states; when it runs out there is no recovery offer and the legal base recommendation stands.
    Follow-up the same day: the node and state caps are exact integer limits on what is used (the first version could
    record 8,032 nodes for 8,000), the deadline is cooperative (checked every 32 nodes / 8 states; overshoot measured
    ≤ 0.25 ms), and telemetry records every stop even when an earlier depth already supplied values.
- **Legal flag:** the repository's notes say the Triumph platform's terms (§8.1(b)) ban AI-assistance software. The
  live terms were not checked.

## 2. Win-rate study for Optimal-8 (`sim-results/winrate-study/REPORT.md`)

- 10,000 fresh decks: mean **8,783**, median 9,000, ≥ 9,000 50.6 %, ≥ 10,000 16.6 %.
- Against an equally strong engine it is a coin flip (same-deck win rate 48.9–50.9 %, ties ½). Against human-like
  opponents (optimal-4 with random mistakes): 1 % mistakes 57.6 %, 2 % 62.7 %, 3 % 66.6 %, 5 % 75.0 %, 10 % 86.0 %.
- A 5/3 payout needs 60 %, i.e. opponents averaging about 8,425 or less. The recorded real opponents averaged 8,559
  (43 games) and 7,630 (5 games), and the regular opponent 8,799.
- On 6 real decks, the app made exactly the simulator's moves.

## 3. Your played games (`results/play-history/`, exported 2026-10-12 from the app's disk history)

53 games (25 Sep – 12 Oct): 50 finished, 3 abandoned. The ZIP restores in the app (History → Restore from backup).

| Completed games | n | Mean | Median | Min / max | ≥ 9,000 | Perfect |
|---|---|---|---|---|---|---|
| All | 50 | **8,805** | 9,000 | 6,100 / 12,300 | 52 % | 78 % |
| with B (maze-lin-v1c) | 42 | 8,830 | 9,000 | 6,100 / 12,300 | 52.4 % | 83.3 % |
| with 21 Blitz engine | 4 | 8,613 | 8,400 | 7,100 / 9,600 | 50 % | 25 % |
| with optimal-4 (older build) | 3 | 8,617 | 8,700 | 8,050 / 9,100 | 33 % | 67 % |
| with A (Optimal-8) | 1 | 9,100 | – | – | – | – |

These are real games: far too few to compare engines, and Blitz uses different rules. They match the simulator's
level (~8,800).

## 4. Speed on real hardware (`maze/results/desktop/`, `maze/docs/WINDOWS.md` §11–§12)

**MacBook Air M1, idle, 2026-10-08:**
- A, B and C are equally fast. Typical decision 8.3–9.0 ms, p95 45–46 ms, worst 51.3 ms (limit about 78 ms).
- 0 overruns, fallbacks or errors; 0 of 9,336 decisions above 60 ms.
- Browser UI: 15/15 steps, about 27 ms per card.
- Full app test suite: 666 passed (676 after the history fix).

**Cloud reference:** same verdicts. **Windows desktop: the A/B/C decision-speed check is still not measured.** The only
Windows measurement so far is the bounded Blitz undo-recovery planner (2026-10-12, Ryzen 5 5600X, 48 GB, Node 24;
`docs/blitz-undo-reliability/latency-desktop-31tdcri-2026-10-12-2.json`, the follow-up run with exact caps): 100 fixed
positions (30 need a search or solve), cold caches p95 14.1 ms / max 50.3 ms overall, evaluated-only p50 2.3 / p95 50.1
/ max 50.3 ms; warm p95 4.9 ms / max 17.9 ms overall, evaluated-only p50 0.18 / p95 12.6 / max 17.9 ms. Nodes used
never exceed 8,000 (max exactly 8,000), states never exceed 40,000 (max 20,956); first-stop counts cold 7 deadline / 7
nodes / 0 states, warm 5 / 7 / 0; 2 cold calls (0 warm) ended without values and so without an offer. Reported as
Windows numbers only; the p95 ≤ 80 ms / max ≤ 150 ms acceptance is defined for the M1 and is not claimed.

## 5. Game history fix (`docs/history-persistence/README.md`, 2026-10-08)

- **Cause:** history lived only in one origin's browser storage. The Claude app's preview pane keeps it in memory only,
  and other ports, hosts or browsers start empty.
- **Fix:** a durable disk copy at `~/Library/Application Support/21-strategy/history/`, restored before the app
  starts. It comes with `npm run app` (fixed address), restore from backup, and a save indicator.
- **Verification:** 10 new tests, 30/30 real-browser restart and recovery checks, full suite 676 passed.
- **Recovery:** 13 earlier games recovered. The history has since grown to 53.

## 6. Open items

1. **Windows desktop verification:**
   `powershell -ExecutionPolicy Bypass -File maze\scripts\desktop-verify.ps1` (`maze/docs/WINDOWS.md` §11).
2. **Decide B vs C for good (optional):** a predeclared ≈ 20,000-deck paired B-vs-C test on fresh decks (seeds
   8,400,001+), about 7 h overnight. The expected gain if C wins is small (+10 to +25 per game).
3. **Reconcile the audit's −7.65 for B − A with the +53 to +59 of the maze confirmations.** These used different deck
   sets and different streak rules (the audit used ON_A_ROLL). Find out which rule the real game uses before relying
   on either number.
4. ~~Fix the three bugs from the audit~~ **Done 2026-10-12** (`docs/blitz-undo-reliability/README.md`). Still open from
   it: confirm with the real client whether a second consecutive Undo is allowed (calibration item `undo-consecutive`).
5. **Check the platform's terms** about assistance software (audit legal flag).
6. **Uncommitted local work (not uploaded):** results-editing UI (`src/components/ResultsTracker.tsx`, `Overlays.tsx`,
   `src/hooks/realResults.ts`, `src/styles.css`, `src/tests/resultsEdit.test.ts`). It is still in progress on the Mac.
