<#
.SYNOPSIS
  Create the owner account (once) or print the private dashboard bookmark, using the compiled server bundle and
  the protected .env file. Runs as NODE_ENV=production explicitly.

.EXAMPLE
  .\deploy\windows\owner.ps1 -Username me -IdentityEmail you@example.com     # prints the password ONCE + the bookmark
  .\deploy\windows\owner.ps1 -ShowAdminUrl                                     # bookmark only, no database access
#>
[CmdletBinding()]
param(
  [string]$Username,
  [string]$IdentityEmail,
  [switch]$ShowAdminUrl,
  [switch]$AllowAdditional
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$root = Get-Root
$envFile = Join-Path $root '.env'
$bundle = Join-Path $root 'server\dist\bootstrapOwner.js'
if (-not (Test-Path $envFile)) { Fail "missing $envFile" }
if (-not (Test-Path $bundle)) { Fail 'server\dist\bootstrapOwner.js missing - run npm run build:hosted first' }
Assert-ProductionEnvFile $envFile
$env:NODE_ENV = 'production'
# The bookmark host comes from APP_ORIGIN: use the live tunnel address when the site is running.
$originFile = Join-Path (Get-RunDir) 'origin.txt'
if (Test-Path $originFile) { $env:APP_ORIGIN = (Get-Content $originFile).Trim() }
if (-not $env:APP_ORIGIN) { $env:APP_ORIGIN = 'https://start-the-site-first.invalid' }
$env:HOST = '127.0.0.1'
$env:TRUST_PROXY = '1'
$env:CLIENT_IP_HEADER = 'cf-connecting-ip'
$env:CLIENT_REGION_HEADER = 'cf-ipcountry'
$node = (Get-Command node).Source
$args = @("--env-file=$envFile", $bundle)
if ($ShowAdminUrl) {
  $args += '--show-admin-url'
} else {
  if (-not $Username) { Fail 'pass -Username <name> (and -IdentityEmail <address you control> unless INTERNAL_IDENTITY_DOMAIN is set), or -ShowAdminUrl' }
  $args += @('--username', $Username)
  if ($IdentityEmail) { $args += @('--identity-email', $IdentityEmail) }
  if ($AllowAdditional) { $args += '--allow-additional' }
}
Push-Location $root
try { & $node @args; exit $LASTEXITCODE } finally { Pop-Location }
