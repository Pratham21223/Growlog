# Global shortcut troubleshooting

Growlog's global triggers are:

| Action | Linux / Windows | macOS |
|---|---|---|
| Open Growlog | `Ctrl+Alt+G` | `Cmd+Option+G` |
| New quick note | `Ctrl+Alt+N` | `Cmd+Option+N` |

They only work while Growlog is running. Closing the main window hides it to the
tray/menu bar rather than stopping the process. If the process is not running,
start Growlog and try again.

Each script below is safe by default. They diagnose the common post-download
problems, repair the desktop/login/autostart integration, and start Growlog if
it is not running. A running copy is only restarted with the explicit restart
option.

## Linux

```bash
./scripts/fix-hotkeys-linux.sh
```

Useful variants:

```bash
./scripts/fix-hotkeys-linux.sh --diagnose     # inspect only
./scripts/fix-hotkeys-linux.sh --restart      # quit and relaunch
./scripts/fix-hotkeys-linux.sh --reset-shortcuts
./scripts/fix-hotkeys-linux.sh --app /path/to/Growlog.AppImage
```

The most common cause on a downloaded portable tarball or AppImage is a missing
portal desktop entry. On Wayland, Growlog identifies itself to
`xdg-desktop-portal` as `dev.growlog`, so the portal needs a matching
`dev.growlog.desktop` file. The portable archive only ships `Growlog.desktop`,
which is a different filename. The script installs a hidden
`~/.local/share/applications/dev.growlog.desktop` that points at the detected
binary.

Other checks the script performs:

- Wayland vs X11 session detection.
- `org.freedesktop.portal.GlobalShortcuts` version and portal backend.
- KDE's saved bindings in `~/.config/kglobalshortcutsrc`; empty/disabled
  bindings can be reset so KDE asks for approval again.
- Other KDE actions that already use `Ctrl+Alt+G` or `Ctrl+Alt+N`.
- A stale `~/.config/autostart/growlog.desktop` path after moving or deleting
  the downloaded build.
- `GROWLOG_DISABLE_GLOBAL_SHORTCUT=1` in the environment or shell profiles.

The `.deb` package already installs the required hidden desktop entry. If the
shortcut still fails on KDE Wayland, check the portal version:

```bash
gdbus call --session --dest org.freedesktop.portal.Desktop \
  --object-path /org/freedesktop/portal/desktop \
  --method org.freedesktop.DBus.Properties.Get \
  org.freedesktop.portal.GlobalShortcuts version
```

`(uint32 2)` means the interface is available. GNOME Wayland needs GNOME 48+
for `GlobalShortcuts`; older releases need an X11 session or a desktop-level
custom shortcut.

## Windows

Windows does not run `.sh` files natively. Use the PowerShell script directly
or double-click the batch wrapper:

```bat
scripts\fix-hotkeys-windows.bat
```

Or from PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\fix-hotkeys-windows.ps1
```

Useful variants:

```powershell
.\scripts\fix-hotkeys-windows.ps1 -Diagnose
.\scripts\fix-hotkeys-windows.ps1 -Restart
.\scripts\fix-hotkeys-windows.ps1 -AppPath 'C:\path\to\Growlog.exe'
.\scripts\fix-hotkeys-windows.ps1 -RemoveDisableFlag
```

The script:

- Finds the running or installed `Growlog.exe`, including the portable ZIP.
- Checks for the WebView2 Runtime.
- Probes `Ctrl+Alt+G` and `Ctrl+Alt+N` with `RegisterHotKey` to see whether
  another process already owns them. With `-Restart`, it stops Growlog, checks
  whether the combinations are free, then starts Growlog and verifies that the
  combinations are claimed again.
- Repairs a `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Growlog` entry
  that points at a deleted or moved executable.
- Detects `GROWLOG_DISABLE_GLOBAL_SHORTCUT=1` in the process, user, or machine
  environment.
- Prints recent startup log lines from `%TEMP%\growlog-hotkey-repair.*.log`.

If a combination is owned by another program, close that program or change its
shortcut. Growlog's two triggers are currently fixed.

Running the portable ZIP directly from `Downloads` also leaves the app and its
autostart entry in a folder Windows may clean up. Move the folder somewhere
permanent, such as `%LOCALAPPDATA%\Programs\Growlog`, or use the installer.

## macOS

```bash
./scripts/fix-hotkeys-macos.sh
```

Useful variants:

```bash
./scripts/fix-hotkeys-macos.sh --diagnose
./scripts/fix-hotkeys-macos.sh --restart
./scripts/fix-hotkeys-macos.sh --install
./scripts/fix-hotkeys-macos.sh --dequarantine
```

The script:

- Locates `Growlog.app` in `/Applications`, `~/Applications`, a mounted DMG, or
  through Spotlight.
- Checks for App Translocation and warns when the app is still on the DMG or in
  `Downloads`. `--install` copies it to `/Applications` (or `~/Applications`
  when `/Applications` is not writable).
- Reports the quarantine attribute and Gatekeeper assessment. `--dequarantine`
  removes `com.apple.quarantine` if you trust the download.
- Repairs a stale `~/Library/LaunchAgents/dev.growlog.plist` executable path.
- Lists keyboard utilities that may own `Cmd+Option+G` or `Cmd+Option+N`.
- Shows recent shortcut-related unified log lines.

Growlog uses Carbon global hotkeys on macOS. **Accessibility permission is not
required for these two shortcuts**; granting it will not fix a registration
conflict. If the app is running and the shortcuts still fail, restart it with
`--restart` and check for another app using the same combination.

## Manual checks

### Is Growlog actually running?

- Linux: `pgrep -a growlog`
- Windows: `Get-Process Growlog`
- macOS: `pgrep -fl Growlog`

A closed window is not a stopped app. Quit from the tray/menu bar to stop it.

### Does Settings show a registration error?

Open **Settings → Global shortcuts**. A successful registration shows
`Registered · portal` on Wayland or `Registered · plugin` on X11, Windows, and
macOS. The failure message includes the portal or OS error.

### Linux: verify the desktop identity

```bash
ls -l ~/.local/share/applications/dev.growlog.desktop
ls -l /usr/share/applications/dev.growlog.desktop
```

The file must be named exactly `dev.growlog.desktop` and its `Exec=` must point
at an executable Growlog binary. The fix script writes this file for portable
installs.

### Windows: verify the autostart entry

```powershell
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name Growlog
```

The value should be `"C:\path\to\Growlog.exe" --hidden`.

### macOS: verify the login item

```bash
/usr/libexec/PlistBuddy -c 'Print :ProgramArguments:0' \
  ~/Library/LaunchAgents/dev.growlog.plist
```

The path must exist and be executable.

## Reporting a problem

Include:

- Operating system and version, desktop environment, and session type
  (Wayland or X11) on Linux.
- The output of the relevant fix script with `--diagnose` / `-Diagnose`.
- What **Settings → Global shortcuts** says.
- Whether Growlog is running in the tray/menu bar at the time.
- Any error from the startup log or the portal command above.
