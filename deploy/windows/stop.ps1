<# Stop the 52 Private server and the tunnel started by start.ps1. A recorded pid is only stopped when it still
   belongs to the same executable started at the same time (a recycled pid is never touched). #>
. (Join-Path $PSScriptRoot 'common.ps1')
foreach ($name in @('app', 'tunnel')) {
  $file = Join-Path (Get-RunDir) "$name.json"
  if (-not (Test-Path $file)) { Write-Host "${name}: not recorded"; continue }
  $p = Get-Recorded $name
  if ($p) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    Write-Host "$name stopped (pid $($p.Id), $([System.IO.Path]::GetFileName($p.Path)))"
  } else {
    Write-Host "$name was not running (stale record removed)"
  }
  Remove-Recorded $name
}
Remove-Item (Join-Path (Get-RunDir) 'origin.txt') -Force -ErrorAction SilentlyContinue
# A -Dev run starts an embedded PostgreSQL child that outlives a force-stopped node process; production (Supabase)
# never starts one. Only processes launched from this worktree's embedded-postgres package are touched.
$root = Get-Root
$marker = (Join-Path $root 'node_modules\@embedded-postgres').ToLowerInvariant().Replace('\', '/')
$orphans = Get-CimInstance Win32_Process -Filter "Name='postgres.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Replace('\', '/').Contains($marker) }
foreach ($o in $orphans) { Stop-Process -Id $o.ProcessId -Force -ErrorAction SilentlyContinue }
if ($orphans) { Write-Host "stopped $(@($orphans).Count) embedded-postgres process(es) left by a -Dev run" }
