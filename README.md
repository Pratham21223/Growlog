# Growlog


<p align="center">
  <img src="docs/screenshots/today.png" alt="Growlog Today view" width="900" />
  <br />
  <sub>Plan the day, finish what matters, and keep completed work in view.</sub>
</p>

> **Track what you do. Capture what you learn. Never lose either.**

## Features

- **Plan the day** — priorities, drag-to-reorder, recurring tasks, carry-forward work, and one-click completion.
- **Own the calendar** — day, week, and month views, plus a **Today's Ideas** list of notes created today.
- **Build momentum** — a 365-day activity heatmap, streaks, and weekly and monthly completion stats.
- **Capture fast** — open a Markdown quick note from anywhere with **Ctrl+Alt+N**.
- **Keep knowledge** — An editor over real `.md` files, organized by scope, with images, pins, and **Ctrl+K** search.
- **Open Markdown anywhere** — use Growlog from the desktop file manager or Android “Open with”; external notes are imported into the vault.
- **Stay close** — a pinnable desktop sticky note and **Ctrl+Alt+G** to bring Growlog forward.
- **Make it yours** — light, dark, and automatic themes.
- **Sync on your Wi-Fi** — desktop and Android discover each other automatically. Local-first changes queue while offline and merge when the devices reconnect.

## Screenshots

<table align="center">
  <tr>
    <td align="center" valign="top">
      <img src="docs/screenshots/calendar.png" alt="Growlog calendar with month view and completion stats" width="460" /><br />
      <sub>Month view with completion stats and Today's Ideas.</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/vault.png" alt="Growlog Knowledge Vault editing a Markdown note" width="460" /><br />
      <sub>Focused Markdown editing, Retrive your notes.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="docs/screenshots/quick-note.png" alt="Growlog quick note window with a Markdown editor" width="350" /><br />
      <sub>Quick Note Ctrl+Alt+N.</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/sticky-note.png" alt="Growlog sticky note desktop widget with pending and completed tasks" width="230" /><br />
      <sub>Tasks, pinned on the desktop.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/activity.png" alt="Growlog activity heatmap with current streak, longest streak, and active days" width="900" /><br />
  <sub>A year of consistency: streaks, active days, and completed work.</sub>
</p>

## Development

Built with Tauri 2, React 19, TypeScript, and SQLite.

Requirements: Node.js 20+, Rust 1.90+, and the Tauri Linux packages (`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`).

```bash
npm install
npm run tauri dev      # run the app
npm test               # frontend tests
cargo test             # Rust tests (from src-tauri)
npm run tauri build    # build the Debian package
```

### Android

Android builds use the same React UI and Rust backend. Install JDK 17, Android SDK
platform/build-tools 37, NDK 27, and the four Rust Android targets, then:

```bash
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
export ANDROID_HOME=$HOME/Android/Sdk
export NDK_HOME=$ANDROID_HOME/ndk/27.0.12077973
npm run tauri android build -- --apk
```

The universal release APK is written under `src-tauri/gen/android/app/build/outputs/apk/`.
For a one-command build (environment detection, local signing key, copy to
`dist/releases/` and `~/Downloads/`), use:

```bash
./scripts/build-android.sh
```

See [docs/SYNC_AND_ANDROID.md](docs/SYNC_AND_ANDROID.md) for the sync protocol,
security model, signing, and device-testing notes.

## Project structure

- `src/` — React UI, pages, and the main, quick-note, and sticky-note windows
- `src-tauri/` — Rust backend, SQLite schema and migrations, Markdown vault, tray, shortcuts, and LAN sync
- `src-tauri/gen/android/` — generated Tauri Android project (launcher, permissions, multicast lock)
- `docs/` — screenshots and technical notes
- `scripts/` — development and global-hotkey helpers
