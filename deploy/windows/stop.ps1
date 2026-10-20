<# Stop the 52 Private server and the tunnel started by start.ps1 (by their recorded pids only). #>
$run = Join-Path $PSScriptRoot 'run'
foreach ($name in @('app', 'tunnel')) {
  $pidFile = Join-Path $run "$name.pid"
  if (Test-Path $pidFile) {
    $id = Get-Content $pidFile
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($p) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; Write-Host "$name stopped (pid $id)" } else { Write-Host "$name was not running" }
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
  } else {
    Write-Host "${name}: no pid file"
  }
}
Remove-Item (Join-Path $run 'origin.txt') -Force -ErrorAction SilentlyContinue
