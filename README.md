# Growlog

> **Track what you do. Capture what you learn. Never lose either.**

<p align="center">
  <img src="docs/screenshots/today.png" alt="Growlog Today view" width="900" />
  <br />
  <sub>Plan the day, finish what matters, and keep completed work in view.</sub>
</p>

Growlog brings your tasks, calendar, activity, quick notes, and Markdown vault into one desktop app.

## Features

- **Plan the day** — priorities, drag-to-reorder, recurring tasks, carry-forward work, and one-click completion.
- **Own the calendar** — day, week, and month views, plus a **Today's Ideas** list of notes created today.
- **Build momentum** — a 365-day activity heatmap, streaks, and weekly and monthly completion stats.
- **Capture fast** — open a Markdown quick note from anywhere with **Ctrl+Alt+N**.
- **Keep knowledge** — a WYSIWYG editor over real `.md` files, organized by scope, with images, pins, and **Ctrl+K** search.
- **Stay close** — a pinnable desktop sticky note and **Ctrl+Alt+G** to bring Growlog forward.
- **Make it yours** — light, dark, and automatic themes.

## Screenshots

<table align="center">
  <tr>
    <td align="center" valign="top">
      <img src="docs/screenshots/calendar.png" alt="Growlog calendar with month view and completion stats" width="460" /><br />
      <sub>Month view with completion stats and Today's Ideas.</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/vault.png" alt="Growlog Knowledge Vault editing a Markdown note" width="460" /><br />
      <sub>Focused Markdown editing, organized by scope.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="docs/screenshots/quick-note.png" alt="Growlog quick note window with a Markdown editor" width="350" /><br />
      <sub>A distraction-free note from any app with Ctrl+Alt+N.</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/sticky-note.png" alt="Growlog sticky note desktop widget with pending and completed tasks" width="230" /><br />
      <sub>Pending and completed tasks, pinned on the desktop.</sub>
    </td>
  </tr>
</table>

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

## Project structure

- `src/` — React UI, pages, and the main, quick-note, and sticky-note windows
- `src-tauri/` — Rust backend, SQLite schema and migrations, Markdown vault, tray, and shortcuts
- `docs/` — screenshots and technical notes
- `scripts/` — development and global-hotkey helpers
