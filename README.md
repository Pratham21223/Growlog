# Growlog

> **Track what you do. Capture what you learn. Never lose either.**

Growlog is a local-first desktop workspace: a daily task manager with priorities, a calendar, an activity heatmap and streaks, recurring tasks with carry-forward, a global quick-note window, and a plain-Markdown knowledge vault. Everything runs on your machine. There is no account, no cloud, and no telemetry.

**Status: Growlog 0.1.0 — feature-complete desktop release.** The app is built and smoke-tested on Linux. Windows and macOS bundle targets, autostart, and shortcut handling are configured in the tree and exercised by CI; they have not yet been run on those operating systems.

## Highlights

- **Today** — a task-only view with a personal greeting, a rerollable thought of the day, priority flags, carry-forward work, drag-to-reorder tasks, and double-click editing.
- **Calendar** — day, week, and month views over the same task data, with a live completion strip for the selected day, week, and month.
- **Activity** — a rolling 365-day contribution heatmap ending today, daily details, and current/longest streaks.
- **Recurring tasks** — daily or selected-weekday rules that generate independent occurrences. Pause, resume, or stop a rule without losing history.
- **Quick note** — press **Ctrl+Alt+N** (**Cmd+Alt+N** on macOS) from anywhere, write in a WYSIWYG Markdown editor, choose an optional scope, and save. **Ctrl+Alt+G** brings the main window forward. Both are listed in Settings.
- **Knowledge vault** — real `.md` files in scope folders, WYSIWYG editing with Notion-style block drag/reorder, pinned notes, recently viewed notes, inline images, trash, and reconciliation with files edited elsewhere.
- **Search** — press **Ctrl+K** to search task titles and note content from anywhere.
- **Collapsible sidebar** — toggle it with **Ctrl+B**, the titlebar button, or the handle on its edge. The choice persists.
- **Backups** — local ZIP backups of the database, vault, attachments, and trash, with a staged restore flow and per-backup deletion.
- **Desktop integration** — custom titlebar, rounded transparent window frame, system tray, start-at-login, a desktop-layer sticky-note task widget when closing or minimizing (not always-on-top and hidden from the taskbar), with pending and completed tasks, editable display name, light/dark themes, and text-size presets (Medium is 110%).

## Stack

- **Desktop:** Tauri 2 (Rust), Linux primary; Windows/macOS bundle configs included
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, TanStack Query
- **Editor:** Milkdown Crepe (WYSIWYG Markdown)
- **Database:** SQLite via `rusqlite` (bundled), migrations, FTS5
- **Notes:** plain Markdown files plus local attachment files
- **Global shortcut:** XDG Desktop Portal `GlobalShortcuts` on Linux Wayland; native plugin on Linux X11, Windows, and macOS
- **Offline:** no runtime network dependency

Architecture and design records:

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/DECISIONS.md`](docs/DECISIONS.md)
- [`docs/ROADMAP.md`](docs/ROADMAP.md)
- Product requirements: [`implementation.md`](implementation.md)

## Build requirements (Linux)

- Node.js 20+ and npm
- Rust 1.90+ (Tauri 2.12)
- WebKitGTK 4.1, GTK 3, librsvg, OpenSSL, AppIndicator

On Kubuntu/Ubuntu:

```bash
sudo apt install build-essential libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libssl-dev
```

## Development

```bash
npm install
npm run tauri dev
```

Development builds use separate data:

| Data | Dev path |
|---|---|
| Database | `~/.local/share/dev.growlog.dev/growlog.sqlite3` |
| Vault | `~/Growlog-Dev/` |

On Wayland, install the development desktop entry once so the portal can identify the app:

```bash
./scripts/install-dev-portal.sh
```

Approve KDE's **Global Shortcuts Requested** dialog on first launch. After that, **Ctrl+Alt+G** opens Growlog and **Ctrl+Alt+N** opens a quick note from any app. Remove the dev entry with `./scripts/remove-dev-portal.sh`.

### Useful commands

```bash
npm run build          # type-check + production frontend build
npm run check          # type-check only
npm test               # frontend unit tests
cargo test             # Rust unit/integration tests (run in src-tauri)
cargo check            # Rust compile check
npm run tauri build    # platform bundle (Linux: .deb)
```

Platform bundle targets live next to the main Tauri config:

- `tauri.linux.conf.json` → `.deb`
- `tauri.windows.conf.json` → NSIS and MSI
- `tauri.macos.conf.json` → `.app` and `.dmg`

The GitHub Actions workflow at `.github/workflows/build.yml` builds all three on tagged releases. The macOS job produces a universal (Apple Silicon + Intel) `.dmg`.

## Production install

Build and install the Debian package:

```bash
npm run tauri build
sudo apt install ./src-tauri/target/release/bundle/deb/Growlog_0.1.0_amd64.deb
```

The package installs the `growlog` binary, icons, and desktop entries. Launch **Growlog** from the app menu or run `growlog`.

Release data locations:

| Data | Default path |
|---|---|
| SQLite database | `~/.local/share/dev.growlog/growlog.sqlite3` |
| Logs, backups, restore staging | `~/.local/share/dev.growlog/` |
| Markdown vault | `~/Growlog/` |
| Attachments | `~/Growlog/Attachments/<note-id>/` |
| Deleted notes | `~/Growlog/.trash/` |

Set `GROWLOG_VAULT_PATH` to override the vault for a run, or change it in **Settings → Markdown vault**. Growlog moves existing notes, attachments, and trash to the new folder; choose an empty target and keep a backup first.

## Global quick note shortcut

The default triggers are **Ctrl+Alt+G** to open Growlog and **Ctrl+Alt+N** to start a quick note (**Cmd+Alt+G** / **Cmd+Alt+N** on macOS). Both can be checked in **Settings → Global shortcuts**, and a quick note can also be opened with the button there.

On Linux Wayland, Growlog uses the XDG `GlobalShortcuts` portal. X11 sessions, including XWayland with an X11 display, use the native global-shortcut plugin. Application identity matters for the Wayland portal: the app ID must have a matching `.desktop` file.

- Packaged builds use `dev.growlog`; the package installs the required desktop entries.
- Development builds use `dev.growlog.dev`; `scripts/install-dev-portal.sh` installs the launcher.

Windows and macOS use `tauri-plugin-global-shortcut` through the same shortcut handler. Autostart is implemented with the registry on Windows and a LaunchAgent on macOS; Linux uses an XDG autostart entry. GNOME Wayland needs GNOME 48+ (or another desktop with the GlobalShortcuts portal); older GNOME Wayland sessions can use an X11 session or a desktop-level custom shortcut.

If the shortcut does not activate, check the portal version:

```bash
gdbus call --session --dest org.freedesktop.portal.Desktop \
  --object-path /org/freedesktop/portal/desktop \
  --method org.freedesktop.DBus.Properties.Get \
  org.freedesktop.portal.GlobalShortcuts version
```

`(uint32 2)` means the interface is available. Check what KDE saw:

```bash
journalctl --user --since '5 minutes ago' | grep GlobalShortcuts
```

AppImages may need their desktop entry integrated before the portal can identify them. The `.deb` package is the recommended Linux install.

### Hotkeys not working after downloading?

The portable Linux tarball and some AppImages do not install the
`dev.growlog.desktop` file the Wayland portal needs, so the shortcut session is
rejected even though Growlog runs. Run the repair script for your platform:

```bash
# Linux (installs the portal entry, checks the portal/KDE, repairs autostart)
./scripts/fix-hotkeys-linux.sh

# macOS (checks the login item, quarantine, and restarts the app)
./scripts/fix-hotkeys-macos.sh
```

On Windows, use the PowerShell script or double-click the batch wrapper:

```bat
scripts\fix-hotkeys-windows.bat
```

Add `--restart` (Linux/macOS) or `-Restart` (Windows) if Growlog is already
running and needs to re-register the shortcuts. Full diagnostics and manual
checks are in [`docs/HOTKEYS.md`](docs/HOTKEYS.md).

## Privacy and data ownership

- No account, telemetry, analytics, cloud, or external API.
- All core features work offline.
- Notes are ordinary Markdown files; attachments are ordinary files.
- Backups are local ZIP files containing the database and vault.
- Closing the main window keeps Growlog in the tray so quick capture still works. Quit from the tray menu to stop it completely.

## Project layout

```
src/                 React app, pages, components, styles
src/capture.tsx      Independent quick-note window entry
src-tauri/           Rust backend, SQLite, vault, portal, tray, packaging
docs/                Architecture, decisions, roadmap
scripts/             Dev portal helpers and global-hotkey repair scripts
```

## License

Private project. All rights reserved.
