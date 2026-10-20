# Shared helpers for the Windows launcher scripts (dot-sourced).

function Fail($msg) { Write-Host "ERROR: $msg" -ForegroundColor Red; exit 1 }

function Get-Root { (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }

function Get-RunDir {
  $run = Join-Path $PSScriptRoot 'run'
  New-Item -ItemType Directory -Force $run | Out-Null
  $run
}

function Get-Cloudflared {
  $c = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
  if (-not $c) { $c = 'C:\Program Files (x86)\cloudflared\cloudflared.exe' }
  if (Test-Path $c) { $c } else { $null }
}

# The production env file must be complete and must not select another mode. Never prints its contents.
function Assert-ProductionEnvFile([string]$envFile) {
  $raw = Get-Content $envFile -Raw
  if ($raw -match 'PLACEHOLDER') { Fail "the .env file still contains PLACEHOLDER values - fill in the four Supabase lines (docs\hosted\WINDOWS-TUNNEL.md, section 2)" }
  if ($raw -match '(?m)^NODE_ENV=(?!production)') { Fail '.env must not set NODE_ENV to anything but production' }
  if ($raw -match '(?m)^DEV_INMEMORY=') { Fail '.env must not set DEV_INMEMORY' }
}

# A started process is recorded with its executable and start time, so stop.ps1 never kills a recycled pid.
function Save-Recorded([string]$name, [System.Diagnostics.Process]$p) {
  $run = Get-RunDir
  $exe = try { $p.Path } catch { $null }
  $start = try { $p.StartTime.ToString('o') } catch { $null }
  @{ pid = $p.Id; exe = $exe; startTime = $start } | ConvertTo-Json -Compress | Set-Content (Join-Path $run "$name.json")
}

# Returns the live process recorded under $name only if the pid still refers to the same executable started at the
# same time (within 2 s); otherwise the stale record is removed and $null returned.
function Get-Recorded([string]$name) {
  $run = Get-RunDir
  $file = Join-Path $run "$name.json"
  if (-not (Test-Path $file)) { return $null }
  try { $rec = Get-Content $file -Raw | ConvertFrom-Json } catch { Remove-Item $file -Force; return $null }
  $p = Get-Process -Id $rec.pid -ErrorAction SilentlyContinue
  $same = $false
  if ($p) {
    $exe = try { $p.Path } catch { $null }
    $start = try { $p.StartTime } catch { $null }
    $exeOk = (-not $rec.exe) -or ($exe -and ($exe -ieq $rec.exe))
    $startOk = (-not $rec.startTime) -or ($start -and ([math]::Abs(($start - [datetime]$rec.startTime).TotalSeconds) -lt 2))
    $same = $exeOk -and $startOk
  }
  if ($same) { return $p }
  Remove-Item $file -Force -ErrorAction SilentlyContinue
  return $null
}

function Remove-Recorded([string]$name) {
  Remove-Item (Join-Path (Get-RunDir) "$name.json") -Force -ErrorAction SilentlyContinue
}
