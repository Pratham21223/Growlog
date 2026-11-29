<#
.SYNOPSIS
  Repairs Growlog global shortcuts on Windows.

.DESCRIPTION
  Growlog keeps running in the notification area so Ctrl+Alt+G (open) and
  Ctrl+Alt+N (quick note) work from any app. The common post-download
  problems are: the app is not running, an old copy is still running, another
  program owns the shortcut, or the autostart registry entry points at a
  deleted copy.

  This script locates Growlog, checks WebView2, probes whether Ctrl+Alt+G and
  Ctrl+Alt+N are already owned by another process, repairs a stale autostart
  entry, restarts Growlog when asked, and starts it hidden when it is not
  running. It never kills a running copy unless you pass -Restart.

.PARAMETER AppPath
  Path to Growlog.exe. Auto-detected by default.

.PARAMETER Diagnose
  Only inspect. Do not start, stop, or repair anything.

.PARAMETER Restart
  Quit the running Growlog and start it again.

.PARAMETER NoLaunch
  Do not start Growlog when it is not running.

.PARAMETER ResetAutostart
  Remove the Growlog value from the current user's Run registry key.

.PARAMETER RemoveDisableFlag
  Remove a user-level GROWLOG_DISABLE_GLOBAL_SHORTCUT=1 variable.

.PARAMETER NoColor
  Disable colored output.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\fix-hotkeys-windows.ps1

.EXAMPLE
  .\scripts\fix-hotkeys-windows.ps1 -Restart

.NOTES
  Exit status: 0 when no fatal problem was found, 1 when Growlog was not
  found or a repair could not be written.
#>

[CmdletBinding()]
param(
  [string]$AppPath,
  [switch]$Diagnose,
  [switch]$Restart,
  [switch]$NoLaunch,
  [switch]$ResetAutostart,
  [switch]$RemoveDisableFlag,
  [switch]$NoColor
)

$script:Changes = 0
$script:Problems = 0
$script:NoColor = [bool]$NoColor

function Write-Step {
  param([string]$Message)
  Write-Host ""
  if ($script:NoColor) {
    Write-Host "==> $Message"
  } else {
    Write-Host "==> $Message" -ForegroundColor Cyan
  }
}

function Write-Ok {
  param([string]$Message)
  if ($script:NoColor) { Write-Host "[ok] $Message" } else { Write-Host "[ok] $Message" -ForegroundColor Green }
}

function Write-Info {
  param([string]$Message)
  Write-Host "[info] $Message"
}

function Write-Warn {
  param([string]$Message)
  $script:Problems = $script:Problems + 1
  if ($script:NoColor) { Write-Host "[warn] $Message" } else { Write-Host "[warn] $Message" -ForegroundColor Yellow }
}

function Write-Changed {
  param([string]$Message)
  $script:Changes = $script:Changes + 1
  if ($script:NoColor) { Write-Host "[fixed] $Message" } else { Write-Host "[fixed] $Message" -ForegroundColor Green }
}

function Stop-WithError {
  param([string]$Message)
  if ($script:NoColor) { Write-Host "[error] $Message" } else { Write-Host "[error] $Message" -ForegroundColor Red }
  exit 1
}

function Get-GrowlogProcess {
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -ieq 'Growlog' })
}

function Get-ProcessPath {
  param([System.Diagnostics.Process]$Process)
  try {
    if ($Process.Path) { return $Process.Path }
  } catch {
  }
  try {
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $($Process.Id)" -ErrorAction Stop
    if ($cim -and $cim.ExecutablePath) { return $cim.ExecutablePath }
  } catch {
  }
  return $null
}

function Resolve-GrowlogExe {
  param([string]$Candidate)
  if ([string]::IsNullOrWhiteSpace($Candidate)) { return $null }
  $Candidate = $Candidate.Trim().Trim('"')
  if (Test-Path -LiteralPath $Candidate -PathType Container) {
    $Candidate = Join-Path $Candidate 'Growlog.exe'
  }
  if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
    return (Resolve-Path -LiteralPath $Candidate).Path
  }
  return $null
}

function Find-Growlog {
  if (-not [string]::IsNullOrWhiteSpace($AppPath)) {
    $resolved = Resolve-GrowlogExe $AppPath
    if (-not $resolved) { Stop-WithError "Growlog was not found at: $AppPath" }
    return $resolved
  }

  foreach ($process in Get-GrowlogProcess) {
    $path = Get-ProcessPath $process
    if ($path -and (Test-Path -LiteralPath $path -PathType Leaf)) { return $path }
  }

  $candidates = @()
  if ($env:LOCALAPPDATA) {
    $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\Growlog\Growlog.exe')
    $candidates += (Join-Path $env:LOCALAPPDATA 'Growlog\Growlog.exe')
  }
  if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'Growlog\Growlog.exe') }
  if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'Growlog\Growlog.exe') }
  if ($env:USERPROFILE) {
    $candidates += (Join-Path $env:USERPROFILE 'Downloads\Growlog.exe')
    $candidates += (Join-Path $env:USERPROFILE 'Downloads\Growlog\Growlog.exe')
    $candidates += (Join-Path $env:USERPROFILE 'Desktop\Growlog.exe')
  }
  if ($PSScriptRoot) {
    $candidates += (Join-Path $PSScriptRoot '..\Growlog.exe')
    $candidates += (Join-Path $PSScriptRoot '..\artifacts\windows-x64\Growlog.exe')
    $candidates += (Join-Path $PSScriptRoot '..\src-tauri\target\release\growlog.exe')
    $candidates += (Join-Path $PSScriptRoot '..\src-tauri\target\release\Growlog.exe')
    $candidates += (Join-Path $PSScriptRoot '..\src-tauri\target\debug\growlog.exe')
  }
  $candidates += (Join-Path (Get-Location).Path 'Growlog.exe')

  foreach ($candidate in $candidates) {
    $resolved = Resolve-GrowlogExe $candidate
    if ($resolved) { return $resolved }
  }

  $uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($root in $uninstallRoots) {
    $entries = Get-ItemProperty -Path $root -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -like '*Growlog*' }
    foreach ($entry in $entries) {
      $icon = $entry.DisplayIcon
      if ($icon) { $icon = $icon -replace ',\d+$', '' }
      foreach ($value in @($icon, $entry.InstallLocation)) {
        $resolved = Resolve-GrowlogExe $value
        if ($resolved) { return $resolved }
      }
    }
  }

  if ($env:USERPROFILE) {
    foreach ($folder in @('Downloads', 'Desktop')) {
      $searchRoot = Join-Path $env:USERPROFILE $folder
      if (-not (Test-Path -LiteralPath $searchRoot -PathType Container)) { continue }
      $found = Get-ChildItem -LiteralPath $searchRoot -Filter 'Growlog.exe' -File -Recurse -Depth 3 -ErrorAction SilentlyContinue |
        Select-Object -First 1
      if ($found) { return $found.FullName }
    }
  }

  return $null
}

function Test-WebView2 {
  $roots = @()
  if (${env:ProgramFiles(x86)}) { $roots += (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\EdgeWebView\Application') }
  if ($env:ProgramFiles) { $roots += (Join-Path $env:ProgramFiles 'Microsoft\EdgeWebView\Application') }
  if ($env:LOCALAPPDATA) { $roots += (Join-Path $env:LOCALAPPDATA 'Microsoft\EdgeWebView\Application') }

  foreach ($root in $roots) {
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
    $exe = Get-ChildItem -LiteralPath $root -Filter 'msedgewebview2.exe' -File -Recurse -Depth 2 -ErrorAction SilentlyContinue |
      Select-Object -First 1
    if ($exe) { return $true }
  }
  return $false
}

function Stop-Growlog {
  $processes = @(Get-GrowlogProcess)
  if ($processes.Count -eq 0) { return }

  Write-Info "Stopping Growlog (pids: $($processes.Id -join ', '))"
  foreach ($process in $processes) {
    try {
      Stop-Process -Id $process.Id -Force -ErrorAction Stop
    } catch {
      Write-Warn "Could not stop pid $($process.Id): $($_.Exception.Message)"
    }
  }
  Start-Sleep -Seconds 2
  if (@(Get-GrowlogProcess).Count -gt 0) {
    Write-Warn "Growlog is still running."
  } else {
    Write-Ok "Growlog stopped."
  }
}

function Add-HotKeyProbeType {
  if (([System.Management.Automation.PSTypeName]'GrowlogHotKeyProbe').Type) { return $true }
  try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class GrowlogHotKeyProbe
{
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
}
"@ -ErrorAction Stop
    return $true
  } catch {
    Write-Warn "Could not compile the shortcut probe: $($_.Exception.Message)"
    return $false
  }
}

function Test-Shortcut {
  param(
    [uint32]$VirtualKey,
    [int]$Id
  )
  try {
    # MOD_ALT (0x0001) + MOD_CONTROL (0x0002) + MOD_NOREPEAT (0x4000).
    # Growlog's global-hotkey backend registers with MOD_NOREPEAT too.
    $registered = [GrowlogHotKeyProbe]::RegisterHotKey([IntPtr]::Zero, $Id, [uint32]0x4003, $VirtualKey)
    if ($registered) {
      [void][GrowlogHotKeyProbe]::UnregisterHotKey([IntPtr]::Zero, $Id)
      return [pscustomobject]@{ Free = $true; Error = 0 }
    }
    $code = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    return [pscustomobject]@{ Free = $false; Error = $code }
  } catch {
    return [pscustomobject]@{ Free = $null; Error = $_.Exception.Message }
  }
}

function Get-ShortcutState {
  # Ctrl+Alt, G = 0x47, N = 0x4E.
  $open = Test-Shortcut -VirtualKey 0x47 -Id 0xB001
  $note = Test-Shortcut -VirtualKey 0x4E -Id 0xB002
  return [pscustomobject]@{ Open = $open; Note = $note }
}

function Show-ShortcutState {
  param(
    [string]$Label,
    [object]$State
  )
  if ($State.Open.Free -eq $true) {
    Write-Ok "$Label Ctrl+Alt+G is free."
  } elseif ($State.Open.Free -eq $false) {
    Write-Info "$Label Ctrl+Alt+G is claimed (Win32 error $($State.Open.Error))."
  } else {
    Write-Warn "$Label Ctrl+Alt+G could not be tested: $($State.Open.Error)"
  }

  if ($State.Note.Free -eq $true) {
    Write-Ok "$Label Ctrl+Alt+N is free."
  } elseif ($State.Note.Free -eq $false) {
    Write-Info "$Label Ctrl+Alt+N is claimed (Win32 error $($State.Note.Error))."
  } else {
    Write-Warn "$Label Ctrl+Alt+N could not be tested: $($State.Note.Error)"
  }
}

function Show-PossibleConflicts {
  Write-Warn "At least one shortcut combination is already owned by another process."
  $patterns = 'PowerToys|AutoHotkey|ShareX|Snipaste|OneDrive|Discord|Razer|Logitech|LGHUB|Greenshot|NVIDIA'
  $names = @(Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessName -match $patterns } |
    Select-Object -ExpandProperty ProcessName -Unique)
  if ($names.Count -gt 0) {
    Write-Info "Running programs that often own keyboard shortcuts: $($names -join ', ')"
  }
  Write-Info "If a combination is already owned, close or rebind the other program."
  Write-Info "Growlog's triggers are fixed at Ctrl+Alt+G and Ctrl+Alt+N."
}

function Repair-Autostart {
  param([string]$Exe)
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $value = $null
  try {
    $value = (Get-ItemProperty -Path $runKey -Name 'Growlog' -ErrorAction Stop).Growlog
  } catch {
    $value = $null
  }

  if ($ResetAutostart) {
    if ([string]::IsNullOrWhiteSpace($value)) {
      Write-Info "Autostart is already disabled."
    } elseif ($Diagnose) {
      Write-Warn "Autostart would be removed."
    } else {
      Remove-ItemProperty -Path $runKey -Name 'Growlog' -ErrorAction SilentlyContinue
      Write-Changed "Removed the Growlog autostart registry value."
    }
    return
  }

  if ([string]::IsNullOrWhiteSpace($value)) {
    Write-Info "Autostart is not enabled. Turn it on in Settings -> Startup & tray."
    return
  }

  $autoExe = $null
  if ($value -match '^\s*"([^"]+)"') {
    $autoExe = $Matches[1]
  } elseif ($value -match '^\s*(\S+)') {
    $autoExe = $Matches[1]
  }
  if ([string]::IsNullOrWhiteSpace($autoExe)) {
    Write-Warn "Could not parse the autostart command: $value"
    return
  }

  if (Test-Path -LiteralPath $autoExe -PathType Leaf) {
    Write-Info "Autostart entry is valid: $autoExe"
    if ($autoExe -ne $Exe) {
      Write-Info "Autostart uses a different Growlog build; leaving it unchanged."
    }
    return
  }

  if ($Diagnose) {
    Write-Warn "Autostart points at a missing binary: $autoExe"
    return
  }

  Set-ItemProperty -Path $runKey -Name 'Growlog' -Value ('"{0}" --hidden' -f $Exe)
  Write-Changed "Repaired the autostart entry to use $Exe"
}

function Report-DisableFlag {
  $found = $false
  foreach ($scope in @('Process', 'User', 'Machine')) {
    $value = [Environment]::GetEnvironmentVariable('GROWLOG_DISABLE_GLOBAL_SHORTCUT', $scope)
    if ($value -eq '1') {
      Write-Warn "GROWLOG_DISABLE_GLOBAL_SHORTCUT=1 is set in the $scope environment."
      $found = $true
    }
  }
  if (-not $found) { Write-Ok "GROWLOG_DISABLE_GLOBAL_SHORTCUT is not set." }

  if (-not $RemoveDisableFlag) { return }
  if ($Diagnose) {
    Write-Warn "The disable flag would be removed (run without -Diagnose)."
    return
  }
  foreach ($scope in @('Process', 'User')) {
    $value = [Environment]::GetEnvironmentVariable('GROWLOG_DISABLE_GLOBAL_SHORTCUT', $scope)
    if ($value -eq '1') {
      [Environment]::SetEnvironmentVariable('GROWLOG_DISABLE_GLOBAL_SHORTCUT', $null, $scope)
      Write-Changed "Cleared GROWLOG_DISABLE_GLOBAL_SHORTCUT from the $scope environment."
    }
  }
  $machine = [Environment]::GetEnvironmentVariable('GROWLOG_DISABLE_GLOBAL_SHORTCUT', 'Machine')
  if ($machine -eq '1') {
    Write-Warn "The Machine-level disable flag needs an elevated shell to remove."
  }
}

function Start-Growlog {
  param([string]$Exe)
  if ($Diagnose) { return $false }

  $outLog = Join-Path $env:TEMP 'growlog-hotkey-repair.out.log'
  $errLog = Join-Path $env:TEMP 'growlog-hotkey-repair.err.log'
  Remove-Item -LiteralPath $outLog, $errLog -Force -ErrorAction SilentlyContinue

  $startArgs = @{
    FilePath = $Exe
    RedirectStandardOutput = $outLog
    RedirectStandardError = $errLog
    PassThru = $true
    ErrorAction = 'Stop'
  }

  Write-Info "Starting Growlog hidden; the notification-area icon keeps it available."
  try {
    $process = Start-Process @startArgs -ArgumentList @('--hidden')
  } catch {
    Write-Warn "Could not start Growlog: $($_.Exception.Message)"
    return $false
  }

  Start-Sleep -Seconds 3
  if (Get-Process -Id $process.Id -ErrorAction SilentlyContinue) {
    Write-Ok "Growlog is running."
    $lines = @()
    foreach ($log in @($errLog, $outLog)) {
      if (Test-Path -LiteralPath $log) {
        $lines += @(Get-Content -LiteralPath $log -ErrorAction SilentlyContinue |
          Select-String -Pattern 'shortcut|portal|global' |
          Select-Object -First 20 |
          ForEach-Object { $_.Line })
      }
    }
    if ($lines.Count -gt 0) {
      Write-Info "Shortcut startup log:"
      foreach ($line in $lines) { Write-Host "    $line" }
      if ($lines -match 'portal') { Write-Warn "The log mentions the portal; Windows should use the native plugin." }
    } else {
      Write-Info "No shortcut startup log was captured. Check Settings -> Global shortcuts inside Growlog."
    }
    return $true
  }

  Write-Warn "Growlog exited during startup."
  foreach ($log in @($errLog, $outLog)) {
    if (Test-Path -LiteralPath $log) {
      $tail = @(Get-Content -LiteralPath $log -ErrorAction SilentlyContinue | Select-Object -Last 30)
      if ($tail.Count -gt 0) {
        Write-Info "Last output from ${log}:"
        foreach ($line in $tail) { Write-Host "    $line" }
      }
    }
  }
  return $false
}

function Test-PortableLocation {
  param([string]$Exe)
  if ($Exe -match '\\Downloads\\') {
    Write-Warn "Growlog is running from Downloads. Windows cleanup can remove it; move the folder somewhere permanent."
    Write-Info "If it is removed, the autostart entry and both shortcuts stop working."
  }
}

# ---------------------------------------------------------------------------
Write-Step "Locating Growlog"
$exe = Find-Growlog
if (-not $exe) {
  Stop-WithError "Could not find Growlog.exe. Pass it with: -AppPath 'C:\path\to\Growlog.exe'"
}
Write-Ok "Found: $exe"
Test-PortableLocation $exe

Write-Step "Checking WebView2"
if (Test-WebView2) {
  Write-Ok "Microsoft Edge WebView2 Runtime is installed."
} else {
  Write-Warn "WebView2 Runtime was not found. Install it from Microsoft if Growlog does not open."
}

Write-Step "Checking environment"
Report-DisableFlag

Write-Step "Checking the running instance"
$running = @(Get-GrowlogProcess)
if ($running.Count -gt 0) {
  foreach ($process in $running) {
    $path = Get-ProcessPath $process
    if ($path) {
      $displayPath = $path
    } else {
      $displayPath = 'unknown path'
    }
    Write-Info "Running pid $($process.Id): $displayPath"
    if ($path -and ($path -ne $exe)) {
      Write-Warn "A different Growlog build is running. Use -Restart to switch to $exe."
    }
  }
} else {
  Write-Info "Growlog is not running. Hotkeys only work while it is running in the notification area."
}

$probeReady = Add-HotKeyProbeType
$before = $null
if ($probeReady -and $running.Count -gt 0 -and (-not $Restart -or $Diagnose)) {
  Write-Step "Testing shortcut availability"
  $before = Get-ShortcutState
  Show-ShortcutState "Now:" $before
  if ($before.Open.Free -eq $true -or $before.Note.Free -eq $true) {
    Write-Warn "Growlog is running but at least one shortcut is still free; it did not register both."
    Write-Info "Rerun with -Restart to stop it, verify the shortcuts are free, and start it again."
  } else {
    Write-Info "Both combinations are claimed while Growlog runs. Run with -Restart to verify ownership."
  }
}

if ($Restart -and $running.Count -gt 0) {
  if ($Diagnose) {
    Write-Warn "-Restart is ignored with -Diagnose."
  } else {
    Stop-Growlog
    $running = @(Get-GrowlogProcess)
    if ($probeReady) {
      Write-Step "Testing shortcut availability after stopping Growlog"
      $before = Get-ShortcutState
      Show-ShortcutState "After stop:" $before
      if ($before.Open.Free -eq $false -or $before.Note.Free -eq $false) {
        Show-PossibleConflicts
      }
    }
  }
} elseif ($probeReady -and $running.Count -eq 0) {
  Write-Step "Testing shortcut availability"
  $before = Get-ShortcutState
  Show-ShortcutState "Now:" $before
  if ($before.Open.Free -eq $false -or $before.Note.Free -eq $false) {
    Show-PossibleConflicts
  }
}

Write-Step "Repairing autostart"
Repair-Autostart $exe

if (-not $Diagnose -and $running.Count -eq 0 -and -not $NoLaunch) {
  Write-Step "Starting Growlog"
  $started = Start-Growlog $exe
  if ($started -and $probeReady) {
    Write-Step "Verifying shortcut ownership"
    $after = Get-ShortcutState
    Show-ShortcutState "After start:" $after
    if ($after.Open.Free -eq $true -or $after.Note.Free -eq $true) {
      Write-Warn "At least one shortcut is still free after startup; Growlog did not register it."
    } elseif ($before -and ($before.Open.Free -eq $false -or $before.Note.Free -eq $false)) {
      Write-Info "The combinations were already owned before launch, so ownership is still ambiguous."
    } else {
      Write-Ok "Both shortcuts are now claimed by a running process."
    }
  }
}

Write-Step "Summary"
if ($script:Problems -eq 0 -and $script:Changes -eq 0) {
  Write-Ok "No changes were needed from this script."
} else {
  Write-Info "Changes applied: $($script:Changes)"
  Write-Info "Warnings: $($script:Problems)"
}
Write-Host ""
Write-Host "Verify in Growlog: Settings -> Global shortcuts."
Write-Host "Expected: Ctrl+Alt+G opens Growlog and Ctrl+Alt+N opens a quick note."
if (@(Get-GrowlogProcess).Count -gt 0) {
  Write-Host "Growlog is running now. If you changed the executable or autostart path,"
  Write-Host "rerun this script with -Restart."
}
Write-Host "If the shortcuts still do not respond, rerun with -Restart and close any"
Write-Host "program that may own Ctrl+Alt+G or Ctrl+Alt+N."
Write-Host "Startup logs: $env:TEMP\growlog-hotkey-repair.out.log and .err.log"
exit 0
