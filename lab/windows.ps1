param([ValidateSet('Launch','Detached','BuildDesktop','EnableStartup','DisableStartup')][string]$Action = 'Launch')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Node = (Get-Command node -ErrorAction Stop).Source
$Major = [int](& $Node -p 'process.versions.node.split(".")[0]')
if ($Major -lt 24) { throw 'Install Node.js 24.15+ before launching (https://nodejs.org/).' }
if ($Action -eq 'EnableStartup') {
    $Command = '"' + $Node + '" "' + (Join-Path $PSScriptRoot 'launch.mjs') + '"'
    New-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name '52ResearchLab' -Value $Command -PropertyType String -Force | Out-Null
    Write-Host 'Current-user startup enabled. No administrator permission or sleep-setting change.'
    exit
}
if ($Action -eq 'DisableStartup') {
    Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name '52ResearchLab' -ErrorAction SilentlyContinue
    exit
}
if (!(Test-Path (Join-Path $Root 'node_modules'))) { & npm.cmd ci; if ($LASTEXITCODE) { throw 'npm ci failed' } }
& $Node (Join-Path $PSScriptRoot 'build.mjs')
if ($LASTEXITCODE) { throw 'Lab build failed' }
if ($Action -eq 'BuildDesktop') {
    if (!(Get-Command cargo -ErrorAction SilentlyContinue)) { throw 'Install Rust with rustup, MSVC C++ Build Tools and WebView2; see WINDOWS_SETUP.md.' }
    if (!(Get-Command cargo-tauri -ErrorAction SilentlyContinue)) { & cargo install tauri-cli --version '^2' --locked; if ($LASTEXITCODE) { throw 'Tauri CLI install failed' } }
    $Backend = Join-Path $PSScriptRoot 'desktop\backend'
    New-Item -ItemType Directory -Force $Backend | Out-Null
    Copy-Item (Join-Path $PSScriptRoot 'dist\server.mjs'), (Join-Path $PSScriptRoot 'dist\worker.mjs'), (Join-Path $PSScriptRoot 'dist\build.json') $Backend -Force
    $Triple = (& rustc -vV | Select-String '^host:').ToString().Substring(6).Trim()
    New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'desktop\binaries') | Out-Null
    Copy-Item $Node (Join-Path $PSScriptRoot "desktop\binaries\node-$Triple.exe") -Force
    Push-Location (Join-Path $PSScriptRoot 'desktop')
    try { & cargo tauri build; if ($LASTEXITCODE) { throw 'Tauri Windows build failed' } }
    finally { Pop-Location }
    exit
}
if ($Action -eq 'Detached') {
    $Data = Join-Path $env:LOCALAPPDATA '52ResearchLab'
    New-Item -ItemType Directory -Force $Data | Out-Null
    $Process = Start-Process -FilePath $Node -ArgumentList ('"' + (Join-Path $PSScriptRoot 'dist\server.mjs') + '"') -WorkingDirectory $Root -RedirectStandardOutput (Join-Path $Data 'controller.log') -RedirectStandardError (Join-Path $Data 'controller-errors.log') -WindowStyle Hidden -PassThru
    Write-Host "Local research PID $($Process.Id). Open http://127.0.0.1:52152. Use dashboard Stop before closing the process."
} else { & $Node (Join-Path $PSScriptRoot 'dist\server.mjs'); if ($LASTEXITCODE) { throw 'Controller exited with error' } }
