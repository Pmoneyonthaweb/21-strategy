<# Show whether the server and tunnel are running, the public address, and readiness. #>
. (Join-Path $PSScriptRoot 'common.ps1')
foreach ($name in @('app', 'tunnel')) {
  $p = Get-Recorded $name
  if ($p) { Write-Host "${name}: running (pid $($p.Id), started $($p.StartTime.ToString('HH:mm:ss')))" } else { Write-Host "${name}: stopped" }
}
$originFile = Join-Path (Get-RunDir) 'origin.txt'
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
$appLog = Join-Path (Get-RunDir) 'app.log'
if (Test-Path $appLog) {
  $listening = Get-Content $appLog | Select-String '"listening"' | Select-Object -Last 1
  if ($listening -and $listening.Line -match '"env":"([a-z]+)"') { Write-Host "server mode: $($Matches[1])" }
}
