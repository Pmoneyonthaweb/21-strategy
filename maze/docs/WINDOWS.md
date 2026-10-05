# Running the maze jobs on the Windows desktop

Everything in this project runs on Windows with Node and (optionally) Rust. Nothing below has been run on the desktop
yet – the first results came from a cloud container (docs/EXPERIMENTS.md). Check the actual machine first.

## 1. Check the machine (PowerShell)
```powershell
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors
[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n='FreeGB';e={[math]::Round($_.Free/1GB)}}
node -v; git --version; cargo --version
```
Expected (from the user's description, **not verified**): Ryzen 5 5600X (6 cores / 12 threads), 128 GB RAM. The jobs are
CPU-only; the Radeon 6600 XT is not used (the model is a small linear model – a GPU would not help).

## 2. One-time setup
```powershell
winget install OpenJS.NodeJS.LTS          # Node 22 or newer
winget install Git.Git
winget install Rustlang.Rustup            # optional: only for the Rust core / parity checks
git clone https://github.com/Pmoneyonthaweb/21-strategy.git
cd 21-strategy
git checkout claude/affectionate-lovelace-nph8by
npm ci
npx vitest run --config maze/vitest.config.ts
```
Optional Rust core: `cd maze\rust\maze-core; cargo test --release; cd ..\..\..` (needs the "Desktop development with C++"
build tools that rustup offers to install).

## 3. Choose the worker count and data location
Each generator worker uses one core and ≈ 200 MB of RAM (measured on the cloud machine: 646 MB resident for one generator process with 3 workers). Leave two logical processors for Windows and the app:
on a 12-thread 5600X use `--workers 10`. Datasets are small (measured ≈ 0.2 KB per sample compressed, so 100,000 samples ≈ 20 MB),
so disk is not a constraint; put them outside the repository if you prefer: `--data D:\maze-data`.

## 4. Start a long job so it survives closing the terminal
```powershell
$job = "gen-v3"   # the dataset config name in maze\config\<name>.json
Start-Process -WindowStyle Hidden -FilePath "npx.cmd" `
  -ArgumentList "tsx maze/scripts/gen.ts --config maze/config/$job.json --workers 10 --data maze/data" `
  -RedirectStandardOutput "maze\data\logs\$job.out" -RedirectStandardError "maze\data\logs\$job.err"
```
(Create `maze\data\logs` first.) For jobs that must survive a reboot, register the same command as a Task Scheduler
task ("At startup", "Run whether user is logged on or not") – the generator resumes on its own.

## 5. Watch progress
```powershell
Get-Content maze\data\$job\progress.log -Tail 5 -Wait
(Get-ChildItem maze\data\$job\*.done.json).Count     # finished units
```

## 6. Stop safely and resume
```powershell
Select-String -Path maze\data\$job\progress.log -Pattern "START" | Select-Object -Last 1   # shows "pid NNNN"
Stop-Process -Id NNNN
```
Stopping loses at most the units in progress (each unit is written to a temp file and renamed only when complete).
Resume with exactly the same command as in step 4. The generator refuses to continue a dataset directory whose
`config.json` differs from the given config – copy the config to a new name instead of editing it.

## 7. Train, export, benchmark
```powershell
npx tsx maze/scripts/train.ts --data maze/data/gen-v2,maze/data/$job --name maze-lin-vN --lambda 1 --beta 1 --alpha 0.2
npx tsx maze/scripts/exportModel.ts --name maze-lin-vN
npx tsx scripts/pairedBenchmark.ts --engines "optimal@m=maze-lin-vN" --decks maze/decks/dev-400.json --games 400 --threads 1 --out maze/results/dev/maze-lin-vN-dev400-t1.json
npx tsx maze/scripts/compare.ts --resultOld maze/results/dev/optimal-dev400-t1.json --resultNew maze/results/dev/maze-lin-vN-dev400-t1.json --decks maze/decks/dev-400.json --old optimal --new "optimal@m=maze-lin-vN" --out maze/results/dev/maze-lin-vN
```
Dev runs use `--threads 1` per engine so that every candidate pairs with the one baseline run (results depend slightly
on how games are split across threads). To use the desktop's cores, run several candidates at the same time, each with
`--threads 1`.

## 8. Large datasets are not in Git
`maze/data/` is git-ignored. To move a dataset between machines, copy the whole `maze/data/<name>/` folder (shards +
`.done.json` + `config.json`); every shard's SHA-256 is in its `.done.json`.

## 9. Overnight: finish the 5,000-deck confirmation (docs/REPORT.md Part 3)
Pull the branch first (`git pull origin claude/affectionate-lovelace-nph8by`) – shards the cloud already finished are
in `maze\results\final2\shards\` and are skipped. Each shard (250 decks × 2 engines) takes about 21 core-minutes of a
2.1 GHz Xeon; use one thread per physical core minus one.
```powershell
New-Item -ItemType Directory -Force maze\data\logs | Out-Null
Start-Process -WindowStyle Hidden -FilePath "node" `
  -ArgumentList "--import tsx maze/scripts/confirmShards.ts --engines optimal,optimal@m=maze-lin-v1c --decks maze/decks/final2-5000.json --games 5000 --shard 250 --threads 7 --out maze/results/final2" `
  -RedirectStandardOutput "maze\data\logs\final2.out" -RedirectStandardError "maze\data\logs\final2.err"
Get-Content maze\data\logs\final2.out -Wait -Tail 5          # progress (START / END per shard)
```
Stop: `Get-Process node | Stop-Process` (only the unfinished shard is lost). Resume: the same Start-Process line.
When it prints `merged 20 shards`, run
`npx tsx maze/scripts/compare.ts --result maze/results/final2/merged.json --decks maze/decks/final2-5000.json --old optimal --new optimal@m=maze-lin-v1c --out maze/results/final2/final2-compare`
and commit `maze/results/final2`.
