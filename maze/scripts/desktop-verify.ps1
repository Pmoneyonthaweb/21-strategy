# Desktop verification of identities A / B / C (Windows PowerShell 5.1+ or PowerShell 7).
# Run from the repository root:   powershell -ExecutionPolicy Bypass -File maze\scripts\desktop-verify.ps1
# Optional:                        ... -File maze\scripts\desktop-verify.ps1 -Rounds 5 -Full -NoBrowser
# Safe: refuses to pull over local changes (fast-forward only, never resets or force-pushes). Close other heavy programs
# first – the latency numbers are only meaningful on an otherwise idle machine. Takes ~10–20 min (+15 min with -Full).
param([int]$Rounds = 3, [int]$Games = 20, [switch]$Full, [switch]$NoPull, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$branch = 'claude/affectionate-lovelace-nph8by'

Write-Host "== checkout" -ForegroundColor Cyan
$current = (git rev-parse --abbrev-ref HEAD).Trim()
$dirty = (git status --porcelain)
if (-not $NoPull) {
  if ($current -ne $branch) { throw "On branch '$current' – run: git checkout $branch   (commit or stash your own work first)" }
  if ($dirty) { throw "Uncommitted changes present – commit or stash them first (nothing was changed):`n$dirty" }
  git fetch origin $branch
  git merge --ff-only "origin/$branch"
}
Write-Host ("commit " + (git rev-parse --short HEAD))

Write-Host "== versions" -ForegroundColor Cyan
node -v; npm -v
$nodeMajor = [int]((node -v).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 20) { throw "Node $(node -v) is too old – install Node 22 LTS (https://nodejs.org) and re-run." }

Write-Host "== dependencies (npm ci)" -ForegroundColor Cyan
npm ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }

Write-Host "== verification (tests + A/B/C app-path benchmark)" -ForegroundColor Cyan
$nodeArgs = @('--import', 'tsx', 'maze/scripts/desktopVerify.ts', '--rounds', $Rounds, '--games', $Games)
if ($Full) { $nodeArgs += '--full' }
node @nodeArgs
$code = $LASTEXITCODE

if (-not $NoBrowser) {
  Write-Host "== browser app path (real UI: card entry, Undo, engine switch, reload, replay download, reset)" -ForegroundColor Cyan
  $chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
              "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe") |
            Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  npm install --no-save --no-audit --no-fund playwright   # not an app dependency; npm ci removes it
  $bArgs = @('--import', 'tsx', 'maze/scripts/browserCheck.ts', '--out', "maze/results/desktop/browser-$env:COMPUTERNAME.json")
  if ($chrome) { $bArgs += @('--chrome', $chrome); Write-Host "using $chrome" } else { npx playwright install chromium }
  node @bArgs
  if ($LASTEXITCODE -ne 0) { $code = 1 }
}
Write-Host ""
Write-Host "Results: maze\results\desktop\verify-*.json / .md  (exit code $code; 0 = no failures)" -ForegroundColor Cyan
Write-Host "To share them:  git add maze/results/desktop; git commit -m `"maze: desktop verification`"; git push origin $branch"
exit $code
