# 21 Strategy

A local-first, zero-latency strategy companion for the timed 4-column "21" card game.

**See card → tap it → the app instantly says `PLAY C3` (or `HOLD C3 → PLAY C3`) → place it → next card.**

Every decision is computed in your browser with deterministic TypeScript. No server, no API, no LLM, no network,
no loading spinner.

> **Current state (2026-09-28, phase 14 – `optimal-8`).** Optimal **never busts on purpose**: a busting move is only
> played when every legal move (a STAY included) busts – enforced at the root, at every ply of the search, inside the
> exact endgame solver and on every answer that leaves the recommender. In the last 12 cards it also weighs the chance
> of finishing at 9,000+. On 1,000 untouched paired decks (VALIDATION 490,000–490,999): **8,835** average, **52.0 %**
> ≥ 9,000 (95 % 48.9–55.1), 18.7 % ≥ 10,000, **Perfect 78.1 %**, **0** avoidable busts. Versus the safety control:
> +2.2 pp 9,000+ (95 % +1.1 … +3.4) at no measurable cost; versus the previous optimal-7 (which busted on purpose
> 0.22×/game): mean −12 (−56 … +31), 9,000+ +3.1 pp, Perfect +4.5 pp, but 17 instead of 8 games under 6,000. The
> aspirational 80 % 9,000+ rate is **not** reached. Full report: `sim-results/safe-streak-phase14/REPORT.md`.
> Everything below this box is the history of earlier phases.

> **State on 2026-09-21, after the fresh-deck check.** The app has **one** engine, **Optimal** – a product
> name, not a claim that the game is solved. It plays for the highest estimated expected final score under the
> corrected rules (4th consecutive clear **+1,000, CRAZY RUN**; the recorded human game replays to exactly **11,000**).
> It **may recommend a bust** when that scores more over the rest of the deck (for example emptying a clogged column
> late in the game). There is nothing to choose (no modes, depth or budget settings); the next decision is
> pre-searched in a background worker.
>
> **Why this engine** (engine id `optimal-4` = benchmark engine `p4`): it is the only candidate that wins the
> majority of the games that differ against **every** other candidate. On 2,000 decks no phase had used (VALIDATION
> 300,000–301,999), same decks for every engine:
>
> | engine | average | ≥ 9,000 | Perfect | busts / game | worst 10 % | head to head vs Optimal |
> |---|---|---|---|---|---|---|
> | **Optimal** (`p4`, corrected rules, no bust filter) | **8,794** | **47.5 %** | 74.6 % | 0.39 | **6,402** | — |
> | phase-4 engine planning with the old +500 4th clear (`p4frozen`) | 8,806 | 48.4 % | 75.3 % | 0.38 | 6,423 | final below |
> | previous Optimal – never an avoidable bust (`p4safe`) | 8,741 | 47.3 % | 76.8 % | **0.31** | 6,032 | loses **76 : 184**, −53 (−74 … −32) |
> | safety first (`sf`) | 8,621 | 43.9 % | **78.0 %** | 0.29 | 5,943 | loses 779 : 1,020, −173 |
>
> The only close rival (`p4frozen`) was settled by a **predeclared** 10,000-deck head-to-head on decks no phase had
> used (VALIDATION 310,000–319,999): Optimal won **755 : 704** of the games that differed (8,541 identical),
> **+8.6 points per game (95 % CI +1.9 … +15.3)**; average **8,803**, median 8,900, 48.1 % ≥ 9,000, 15.7 % ≥ 10,000,
> Perfect 75.0 %. The two are practically equal; Optimal also plans with the true scoring. A value model retrained
> under the corrected rule did not help (−7, 401 : 402). Details:
> [Fresh-deck check](#fresh-deck-check-and-the-switch-to-optimal-4-2026-09-21). Averages are averages: any single deck
> can go either way, and no minimum score is promised.

```bash
npm install
npm run app          # http://localhost:5173 – always this address; game history is kept on disk
```

> **Blackjack Arena (2026-10-18).** The menu also offers **Blackjack Arena**: a separate, manually operated blackjack
> analysis / practice mode (single deck, stakes 200 / 350 / 500) with an exact expected-value engine on the remaining
> deck, guided one-step input, undo, settlement, saved matches and replay. Rule profile with observed / assumed status;
> see [docs/blackjack-arena/README.md](docs/blackjack-arena/README.md). `npm run bj:test` · `npm run bj:latency` ·
> `npm run bj:bench`.

Game history is kept in the browser **and** in `~/Library/Application Support/21-strategy/history/` (Windows
`%APPDATA%\21-strategy\history`), so it survives relaunches, browser restarts and new browser profiles. See
[docs/history-persistence/README.md](docs/history-persistence/README.md).

| Command | What it does |
|---|---|
| `npm run app` | Start the app (fixed address, opens the browser, history on disk) – the supported launch |
| `npm run dev` | Start the dev server only (same address and disk history; fails instead of switching ports) |
| `npm test` | All unit / property / consistency tests (Vitest) |
| `npm run typecheck` | TypeScript strict check |
| `npm run build` | Production build (typecheck + Vite) |
| `npm run bench` | Decision-latency benchmark on 10,000 realistic positions |
| `npm run sim -- --games 10000 --policy fast` | Multi-threaded Monte-Carlo simulation (`fast`, `expectimax`, `expectimax-live`, `greedy`, `random`) |
| `npm run tune -- --games 20000` | Weight tuner (coordinate descent on paired decks, validated on fresh decks) |
| `npx tsx scripts/referee.ts` | Checks the engine against Monte-Carlo rollouts on hand-picked positions |
| `npx tsx scripts/pairedBenchmark.ts --engines old,new --set test --games 10000` | OLD vs NEW (or any ablation engine `A,B,C,C2,D,E,F`) on identical decks: full metric table, chain metrics, paired CI |
| `npx tsx scripts/examples.ts --from sim-results/paired/final-test-10k.json` | Decks where NEW beats OLD the most, with the critical move |
| `npx tsx scripts/timeline.ts --engine new --set test --index 17 [--all]` | Scoring-event timeline of one game (base, streak before → after, bonus, total) |
| `npx tsx scripts/reconcile.ts` | Reconstructs the two observed real games from the scoring model |
| `scripts\trainStreakModels.cmd` · `pwsh scripts/tuneLoop.ps1` | Retrain the value models / re-tune the V1 weights under the configured rules |
| `pwsh scripts/detached.ps1 -Name x -Command "…" -Launch` | Run a long job detached (log + exit marker in `sim-results/logs/`) |
| `npx tsx scripts/pairedBenchmark.ts --engines p3,p4 --set validation --start 20000 --games 10000` | Phase-4 engines: `p3` (frozen phase-3 baseline), `p4a` (+ value fix), `p4s` (+ STAY pruning + root confidence), `p4` (+ exact endgame); overrides like `p4@eg=12+egp=4000000`, `p4s@m=<model>`, `dyn:LOW_RESOURCES:safe` |
| `npx tsx scripts/verifyEndgame.ts` | Exact endgame solver vs brute force: thousands of random positions × 12 rule variants |
| `npx tsx scripts/benchEndgame.ts --load sim-results/prof/positions-10.json` | Endgame solver latency (cold / warm), memory, hit rate on real positions |
| `npx tsx scripts/regretP4.ts --engine p4 --cards 10` | Exact regret of an engine in the last cards, by cards remaining / decision type / STAY class |
| `npx tsx scripts/oracleGap.ts --engine p4` | Search-depth regret at 11+ cards by game phase and decision type |
| `npx tsx scripts/rootConfidence.ts` · `scripts/perfectCalibration.ts` | Calibration studies behind the root-confidence thresholds and the Perfect-bonus probability |
| `npx tsx scripts/examples.ts --from … --groups wins,losses,ties` | 5 wins / 5 losses / 5 near-ties between two engines, with the critical move |
| `npx tsx scripts/profileExact.ts` · `scripts/profSummary.ts` | CPU profile of the old exact solve (self time by function) |
| **Phase 5** | |
| `npx tsx scripts/genReturns.ts --out training-data/gen1 --games 20000 --engine p4` | Training data: Monte-Carlo returns of the frozen phase-4 engine + exact endgame values, TRAIN decks only, sharded |
| `npx tsx scripts/trainLinearReturns.ts --name optimal-lin-v1 --data training-data/gen1` | Refit the linear value model on those targets (hold-out by whole games) |
| `npx tsx scripts/trainNet.ts --name optimal-net-v1 --data training-data/gen1 --base optimal-lin-v1 --hidden 16` · `scripts/trainTables.ts` | The non-linear candidates (small MLP; lane-shape tables) |
| `npx tsx scripts/nodeCost.ts --engines p4@m=optimal-lin-v1,p4@m=optimal-net-v1` | µs per search node per value model → node budgets for EQUAL-TIME comparisons |
| `npx tsx scripts/pairedBenchmark.ts --engines p4,p5@m=optimal-lin-v1+miss=0.25 --set test --start 100000 --games 10000` | Phase-5 final benchmark (per-game records, threads, machine and rules version saved) |
| `npx tsx scripts/finalReport.ts --from <file> --markdown` | Every metric of the phase-5 report with paired 95 % CIs (means, medians, rates, score sources) |
| `npx tsx scripts/liveLatency.ts --engine optimal --games 30 --ponder` | Latency of the real live code path + background pre-search time + memory, on this machine |
| `npx tsx scripts/explainDecisions.ts --engine … --examples` · `--tail --from <file>` | Example decisions with every alternative valued (exact solver / unpruned deeper search); regret of low vs median games |
| **Phase 6** | |
| `npx tsx scripts/humanReplay.ts` (`--rules old4th`) | Replays the recorded human game card by card: 11,000 (10,500 under the old 4th-clear rule) |
| `npx tsx scripts/humanDeckEngines.ts --engines p4frozen,p4safe,sf` | The same deck played by the engines (current card + unseen counts only) |
| `npx tsx scripts/genSafeDecks.ts` | The 1,000 fresh final decks (seeded xoshiro128**, unbiased Fisher-Yates, overlap checks, SHA-256) |
| `npx tsx scripts/pairedBenchmark.ts --engines p4frozen,sf,p4safe --decks sim-results/safe1000/decks-final-1000.json` | The final paired run on those decks |
| `npx tsx scripts/inspectGames.ts --from sim-results/safe1000/final-1000.json --engine sf --baseline p4frozen` | Worst games and largest paired losses, every alternative valued |

---

## Playing

* **One tap per card.** Tapping a card button (or typing it) records the card, removes it from the deck, runs the
  strategy, shows the move **and applies it**, all in the same input event. There's no confirm or submit button.
* **You put it somewhere else?** Tap the column you actually used. The *most recent card* moves there and the
  game is recalculated from the snapshot taken before that card (score, clears, lives, streak, perfect-run flag). It
  is not counted as a new card.
* **After a recommended Hold** (`HOLD C1 → PLAY C3`):
  * tap **another** column → "I held C1 as told, but the card went there" (the Hold is kept);
  * tap **C3 itself**, or the **I DIDN'T HOLD** button → "I played C3 without holding" (the Hold is refunded and
    the outcome – usually a bust – is recomputed);
  * held a *different* column than told → Undo, `HOLD` + that column, re-enter the card, then tap where it went.
* **Undo** restores the complete previous state (immutable snapshots).
* **Hold** (manual): `HOLD`, then tap the column to clear. Recommended Holds are shown as `HOLD C3 / THEN PLAY → C3`.
* **New Game** needs a second tap within 2.5 s.
* Errors never touch state, e.g. `NO 7s REMAINING` when a fifth 7 is entered (tens allow 16).
* The game (with its full undo stack) is saved to `localStorage` when the browser is idle after each move –
  about 50 KB for a whole deck, never on the input path – and restored on reload after a full consistency check.

### Keyboard (no focus needed; held keys and Ctrl/Cmd/Alt shortcuts are ignored)

| Key | Action |
|---|---|
| `A` | Ace (`1` is deliberately unbound so typing "10" can't enter two cards) |
| `2`–`9` | 2–9 |
| `0` or `T` | 10 / J / Q / K |
| `Q` `W` `E` `R` | Move the most recent card to C1–C4 (or pick the column in Hold mode) |
| `H` | Hold mode |
| `Backspace` / `U` | Undo |
| `Esc` | Cancel Hold mode / close menu |
| `Space` / `Enter` | Practice mode: enter the dealt card |
| `B` · `J` · `N` · `Z` | **21 Blitz preset only:** wild black Jack · red Jack (a ten) · "I saw the next card" (then its rank) · the game's own Undo |

### Menu (☰)

Play · **Replay** · **Results** · Practice deck (tap or auto-deal) · 3-minute practice timer · the engine
(**Optimal** – read-only, there is nothing to choose) · explanation · remaining deck · sound/haptics (off by
default) · developer panel (which also reveals the **Simulation Lab**, development tooling that runs the V1
research baseline) · the rule assumptions, each labelled VERIFIED / OBSERVED / ASSUMED.

Settings saved by earlier builds (strategy mode SCORE / SAFE / HIGH-ROLL / Classic, Fast / Expectimax, depth,
time budget, custom weights) are migrated once on load: the display preferences are kept, everything else is
dropped, the saved game is not touched. Results recorded with an earlier engine are listed as "Legacy".

## 21 Blitz preset (Tether Studios / Skillz) – phase 16, 2026-10-04

The app now has **two game presets** (menu → Game): **Triumph 21** (everything above and below, unchanged – same
rules object, same rules version `r130489e2`, same saved-game key, same recorded games) and **21 Blitz**. Switching
keeps each game's own saved session and history; switching back resumes where you were.

**Blitz rules as implemented** (`src/config/blitzRules.ts`, transcribed from tetherstudios.com/game-rules/21-blitz,
checked 2026-10-04; every rule carries an evidence label – TRANSCRIBED / INFERRED / PROVISIONAL – and the open
questions are listed in the menu): 4 columns, one 52-card deck (A–9 ×4, **14** ordinary ten-value cards = 10/Q/K ×4
+ **2 red Jacks**, **2 wild black Jacks**), 180 s, third bust ends play, no Holds. 21 = **400**; wild clear = **200**
(a wild always clears the column it is placed on – the empty column too, INFERRED); five cards ≤ 21 = **600** (a
five-card 21 pays 1,000, additive); consecutive clears **+250 / +500 / +750 / +1,000 / +1,250** for the 2nd–6th; no
busts = **+100**; perfect (every column empty at the end) = **+1,000**; **10 points per remaining second**. No
two-card blackjack award. Undo is unlimited in the client but only reverses the latest action; looking at the next
card is allowed.

**What the Blitz engine is:** Optimal 8's decision procedure under the Blitz rules (`blitz-optimal-8-v1`): never a
deliberate bust, look-ahead search, exact solver for the last 12 cards, no Triumph 9,000-target. Three things are new:

* **The observed next card** – press `N` (or SAW NEXT) and then the rank you saw; the next recommendation is
  conditioned on it (the search and the exact solver branch on that card at the root; nothing is cached under it).
* **The game's Undo** – `Z` (GAME UNDO) is the client's own Undo of the latest plain placement; `⌫`/`U` stays the
  app's input correction ("I typed the wrong card"). The two are recorded differently in the replay journal.
* **Undo recovery** – when every column busts for the card in hand and the previous placement can still be taken
  back, the engine checks whether undoing it and putting the previous card elsewhere (knowing this card follows) is
  worth more than the forced bust, net of the time cost; if so the panel shows the three steps (UNDO · re-place · place).

Keys in Blitz: `B` = wild black Jack, `J` = red Jack (an ordinary ten), `0`/`T` = 10/Q/K, `N` next card, `Z` game
Undo. A generic "J" is never a button: the colour decides the type, so it has to be typed as `B` or `J`.

**Leaf evaluator:** the Triumph production model `streak-full-v2`, used as a **labelled fallback** (the menu says so).
A model trained under the Blitz rules by the existing pipeline (`npm run train -- --rules blitz --name blitz-lin-v1`:
3,000 TRAIN games, 32 V1-heuristic rollouts per state, 37,027 states, hold-out R² 0.76, records
`rulesVersion(BLITZ_RULES)`) was measured inside the full search on 400 identical dev decks and did **not** beat the
fallback: 9,083 vs 9,193 displayed, paired −110 ± 152, 158 wins / 185 losses. It stays in the registry (benchmark
`--model blitz-lin-v1`) and is not promoted; a better Blitz model needs targets from the search policy itself.

**Time model (ASSUMED, not measured):** 2.0 s per card, 0.5 s per undo, 0.8 s to re-place (`src/config/blitzEngine.ts`).
Time is not part of the search tree: it is charged per action and converted at 10 points/s; the planner compares an
action's expected points with its time cost directly. Every Blitz number is conditional on this and on the PROVISIONAL
rule fields.

**Benchmark** (`npx tsx scripts/blitzBenchmark.ts`, identical seeded Blitz decks, paired). Final run, 1,000 held-out
decks (610,000–610,999), displayed score = board + time: `base` (no peek, no recovery) **9,237 ± 93**; `none`
(undo recovery only) 9,229 (−8, −38 … +22); `always` peek 9,305 (+67, −39 … +173: +298 board, −231 time);
`selective` peek (value of information vs expected undo + re-place cost) **9,355 ± 94 (+117, 95 % +8 … +227)**, no-bust
games 60 % vs 50 %, 0 avoidable busts everywhere. Dev run (400 decks) and the full tables: `HANDOFF.md`,
`sim-results/blitz/`. Live path: 14.8 ms mean, 49 ms p99 per decision (`scripts/blitzLatency.ts`).

Triumph is **bit-for-bit unchanged** by all of this: the paired benchmark of `optimal`, `optimal7` and `optimal6` on 40
VALIDATION decks produced identical records before and after the engine generalisation (`sim-results/` compare log in
`HANDOFF.md`), and the full test suite pins the Triumph rules version.

## How 9,000+ games are actually won

Every number here comes from `src/config/gameRules.ts` and from paired benchmarks in `sim-results/`,
not from intuition. The engine plays this way already; this section is so you can see why.

### The points are in the streak, not in the hands

| What you clear | Base |
|---|---:|
| 21 | 400 |
| Three sevens | 600 |
| Five cards without busting | 800 |
| Five cards making 21 | 1,000 |
| Finishing the deck without a bust | 1,000 |

Only the highest category pays. What changes a game is the **consecutive-clear bonus**: the 2nd clear in
a row pays +250, the 3rd +500, the 4th +1,000.

- Four 21s scattered through the deck: **1,600**.
- The same four 21s on four consecutive cards: **3,350**.

That gap — 1,750 points of pure streak bonus — is the difference between a 7,500 game and a 9,500 game.
A STAY does **not** break a streak. Any card that does not clear a lane does.

### Four in a row is the ceiling

Each clear empties its lane, and a single card cannot clear an empty lane, so every clear in one run uses
a different lane. After four, the board is empty and the run is over by construction. Plan runs of three
to four, then rebuild — chasing a fifth is chasing something the rules do not offer.

### Lane roles: narrow finishers and flexible finishers

A four-card lane whose minimum total (aces as 1) is **11 or less** cannot bust on any card: even a ten
keeps it at 21 or under, and the fifth card pays at least 800. That is a **flexible finisher** — it
scores on *any* rank.

A lane sitting on 11 with two cards is a **narrow finisher**: only a ten completes it.

The rule that extends chains: **spend the narrow lane first, keep the flexible one.** With C1 = [5,6] and
C2 = [2,2,3,4] and a ten arriving, playing the ten into C1 (21, 400 + streak) keeps C2 able to clear on
whatever comes next; playing it into C2 (a 1,000-point five-card 21) scores more right now and leaves the
next card needing a specific rank. Over those two cards the first line is worth 2,700 against 1,500 on
nine of the ten possible follow-ups — and the same 2,900 on the tenth.

### The tens decide the busts

Sixteen of the 52 cards are worth ten. A lane at 12 or more can never take one again. When three lanes
are ten-dead and your Holds are gone, the next ten costs a life — that is where almost every bust in a
good game comes from. Keep at least one lane that can still accept a ten, and count how many are left.

### Holds are for congestion, not for comfort

You get two. A Hold empties a lane without scoring and without breaking the streak. Spending one early
because a lane "looks high" removes the escape you will need later; hoarding both to the end wastes them.
Use one when a lane is ten-dead, the deck still holds many tens, and nothing else can absorb the next one.

### What "no busting" really costs

A bust is not always a mistake: it empties the lane, which is why the engine sometimes takes one on
purpose. But it costs a life and the 1,000-point perfect-deck bonus. Measured over 10,000 fresh decks,
the shipped engine busts 0.39 times per game and about half of those are avoidable — it chose a bust
although a safe action existed.

A perfect no-bust deck cannot be guaranteed: a legal deck can open with thirteen ten-valued cards, four
lanes hold eight and two Holds absorb four more, so the thirteenth forces a bust. What can be guaranteed
is never busting when a safe action exists.

### What the engine does now (optimal-5, 2026-09-25)

Since 2026-09-25 the production engine **never busts when a safe move exists** – at the root, inside its
own search tree, and in the background pre-search. Measured on 1,000 fresh decks it has NO avoidable
busts, does not raise the ≥ 9,000 rate, and costs a difference in score that cannot be told apart from
zero at that sample size (sim-results/streak-phase8/REPORT.md):

| On 1,000 fresh decks | until 2026-09-25 (optimal-4) | now (optimal-5) |
|---|---:|---:|
| Average score | 8,813 | 8,789 (−24.9, 95 % CI −68 … +18) |
| Avoidable busts / game | 0.20 | **0.00** |
| Busts / game | 0.39 | 0.29 |
| Decks finished with no bust | 75.2 % | **78.2 %** |
| Decks completed | 98.6 % | **99.2 %** |
| Games ≥ 9,000 | 46.7 % | 46.4 % |

### Using all the cards (optimal-6, 2026-09-26)

Where the deck goes, measured on every benchmark since phase 9: about **44.5 of 52 cards are scored**.
The rest are structural — ~3.5 removed by the two STAYs that exist to prevent busts, ~2.7 left in lanes
that are mid-build when the deck ends, ~1 lost to busts. Three ideas to use more of the deck were tested
on fresh paired decks (sim-results/cardflow-phase9/REPORT.md):

| Idea | 1,000-deck result | Kept? |
|---|---|---|
| Steer low cards into five-card "sink" lanes | +0.8 points/game (CI −31 … +32) | no |
| Choose chain lanes to keep flexible finishers | −9.3 points/game (CI −36 … +18) | no |
| **Solve the last 12 cards exactly instead of 10** | **+20.0 points/game (CI +7.3 … +32.7)** | **yes** |

None of them changed how many cards get used (44.5–44.6 for every engine). The deck is already used close
to its practical limit; the points are in how cards are grouped into consecutive clears.

### Five-card chase, all 52 cards, and a 26-engine tournament (2026-09-26)

- **Going for five-card 21s instead of short 21s loses** at every strength (−160 to −740 points/game; "never
  make a short 21" averages ~2,000 — third bust in 300 of 300 games). A deck holds at most five five-card hands,
  and the sixteen tens need the fast short 21s. `sim-results/fivecard-phase10/REPORT.md`
- **Using all 52 cards is almost never possible.** A game that scores every card must be exactly fifteen 3-card
  21s + one Ace-and-ten + one five-card hand of 14. Even knowing the whole order in advance, only ~24–27 % of
  decks allow it (best average 50.9 cards); the engine scores ~44.9 and never all 52. Rewarding card use costs
  points. Prediction beyond exact card counting is impossible with a fair shuffle.
  `sim-results/fullclear-phase11/REPORT.md`
- **Tournament (26 engines, 300 decks, then a 1,000-deck final):** the highest average is `p4open` — production
  with the "never bust when a safe move exists" rule switched off: +48.9 points/game (95 % CI +7.9 … +89.9) and
  fewer bad games, but 3 pp fewer Perfect decks and ~0.2 deliberate busts per game. It does not pass the
  pre-declared bar (safety limits, Bonferroni by a hair), so it was put to the user as a score-vs-no-bust choice.
  `sim-results/tournament/REPORT.md`

### What the engine does now (optimal-6, restored 2026-09-27)

Production is **optimal-6** again: the 12-card exact endgame with the "never bust when a safe move exists"
rule on at every ply. optimal-7 (the tournament winner, below) ran for one evening; the user chose safety back.
The trade, from the two independent 1,000-deck measurements:

| | **optimal-6 (now)** | optimal-7 (one evening) |
|---|---:|---:|
| Average score | 8,737 – 8,765 | 8,814 (+25 to +49 per game, depending on the deck set) |
| Perfect (no-bust) decks | **78 %** | 75 % |
| Busts / game, of which deliberate | **0.29, none** | 0.40, 0.19 |
| Games ≥ 9,000 | 46–50 % | 50 % |

Nothing else changed: the Coach, the win/loss record and the results import from the same branch are in. The
tournament build stays available as benchmark engine `p4open` and as the Coach's "Allow deliberate busts"
challenger, so the comparison can go on in practice games.

### What the engine did for one evening (optimal-7, 2026-09-26 – set back the next morning)

The user chose the higher average: production is the tournament winner. It is optimal-6 with the "never bust
when a safe move exists" rule switched **off** – same value model, same search, same 12-card exact endgame,
same speed. Measured on the 1,000-deck final (VALIDATION 470,000–470,999):

| | optimal-6 (until 2026-09-26) | **optimal-7 (now)** |
|---|---:|---:|
| Average score | 8,765 | **8,814** (+48.9, 95 % CI +7.9 … +89.9) |
| Decks won : lost (of 348 that differed) | 150 | **198** |
| Games under 6,000 | 26 | **11** |
| Perfect (no-bust) decks | **78.1 %** | 75.0 % |
| Busts / game (deliberate) | **0.29 (0.00)** | 0.40 (0.19) |
| ≥ 9,000 / ≥ 10,000 | 49.9 % / 15.5 % | 49.6 % / 15.9 % |

Its deliberate busts come late (median card 42), almost always with both Holds spent, and act as a third Hold
that empties a clogged lane; the app now says so ("Bust C3 on purpose") instead of claiming there was no safe
column. The rule-on build stays available as benchmark engine `optimal6`.

### Coach – the side engine (2026-09-27)

Menu → **Coach** (and the COACH button on the game-over screen). It never touches the live input path; it works
on recorded games and on practice decks in Web Workers, only when a button is pressed:

- **Record** – W–L–T, win rate, your average vs the opponents' (from the results you enter after each game; the
  Results view can also import a pasted list, one "me - opponent" per line).
- **My games, analysed** – for every recorded game: what the engine scores on the very same deck ("engine line"),
  the **perfect-foresight ceiling** for that deck (exact DP, `src/engine/clairvoyant.ts`; a lower bound with
  "Search deeper" when the state budget runs out), the cards where you did not play the recommendation with the
  engine's own estimate of the cost, and the exact loss over the last 10 cards. Aggregates: points left on the
  table vs foresight, cost of deviating, the engine's own gap.
- **Practice on the side** – a challenger engine (the old never-bust rule, twice the search, a 13-card endgame, a
  Perfect-run guard; `src/config/challengers.ts`) plays fresh decks paired against the production engine, and can
  replay your recorded decks; a ledger accumulates across sessions and says when a lead is decisive (95 % CI).

### The dream game, the foresight ceiling, and great setups (phase 12, 2026-09-26)

- **The highest score the rules allow, choosing the order of all 52 cards and every placement, is 15,650**: 18 clears
  (4 blackjacks, 12 ten-plus-pair 21s, 4-4-4-9, 7-7-7) in four chains of four plus a closing pair, one card stranded
  on purpose — proved optimal by an exact integer programme and replayed through both engines
  (`sim-results/dream/dream-deck.md`). Scoring all 52 cards caps a game at 15,400; five-card 21s lower the optimum.
- **Knowing a real deck's order but not choosing it** is worth 13,148 on average (97 decks), 4,358 more than the
  engine — 87 % of the gap is chains of four (2.6 per deck vs 0.14) (`clairvoyant.md`).
- **Setups, exactly:** a ten-lane fires 32 %, any other short lane 8 %, a 4-card lane at hard ≤ 11 always; four narrow
  lanes complete a chain of four 0.19 % of the time, a flexible finisher + ten-lane + two narrow 5.9 %, two finishers +
  ten-lane 28 %; keep the sure lane for last (greedy firing halves the streak points). The engine has all four lanes
  armed on 13 % of decisions and fires all four 2.2 % of those times (`setups.md`, `REPORT.md`).

### The opponent study – five recorded head-to-heads (phase 13, 2026-09-27)

The user's regular opponent (last 50 games: 8,799 average, 8 over 10,000) was recorded playing THE SAME five decks as five of
our live games. His transcripts were verified against his on-screen scores and replayed through the engine; every claim
below is measured (`sim-results/opponent/REPORT.md`; scripts `opponentReplay.ts`, `opponentCompare.ts`, `opponentFit.ts`, `opponentRollout.ts`).

- **He won all five, 9,500 vs 8,890 (+610/game).** Same STAY count, no avoidable bust on either side; he scored 76 cards to
  our 72 and took 9,500 streak points to our 8,250 – two 3-chains in v1, two 4-chains in v4.
- **Last 12 cards: he was exactly optimal in 5 of 5 games; we lost 131 points in two.** Our live decisions at 12 and 11 cards
  left came from the background pre-search, not the exact solver: at 1.3–2.5 s per card the main-thread pre-solve (8 ms
  slices, ≤ 2.5 s) had not finished. **Fixed:** the background worker now pre-solves the exact endgame itself
  (`OPTIMAL_WORKER_SEARCH`, 2,500,000 states per position, likeliest ranks first, memo kept between cards); an exact
  pre-search is the input path's EXACT endgame with no synchronous solve. Measured at 1.5 s per card (20 games): exact decisions inside the window 78 % → 83 %, no input-path fallbacks, p99 29.5 ms, max 29.6 ms.
- **Middle game: skill, not only luck.** At the 36 decisions where his move and ours leave different boards, both boards
  were played out 1,000 times on the same random continuations under the same policy: his choices are worth **+1,033 ± 200
  points over the five games (≈ +207/game) in expectation**; on the real card orders they paid +2,400 (the rest was luck).
  Eleven of his moves are clearly better, six clearly worse. His edge is one idea: a low four-card lane (a 12 or an 18 of
  four cards) is an asset that scores with most of the deck and can become a five-card 21 – he builds and keeps them where
  our value model prefers a T-catcher or cashes early – and he takes a 21 when it is there.
- **No setting of the current model copies him.** Deeper search (32,000 nodes, late boost) plays OUR move at every one of
  those positions, and the 20× evaluation sides with him at only four of the eleven; belief tilts (weaker streak table, dearer 21s and five-card hands) gain at most four
  agreements out of 260. Copying his lane valuation needs a different value function, and the 36 rollout positions are the
  labelled cases to train and test it on.
- **The predeclared 400-deck paired run (fresh VALIDATION decks 480,000–480,399):** `nodes=32000` +73.8 (SE 43, 95 % CI −11 …
  +159, perfect +1.7 pp) and `late=24x8` +11.5 (SE 26) versus production 8,667. **Nothing promoted** – the interval includes
  zero; the 4× search stays a candidate for a 1,000-deck confirmation. An exploratory run of the two weaker-streak-belief variants on the same decks: +26.8 (SE 40) and +65.8 (SE 52, perfect +4.2 pp, streak points −81) – both intervals include zero; a lead for a fresh 1,000-deck run, not a change.
- **Why he averages more than 8,800 while the engine simulates 8,737:** in expectation he is a little better than the engine in
  the middle game and equal at the end; on these five decks the margin was two-thirds luck. Beating him means the worker
  endgame (shipped) plus a value model that prices four-card low lanes the way the rollouts do.

### Matching the opponent move for move – and why that is not the edge (phase 14, 2026-09-27)

The follow-up question: replay his games with the engine, make it play his moves for his scores, then use that to win.
Criteria first (`sim-results/opponent/ACCEPTANCE-2.md`), three candidate families built in parallel, everything measured
(`sim-results/opponent/REPORT.md`, "Phase 14").

- **The engine now plays like him.** `optimal@rules=abcd` (engine `p14rules`, `src/engine/laneRules.ts`) applies the four
  decision classes from his games – a low four-card lane is an asset, cash the offered score when the alternative build is dead
  or redundant, a non-scoring ten goes to the empty lane or a total ≤ 14, never cover the lone Ace – as deterministic root rules
  with ≥ 13 cards to come. It reproduces **10 of his 11 clearly-better decisions and 235 of his 260 moves**, and plays his five
  decks to 46,200 (he: 47,500; `ab:300` reaches 47,100). Production made none of the 11 and scored 42,800 on those decks.
- **Playing like him loses on decks he never played.** On 200 fresh paired decks the full mimic is **−104.5 ± 67** per game
  against production (perfect decks 81.5 % vs 82.0 %), the four-card-lane rules alone −65 ± 47, the leaf-value knobs that
  reproduce 4–5 of his moves −100 ± 70; the mildest rule set (`ab:300`) is neutral (−5 ± 41). Four times the search: +74 on
  400 decks became **+20.1 ± 24.3 on 1,000** – not distinguishable from zero. Nothing was promoted; production optimal-6 with
  the worker endgame stays.
- **Why both are true.** Re-running the causal rollouts with a production-strength continuation (8,000 nodes) confirms his
  top decisions are better at those positions (+315, +275, +190, +121, +115). But the positions were selected where he
  differed and won; rules fitted to them fire about 1.4 further times per game where they are wrong, and the total is
  negative. His style is a set of good moves in specific spots, not a better policy.
- **The honest standing:** production simulates 8,766 on 1,000 fresh decks; his last 50 games average 8,799 – the same
  player within a 50-game standard error (≈ 190). His five recorded wins were the live endgame gap (fixed), a few positions,
  and mostly the order of the cards. An edge over him has to come from the value model (a retrain with production-strength
  labels on positions the policy avoids), not from copying his choices; every cheap re-weighting tried lost.
- Tools kept for research (all default off, production bit-identical): `optimal@rules=<letters>[:<margin>]`,
  `optimal@four=X+four18=Y+gamma=g`, `scripts/opponentMatch.ts` (replays his decks with any engine).


### Value research: close decisions, rollout votes, a 13-card endgame (phase 15, 2026-09-27)

- **The value model is well calibrated in close decisions.** On 3,333 close decisions of production's own play, labelled with
  paired causal rollouts, the search's value gaps match the rollout truth almost one for one. A 16-rollout vote is WORSE than
  the search (−16.0 ± 2.7 points per close decision); votes break even at about 64 rollouts and gain +8.0 ± 3.5 at 256 – real
  headroom (≈ 170–200 per game) that only a computation hundreds of times too slow for play can see.
- **Nothing shipped.** A rollout-trained re-ranker was null on held-out decks (+1.0 ± 1.3 per close decision); the 13-card exact
  window screened +17 ± 10 and confirmed at −2.0 ± 4.2 on 1,000 decks. Two new exact solver reductions (bit-for-bit verified)
  cut 13-card solves 1.4–1.9× but still fit only half of them in the worker's budget.
- Research knobs kept, all off by default: `@rerank=`, `@rolltie=`, `@egred=1`, engines `rerank1`, `p15tie16`, `p15tie32`,
  `p15eg13`, `p15eg13red`. Report: `sim-results/opponent/REPORT.md` (Phase 15).


## Game history, replays and downloads

**Every game you play is saved automatically** – no button to press. Menu ☰ → **History** lists them newest
first with date, score, busts, holds, cards played, whether they finished, and where they came from (real
play, practice, or "unknown" for a game recovered after a reload).

| Action | What you get |
|---|---|
| **Open replay** | the same replay screen the current game uses: every card, the move, the score and the decision time |
| **Download replay** | one readable `.json` file, e.g. `21-replay-2026-09-24T03-10-00Z-7500-ab12cd34.json` |
| **Download all (N games)** | ONE `.zip`: `manifest.json`, `summary.csv` (a row per game for a spreadsheet), `replays/…json` (one per game) and a `README.txt` |
| **Delete** | removes one game (asks for confirmation first) |

What is in a replay file: the schema version and game id, the engine, model and **the actual rules snapshot**
it was scored with, the starting state, an event journal (cards, holds, corrections with the entry they
supersede, undos, finalisation), the canonical move list, and – per decision – what the engine recommended,
what was applied, who chose it, the estimated value, the alternatives it considered, how the answer was
produced (background pre-search / live search / exact endgame solver) with the search telemetry, and the
calibrated perfect-run probability. Anything that was not measured is `null`, never a zero that looks like data.

Storage is device-local (IndexedDB, this browser profile) – the downloads are your portable backup, and
nothing is uploaded anywhere. **"Saved to History" appears only once the write transaction has completed**;
if storage is blocked or full, the app says so, keeps the replay in memory, and offers Retry and Download
instead of pretending. Simulation Lab and benchmark runs never enter this history.

Under the hood: `src/replay/schema.ts` (the one versioned contract), `recorder.ts` (pure record building),
`historyService.ts` (one record per game, off the input path), `replayDb.ts` (IndexedDB; a write resolves on
transaction completion, not request success), `exportBundle.ts` + `zip.ts` (a dependency-free ZIP writer).

---

## Architecture

```
src/
  config/gameRules.ts        ← EVERY rule value + every rule assumption (single source of truth) + rulesVersion() hash
  config/optimalEngine.ts    ← THE production engine "Optimal": model, time budget, expected distribution (one switch point)
  config/strategyWeights.ts  ← every strategy weight (tuned by simulation)
  types/game.ts
  engine/
    handEvaluator.ts         ← the one Ace/Blackjack evaluator
    scoringEngine.ts         ← the one scoring/clearing function + streak update
    columnTable.ts           ← compact column codes; transition table GENERATED from scoringEngine
    compactGame.ts           ← allocation-free game model for search/simulation (proven ≡ gameEngine)
    gameEngine.ts            ← immutable GameState transitions + invariant checks
    session.ts               ← auto-apply, correct-last-card, undo, hold, new game
    boardEvaluator.ts        ← static board evaluation (the heuristic)
    strategyEngineFast.ts    ← Version 1 heuristic engine
    strategyEngineExpectimax.ts ← optional deeper engine (memo, pruning, time budget)
    strategyEngine.ts        ← recommendMove(): fast first, optional expectimax, reasons, confidence
    strategyEngineV2.ts      ← the search of the Optimal engine (value model + expectimax + exact endgame)
    optimalRecommender.ts    ← production recommender: pre-search → search → V1 fast fallback (a card is never dropped)
    ponderCore.ts            ← background pre-search of the next decision (keys, cache, steps) – pure
    valueModel.ts · valueNet.ts · laneTables.ts · mlp.ts ← value models (linear; phase-5 non-linear candidates)
    simulator.ts             ← Monte Carlo, rollouts, auto-play
    benchmark.ts             ← latency benchmark
  hooks/gameStore.ts         ← synchronous store (useSyncExternalStore): input → decision → apply in one event
  hooks/ponderClient.ts      ← main-thread side of the ponder worker (request ids, keyed lookup, silent off-switch)
  components/                ← UI only; no strategy or rule logic
  workers/                   ← ponder.worker.ts (background pre-search) · Simulation Lab / deep-check / benchmark
  tests/                     ← Vitest
scripts/                     ← simulate / tune / bench / referee CLIs (multi-threaded)
```

Correctness guarantees built into the design:

* Rules live only in `gameRules.ts` + `scoringEngine.ts`. The fast lookup table the search uses is **generated**
  from `scoringEngine.ts`, and a test compares it with the canonical function for every reachable column under
  every rule variant.
* The allocation-free model used by the strategy and simulator is replayed against the real game engine on
  thousands of random games with random moves, Holds and busts (`compactGame.test.ts`) under every rule variant,
  including streak rules, additive stacking and non-clearing busts.
* Totals are never stored; they're always derived from the actual cards. Derived counters are computed in one
  `commit()` function and checked by `checkInvariants()` after every live move.

---

## Strategy logic

**Objective:** maximize expected final score while protecting the no-bust run.

### Static board evaluation (`boardEvaluator.ts`)

For the board *after* a candidate move and the real remaining deck, for **every rank still in the deck**
(weighted by copies ÷ cards remaining) it measures:

* how many columns could take that card without busting → **stuck risk** (no safe column: the card would force a
  Hold, or a bust if no Hold is left), **single-landing risk**, **flexibility**
* whether it would score, and the best score available → **next-card score chance**, plus extra scoring options
* column shapes by total (hard/soft tables), **empty columns**, **lone Ace** (scaled by ten-value density),
  **7-pairs** (scaled by 7s left), **3- and 4-card five-card setups** (exact two-draw probability)
* **Holds in reserve** (worth less as the deck empties)
* a principled **floor**: no position is worth less than losing every remaining life on the next cards

Transitions add real points (21 / 7-7-7 / five-card / five-card 21 / streak / perfect bonus) and a **bust cost**
(life, perfect run, game over). Choosing a bust while a safe play or Hold exists costs an extra `deliberateBust`
penalty.

### Engines

> This section describes the phase-1 engines, which are kept as research baselines. Since phase 5 the app plays
> with ONE engine, **Optimal** (`src/config/optimalEngine.ts`). Since the end of phase 6 its decisions are those of
> the phase-4 search with the corrected rewards and the no-avoidable-bust rule (`p4safe`); see the
> [phase-6 report](#phase-6-report--safety-first-corrected-scoring-1000-fresh-decks).

* **Fast** (`strategyEngineFast.ts`): evaluate every distinct legal move (4 plays + Hold combinations,
  duplicates removed) with the static evaluation. About 0.01 ms per decision.
* **Expectimax** (`strategyEngineExpectimax.ts`): move → every possible next rank (by remaining-deck
  probability) → best reply → … → static evaluation at the leaves. Memoized on canonical (sorted) boards + exact
  deck, iterative deepening, root pruning, predictive depth cut-off, hard deadline. If it can't finish a
  depth in time it returns the fast result (`fellBack`).
* **Live default: Expectimax depth 2, 35 ms cap.** It's the strongest option that stays inside the latency
  targets (see below). Fast is always computed first and used as the fallback.

Every recommendation carries its value, a confidence (gap to the runner-up), every alternative with a signed
term breakdown (shown in the developer panel), and plain-language reasons.

---

## Results

### Simulation (identical shuffled decks per comparison, 95% CI on the mean)

| Engine / weights | Games | Avg score | Median | Perfect runs | Games with a bust | Avg Holds used |
|---|---|---|---|---|---|---|
| Random plays | 10,000 | 388 | 400 | 0% | — | 0 |
| Naive "closest to 21" | 10,000 | 3,806 | 4,000 | 8.0% | 92.0% | — |
| Fast · hand-set starting weights | 20,000 | 4,768 | — | 9.3% | 90.7% | 2.00 |
| Fast · tuned weights | 20,000 | 6,760 | 7,000 | 66.9% | 33.1% | 1.48 |
| Expectimax d1 · tuned | 10,000 | 7,081 ±19 | 7,400 | 76.0% | 24.1% | 1.32 |
| **Expectimax d2 · tuned (live default, exact live search)** | 10,000 | **7,183 ±18** | **7,400** | **78.4%** | 21.6% | 1.29 |

Live default, 10,000 fresh decks (seed 31337): highest 8,600 · lowest 400 · deck completed 99.0% ·
avg 21s 12.7 · five-card 0.86 · five-card 21 0.50 · three-7s 0.22 · avg busts 0.28.

### Decision latency (`npm run bench`, 10,000 realistic positions, desktop CPU, Node)

| Engine | mean | median | p95 | p99 | max |
|---|---|---|---|---|---|
| Fast | 0.015 ms | 0.013 | 0.031 | 0.068 | 1.2 |
| Expectimax d1 | 0.11 ms | 0.10 | 0.26 | 0.37 | 1.0 |
| **Expectimax d2 (live default)** | **1.2 ms** | 1.16 | **2.5** | **3.0** | 4.1 |
| Expectimax d3 (adaptive) | 18.9 ms | 19.7 | 35.5 (cap) | 35.7 | 36.0 |

In the browser (production build): decision + React render + commit averaged **2.5 ms (p95 5.1 ms, p99 7.3 ms)**
over three full games.

Note: `src/tests/benchmark.test.ts` runs the benchmark in a real Node child process. Timing the same code
*inside* the Vitest runtime reads ~6× slower (its module runner defeats V8 optimisations), which is not
representative of the browser.

---

---

# Optimization report (phase 2 – learned value function)

All comparisons below are **paired** (identical shuffled decks), on deck sets that are disjoint by construction
(`src/training/seeds.ts`): TRAIN for data generation, VALIDATION for model selection, TEST for the final numbers.
Nothing was ever tuned on TEST. Every number is reproducible from the commands shown; per-game scores are saved
under `sim-results/`.

## 1. The ceiling: what the rules allow

`npx tsx scripts/clairvoyant.ts` solves each deck **exactly with the whole card order known in advance**
(dynamic programme, Holds allowed). No strategy can beat it.

| | mean | max |
|---|---|---|
| Clairvoyant bound, 20 VALIDATION decks (identical at 10 and 20 decks) | **8,420** | 8,600 |
| Old live engine on the same decks | 7,360 | |

So with the rules as configured (**streak bonus = 0**, highest award only) a 9,000 *average* is mathematically
impossible – even perfect foresight averages ~8,400 – and the old engine is ~1,000 points below that bound. Your real
9,000+ games therefore cannot come from column play alone: the real game must award streak points (or stack
bonuses). See §6.

## 2. Baseline (frozen) – V1 engines on 100,000 untouched TEST decks

`sim-results/baseline/baseline-v1-*.json`

| Engine | Mean | Median | P10 | P90 | ≥8k | ≥9k | Perfect | Deck done |
|---|---|---|---|---|---|---|---|---|
| Random plays | 384 | 400 | 0 | 1,200 | 0% | 0% | 0% | 0% |
| Naive closest-to-21 | 3,809 | 4,000 | 2,000 | 5,400 | 0% | 0% | 8.3% | 56.9% |
| V1 fast heuristic | 6,746 ± 7 | 7,000 | 5,200 | 7,800 | 8.75% | 0.00% | 66.6% | 97.1% |
| V1 Expectimax d1 | 7,081 ± 6 | 7,400 | 5,800 | 8,000 | 13.35% | 0.00% | 75.8% | 98.7% |
| **V1 Expectimax d2 (old live default)** | **7,175 ± 6** | 7,400 | 5,800 | 8,000 | 15.59% | **0.00%** | 77.8% | 99.05% |

Composition of the old engine's 7,175: 21s 5,067 · five-card 685 · five-card-21 508 · three-7s 137 · perfect 778.
Maximum score in 100,000 games: 8,600.

## 3. What was built

* **Learned value function** `V(state) = E[future score]` (`src/engine/features.ts`, `valueModel.ts`): 86
  order-invariant features per state (exact remaining-rank densities; lives / Holds / streak × cards-remaining
  interactions; column shape bins; lone-Ace, 7-pair, five-card readiness with exact two-draw probabilities;
  next-card safe-landing / scoring / stuck / forced-Hold / forced-bust probabilities; two-card scoring-chain
  probability and expected points), fitted piecewise-linearly over six cards-remaining phases by weighted ridge
  regression from Monte-Carlo rollout targets. Evaluates in ~1–2 µs. Lives and Holds are no longer fixed
  penalties: their value is whatever the data says it is in that phase, on that board.
* **Training pipeline** (`src/training/`, `npm run train`): worker-thread rollouts, fit, provenance, greedy AND
  search-based paired validation; models are versioned in `src/strategies/generated/` and never overwritten.
* **V2 search** (`strategyEngineV2.ts`): expectimax over V with a fixed-size transposition table keyed on the
  canonical (sorted) board + exact deck + Holds + busts + streak (+ banked score for non-linear profiles),
  iterative deepening, adaptive depth by cards remaining, an **exact endgame solver** (≤ 10 cards: searches to
  the end of the deck), root pruning, a time deadline (live) or node budget (simulation, deterministic), and full
  telemetry (depth, nodes, chance/decision nodes, leaf evaluations, cache hit rate, time).
* **Strategy modes** SAFE / SCORE / HIGH-ROLL (+ Classic), an in-app **results tracker** with a simulation-vs-real
  z-test, the **oracle / regret** tool (`scripts/regret.ts`), automatic **error mining** into
  `regressions/generated/` with a no-regression test, top/bottom-game analysis (`scripts/analyze.ts`), streak
  research (`scripts/streakResearch.ts`) and the clairvoyant bound.

## 4. Policy iteration – what worked and what did not (VALIDATION decks, paired)

| Model | Targets (rollout policy) | States from | Greedy vs V1 fast | **Search (n8000) vs old live d2** | Search vs score-v2 |
|---|---|---|---|---|---|
| score-v2 | V1 fast heuristic | V1 fast | +47 ± 18 | **+176 ± 27** (5k) · +180 ± 30 (3k) | — |
| score-v3 | score-v2 greedy | same | −47 ± 18 | +129 ± 31 (3k) | −51 ± 27 |
| score-v3-d1 | score-v2 depth-1 | same | −101 ± 18 | +135 ± 30 (3k) | −45 ± 27 |
| score-v4 | V1 fast heuristic | score-v2 search play, 100k states, 48 rollouts | −5 ± 18 | +162 ± 35 (3k) | −11 ± 28 (n.s.) |

* Rollouts by the model's **own** greedy / depth-1 policy made every generation worse: a rollout policy that
  spends Holds and lives freely teaches the model that they are cheap, and the next policy spends them faster
  (Holds/game 1.48 → 1.83 → 1.99). Careful V1-heuristic rollouts are the best targets found.
* More data / deployment-matched sampling (v4) did not beat v2: the fit is not noise-limited (hold-out R² 0.86,
  RMSE ≈ 250 of which ≈ 150 is rollout sampling noise).
* **Search budget matters, with diminishing returns** (score-v2, same 3,000 decks, vs the old live engine):
  2,000 nodes +91 ± 36 · 8,000 nodes +173 ± 35 · 25,000 nodes +199 ± 35 (7,378 mean, 30.6 % ≥ 8k). The live
  engine's 40 ms budget buys ≈ 8–10k nodes on a desktop, i.e. it sits at the knee of that curve; a faster leaf
  evaluation is the remaining engineering lever (≈ +25 points).

## 5. Where the points are lost – oracle regret (exact full-depth solve, VALIDATION states)

| Policy | 8 cards left: avg regret / mistakes | 10 cards left | Worst |
|---|---|---|---|
| V1 old live | 12–25 points / 9–12% | 14–17 / 11% | 600 (missed five-card setup) |
| V2 score-v2 | 12–17 / 11–12% | 5.5–10.6 / 13% | 514 |

The endgame is nearly solved by both engines; the ~1,000-point gap to the clairvoyant bound is early/mid-game
uncertainty. Mined mistakes by type (V2): five-card setups, Ace placement, Hold timing – the deployed engine solves
17 of the 33 mined positions exactly and is never worse than the mined mistake (`src/tests/regressions.test.ts`).

## 6. Streak research – the lever that decides 9k

`sim-results/streak/`, 3,000 VALIDATION decks, same decks for every row. The V1 engines read the formula live
through `GAME_RULES.streakFormula`; V2 models must be retrained per formula (`npm run train -- --streak …`).

| Streak formula | V1 fast mean | V1 d2 mean | V1 d2 median | V1 d2 ≥8k | V1 d2 ≥9k | streak pts/game |
|---|---|---|---|---|---|---|
| NONE (current config) | 6,764 | 7,179 | 7,400 | 14.4% | 0.0% | 0 |
| +100 per extra consecutive score | 7,076 | 7,552 | 7,800 | 39.8% | 0.9% | 375 |
| +25 % of the card's points per extra step | 7,116 | 7,608 | 7,800 | 42.5% | 1.4% | 431 |
| escalating +200/+400/+600… (cap 1,000) | 7,395 | **7,939** | **8,200** | 60.9% | **13.7%** | 774 |

Retraining the value model under the escalating formula (`npm run train -- --streak HYPOTHETICAL_ESCALATING_200`,
model `score-streak-esc200-v1`) and searching over it gives, on 2,000 VALIDATION decks under that formula:
**mean 8,263 ± 44 · median 8,400 · ≥ 8k 68.5 % · ≥ 9k 29.3 % · ≥ 10k 2.2 %** (streak points ≈ 1,005 per game),
against 7,939 for the old engine on the same decks – a paired **+328 ± 55 points/game**. The greedy policy alone
beats the V1 heuristic by +167 ± 31 under that rule (vs +47 under a zero bonus): the learned chain features matter
exactly when chains pay.

Under an escalating streak bonus 9k+ games become routine-ish; under a zero bonus they are impossible. **Please
confirm the real formula** – it changes the optimal strategy (chaining matters) and it is the only path to a 9k
typical score. Once set in `gameRules.ts`, one retrain produces the matching model.

## 7. Final numbers – 100,000 untouched TEST decks (paired with the baseline)

`sim-results/test/*.json` (per-game scores included). Live latency is measured in the browser, full games,
keydown → decision applied (`src/hooks/gameStore.ts` perf counters).

| | OLD (Classic, V1 d2) | **NEW SCORE** (score-v2 + search) | NEW SAFE (safe-b-v1) | NEW HIGH-ROLL (highroll-b-v1) |
|---|---|---|---|---|
| Average | 7,174.6 ± 5.6 | **7,338.4 ± 5.2** | 7,299.2 ± 5.3 | 7,331.7 ± 5.3 |
| Median | 7,400 | **7,600** | 7,600 | 7,600 |
| P10 | 5,800 | 6,200 | 6,200 | 6,200 |
| P90 | 8,000 | 8,200 | 8,200 | 8,200 |
| % ≥ 8k | 15.59 % | **28.70 %** | 27.45 % | 28.36 % |
| % ≥ 9k | 0.00 % | 0.00 % | 0.00 % | 0.00 % |
| % ≥ 10k | 0.00 % | 0.00 % | 0.00 % | 0.00 % |
| Perfect run | 77.78 % | 73.89 % | 72.00 % | 75.56 % |
| Completion | 99.05 % | 98.65 % | 98.66 % | 98.52 % |
| Busts / Holds per game | 0.290 / 1.30 | 0.405 / 1.71 | 0.422 / 1.97 | 0.383 / 1.59 |
| Composition (21 / 5c / 5c-21 / 777 / perfect) | 5,067 / 685 / 508 / 137 / 778 | 5,091 / 555 / 914 / 39 / 739 | 5,134 / 553 / 851 / 42 / 720 | 5,120 / 529 / 862 / 65 / 756 |
| Paired vs OLD | — | **+163.8 (SE 3.1, CI +157.7…+170.0)**, wins 53.6 % / losses 33.0 % | +124.6 (CI +118.3…+130.9) | +157.2 (CI +151.0…+163.4) |
| Paired vs NEW SCORE | — | — | **−39.2 (CI −44.4…−34.0)** – SCORE dominates | −6.6 (CI −11.8…−1.5) |

Under a zero streak bonus neither SAFE nor HIGH-ROLL offers anything SCORE does not: SAFE has the same P10 and
fewer perfect runs, and HIGH-ROLL's 9k+/10k+ targets do not exist, so its utility collapses to (almost) the same
policy – a marginally lower mean with no upper-tail gain (28.4 % vs 28.7 % ≥ 8k). Both profiles become meaningful
once a real streak formula makes 9k+ reachable; retrain them under it (`npm run train -- --profile … --streak …`).
| Live decision latency | mean 1.3 ms, p99 3.7 ms | search: mean 14.3 ms, median 7.3 ms, p95/p99 40.1 ms, max 40.2 ms (hard 40 ms cap; idle desktop, `scripts/probeSearch.ts`). In the browser, keydown → applied ≈ 20 ms mean, ≈ 50 ms max | same | same |

**Score composition of the top games (SCORE, TEST):** top 1 % = 8,417 average, made of 15.5 twenty-ones (6,205),
1.08 five-card 21s (1,081), the perfect bonus and essentially **no plain five-card hands**; the median band has 12.9
twenty-ones and 0.57 five-card hands. Bottom 10 % (5,641): every game busted at least once, 99 % had spent both
Holds, 13 % ran out of lives. A 10k game is not a different *kind* of game under these rules – it does not exist.

### Answers

* **Best strategy for average score:** SCORE (score-v2 + V2 search). +164 points over the old engine on 100k
  paired decks; more when the search budget is raised (+199 at 25k nodes on validation).
* **Best strategy for consistent 9k+:** none exists under the configured rules – the clairvoyant bound is 8,420 and
  no engine produced a single 9k game in 100,000 decks. Under an escalating streak bonus the retrained SCORE model
  reaches 9k in 29 % of games (validation); that is the strategy to deploy once the formula is confirmed.
* **Best strategy for chance of 10k+:** as above – impossible with a zero streak bonus (2.2 % under the escalating
  formula with the retrained model).
* **Largest weakness remaining:** the value targets. Rollouts by the careful V1 heuristic are the best targets
  found; rollouts by the model's own policies degraded it. Mid-game five-card-setup and Ace decisions carry the
  largest oracle regrets; the endgame (≤ 10 cards) is essentially solved.
* **Estimated room for improvement:** ~1,080 points to the perfect-information bound (7,338 → 8,420), of which a
  realistic expected-value optimum probably captures a few hundred; +25 is available immediately from a faster
  leaf evaluation (deeper live search). The rest of the distance to 9k is the streak rule, not the strategy.

---

# Streak upgrade report (phase 3 – BUILD → ARM → FIRE)

## 1. The discovery and the scoring model

A real match showed **fewer scoring hands beating more scoring hands**: 8,100 (≈15 scoring events, streak bonus
≈ +500) lost to 9,650 (≈14 scoring events, streak bonus ≈ +2,250). The game pays the 2nd consecutive scoring card
**ON A ROLL +250** and the 3rd **ON FIRE +500**, so *when* a hand scores matters as much as *whether* it scores.

`npx tsx scripts/reconcile.ts` enumerates every hand mix + chain layout that reproduces a final score under the
configured rules. Both observed games reconcile **exactly**, e.g.

* ours: 14 × 21 + 1 five-card 21 = 6,600 base · two 2-chains = +500 · perfect +1,000 → **8,100**
* opponent: 12 × 21 + 2 five-card hands = 6,400 base · streak +2,250 · perfect +1,000 → **9,650**

What the 4th+ consecutive score pays is **not determined** by those totals (all three hypotheses – repeat +500,
0, restart the table – fit), so it stays a switchable assumption (`streakBeyondTable`, default `REPEAT_LAST`).
`npx tsx scripts/timeline.ts --engine new --set test --index 17` prints the scoring-event timeline of any game
(card #, hand, base points, streak before → after, bonus, running total); the Replay screen shows the same table
for real games.

## 2. What changed in the engine

| Requirement | Implementation |
|---|---|
| Objective = expected FINAL score incl. streak, specials, STAY, completion, Perfect | unchanged objective, but the transition function (`compactApply`) now pays the streak bonus, so every search tree, rollout and training target includes it |
| Streak state in search; bonuses as transition rewards, not leaf guesses | streak length is part of the search state and TT key; `STEP.streakBonus` is added at the ply where the chain fires |
| Chain readiness from exact remaining counts, no double counting | `src/engine/chainReadiness.ts`: unique scoring-out cards, distinct ranks, placements (separate), armed / premium-armed / dead lanes, redundancy, exact P(next scores), P(next two), P(next three) with the deck updated recursively and the scoring lane cleared between steps, expected base points and expected streak bonus per chain position |
| Adaptive depth | horizon extensions when a card scores at the search horizon (the chain is followed instead of being cut), a 1.75× budget in tactical positions (live streak, ≥ 2 armed lanes, premium candidate, ≤ 16 cards, lock danger), exact solve for the last 10 cards |
| Strategic STAY | every STAY is searched at the root **and** at the first reply ply; deeper plies keep forced-only Holds (cost) |
| Special hands in chains | five-card / five-card 21 / 777 outs enter the chain model with their real points and as premium-armed features |
| Learned value retrained under the real rules | `streak-base-v1` (old features), `streak-chain-v1` (+ chain/flex features), `streak-full-v2` (+ special-in-chain); targets = rollouts under the real streak rule |
| Centralised weights + tuner | V1 weights re-tuned with objective mean + ½ median + 600·P(≥9k) + 250·P(perfect) (`scripts/tuneLoop.ps1`): fast engine 7,664 → 7,846 on fresh decks |
| Explanations | armed lanes, scoring outs, P(2-chain), P(3-chain), perfect-run risk, and *why an immediate 21 is delayed* ("Delays the immediate +400 …: expected final score is N higher") |
| Chain metrics | 2/3/4+ chains per game, isolated %, points per scoring event, STAY timing, % ≥ 8k … 10k in every simulation report and the Lab |

Regression: `src/tests/streakStrategy.test.ts` builds board `6 | 10 | – | –` + Ace with an actual remaining deck
(one more Ace and one 10 → delaying is worth exactly +250; and a 6-card unknown-order deck where an exact oracle
says delaying is worth +244 in expectation). The search derives the delayed move; nothing is hard-coded, and under
the old belief (no streak bonus) the same search takes the immediate 21.

## 3. Ablation – 3,000 identical VALIDATION decks, real rules (`sim-results/paired/ablation-validation.json`)

| | A · OLD | B · streak in search | C · retrained value | C2 · + chain features | D · + adaptive depth | E · + strategic STAY | F · + specials in chains (NEW) |
|---|---|---|---|---|---|---|---|
| Average | 8,213 | 8,476 | 8,532 | 8,543 | 8,559 | 8,544 | 8,555 |
| Median | 8,350 | 8,600 | 8,700 | 8,700 | 8,750 | 8,650 | 8,650 |
| Streak points / game | 861 | 1,198 | 1,292 | 1,290 | 1,310 | 1,326 | 1,331 |
| 3-chains / game | 0.37 | 0.67 | 0.75 | 0.74 | 0.78 | 0.79 | 0.79 |
| Isolated scoring events | 61.2 % | 51.6 % | 48.4 % | 48.4 % | 47.7 % | 47.1 % | 46.9 % |
| Perfect run | 75.1 % | 74.4 % | 73.5 % | 73.3 % | 73.0 % | 73.6 % | 73.9 % |
| % ≥ 9,000 | 22.9 % | 36.6 % | 39.2 % | 39.3 % | 40.8 % | 40.0 % | 40.0 % |
| % ≥ 10,000 | 1.9 % | 5.4 % | 7.2 % | 6.8 % | 7.5 % | 8.1 % | 8.2 % |
| Paired vs A (SE) | — | +263 (14) | +319 (20) | +330 (20) | +346 (20) | +331 (22) | +343 (22) |

Honest reading: **knowing the rule inside the search tree is worth ≈ +260, retraining the value function under
it another ≈ +55.** Chain features, adaptive depth, strategic STAY and special-hand chain weighting are each within
the noise of this sample on the *mean* (±20); what they move is the upper tail (≥ 10k: 5.4 % → 8.2 %) and the
streak income (+130/game over B), paid for with slightly fewer five-card 21s and ~1 pp fewer perfect runs.

Also measured on validation (paired with F, `sim-results/paired/`):

* **Policy iteration with search rollouts** (`streak-pi2-v1`: value targets from the V2 search at 400 nodes instead
  of the V1 heuristic; 34 min of data generation): 8,560 vs F 8,555 – no gain, not adopted. The piecewise-linear
  value function looks saturated around 8,550 at this search budget.
* **Late-game exact solver threshold 8 / 10 / 12 cards:** identical play at the 8,000-node simulation budget – the
  full-depth iteration is always attempted last and completes only when the budget allows (83 % of positions with
  ≤ 6 cards, 6–8 % with 7–10), so the threshold is not the binding constraint; the budget is.
* **3 × search budget** (24,000 nodes): +65 ± 49 and +1.9 pp perfect runs over F – more search still helps a little.

## 4. FINAL – OLD vs NEW on 10,000 identical, untouched TEST decks

`npx tsx scripts/pairedBenchmark.ts --engines old,new --set test --games 10000` → `sim-results/paired/final-test-10k.json`
(per-deck scores of both engines included). OLD = the previous live SCORE engine (score-v2 + search, believing
streaks pay nothing). NEW = `streak-full-v2` + streak-aware search. Both are scored with the real rules.

| | OLD ENGINE | NEW ENGINE | Δ |
|---|---|---|---|
| Average score | 8,193 ± 21 | **8,582 ± 23** | **+389.6** (SE 11.9, 95 % CI +366 … +413) |
| Median score | 8,350 | **8,750** | +400 |
| P10 / P90 | 6,750 / 9,350 | 7,050 / 9,900 | +300 / +550 |
| Perfect % | 73.8 % | **75.2 %** | +1.4 pp |
| Streak points / game | 858 | **1,341** | +483 |
| 2-chains / game | 2.20 | 2.46 | +0.26 |
| 3-chains / game | 0.36 | **0.79** | ×2.2 |
| 4+ chains / game | 0.03 | 0.11 | ×3.7 |
| Isolated scoring events | 61.0 % | 46.7 % | −14.3 pp |
| Points per scoring event | 518 | 542 | +24 |
| % ≥ 8,000 / 8,500 | 64.5 % / 46.1 % | 73.3 % / 59.2 % | |
| **% ≥ 9,000** | 23.5 % | **41.3 %** | +17.8 pp |
| % ≥ 9,500 / 10,000 | 7.5 % / 1.7 % | 22.5 % / 9.0 % | ×3 / ×5 |
| Highest score | 11,000 | **11,700** | |
| 21s / five-card / five-card 21 / 777 per game | 12.72 / 0.70 / 0.91 / 0.06 | 12.99 / 0.78 / 0.65 / 0.04 | |
| Busts / STAY per game | 0.41 / 1.71 | 0.39 / 1.73 | |
| Head to head | | wins 64.6 % · ties 3.0 % · loses 32.3 % | |

The NEW engine does **not** score more hands (14.45 vs 14.39 scoring events per game) – it scores them *together*.
It trades a quarter of a five-card 21 per game (−265 points) for +483 streak points and +109 from extra 21s.
A 9,000 **average** is still not what the deck supports with this engine (8,582); 9,000+ happens in 41 % of games.
One game in three is still lost to the OLD engine on the same deck: delaying is a bet on the cards to come.

### Five decks where NEW beats OLD by the most (both engines bust-free, so the gap is pure timing)

`npx tsx scripts/examples.ts --from sim-results/paired/final-test-10k.json` (output saved next to the JSON; the
script first prints the full paired distribution – P5 −1,550 · median +400 · P95 +2,300 – so these are clearly the
best cases, not typical ones). Replay any of them with `scripts/timeline.ts --set test --index N --engine new|old --all`.

| TEST deck # | OLD → NEW | Streak bonus OLD → NEW | Critical move |
|---|---|---|---|
| 8350 | 7,500 → 11,300 | 500 → 3,500 | Card 49 (Ace), board 17 · 17 · 10 · 8(3 cards). Ace + 10 is an immediate 21, but only 3 cards remain and all three would then score in a row: NEW plays the Ace on the 8 instead (soft 19, 4 cards), leaving 3 armed lanes and **3 of 3** outs → cards 50–52 fire 21 → five-card hand (+250) → 21 (+500) = 2,350 instead of 400 + one isolated hand. |
| 5364 | 6,850 → 10,550 | 250 → 2,750 | Card 43 (10), board 16 · 18 · 11 · empty. The 10 on the 11 is +400 now; NEW opens the empty lane with it instead → 4 armed lanes, 7 of the last 9 cards score; the next two cards score back to back (+250). |
| 5607 | 7,500 → 11,050 | 500 → 3,250 | Card 27 (10), board soft 11 · 9 · 13 · empty. Ace + 10 = 21 is declined; the 10 goes on the 9 (19, waits for a 2) and the Ace stays armed for the remaining 10s (3 armed lanes, 13 of the 25 unseen cards score) → cards 28–30 score three in a row (21, +250, +500 = 1,950). |
| 2159 | 7,500 → 10,800 | 500 → 3,000 | Card 7 (10), board 4 · 11. OLD cashes the 11 for an isolated +400 and is left with **0** armed lanes; NEW starts a third lane, keeps the 11 armed and by card 11 has four armed lanes (21 of 41 cards score) – the whole mid-game then fires in chains. |
| 7198 | 8,500 → 11,700 | 500 → 3,500 | Card 43 (10), board 8 · 11 · 16 · 12(4 cards). Instead of 10 on 11 (+400), the 10 goes on the 8 (18): 4 armed lanes and **9 of 9** remaining cards score → cards 44–47: 21 → 21 (+250) → 21 (+500) → five-card hand (+500) = 3,250 points in four cards. |

## 5. Latency

Live SCORE budget is 28 ms, × 1.75 (= 49 ms) in tactical positions. Idle desktop, 30 full games
(`scripts/probeSearch.ts --model streak-full-v2 --deadline 28`): **mean 20.7 ms · median 15.7 ms · p95 = p99 = max
49 ms**, 8–13 k nodes per decision – the same search effort the simulations use (8,000 nodes × 1.75 tactical), so
the simulated numbers are representative of live play. Classic (V1 Expectimax d2) after the chain-readiness
optimisation: mean 3.8 ms, p99 12 ms.

## 6. Limits and what is still assumed

* The 4th+ consecutive scoring card is assumed to pay +500 again. If it pays 0 (or restarts at 0 → 250 → 500) the
  4+ chains above (0.11/game) are over-valued by ≤ 55 points/game; switch `streakBeyondTable` and retrain.
* **Largest measurable leak: the last 8–10 cards.** Against an exact oracle (`scripts/regret.ts`, real rules, no
  root pruning) the 8,000-node search still loses ≈ 22 points per decision with 8–10 cards left (mistake rate
  18–24 %, worst 660): an exact solve from 10 cards averages 2.3 s, far beyond the 50 ms ceiling, so the endgame is
  only solved exactly from ≈ 6 cards. 21 of those mistakes are now oracle-verified fixtures in
  `regressions/generated/` (the deployed engine is exact-optimal on 9 of them and never worse than the mined
  mistake on the rest). A faster exact endgame (better move ordering, chance-node pruning) is the clearest next step.
* Values are learned from rollouts of the V1 heuristic; the search corrects much of its bias but not all of it.
  The five-card-21 trade-off in particular is decided by a linear value function and may be slightly too eager.
* SAFE and HIGH-ROLL were retrained under the real rule (`safe-c-v1`: −2 × every point below 7,500;
  `highroll-d-v1`: +1,000 / +3,000 / +5,000 at 9k / 10k / 11k) and measured against NEW SCORE on 2,000 paired TEST
  decks (`sim-results/paired/modes-test-2k.json`): SAFE 8,406 (−169 ± 44, same P5/P10, fewer perfect runs) and
  HIGH-ROLL 8,565 (−10 ± 37, ≥ 10k 8.9 % vs 9.2 %). **SCORE dominates both** – neither profile buys what its name
  promises, so SCORE stays the default and the only recommended mode.

---

# Phase 4 report – exact endgame, STAY, root confidence

Baseline for everything below: the phase-3 SCORE engine, frozen as engine `p3` (it reproduces the saved 10,000-deck
TEST scores **bit for bit** – checked again after every engine change). All selection was done on VALIDATION decks
10,000–11,999 (fresh: phase 3 used 0–2,999); TEST was run once, at the end, with frozen parameters.

## A. What the old "exact endgame" really was (read + profiled before anything was changed)

The phase-3 endgame was the *generic* value-model expectimax run to the end of the deck: iterative deepening
(depth 1, 2, … n), a transposition table keyed on sorted lanes + deck + Holds + busts + streak + depth, up to 20
moves per node (every Hold/target pair), leaves = learned value model.

`node --cpu-prof … scripts/profileExact.ts` on 40 real 10-card positions from SCORE games (`scripts/profSummary.ts`):

| Where the time went | self time |
|---|---|
| `extractFeatures` – value-model features **at leaves an exact solve never needs** (the depth-1…n−1 passes) | 33.2 % |
| `computeChainStats` – chain model, same leaves | 21.8 % |
| `chance` – key building, rank loop | 17.1 % |
| transposition table get / set | 12.7 % |
| `maxNode` + `compactApply` + board key | 14.1 % |

24 of those 40 positions did **not finish in 6 s** (the "≈ 2 s" quoted in phase 3 was an average over positions that
finished under a 20 s cap, from easier V1-policy games). 55 % of the time was pure waste, the move list contained
provably useless STAY moves, and the state key was finer than the rules require.

**And it was wrong.** Checking it against brute force exposed a real bug in the phase-3 search: node values were
*absolute* (banked score + future) while the transposition key does not contain the banked score. Since streak
bonuses exist, two paths can reach the same board / deck / streak with different banked scores, and the second
one got the first one's value. On random 4–5-card positions **56–80 % had a wrong value (by up to 1,300 points) and
up to 8 % chose a provably worse move.** It affected every search of the phase-3 engine, not only the endgame.
Fix: values are now expected *future* points (`relativeValues`, the default; `false` is kept only so `p3` stays
reproducible). Regression test: `endgameSolver.test.ts › generic V2 search`.

## B. The exact endgame solver (`src/engine/endgameSolver.ts`)

A specialised, memoised expectimax over expected FUTURE points. Everything that affects the final score is
modelled (score, streak bonus formula, lives, STAYs, all lanes, five-card hands, five-card 21, 7-7-7, clears, bust
behaviour, Perfect bonus) – it reads the same generated transition table and rule object as the live game.
All reductions are exact:

| Technique | Effect |
|---|---|
| single full-depth pass, no value model | removes the 55 % leaf waste |
| values relative to the banked score | one memo entry serves every path; entries stay valid for later decisions |
| lanes sorted + replaced by the representative of their **future-equivalence class** (partition refinement: two column contents are merged when no sequence of the ranks still in the deck, of the remaining length, can tell them apart); coarser per-level partitions for the last 5 cards, where almost all states live | ~250 column codes → ≈ 60 classes at the root, a handful at the bottom; 4–7 × fewer states |
| streak reduced to what the configured formula can still distinguish (0 / 1 / 2+ for the 0-250-500-500… table; computed from the formula, so any hypothesis works) | fewer states |
| **dominated STAYs removed**: "STAY lane h, play lane t ≠ h" (a STAY has no effect until a card goes to the emptied lane, so it can always be postponed) and any STAY while an empty lane exists – only when a STAY does not reset the streak | ≤ 8 moves per node instead of ≤ 20 |
| the last card evaluated inline, small cache-resident memo for ≤ 3 cards, persistent 2^20-entry memo with epoch + "keep the expensive entry" replacement | memory traffic; a long session never clogs |
| interruptible only at nodes with ≥ 4 cards left | every time slice makes progress (no livelock), overshoot ≤ 2 ms |

**Verification.** `npx tsx scripts/verifyEndgame.ts`: 15,600 random positions (2–8 cards) × 12 rule variants
(4th+ bonus repeats / pays 0 / restarts / keeps increasing, no streak, multiplier and escalating formulas, additive
stacking, STAY forfeits Perfect, STAY resets the streak, dead lanes, 1 STAY + 2 lives), 214,930 root-move values
compared with brute force (every card order, every Hold/target pair, exact streak, no memo): **0 mismatches**.

**Latency** (`scripts/benchEndgame.ts`, real SCORE positions, reference desktop; COLD = first endgame decision with
an empty memo, WARM = the following decisions of the same endgame):

| cards remaining | cold median | cold mean | cold ≤ 50 ms | warm mean | old generic solver |
|---|---|---|---|---|---|
| 8 | 7 ms | 20 ms | 93 % | 0.04 ms | seconds |
| 10 | 115–138 ms | 0.7–0.8 s (heavy tail) | 20–23 % | 0.15 ms | 60 % did not finish in 6 s |

So ≤ 8 cards fits the 50 ms ceiling cold; 10 cards does not – but it does not have to: between two cards the
player is busy for seconds. The live app **ponders**: after every move it pre-solves the next position in 8 ms
main-thread slices (any input cancels them); the recommendation path gives the solver 60 % of the normal time
budget and falls back to the usual search when it is not finished, so the latency ceiling is unchanged.

**Which threshold?** 2,000 paired VALIDATION decks, difference vs `p3` (`sim-results/paired/p4-ablation-2.json`):

| engine | Δ average (95 % CI) |
|---|---|
| correct transposition values only (`p4a`) | +17.4 (+9.7 … +25.1) |
| + exact endgame ≤ 6 cards | +21 |
| + exact endgame ≤ 8 cards | +54.2 (+42.8 … +65.6) |
| + exact endgame ≤ 10 cards, unlimited time | **+107.4 (+91.5 … +123.3)** |
| ≤ 10 cards, live budget (40,000 new states per decision ≈ 45 ms), no pondering | +59.3 (+46.9 … +71.7) |
| ≤ 10 cards, live budget **+ idle pondering** (2 M states ≈ 2 s between cards) | **+103.3 (+87.9 … +118.6)** |
| ≤ 12 cards, live budget + pondering | +115.5 (+99.0 … +132.0), 3 × the simulation cost, Perfect −0.4 pp |

→ **≤ 10 cards with pondering** is the deployed setting: it captures 96 % of the unlimited value, the left tail
improves (P5 6,600 → 6,750) and Perfect is unchanged. 12 cards adds ≈ +12 and mostly fails to finish in time.

## C. STAY study and root confidence

`scripts/regretP4.ts` (exact oracle, 300 games): the engine loses **74 ± 15 points per game in the last 10 cards**
(27 at 10 cards, 22 at 9, 17 at 8, 9 at 7, ≈ 1 below). STAY decisions are 3.5 % of those decisions but **25 % of the
regret** (mistake rate 47 %): the oracle resets a dead lane or protects a streak/Perfect where the engine does
not, and the engine spends STAYs the oracle keeps.

The dominance argument above is not limited to the endgame, so the value-model search now drops the same STAY moves
(`pruneDominatedStays`). `scripts/rootConfidence.ts` (1,628 decisions vs a 120,000-node reference): a lead > 300
after depth 1 was **never** overturned, and deepening only the moves within 300 of the best keeps 2.5 of 11.4
root moves while discarding the eventual best in 0.06 % of decisions → `confidence` (stop early on obvious moves,
narrow deepening, one larger budget for genuinely close decisions; live: up to the same 49 ms ceiling).

2,000 paired VALIDATION decks, difference vs `p4a` (`sim-results/paired/p4-ablation-3.json`):

| change | Δ average (95 % CI) | verdict |
|---|---|---|
| dominated STAYs pruned | **+63.5 (+26.5 … +100.4)**, Perfect +0.4 pp | adopted |
| narrow deepening only (keep 4 / margin 300) | +10.6 (−8.1 … +29.2) | neutral alone |
| + easy stop 300 + close boost ×2 | +28.1 (+7.5 … +48.7), Perfect +0.7 pp | adopted |
| both | **+79.2 (+38.5 … +119.8)**, Perfect +1.6 pp, 7 % faster | adopted (`p4s`) |
| every STAY searched two plies deep (`holdsPly=2`) | +12.4 (−7.6 … +32.5), slower | rejected |

## D. Things that were built, measured and NOT adopted

Every idea had to earn its place on paired VALIDATION decks (`sim-results/paired/p4-ablation-4.json`, 2,000 decks,
search = `p4s`; the three feature models use identical training data settings).

| idea | what was built | result | verdict |
|---|---|---|---|
| **Long-chain modelling** (P4, P5, continuation outs, post-clear armed lanes, chain diversity, capacity) | 7 new features, `streak-lc-v1`. P4/P5 are geometric extrapolations of the exact P2/P3 (exact deeper enumeration costs 10 × per level) | 8,666 vs 8,666 – **+0.1 (−21 … +21)** | rejected. The streak bonus for the 4th+ score is already paid inside the search tree and in `e_streakBonus1…3` (computed from the live streak); the engine was not "stopping at 3" – 4-chains rose from 0.11 to 0.15/game through the endgame solver alone |
| **Board capacity two cards ahead** (`p_stuck2`, flexible lanes) | 3 new features, `streak-cap-v1` | +11.8 (−15.4 … +39.0), leaf evaluation 1.9 × slower | rejected: not significant, and in a time-limited live search the cost outweighs it |
| both feature groups | `streak-long-v1` | +17.3 (−12.8 … +47.5) without the endgame solver, +8.6 with it; 1.4–1.6 × slower | rejected |
| **Targeted learning from exact values** | `scripts/trainExact.ts`: 27,000 late-game states labelled with the EXACT optimal value, late phases refitted (the rollout-trained model under-values optimal play by 255 points at 7–12 cards, RMSE 436 → 324) | 8,727 vs 8,742 with the endgame solver – **−15** (and −9 on top of the larger feature set) | rejected. A uniform bias does not change move order, and the linear model cannot fit exact values much better (R² 0.83); with the solver deciding the last 10 cards these phases matter little |
| deeper strategic STAY (two plies) | config only | +12 (n.s.), slower | rejected |

## E. DYNAMIC strategy mode – tested, rejected

`src/engine/dynamicMode.ts` picks the expert per decision from **measurable state variables** (cards / lives / STAYs
remaining, streak, armed lanes, scoring outs, exact P1/P2/P3, P(next card has no safe lane), dead / empty lanes,
premium-armed lanes, Perfect still alive) – never from the card number. Regimes: `PERFECT_IN_DANGER`,
`LOW_RESOURCES`, `HIGH_RESOURCES`, `ACTIVE_STREAK`, `BUILDING`, `CHAIN_READY`, `PREMIUM_PENDING`.
Each hybrid = one other expert inside one regime, the phase-4 SCORE search everywhere else; 1,500 paired VALIDATION
decks, difference vs SCORE alone (`sim-results/paired/p4-ablation-5-dynamic.json`):

| regime → expert | Δ average (95 % CI) | Perfect |
|---|---|---|
| Perfect in danger → SAFE | −17.1 (−28.3 … −5.9) | −0.3 pp |
| Perfect in danger → Classic | −34.6 (−60.8 … −8.4) | −0.1 pp |
| low resources → SAFE | −29.0 (−50.7 … −7.3) | −0.9 pp |
| low resources → Classic | **−147.6** (−180.0 … −115.1) | +1.9 pp |
| high resources → HIGH-ROLL | +8.2 (−26.3 … +42.6) | +0.8 pp |
| chain ready → HIGH-ROLL | −35.7 (−64.7 … −6.6) | −0.9 pp |
| building → Classic | −63.5 (−110.2 … −16.9) | +0.4 pp |
| active streak → HIGH-ROLL | −20.1 (−38.9 … −1.4) | −0.1 pp |

Seven of eight are significantly **worse**, one is noise. This is what theory predicts: a policy that maximises
expected final score is already risk-neutral-optimal *given its value estimates* – it becomes more careful by
itself when the Perfect bonus is worth more than the chain (the bonus is inside its values), so switching to a
"safer" or "bolder" expert can only help where SCORE's estimates are systematically wrong, and no regime showed
that. Classic buys +1.9 pp Perfect runs in low-resource states at a price of 148 points per game. **SCORE stays
the only recommended mode**; the dynamic machinery remains in the code base for future experts.

## F. Perfect-bonus probability – calibrated

`scripts/perfectCalibration.ts`: a logistic model per game phase over the measurable state variables (deck
composition, lives, STAYs, board flexibility, dangerous ranks, capacity two cards ahead), fitted on 3,000 TRAIN games
of the engine itself and checked on 3,000 unseen VALIDATION games (70,000 states with the bonus still alive):

| predicted | 0–10 % | 20–30 % | 40–50 % | 60–70 % | 70–80 % | 80–90 % | 90–100 % |
|---|---|---|---|---|---|---|---|
| mean prediction | 6.9 % | 25.6 % | 45.4 % | 65.9 % | 75.2 % | 85.0 % | 96.7 % |
| actually Perfect | 15.9 % | 33.9 % | 52.7 % | 67.5 % | **74.2 %** | **83.5 %** | **96.6 %** |

Expected calibration error **1.2 pp** (the rare low buckets are a little pessimistic), Brier score 12 % better than
the phase base rate. It is shown in the explanation line ("Perfect bonus: ≈ 78 % chance to keep it to the end")
and is a dynamic-mode variable. It is deliberately **not** added to the move choice: the search already carries the
bonus inside its values, the exact solver prices it exactly in the last 10 cards, and the "Perfect in danger →
safer expert" experiments above lost points.

## G. Where the remaining gap is (oracle gap)

| part of the game | how it is measured | points per game still lost |
|---|---|---|
| last 10 cards | exact oracle (`scripts/regretP4.ts --engine p4`, 300 games) | **2.7 ± 2.4** (was 74 ± 15): only when a 9–10-card solve does not finish inside the budget (2 % of games) |
| 11+ cards, search-depth error | same search with 25 × the nodes, no pruning, STAY two plies deep (`scripts/oracleGap.ts`, 60 games) – a **lower bound**, the reference shares the value model's blind spots | **47 ± 13**: early 14 · middle 19 · late (11–20 cards) 14 |
| … by decision type | | chain firing (2+ armed lanes) 21 · special hands 10 · STAY 9 · active streak 6 · building 2 · Perfect protection 0 |
| 11+ cards, value-model error | no oracle exists (an exact solve costs ≈ 4 × more per extra card: 12 cards ≈ 10 s, 14 cards ≈ minutes) | unknown – this is the phase-5 question |

Phase 5 should therefore look at (1) the value model itself (it is linear; exact labels showed it cannot fit
optimal values better than R² 0.83), e.g. a small non-linear model trained on exact 10–12-card values and
bootstrapped backwards, and (2) chain-firing decisions in the middle game, where most of the measurable
search-depth regret sits. Exact solving beyond 10–12 cards is not realistic on a phone.

## H. FINAL – frozen parameters, fresh decks

Selection happened on VALIDATION decks 10,000–11,999 only. With everything frozen the final engine `p4`
(`p3` + correct node values + dominated STAYs pruned + root confidence + exact endgame ≤ 10 cards with the live
budget and idle pondering; value model unchanged: `streak-full-v2`) was run once on 10,000 **fresh** VALIDATION
decks (20,000–29,999) and once on the 10,000 TEST decks of the phase-3 benchmark (paired with the saved,
bit-reproducible phase-3 scores). `sim-results/paired/p4-final-validation-10k.json`, `p4-final-test-10k.json`.

| 10,000 TEST decks | phase 3 (`p3`) | **phase 4 (`p4`)** | Δ |
|---|---|---|---|
| Average | 8,582 | **8,708** | **+125.4 (+1.46 %)**, SE 9.5, 95 % CI **+106.8 … +144.0** |
| Median | 8,750 | **8,850** | +100 |
| Perfect % | 75.2 % | 75.3 % | +0.1 pp |
| % ≥ 9,000 / 9,500 / 10,000 | 41.3 / 22.5 / 9.0 | **46.8 / 27.6 / 11.9** | +5.5 / +5.1 / +2.9 pp |
| % ≥ 10,500 / 11,000 | 2.5 / 0.5 | 3.3 / 0.6 | |
| Streak points / game | 1,341 | **1,404** | +63 |
| 2- / 3- / 4+ chains per game | 2.46 / 0.79 / 0.11 | 2.43 / 0.82 / **0.15** | |
| Exact endgame regret (last 10 cards) | 74 ± 15 | **2.7 ± 2.4** | −71 |
| Left tail P5 / P10 / P25 | 6,600 / 7,050 / 7,900 | 6,750 / 7,200 / 8,000 | +150 / +150 / +100 |
| Right tail P75 / P90 / P95 / P99 | 9,400 / 9,900 / 10,200 / 10,750 | 9,500 / 10,050 / 10,300 / 10,900 | |
| Highest | 11,700 | 12,050 | |
| Head to head | | wins 45.5 % · ties 21.6 % · loses 32.9 % | |
| Live latency (idle desktop) | mean 20.7 · median 15.7 · max 49 ms | **mean 11.2 · median 6.9 · p90 33 · p95 43 · p99 49.0 · max 49.1 ms** | 99.4 % of endgame decisions exact inside the budget, 0.44 s idle pondering per game |

Fresh VALIDATION decks tell the same story: 8,600 → **8,729**, **+129.5 (95 % CI +111.0 … +148.1)**, median
8,750 → 8,850, ≥ 9k 41.5 → 46.8 %, ≥ 10k 9.7 → 12.2 %, Perfect 74.7 → 75.3 %, P1 5,900 → 6,050, P5 6,700 → 6,800,
bust rate 25.3 → 24.6 %. No part of the distribution got worse. (On the 2,000 selection decks the gain was +173 –
the usual optimism of a selection set; the fresh-deck numbers are the ones to trust.)

**Honest reading of the target.** 8,700 is reached (8,708 TEST, 8,729 VALIDATION); 9,000+ in 46.8 % of games is
inside the 45–50 % band. 8,800 is not reached, and nothing measured here suggests a cheap path to it: the
endgame is now exact, the remaining measurable search-depth regret is ≈ 47 points per game, and the rest of the
distance is value-model error that needs a better model class (section G).

**What each part contributed** (each measured alone on paired VALIDATION decks; the parts overlap, so they do not
add up to the total): correct node values +17 · exact endgame (live budget + pondering) +77 … +103 · dominated
STAYs pruned +63 · root confidence +28 · **all together +129.5 on fresh decks.**

### Example games (TEST decks, `sim-results/paired/p4-final-test-10k-examples.txt`)

See the file for 5 wins / 5 losses / 5 near-ties and the "identical until the last 10 cards" group. Two things
are worth knowing when reading them:

* **The biggest wins and losses (± 3,000) are not single brilliant or terrible moves.** Both engines see the same
  card order; the first different decision is usually a small one early in the deck (card 4–10), after which the
  two games are simply different games. With 52 cards of variance that produces large gaps in both directions
  (P5 −1,400 … P95 +1,700) around a mean of +125. Example: deck #786, first difference at card 10 – `p4` keeps
  three lanes armed instead of two – and 42 cards later 7,550 vs 10,750; deck #7198 is the mirror image
  (11,700 vs 7,950) after `p4` took an immediate 21 at card 6 that `p3` declined.
* **The clean view of the endgame solver is the group of games that are identical until the last 10 cards**: there
  the whole difference comes from provably better moves on the same board with the same cards to come. In the
  first 400 TEST decks that is 17 games: `p4` ahead in 12, behind in 5, **+253 on average**. Even there single
  decks can go against `p4`: the exact move maximises the *expected* score, and the order in which the last cards
  actually arrive can favour the other line.

| TEST deck | `p3` → `p4` | the exact move (same board, same cards to come) |
|---|---|---|
| 226 | 8,000 → 9,550 | card 43, a 10, board 17 · 15 · 2 · lone Ace. `p3` delays the Ace + 10 to keep four lanes armed; with only 9 cards left the solver knows the chain it is waiting for is not coming and **takes the 21** – 4,400 vs 2,850 from the last ten cards |
| 263 | 6,950 → 7,700 | card 45, a 4, board 18 · 19 · 13 · 16. `p3` busts the 19 (−1 life, Perfect gone); the solver finds the only safe landing (13 → 17) and **keeps the Perfect bonus** |
| 218 | 7,200 → 7,950 | card 43, a 10 that busts every lane, Perfect already lost. Both must bust; the solver busts the **14** instead of the 18 – the lane whose loss costs least for the nine cards still to come |
| 369 | 6,700 → 7,400 | card 43, a 7: both build, on different lanes – 9 + 7 = 16 next to an empty lane instead of a lone 7; +700 over the last ten cards |
| 330 | 9,200 → 9,700 | card 44, a 10: both decline the immediate 21, the solver parks the 10 on the empty lane so that **two** lanes stay armed for the chain that then pays +500 more |

  Losses in this group: #56 (−750) – the solver **deliberately busts** an 18 with the Perfect bonus already lost
  (a life is worth less than a clogged lane with 7 cards to go; correct in expectation, the cards that came
  punished it), #51 and #54 (−250 each). Note for real play: a deliberate BUST can only be right under the
  assumption that a bust empties the lane – see the rule assumptions below.

## Rule assumptions that need your confirmation

All of them live in `src/config/gameRules.ts` (`RULE_ASSUMPTIONS`, also shown in the app menu):

1. **Streak formula** – OBSERVED in two real matches (2026-09-20) and now the default (`streakFormula: 'ON_A_ROLL'`,
   `streakBonusTable: [0, 250, 500]`): the 2nd consecutive scoring card pays **ON A ROLL +250**, the 3rd
   **ON FIRE +500**. Both observed finals (8,100 and 9,650) reconcile to the point (`npx tsx scripts/reconcile.ts`).
   **Phase 6: the 4th consecutive clear pays +1,000 (CRAZY RUN)** – OBSERVED in the recorded 11,000 game
   (`regressions/human/human-11000.json`), now `streakBonusTable: [0, 250, 500, 1000]`. With 4 lanes a 5th
   consecutive clear cannot happen, so nothing beyond the 4th matters.
2. **Streak definition**: consecutive cards that each score/clear; a non-scoring placement or a bust resets it;
   a Hold (STAY) does not.
3. **Combo stacking**: exclusive. 7-7-7 = 600 (not 600 + 400); five-card 21 = 1,000 (not 1,000 + 800 + 400).
   Switchable to `ADDITIVE`.
4. **Soft 21** (A+10, A+A+9 …) counts as 21 and clears immediately.
5. A column **clears on reaching five cards** (scoring 800/1,000).
6. A **busted column is emptied** (the busting card is discarded with it).
7. A **Hold scores nothing**, costs no life and **does not forfeit** the perfect-deck bonus.
8. Cards left in columns at the end of the deck **score nothing**.
9. Three 7s can only ever be exactly [7,7,7], so it is always also a 21.

### Plugging in the real streak rule

Every scoring constant is configuration in `src/config/gameRules.ts`: hand values (`score21`, `scoreThreeSevens`,
`scoreFiveCard`, `scoreFiveCard21`, `perfectDeckBonus`), the streak table (`streakBonusTable`, `streakBeyondTable`),
the reset rules (`streak.resetOn…`) and the stacking mode. To change the streak rule edit the table (or add a
function to `STREAK_RULES` and point `streakFormula` at it). The live game, the search tree (streak bonuses are
real transition rewards inside the tree), the chain-readiness model, the simulator and the workers all read the
same rule. Afterwards re-run `pwsh scripts/tuneLoop.ps1` (V1 weights) and `scripts\trainStreakModels.cmd` (value
models) – learned values are only valid for the rules they were trained under.

---

## Known strategy weaknesses (V1)

See the final report in the chat for the full list with evidence. The headline items:

* **Over-values keeping a "ready" column.** A 4-card column that scores on any next card is valued above cashing
  it in. In `[2,3,4,2 | A] + 10` the engine takes the plain 21 (+400) instead of the five-card 21 (+1,000);
  rollouts say that costs about 770 points. Kept as a failing regression test (`it.fails`).
* The static evaluation is a hand-designed feature sum whose weights were tuned by coordinate descent, so it is a
  local optimum. Some tuned weights (e.g. `losePerfectRun = 0`) show that overlapping features absorbed each
  other's roles.
* Expectimax leaves use the same evaluation, so deeper search only partly corrects its biases. Depth 3 doesn't
  fit the live budget.

---

# Phase 5 report – one engine: "Optimal"

"Optimal" is the product name of the single production engine. It picks, for every card, the move with the
highest **estimated expected final score** – it is not a claim that the game is solved. Expected score is an
average over the cards still to come: on any single shuffled deck another move can turn out better.

Everything below was measured on **this project's machine: Apple M1 (4 performance + 4 efficiency cores),
8 GB RAM, macOS, Node v26.9.0**. Earlier phases were measured on an unnamed Windows desktop; their latency
figures do not transfer. Lab notebook with every run: [`sim-results/optimal/NOTES.md`](sim-results/optimal/NOTES.md).

## A. What the checkout ran, and the baseline

* The live default was **SCORE = `streak-full-v2`** (piecewise-linear value, 103 features) + the phase-4 search
  (`DEFAULT_LIVE_SEARCH`: relative node values, dominated STAYs pruned, root confidence, 28 ms / 49 ms tactical)
  + the exact endgame solver for the last 10 cards with idle pre-solving. Benchmark name: **`p4`** – kept
  unchanged as the frozen baseline (`scripts/engines.ts`).
* `p4` reproduces the saved phase-4 TEST scores **bit for bit** (TEST 0–199: 0 of 200 decks differ).
* On never-used decks it averages what phase 4 reported: VALIDATION 100,000–101,999 → **8,730** (median 8,900);
  phase 4 reported 8,708 (TEST 0–9,999) and 8,729 (VALIDATION 20,000–29,999).

## B. Rules: verified, observed, assumed

| rule | status | in code |
|---|---|---|
| 52 cards, 10/J/Q/K one rank, Blackjack Aces, 4 columns, 3 lives, 2 STAYs | VERIFIED (specification) | `deckComposition`, `columnCount`, `maxLives`, `maxHolds` |
| 21 = 400 · 7-7-7 = 600 · five-card = 800 · five-card 21 = 1,000 · Perfect = 1,000 | VERIFIED (specification) | `score21` … `perfectDeckBonus` |
| 2nd consecutive scoring card +250, 3rd +500 | OBSERVED (two real finals reconcile) | `streakBonusTable` |
| 4th consecutive scoring card +500 | ASSUMED | `streakBeyondTable: 'REPEAT_LAST'` |
| highest award only (7-7-7 = 600, not 600 + 400) | ASSUMED | `stacking.mode` |
| a non-scoring card or a bust resets the streak, a STAY does not | ASSUMED | `streak.*` |
| a column clears on five cards · a bust empties the column · STAY costs no life and keeps Perfect · cards left at the end score nothing · the 3rd bust ends the game | ASSUMED | `fiveCardCount`, `bustClearsColumn`, `perfectBonusRequiresNoHolds`, game engine |
| no time bonus, penalty or early end | ASSUMED (newly listed – it was an unlisted assumption) | not modelled |

What the audit added:

* **A streak can never exceed 4 cards** under these rules (4 lanes; every score empties its lane; one card never
  scores on an empty lane; a non-scoring card resets). So the whole unverified part of the streak rule is ONE
  number – the 4th bonus – and "restart" and "zero" beyond the table are the same thing. It is worth ≈ 70–75
  points per game to the engine (0.15 four-chains per game × 500).
* `scripts/reconcile.ts` shows **consistency, not uniqueness**: additive stacking, a different Perfect bonus, a
  flat +250 table and every 4th-bonus hypothesis also reconcile both observed finals. Both observed games were
  Perfect runs, so they say nothing about busts, STAYs or resets.
* Rules are now versioned: `rulesVersion(rules)` hashes every rule value. Training data, new models and
  benchmark files carry it; the search refuses a phase-5 model trained under other rules (older models carry no
  tag and are not checked); the pre-search cache key contains it.
* Every conclusion in this report depends on the ASSUMED rows above. About a quarter of all simulated games
  contain a bust, so every average depends on "a bust empties the column".

## C. What the Optimal engine is (and what changed)

| part | status |
|---|---|
| value model `streak-full-v2` (linear, 103 features; order-invariant except rare lane-index tie-breaks, which the search's canonical board key absorbs) | **unchanged** – every replacement lost in play (section D) |
| input-path search when no pre-search is ready: phase-4 live search, 28 ms (49 ms tactical) | unchanged |
| exact endgame solver, last 10 cards, idle pre-solve on the main thread | unchanged |
| **background pre-search** of the next decision (Web Worker) | **new** – every rank that can arrive, most copies first, with EXACTLY the benchmarked phase-4 search (`OPTIMAL_PONDER_SEARCH`) – identical decisions, instant, device-independent |
| fallback chain: pre-search → search → V1 fast heuristic | **new** – an engine exception can no longer drop a card |
| one strategy, no user-facing modes / engines / depths / budgets | **new** – settings migrated, old engines kept as benchmark engines only |

## D. Value model – built, measured, rejected

**Audit first.** The phase-4 report says the last ten cards are nearly solved; that holds (exact solver,
2.7 ± 2.4 points/game of regret in phase 4's own measurement). The claimed "≈ 47 points/game of search-depth
regret" before that is weaker than it reads: its reference search inherits the same depth caps (≈ one ply
deeper at most) and scores regret with its own noisy values. The production search is effectively two plies
deep before the endgame (at 8,000 nodes: depth 1 in 31 % of decisions, 2 in 63 %, 3 in 6 %).

**Targets.** `scripts/genReturns.ts` played 10,500 TRAIN games with the frozen phase-4 engine as the teacher
(not the model's own policy – the phase-2 failure), half of them with one short random burst so that unusual
positions (a wasted STAY, a needless bust) are covered, and recorded 416,872 positions with their Monte-Carlo
return; 102,555 positions with ≤ 10 cards got the EXACT optimal value from the endgame solver instead. Whole
games were held out (every 10th) – consecutive positions of one game share its return.

| model | what | hold-out fit | play (2,000 VALIDATION decks, paired with `p4` = 8,730) |
|---|---|---|---|
| `streak-full-v2` (incumbent) | linear, V1-heuristic rollout targets | biased low by 270–850 points by phase | — |
| `optimal-lin-v1` | same linear model, phase-5 targets | RMSE 20–45 % lower in every phase, bias ≈ 0 | **8,641: −89.9 (95 % CI −149.6 … −30.3)**; plain 21s −98, special hands +72, streak −46, Perfect −1.9 pp – rejected |
| `optimal-net-v1` | + MLP 151-16-1 on 103 features + an order-invariant per-lane block | a further −35 / −48 points RMSE at ≤ 6 / 7–10 cards, −25 at 11–16, nothing at 17+ | at EQUAL TIME (0.41 × nodes), 1,000 decks: **8,615: −107.3 (95 % CI −192.9 … −21.8)** vs `p4`, −48.9 (−130.3 … +32.5) vs `optimal-lin-v1`; Perfect 71.8 % – rejected |
| lane-shape tables | per-lane-class values + lane-pair table (a few array reads per leaf) | 261→258 … no material gain | not run in play |

**Why the better-fitting model plays worse** (consistent with the data, not proven): the phase-5 targets come
from the teacher's own games, where a life or a STAY is only ever lost in a bad position. A regression on such
observational data cannot separate the value of a life from the position it is lost in. The fitted model values
the first life at 738 / 751 points with ≈ 27 / 37 cards left (old model 846 / 1,124) and the first STAY at
418 / 482 (old 455 / 622) – it spends them more freely, and the Perfect rate drops two points. This is the
phase-2 failure ("lives and STAYs look cheap") reached by another route. **Lower prediction error is not
stronger play**; only paired play decided.

**Cost.** A leaf of the linear model costs ≈ 1.5 µs; the 16-unit net adds ≈ 2.4 × per node in plain JavaScript
(`scripts/nodeCost.ts`). Node budgets are blind to that, so the net was compared at EQUAL TIME (0.41 × the
nodes).

## E. Search – built, measured, not shipped as a strength feature

| change | measured | verdict |
|---|---|---|
| background pre-search with 4 × the nodes (32,000), persistent table, deeper caps; 25 % of decisions modelled as "not ready" (`p5@miss=0.25`) | 8,738 vs 8,730 (**+8**, within noise) on 2,000 VALIDATION decks | not worth 4 × the background compute; research engine `p5` |
| the same with the phase-5 value model (`p5@m=optimal-lin-v1+miss=0.25`) | 8,682 (**−48.9**, 95 % CI −107.2 … +9.5) – deeper search recovers about half of that model's loss | rejected with the model |
| root pruning / early stop after a model change (`scripts/pruneCheck.ts`) | 819 decisions: pruned vs unpruned choose differently in 0.73 %; under a 4 × deeper unpruned reference the pruned choice was better every time | kept |
| persistent transposition table across decisions | values identical to a cold table (unit test); no measurable effect on its own | kept in code (research engine), not used by Optimal |

So at this value model, extra search in the middle game buys almost nothing: the limit is the value model's
blind spots, not depth.

## F. One strategy in the app

* **Removed from the user interface:** the strategy selector (SCORE / SAFE / HIGH-ROLL / Classic), the V1 engine
  radio (Fast / Expectimax), the search-depth selector, the live-weights row and the "Use live" button of the
  Simulation Lab, the strategy-mode picker and filter of the results tracker. The menu shows one read-only
  line: **Optimal** and what it does.
* **Kept, unchanged:** one input per card, immediate placement guidance, the HOLD FIRST alert (`App.tsx`,
  `Recommendation.tsx`, `Column.tsx` – driven by the recorded move, independent of the engine), undo,
  corrections (tap another column, "I DIDN'T HOLD"), manual STAY, persistence, replay (incl. the exact endgame
  check), practice, explanations, results tracking.
* **Development tooling:** the Simulation Lab (V1 research baseline) is reachable only with the developer
  toggle; every old engine is still a named benchmark engine in `scripts/engines.ts` (`p3`, `p4`, `safe`,
  `highroll`, `classic-new`, …).
* **Settings migration** (`settingsStore.ts`, tests in `settingsMigration.test.ts`): `twentyone.settings.v1` →
  `v2`, once. Only the five display preferences survive, and only when they are real booleans; strategy mode,
  engine, depth, budget and custom weights are dropped without being interpreted (the old loader wiped every
  setting when a stored weight set failed to parse). The v1 key is removed only after v2 was written. The saved
  game (`twentyone.session.v1`) is never touched – it contains no strategy information. Checked in the browser:
  a stored `HIGH_ROLL` / `fast` / depth 3 / broken-weights settings object loads as the defaults plus the two
  valid preferences it contained.
* **Results tracker:** new games are tagged `optimal-1`; games recorded with the old modes are listed as
  "Legacy · <mode>"; the simulation-vs-reality comparison uses Optimal games only.
* **No dropped cards:** the recommender is a fallback chain – pre-searched values (if they exist for exactly
  this position and card) → the search → the V1 fast heuristic when the search throws. Engine errors are counted
  in the developer panel.

## G. Background pre-search – how it stays correct

* A result is keyed on the complete position before the card (lanes in their real order, all ten deck counts,
  cards left, STAYs left and used, busts, streak, banked score) + the card + model name/version + rules version +
  search configuration. A result for another position can never match; undo, correction, manual STAY and new
  game produce positions whose key has no entry (tested).
* Every request has an id; the worker stops at the next rank when a newer request arrives, and the main thread
  drops results of older ids on arrival. The cache is cleared on every request.
* The worker is created lazily; if it cannot be created, fails to load, or reports an error, pre-search is switched
  off for the session and the app plays exactly as before (tested with a fake worker; Node/test environments have
  no Worker and are unaffected).
* The last 10 cards are not pre-searched by the worker: the main-thread exact endgame pre-solve owns them (as in
  phase 4). No SharedArrayBuffer is needed (the app is not cross-origin isolated).
* The engine itself re-checks a pre-search before using it (same move list in the same order, finite values).

## H. The final test – stopped, and why

A 10,000-deck final run on never-used TEST decks 100,000–109,999 was started and **stopped at ≈ 64 % at the
owner's request** (no result file is written before the end). It could not have shown an improvement: no
candidate beat the phase-4 engine, so the shipped engine makes exactly the phase-4 decisions – its benchmark
configuration is identical to `p4`, and on TEST 100,000–100,199 the two produced the same score on **all 200
decks** (`sim-results/optimal/identity-p4-optimal-test-100000-200.json`). The test would only have re-measured
the phase-4 baseline on fresh decks.

The fresh-deck numbers for this engine are therefore the 2,000 VALIDATION decks of the selection run (never used
before phase 5): **8,730** mean, 8,900 median, P5 6,800 · P10 7,250 · P90 10,000 · P95 10,300, ≥ 9,000 46.9 %,
≥ 10,000 11.8 %, ≥ 11,000 0.5 %, Perfect 75.0 %, deck completed 98.8 %, 0.39 busts and 1.78 STAYs per game;
points: plain 21s 5,229 · special hands 1,330 · streak 1,422 · Perfect 750 (full table with every candidate and
paired 95 % CIs: [`sim-results/optimal/sel-A-report.md`](sim-results/optimal/sel-A-report.md)). They agree with
phase 4's own reports (8,708 on TEST 0–9,999, 8,729 on VALIDATION 20,000–29,999).

**Consistency.** The owner's goal is a consistently high score, not a chance at one. Nothing in phase 5 raised
the floor: P5 / P10 were 6,800 / 7,250 for the phase-4 engine and equal or lower for every candidate; phase 4's
SAFE profile (a lower-tail penalty) did not raise P5 / P10 either. Section K shows why the low games are low:
they are decks on which three busts were forced, not games with worse decisions.

## I. Latency, background computation, memory

The planned idle-machine measurements (`npm run latency`, `scripts/nodeCost.ts`) were **not run** – they were
queued behind the final test and cancelled with it. What was observed, all on the Apple M1 **while a
7-thread benchmark was running** (so slower than normal):

* In the browser (the Claude desktop app's browser pane, dev build), with ≈ 1.5 s between cards: 6 of 6
  decisions came from the background pre-search; the input path took **0.3 – 1.3 ms** per card. (That run used a
  4 × larger pre-search budget than the one shipped; the shipped budget is the phase-4 one, so the worker needs
  roughly a quarter of the time per position – not measured.)
* In the browser, while the pane was hidden, pre-search pauses by design and the ordinary search answers
  (28 ms budget, 49 ms in tactical positions – unchanged from phase 4).
* Memory held by the engine (fixed allocations, not measured RSS): main thread – exact-endgame memo 32 MiB +
  search table 3.7 MB; worker – search table 3.7 MB + its own copy of the value model. Pre-searched results kept
  on the main thread: at most 16 decisions.
* Fallbacks: every engine error is caught and answered by the V1 fast heuristic (unit-tested); on a normal game
  in the browser the developer panel counted 0 engine errors.

## J. Example decisions, with every alternative valued

`npx tsx scripts/explainDecisions.ts --engine optimal --examples --set validation --start 102000 --games 80`
→ [`sim-results/optimal/examples-optimal-val-102000.md`](sim-results/optimal/examples-optimal-val-102000.md).
The examples are the FIRST decisions of each kind in deck order that are genuine choices (the two best moves
within 300 points) – not hand-picked. Values are expected FINAL scores: EXACT (endgame solver) with ≤ 10 cards
left, otherwise from a 120,000-node search without pruning or depth caps (it completed 2 plies in these examples,
the engine's own search 1–2 – a deeper estimate from the same value model, not the truth). Provably dominated
STAYs are not listed.

**1 · Takes an immediate 21 – the chain pays** (VALIDATION deck 102,000, card 11 = a 10, 42 cards left, streak 1).
Board `12(2 cards) · 6 · 11(2) · –`.

| move | immediate | expected final score | vs best |
|---|---|---|---|
| **10 on the 11 (engine)** | 21 +400, ON A ROLL +250 | 7,933 | — |
| 10 on the 6 | → 16 | 7,697 | −236 |
| 10 on the empty lane | → 10 | 7,654 | −280 |

The previous card scored, so this 21 also pays ON A ROLL +250; the reference values the best building move 236
lower.

**2 · Delays an immediate 21 – a genuine coin flip** (same deck, card 8 = a 10, 45 cards left, streak 0).
Board `2 · 6 · 11(2) · 7`.

| move | immediate | expected final score | vs best |
|---|---|---|---|
| 10 on the 11 | 21 +400 | 8,035 | — |
| **10 on the 2 (engine)** | → 12 | 8,034 | −1 |
| 10 on the 6 | → 16 | 8,021 | −15 |

No streak to extend: cashing the lone 400 and keeping the 11 armed for a later chain are worth the same within
one point. The engine's shallower search preferred keeping it armed; the deeper reference is indifferent. This
is what most "delays" look like – not a bold bet, a near-tie.

**3 · Uses a STAY** (same deck, card 35 = a 6, 18 cards left, 1 STAY left, no bust yet).
Board `8 · 14(2) · 20(2) · 18(2)`; still to come A 2 3×2 4×2 5 6 7×2 9×3 10×4.

| move | immediate | expected final score | vs best |
|---|---|---|---|
| **STAY the 20, the 6 starts that lane (engine)** | → 6 | 7,704 | — |
| 6 on the 8 | → 14 | 7,505 | −199 |
| STAY the 18 instead | → 6 | 7,458 | −246 |
| 6 on the 20 | BUST (Perfect gone) | 7,298 | −406 |

Of the 17 cards still to come after this one, 1 fits the 20 without busting (the Ace) and 4 fit the 18 (A, 2,
3, 3). Emptying the 20 with the last STAY is valued 199 above the best play that keeps the STAY.

**4 · Special hand: takes a five-card hand** (same deck, card 30 = a 5, 23 cards left, streak 1).
Board `– · 14(2) · 15(4) · 10`.

| move | immediate | expected final score | vs best |
|---|---|---|---|
| **5 on the four-card 15 (engine)** | FIVE CARDS +800, ON A ROLL +250 | 8,021 | — |
| 5 on the 10 | → 15 | 7,887 | −133 |
| 5 on the empty lane | → 5 | 7,879 | −142 |

**5 · Special hand: DECLINES a five-card 21 (EXACT)** (VALIDATION deck 102,002, card 46 = a 3, 7 cards left).
Board `17(2) · 18(4) · 8 · 14(2)`; still to come A 4 7 7 10 10.

| move | immediate | EXACT expected final score | vs best |
|---|---|---|---|
| **3 on the 8 (engine)** | → 11 | 9,536 | — |
| 3 on the four-card 18 | FIVE-CARD 21 +1,000 | 9,325 | −211 |
| 3 on the 17 | → 20 | 8,539 | −997 |

After the engine's move EVERY one of the six remaining cards completes a hand somewhere (Ace → five-card hand on
the 18, 4 → 21 on the 17, 7s → 21 on the 14, 10s → 21 on the 11), so long ON A ROLL / ON FIRE chains are
possible; after the five-card 21 (board `17 · – · 8 · 14`) the Ace and both 10s complete nothing. Averaged over every order of those six cards, the solver values
the engine's move 211 higher – exact under the configured rules (including the assumed +500 for a 4th score).

How to read them: a gap of a few points between the top moves is a coin flip under the value model's
uncertainty – the engine's choice and the deeper reference can disagree there without either being a mistake.
Gaps of 100+ points (or any EXACT gap) are real preferences.

## K. Low, median and high games – decisions or cards?

`npx tsx scripts/explainDecisions.ts --engine optimal --tail --from sim-results/optimal/sel-A-val-100000-2k.json --name p4 --count 15 --ref-nodes 60000`
→ [`sim-results/optimal/tail-optimal-val-100000.txt`](sim-results/optimal/tail-optimal-val-100000.txt). Every
decision of the 15 lowest, 15 median and 15 highest of the 2,000 VALIDATION games was re-evaluated with every
alternative (EXACT solver with ≤ 10 cards left; otherwise a 60,000-node search without pruning or depth caps)
and the **regret** of the move played was summed per game.

| group (of 2,000 games) | mean score | games with a bust | decisions with regret > 1 point | mean regret per game | … in the exact endgame | … where the reference searched deeper than the engine | mid-game depth: engine / reference |
|---|---|---|---|---|---|---|---|
| lowest 15 | 3,917 | 15 (all ended on the 3rd bust) | 12 of 645 | **27** | 0 | 23 | 1.72 / 2.47 |
| median 15 | 8,897 | 1 | 14 of 762 | 47 | 0 | 23 | 1.77 / 2.17 |
| highest 15 | 11,170 | 0 | 15 of 752 | 42 | 2 | 7 | 1.77 / 2.14 |

The lowest games contain **no more** questionable decisions than typical ones – by this reference, fewer. They
are decks on which the cards forced three busts. Caveats: in the middle game the reference is only about half a
ply deeper on average (it searched deeper than the engine in 35–49 % of those decisions) and shares the value
model, so it cannot see that model's blind spots; regret is judged with the reference's own estimates.

## L. Limitations and what the conclusions depend on

* **Rules.** Every number assumes the configured rules; the ASSUMED ones are listed in section B and in the app
  menu. The largest single dependency is "a bust empties the column" (a quarter of simulated games contain a
  bust); the only unverified streak number is the 4th bonus (≈ 70 points/game at stake). If the real game differs,
  change `src/config/gameRules.ts`; phase-5 models then refuse to load until retrained, and the phase-4 model
  (untagged) should be retrained as well.
* **No real-game validation.** All scores are simulated. The results tracker compares recorded real games with
  the simulated distribution, but there is no recorded real game yet.
* **Expected, not guaranteed.** On any single deck another move can turn out better; the engine maximises the
  average. No minimum score is promised, and single high games are not evidence of anything.
* **Value model.** The remaining weakness is the value estimate in the early and middle game. Phase 5 showed that
  refitting it on the engine's own games (linear or neural) makes play worse; a better model needs data that
  covers positions the engine avoids (systematic exploration, or values from a stronger search at those
  positions), and would have to win in paired play – not on hold-out error.
* **Background pre-search** is a delivery mechanism: identical decisions, no latency, device-independent. It
  does not add points by itself; a 4 × larger budget added +8 (not significant).
* **Hardware.** Latency and background timings are for an Apple M1 (Node and the Claude desktop app's
  Chromium-based browser pane). No phone was measured.
* **Reproducibility.** Scores are bit-for-bit reproducible for a given thread partition; the endgame solver's memo
  survives between games of a worker, so a different `--threads` can flip a rare budget-limited endgame solve
  (a fraction of a point on a 10,000-deck mean). Every phase-5 result file records its thread count, machine,
  rules version and commit (`+dirty` when the tree had uncommitted changes).

## M. Reproduce

```bash
npm install
npm run dev                                   # the app, http://localhost:5173
npm test                                      # every test (the latency test needs an idle machine)
npm run build                                 # typecheck + production build (includes the ponder worker)

# the final test (≈ 90 min on an M1 with 7 threads) and its report
npx tsx scripts/pairedBenchmark.ts --engines optimal --set test --start 100000 --games 10000 --threads 7 --out sim-results/optimal/final-test-100000-10k.json
npx tsx scripts/finalReport.ts --from sim-results/optimal/final-test-100000-10k.json --markdown

# identity of the shipped engine with the phase-4 baseline
npx tsx scripts/pairedBenchmark.ts --engines p4,optimal --set test --start 100000 --games 200 --threads 7

# the selection runs (VALIDATION 100,000+)
npx tsx scripts/pairedBenchmark.ts --engines "p4,p4@m=optimal-lin-v1,p5@miss=0.25,p5@m=optimal-lin-v1+miss=0.25" --set validation --start 100000 --games 2000 --threads 7
npx tsx scripts/pairedBenchmark.ts --engines "p4@m=optimal-net-v1+nodes=3270" --set validation --start 100000 --games 1000 --threads 7

# training data and models
npx tsx scripts/genReturns.ts --out training-data/gen1 --games 10500 --engine p4
npx tsx scripts/trainLinearReturns.ts --name optimal-lin-v1 --data training-data/gen1
npx tsx scripts/trainNet.ts --name optimal-net-v1 --data training-data/gen1 --base optimal-lin-v1 --hidden 16 --epochs 20 --patience 4

# latency, pruning check, examples, lower tail
npx tsx scripts/liveLatency.ts --engine optimal --games 30 --ponder
npx tsx scripts/pruneCheck.ts --engine p5@m=optimal-lin-v1 --games 20
npx tsx scripts/explainDecisions.ts --engine optimal --examples --set validation --start 102000 --games 80
npx tsx scripts/explainDecisions.ts --engine optimal --tail --from sim-results/optimal/sel-A-val-100000-2k.json --name p4 --count 15 --ref-nodes 60000
```

---

# Phase 6 report – safety first, corrected scoring, 1,000 fresh decks

The full report with every table is [`sim-results/safe1000/REPORT.md`](sim-results/safe1000/REPORT.md); the
development notes and the promotion criteria (written before the final run) are in
[`sim-results/safe1000/NOTES.md`](sim-results/safe1000/NOTES.md).

* **Rules.** 4th consecutive clear +1,000 (was +500). Rules version `r130489e2` (was `rfa8610c3`). The frozen
  baseline `p4frozen` keeps deciding with the rules it was built for and is scored with the corrected ones.
* **Human game.** `regressions/human/human-11000.json` replays to exactly 11,000, matching all nine checkpoints.
  On that deck the engines scored `p4frozen` 8,350, `p4safe` 8,350, `sf` 7,900 (all Perfect, 0 busts).
* **Engines tested.** The safety-first candidate `sf` (tested, not shipped): root safety filter (no avoidable bust,
  including on every fallback path), a −3,000 penalty per bust inside the search tree and the exact endgame solver,
  a calibrated "no further bust" hazard at the search leaves, tie-breaks that keep a STAY and more safe landing
  spots, 4,300 nodes (≈ the old cost). **Optimal = `p4safe`**: the phase-4 search (8,000 nodes) with the
  expected-score objective and the corrected rewards, plus the same root no-avoidable-bust filter (also on the
  fallback) and the same tie-breaks; no bust penalty, no leaf risk.
* **Final.** 1,000 of 1,000 paired games completed for three policies (3,000 games, 0 failures, 0 fallbacks):

  | | previous (`p4frozen`) | `sf` (safety first) | **Optimal = `p4safe`** (no avoidable bust) |
  |---|---|---|---|
  | average · median | 8,766 · 8,850 | 8,645 · 8,750 | 8,724 · 8,850 |
  | Perfect games | 75.7 % | **81.0 %** | 77.8 % |
  | busts per game · avoidable | 0.386 · 198 | **0.245 · 0** | 0.295 · 0 |
  | worst 10 % · P5 · P10 | 6,485 · 6,800 · 7,200 | 6,068 · 6,350 · 6,900 | 6,148 · 6,500 · 7,000 |
  | ≥ 9,000 · ≥ 10,000 · ≥ 11,000 | 47.1 · 14.3 · 3.0 % | 41.8 · 14.3 · 1.7 % | 47.1 · 15.2 · 2.9 % |

  `sf` − `p4frozen`: average −120.6 (paired bootstrap 95 % CI −205 … −38), Perfect +5.3 points (+2.5 … +8.0).
* **Why the bottom got lower.** Forbidding every avoidable bust sometimes keeps a clogged column that a single
  deliberate bust would have cleared; the five worst games all ended on three forced busts after both STAYs were
  spent early. Details in section 7 of the report.
* **The switch.** The predeclared criteria promoted `sf`. Afterwards the user asked for "the best engine that doesn't
  bust": of the two policies with zero avoidable busts, `p4safe` scored better (+79 per game, CI −5 … +164; 9,000+ in
  47.1 % vs 41.8 %, CI of the difference +1.9 … +8.8 pp; head to head 474 wins to 407), at 0.05 more forced busts per
  game. **Optimal (`optimal-3`) now runs `p4safe`.** Report section 10.

---

# Fresh-deck check and the switch to `optimal-4` (2026-09-21)

The phase-6 report asked for an independent confirmation on fresh decks, because `p4safe` had been chosen after the
final test. It was run on this PC right after pulling phases 5–6 (all 301 tests passing, build passing):

1. **2,000 fresh decks, 4 engines, paired** (VALIDATION 300,000–301,999 – every earlier phase used 0–120,000):
   `sim-results/paired/pull-check-fresh-2k.json`. Averages: `p4frozen` 8,806 · `p4` 8,794 · `p4safe` 8,741 ·
   `sf` 8,621. The phase-6 choice between the two no-bust engines is confirmed and now significant (`p4safe` − `sf`
   **+119.5, 95 % CI +60.6 … +178.5**), but the no-bust rule itself costs **53 points per game** (`p4safe` − `p4`,
   CI −73.7 … −32.2; head to head 76 : 184) and makes the bad games worse (worst-10 % average 6,032 vs 6,402, worst
   1 % 2,550 vs 3,030): some busts the search chooses on purpose are the right play.
2. **Round robin** (who wins the majority of the games that differ): `p4frozen` beat all others on these decks, `p4`
   beat all but `p4frozen` (133 : 166, not decisive), `p4safe` beat only `sf`.
3. **Retrained value model** (`streak-full-v3`, same settings as `streak-full-v2`, corrected rules):
   `sim-results/paired/pull-check-v3-2k.json` – no gain (`p4` 8,794 vs 8,787, 402 : 401). Not shipped.
4. **Predeclared final** (written into the log before the first deck was played: the finalist that wins more of the
   decided games is shipped, ties go to the higher mean): `p4frozen` vs `p4` on 10,000 decks no phase had used
   (VALIDATION 310,000–319,999), `sim-results/paired/final-h2h-fresh-10k.json`: **`p4` 755 : 704**, 8,541 ties,
   mean 8,803 vs 8,794, **+8.6 (95 % CI +1.9 … +15.3)**; P1 / P5 / P10 identical (5,950 / 6,800 / 7,200).

**Shipped:** `optimal-4` = `p4` – `OPTIMAL_PONDER_SEARCH` / `OPTIMAL_LIVE_SEARCH` without the bust filter
(`src/engine/strategyEngineV2.ts`), the guard kept only on the V1 fallback tier (`src/engine/optimalRecommender.ts`),
same model `streak-full-v2`, same budgets; `src/config/optimalEngine.ts` carries the 10,000-deck distribution. Tests
pin the new configuration (`optimal` ≡ `p4` field by field) and keep the no-bust checks for `p4safe`. Results
recorded with the earlier builds show as "Legacy · Optimal (no-bust build)".

**The trade:** about **+50 points per game** and a better worst 10 % against the no-bust engine, for 0.39 instead of
0.31 busts per game and ≈ 1.8 pp fewer Perfect runs.
