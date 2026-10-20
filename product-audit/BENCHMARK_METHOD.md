# Benchmark method – engine audit (written 2026-10-07, BEFORE any benchmark game was played)

Everything here is fixed before the runs. Results are not used to change engines, settings, decks or thresholds; a
change after this point gets a new benchmark revision and the reason is logged in `FIXES.md`.

## 1. Modes and engines (see ENGINE_MANIFEST.json for revisions and hashes)
| mode id | product name | repo mode | rules | engines benchmarked |
|---|---|---|---|---|
| `bust` | 52 Card Bust | Triumph 21 | r130489e2 | Last Gen `optimal-6@6c036de`, Latest `optimal-8@a15df05`, Experimental `optimal-8-maze-v1c@a15df05` |
| `undo` | 52 Card Undo | 21 Blitz | r56d027b6 | Latest `blitz-optimal-8-v1@a15df05` only – Last Gen and Experimental are **unsupported** (manifest) |

The mode mapping is an inference (the product names are not in the repository) – the owner must confirm it.
Engines are deterministic (no engine randomness); the simulator's deck order is the only randomness and is fixed by
the deck files.

## 2. Decks
- Generator `product-audit/scripts/genDecks.ts`: SHA-256 counter mode, Fisher–Yates over 52 card identities,
  rejection sampling, 256-bit master seed from the OS CSPRNG (commitment `05a3eb78…1b89`), mode in the hash domain.
- Sets: `bust-smoke-25`, `undo-smoke-25` (smoke only), `bust-final-1000`, `undo-final-1000` (evaluation).
- Independence: 0 matches against 7,893,806 known decks (`decks/INDEPENDENCE.txt`). No audit deck was used for
  training or tuning, so the final results are **validation** results, not exploratory.
- Every engine of a mode plays the identical deck file, deck i against deck i.
- Engines receive one card at a time from the runner; deck files, seeds and hashes live under `product-audit/decks/`,
  which no engine reads.

## 3. Runs
1. **Smoke**: 25 decks per supported engine/mode (checks that everything runs, replays parse, and the independent
   scorer agrees). Smoke results are not reported as evidence.
2. **Final**: 1,000 decks per supported engine/mode, run once:
   - bust: Last Gen in the 6c036de worktree (`pairedBenchmark --engines optimal --decks …`), Latest and Experimental at
     HEAD (`--engines optimal,optimal@m=maze-lin-v1c`), all with `--threads 7`. Replays: `--replays` at HEAD.
     Revision 6c036de has no `--replays`; HEAD's frozen `optimal6` is run on the same decks with replays and the
     per-deck results are compared with the historical run (parity check). If they are not identical, the
     historical run is the reported Last Gen result and the difference is disclosed.
   - undo: `product-audit/scripts/blitzRun.ts --arms none,base --threads 7`. Arm `none` is the shipping behaviour
     (undo recovery offered for forced busts, no peek suggestions); `base` (no recovery) is a supplementary,
     labelled reference. Peek arms are not shipping behaviour and are not part of the evaluation.
3. Thread layout: contiguous blocks of ⌈n/7⌉ decks per worker; the endgame memo carries over within a block. The
   layout is recorded, and results are reproducible only with the same layout.

## 4. Failures
- A game whose engine throws is recorded as failed and **scores 0** in the headline statistics; completed-only
  statistics are reported separately.
- Invalid actions: every game is re-played through the app's rules engine and through the independent reference
  scorer (§6); an illegal move counts as an invalid-action failure.
- Timeout: any single decision > 10,000 ms is a timeout failure (flagged, kept in the results).
- Every scheduled game counts. No re-runs, no best-of.

## 5. Statistics (per mode, never across modes)
- Per engine: games attempted / completed / failed; mean, median, SD, min, P10, P25, P75, P90, max; busts per
  game and the share of games with ≥ 1 bust; completion rate; Holds (bust) or undos/recoveries (undo); streak and
  bonus outcomes (Perfect, no-bust award, wild clears, longest streak); invalid actions, crashes, timeouts.
- Pairs (identical decks): mean paired difference (newer − older), wins/ties/losses, a 95 % paired-bootstrap interval
  (10,000 resamples of whole decks, seed 20,261,007), and how often the newer engine is **substantially worse**:
  ≥ 1,000 points below the older engine on the same deck (also reported at ≥ 500).
- Bust pairs: Latest − Last Gen, Experimental − Latest, Experimental − Last Gen. Undo: no pairs (one engine).
- Equal budget: the three bust engines run the same node, endgame and pre-solve budgets (Latest and Experimental share
  one search configuration byte for byte; Last Gen differs only in the safety/target settings of the endgame), so the
  shipping comparison is already an equal-budget comparison. Measured CPU time per game is reported to confirm it.

## 6. Rules validation
- One authoritative implementation: the app's `applyCard` (`src/engine/gameEngine.ts`), against which the
  repo cross-checks the compact engine.
- Independent evidence: a reference scorer written separately in Python **from the written rules only** (it does not
  import or read the TypeScript engine) re-plays every final and smoke replay and must reproduce each game's score,
  busts, Holds/undos, Perfect/no-bust awards and end state. Hand-worked examples (including the recorded human 11,000
  game) are part of its tests.
- Integrity checks on every replay: the dealt cards equal the deck file (no repeated or missing cards), every move is
  legal, the game ends exactly at the 3rd bust or the 52nd card, terminal awards are consistent.

## 7. Hidden information
- Prefix-sharing test for every engine and mode with the production configuration: pairs of decks share the first k
  cards (k ∈ {10, 25, 40, 44, 48, 50}) and differ afterwards; each deck runs in its own worker (fresh caches); every
  decision on the shared prefix must be identical. Undo mode: the same with arm `none` (no peeks); the peek arm reads
  exactly one card ahead and only on a peek (rules-permitted information).
- Engines are deterministic; there is no engine random seed to vary.

## 8. Timers
- Bust: the repo's rules give the clock no scoring effect (ASSUMED). Results are strategy quality only.
- Undo: the **board score** (cards and bonuses, no time award) is the strategy-quality result. The **displayed** score
  adds the time award under the repo's ASSUMED time model (2.0 s per card, 0.5 s per undo, 0.8 s per re-place); it is
  labelled conditional, and a sensitivity table gives the time award per assumed seconds-per-card. Engine compute time
  is reported separately. Network, animation and input delays are not modelled.

## 9. Regressions and stress cases
- From the final replays: the ten largest Experimental − Latest losses and gains, the ten largest Latest − Last Gen
  losses, and every failure. For representative cases the first divergent decision is located and both moves are
  evaluated in expectation from that state (exact endgame when ≤ 12 cards remain, otherwise paired rollouts with a
  fixed continuation policy and seed). A cause is called confirmed only when that evaluation supports it.
- Curated stress positions (awkward Aces, crowded columns, scarce legal moves, exhausted resources, Undo edge cases,
  late-deck search) are run separately and never mixed into the random-deck averages.

## 10. Server measurements (separate, on an idle machine)
Per engine and mode, one Node process: startup and model load, artifact sizes, RSS / JS heap / external memory after
load and at peak, per-move latency (median, p95, p99, max) and CPU time per move, total time per game, slowest
states, memory across repeated games, cold vs warm, and the combined footprint of all engines in one process. Then a
local HTTP harness with a worker pool at 1, 5, 10 and 25 simulated users (stated request cadence and burst mode),
with resource limits and a stop rule when the machine saturates.
