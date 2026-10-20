<#
.SYNOPSIS
  Start 52 Private on this PC behind a Cloudflare Tunnel.

.DESCRIPTION
  Default: starts a free Quick Tunnel (random https://<words>.trycloudflare.com address, new on every start),
  reads the address from cloudflared's output, sets APP_ORIGIN to it and starts the PRODUCTION server bound to
  127.0.0.1:3000 with the protected .env file. NODE_ENV=production is set explicitly by this script, so an
  inherited terminal variable can never select development mode. Nothing listens on any other interface.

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
. (Join-Path $PSScriptRoot 'common.ps1')
$root = Get-Root
$run = Get-RunDir
$envFile = if ($Dev) { Join-Path $root 'server\dev.env' } else { Join-Path $root '.env' }

if (Get-Recorded 'app') { Fail 'the app is already running - run .\deploy\windows\stop.ps1 first' }
if (Get-Recorded 'tunnel') { Fail 'a tunnel is already running - run .\deploy\windows\stop.ps1 first' }

# --- configuration checks (never prints the file) -------------------------------------------------
if (-not (Test-Path $envFile)) { Fail "missing $envFile" }
if (-not $Dev) { Assert-ProductionEnvFile $envFile }
if ($Build) {
  Push-Location $root
  try { npm run build:hosted; if ($LASTEXITCODE -ne 0) { Fail 'build failed' } } finally { Pop-Location }
}
if (-not (Test-Path (Join-Path $root 'server\dist\index.js'))) { Fail 'server\dist\index.js missing - run once with -Build (npm run build:hosted)' }
if (-not (Test-Path (Join-Path $root 'dist\index.html'))) { Fail 'dist\index.html missing - run once with -Build' }

$cloudflared = Get-Cloudflared
if (-not $NoTunnel -and -not $cloudflared) { Fail 'cloudflared not found - winget install --id Cloudflare.cloudflared' }

# --- tunnel ----------------------------------------------------------------------------------------
$tunnelLog = Join-Path $run 'tunnel.log'
$tunnelErr = Join-Path $run 'tunnel.err.log'
Remove-Item $tunnelLog, $tunnelErr -Force -ErrorAction SilentlyContinue
if ($NoTunnel) {
  if (-not $Origin) { Fail '-NoTunnel needs -Origin https://your-host' }
} elseif ($Named) {
  if (-not $Origin) { Fail '-Named needs -Origin https://your-host (the hostname routed to the tunnel)' }
  $t = Start-Process -FilePath $cloudflared -ArgumentList @('tunnel', '--no-autoupdate', 'run', $Named) -RedirectStandardOutput $tunnelLog -RedirectStandardError $tunnelErr -NoNewWindow -PassThru
  Save-Recorded 'tunnel' $t
  Write-Host "named tunnel '$Named' started (pid $($t.Id))"
} else {
  $t = Start-Process -FilePath $cloudflared -ArgumentList @('tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$Port") -RedirectStandardOutput $tunnelLog -RedirectStandardError $tunnelErr -NoNewWindow -PassThru
  Save-Recorded 'tunnel' $t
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
# Environment variables win over the env file: the mode, the live origin and the tunnel facts are set here.
$env:NODE_ENV = if ($Dev) { 'development' } else { 'production' }
$env:APP_ORIGIN = $Origin
$env:HOST = '127.0.0.1'
$env:PORT = "$Port"
$env:TRUST_PROXY = '1'
$env:CLIENT_IP_HEADER = 'cf-connecting-ip'
$env:CLIENT_REGION_HEADER = 'cf-ipcountry'
$node = (Get-Command node).Source
$a = Start-Process -FilePath $node -ArgumentList @("--env-file=$envFile", 'server\dist\index.js') -WorkingDirectory $root -RedirectStandardOutput $appLog -RedirectStandardError $appErr -NoNewWindow -PassThru
Save-Recorded 'app' $a
Write-Host "server starting (pid $($a.Id), NODE_ENV=$($env:NODE_ENV)) - waiting for readiness"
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
if (-not $Dev) {
  if ($listening -and $listening.Line -notmatch '"env":"production"') { Write-Host 'WARNING: the server did not report env=production' -ForegroundColor Red }
  Write-Host 'Owner dashboard bookmark:  .\deploy\windows\owner.ps1 -ShowAdminUrl'
}
if (-not $Named -and -not $NoTunnel) { Write-Host 'Quick tunnel: this address is new on every start; testers sign in again on the new link (their accounts, time and history are unchanged).' -ForegroundColor Yellow }
Write-Host "Logs: $appLog   $tunnelErr     Stop: .\deploy\windows\stop.ps1"
