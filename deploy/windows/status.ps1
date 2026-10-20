<# Show whether the server and tunnel are running, the public address, and readiness. #>
$run = Join-Path $PSScriptRoot 'run'
foreach ($name in @('app', 'tunnel')) {
  $pidFile = Join-Path $run "$name.pid"
  if ((Test-Path $pidFile) -and (Get-Process -Id (Get-Content $pidFile) -ErrorAction SilentlyContinue)) {
    Write-Host "${name}: running (pid $(Get-Content $pidFile))"
  } else {
    Write-Host "${name}: stopped"
  }
}
$originFile = Join-Path $run 'origin.txt'
if (Test-Path $originFile) {
  $origin = Get-Content $originFile
  Write-Host "address: $origin"
  try {
    $r = Invoke-WebRequest -Uri "$origin/readyz" -UseBasicParsing -TimeoutSec 10
    Write-Host "readyz via tunnel: $($r.StatusCode) $($r.Content)"
  } catch {
    Write-Host "readyz via tunnel: failed ($($_.Exception.Message))"
  }
}
try {
  $l = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/readyz' -UseBasicParsing -TimeoutSec 3
  Write-Host "readyz local: $($l.StatusCode) $($l.Content)"
} catch {
  Write-Host 'readyz local: not listening'
}
