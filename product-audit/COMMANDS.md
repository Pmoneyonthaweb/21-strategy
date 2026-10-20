# Reproduce / resume the audit

All commands run from the repository root (`/Users/alexirafael/21-strategy`) unless noted. Node v26.9.0, npm 11.19.1,
tsx from the repo's `package-lock.json` (sha256 `d1198ea5…`, identical at HEAD and 6c036de); Python 3.9.6 (standard
library only). Machine used: Apple M1 (4 performance + 4 efficiency cores), 8 GB, macOS 27.0.1 (see `ENVIRONMENT.txt`).
**Keep a laptop on AC power with the lid open** – `caffeinate -s` does not prevent clamshell sleep on battery
(FIXES.md F6).

**Console logs.** Most steps saved their console output in a `.log` (or `.out`) file next to the result.
`runFinal.sh`, `server/runAll.sh` and `server/runExtra.sh` write their commands' logs themselves
(`> file.log 2>&1`). Every other redirect below is reconstructed from the file that exists; the redirect itself was
not saved. It is written `> file 2>&1` where the log holds stderr output (the load tests in §11, the Python unit
tests in §4) or the earlier record had it (the repository tests in §4), and `> file` elsewhere; for those, whether
stderr was included is not known. Where an original command line was not saved, the section says so.

## 0. Last Gen worktree (historical revision, never modified)
```bash
git worktree add --detach ../21-strategy-lastgen-6c036de 6c036de099339e83b6a4f1c2c678330caf132ad1
ln -s ../21-strategy/node_modules ../21-strategy-lastgen-6c036de/node_modules
```

## 1. Decks (already generated; never regenerate the master seed)
```bash
npx tsx product-audit/scripts/genDecks.ts --set smoke --count 25
npx tsx product-audit/scripts/genDecks.ts --set final --count 1000
npx tsx product-audit/scripts/checkDecks.ts > product-audit/decks/INDEPENDENCE.txt
```
Regenerating a set with the existing `decks/MASTER_SEED.json` reproduces the files byte for byte (set hashes in the
deck files).

## 2. Engine manifest inputs
```bash
npx tsx product-audit/scripts/dumpEngines.ts > product-audit/engines-head.json
(cd ../21-strategy-lastgen-6c036de && npx tsx /Users/alexirafael/21-strategy/product-audit/scripts/dumpEngines.ts) > product-audit/engines-lastgen-6c036de.json
```

## 3. Smoke and final benchmark
Smoke (25 decks per engine/mode; the parameters below are those recorded in `results/smoke/*.json`: 7 threads, these
deck files and engines):
```bash
(cd ../21-strategy-lastgen-6c036de && npx tsx scripts/pairedBenchmark.ts --engines optimal --decks /Users/alexirafael/21-strategy/product-audit/decks/bust-smoke-25.json --games 25 --threads 7 --out /Users/alexirafael/21-strategy/product-audit/results/smoke/bust-lastgen-6c036de.json) > product-audit/results/smoke/bust-lastgen.log
npx tsx scripts/pairedBenchmark.ts --engines "optimal,optimal@m=maze-lin-v1c,optimal6" --decks /Users/alexirafael/21-strategy/product-audit/decks/bust-smoke-25.json --games 25 --threads 7 --replays product-audit/replays/smoke/bust --out product-audit/results/smoke/bust-head.json > product-audit/results/smoke/bust-head.log
npx tsx product-audit/scripts/blitzRun.ts --decks product-audit/decks/undo-smoke-25.json --arms none,base --threads 7 --replays product-audit/replays/smoke/undo --out product-audit/results/smoke/undo.json
python3 product-audit/scripts/analyze.py --set smoke --out product-audit/results/smoke/analysis
```
Final (1,000 decks):
```bash
sh product-audit/scripts/runFinal.sh > product-audit/results/final/run.out   # resumable: a finished output file is skipped
```
`runFinal.sh` runs, in order: Last Gen in the 6c036de worktree; Latest, Experimental and HEAD's `optimal6` (parity
copy) at HEAD with replays; Undo arms `none` and `base` with traces. It hashes the engine files before and after.
To resume after an interruption, delete the incomplete output (the `.json` that is missing or empty) and re-run the
script.

Latest re-timing run (FIXES.md F6):
```bash
npx tsx scripts/pairedBenchmark.ts --engines optimal --decks product-audit/decks/bust-final-1000.json --games 1000 --threads 7 --replays product-audit/replays/final-retime/bust --out product-audit/results/final-retime/bust-latest-retime.json > product-audit/results/final-retime/run.log
```

## 4. Rules checks
Independent reference (Python, written from the rules documents only):
```bash
cd product-audit/reference
(date; python3 --version; python3 -m unittest -v test_rules_ref) > unittest.log 2>&1      # 33 tests, OK
python3 verify_replays.py --set smoke
python3 verify_replays.py --set final
python3 verify_parity153.py > verify-parity153.log            # historical Last Gen game on deck 0153 (input: §6)
cd ../..
```
The app's own rules engine (`applyCard`) on the 3,000 final and 75 smoke Bust replays and the two deck-0153 games
(predeclared step, FIXES.md F15), and the repository's own `applyCard`-vs-`compactApply` tests:
```bash
npx tsx product-audit/scripts/appReplay.ts --replays product-audit/replays/final/bust --decks product-audit/decks/bust-final-1000.json --out product-audit/reference/appReplay-final.json
npx tsx product-audit/scripts/appReplay.ts --replays product-audit/replays/smoke/bust --decks product-audit/decks/bust-smoke-25.json --out product-audit/reference/appReplay-smoke.json
npx tsx product-audit/scripts/appReplay.ts --replays product-audit/results/parity153/replays --decks product-audit/decks/bust-final-1000.json --out product-audit/reference/appReplay-parity153.json
(date; git rev-parse --short HEAD; npx vitest run src/tests/compactGame.test.ts src/tests/blitzEngine.test.ts src/tests/phase5Invariants.test.ts) > product-audit/reference/repo-crosscheck-tests.log 2>&1
```
The two test logs start with header lines: a date and `Python 3.9.6` (`unittest.log`), a date and `5376bd5`
(`repo-crosscheck-tests.log`). The wrapper lines above are reconstructed from those headers; the exact wrapper
used was not saved. `repo-crosscheck-tests.log` shows only the vitest totals (3 test files, 34 tests passed), not
the file names; the files are those named in the command.

## 5. Analysis -> BENCHMARK_RESULTS.csv, BENCHMARK_SUMMARY.json
```bash
python3 product-audit/scripts/analyze.py --set final --out product-audit
```

## 6. Parity deck 0153 (Last Gen historical vs HEAD copy)
Steps 1–3 make every file in `results/parity153/` except `regress.json`, `regress.log` and `REGRESS-0153.md`
(step 4).

**Step 1.** The thread block of deck 0153 (decks 143–153, one worker), twice in each revision (FIXES.md F7). These
command lines were not saved. They are reconstructed from the result files' headers (`startIndex` 143, `games` 11,
`threads` 1, the deck file, `commit` `6c036de` or `5376bd5+dirty`) and the logs' `Saved →` and `Replays →` lines,
which give absolute paths. The four runs ran at the same time: the two files of each revision were written 16 ms
(6c036de) and 26 ms (HEAD copy) apart (`generatedAt`), and each write time minus the run time in its log (79 s and
88 s) gives a start at about 18:18:21 UTC for all four. The engines' simulation path has no wall-clock dependence
(FIXES.md F6). Revision 6c036de's `pairedBenchmark.ts` has no `--replays` option.
```bash
A=/Users/alexirafael/21-strategy/product-audit
for n in 1 2; do
  (cd ../21-strategy-lastgen-6c036de && npx tsx scripts/pairedBenchmark.ts --engines optimal --decks $A/decks/bust-final-1000.json --start 143 --games 11 --threads 1 --out $A/results/parity153/lastgen-run$n.json) > $A/results/parity153/lastgen-run$n.log &
  npx tsx scripts/pairedBenchmark.ts --engines optimal6 --decks $A/decks/bust-final-1000.json --start 143 --games 11 --threads 1 --replays $A/results/parity153/replays-headcopy-run$n --out $A/results/parity153/headcopy-run$n.json > $A/results/parity153/headcopy-run$n.log &
done; wait
```
**Step 2.** The moves of the same block in each revision (`scripts/blockMoves.ts` prints one `{deck, score, moves}`
line per deck):
```bash
npx tsx product-audit/scripts/blockMoves.ts --root /Users/alexirafael/21-strategy-lastgen-6c036de --engine optimal --decks product-audit/decks/bust-final-1000.json --start 143 --count 11 > product-audit/results/parity153/lastgen-moves.jsonl
npx tsx product-audit/scripts/blockMoves.ts --root /Users/alexirafael/21-strategy --engine optimal6 --decks product-audit/decks/bust-final-1000.json --start 143 --count 11 > product-audit/results/parity153/headcopy-moves.jsonl
```
**Step 3.** The two deck-0153 games in replay format, `results/parity153/replays/lastgen-6c036de.jsonl` and
`optimal6.jsonl` (the input of `verify_parity153.py`, of the `appReplay.ts` parity153 run in §4 and of step 4). The
command that wrote them was not saved. This equivalent reproduces both files byte for byte (checked with
`shasum -a 256`): the historical game is the deck-0153 line of `lastgen-moves.jsonl` with the deck's cards added
(same moves); the HEAD-copy game is the deck-0153 line of `replays-headcopy-run1/optimal6.jsonl`, unchanged.
```bash
mkdir -p product-audit/results/parity153/replays
python3 - <<'EOF'
import json
P = 'product-audit/results/parity153'
d = json.load(open('product-audit/decks/bust-final-1000.json'))
m = [json.loads(l) for l in open(f'{P}/lastgen-moves.jsonl') if json.loads(l)['deck'] == 'bust-final-0153'][0]
i = int(m['deck'].rsplit('-', 1)[1]); n = len(m['moves'].split(','))
rec = {'engine': 'lastgen-6c036de', 'set': 'bust-final-1000', 'index': i, 'score': m['score'],
       'cards': ','.join(map(str, d['decks'][i]['ranks'][:n])), 'moves': m['moves']}
open(f'{P}/replays/lastgen-6c036de.jsonl', 'w').write(json.dumps(rec) + '\n')
open(f'{P}/replays/optimal6.jsonl', 'w').write(next(l for l in open(f'{P}/replays-headcopy-run1/optimal6.jsonl') if '"index":153,' in l))
EOF
```
**Step 4.** The first-divergence evaluation of deck 0153:
```bash
npx tsx product-audit/regressions/investigate.ts --set final --replays product-audit/results/parity153/replays --pairs "lastgen-6c036de:optimal6" --decks 153 --out product-audit/results/parity153/regress.json --md product-audit/results/parity153/REGRESS-0153.md > product-audit/results/parity153/regress.log
```

## 7. Hidden-information test
```bash
npx tsx product-audit/scripts/hiddenInfo.ts --pairs 10 --threads 7 > product-audit/hidden-info-run.log
```

## 8. Undo trace check (does recording traces change decisions?)
```bash
npx tsx product-audit/scripts/blitzRun.ts --decks product-audit/decks/undo-final-1000.json --arms none --threads 7 --out product-audit/results/final-notrace/undo-none-notrace.json > product-audit/results/final-notrace/run.log
```

## 9. Regressions (first divergence + evaluation in expectation)
One process per pair, with the parameters as run (each result file's `run` block: set `final`, `fromSummary`,
the pair, 300 rollouts):
```bash
for pr in "Experimental:Latest" "Latest:Last Gen" "Experimental:Last Gen"; do tag=$(echo "$pr" | tr ' :' '_-'); npx tsx product-audit/regressions/investigate.ts --set final --from-summary product-audit/BENCHMARK_SUMMARY.json --pairs "$pr" --rollouts 300 --out product-audit/regressions/final-$tag.json --md product-audit/regressions/REGRESSIONS-final-$tag.md > product-audit/regressions/final-$tag.log; done
```
How the three processes were launched was not recorded, and it was not this sequential loop: `final-Latest-Last_Gen`
was written at 18:43:05 UTC (67.7 s CPU), and the two Experimental pairs at 18:56:15 and 18:56:31 UTC after 710.7
and 727.0 s CPU each (`generatedAt`; last line of each `.log`). The tool is single-threaded, so those two ran at the
same time. Order and overlap do not change the results: the rollouts are seeded per deck, card and rollout, and the
continuation policy makes every decision a pure function of the position (`method.rollouts` in each result file).
Resumable: the `--out` file stores finished cases; `--max-cases K` splits the work.

## 10. Stress positions
```bash
npx tsx product-audit/stress/runStress.ts
```

## 11. Server measurements (idle machine, one command at a time)
See `server/README.md` for the meaning of every field. As run (the parameters match the `config` blocks of the result
files; the output redirects are reconstructed from the saved `.out` and `.log` files, see "Console logs" above):
```bash
npx tsx product-audit/server/blitzEquivalence.ts --indices 15,3 --decks product-audit/decks/undo-smoke-25.json
sh product-audit/server/runAll.sh > product-audit/server/results/runAll.out      # profiles (4 engines), combined footprint, load tests 2 and 7 workers x interactive/burst
sh product-audit/server/runExtra.sh > product-audit/server/results/runExtra.out  # mix of all three bust engines + Undo (2 workers), Experimental with Latest fallback
MIX="bust/optimal:0.4,bust/optimal@m=maze-lin-v1c:0.3,undo/blitz:0.3"
for spec in "lt-interactive-ramp-w2|2|110000" "lt-interactive-w4|4|0" "lt-interactive-ramp-w4|4|110000"; do name=$(echo $spec|cut -d'|' -f1); w=$(echo $spec|cut -d'|' -f2); ramp=$(echo $spec|cut -d'|' -f3); npx tsx product-audit/server/loadtest.ts --users 10,25 --cadence interactive --workers $w --games-per-user 1 --mix "$MIX" --timeout-ms 10000 --ref-concurrency 2 --ramp-ms $ramp --name $name > product-audit/server/results/$name.log 2>&1; done
```
The three load-test logs hold the `[loadtest]` lines that `loadtest.ts` writes to stderr, hence `2>&1`. They were
written in the loop's order (15:46, 15:50 and 15:58 local time).

## 12. Readable package
```bash
sh product-audit/scripts/package.sh
```
It renders the report and its sections to `product-audit/BENCHMARK_REPORT.html`, copies the lockfile to
`product-audit/package-lock.json.copy` and builds `engine-audit-2026-10-07.zip` at the repository root. The zip
leaves out only `drafts/` and `build-check/`; every log is included.

## 13. Fresh browser build for the privacy check
```bash
npx vite build --outDir product-audit/build-check/dist --emptyOutDir
```
(built outside `dist/` so the existing `dist/` is untouched).
