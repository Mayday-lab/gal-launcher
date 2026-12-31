# Wait for the native folder-picker dialog (a standard "#32770" dialog window) of process -ProcId to appear, then close it
# (same as the user pressing Cancel). ASCII only (Windows PowerShell 5.1 reads .ps1 as ANSI without a BOM).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools/close-dialog.ps1 -ProcId 1234 -TimeoutSec 40
param([int]$ProcId, [int]$TimeoutSec = 40)

Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinEnum {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
}
'@

$deadline = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $deadline) {
  $script:hit = [IntPtr]::Zero
  $script:hitTitle = ''
  $cb = [WinEnum+EnumProc]{
    param($h, $l)
    $owner = [uint32]0
    [WinEnum]::GetWindowThreadProcessId($h, [ref]$owner) | Out-Null
    if ($owner -eq $ProcId -and [WinEnum]::IsWindowVisible($h)) {
      $c = New-Object System.Text.StringBuilder 256
      [WinEnum]::GetClassNameW($h, $c, 256) | Out-Null
      if ($c.ToString() -eq '#32770') {
        $t = New-Object System.Text.StringBuilder 256
        [WinEnum]::GetWindowTextW($h, $t, 256) | Out-Null
        $script:hit = $h
        $script:hitTitle = $t.ToString()
        return $false
      }
    }
    return $true
  }
  [WinEnum]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
  if ($script:hit -ne [IntPtr]::Zero) {
    Start-Sleep -Milliseconds 800
    [WinEnum]::PostMessageW($script:hit, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    "closed:$($script:hitTitle)"
    exit 0
  }
  Start-Sleep -Milliseconds 300
}
"notfound"
exit 1
