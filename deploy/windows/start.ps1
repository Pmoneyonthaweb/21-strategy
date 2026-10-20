<#
.SYNOPSIS
  Start 52 Private on this PC behind a Cloudflare Tunnel.

.DESCRIPTION
  Default: starts a free Quick Tunnel (random https://<words>.trycloudflare.com address, new on every start),
  reads the address from cloudflared's output, sets APP_ORIGIN to it and starts the production server bound to
  127.0.0.1:3000 with the protected .env file. Nothing listens on any other interface.

  -Named <tunnel> -Origin https://host  : run an existing named tunnel (stable address) instead of a quick tunnel.
  -NoTunnel -Origin https://host        : do not start cloudflared here (e.g. it runs as a Windows service).
  -Dev                                  : in-memory development stack (server/dev.env, no Supabase) for a tunnel test.
  -Build                                : run `npm run build:hosted` first.

.EXAMPLE
  .\deploy\windows\start.ps1
  .\deploy\windows\start.ps1 -Named 52private -Origin https://play.example.com
#>
[CmdletBinding()]
param(
  [string]$Named,
  [string]$Origin,
  [switch]$NoTunnel,
  [switch]$Dev,
  [switch]$Build,
  [int]$Port = 3000
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$run = Join-Path $PSScriptRoot 'run'
New-Item -ItemType Directory -Force $run | Out-Null
$envFile = if ($Dev) { Join-Path $root 'server\dev.env' } else { Join-Path $root '.env' }

function Fail($msg) { Write-Host "ERROR: $msg" -ForegroundColor Red; exit 1 }
function Alive($pidFile) {
  if (-not (Test-Path $pidFile)) { return $null }
  $p = Get-Process -Id (Get-Content $pidFile) -ErrorAction SilentlyContinue
  if ($p) { return $p } else { Remove-Item $pidFile -Force; return $null }
}

if (Alive (Join-Path $run 'app.pid')) { Fail 'the app is already running - run .\deploy\windows\stop.ps1 first' }
if (Alive (Join-Path $run 'tunnel.pid')) { Fail 'a tunnel is already running - run .\deploy\windows\stop.ps1 first' }

# --- configuration checks (never prints the file) -------------------------------------------------
if (-not (Test-Path $envFile)) { Fail "missing $envFile" }
if (-not $Dev) {
  $raw = Get-Content $envFile -Raw
  if ($raw -match 'PLACEHOLDER') { Fail 'the .env file still contains PLACEHOLDER values - fill in SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL (docs\hosted\WINDOWS-TUNNEL.md, section 2)' }
  if ($raw -notmatch '(?m)^NODE_ENV=production') { Fail '.env must set NODE_ENV=production' }
}
if ($Build) {
  Push-Location $root
  try { npm run build:hosted; if ($LASTEXITCODE -ne 0) { Fail 'build failed' } } finally { Pop-Location }
}
if (-not (Test-Path (Join-Path $root 'server\dist\index.js'))) { Fail 'server\dist\index.js missing - run once with -Build (npm run build:hosted)' }
if (-not (Test-Path (Join-Path $root 'dist\index.html'))) { Fail 'dist\index.html missing - run once with -Build' }

$cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $cloudflared) { $cloudflared = 'C:\Program Files (x86)\cloudflared\cloudflared.exe' }
if (-not $NoTunnel -and -not (Test-Path $cloudflared)) { Fail 'cloudflared not found - winget install --id Cloudflare.cloudflared' }

# --- tunnel ----------------------------------------------------------------------------------------
$tunnelLog = Join-Path $run 'tunnel.log'
$tunnelErr = Join-Path $run 'tunnel.err.log'
Remove-Item $tunnelLog, $tunnelErr -Force -ErrorAction SilentlyContinue
if ($NoTunnel) {
  if (-not $Origin) { Fail '-NoTunnel needs -Origin https://your-host' }
} elseif ($Named) {
  if (-not $Origin) { Fail '-Named needs -Origin https://your-host (the hostname routed to the tunnel)' }
  $t = Start-Process -FilePath $cloudflared -ArgumentList @('tunnel', '--no-autoupdate', 'run', $Named) -RedirectStandardOutput $tunnelLog -RedirectStandardError $tunnelErr -NoNewWindow -PassThru
  Set-Content (Join-Path $run 'tunnel.pid') $t.Id
  Write-Host "named tunnel '$Named' started (pid $($t.Id))"
} else {
  $t = Start-Process -FilePath $cloudflared -ArgumentList @('tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$Port") -RedirectStandardOutput $tunnelLog -RedirectStandardError $tunnelErr -NoNewWindow -PassThru
  Set-Content (Join-Path $run 'tunnel.pid') $t.Id
  Write-Host "quick tunnel starting (pid $($t.Id)) - waiting for its address"
  $deadline = (Get-Date).AddSeconds(90)
  $Origin = $null
  while (-not $Origin -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    if ($t.HasExited) { Get-Content $tunnelErr -Tail 20; Fail 'cloudflared exited' }
    $text = (Get-Content $tunnelErr -Raw -ErrorAction SilentlyContinue) + (Get-Content $tunnelLog -Raw -ErrorAction SilentlyContinue)
    if ($text -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $Origin = $Matches[0] }
  }
  if (-not $Origin) { Stop-Process -Id $t.Id -Force -ErrorAction SilentlyContinue; Get-Content $tunnelErr -Tail 20; Fail 'no trycloudflare.com address within 90 s' }
}
if ($Origin -notmatch '^https://[^/]+$') { Fail "APP_ORIGIN must be https://host without a path: $Origin" }
Set-Content (Join-Path $run 'origin.txt') $Origin

# --- app -------------------------------------------------------------------------------------------
$appLog = Join-Path $run 'app.log'
$appErr = Join-Path $run 'app.err.log'
Remove-Item $appLog, $appErr -Force -ErrorAction SilentlyContinue
# Environment variables win over the env file: the live origin and the tunnel facts are set here.
$env:APP_ORIGIN = $Origin
$env:HOST = '127.0.0.1'
$env:PORT = "$Port"
$env:TRUST_PROXY = '1'
$env:CLIENT_IP_HEADER = 'cf-connecting-ip'
$env:CLIENT_REGION_HEADER = 'cf-ipcountry'
$node = (Get-Command node).Source
$a = Start-Process -FilePath $node -ArgumentList @("--env-file=$envFile", 'server\dist\index.js') -WorkingDirectory $root -RedirectStandardOutput $appLog -RedirectStandardError $appErr -NoNewWindow -PassThru
Set-Content (Join-Path $run 'app.pid') $a.Id
Write-Host "server starting (pid $($a.Id)) - waiting for readiness"
$deadline = (Get-Date).AddSeconds(90)
$ready = $false
while (-not $ready -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 500
  if ($a.HasExited) {
    Get-Content $appErr -Tail 30 -ErrorAction SilentlyContinue
    Get-Content $appLog -Tail 10 -ErrorAction SilentlyContinue
    & (Join-Path $PSScriptRoot 'stop.ps1') | Out-Null
    Fail 'the server exited during start-up (see above)'
  }
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/readyz" -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $ready = $true }
  } catch { }
}
if (-not $ready) {
  & (Join-Path $PSScriptRoot 'stop.ps1') | Out-Null
  Get-Content $appErr -Tail 30 -ErrorAction SilentlyContinue
  Fail 'the server did not become ready within 90 s'
}
$listening = Get-Content $appLog | Select-String '"listening"' | Select-Object -Last 1
Write-Host ''
Write-Host "52 Private is up:  $Origin" -ForegroundColor Green
if ($listening) { Write-Host $listening.Line }
if (-not $Named -and -not $NoTunnel) { Write-Host 'Quick tunnel: this address is new on every start; sessions on an old address do not carry over.' -ForegroundColor Yellow }
Write-Host "Logs: $appLog   $tunnelErr     Stop: .\deploy\windows\stop.ps1"
