# Build the self-test variant (feature "e2e") and place it in testdata\ for tools/selftest.mjs.
# ASCII only (Windows PowerShell 5.1 reads .ps1 as ANSI without a BOM).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools/build-selftest.ps1
$ErrorActionPreference = 'Continue'
$env:RUSTUP_HOME = 'E:\Projects\VibeCodingToolkit\rust\rustup'
$env:CARGO_HOME = 'E:\Projects\VibeCodingToolkit\rust\cargo'
$env:PATH = "$env:CARGO_HOME\bin;$env:PATH"

Set-Location (Join-Path $PSScriptRoot '..\src-tauri')
cmd.exe /c "cargo build --release --features e2e 2>&1"
if ($LASTEXITCODE -ne 0) { Write-Host "build failed ($LASTEXITCODE)"; exit $LASTEXITCODE }
Copy-Item 'target\release\gal-launcher.exe' '..\testdata\gal-launcher-selftest.exe' -Force
Write-Host "ok -> testdata\gal-launcher-selftest.exe"
