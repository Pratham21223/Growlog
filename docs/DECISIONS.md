# Growlog — Architecture Decision Record

This file records decisions that affect the product or are expensive to reverse. Each entry includes context, decision, consequences, and alternatives.

Status values: **Proposed**, **Accepted**, **Superseded**.

---

## ADR-001 — Desktop stack: Tauri 2 + React 19 + TypeScript

**Status:** Accepted (Phase 0)

**Context:** The project requires a distributable Linux desktop app, a polished keyboard-friendly UI, and native integrations (global shortcut, always-on-top capture window, filesystem, SQLite).

**Decision:** Use Tauri 2 with a Rust backend and a React 19 + TypeScript + Vite 8 frontend. Pin Tauri 2.x (current 2.12.x); Tauri 3 is alpha and out of scope.

**Consequences:**
- Small native bundles and strong filesystem control.
- Linux rendering uses WebKitGTK, so Chromium-only features must be avoided.
- Rust domain logic is independently testable.
- Frontend ecosystem provides mature Markdown/editor tooling.

**Alternatives rejected:** Electron (too heavy), Flutter (weaker Markdown ecosystem), Rust-native UI (slower UI iteration, weaker editor support).

---

## ADR-002 — SQLite access through `rusqlite`, not `tauri-plugin-sql`

**Status:** Accepted

**Context:** Structured data must be local, transactional, migratable, and backed up. Domain logic must not live in UI components.

**Decision:** Use `rusqlite` with the `bundled` feature and `rusqlite_migration`. A single `Mutex<Connection>` is managed by Tauri state. The frontend uses typed commands only; it never executes SQL.

**Consequences:**
- Full control over transactions, WAL, FTS5, and online backup.
- Domain/persistence boundaries remain enforceable.
- Slightly more Rust code than the SQL plugin.
- Personal-scale concurrency makes a connection pool unnecessary.

**Alternatives rejected:** `tauri-plugin-sql` (SQL in frontend), `sqlx` (async complexity for a single-user app), ORM (over-engineering).

---

## ADR-003 — Dates and completion attribution

**Status:** Accepted

**Context:** Heatmaps and streaks must use the user's local calendar day, while exact completion instants should be preserved. Timezone changes must not silently rewrite history.

**Decision:**
- Store date-only fields (`scheduled_date`, `original_scheduled_date`, `completed_on`, start/end dates) as local `YYYY-MM-DD`.
- Store instants (`completed_at`, `created_at`, `updated_at`) as ISO-8601 UTC.
- On completion, write both `completed_at` (UTC now) and `completed_on` (local date now).
- Heatmap and streak queries use `completed_on`.
- Never recompute `completed_on` for existing rows just because the system timezone changes.

**Consequences:** Stable history; requires care in tests and date arithmetic (no string comparison for ranges).

---

## ADR-004 — Recurrence: rule definitions + task occurrences

**Status:** Accepted

**Context:** Recurring tasks must generate independent occurrences, preserve history, avoid duplicates, and support missed days when the app was closed.

**Decision:**
- `recurrence_rules` describes the schedule.
- Each occurrence is a normal `tasks` row with `recurrence_rule_id` and an immutable `original_scheduled_date`.
- A unique partial index on `(recurrence_rule_id, original_scheduled_date)` prevents duplicates.
- A `generated_through` cursor makes generation incremental.
- Generation runs at startup, on local-date change, and on focus, through **today** only.
- `INSERT OR IGNORE` plus the unique index is the final idempotency guard.
- Paused days are skipped on resume. Stopping a rule preserves all existing occurrences.

**Consequences:**
- Each occurrence can be completed, edited, rescheduled, or carried independently.
- Rule edits never rewrite historical occurrences.
- Future calendar dates do not show materialized recurring tasks until the date arrives. This is an accepted MVP trade-off; a read-only projection can be added later.

**Alternatives rejected:** Storing recurrence as a property of one task (cannot track independent occurrences), generating all future dates (rule edits become destructive), virtual occurrences without task rows (completion/history becomes complicated).

---

## ADR-005 — Carry-forward is computed, not materialized

**Status:** Accepted

**Context:** Missed recurring tasks must carry forward without silently changing original dates, and the system must be idempotent across restarts.

**Definition:**
- `original_scheduled_date`: never changes; the occurrence date.
- `scheduled_date`: changes only when the user explicitly reschedules.
- Carry-forward: pending tasks with `scheduled_date < today` are shown in Today's carried section. `days_pending = today - scheduled_date`.

**Decision:** Do not run a background job that moves overdue tasks. Query them as overdue and display them with a carried indicator. Completion writes today's `completed_on`.

**Consequences:**
- No write amplification or duplicate carry-forward jobs.
- Calendar history remains accurate; the task still belongs to its scheduled day.
- The same pending record can appear in a historical day view and in Today's carried section (intentional).
- "How long pending" is derived, never stale.

---

## ADR-006 — Notes are files; SQLite is metadata + index

**Status:** Accepted

**Context:** Notes must remain accessible in Obsidian/VS Code, survive app failure, and be searchable quickly.

**Decision:**
- Note content lives in `vault/**/*.md`.
- YAML frontmatter carries a stable `growlog_id`, title, scope slug, timestamps, and archive flag.
- SQLite stores metadata, paths, attachment rows, and an FTS5 index.
- Writes are file-first, atomic (temp + rename), then database.
- Startup/reconciliation scans the vault, imports new files, updates metadata for external edits, and marks missing files without deleting rows.
- Deletion moves files to `vault/.trash/`.
- Scope folder names use immutable slugs.

**Consequences:**
- Users can leave the app and still own their notes.
- Reconciliation and conflict detection are required complexity.
- FTS content is derived and can be rebuilt.

**Alternatives rejected:** Note content in SQLite only (violates requirement), path-as-identity (breaks on rename/move), rich-text storage (not portable Markdown).

---

## ADR-007 — Markdown editor: CodeMirror 6 + sanitized preview

**Status:** Superseded by ADR-015.

**Context:** Notes need a comfortable editor with code, tables, lists, and keyboard behavior, without locking content into a proprietary format.

**Decision:** Use CodeMirror 6 for editing and `react-markdown` + `remark-gfm` + `rehype-highlight` + `rehype-sanitize` for preview. Split/toggle modes; lazy-load the editor bundle. Bundle fonts locally.

**Consequences:** Plain Markdown preserved; syntax highlighting; sanitized rendering; more integration work than a textarea.

**Alternatives rejected:** WYSIWYG editors (Markdown fidelity issues), plain textarea (poor UX), Monaco (heavier than needed).

---

## ADR-008 — Global shortcut: XDG Portal on Wayland, plugin fallback

**Status:** Accepted

**Context:** The official `tauri-plugin-global-shortcut` uses `global-hotkey`, which supports Linux **X11 only**. The target machine runs KDE Plasma 6.6 on Wayland. The XDG `GlobalShortcuts` portal is available (version 2).

**Decision:**
- Linux: register a host app ID with `org.freedesktop.host.portal.Registry` on the portal's D-Bus connection, then create an `ashpd` `GlobalShortcuts` session and bind `open-app` (`Ctrl+Alt+G`) and `quick-note` (`Ctrl+Alt+N`).
- Release app ID `dev.growlog`; debug app ID `dev.growlog.dev`. Both require a matching `.desktop` file. The package installs the release entry; `scripts/install-dev-portal.sh` installs the dev entry.
- Raise the main window before binding so the KDE permission dialog is likely visible. Do not pass ashpd's raw-handle Wayland parent identifier: it corrupted heap state in the optimized release build. GTK-native xdg-foreign export is the future fix.
- Show, center, and focus the capture window when an activation arrives.
- Windows and macOS use `tauri-plugin-global-shortcut` with the same handler. Linux X11 uses the plugin directly; Linux Wayland uses the portal, with the plugin as an XWayland fallback when an X11 display is present.
- If the Wayland portal is unavailable (for example GNOME older than 48), quick note remains available from the app sidebar and Settings. Use an X11 session or a desktop-level custom shortcut on those systems.
- On Wayland the portal owns the final trigger. Change it through KDE System Settings → Shortcuts.

**Consequences:**
- Works on modern Wayland desktops without XWayland hacks.
- Adds a portal session lifecycle and `ashpd`/`wayland-client` dependencies.
- Host app registration is mandatory on xdg-desktop-portal 1.21+; launching from an IDE/terminal otherwise inherits the IDE's app ID.
- Tauri's generated desktop file is `Growlog.desktop`, while the app ID is reverse-DNS. The package installs a hidden `dev.growlog.desktop` alias so the portal can resolve the ID without adding a duplicate menu entry.
- The first binding per app ID prompts the user; KDE then stores the trigger.
- Portal behavior (prompt frequency, focus) was validated on KWin in Phase 0.

**Alternatives rejected:** Force X11 (`GDK_BACKEND=x11`) — unreliable global grabs under XWayland; KGlobalAccel D-Bus — KDE-only and less portable; no shortcut — violates a core requirement.

---

## ADR-009 — Quick capture as a separate hidden window

**Status:** Accepted

**Context:** Capture must open immediately above other apps and not disturb the main window.

**Decision:** Declare a second Tauri window (`capture`) with `capture.html`, hidden at startup, frameless, always-on-top, skip-taskbar, 880×620. Show/focus on shortcut; Escape hides; the window captures notes only, with a title, optional scope, and a WYSIWYG Markdown body. Unsaved drafts persist in `localStorage`; successful saves emit an event and close after a short confirmation.

**Consequences:** Fast activation; independent UI; must keep both windows' capabilities and state coherent. A second Vite entry is required. Notes-only capture keeps the mental model simple; tasks are added in Today or Calendar.

**Alternatives rejected:** Main-window modal (requires focusing/navigating main window), separate process (slow, state duplication).

---

## ADR-010 — Application data and vault locations

**Status:** Accepted

**Context:** Data ownership and discoverability matter. Tauri's `app_data_dir` is hidden by default; notes should be easy to open in Obsidian/VS Code.

**Decision:**
- App data: Tauri `app_data_dir` (`~/.local/share/dev.growlog/`) for DB, logs, backups, staging.
- Debug builds use `~/.local/share/dev.growlog.dev/` and `~/Growlog-Dev/` so development cannot touch packaged data.
- Vault: `~/Growlog/` by default, configurable in Settings; `GROWLOG_VAULT_PATH` overrides it for a run.
- Vault path is stored in `settings`. Changing it moves the existing notes, attachments, and trash to a new empty folder after validating that the target is outside the current vault. A backup is recommended before moving.
- Scope folders use stable slugs; unscoped notes go to `vault/Notes/`.

**Consequences:** Notes are visible in the home directory; DB remains in the standard XDG location.

---

## ADR-011 — Scope deletion never deletes files

**Status:** Accepted

**Context:** Deleting a scope must not destroy related tasks or Markdown files.

**Decision:** Require a destination (another scope or unscoped). Move note files to the destination folder, update frontmatter/DB, reassign tasks, then delete the scope row. Abort and revert on filesystem failure. Attachments are keyed by note and are not moved.

**Consequences:** Safe but multi-step; tests must cover partial failure and rollback.

---

## ADR-012 — Backup format and restore strategy

**Status:** Accepted

**Context:** A backup must restore the entire app, including notes and attachments, while the database may be open.

**Decision:** Use SQLite's online backup API; produce a ZIP containing `manifest.json`, `growlog.sqlite3`, and `vault/`. Restore is validated, staged, and applied at next startup with a safety backup and atomic directory renames.

**Consequences:** Reliable snapshots; restore requires a restart; schema downgrades are refused.

---

## ADR-013 — Single connection and write serialization

**Status:** Accepted

**Context:** Personal-scale data, multiple windows, and SQLite's single-writer model.

**Decision:** One `Mutex<Connection>` in Tauri state; WAL mode; short transactions; no long-running read transactions in UI commands. FTS and metadata updates happen in the same transaction as their SQLite changes; files are written first.

**Consequences:** Simple correctness; potential UI stalls if a huge operation runs. Mitigate by keeping reconciliation/backup in background tasks and batching.

---

## ADR-014 — Local-first, no runtime network dependency

**Status:** Accepted

**Context:** Core functionality must work offline.

**Decision:** No remote fonts, CDNs, analytics, auth, or cloud APIs. All assets are bundled. External links open the system browser. Backups are local files.

**Consequences:** Slightly larger bundle; complete offline operation.

---

## ADR-015 — WYSIWYG Markdown with Milkdown Crepe

**Status:** Accepted (supersedes ADR-007)

**Context:** Split editing and preview works, but the product should feel like Obsidian/Notion: Markdown is rendered in the same pane while typing, without losing portability.

**Decision:** Use `@milkdown/crepe` with `@milkdown/react` for both the vault editor and the quick-note body. Disable Latex, AI, and the top bar; keep slash commands, tables, code blocks, lists, placeholders, and image support. Style the editor through Growlog theme tokens. Lazy-load the vault page so the ~1.5 MB editor chunk is not part of main-window startup.

**Consequences:** True inline WYSIWYG; Markdown remains the storage format. The editor chunk is large, so it is split out of the main startup path. Milkdown runs Vue internally; it is self-contained and does not change the app's React architecture.

**Alternatives rejected:** CodeMirror split preview (not the requested interaction), plain textarea (poor UX), TipTap (less Markdown-faithful round-tripping for this use case).

---

## ADR-016 — Note autosave and local image attachments

**Status:** Accepted

**Context:** Vault notes are plain files users may edit for long stretches. Explicit save alone risks losing edits when navigating away, and pasted images need a durable local home.

**Decision:**
- Autosave note title/body after a 1.5 s debounce; Ctrl+S saves immediately. Autosaves are silent.
- Notes open in editable mode. The header lock button saves pending edits silently and switches to a read-only view; unlocking returns to editing. There is no separate Save button and no "Note saved" toast on lock.
- Flush pending edits when the editor unmounts or the note changes.
- Keep conflict detection: save with the expected file modification time; surface a reload/overwrite banner on conflict.
- Store pasted, dropped, or inserted images under `vault/Attachments/<note-id>/<uuid>.<ext>`; render them through a guarded backend data-URL proxy. Images are inserted by paste/drop or the editor slash menu.

**Consequences:** Notes stay in sync without noisy save toasts; the read-only view is one click away; attachments are portable files included in backups; the backend must validate paths and MIME types, and the editor must avoid clobbering newer keystrokes when a save response arrives late.

---

## ADR-017 — Task priority and note pinning live in SQLite

**Status:** Accepted

**Context:** Task lists need a lightweight importance signal, and the vault needs pinned notes plus a useful "recently viewed" list. Markdown frontmatter is reserved for portable note identity and metadata; view tracking is app state, not document content.

**Decision:**
- Tasks store `priority` as an integer: 0 = default, 1 = low, 2 = medium, 3 = high. Lists sort high priority first while preserving the selected date order.
- UI selects use a shared `PrioritySelect`; priority flags use a single color per level.
- Notes store `pinned` and `last_viewed_at` in SQLite (migration v3). Reading a note updates `last_viewed_at`; opening the vault invalidates note queries.
- The vault list shows pinned notes first, then recently viewed notes.
- Default scope and default priority are shown as **Default** in selectors; they are not persisted as fake scope or priority rows.

**Consequences:** Priority and view state survive restarts without touching Markdown files. Pins are local to Growlog; users editing the vault outside the app do not see or change them.

---

## ADR-018 — Calendar stats are per view and computed from scheduled tasks

**Status:** Accepted

**Context:** The Activity page should focus on the rolling year, streaks, and day detail. Week and month completion summaries are more useful while planning in Calendar, where the user is already looking at the relevant tasks.

**Decision:**
- The Activity page keeps streak cards, the 365-day heatmap, and the selected-day detail. Standalone weekly/monthly stat cards are removed.
- Calendar shows one completion card per view:
  - Day: completed / scheduled for the selected day.
  - Week: completed / scheduled for the selected week, below the week board.
  - Month: completed / scheduled for the selected month, below the month grid.
- Each card uses the same format (`X of Y completed`, percentage, progress bar) and the same rounded-surface styling.
- Calendar stats count tasks by `scheduled_date`; the Activity heatmap and streaks continue to count by `completed_on`.
- The calendar footer legend is removed to keep the view focused.

**Consequences:** Planning and completion feedback sit in the same view. The two metrics answer different questions and may differ for carried tasks; this is intentional and documented.

---

## ADR-019 — Custom titlebar and collapsible sidebar

**Status:** Accepted

**Context:** The main window uses a transparent, undecorated frame for rounded edges. It therefore needs its own window controls, and the wide sidebar should be optional on smaller or focused workspaces.

**Decision:**
- Disable native decorations, keep a transparent window margin, and draw a rounded app frame with a small custom `WindowBar`.
- Provide minimize, maximize/restore, and close-to-tray controls in the titlebar. Remove frame padding and corner rounding while maximized.
- Draw the app icon and wordmark in the sidebar; the previous leaf mark is the app icon.
- Add a persisted sidebar toggle: the titlebar button, **Ctrl+B**, or the hover handle on the sidebar edge. When closed, the sidebar is inert and the content expands.
- The sidebar fills the full window height so the theme control stays anchored at the bottom.

**Consequences:** Window chrome is consistent across platforms and matches the app theme. The titlebar must keep native drag regions and platform shortcuts working, and the sidebar state must not trap keyboard focus when hidden.

---

## Phase 0 Validation Log

Environment (2026-11-28):

| Item | Result |
|---|---|
| OS | Ubuntu 26.04.1 LTS (Kubuntu), kernel 7.0.0-44 |
| Desktop | KDE Plasma 6.6.7, **Wayland** (`XDG_SESSION_TYPE=wayland`) |
| Node / npm | 24.22.3 / 11.19.1 |
| Rust | 1.99.1 |
| Tauri CLI | 2.12.x (npm), Tauri Rust 2.12.7 |
| WebKitGTK / GTK | 2.52.6 / 3.24.52 |
| AppIndicator / librsvg / OpenSSL | 0.5.94 / 2.61.3 / 3.5.5 |
| `org.freedesktop.portal.GlobalShortcuts` | Present, version 2 |
| Tauri global-hotkey Wayland support | **No** (X11 only) |

Validated build/runtime checks (2026-11-28):

- `cargo check`, `cargo test` (migrations + FTS5 + atomic Markdown/attachment writes), `npm run build`.
- App launches on Wayland; database opens in WAL mode at schema v2; vault directories are created.
- SQLite 3.54.1 with FTS5 probe passes (`rusqlite` bundled).
- Hidden capture window maps above the app and can be shown programmatically.
- KDE portal flow:
  - host app registry call succeeded for the development ID `dev.growlog.dev` (release ID `dev.growlog`);
  - KDE displayed "Global Shortcuts Requested" with `Quick capture — Ctrl+Alt+Space`; the final default is `Ctrl+Alt+G` because `Ctrl+Alt+Space` is owned by Claude desktop on this machine;
  - parent-window anchoring via ashpd's raw-handle export was rejected after the release build showed heap corruption; the main window is raised before binding instead;
  - the accepted binding is stored in `kglobalshortcutsrc` as `quick-capture=Ctrl+Alt+G,Ctrl+Alt+G,Quick capture`;
  - KGlobalAccel `invokeShortcut` triggered the portal `Activated` signal; the capture window appeared above Growlog with the title field focused.
- Dev app identity uses `dev.growlog.dev` with a development desktop entry, avoiding a broken launcher after the debug binary moves.
- App data now lives under `~/.local/share/dev.growlog/`; the Rust identifier is `dev.growlog` (no `.app` suffix warning).

Final release validation (2026-11-28):

- `.deb` built from the final tree and installed; the packaged binary launched from its desktop entry, created its database/vault, and passed the core smoke flows.
- AppImage packaging remains a secondary target; the `.deb` is the recommended distribution.
- Release docs and data locations are recorded in `README.md`.
