# Run a long job detached from the calling shell (tool-launched background jobs are killed after
# 10 minutes). Output → sim-results/logs/<Name>.log, exit code → sim-results/logs/<Name>.done
#
#   pwsh scripts/detached.ps1 -Name train-full -Command "npx tsx scripts/train.ts --name streak-full-v1"
#   pwsh scripts/detached.ps1 -Name x -Command "..." -Launch      (spawns itself hidden and returns immediately)
param(
  [Parameter(Mandatory = $true)][string]$Name,
  [Parameter(Mandatory = $true)][string]$Command,
  [switch]$Launch
)
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root 'sim-results/logs'
New-Item -ItemType Directory -Force $dir | Out-Null
$log = Join-Path $dir "$Name.log"
$done = Join-Path $dir "$Name.done"
if ($Launch) {
  Remove-Item $done -ErrorAction SilentlyContinue
  $p = Start-Process -FilePath 'pwsh' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, '-Name', $Name, '-Command', "`"$Command`"") -WorkingDirectory $root -WindowStyle Hidden -PassThru
  "launched $Name (PID $($p.Id)) → $log"
  exit 0
}
Set-Location $root
"=== $Name · $(Get-Date -Format s) · $Command ===" | Out-File $log -Encoding utf8
# cmd /c keeps the redirection inside one native process, so reading the log never blocks the writer.
cmd /c "$Command >> `"$log`" 2>&1"
$code = $LASTEXITCODE
"=== exit $code · $(Get-Date -Format s) ===" | Out-File $log -Append -Encoding utf8
"$code" | Out-File $done -Encoding ascii
