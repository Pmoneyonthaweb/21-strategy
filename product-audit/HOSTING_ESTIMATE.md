# Hosting estimate – three engine tiers, two modes

Written 2026-10-07 for the owner's brief §12. Nothing was deployed, ordered or bought.

- **Prices and limits** come only from `hosting-prices-raw.json`. Every figure in it was **read 2026-10-07** from an
  official provider page or price API (source URLs in §8). Prices are USD per month, excluding VAT, unless stated.
- **Measurements** come from the audit's own runs in `server/results/` on one Apple M1 laptop (4 performance +
  4 efficiency cores, 8 GB, macOS 27.0.1, Node v26.9.0; `server/results/machine.txt`, `ENVIRONMENT.txt`).
- `hosting-prices-raw.json` also contains "DERIVED ESTIMATE" notes written while the prices were collected. They
  use placeholder inputs (100 ms per request, 50 KB per game, 3,000 games per day). **They are not used here.** This
  document replaces them with measured inputs.

`PRIVACY_AND_API.md` is cited below. Read it with the corrections in `report/06-privacy-access.md` §7, which
supersede it where they differ (for example: server-side sessions do **not** stop position probing in Undo mode).

Labels used below: **[M]** measured (file and key given) · **[P]** provider price or limit (read 2026-10-07) ·
**[C]** auditor arithmetic (shown) · **[A]** assumption · **[H]** hypothesis, consistent with the data but not proved ·
**[U]** unverified / not measured.

Engine IDs: Last Gen = `optimal-6@6c036de`; Latest = `optimal-8@a15df05` (server name `optimal`); Experimental =
`optimal-8-maze-v1c@a15df05` (`optimal@m=maze-lin-v1c`); Undo engine = `blitz-optimal-8-v1@a15df05` (`blitz`).
Modes: **52 Card Bust** = repo "Triumph 21" (rules r130489e2); **52 Card Undo** = repo "21 Blitz" (rules r56d027b6).
The mode mapping is INFERRED; the owner must confirm it.

## Bottom line

1. **Average CPU is small; the spikes are what matter.** A bust game uses about 4.3–6.7 CPU-seconds on one M1 core on
   average. About 86–91 % of that is endgame pre-solving [M]. Some games have almost none; others have two or more
   multi-second pre-solves, mostly at 12–13 cards left. The ten slowest decisions per engine each spent 3.6–5.4 s
   pre-solving; the single slowest pre-solves were 4.3–5.4 s. Per game,
   pre-solving totalled up to 8.5 s (Latest), 10.5 s (Experimental) and 13.9 s (Last Gen) [M]
   (`profile-bust-*.json` → `perGame[].ponderMs`). Undo games use about 0.9 CPU-seconds and never pre-solve [M].
2. **Monthly compute is tiny**: 3.5 to 35 CPU-hours per month across the three scenarios at M1 speed, and 8.7 to 87 if
   a cloud vCPU is 2.5× slower [C]. Even 100 % Last Gen at s = 2.5 uses under 10 % of a 2-vCPU server's month [C].
3. **Capacity is set by pre-solves colliding.** With 2 workers, 25 players who started together saturated the server
   (24 of 25 games timed out), although the workers were only 27 % busy on average. The same 25 players with staggered
   starts (evenly spaced, a best case) were fine. 4 workers handled 25 players who started together [M]. The
   staggered and 4-worker runs were measured in a faster period of the M1. At the earlier speed the 4-worker run's
   slowest answer could have been about 10.6 s, over the 10 s timeout [C] (§1.6; `report/05-server-concurrency.md`
   §5). All these tests, except the saturated 2-worker `lt-mix3-*` runs, used a mix with no Last Gen games, about
   20 % lighter per game than the base mix used for the scenarios (§1.6).
4. **Recommendation: one small always-on VPS running the measured design.** The measured prototype is one Node
   process with worker threads = vCPUs and sessions held in memory. Game history also needs a store. SQLite on local
   disk with backups is suggested, but it was **not built or measured**.
   - **Scenarios 1–2:** 2 vCPU. The cheapest such plan in the data is Hetzner CX23 at **$8.39/month** including IPv4
     and backups.
   - **Scenario 3:** 4 vCPU, e.g. Hetzner CX33 at **$12.59/month**.
   - **Availability:** Hetzner's page marked both plans "not available" on 2026-10-07 [P]. Availability was checked
     only for Hetzner. The cheapest priced 2-vCPU fallback is Vultr Regular Performance 2 vCPU / 2 GB at **$18.00**
     with backups (IPv4 price not found [U]; previous-generation Intel). DigitalOcean Basic 2 vCPU / 2 GiB costs
     **$21.60** with weekly backups and IPv4 included.
   - **Region:** CX23 and CX33 are listed only for EU locations in the price data [P]. Network latency to players was not measured [U].
   - **Usage-billed candidate:** Railway runs the same design for about $5.00–$8.57/month [C], but its backups were not
     checked, its CPU sharing is undocumented and abuse raises the bill (§4.1, §5.2, §7.1).
5. **Serverless is cheaper on paper but not supported by the measurements.** AWS Lambda arm64 would cost about
   $0.12–$3.22 per month with DynamoDB [C], as a lower bound. But it needs a different architecture (external session
   store, a separate search memo in each environment) that was not built or measured. It also turns abuse into
   open-ended charges.
6. **Before launch, run the verification on the chosen host (§7.5, about 1.5 hours). It is a precondition for the
   recommendation, not just a confirmation.**
   - A cloud vCPU's speed relative to the M1 was not measured [U]. Nothing ran on Linux, on x86, or on Node 22/24.
   - In the M1's 2- and 4-worker tests, 4–6 of the 8 cores were left for the server's main thread, the load generator
     and the OS. On a real 2- or 4-vCPU host they share the workers' vCPUs. So those results are optimistic stand-ins
     for a 2- or 4-vCPU host.
   - If a cloud vCPU is 2.5× slower, the slowest single decision would take 10.8–13.4 s even on an idle server [C].
     That uses the 25-game profile maxima (4.3–5.4 s). Rarer decisions are slower: curated stress positions had single
     pre-solves of up to 7.16 s (Latest) and 8.77 s (Last Gen's HEAD copy) on a loaded machine (`stress/STRESS.md`
     line 78; `report/05-server-concurrency.md` §2.8, §6). On that loaded M1 the 8.77 s pre-solve alone took 88 % of
     the 10 s client timeout [C] (8,765.7 ÷ 10,000). Its time on an idle M1 or a cloud vCPU was not measured [U]; the
     host run includes these stress positions (§7.5 step 5).
7. **Not built and not priced:** membership, login and entitlements.
8. **Brief questions 6 and 7** (host and cost; concurrency and usage limits) are answered in `BENCHMARK_REPORT.md`
   §3.6 and §3.7, which draw on §5 and §7.1–§7.5 here. Both files carry the same caveats.

---

## 1. Measured inputs

### 1.1 Engine calls per game

| mode | requests per game | source |
|---|---|---|
| 52 Card Bust (all three bust engines) | **53** = 1 `POST /session` + 52 card requests. All 75 profiled bust games had exactly 52 decisions. | [M] `lt-interactive-w2.json` `levels[0].requests` = 53, `decisions` = 52; `profile-bust-*.json` `perGame[].decisions` |
| 52 Card Undo | **≈ 52.6** = 1 session + 48.9 card requests + 2.7 Undo presses (the 7 Undo games at 25 users). The profile alone gave 50.4 card decisions per game: 1,260 over 25 games, because one game ended after 16 cards and one after 48. | [M] `lt-interactive-w7.json` `levels[3]`: `byMode.undo.n` = 342, `undo.pressed` = 19 (14 accepted, 5 refused). [C] 342 / 7 = 48.9; 19 / 7 = 2.7 |

- The harness scripts the Undo presses: after placements 6, 18 and 30 (`--undo-points`). They are **not** measured
  player behaviour [A].
- An Undo press does not search (median 0.5 ms, `undo.latencyMs`). The card re-sent after it is a normal engine
  decision [M].
- **Planning figure: 53 requests per game in both modes** [C, rounded].

### 1.2 CPU per game and the pre-solve share

Source: one engine per process, single thread, 25 smoke games each. `perGame[].cpuMs` from `process.cpuUsage`
[M, `profile-{bust-latest,bust-experimental,bust-lastgen,undo-latest}.json`].

| tier · engine | CPU s per game: mean | median | max | sd | share in the endgame pre-solve |
|---|---|---|---|---|---|
| Latest bust · `optimal-8@a15df05` | **4.46** | 4.22 | 9.23 | 3.19 | **86.7 %** |
| Experimental bust · `optimal-8-maze-v1c@a15df05` | **4.34** | 4.44 | 11.26 | 3.26 | **86.3 %** |
| Last Gen bust · `optimal6@HEAD` (HEAD copy of `optimal-6@6c036de`)¹ | **6.71** | 7.39 | 14.67 | 4.87 | **90.8 %** |
| Undo · `blitz-optimal-8-v1@a15df05`² | **0.87** | 0.87 | 1.17 | 0.18 | 0 % (never pre-solves) |

- **Pre-solve share** = Σ `ponderMs` / Σ `wallMs` over the 25 games [C]. CPU ≈ wall for every engine (ratio
  0.997–1.011), so the share holds for CPU too.
- **Small sample.** These are 25 games. Approximate 95 % ranges for the mean (normal approximation) [C]:

  | engine | mean CPU s per game, 95 % range |
  |---|---|
  | Latest | 3.2–5.7 |
  | Experimental | 3.1–5.6 |
  | Last Gen | 4.8–8.6 |
  | Undo | 0.80–0.93 |

- ¹ Last Gen was profiled with HEAD's frozen copy `optimal6`. That copy's recorded results matched `optimal-6@6c036de`
  on 999 of 1,000 benchmark decks; moves were compared only on decks 143–153 (`FIXES.md` F7, F14;
  `report/04-regressions-stress.md` §2.5–§2.6).
- ² The Undo profile ran with `--blitz-audit on`. That setting adds search; production `off` does less work
  (`server/README.md`).
- **Machine load.** The M1 was not idle. When the first profile started (Latest), the 1-, 5- and 15-minute load
  averages were 5.17, 21.0 and 21.6, and free memory was 0.12 GB, just after the benchmark. When the last profile
  (Undo) started, the 1-minute load average was 1.91 (1.72 when it ended) (`machine.atStart.loadavg1_5_15`,
  `machine.atEnd.loadavg1_5_15`, `machine.atStart.freeMemoryGB`). CPU ≈ wall suggests the thread was rarely waiting
  for a core. It cannot detect a slow core: an efficiency core or a thermal limit slows CPU and wall time alike.
- **The M1 baseline itself varied** [M]. Identical work (Latest on smoke deck 0 from an empty cache) ran up to about
  1.8 times faster in later runs the same afternoon (5,627.0 ÷ 3,193.8 = 1.76; `report/05-server-concurrency.md`
  §1.4). These profiles ran 14:57–15:04 local time (`runAll.out`), in the slower period, so their times are probably on
  the high side [H]. Which core type ran them was not logged [U]. Every speed factor s computed against these means
  (A2, §7.5 item 1) is therefore approximate.

**Cross-check on 1,000 decks** [M] (`BENCHMARK_SUMMARY.json` → `modes.*.engines.*."decisionMsPerGame (wall, under
benchmark load)"`). These times ran with 7 games in parallel on the 8-core M1. They are **wall time under contention,
not CPU**.

| engine | mean wall s per game | max wall s per game | ratio to the profile mean [C] |
|---|---|---|---|
| Latest | 5.94 | 28.5 | 1.33 |
| Experimental | 6.89 | 31.5 | 1.59 |
| Last Gen, `optimal-6@6c036de` (historical build; **not** the build profiled above) | 6.78 | 21.4 | 1.01 |
| Last Gen, HEAD copy `optimal6@HEAD` (the build profiled above and run by the server) | 10.20 | 33.3 | 1.52 |
| Undo | 1.60 | 2.99 | 1.85 |

- The like-for-like Last Gen ratio is the HEAD-copy row: 10.20 ÷ 6.711 = 1.52 [C] (`engines.lastgen-headcopy`).
- These ratios show contention on the M1 (7 parallel games, 4 of the 8 cores are efficiency cores). They are **not
  evidence about a cloud vCPU's speed**, which was not measured.

**Shared memo on a long-lived server** [M + C + H]:
- In the 25-user load tests that completed all 25 games with the 40/30/30 mix, the workers' total busy time was
  **59–85 s** (`serverMetrics.workers[].busyMs`): 59.1 s and 60.8 s on 2 and 4 workers with staggered starts, 69.3 s on
  4 workers with synchronized starts, 80.5 s and 84.5 s on 7 workers (`lt-interactive-w7`, `lt-burst-w7`).
- The profile means predict **85 s** for the same engine mix [C]: 10 Latest × 4.456 + 8 Experimental × 4.342 +
  7 Undo × 0.865. This uses each engine's mean over all 25 smoke decks, not the decks each user played.
- [H] Sessions on a long-lived worker reuse the shared endgame memo, which saves work. The data support this only
  partly: busy time rises with the number of workers (each worker has its own memo), and the 7-worker burst run
  (84.5 s) nearly matched the 85 s prediction.
- **These numbers cannot separate memo reuse from other effects.** `busyMs` is wall time in the worker (the sum of
  `computeMs`; `server/api.ts` line 115, `server/worker.ts` line 96), not CPU. The runs also differ in machine speed:
  the 59–61 s staggered runs (15:38, 15:50) were in the faster period, while the 85 s prediction comes from
  slower-period profiles (up to about 1.8× apart, see above). And they differ in oversubscription: 7 workers on
  8 cores, 4 of them efficiency cores, inflate wall time.
- This estimate keeps the profile means, which is the more cautious choice.

### 1.3 Per-decision latency (single thread, M1 just after the benchmark; 1-minute load average 5.2 falling to 1.7)

Source: [M] `profile-*.json` → `decisions.all`. The last column is `wallMinusPonderMs`: the decision time without the
pre-solve.

| engine | p50 | p95 | p99 | max | max without pre-solve |
|---|---|---|---|---|---|
| Latest | 3.3 ms | 48.9 ms | 3,601 ms | 4,321 ms | 137 ms |
| Experimental | 3.9 ms | 51.1 ms | 3,623 ms | 4,491 ms | 129 ms |
| Last Gen | 3.6 ms | 50.7 ms | 4,421 ms | 5,361 ms | 143 ms |
| Undo | 5.8 ms | 64.4 ms | 92.8 ms | 121.3 ms | (no pre-solve) |

- **Where the slow decisions are.** In every bust engine, all ten slowest decisions came at 12 or 13 cards remaining.
  The pre-solve took 3.6–5.4 s of each one [M] (`slowest[]`). Some games appear twice in that list (Latest games 3, 5
  and 18, at 13 and then 12 cards left), so one game can carry two multi-second pre-solves back to back.
- **Pre-solve time per game is uneven** [M] (`perGame[].ponderMs`). For Latest, 9 of 25 games pre-solved for 1.12 s
  or less in total (8 of them for 0.54 s or less), and 7 games for 7.4–8.5 s. Last Gen's slowest game (14.7 CPU-s)
  pre-solved for 13.9 s. With no single pre-solve above 5.4 s, that is spread over at least three decisions [C]
  (13.86 ÷ 5.36 = 2.6).
- **Why it is in the request.** `chooseForSimulation` runs the pre-solve inside the request. The measured prototype API
  does the same.
- **Startup is fast** [M]:
  - Engine build: 11–13 ms (`startup.engineBuild.totalMs`).
  - Process ready: 179–197 ms after start, including the tsx transpile.
  - API server: ready in 169–323 ms with 2 workers, 212–259 ms with 4, and 306–566 ms with 7. Each worker loads all
    four engines in 20–65 ms with 2 workers, 23–101 ms with 4, and up to 267 ms with 7 workers on the oversubscribed
    laptop (`lt-*.json` → `serverReady.startupMs`, `serverReady.workerLoadMs`).
  - First searched decision: 26–44 ms cold, against a warm median of 6.3–8.7 ms.

### 1.4 Memory

**Units.** All measured memory figures are **MiB** (2^20 bytes; 1 MiB = 1.048576 MB). The tools define
`MB = 1024 * 1024` (`server/lib/util.ts` line 71), and `api.ts` and `loadtest.ts` divide by 2^20. Provider limits are
quoted in the provider's own units.

| configuration | RSS after load | peak RSS | source [M] |
|---|---|---|---|
| one engine per process | 96–98 MiB | 122–134 MiB | `profile-*.json` → `memory.afterLoad`, `memory.peakRssMB` |
| all four engines in one process | 159 MiB | 198 MiB (JS heap 21.7 MiB) | `footprint.json` |
| API server, 2 workers | 297–309 MiB | 309–390 MiB | `lt-*-w2.json` → `serverReady.rssMB`, `serverRss.peakMB` |
| API server, 4 workers | 442–530 MiB | 465–587 MiB | `lt-interactive{,-ramp}-w4.json` |
| API server, 7 workers | 491–720 MiB | 570–788 MiB | `lt-{interactive,burst}-w7.json` (the getrusage maximum, `serverMetrics.maxRssMB`, reached 792 MiB) |

- **Endgame memos.** A process holding all engines keeps **3 × 32 MiB**, preallocated. Latest and Experimental share
  one memo; Last Gen and Undo have their own (`footprint.json`, `server/README.md`). With all four engines loaded, the
  typed arrays total 110.4–112.0 MiB (memos plus search tables; `footprint.json` → `memory.afterAllLoaded` and
  `memory.final` → `arrayBuffersMB`).
- **No growth.** RSS changed by −11.3 to +10.8 MiB from the first to the last of 25 games
  (`memory.growthFirstToLastGame`).
- **Caveat** [U]. The laptop had only 58–277 MiB of free memory during the load tests (`serverMetrics.memory.freeMemMB`).
  macOS compresses memory under pressure, so RSS may read low.
- **Planning allowance** [A]: 200 MiB per worker + 100 MiB for the main process. That gives about 0.5 GiB with
  2 workers and 0.9 GiB with 4.
- **Artifacts** [M] (`profile-*.json` → `artifacts`):
  - Model files: 9,165 B (`streak-full-v2`) and 9,198 B (`maze-lin-v1c`).
  - Engine source closure: 28–29 files, 378–393 KB.
  - Minified bundle: 88–90 KB (35–36 KB gzip).
  - These are far below every deployment-size limit in §4. The runtime memos matter; the file sizes do not.

### 1.5 Stored record per game

- **Bust** [M + C]: the replay line holds engine, deck set, index, score, cards and moves. Mean size: **298.8 B**
  (Latest), 299.8 B (Last Gen HEAD copy), 313.6 B (Experimental). Computed as file bytes ÷ 1,000 lines,
  `replays/final/bust/*.jsonl`.
- **Undo, full traces** [M]: today's replay lines carry full traces, 4,205–4,265 B per game.
- **Undo, compact record** [C]: **no compact Undo format exists in the code**; today's lines are full traces. The
  auditor rebuilt one from `replays/final/undo/blitz-optimal-8-v1__none.jsonl` in the same shape as the bust replay
  line: compact JSON (no spaces) with `engine`, `set`, `index`, `score`, `cards` and `moves` as comma-separated
  strings, plus the Undo and recovery indices. Mean **318.7–319.7 B**, max 324–325 B (two rebuilds differing by 1 B in
  the set name). Sizes depend on the encoding, so this is a design figure, not a measurement of a built format.
- **Adding the 26-field summary array** (`record` in the replay line) adds 83.6 B on average as compact JSON, plus the
  key: about **412–413 B** in total [C]. That is above the 400 B allowance below. Store the score only and drop the
  array, or plan on more.
- **The ~386 B figure** used earlier could not be reproduced [U]. The compact Undo record measures about 319 B
  (412–413 B with the 26-field summary array) [C]. Plan on 400–500 B (below).
- **Fields still missing.** `PRIVACY_AND_API.md` §4 item 7 requires `engineId` and `rulesVersion` in stored records,
  and a product also needs an account id and a timestamp. None are in the sizes above. The Experimental bust line is
  already 313.6 B.
- **Planning allowance** [A]: **400 B per game** in every mode, for the compact record without the summary array.
  With the summary array and the extra fields, plan on about 500 B: at S3 that is 180 MB per year instead of 144 MB
  [C], still small for every store in §4.2. Database row and index overhead was not measured [U].
- **Recommendation: store only the compact record.** Do not store values, alternatives or traces. This is also needed
  for privacy (`PRIVACY_AND_API.md` §2).

### 1.6 Load-test capacity

**Test setup:**
- The server and the load generator ran on the same laptop at the same time. The solo reference replays used for the
  isolation checks ran after each level, once the server had stopped (`server/README.md`; `loadtest.ts` stops the
  server before the reference block).
- With 2 and 4 workers, 4–6 of the 8 cores were left for the server's main thread (HTTP, JSON, sessions), the load
  generator and the OS. A real 2- or 4-vCPU host has no such spare cores. With 7 workers the 8 cores were
  oversubscribed.
- Mix: 40 % Latest bust, 30 % Experimental bust, 30 % Undo. At 25 users that is 18 bust games and 7 Undo games.
  **This mix has no Last Gen.** It costs 0.4 × 4.456 + 0.3 × 4.342 + 0.3 × 0.865 = 3.34 CPU-s per game, against
  4.17 for the base mix in §2 (about 25 % more) [C]. Last Gen appeared only in the `lt-mix3-*` runs, on 2 workers.
- "Interactive" means 2,000 ms of think time per card. This is **ASSUMED** from the repo's Blitz time model, not a
  measured human speed.
- "Together" means all users start at once. "Staggered" means starts evenly spaced over 110 s: user *u* waits
  *u* × 110 s ÷ users (`loadtest.ts` line 381), i.e. 4.4 s apart at 25 users and 11 s apart at 10. Even spacing is the
  best case for queueing. Random (Poisson) arrivals were not measured [U]; real traffic falls between staggered and
  synchronized, and a scheduled event looks like "together".
- Timeout: 10 s per card.
- Stop rule: p95 > 10 s, errors + timeouts > 1 %, or RSS > 75 % of RAM.

| test (file) | workers | users | result | card latency p95 / p99 / max | queue max | peak RSS |
|---|---|---|---|---|---|---|
| `lt-interactive-w2` | 2 | 10 together | OK, 0 errors | 404 / 5,237 / 7,560 ms | 5,449 ms | 338 MiB |
| `lt-interactive-w2` | 2 | **25 together** | **SATURATED**: 24 timeouts, 24 of 25 games abandoned (stop rule: 2.37 %) | – | 8,813 ms | 331 MiB |
| `lt-mix3-interactive-w2` (Last Gen, Latest, Experimental, Undo at 25 % each) | 2 | 25 together | **SATURATED**: 22 timeouts (2.05 %) | – | 9,575 ms | 348 MiB |
| `lt-interactive-ramp-w2` | 2 | **25 staggered** | **OK**, 0 errors | 99 / 1,978 / 2,594 ms | 2,016 ms | 317 MiB |
| `lt-interactive-w4` | 4 | **25 together** | **OK**, 0 errors | 411 / 3,851 / 7,166 ms | 5,787 ms | 587 MiB |
| `lt-interactive-ramp-w4` | 4 | 25 staggered | OK, 0 errors | 66 / 1,937 / 2,593 ms | 5 ms | 548 MiB |
| `lt-interactive-w7` | 7 | 25 together | OK, 0 errors | 238 / 3,541 / 6,256 ms | 3,695 ms | 646 MiB |
| `lt-burst-w2` (no think time) | 2 | 25 | SATURATED: 24 timeouts (2.32 %) | – | 7,312 ms | 368 MiB |
| `lt-burst-w7` (no think time) | 7 | 25 | OK, 93.2 decisions/s | 1,241 / 3,546 / 6,556 ms | 3,152 ms | 788 MiB |
| `lt-expfallback-burst-w2` (Experimental with Latest fallback at 2,000 ms) | 2 | 10 | SATURATED: 5 timeouts (1.06 %); 6 fallback timeouts, 6 late discards | – | 6,934 ms | 357 MiB |

- **The machine's speed drifted between runs** [M]. Identical work ran up to about 1.8 times faster from about 15:24
  local time on (`report/05-server-concurrency.md` §1.4). By start time (`generatedAt`): the 2-worker synchronized
  runs `lt-interactive-w2` (15:04) and `lt-burst-w2` (15:13), and `lt-interactive-w7` (15:15), fell in the slower
  period; `lt-burst-w7` (15:24), the `lt-mix3-*` runs (15:26, 15:35), the fallback arm (15:37), the staggered runs
  (15:38, 15:50) and `lt-interactive-w4` (15:46) in the faster one. So the 2- vs 4-worker and the synchronized vs
  staggered differences both mix in machine speed.
  - At 25 users the 2-worker synchronized run's slowest compute was 4,338 ms; the 4-worker synchronized run's was
    2,927 ms (`levels[].cardLatency.computeMs.max`). Scaled by that ratio, the 4-worker run's slowest answer of
    7,166 ms would be about 10.6 s, over the 10 s timeout [C] (7,166 × 4,338 ÷ 2,927; a rough scaling, not a
    measurement).
  - Evidence that 2 workers saturate with synchronized starts in the faster period too: `lt-mix3-interactive-w2`
    (15:26) still had 22 timeouts at 25 users (a different mix, so supporting evidence only).
  - Re-run 2 and 4 workers with synchronized starts back to back on the host before choosing a worker count (§7.5).

- **Isolation held where it could be checked.** Every level had 0 contaminated sessions [M]
  (`isolation.contamination.sessionsContaminated`). In the saturated levels only the 1–5 sessions that were not
  abandoned could be checked (`sessionsChecked`); abandoned sessions show the expected history mismatches from
  timed-out requests (`problems`). All non-saturated levels checked every session.
- **Shared caches changed some games' moves.** In the completed 25-user levels, up to **5 of 25 sessions (20 %)**
  played a different move from a solo replay at some decision (`isolation.cacheDecisionDifferences.sessionsDiverged`,
  `lt-interactive-w4` and `lt-burst-w7`). Only the first difference per session is counted, because later decisions are
  on different positions; that was at most 5 of 1,228–1,267 compared decisions. The saturated levels compared
  only 17–260 decisions.
- **Saturation came from collisions, not average load.** The saturated "2 workers, 25 together" run kept its workers
  only **27 %** busy on average. The staggered run was 14 % busy [C] (Σ `busyMs` ÷ (wall × workers)).
- [H] **Why the synchronized run failed.** With synchronized starts, the 18 bust games reach 12–13 cards left at about
  the same time. 10 Latest + 8 Experimental games carry about 10 × 3.873 + 8 × 3.751 = 69 s of pre-solving (mean
  3.8 s per game, not per pre-solve) (`decisions.all.ponderMs.sum` ÷ 25). On 2 workers that is a backlog of ≈ 34 s,
  which is longer than the 10 s timeout [C].
- **Not pessimistic for a small host.** The load generator added load on the M1, and on 7 workers it oversubscribed the
  8 cores. But the 2- and 4-worker runs had spare cores, and the M1 core's speed against a cloud vCPU is unknown. So
  the M1 results may be better than a 2- or 4-vCPU host would give.
- **Not measured on any host:** the speed of a real cloud vCPU compared with an M1 core [U].

---

## 2. Assumptions (all labelled [A])

| # | assumption | value used |
|---|---|---|
| A1 | **Engine mix (base)** | 40 % Latest bust / 20 % Experimental bust / 20 % Last Gen bust / 20 % Undo → **4.17 CPU-s per game** on the M1. [C] 0.4×4.456 + 0.2×4.342 + 0.2×6.711 + 0.2×0.865 = 4.166 |
| A1a | Sensitivity: all bust | 50 % Latest / 25 % Experimental / 25 % Last Gen → **4.99 CPU-s** [C] |
| A1b | Sensitivity: Last-Gen-heavy | 20 % Latest / 10 % Experimental / 60 % Last Gen / 10 % Undo → **5.44 CPU-s** [C]; 100 % Last Gen → 6.71 CPU-s |
| A2 | **Cloud CPU speed factor s** (**UNVERIFIED**) | CPU-s on one cloud vCPU = s × CPU-s on one M1 core as profiled (core type not logged; the M1 ran identical work up to about 1.8× faster in later runs, §1.2), so s is approximate. Shown at **s = 1.0, 1.5, 2.5**. Shared vCPUs can also be throttled. Fly.io publishes a 6.25 % baseline per shared vCPU; Hetzner, DigitalOcean and Vultr publish no baseline [P]. |
| A3 | Game length | 52 cards × 2.0 s assumed think time = 104 s. The measured single-user interactive game took 107.9 s (`lt-interactive-w2` `levels[0].wallS`). Use **2 minutes**. |
| A4 | Peak concentration | **40 % of each day's games in one 2-hour peak**, with game starts at random times (Poisson). Upper bound: every customer plays at the same time (one game per account). |
| A5 | Month and year | 30-day month, 12 months per year |
| A6 | Requests per game | 53 (§1.1) |
| A7 | Stored record | 400 B per game (§1.5) |
| A8 | Serverless sizing | Lambda at 1,769 MB (AWS: "the equivalent of one vCPU") [P]. Cloud Run at 1 vCPU / 1 GiB with concurrency 1. Billed duration = engine CPU time (measured CPU ≈ wall). For Cloud Run's "rounded up to the nearest 100 millisecond" [P], the upper bound adds 0.1 s per request. **The serverless costs are therefore lower bounds.** Billed time is wall time per request, and it would also include the session-store read and write (A9), Lambda INIT time on cold starts (billed for ZIP functions on managed runtimes since 1 August 2025 [P]) and Cloud Run instance start and shutdown [P]. None of these were measured. |
| A9 | Serverless session store | One write of ≤ 1 KB and one read per request. Not built and not measured. |

---

## 3. Scenarios

Formulas [C]:
- CPU-h per month = games per month × CPU-s per game × s ÷ 3,600.
- Mean concurrent players in the peak = peak games × 2 min ÷ 120 min.
- Mean peak cores = peak games ÷ 7,200 s × CPU-s per game × s.
- Percentiles are Poisson quantiles of that mean.

| | **S1**: 10 customers × 10 games/day | **S2**: 25 × 20 | **S3**: 50 × 20 |
|---|---|---|---|
| games per day / per month | 100 / 3,000 | 500 / 15,000 | 1,000 / 30,000 |
| engine requests per month (× 53) | 159,000 | 795,000 | 1,590,000 |
| CPU-h per month, base mix, s = 1.0 / 1.5 / 2.5 | 3.5 / 5.2 / 8.7 | 17.4 / 26.0 / 43.4 | 34.7 / 52.1 / 86.8 |
| CPU-h, all-bust mix | 4.2 / 6.2 / 10.4 | 20.8 / 31.2 / 52.0 | 41.6 / 62.4 / 104.0 |
| CPU-h, Last-Gen-heavy mix | 4.5 / 6.8 / 11.3 | 22.7 / 34.0 / 56.6 | 45.3 / 68.0 / 113.3 |
| storage per month / per year (400 B per game) | 1.2 MB / 14.4 MB | 6.0 MB / 72 MB | 12.0 MB / 144 MB |
| games in the 2-hour peak | 40 | 200 | 400 |
| mean concurrent players in the peak | 0.67 | 3.3 | 6.7 |
| 99th / 99.9th percentile concurrent players | 3 / 4 | 8 / 10 | 13 / 16 |
| hard upper bound (every customer at once) | 10 | 25 | 50 |
| mean CPU demand in the peak, base mix, cores at s = 1.0 / 1.5 / 2.5 | 0.02 / 0.03 / 0.06 | 0.12 / 0.17 / 0.29 | 0.23 / 0.35 / 0.58 |

**How to read this:**
- A 2-vCPU server offers 2 × 720 = 1,440 vCPU-hours a month. The worst case above (113.3 CPU-h) is 7.9 % of that [C].
  Even 100 % Last Gen at s = 2.5 (30,000 × 6.711 × 2.5 ÷ 3,600 = 139.8 CPU-h) is 9.7 % [C]. Monthly CPU is not the
  limit.
- The limit is the burst. A bust game can have several multi-second pre-solves; the slowest single ones (4.3–5.4 s
  per engine on the M1) hold one vCPU for that time × s. Pre-solves that arrive together queue behind each other.
- **Measured envelope on the M1** (40/30/30 mix without Last Gen; the main thread and the load generator had spare
  cores, §1.6):

  | workers | players starting together | players with staggered starts |
  |---|---|---|
  | 2 | ≤ 10 OK; 25 fails | 25 OK ¹ |
  | 4 | 25 OK ¹ (slowest answer 7.2 s; about 10.6 s if scaled to the earlier speed [C]) | 25 OK ¹ |

  ¹ Measured in the faster period of the M1 (§1.6); the 2-worker synchronized results came from the slower period.
  Staggered starts were evenly spaced, a best case.

- **Fit by scenario:**
  - **S1** (99.9th percentile 4) and **S2** (10) are inside the 2-worker envelope on the M1.
  - **S3** (99th percentile 13, 99.9th 16) is inside the 2-worker staggered result but not the synchronized one, so
    S3 should run on 4 workers. The staggered result used evenly spaced starts (a best case) in the faster period.
  - Random (Poisson) arrivals, which A4 assumes for the percentiles, were **not measured**; real traffic falls between
    the staggered and the synchronized case.
  - The hard bound of 50 simultaneous players was **not tested**.
  - Capacity with the base mix (20 % Last Gen) on 4 workers is **unverified**.
- **This all assumes s ≈ 1 and that the M1 runs stand in for a 2- or 4-vCPU host.** Neither is established, so the
  envelope must be re-measured on the host before launch (§7.5).

---

## 4. Options compared

### 4.1 Compute

The measured design is one long-lived Node process with `worker_threads`, sessions in memory, and a search memo
shared within each worker.

**Small VPS: Hetzner, DigitalOcean, Vultr**
- **Runtime:** a full Linux VM with full Node [P]. The measured design is **expected** to run unchanged (plain
  JavaScript, no native add-ons), but it was **not run** on Linux, on x86 (CX23, CX33 and CPX are x86), or on any Node
  version other than v26.9.0 on macOS/arm64 [U] (`profile-*.json` → `machine`).
- **Memory and artifacts:**
  - Hetzner CX23 and CAX11: 4 GB. CX33 and CAX21: 8 GB. DigitalOcean and Vultr 2-vCPU plans: 2–4 GB.
  - Measured need: ≤ 390 MiB with 2 workers and ≤ 587 MiB with 4.
- **CPU limits and timeouts:**
  - No request timeout.
  - The vCPUs are **shared**. Hetzner offers "baseline + burst" without publishing the baseline, and its page describes
    the Cost-Optimized plans as for "Low to medium CPU usage". DigitalOcean says full hyper-threads are "not
    guaranteed", and advises dedicated CPU "for production workloads where time is of the essence or variable
    performance is intolerable". Vultr's acceptable-use policy lets it limit "excessive CPU" [P]. This workload is
    low on average but bursty and latency-sensitive.
  - Dedicated-vCPU plans exist in the data and are priced in §5.1 as the fallback.
- **Latency and concurrency:**
  - Server compute and queueing: as measured, multiplied by s. No cold starts, because the server is always on.
  - **Network latency was not measured or included** [U]. CX23 and CX33 are listed only for EU locations (FSN1, NBG1,
    HEL1) [P]. The customers' region is unknown. For a US audience, priced US options in the data include Hetzner
    CPX11 (2 vCPU / 2 GB, $20.49 + IPv4 $0.60) and CPX21 (3 vCPU / 4 GB, $37.49 + $0.60); Vultr lists its 1 GB-and-up
    plans in 31 locations [P].
  - The worker count is fixed. Overload shows up as queueing and timeouts, not as charges.
- **Availability on 2026-10-07** [P]:
  - Hetzner CX23, CX33, CAX11 and CAX21 were marked "not available".
  - Since 2026-06-26, a Hetzner incident has restricted new server creation "for both new customers and some of our
    existing customers".
  - CPX plans were not marked unavailable, but the same incident applies.

**Fly.io**
- **Runtime:** full Node in a Firecracker microVM [P].
- **Shared CPU (shared-cpu-Nx):**
  - Limits: 6.25 % of a core per shared vCPU, an initial burst of 5 s and a maximum burst balance of 500 s [P].
  - Throttling: once the balance runs out, a 4 s pre-solve would take about 64 s [C].
  - S3 needs 400 games × 4.166 s ≈ 1,666 CPU-s in the peak. shared-cpu-1x can supply only 450 s of baseline plus 500 s
    of burst in 2 h [C]. S2's peak (200 × 4.166 ≈ 833 CPU-s) fits only if s ≤ about 1.1 and the burst balance is full
    [C] (950 ÷ 833 = 1.14). A single shared vCPU also means 1 worker, which was not tested.
- **Dedicated CPU:** performance-1x (2 GB) costs $33 and performance-2x (4 GB) $66, with no throttling [P].
- **Extras:** dedicated IPv4 $2/month; volume snapshots, first 10 GB free [P].

**Render**
- **Runtime:** native Node or Docker. Paid instances are long-lived [P].
- **Not usable:** the Free tier spins down after 15 minutes and takes "about one minute" to spin up [P].
- **Plans:** 1 CPU / 2 GB $25; 2 CPU / 4 GB $85; 4 CPU / 8 GB $175 [P].
- **CPU sharing:** not documented [U].

**Railway**
- **Runtime:** long-lived containers with full Node [P].
- **Billing:** for resources actually used. CPU $20 per vCPU-month; RAM $10 per GB-month. Hobby costs $5 and includes
  $5 of usage [P].
- **Unknowns:** CPU throttling is not documented and the vCPU speed is unmeasured [U]. Volume backups and database
  pricing were not checked [U]. Availability was not checked.
- **Abuse:** a runaway client costs about $20 per vCPU-month [C]. With a fixed worker count the CPU charge is bounded
  by the workers: about $40 a month for 2 fully busy workers and $80 for 4 [C], instead of a fixed fee.
- **Fit:** it runs the measured design unchanged, and at these volumes it is the cheapest priced option in the data
  that does so (§5.2). It is **a candidate, not the first choice**: the backups that the VPS prices include were not
  priced here, CPU sharing is undocumented, and abuse raises the bill. It needs the same host run as a VPS (§7.5).

**Cloudflare Containers**
- **Runtime:** full Node, behind a Worker [P].
- **Instances and prices:** basic is 1/4 vCPU [P] (so about a quarter of a full vCPU's CPU time [C]); standard-2 is
  1 vCPU / 6 GiB; standard-3 is 2 vCPU / 8 GiB; standard-4 is 4 vCPU / 12 GiB. CPU $0.000020 per vCPU-s, memory
  $0.0000025 per GiB-s on provisioned memory, plus Workers Paid at $5 [P].
- **Unknowns:** the limits page was not fetched, so the record is marked `verified: false`.
- **Cost if always on:** a standard-3 left running costs about **$51.62/month in memory alone** [C]:
  (8 GiB × 2,592,000 s − 90,000 included) × $0.0000025.
- **If it sleeps:** it is cheap only when it sleeps, and sleeping drops in-memory sessions and adds cold starts.

**AWS Lambda, x86 and arm64**
- **Runtime:** full Node (nodejs22.x/24.x), and `worker_threads` work [P]. But each environment serves **one request
  at a time**. The audit ran Node v26.9.0, which Lambda offers only as a preview "not for production" [P]; the engine
  was not run on Node 22 or 24 [U].
- **Memory:** CPU scales with memory, and 1,769 MB buys one vCPU [P]. The engine needs only 122–198 MiB at peak (one
  engine per process up to all four, §1.4), but you must pay for 1.73 GB to get a full vCPU.
- **Package size:** the limit is 50 MB zipped / 250 MB unzipped, against an 88 KB bundle [P].
- **Timeout:** 900 s [P]. Fine.
- **Cold starts:** each environment has its own cold start and its own 32 MiB memo; INIT time is billed [P].
- **Concurrency:** 1,000 per region by default; new accounts start lower [P].
- **Sessions:** must move to an external store. This is not built [U].
- **Quality risk:** decisions depend on the memo. A fresh environment per card could change moves compared with the
  benchmark and raise CPU per game. Not measured [U].

**Google Cloud Run**
- **Runtime:** any container, so full Node with `worker_threads` [P].
- **Size and timeout:** up to 8 vCPU and 32 GiB per instance. The timeout is 300 s by default, 3,600 s at most [P].
- **Concurrency:** up to 1,000 concurrent requests per instance [P]. CPU-bound work blocks the event loop, so use
  concurrency 1 per vCPU or a worker pool [A].
- **Billing:** request-based, only while requests are processed, rounded up to 100 ms [P].
- **Idle behaviour:** an instance is gone within 15 minutes unless minimum instances are set. One warm 1 vCPU/1 GiB
  minimum instance costs 2,592,000 s × ($0.0000025 + $0.0000025) = **$12.96/month** before the free tier [C].
- **Sessions:** in-memory sessions are lost when an instance stops. Session affinity is not covered by the price
  data [U].

**Vercel Functions**
- **Hobby:** "Hobby teams are restricted to non-commercial personal use only" [P]. **Excluded** for a paid product.
- **Pro:** $20/month, which includes a $20 usage credit. Active CPU $0.128/h (iad1); memory $0.0106 per GB-h;
  $0.60 per million invocations. 2 GB / 1 vCPU by default, 4 GB / 2 vCPU at most; 300 s default duration [P].
  Node 24.x is the newest version offered [P]; the engine was not run on it [U].
- **Concurrency risk:** Fluid compute shares one instance among requests, so a pre-solve blocks the others.
  Whether worker threads add CPU beyond the allotment is unverified [P/U].

**Cloudflare Workers**
- **Runtime:** **not full Node**. `node:worker_threads` and `node:child_process` are stubs. The global scope must start
  within 1 s [P].
- **Memory:** **128 MB per isolate**, which covers the JS heap and WebAssembly [P].
- **Fit:** all four engines need 110.4–112.0 MiB of typed arrays (three 32 MiB memos plus search tables) plus a
  12.0–21.7 MiB JS heap (`footprint.json` → `memory.afterAllLoaded`, `memory.final`): about 122–134 MiB, or
  128–140 MB [C]. That is **at or over** the 128 MB isolate limit before anything else is loaded (whether Cloudflare's
  "MB" means 10^6 or 2^20 bytes was not checked).
- **Unknowns:** one engine per Worker might fit, but it was **not tested** on this runtime [U]. Sessions would need
  Durable Objects, whose pricing was not fetched.
- **CPU:** up to 5 minutes per request (30 s by default) [P].
- **Verdict:** not viable without porting and testing.

### 4.2 Database, history and backups

Need: at most 144 MB per year in S3, before database overhead (§3). Every option below fits. Choose on backups and
simplicity.

| store | free / included | paid | backups / restore | fit |
|---|---|---|---|---|
| **SQLite file on the VPS disk** | the VPS disk (40–80 GB) | – | provider backups: Hetzner 20 % of server price (7 daily slots); DigitalOcean 20 % weekly or 30 % daily; Vultr 20 %. Plus a nightly copy to Cloudflare R2: the free tier covers 10 GB-month and 1M Class A operations a month [P] | **recommended with a VPS** |
| Cloudflare D1 | Free: 500 MB per database (5 GB per account), 100k rows written per day, 7-day Time Travel | Workers Paid $5: 5 GB included, 30-day Time Travel | Time Travel restore "no additional costs" [P] | built for Worker bindings; REST access from an outside server is unverified |
| Turso | Free: 5 GB, 10M rows written per month, 1-day restore; archived after 10 days without activity | Developer $4.99: 9 GB, 10-day restore | included [P] | fits all scenarios on Free |
| Neon | Free: 1 GB per project; scales to zero after 5 min (cold starts); 6-hour restore | Launch: $0.106 per CU-hour plus $0.35 per GB-month; 7-day restore at $0.20/GB-month | [P] | compute is billed while connected |
| Supabase | Free: 500 MB; paused after 1 week inactive; **no backups** | Pro $25: daily backups kept 7 days; point-in-time restore +$100/month, which also requires the Small compute add-on (~$15/month) | [P] | Free is for development only |
| DynamoDB on-demand | 25 GB of storage free | $0.625 per million write units (1 KB each); $0.125 per million read units | point-in-time restore $0.20 per GB-month [P] | pairs with Lambda |
| Managed Postgres | – | DigitalOcean $15.00–15.15 (1 GiB, 7-day restore; backup price not stated); Render $6 (256 MB, 1 GB, 3-day restore on Hobby); Fly from $38 | [P] | costs more than the compute at these volumes |

**Backup need** [A] (the owner has not stated one; these are suggested targets):
- **What to back up:** game history (the compact records). Once built, also accounts and entitlements. Engine files
  and models come from the repository revision and need no data backup.
- **Acceptable loss:** at most 24 hours of game history. Hetzner backups are daily (7 slots) [P]. DigitalOcean's 20 %
  option is weekly (daily costs 30 %) [P], so on DigitalOcean the nightly off-site copy is what keeps the loss under
  24 hours.
- **Consistent copy:** copy a live SQLite file with SQLite's online backup or `VACUUM INTO`, not a plain file copy
  during writes. Test a restore once before launch. None of this was built or tested.

### 4.3 Usage charges and abuse exposure

**What a bot can force.**
- A scripted client can play game after game with no think time.
- Each bust game forces 4.3–6.7 CPU-s on average, times s [M]. The largest of the 25 profiled games per engine took
  14.7 CPU-s (Last Gen), including 13.9 s of pre-solving spread over several decisions of up to 5.4 s each [M].
- 14.7 s is a sample maximum, not a bound. The 1,000-deck benchmark had per-game wall maxima of 21.4–33.3 s under
  contention (§1.2). A scripted client also chooses which cards to send; the worst case for adversarial card sequences
  was not measured [U]. The engine's limits are node budgets (40,000 newly expanded states per decision, 2,000,000 per
  pre-solve; `server/README.md`), not time limits.
- Server-side sessions only limit probing to card sequences the client chooses, and they do not limit volume. In Undo
  mode a client can press Undo and send any rank still in the deck, collecting the engine's move for every rank, and
  it can open many sessions (`report/06-privacy-access.md` §3, §7). The earlier wording here, "server-side sessions
  stop arbitrary position probing" (from `PRIVACY_AND_API.md` §3), is superseded.

**Serverless: the cost grows with the abuse.** One client playing nonstop keeps one vCPU busy for the whole month:
2,592,000 vCPU-s [C]. The cost of that one "lane", before free tiers [C]:

| platform | cost per nonstop lane per month |
|---|---|
| Cloudflare Workers | $51.84 (CPU only) |
| Lambda arm64 | $59.70 |
| Cloud Run | $68.69 (CPU + 1 GiB) |
| Lambda x86 | $74.63 |
| Vercel Pro | $107.42 (CPU + 2 GB) |

- Lambda allows 1,000 concurrent environments by default [P]. Without caps, the exposure is that quota × about $60 per
  month.

**VPS: the cost is fixed, but the service suffers.** Abuse fills the workers instead of the bill. On the M1 with
2 workers, 10 clients with no think time raised the maximum card latency to 6.4 s without timeouts; 25 caused 24
timeouts [M] (`lt-burst-w2.json`). A test mixing abusive clients with interactive players was not run [U]. Burst
cadence (no think time) was tested only on 2 and 7 workers, and the mix with Last Gen (`lt-mix3-*`) and the fallback
arm only on 2 workers: **4-worker behaviour under abuse is unmeasured** [U]. §7.5 step 2 covers it on the host.

**Controls needed on either platform.** These are recommendations; none are built.
- One active game per account.
- A daily game quota, e.g. 30 games per account [A]. That limits one account to roughly 30 × 30 × 14.67 s ≈ 13,200
  CPU-s per month, about $0.30 on Lambda arm64 at s = 1 [C], using the largest of 25 sampled games. The true per-game
  maximum, including adversarial card choices, was not measured.
- A queue limit and a server-side compute deadline (§7.3). Today a timed-out client's search keeps running on its
  worker.
- A minimum interval between card requests.
- Refuse cards that do not match the session's remaining deck.
- After an Undo, accept only the card returned to the hand (anti-probing; `report/06-privacy-access.md` §3).
- Limit and log input corrections (each correction is another probe at the same position).
- Per-IP and per-account rate limits.
- On serverless: hard caps (Lambda reserved concurrency, Cloud Run maximum instances) and billing alerts. Vercel's
  default spend notification is at $200 [P].

---

## 5. Monthly cost per scenario

All figures are USD per month, excluding VAT. Arithmetic is shown; prices are [P], read 2026-10-07.

**Included:** server, IPv4 where it is priced separately, backups, and the database.

**Excluded** (not priced in the data, or out of scope): data transfer beyond the included allowances (response size
not measured), logs and monitoring, domain/TLS/email, payment fees, membership and auth (§7.6), VAT, and staff time.

### 5.1 Formulas

**A. VPS, 2 vCPU – Hetzner CX23** (2 vCPU / 4 GB, EU; marked "not available" on 2026-10-07)
- Server $6.49 + IPv4 $0.60 + backups 20 % × $6.49 = $1.30 → **$8.39**.
- Database: SQLite on the server disk, $0.
- Off-site copy to R2: $0 if only the last 30 nightly copies are kept (≤ 30 × 144 MB ≈ 4.3 GB at S3 after a year,
  against a 10 GB-month free tier) [C, A]. Keeping every nightly copy for a year would reach about 26 GB [C]
  (Σ of 144 MB × d ÷ 365 over 365 nights), over the free tier.
- Arm alternative CAX11: $6.99 + $0.60 + $1.40 = **$8.99** (also marked not available).

**A′. Other 2-vCPU plans** (not marked unavailable in the data; availability was checked only for Hetzner)
- Vultr Regular Performance, 2 vCPU / 2 GB: $15 + 20 % backups ($3) = **$18.00**, the cheapest priced. Its IPv4
  price was not found [U], and it uses previous-generation Intel. With 2 vCPU / 4 GB: $20 + $4 = $24.00.
- DigitalOcean Basic Regular, 2 vCPU / 2 GiB: $18 + weekly backups 20 % ($3.60) = **$21.60**, with IPv4 included.
  With 2 vCPU / 4 GiB: $24 + $4.80 = $28.80.
- Hetzner CPX22 (EU), 2 vCPU / 4 GB: $22.99 + $0.60 + $4.60 = **$28.19**. Hetzner CPX11 (US), 2 vCPU / 2 GB:
  $20.49 + $0.60 + $4.10 = **$25.19**. The Hetzner incident restricting new servers applies to these too.

**B. VPS, 4 vCPU – Hetzner CX33** (4 vCPU / 8 GB; marked "not available")
- $9.99 + $0.60 + 20 % × $9.99 ($2.00) = **$12.59**.
- Arm alternative CAX21: $12.49 + $0.60 + $2.50 = **$15.59**.
- **No 4-vCPU shared plan from DigitalOcean or Vultr is in the price data** (not priced).
- Priced alternatives: Hetzner CPX21 (US, 3 vCPU / 4 GB) $37.49 + $0.60 + $7.50 = $45.59; Render 4 CPU / 8 GB $175.
  CPX21 is a Hetzner plan under the same restriction on new servers (§4.1), and 3 workers were never load-tested.
  Render's CPU sharing is not documented [U]. **So for S3 without Hetzner, no tested and orderable 4-vCPU option is
  in the data.**

**B′. Dedicated-vCPU fallback** (the §7.5 no-go path; prices [P], backups as noted)
- DigitalOcean CPU-Optimized, 2 dedicated vCPU / 4 GiB: $42.00 + weekly backups 20 % ($8.40) = **$50.40**.
- Hetzner CCX13, 2 dedicated vCPU / 8 GB (EU): **$51.09** including IPv4, before backups.
- Fly.io performance-2x (4 GB): **$66** with no throttling [P]; performance-1x (1 vCPU, 2 GB) is $33.
- Vultr's cheapest dedicated plan in the data has only 1 vCPU ($28), so it does not give 2 workers.

**C. AWS Lambda arm64** (1,769 MB = 1.7275 GB) **+ DynamoDB on-demand**
- Compute = max(0, games × CPU-s × s × 1.7275 − 400,000 free GB-s) × $0.0000133334 + max(0, requests − 1M free)
  × $0.20/M. The free tier is shared with x86.
- Database = games × $0.625/M (one record write) + requests × ($0.625 + $0.125)/M (session state, A9) + point-in-time
  restore at $0.20 per GB-month on ≤ 0.144 GB (≤ $0.03).
- Function URLs: "no additional charges for the URL endpoint itself" [P].

**D. Google Cloud Run** (us-central1, request-based billing, 1 vCPU / 1 GiB, concurrency 1) **+ Turso Free**
- Billed seconds (upper bound) = games × (CPU-s × s + 53 × 0.1 s rounding).
- CPU = max(0, billed − 180,000) × $0.000024.
- Memory = max(0, billed × 1 GiB − 360,000) × $0.0000025.
- Requests = max(0, requests − 2M) × $0.40/M.
- Lower bound: the same formulas without the rounding term.
- Turso Free covers S3: 1.59M session writes + 30,000 record writes < 10M rows per month. The Developer plan
  (10-day restore) adds $4.99.

### 5.2 Results (base mix; [C])

| option | S1 | S2 | S3 | supported by the measurements? |
|---|---|---|---|---|
| **A. Hetzner CX23, 2 vCPU** (if orderable) | **$8.39** | **$8.39** | $8.39 (at the margin, §3) | partly, for S1–S2: the M1's 2-worker envelope, which had spare cores and no Last Gen; needs s ≈ 1 and the host run (§7.5) |
| A′. Vultr 2 vCPU / 2 GB, or DigitalOcean 2 vCPU / 2 GiB | $18.00 or $21.60 | same | same | as A |
| **B. Hetzner CX33, 4 vCPU** (if orderable) | $12.59 | $12.59 | **$12.59** | partly: the M1's 4-worker envelope (25 together), with spare cores and no Last Gen, measured in a faster period of the M1 (§1.6); needs the host run |
| C. Lambda arm64 + DynamoDB, s = 1.0 / 1.5 / 2.5 (lower bound, A8) | $0.12 / $0.12 / $0.12 | $0.62 / $0.62 / $0.62 | $1.36 / $1.36 / $3.22 | **no**: architecture not built or measured |
| D. Cloud Run + Turso Free, s = 1.0 / 1.5 / 2.5 (upper bound for rounding; lower bound otherwise, A8) | $0 / $0 / $0 | $0 / $0 / $1.34 | $2.50 / $4.00 / $7.27 | **no**: as C |

**Workings for C** [C]:

| scenario | GB-s at s = 1.0 / 1.5 / 2.5 | compute | database |
|---|---|---|---|
| S1 | 21,590 / 32,385 / 53,976 | $0 (inside the 400,000 free GB-s) | $0.12 |
| S2 | 107,951 / 161,927 / 269,879 | $0 | $0.61 + $0.01 |
| S3 | 215,903 / 323,854 / 539,757 | $0.12 / $0.12 / $1.98 (all include $0.12 for 0.59M requests beyond 1M) | $1.21 + $0.03 |

- Last-Gen-heavy mix at s = 2.5, S3: compute $4.18 (x86: $5.20).

**Workings for D** [C]:
- Billed vCPU-s:
  - S1: 28,398 / 34,647 / 47,145
  - S2: 141,990 / 173,235 / 235,725
  - S3: 283,980 / 346,470 / 471,450
- S3 without the rounding term (lower bound): $0.00 / $0.18 / $3.18.
- Last-Gen-heavy mix at s = 2.5, S3: $9.80.

**For reference** (Vercel and Cloudflare Workers: not recommended, §4; Railway: a candidate, §4.1, §7.1) [C]. Ranges
run from S1 at s = 1.0 to S3 at s = 2.5; base mix first, then the S3 upper end with the Last-Gen-heavy mix:
- Vercel Pro: **$20.00 flat** in every scenario. Usage runs $0.61–$13.90 (Last-Gen-heavy: $17.86), inside the $20
  credit. S3 base: 86.79 CPU-h × $0.128 + 2 GB × 86.79 h × $0.0106 + 1.59M × $0.60/M = $13.90.
- Railway Hobby: **$5.00–$8.57** (Last-Gen-heavy: $9.30), assuming RAM is billed at the measured peaks: ≈ 0.4 GB with
  2 workers (S1–S2; 390 MiB) and ≈ 0.62 GB with 4 workers (S3; 587 MiB = 0.6154 GB). The $5 plan fee includes $5 of
  usage, so the bill is the larger of $5 and the usage.
  - S1–S2: $5.00–$5.21 (S2 at s = 2.5: 156,225 vCPU-s × $0.00000772 + 0.4 GB × $10 = $1.21 + $4.00 = $5.21).
  - S3 base: $7.12 at s = 1.0 (124,980 vCPU-s × $0.00000772 + 0.6154 GB × $10 = $0.965 + $6.154) and $8.57 at
    s = 2.5 (312,450 vCPU-s: $2.412 + $6.154). Last-Gen-heavy at s = 2.5: 407,888 vCPU-s: $3.149 + $6.154 = $9.30.
  - Peak RSS overstates average use, so these are upper figures for RAM. Backups are not included (not checked).
- Cloudflare Workers, if the engine could run there: **$5.00–$10.65** (Last-Gen-heavy: $12.56).
  S3 base: $5 + (312.45M − 30M CPU-ms) × $0.02/M = $10.65.

---

## 6. What is confirmed and what is not

- **Confirmed [M]:**
  - Engine calls per game.
  - CPU per game and per decision on one M1 core (25 games per engine).
  - The pre-solve share.
  - Memory per process and per server (RSS on the M1, possibly low under memory pressure, §1.4).
  - Bust record sizes (the replay lines).
  - Load-test outcomes on the M1 with the load generator on the same machine (mix without Last Gen except the 2-worker
    `lt-mix3-*` runs).
  - Session isolation: 0 contaminated sessions in every level; in the saturated levels only the 1–5 completed sessions
    could be checked.
  - Tier rejection: 3 probes per level, all 403.
- **Computed, not measured [C]:**
  - The Undo compact record size: no compact Undo format exists in the code (§1.5).
- **Assumed [A]:**
  - Engine mix and think time.
  - Peak concentration and game length.
  - Session-store traffic on serverless.
  - The 400 B planning record.
  - The backup targets in §4.2.
- **Unverified [U]:**
  - The cloud vCPU speed factor and shared-CPU throttling on any host, including throttling after sustained load.
  - Running on Linux, on x86, or on Node 22/24.
  - Whether the M1's 2- and 4-worker results hold on a 2- or 4-vCPU host, where the main thread and the OS share the
    workers' vCPUs.
  - The M1 itself: machine speed drifted by up to about 1.8× between runs (§1.2, §1.6). The profiles, the 2-worker
    synchronized runs and the 4-worker or staggered runs came from different speed periods, so the 2- vs 4-worker
    comparison must be re-run back to back on the host. Which core type ran the profiles was not logged.
  - Random (Poisson) arrivals: the staggered runs used even spacing, a best case; real traffic falls between staggered
    and synchronized.
  - 4 workers under burst cadence (no think time), with Last Gen in the mix (`lt-mix3-*`) or with the fallback arm:
    burst ran only on 2 and 7 workers, mix3 and the fallback arm only on 2. 4-worker behaviour under abuse is
    unmeasured.
  - Behaviour above 25 concurrent players or with 1 worker.
  - The true worst-case CPU per game, including adversarial card sequences.
  - Network latency to players.
  - Serverless cold starts, memo behaviour and decision equality; billed time beyond engine CPU.
  - Hetzner availability, and the availability of every other provider (not checked).
  - Vultr's IPv4 price.
  - Cloudflare Containers limits.
  - SQLite storage, admission caps, queue limits and session expiry (not built).

---

## 7. Recommendation

### 7.1 Choice

**Run the measured design on one always-on VPS**, subject to the host run in §7.5. The cheapest option the
measurements support:
- **S1 and S2: 2 vCPU with ≥ 2 GB.**
  - Hetzner CX23: **$8.39/month** with IPv4 and backups, if it can be ordered (EU locations only in the data).
  - Otherwise Vultr Regular Performance 2 vCPU / 2 GB at **$18.00/month** with backups (IPv4 price not found;
    previous-generation Intel), or DigitalOcean Basic 2 vCPU / 2 GiB at **$21.60/month** with weekly backups and
    IPv4 included.
- **S3: 4 vCPU.** Hetzner CX33: **$12.59/month** (EU locations only in the data). If Hetzner cannot be ordered, no
  tested and orderable fixed-price 4-vCPU option is in the data (§5.1 B).
- **Usage-billed candidate: Railway**, about $5.00–$5.21/month for S1–S2 (2 workers) and $7.12–$8.57 for S3
  (4 workers) [C] (§5.2). It runs the measured design unchanged and is cheaper than every VPS above (before backups),
  but it is not the first choice: volume backups and database pricing were not checked, CPU sharing is undocumented,
  and usage billing lets abuse raise the bill (about $20 per fully busy vCPU-month) (§4.1). If chosen, it needs the
  same host run (§7.5).
- **Consider starting on 4 vCPU anyway.** CX33 costs only $4.20 more than CX23. On the M1, 4 workers passed 25 players
  starting together, but that run was in a faster period of the machine; at the earlier speed its slowest answer
  could have been about 10.6 s, over the timeout [C] (§1.6). **CX33 itself was not tested** (no cloud host was).
  3 workers were never load-tested.
- **Precondition, not a confirmation:** the M1's 2- and 4-worker runs had spare cores for the main thread and the load
  generator, they had no Last Gen games, and the passing 4-worker and staggered runs fell in a faster period of the
  machine (§1.6). The 2-vCPU recommendation stands only if the §7.5 host run, with the load
  generator on the host and W = vCPUs, passes.
- **Where the players are matters.** Network latency was not measured. For a US audience, use a US location (§4.1).

**Why not the $4–7 one-vCPU plans?**
- One worker means every multi-second pre-solve (the single slowest took 4.3–5.4 s per engine on the M1) blocks all
  other players.
- One worker was not measured.
- Two workers already saturated with 25 synchronized players.
- A $5–6 host is not viable just because it is cheap.

**Why not serverless now?**
- §4.1: it is a different architecture that was not built or measured. Sessions and memos are split across
  environments, decision equality is unverified, and cold starts were not measured.
- §4.3: abuse cost is open-ended.
- It can be a later, separately measured experiment.

### 7.2 Capacity limits of the recommended setup

Measured on the M1 with the 40/30/30 mix (no Last Gen) and spare cores for the main thread and the load generator.
Until the host run (§7.5) gives the real figures, assume the host does worse.

| setup | players starting together | staggered players |
|---|---|---|
| **2 workers** | ≤ 10 (p99 5.2 s, max 7.6 s); **25 fails** | **≤ 25** (p99 2.0 s, max 2.6 s) ¹ |
| **4 workers** | 25 (p99 3.9 s, max 7.2 s) ¹; at the earlier speed the max could be about 10.6 s, over the timeout [C] | 25 (p99 1.9 s) ¹ |

¹ Measured in the faster period of the M1; the 2-worker synchronized runs came from the slower one (§1.6;
`report/05-server-concurrency.md` §5). "Staggered" = starts evenly spaced 4.4 s apart at 25 users, a best case.

- **Not tested:** more than 25 concurrent players, 1 worker, any cloud host, random (Poisson) arrivals. Real traffic
  falls between the staggered and the synchronized columns; a scheduled event behaves like the synchronized one.
- **If s = 2.5**, the slowest single decision would take 4,321 ms × 2.5 = **10.8 s** (Latest) to 5,361 ms × 2.5 =
  **13.4 s** (Last Gen), even with no other load [C]. These are 25-game profile maxima. Curated stress positions had
  single pre-solves of up to 7.16 s (Latest) and 8.77 s (Last Gen's HEAD copy) on a loaded machine, and the slowest
  benchmark decision was 8,912.6 ms under 7-thread load (`stress/STRESS.md` line 78; `BENCHMARK_SUMMARY.json`
  `maxSingleDecisionMs`). On that loaded M1 the 8.77 s pre-solve alone took 88 % of the 10 s timeout [C]. Its time
  on an idle M1 or a cloud vCPU was not measured [U]; §7.5 step 5 runs these stress positions on the host.
- **The profile maxima may be on the high side.** The profiles ran in the slower period of the M1 (§1.2), so the
  10.8–13.4 s figures above are rough.
- **Answering before the pre-solve is not an easy fix.** It would cut the visible wait for that card: the slowest
  decision without the pre-solve took 129–143 ms on the M1. But the next card arrives about 2 s later (assumed), before
  a multi-second pre-solve (up to 4.3–5.4 s per engine on the M1) can finish. The next answer then either waits, or
  runs without the full pre-solve and may pick different moves (`server/README.md`). This is not built and not
  measured.
- **Timers make latency matter.** The repo notes the real 52 Card Bust is timed at 3 minutes (not implemented; its
  effect on the score is unknown). The Undo time model charges 2.0 s per card (ASSUMED).
- **In 52 Card Undo, engine waits can cost points.** The transcribed rules give 10 points for every second left on a
  180 s clock (`report/03-validation-hidden-info.md`, Timer row). If the real game's clock runs while the player waits
  for the engine, each second of wait lowers the time award by 10 points [A]. The app itself keeps no clock today.

### 7.3 Starting configuration

These are recommended starting values, not measured optima. Only the process settings exist in the prototype. Items
marked **(not built)** do not exist yet, and their effect on capacity and memory was not measured.

- **Process (measured configuration):**
  - One Node process: `--workers` = number of vCPUs, `--dispatch shared`, all engines preloaded, sessions in memory.
  - `--blitz-audit off` for production (`server/README.md`). The measurements used `on`, which does more work.
- **Admission (not built):**
  - At most **10 active games on 2 workers** and **25 on 4 workers**, or the levels the host run passed (§7.5).
  - Refuse new games beyond that with "busy, try again". Never drop a game in progress.
  - **Queue limit:** above about 4 × workers pending engine requests, answer "busy, retry" instead of queueing; the
    client re-sends the same card, so the game is not lost [A]. Today the server only records the longest queue
    (`queueMax`); it has no limit.
  - **Server-side compute deadline:** stop or discard a search whose client has given up. Today a search runs to the
    end after its client times out, and keeps its worker busy. How to cancel a search (for example by restarting the
    worker, which loses its memo) was not designed or measured.
  - **Alerts [A]:** p95 card latency above 1 s over a peak hour (at the caps on the M1, p95 was 0.40–0.41 s), or
    queue waits above 2 s becoming common. Do not alert on a single slow answer: at these caps single answers already
    reached 7.2–7.6 s on the M1.
- **Per account (not built):**
  - **1 active game**.
  - **≤ 30 games per day** [A].
  - A minimum interval between cards; set it from real logs.
  - Sessions expire after a period of inactivity. Today sessions are kept in a map with no expiry.
- **Undo:** one Undo per card. The prototype already refuses a second Undo in a row.
- **Tiers:**
  - Check the tier on the server for every request; the prototype returns 403.
  - Keep "Experimental with Latest fallback" **off** at launch, or enable it only after its own host test. It saturated
    at 10 burst users on 2 workers, and an abandoned Experimental search keeps its worker busy.
- **Storage and backups (not built; the prototype has no persistence of any kind):**
  - SQLite on the server disk for game history.
  - Store the compact record only (§1.5), with `engineId` and `rulesVersion`.
  - Keep provider backups on, plus a nightly consistent SQLite copy to R2, to meet the ≤ 24-hour loss target in §4.2.

### 7.4 When to scale up

- **2 → 4 vCPU** when any of these happens:
  - peak-hour active games regularly exceed 8 (80 % of the cap);
  - the latency alert in §7.3 fires in normal play (not a single slow answer);
  - "busy" refusals appear.
- **Beyond 4 vCPU or 25 concurrent games: not measured.** Re-run the harness at the next size before relying on it.
  That could be 8 vCPU, or a second server with each player pinned to one server.
- **Memory is not the trigger.** 4 workers used at most 587 MiB (about 0.6 GB), against 8 GB on CX33.

### 7.5 Verification on the chosen host (before launch)

Use the audit's harness (`product-audit/server/`; commands from `server/README.md`). Set W to the host's vCPU count.
The load generator runs on the host, as it must: on a real server the main thread and the OS share the workers'
vCPUs. **This run is a precondition for the recommendation in §7.1**, and it is the first run of the engine on Linux,
on x86 (for CX/CPX plans) and on the host's Node version.

**Preparation:**
- Check out the repository at the audited revision (engine files byte-identical to a15df05, `ENGINE_MANIFEST.json`).
- **`product-audit/` is not committed** (`git status` shows it untracked). Commit it first, or copy
  `product-audit/server/`, `product-audit/decks/`, `product-audit/replays/smoke/`, `product-audit/stress/` (step 5)
  and `product-audit/tsconfig.json` to the host. The audit package `engine-audit-2026-10-07.zip` (built by
  `product-audit/scripts/package.sh`, `COMMANDS.md` §12) contains these folders and files.
  **The replays are needed:** `server/profile.ts` compares its decisions with the benchmark only if
  `product-audit/replays/smoke/*` exists (`existsSync`, lines 132–134). Without
  them the result only says `replayCheck: {skipped: true}`, and the first run on Linux, x86 or another Node version
  would skip the decision-equality check.
- Install Node (the audit used v26.9.0; record the version used on the host) and run `npm ci`. The audit's lockfile
  is the repository's `package-lock.json` (sha256 `d1198ea5…`, `ENGINE_MANIFEST.json` → `environment`); the package
  also contains a copy, `product-audit/package-lock.json.copy`.
- Run nothing else on the host. Everything binds to 127.0.0.1.

```sh
W=2   # = vCPUs
R=product-audit/server/results
# 1. Speed factor (single thread). On the M1 this step took 7 minutes.
npx tsx product-audit/server/profile.ts --mode bust --engine optimal --games 25 --decks product-audit/decks/bust-smoke-25.json --out $R/host-profile-bust-latest.json
npx tsx product-audit/server/profile.ts --mode bust --engine 'optimal@m=maze-lin-v1c' --games 25 --decks product-audit/decks/bust-smoke-25.json --out $R/host-profile-bust-experimental.json
npx tsx product-audit/server/profile.ts --mode bust --engine optimal6 --games 25 --decks product-audit/decks/bust-smoke-25.json --out $R/host-profile-bust-lastgen.json
npx tsx product-audit/server/profile.ts --mode undo --engine blitz --games 25 --decks product-audit/decks/undo-smoke-25.json --out $R/host-profile-undo-latest.json
npx tsx product-audit/server/footprint.ts --games 1 --out $R/host-footprint.json
# 2. Capacity, with the base mix of §2 (includes Last Gen; the M1 runs used a mix without it).
MIX='bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.2,bust/optimal6:0.2,undo/blitz:0.2'
npx tsx product-audit/server/loadtest.ts --users 1,5,10,25 --cadence interactive --workers $W --games-per-user 1 --mix "$MIX" --timeout-ms 10000 --ref-concurrency 2 --name host-interactive-w$W
npx tsx product-audit/server/loadtest.ts --users 10,25 --cadence interactive --ramp-ms 110000 --workers $W --games-per-user 1 --mix "$MIX" --timeout-ms 10000 --ref-concurrency 2 --name host-ramp-w$W
npx tsx product-audit/server/loadtest.ts --users 1,5,10,25 --cadence burst --workers $W --games-per-user 1 --mix "$MIX" --timeout-ms 10000 --ref-concurrency 2 --name host-burst-w$W
# 3. Sustained load (all workers busy for about 30 minutes; checks for throttling after a burst allowance runs out).
npx tsx product-audit/server/loadtest.ts --users $W --cadence burst --workers $W --games-per-user 450 --mix "$MIX" --timeout-ms 10000 --reference off --name host-sustained-w$W
# 4. Repeat the Latest profile straight after step 3.
npx tsx product-audit/server/profile.ts --mode bust --engine optimal --games 25 --decks product-audit/decks/bust-smoke-25.json --out $R/host-profile-bust-latest-after.json
# 5. Curated stress positions, including the slow L11-low / L12-low pre-solves (writes to $R, not over the audit's files).
npx tsx product-audit/stress/runStress.ts --out $R/host-stress-results.json --md $R/host-STRESS.md
```

- **Undo setting.** These commands use `--blitz-audit on`, the default of `profile.ts` and `loadtest.ts` (line 44 and
  line 62), as on the M1 and in the smoke replays. Production uses `off`, which does less Undo work
  (`server/README.md`), so the host run is conservative for Undo.
- **Step 5** is the runner's full mode with its `--out` and `--md` options (`stress/runStress.ts` lines 1157–1158). Its
  M1 run used 31.3 CPU-s (`stress/STRESS.md` header). Not yet run anywhere but the M1.
- **On a 4-vCPU host, also run step 2's synchronized command with `W=2`** straight after the `W=4` run. On the M1 the
  2- and 4-worker runs fell in periods of different machine speed (§1.6), so their comparison is not clean.

- **Time.** Steps 1–2 took about 25 minutes on the M1 with the lighter mix [M] (`runAll.out`: profiles and footprint
  7.3 min, `lt-interactive-w2` 8.6 min, `lt-burst-w2` 2.1 min; `lt-interactive-ramp-w2` levels 6.9 min). With Last Gen
  in the mix and on a slower host they take longer. Step 3 is sized at 450 games × 4.166 CPU-s ≈ 31 minutes per
  worker at s = 1 [C]; step 4 took about 2 minutes on the M1 (`runAll.out`: 114 s). Budget **about 1.5 hours**.
- The harness's stop rule protects the host: it stops at p95 > 10 s, errors > 1 %, or RSS > 75 % of RAM.

**How to read the results** (suggested go/no-go [A]):
1. **Speed factor from CPU and wall time.** For each engine, s_cpu = the host's mean `perGame[].cpuMs` ÷ the M1 mean
   CPU, and s_wall = the host's mean `perGame[].wallMs` ÷ the M1 mean wall. Use the larger as s. CPU time alone can
   look fine while steal or throttling adds wall time. On the M1, wall ≈ CPU per game (wall ÷ CPU 0.989–1.003 [C];
   §1.2 gives the same as CPU ÷ wall, 0.997–1.011).
   **s is approximate.** The M1 means below come from the slower period of a machine whose speed varied by up to
   about 1.8× (§1.2), on a core type that was not logged. Against the M1's faster runs a host could look up to about
   1.8× worse than s says. Use s to screen hosts; the caps and the go decision rest on the host's own load tests
   (item 3).

   | engine | M1 mean CPU s per game | M1 mean wall s per game [C] |
   |---|---|---|
   | Latest | 4.456 | 4.470 |
   | Experimental | 4.342 | 4.347 |
   | Last Gen | 6.711 | 6.721 |
   | Undo | 0.865 | 0.855 |

2. **Sustained load.** Compare s_wall for Latest from step 4 with step 1. If it is clearly higher, the host throttles
   after sustained load; treat that as no-go. One run cannot rule out throttling that starts later or depends on
   neighbours.
3. **Caps come from the host's own synchronized results, not from s. This is the deciding rule.** On the M1 at s = 1
   the capped setups already reached 7.2–7.6 s for a single answer, against the 10 s timeout. If latency scaled linearly with s (an assumption;
   queueing can be worse), s = 1.5 would push both past 10 s [C] (7,560 × 1.5 = 11,340 ms; 7,166 × 1.5 = 10,749 ms).
   Set the active-game cap to the largest "together" level that had 0 timeouts and a maximum under 10 s on the host.
4. **Go** if s ≤ 1.3 (10,000 ÷ 7,560 = 1.32 [C]) **and** the staggered 25-user level has 0 timeouts **and**
   `isolation.contamination.sessionsContaminated` is 0 **and** peak RSS is under 50 % of RAM **and** there is no
   sustained throttling (item 2) **and** every host profile's `replayCheck` rows (decks 0–3, the only comparable
   games) are all `equal` (not `skipped`) **and** no warm stress pre-solve plus its decision (step 5,
   L11-low / L12-low) reaches 10 s. Launch with the caps from item 3.
5. **1.3 < s ≤ 2, or s ≤ 1.3 with 0 timeouts at 10 staggered users but timeouts at 25:** launch only if the other
   checks in item 4 pass, with the caps the host's own synchronized test passed, and preferably on 4 vCPU.
   Re-measure after launch.
6. **No-go** if there is any timeout at 10 staggered users, or s > 2, or sustained throttling. Move to more or
   dedicated vCPUs (§5.1 B′), or build answer-then-pre-solve and test it. Then re-run this section.
7. These results are not pessimistic by default. The host run is the first one where the server's main thread, the
   OS and the load generator share the workers' vCPUs.

### 7.6 Not built and not priced

- **Not built:** membership, login (identity provider), billing webhooks, entitlements and per-account quotas
  (`PRIVACY_AND_API.md` §4). Their running cost is **not included** above.
- **Not priced either:** domain, TLS, email, monitoring, payment fees and VAT.
- **Required before launch:** a production browser build without the engines, as noted in `PRIVACY_AND_API.md`.
  Otherwise no server tier can be enforced.

---

## 8. Sources (all read 2026-10-07; via `hosting-prices-raw.json`)

- **AWS Lambda:**
  - https://aws.amazon.com/lambda/pricing/
  - https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSLambda/current/us-east-1/index.json (Arm prices;
    publicationDate 2026-10-01)
  - https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
  - https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html
  - https://docs.aws.amazon.com/lambda/latest/dg/furls-http-invoke-decision.html
  - https://aws.amazon.com/blogs/compute/aws-lambda-standardizes-billing-for-init-phase/
- **Google Cloud Run:**
  - https://cloud.google.com/run/pricing
  - https://docs.cloud.google.com/run/quotas
  - https://docs.cloud.google.com/run/docs/configuring/services/memory-limits
  - https://docs.cloud.google.com/run/docs/configuring/request-timeout
  - https://docs.cloud.google.com/run/docs/configuring/min-instances
  - https://docs.cloud.google.com/run/docs/configuring/billing-settings
- **Vercel:**
  - https://vercel.com/docs/functions/usage-and-pricing
  - https://vercel.com/docs/functions/limitations
  - https://vercel.com/docs/limits/fair-use-guidelines
  - https://vercel.com/docs/plans/hobby
  - https://vercel.com/docs/plans/pro-plan
  - https://vercel.com/pricing
  - https://vercel.com/docs/functions/runtimes/node-js/node-js-versions
- **Cloudflare:**
  - https://developers.cloudflare.com/workers/platform/pricing/
  - https://developers.cloudflare.com/workers/platform/limits/
  - https://developers.cloudflare.com/workers/runtime-apis/nodejs/
  - https://developers.cloudflare.com/workers/configuration/compatibility-flags/
  - https://developers.cloudflare.com/containers/pricing/
  - https://developers.cloudflare.com/d1/platform/pricing/
  - https://developers.cloudflare.com/d1/platform/limits/
  - https://developers.cloudflare.com/d1/reference/time-travel/
  - https://developers.cloudflare.com/r2/pricing/
  - https://developers.cloudflare.com/r2/platform/limits/
- **Hetzner:**
  - https://www.hetzner.com/cloud/cost-optimized/
  - https://www.hetzner.com/cloud/regular-performance/
  - https://www.hetzner.com/cloud/general-purpose/
  - https://website-price-api.hetzner.com/api/v1/products/CLOUD_132 (and the related product ids)
  - https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/
  - https://docs.hetzner.com/cloud/billing/faq/
  - https://docs.hetzner.com/cloud/servers/overview/
  - https://docs.hetzner.com/cloud/servers/faq/
  - https://status.hetzner.com/incident/0a75c7ae-3377-41dc-aabe-601063724d24
- **DigitalOcean:**
  - https://www.digitalocean.com/pricing/droplets
  - https://docs.digitalocean.com/products/droplets/details/pricing/
  - https://docs.digitalocean.com/products/backups/details/pricing/
  - https://docs.digitalocean.com/products/droplets/concepts/choosing-a-plan/
  - https://www.digitalocean.com/pricing/managed-databases
  - https://docs.digitalocean.com/products/databases/postgresql/details/pricing/
  - https://docs.digitalocean.com/products/databases/postgresql/details/features/
  - https://docs.digitalocean.com/products/databases/postgresql/details/limits/
  - https://docs.digitalocean.com/products/databases/postgresql/how-to/restore-from-backups/
- **Vultr:**
  - https://www.vultr.com/pricing/ (read in a browser)
  - https://api.vultr.com/v2/plans?per_page=500
  - https://docs.vultr.com/support/platform/billing/how-much-does-it-cost-to-enable-automatic-backups
  - https://docs.vultr.com/support/platform/billing/what-is-the-bandwidth-overage-rate
  - https://www.vultr.com/legal/use-policy/
- **Fly.io:**
  - https://docs.fly.io/about/pricing
  - https://docs.fly.io/about/pricing.md
  - https://docs.fly.io/machines/cpu-performance
- **Render:**
  - https://render.com/pricing
  - https://render.com/docs/free
- **Railway:**
  - https://railway.com/pricing
  - https://docs.railway.com/reference/pricing/plans
- **AWS data:**
  - https://aws.amazon.com/dynamodb/pricing/on-demand/
  - https://aws.amazon.com/dynamodb/pricing/
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ServiceQuotas.html
  - https://aws.amazon.com/s3/pricing/
- **Supabase:**
  - https://supabase.com/pricing
  - https://supabase.com/docs/guides/platform/backups
  - https://supabase.com/docs/guides/platform/compute-and-disk
  - https://supabase.com/docs/guides/platform/database-size
  - https://supabase.com/docs/guides/platform/billing-on-supabase
- **Neon:**
  - https://neon.com/docs/introduction/plans
  - https://neon.com/docs/introduction/plans.md
- **Turso:**
  - https://turso.tech/pricing
  - https://docs.turso.tech/features/point-in-time-recovery.md
  - https://docs.turso.tech/api-reference/groups/unarchive.md
  - https://docs.turso.tech/help/usage-and-billing
  - https://docs.turso.tech/llms.txt
