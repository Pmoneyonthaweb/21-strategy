# 1,000-game score check – plan written BEFORE the run (2026-09-24)

**Why:** the user asked to "run 1000 games to see the scores" after the phase-7 history fixes landed.

**What is measured:** the engine the app ships, benchmark engine `optimal` (= `optimal-4`, the phase-4 search with
the corrected rules and no bust filter, model `streak-full-v2`). The history fixes on branch `phase7-history-fixes`
touch `src/replay/`, `src/components/HistoryView.tsx` and one comment in `src/hooks/gameStore.ts` only. Nothing in
`src/engine`, `src/config`, `src/strategies` or `scripts/engines.ts` changed, and history is not wired into the
simulator. So this run measures the unchanged engine; it is a score check, not an evaluation of the history work.

**Reference engine, paired on the same decks:** `p4safe` (never an avoidable bust) – the engine of the still-open
pull request #2 (`optimal-5`). Reported for information only.

**Decks:** VALIDATION 600,000–600,999 (1,000 decks). Ranges already used by earlier runs: 0–120,000,
300,000–319,999, 400,000–400,099, 410,000–410,999, 500,000–500,999. This range is used nowhere else and was chosen
before any result was seen. It is run once; no other seed or range will be tried.

**Reported:** for each engine the mean with 95 % CI, median, P10, P90, Perfect rate, busts per game, share of games
at 9,000+ and 10,000+; paired: mean difference with 95 % bootstrap CI and wins / ties / losses.

**Decision rule:** none. No engine is promoted or changed on the basis of this run. Changing what the app plays
with still needs its own predeclared paired benchmark (see sim-results/replay-phase7/ACCEPTANCE.md), and the
optimal-4 vs optimal-5 choice (PR #2) is the user's call.

Command:

```bash
npx tsx scripts/pairedBenchmark.ts --engines optimal,p4safe --set validation --start 600000 --games 1000 --threads 7 --out sim-results/check-2026-09-24/check-600000-1k.json
npx tsx scripts/finalReport.ts --from sim-results/check-2026-09-24/check-600000-1k.json --markdown
```
