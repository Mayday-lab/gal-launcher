# Build the launcher with the toolchain in E:\Projects\VibeCodingToolkit (nothing on C:).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
# The finished exe is copied to dist\ and published to E:\Projects\GalLauncher (outside the DSH workspace).
$ErrorActionPreference = 'Continue'
$env:RUSTUP_HOME = 'E:\Projects\VibeCodingToolkit\rust\rustup'
$env:CARGO_HOME = 'E:\Projects\VibeCodingToolkit\rust\cargo'
$env:PATH = "$env:CARGO_HOME\bin;$env:PATH"

Set-Location (Join-Path $PSScriptRoot 'src-tauri')
cmd.exe /c "cargo build --release 2>&1"
if ($LASTEXITCODE -ne 0) { Write-Host "build failed ($LASTEXITCODE)"; exit $LASTEXITCODE }

$src = Join-Path $PSScriptRoot 'src-tauri\target\release\gal-launcher.exe'
$dist = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
Copy-Item $src (Join-Path $dist 'GalLauncher.exe') -Force

# Publish next to the user's data. Must live OUTSIDE E:\WorkStudio\ArkAuto: programs run from inside the DSH
# workspace are sandboxed and cannot let games (e.g. Electron apps) write their own AppData folders.
$pub = 'E:\Projects\GalLauncher'
New-Item -ItemType Directory -Force -Path $pub | Out-Null
Copy-Item $src (Join-Path $pub 'GalLauncher.exe') -Force
$out = Join-Path $pub 'GalLauncher.exe'
"{0:N2} MB -> {1}" -f ((Get-Item $out).Length / 1MB), $out

# Optional code signing: set GAL_SIGN_PFX (+ GAL_SIGN_PFX_PASSWORD) or GAL_SIGN_THUMBPRINT before running build.ps1.
if ($env:GAL_SIGN_PFX -or $env:GAL_SIGN_THUMBPRINT) {
  $sign = Join-Path $PSScriptRoot 'tools\sign.ps1'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sign -Exe $out -Pfx $env:GAL_SIGN_PFX -Password $env:GAL_SIGN_PFX_PASSWORD -Thumbprint $env:GAL_SIGN_THUMBPRINT
  if ($LASTEXITCODE -ne 0) { Write-Host "signing failed ($LASTEXITCODE)"; exit $LASTEXITCODE }
  Copy-Item $out (Join-Path $dist 'GalLauncher.exe') -Force
}
