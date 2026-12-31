# Sign GalLauncher.exe with signtool (SHA-256 + RFC 3161 timestamp).
# ASCII only (Windows PowerShell 5.1 reads .ps1 as ANSI without a BOM).
#
# Usage (PFX file):
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/sign.ps1 -Exe E:\Projects\GalLauncher\GalLauncher.exe -Pfx D:\certs\gal.pfx -Password yourpassword
# Usage (certificate installed in the Windows cert store / USB token / cloud HSM):
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/sign.ps1 -Exe E:\Projects\GalLauncher\GalLauncher.exe -Thumbprint <SHA1 thumbprint>
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Pfx = '',
  [string]$Password = '',
  [string]$Thumbprint = '',
  [string]$TimestampUrl = 'http://timestamp.digicert.com'
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $Exe)) { throw "exe not found: $Exe" }
if (-not $Pfx -and -not $Thumbprint) { throw "give -Pfx <file> [-Password <pwd>] or -Thumbprint <SHA1>" }

# locate signtool.exe (newest Windows SDK first)
$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Directory -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending |
  ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
  Where-Object { Test-Path $_ } |
  Select-Object -First 1
if (-not $signtool) {
  $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
  if ($cmd) { $signtool = $cmd.Source }
}
if (-not $signtool) { throw "signtool.exe not found (install the Windows SDK)" }
Write-Host "signtool: $signtool"

$signArgs = @('sign', '/fd', 'sha256', '/tr', $TimestampUrl, '/td', 'sha256', '/d', 'GalLauncher')
if ($Pfx) {
  if (-not (Test-Path $Pfx)) { throw "pfx not found: $Pfx" }
  $signArgs += @('/f', $Pfx)
  if ($Password) { $signArgs += @('/p', $Password) }
} else {
  $signArgs += @('/sha1', $Thumbprint)
}
$signArgs += $Exe
& $signtool @signArgs
if ($LASTEXITCODE -ne 0) { throw "sign failed ($LASTEXITCODE)" }

Write-Host "--- verify ---"
& $signtool verify /pa /v $Exe
if ($LASTEXITCODE -ne 0) {
  Write-Host "WARNING: signature was written, but the certificate chain is not trusted on this machine (expected for a self-signed cert until it is imported into Trusted Root / Trusted Publishers)."
} else {
  Write-Host "OK: signature valid and trusted on this machine."
}
