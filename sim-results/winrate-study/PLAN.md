# Win-rate study for optimal-8 – plan, written BEFORE the runs (2026-09-28)

**Question.** What is the production engine's (optimal-8, engine name `optimal`) chance of winning a real 1-v-1 match,
against other engines, human-like opponents, the user's real opponents' scores and synthetic opponent pools? This is a
measurement study. Nothing is tuned or promoted, and the app's engine is not changed.

**The real match format** (from the repo's records):
- 1-v-1: the higher final score wins, and equal scores tie.
- Both players get the SAME shuffled deck. This was observed on 5 transcribed matches (`origin/main:sim-results/opponent/v1..v5.json`).
- The game clock is assumed to have no effect on scoring.
- Money: the platform pays a 1-v-1 winner 5/3 of the entry, so the break-even win rate is 60 %. That figure comes from
  the repo's notes (main CHAT-README turn 28) and was not verified independently here.

## Decks (fresh; checked against every range in the repo's ledger)
- Pilot (timing only): VALIDATION 600,000–600,069.
- **Stage A, 2,000 decks: VALIDATION 610,000–611,999.** Every engine plays exactly these decks (same-deck pairing).
- **Stage B, 8,000 decks: VALIDATION 612,000–619,999.** optimal-8 only. With Stage A this gives a 10,000-game score
  distribution.
- No deck in 610,000–619,999 shares a seed with a training stream; collisions only start at 627,622.
- Threads: 7 for every run. The endgame memo lives per worker, so the thread count is part of the setup.

## Opponents (Stage A, each its own run and file)
| group | engines |
|---|---|
| other engines of ours | `optimal7` (optimal-7, deliberate busts allowed), `optimal6`, `p4` (optimal-4), `p4safe` (optimal-3), `p3` (phase 3) |
| older / simple play | `classic-new`, `fast-new`, `greedy`, `random` |
| human-like mistake ladder | `slip1:p4`, `slip2:p4`, `slip3:p4`, `slip5:p4`, `slip10:p4`, `slip20:p4` (p4 with N % of its moves replaced by a random legal placement) |

## What is computed (all intervals 95 %)
1. **Same-deck head-to-head** of optimal-8 vs each opponent on the 2,000 Stage-A decks:
   - W / T / L, win % with a Wilson interval, win % counting a tie as ½ (paired bootstrap), and win % of decided games
   - mean margin with a paired bootstrap over whole decks (10,000 resamples, fixed seed)
2. **Other-deck win rate** (when two scores come from different decks): optimal-8's 10,000-game distribution vs each
   opponent's 2,000 scores, with a two-sample bootstrap interval.
3. **Fixed-score curve**: P(optimal-8 scores more than t) for t = 5,000 … 12,000 in steps of 250, Wilson intervals,
   ties reported separately. Uses all 10,000 games.
4. **Synthetic opponent pools** ("a bunch of different scores"), each against the 10,000-game distribution:
   - normal distributions with averages 6,500 … 10,000 in steps of 250 and spreads 1,000 / 1,250 / 1,500, rounded to
     the game's 50-point grid (ties counted)
   - "an opponent exactly as good as the engine": the engine's own distribution
5. **The user's real opponents:**
   - the 43 recorded opponent scores (`src/tests/resultsLegacy.test.ts`)
   - the 5 optimal-8-era opponent scores from the app (5,900, 8,300, 6,300, 9,800, 7,850)
   - the regular opponent's reported 50-game profile (average 8,799, 16 % over 10,000), modelled by shifting the
     engine's distribution to that mean
   - two-sample bootstrap intervals throughout
6. **Same deck vs different decks:** the mistake ladder gives same-deck win rates at known opponent averages. They are
   compared with the other-deck prediction at the same average, to show how much a shared deck changes the odds.
7. **Money:**
   - expected return per entry = P(win) × 5/3 − 1, with a tie treated both as a refund and as a loss
   - the break-even line of 60 %

## Honesty rules
- Every game counts, and technical failures are reported.
- No deck range is reused or re-rolled, and nothing is changed after seeing results.
- A synthetic opponent pool is a model, not data. The report labels which numbers come from simulation, which from
  real recorded scores, and which are modelled.
