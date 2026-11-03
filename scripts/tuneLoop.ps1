# Restart-safe wrapper around scripts/tune.ts: the tuner saves its best weights after every
# parameter, so if the process dies (long runs have been killed with exit code 5 on this machine)
# it is simply resumed from the saved file until a run finishes cleanly.
param(
  [string]$Out = 'sim-results/tuning/v1-streak-aware.json',
  [int]$Games = 12000,
  [int]$Rounds = 3,
  [int]$MaxRestarts = 12
)
$log = [System.IO.Path]::ChangeExtension($Out, $null).TrimEnd('.') + '-loop.log'
for ($i = 1; $i -le $MaxRestarts; $i++) {
  "=== tuner launch $i  $(Get-Date -Format s) ===" | Add-Content $log
  $tuneArgs = @('tsx', 'scripts/tune.ts', '--games', $Games, '--rounds', $Rounds, '--policy', 'fast', '--out', $Out)
  if (Test-Path $Out) { $tuneArgs += @('--weights', $Out) }
  & npx @tuneArgs 2>&1 | Add-Content $log
  if ($LASTEXITCODE -eq 0) { "=== finished cleanly ===" | Add-Content $log; break }
  "=== exited with code $LASTEXITCODE - resuming ===" | Add-Content $log
}
