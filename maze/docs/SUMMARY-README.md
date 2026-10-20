# 21 maze engine – plain-language summary (as of 2026-10-08)

Branch `claude/affectionate-lovelace-nph8by`, latest verification commit `99b4d3d`. Technical detail lives in
`FULL-REPORT.md`, `IDENTITIES.md`, `WINDOWS.md` §11–§12 and `../HANDOFF.md`; this page is the short version.

---

## 1. What the project is
The app recommends where to put each card in the 21 game. Its engine ("Optimal-8") searches a few moves ahead and then
*guesses* how good the position is with a small learned scoring model. This project computed much better answers
**offline** (by exhaustively or repeatedly playing out positions – the "maze" of possible futures) and re-trained that
scoring model on them. The search, the rules and the "never bust when you can avoid it" safety rule are unchanged; only
the scoring model differs.

## 2. The three engines

| | Name | What it is | In the app? |
|---|---|---|---|
| **A** | Optimal-8 (`optimal`) | the original engine | **yes – the default** |
| **B** | maze-lin-v1c | A with the first re-trained scoring model | **yes – selectable**: Menu → Engine → "Maze knowledge engine" |
| **C** | maze-lin-v2a | B re-trained again on more precise data | no – experimental, benchmark only |

Nothing in this work changed the default. Switching to B is your choice in the menu.

## 3. Which one plays best?
Scores are average points per game, compared on the *same* shuffled decks (so luck cancels out), with 95 % ranges.

| Comparison | Result | Meaning |
|---|---|---|
| B vs A | **+58.8** [+28, +91] on 5,000 decks, again **+53.2** [+22, +85] on 5,000 new decks, independently re-checked | **B is reliably better than A** |
| C vs A | **+77.2** [+43, +113] | C is clearly better than A |
| C vs B | **+24.0** [−1.8, +50.2] | probably slightly better, **not proven** (the range touches zero) – so B stays the best confirmed engine |

In everyday terms: B gains roughly 50–60 points per game on an average of about 8,800 (≈ 0.6 %). You will not notice it
in a single game (one deck can swing by thousands), but it adds up over many games. B also busts less and has fewer bad
games. These scores do not depend on the computer – the benchmark uses a fixed amount of search, not a clock.

## 4. Does it work on a real computer? (speed + app checks)
The app gives the engine 28 ms per card (49 ms in tricky positions). Anything over ~78 ms counts as an "overrun".

| Where | When | Tests | Typical / slowest decision | Problems |
|---|---|---|---|---|
| Cloud container (Xeon, Linux) | 2026-10-07 | all pass | ~8 ms / 52–129 ms | one 129 ms blip (machine hiccup) |
| **Your Mac** (M1 Air) – busy | 2026-10-07 | all pass | ~8 ms / 66 ms (one 80 ms) | busy with another session's benchmarks; blips were load, not the engine |
| **Your Mac** – quiet, plugged in | 2026-10-08 | **all pass incl. the full app suite (666)** | **~8–9 ms / 51 ms** | **none**: 0 overruns, 0 of 9,336 decisions above 60 ms |

On every machine A, B and C are **equally fast** – the better scoring model costs no speed. In the real app in Chrome,
all 15 user steps passed (typing cards, Undo, switching A→B mid-game, reload keeps the game, download a replay,
New Game); the screen updated in ~27 ms per card (max 73 ms) on the quiet Mac. Every check of the safety net passed: when
the engine is made to crash on purpose, the app still answers the card with the backup engine.

## 5. Bugs found during verification (all fixed, none in the app or the engines)
1. **Undo check was too strict.** After Undo, re-entering a card occasionally gave a different move. Cause: the search
   stops on a clock, so a re-run that gets one level less deep can pick another move. Proven with a new probe
   (`maze/scripts/undoRepeatProbe.ts`): with a fixed search amount instead of a clock, the move never changed. The test now
   only fails if the move changes at the *same* depth.
2. **Browser check could not start** on a fresh copy because Playwright was never listed as a dependency. It is now
   installed on demand (`npm install --no-save playwright`), without changing `package.json`.

No engine, model, default or earlier score was changed by these fixes.

## 6. What has not been run – and will it matter?

| Not yet run | Will it matter? | Why |
|---|---|---|
| **Rust parity test** on the Mac | **No** for the app. | The app never uses Rust. The Rust solver is an independent checker for building research datasets; it already passed (6/6 tests, exact agreement on 150 positions) in the cloud and has not changed since. Only worth running if you plan to generate new datasets on this Mac. |
| **Windows desktop run** (`desktop-verify.ps1`) | **Very unlikely to change anything.** | Scores are machine-independent (§3). Speed has a wide margin everywhere tested (worst 51 ms on the quiet Mac vs the 78 ms limit; A = B = C). It is still the only proof for *that* machine, and the PowerShell wrapper itself has never been run on Windows – if anything breaks, expect a script/setup issue, not an engine issue. Worth running if you actually play on the Windows desktop. |
| **20,000-deck B vs C test** (~7 h overnight on the desktop) | **The only run that could change a decision** – whether C replaces B as the maze engine. | C vs B is +24 but unproven; about four times more decks are needed to settle it. Even if C wins, the gain is small (≈ +10–25 points per game, ~0.1–0.3 %). Skipping it is safe: B stays, nothing is broken. Criteria must be written down *before* the first game, on fresh decks (seeds 8,400,001+); see `../HANDOFF.md`. |

**Bottom line:** everything needed to trust and use B is done. The decision that actually affects your games is simply
whether to switch on "Maze knowledge engine" (B) in the menu – B is the verified better engine and costs no speed.

## 7. Commands (Mac / Linux; Windows equivalents in `WINDOWS.md` §11)
```
git fetch origin claude/affectionate-lovelace-nph8by && git merge --ff-only FETCH_HEAD
npm ci
node --import tsx maze/scripts/desktopVerify.ts --rounds 3 --games 20 [--full]      # tests + A/B/C speed, ~3 min (+15 with --full)
npm install --no-save --no-audit --no-fund playwright
node --import tsx maze/scripts/browserCheck.ts --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
npx tsx maze/scripts/slowDecisions.ts --model maze-lin-v2a --games 20 --repeat 3      # if any decision > ~78 ms
```
Close other heavy programs first and stay on mains power for clean timings.

## 8. Where the results are
* `maze/results/desktop/` – every verification run: `verify-*.md/.json` (cloud `vm`, Mac `Alexis-MacBook-Air_local` on
  10-07, Mac `Alexis-Air` on 10-08 – same Mac, macOS changed the reported name), `browser-*.json`, `slow-decisions-*.txt`,
  `undo-probe-*.txt`.
* `maze/results/final*/` – the score comparisons in §3.
* `maze/docs/FULL-REPORT.md` – the complete story; `VERIFICATION.md` – the independent re-check of B.
