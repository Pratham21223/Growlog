# Growlog — Architecture

> Status: implemented in Growlog 0.1.0. Phase 0 validation notes are retained as historical context.
> Last updated: 2026-11-28.
> Product requirements: [`implementation.md`](../implementation.md).

## 1. Summary

Growlog is a local-first desktop application built with **Tauri 2**, **Rust**, **React**, and **SQLite**. It combines a calendar-based task manager, a GitHub-style activity heatmap, recurring tasks with carry-forward, global quick capture, and a Markdown knowledge vault.

The design follows three rules:

1. **Domain logic is independent of the UI.** Recurrence, carry-forward, streaks, and calendar math live in testable Rust modules.
2. **The user's data remains ordinary files.** Notes are real `.md` files; attachments are ordinary files; SQLite stores metadata, relationships, and derived search indexes.
3. **History is never silently rewritten.** Completed tasks, recurrence occurrences, and notes are preserved. Mutations that would destroy history require an explicit user action.

---

## 2. Requirement Analysis

### 2.1 Functional requirements (MVP)

| Area | Requirement |
|---|---|
| Today | Default page for tasks only: today's checklist, progress, carried-forward tasks |
| Tasks | Create, edit, complete/uncomplete, delete, reschedule, optional scope, priority (low/medium/high) |
| Calendar | Day, week, month views; navigate dates; create/reschedule; distinguish completed, pending, carried; per-view completion stats |
| Activity | Rolling 365-day heatmap ending today (0 / 1 / 2 / 3 / 4+ completed tasks), hover summary, day detail |
| Streaks | Current streak, longest streak, active days, weekly and monthly statistics |
| Recurrence | Daily, weekly, selected weekdays, start/end dates, pause/resume/edit/stop |
| Carry-forward | Missed occurrences remain pending, carry into Today, preserve original date, show days pending |
| Quick capture | Global shortcut; always-on-top note-only popup; title, optional scope, WYSIWYG Markdown body; Escape to close |
| Vault | Real Markdown files; WYSIWYG editing with headings, emphasis, lists, code blocks, tables, links, quotes, checklists; inline images; autosave; search; scope browsing; pinned/recently viewed; read-only lock; archive; delete |
| Search | `Ctrl+K` palette across task titles and note titles/content; keyboard navigation; opens the task's calendar day or the note |
| Scopes | Create, rename, describe, icon/color, delete with reassignment; tasks and notes optionally scoped |
| Persistence | SQLite migrations, indexes, foreign keys, transactions, backups, restore, export |
| Quality | Offline operation, local timezone, keyboard-friendly, light/dark themes, Linux packaging |

### 2.2 Non-functional requirements

- Offline by default; no runtime network calls.
- Fast startup and near-instant quick capture.
- Responsive UI with optimistic updates for task completion.
- Crash-safe writes: SQLite WAL + transactions; atomic Markdown writes.
- Data portability: plain Markdown, plain attachments, standard SQLite file, ZIP backups.
- Testable date-sensitive logic with deterministic clock injection.
- No separate database server.
- Primary target: Ubuntu/Kubuntu 26.04, KDE Plasma 6 on Wayland. The main app runs on X11 too, but the global shortcut uses the Wayland portal.

### 2.3 Ambiguities resolved in this design

| Ambiguity | Decision | Rationale |
|---|---|---|
| Frontend framework | React 19 + TypeScript + Vite 8 | Mature ecosystem, strong Markdown/editor libraries, easy testing |
| Markdown editor | Milkdown Crepe WYSIWYG | Rendered Markdown in the same pane while keeping plain `.md` storage |
| `scheduled_date` vs `original_scheduled_date` | `original_scheduled_date` is immutable; `scheduled_date` changes only on explicit reschedule. Carry-forward is computed, not written. | Preserves original occurrence date, avoids background mutation, makes idempotency trivial |
| Recurrence generation horizon | Generate through **today** only. Calendar future dates show no materialized occurrences until they arrive. | Avoids rewriting projections on rule edits; historical correctness is more important than future previews |
| Paused recurrence days | Skipped on resume; do not backfill paused dates | Pause means intentionally not scheduled |
| Stopping recurrence | Deactivate rule and stop future generation; existing pending/completed occurrences remain | "Never silently discard incomplete tasks" |
| Editing recurrence | Future generation uses new values; existing historical occurrences are not rewritten | Historical preservation |
| Note identity | UUID in YAML frontmatter; SQLite stores metadata and relative path | Files stay meaningful outside the app and survive moves/renames |
| Note deletion | Move `.md` + attachments to `vault/.trash/` | Protect against accidental data loss; recoverable outside the app |
| Scope deletion | Require reassignment (another scope or unscoped); move note files safely; never delete files | Requirement 10 |
| Scope folder naming | `scopes.slug` is immutable; display name can change freely | Renaming a scope does not require risky filesystem moves |
| Completion timestamps | Store UTC `completed_at` **and** local-date `completed_on` | Heatmap/streak attribution is stable across timezone changes |
| Global shortcut on Linux | XDG Desktop Portal `GlobalShortcuts` (version 2); plugin on Windows/macOS | Tauri's `global-hotkey` crate supports Linux X11 only; this machine runs Wayland |
| Quick capture window | Pre-created hidden Tauri window on its own HTML entry | Instant open; lightweight; independent of main window routes |
| Global shortcuts | `Ctrl+Alt+G` opens the main window; `Ctrl+Alt+N` opens quick note | Fast entry into both workflows from any app |
| Task deletion | Hard delete after confirmation; backups/trash policy documented | Tasks are lightweight records; backups cover recovery |
| Archive for notes | `archived` state/frontmatter; file stays in scope folder | Searchable when requested; does not break Obsidian layout |

### 2.4 Edge cases to handle

- App closed for days/weeks: missed recurring occurrences are generated on next launch up to today.
- Multiple unfinished occurrences of the same rule: each is an independent task record.
- Completing a carried task counts on the day it is completed, not the original date.
- Rescheduling a completed task preserves `completed_on` and therefore heatmap/streak history.
- Midnight while the app is open: schedule refresh and UI invalidation.
- Timezone changes: historical `completed_on` values remain stable.
- Duplicate generation after restart/crash: unique partial index + generation cursor.
- Paused rule resumed mid-week: paused dates are skipped; today's occurrence is generated if it matches.
- Recurrence end date in the past: no further generation.
- External Markdown edits, renames, deletions: reconciliation detects changes; missing files are marked, not deleted from metadata.
- Missing attachments: show placeholder/broken-link state; never crash.
- Scope rename/delete with notes on disk: use stable slugs and safe moves.
- Import of a Markdown file without Growlog frontmatter: assign an ID and write minimal frontmatter.
- Backup while DB is open: use SQLite's online backup API, not a raw file copy.
- Restore of a newer schema: refuse and explain; never silently downgrade.

---

## 3. Technology Evaluation

### 3.1 Desktop framework — Tauri 2

**Chosen.** Small bundles, native webview, Rust backend, mature window/global integration APIs, Linux packaging via `.deb`/AppImage. Tauri 3 is alpha; the project explicitly targets Tauri 2. Current validated versions: Tauri `2.12.x`, Tauri CLI `2.12.x`, Rust `1.99.1`.

Trade-off: Tauri uses the system WebKitGTK on Linux, so rendering can differ slightly from Chromium. Target WebKitGTK 2.52+ (Ubuntu 26.04). Avoid Chrome-only CSS/JS features.

### 3.2 Frontend — React 19 + TypeScript + Vite 8

**Chosen.** React has the strongest ecosystem for the required editor/preview components and accessible primitives. Vite is the standard Tauri frontend bundler. TypeScript keeps command payloads honest.

Alternatives considered:

- **Svelte 5:** smaller runtime, excellent DX, but fewer ready-made editor integrations.
- **Vue 3:** capable, but no project-specific advantage over React.
- **Leptos/Dioxus:** Rust end-to-end, but slower iteration and weaker Markdown tooling.

UI stack:

- Tailwind CSS 4 + CSS custom properties for tokens/themes.
- Radix UI primitives for dialog, dropdown, select, tooltip, checkbox (accessibility without a heavy component framework).
- `lucide-react` icons.
- Lightweight local date helpers in `src/lib/dates.ts`.
- TanStack Query 5 for IPC-backed server state, caching, invalidation.
- A small hash router for navigation; deep-linkable note/calendar URLs.
- `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` bundled locally (offline).

### 3.3 Persistence — SQLite via `rusqlite`

**Chosen.** `rusqlite` with the `bundled` feature gives a reproducible SQLite build, no system dependency, and full access to transactions, backups, FTS5, and migrations. The frontend never receives raw SQL access.

Alternatives:

- **`tauri-plugin-sql`:** convenient, but pushes SQL into the presentation layer and weakens domain boundaries. Rejected.
- **`sqlx`:** async and compile-time checked, but adds async database complexity for a single-user local app and requires a separate offline metadata workflow.
- **SeaORM/Diesel:** useful for larger schemas; overkill here.

Operational settings:

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;
```

A single `Mutex<Connection>` is used. Personal-scale workloads do not need a pool; serialization also avoids write contention.

Migrations: `rusqlite_migration` with embedded SQL files, tracked by `PRAGMA user_version`. Migrations run at startup before repositories are used. Every migration has an integration test against a fresh in-memory database.

### 3.4 Markdown

- **Editor:** Milkdown Crepe (`@milkdown/crepe`, `@milkdown/react`) rendered as WYSIWYG Markdown.
- **Features:** slash commands, tables, task lists, code blocks, links, placeholders, inline/block images.
- **Storage:** plain `.md` files with YAML frontmatter, written atomically.
- **Images:** pasted, dropped, or inserted images are saved under `Attachments/<note-id>/` and rendered through a guarded data-URL proxy.
- **Saving:** debounced autosave plus Ctrl+S; conflicts are detected with the file modification time.

The editor is WYSIWYG rather than split-pane because the product should feel like Obsidian/Notion while preserving Markdown as the source of truth. The ~1.5 MB editor chunk is lazy-loaded with the vault page and is also used by the independent quick-note window.

### 3.5 Global shortcut — XDG Portal on Linux, plugin elsewhere

**Critical constraint:** the `global-hotkey` crate used by `tauri-plugin-global-shortcut` supports **X11 only**. This environment is KDE Plasma 6.6 on Wayland, so the plugin cannot be the primary implementation.

Primary implementation: `ashpd` 0.14 `GlobalShortcuts` portal (`org.freedesktop.portal.GlobalShortcuts`, version 2). It is present on this machine. Flow:

1. Register the host app identity (`org.freedesktop.host.portal.Registry.Register`) on the same D-Bus connection **before** any portal request. xdg-desktop-portal 1.21+ rejects GlobalShortcuts sessions without an app ID, and the app ID must match a `.desktop` file.
2. Create a portal session.
3. Bind two shortcuts in one portal session: `open-app` (description "Open Growlog", preferred trigger `Ctrl+Alt+G`) and `quick-note` (description "New quick note", preferred trigger `Ctrl+Alt+N`). The main window is raised first so the desktop's permission dialog is likely to appear above it.
4. Listen for `Activated`.
5. Center, show, and focus the hidden capture window.
6. The desktop owns the final trigger after the first bind; change it through KDE System Settings → Shortcuts.

Host app identity details:

- Release app ID: `dev.growlog` (installed `.desktop` file from the package).
- Development app ID: `dev.growlog.dev` (installed by `scripts/install-dev-portal.sh`).
- Launching from VS Code or a terminal inherits that application's systemd cgroup; the portal would otherwise identify Growlog as VS Code. The host registry call overrides this, but the desktop file must exist.
- The first bind per app ID shows KDE's "Global Shortcuts Requested" dialog. KDE stores the accepted trigger in `kglobalshortcutsrc`; later starts reuse it without a prompt.
- On Wayland the main window is raised before binding; the permission dialog is a KDE window and is not force-parented. Ashpd's raw-handle parent export was tested and rejected: in the optimized release build it corrupted heap state and could prevent the main window from mapping. The shipped build therefore anchors the dialog by raising the main window instead of exporting a raw handle.
- Dev caveat: launching the dev app through the desktop entry (`Growlog (Dev)`) or a top-level `app-*.scope` is the most reliable identity path. `npm run tauri dev` also works once the dev desktop entry is installed, because the registry call overrides the inherited cgroup ID.
- Packaging caveat: Tauri names its generated desktop file after `productName` (`Growlog.desktop`), not the reverse-DNS identifier. The `.deb` therefore also installs a hidden `dev.growlog.desktop` alias (`NoDisplay=true`) that matches the portal app ID. The visible menu entry remains `Growlog.desktop`. Directly executed AppImages may need their desktop entry installed by an integration tool before portal shortcuts can resolve the ID; the `.deb` is the primary Linux distribution.

On Linux X11 the app registers the shortcuts through `tauri-plugin-global-shortcut` directly. On Linux Wayland it uses the portal; if the desktop does not expose the portal, the plugin can serve as an XWayland fallback when an X11 display is available. If neither path works (for example older GNOME Wayland), the shortcuts are marked unavailable and quick note remains reachable from the app sidebar or Settings. Windows and macOS use the plugin.

Wayland focus is subject to compositor focus-stealing rules. The capture window is pre-created, shown in response to the user's global shortcut, and focused after show. If focus is still unreliable, the user can click the window; that is the shipped behavior.

### 3.6 Popup window

A second Tauri window is declared in `tauri.conf.json`:

- label `capture`
- `capture.html` entry
- 550 × 720, frameless, skip-taskbar, hidden at startup
- centered near the top of the active monitor when shown
- closes to hidden (never destroys), Escape hides
- unsaved draft persisted in `localStorage` to prevent loss

Pre-creating the window makes activation fast and keeps WebKit initialization out of the hot path.

### 3.7 Filesystem and attachments

All file operations happen in Rust. The frontend receives relative paths and a read-only asset URL for images. No generic frontend filesystem plugin is enabled.

- Notes: `vault/<scope-slug>/<note-slug>.md`, or `vault/Notes/`.
- Attachments: `vault/Attachments/<note-id>/<attachment-id>.<ext>`.
- Markdown links: relative, e.g. `![diagram](../Attachments/<note-id>/<attachment-id>.png)`.
- Atomic writes: temp file in the destination directory, `fsync`, rename.
- Path guard: every relative path is joined to the vault root, canonicalized, and checked with `starts_with(vault_root)`.

### 3.8 Backup

`zip` crate + SQLite online backup API:

```
growlog-backup-2026-11-28T101500Z.zip
├── manifest.json
├── growlog.sqlite3
└── vault/
    ├── CP/
    ├── Notes/
    ├── Attachments/
    └── .trash/
```

Restore is staged and applied at the next startup to avoid partial replacement of a live database/vault. A safety backup is created first.

---

## 4. High-Level Architecture

```
┌────────────────────────────────────────────────────────────────────┐
│                         Tauri desktop shell                         │
│                                                                    │
│  ┌──────────────────────────┐      ┌────────────────────────────┐  │
│  │  Main window (React)     │      │ Capture window (React)     │  │
│  │  Today / Calendar /      │      │ Task | Note                │  │
│  │  Activity / Vault /      │      │ scope + date + save        │  │
│  │  Scopes / Settings       │      │ 560×340, hidden until used │  │
│  └────────────┬─────────────┘      └─────────────┬──────────────┘  │
│               │ Tauri IPC (typed invoke)         │                 │
│  ┌────────────▼──────────────────────────────────▼──────────────┐  │
│  │                     Application service layer                  │  │
│  │  commands/  (thin, validation + serialization)                │  │
│  │  services/  (transactions, orchestration, filesystem + DB)    │  │
│  └────────────┬───────────────────────────────┬─────────────────┘  │
│               │                               │                    │
│  ┌────────────▼────────────┐      ┌───────────▼─────────────────┐  │
│  │ Domain (pure Rust)      │      │ Integrations                │  │
│  │ recurrence, carry,      │      │ portal shortcut, windows,   │  │
│  │ streaks, calendar,      │      │ dialogs, lifecycle          │  │
│  │ scope/note rules        │      └─────────────────────────────┘  │
│  └────────────┬────────────┘                                       │
│               │                                                    │
│  ┌────────────▼────────────┐      ┌─────────────────────────────┐  │
│  │ Persistence             │      │ Filesystem                  │  │
│  │ SQLite + migrations     │      │ Markdown, attachments,      │  │
│  │ repositories, FTS5      │      │ trash, backups, config      │  │
│  └─────────────────────────┘      └─────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────┘
```

Dependency direction:

```
commands → services → domain
                    → persistence
                    → filesystem
integrations → services/commands (not the reverse)
domain → (chrono, uuid, serde) only
```

The domain layer never imports `tauri`, `rusqlite`, or filesystem types.

---

## 5. Module Breakdown

### 5.1 Rust backend (`src-tauri/src`)

| Module | Responsibility |
|---|---|
| `lib.rs` | Tauri builder, plugins, managed state, setup/teardown |
| `error.rs` | `AppError` with stable codes; serializable to the frontend |
| `state.rs` | `AppState` (DB handle, paths, settings cache, shortcut handle) |
| `commands/` | One module per screen/domain; thin Tauri command wrappers |
| `domain/date.rs` | Local date parsing/formatting, week ranges, day arithmetic |
| `domain/recurrence.rs` | Rule model, weekday matching, occurrence date iteration |
| `domain/streak.rs` | Current/longest streak, active days, weekly/monthly stats |
| `domain/scope.rs` | Scope model, slug validation |
| `db/mod.rs` | Connection opening, pragmas, migrations |
| `db/repositories/` | SQL for tasks, scopes, rules, notes, attachments, activity, settings |
| `services/recurrence.rs` | Ensure occurrences, edit/pause/resume/stop semantics |
| `services/notes.rs` | Note CRUD, search, archive, delete, reconciliation, attachments |
| `services/backup.rs` | Create, validate, stage, and apply backups |
| `services/scopes.rs` | Scope CRUD, folder allocation, vault directory setup |
| `vault.rs` | Vault paths, frontmatter, atomic writes, trash helpers |
| `commands/windows.rs` | Capture window show/hide/position, main window focus |
| `integrations/shortcut.rs` | XDG portal registration and activation handling |
| `lib.rs` | Startup ordering, single instance, tray, close-to-tray, midnight refresh |

### 5.2 Frontend (`src`)

```
src/
├── main.tsx                 # main window entry
├── capture.tsx              # quick-note window entry
├── App.tsx                  # shell, sidebar, router, search palette
├── components/
│   ├── ui.tsx               # Button, Input, Dialog, Select, Toast...
│   ├── TaskViews.tsx        # TaskRow, TaskComposer, TaskEditor, sections
│   ├── WysiwygEditor.tsx    # Milkdown Crepe wrapper + image insertion
│   ├── SearchPalette.tsx    # Ctrl+K task/note search
│   ├── SelectMenu.tsx       # Portal-based custom selection menu
│   ├── ScopeSelect.tsx      # Scope-specific SelectMenu wrapper
│   ├── ScopeIcon.tsx
│   ├── ScopeDialogs.tsx
│   ├── ErrorBoundary.tsx
│   └── wysiwyg.css
├── pages/
│   ├── TodayPage.tsx
│   ├── CalendarPage.tsx
│   ├── ActivityPage.tsx
│   ├── RecurringPage.tsx
│   ├── VaultPage.tsx        # list + note editor
│   ├── ScopesPage.tsx
│   └── SettingsPage.tsx
├── lib/
│   ├── api.ts               # typed invoke wrappers
│   ├── router.ts
│   ├── dates.ts
│   ├── theme.tsx
│   ├── toast.tsx
│   └── utils.ts
└── styles/
    └── globals.css
```

Rules:

- Pages call typed wrappers from `lib/api.ts`; server data flows through TanStack Query hooks in the page components.
- IPC types mirror Rust DTOs in `lib/api.ts`.
- No recurrence/streak/calendar calculations in React; the backend returns computed view models.
- The vault page is lazy-loaded so the main window starts without the Milkdown editor chunk. Quick note is a separate window entry.

---

## 6. Database Schema (v2)

All timestamps are ISO-8601 UTC strings. All date-only fields are local-time `YYYY-MM-DD` strings. IDs are UUIDv7 text.

```sql
CREATE TABLE scopes (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL COLLATE NOCASE UNIQUE,
    slug        TEXT NOT NULL UNIQUE,          -- immutable folder name
    description TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL DEFAULT '#22c55e',
    icon        TEXT NOT NULL DEFAULT 'folder',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX idx_scopes_name ON scopes(name);

CREATE TABLE recurrence_rules (
    id                TEXT PRIMARY KEY NOT NULL,
    title             TEXT NOT NULL,
    scope_id          TEXT REFERENCES scopes(id) ON DELETE SET NULL,
    description       TEXT NOT NULL DEFAULT '',
    frequency         TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly')),
    weekdays          INTEGER NOT NULL DEFAULT 127
                      CHECK (weekdays BETWEEN 1 AND 127),   -- bit 0 = Monday ... bit 6 = Sunday
    start_date        TEXT NOT NULL,
    end_date          TEXT,
    is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    generated_through TEXT,                                 -- last date processed by generator
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX idx_rules_active ON recurrence_rules(is_active, start_date);

CREATE TABLE tasks (
    id                      TEXT PRIMARY KEY NOT NULL,
    title                   TEXT NOT NULL,
    scope_id                TEXT REFERENCES scopes(id) ON DELETE SET NULL,
    original_scheduled_date TEXT NOT NULL,   -- immutable occurrence date
    scheduled_date          TEXT NOT NULL,   -- current planned date
    completed_at            TEXT,            -- UTC timestamp
    completed_on            TEXT,            -- local calendar date
    recurrence_rule_id      TEXT REFERENCES recurrence_rules(id) ON DELETE SET NULL,
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL,
    CHECK ((completed_at IS NULL AND completed_on IS NULL)
        OR (completed_at IS NOT NULL AND completed_on IS NOT NULL))
);
CREATE INDEX idx_tasks_scheduled ON tasks(scheduled_date);
CREATE INDEX idx_tasks_original ON tasks(original_scheduled_date);
CREATE INDEX idx_tasks_scope ON tasks(scope_id);
CREATE INDEX idx_tasks_completed_on ON tasks(completed_on)
    WHERE completed_on IS NOT NULL;
CREATE INDEX idx_tasks_pending_due ON tasks(scheduled_date)
    WHERE completed_at IS NULL;
CREATE UNIQUE INDEX uq_tasks_occurrence
    ON tasks(recurrence_rule_id, original_scheduled_date)
    WHERE recurrence_rule_id IS NOT NULL;

CREATE TABLE notes (
    id               TEXT PRIMARY KEY NOT NULL,
    title            TEXT NOT NULL,
    scope_id         TEXT REFERENCES scopes(id) ON DELETE SET NULL,
    file_path        TEXT NOT NULL UNIQUE,   -- relative to vault, forward slashes
    state            TEXT NOT NULL DEFAULT 'active'
                     CHECK (state IN ('active', 'archived', 'missing')),
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    file_modified_at INTEGER,                -- mtime in ms, for external-edit detection
    content_hash     TEXT,                   -- sha-256 of body, for conflict detection
    archived_at      TEXT
);
CREATE INDEX idx_notes_scope ON notes(scope_id);
CREATE INDEX idx_notes_updated ON notes(updated_at DESC);
CREATE INDEX idx_notes_created ON notes(created_at DESC);
CREATE INDEX idx_notes_state ON notes(state);

CREATE VIRTUAL TABLE notes_fts USING fts5(
    note_id UNINDEXED,
    title,
    content,
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE attachments (
    id            TEXT PRIMARY KEY NOT NULL,
    note_id       TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    file_path     TEXT NOT NULL,             -- relative to vault
    mime_type     TEXT NOT NULL,
    original_name TEXT,
    byte_size     INTEGER NOT NULL,
    created_at    TEXT NOT NULL
);
CREATE INDEX idx_attachments_note ON attachments(note_id);

CREATE TABLE settings (
    key        TEXT PRIMARY KEY NOT NULL,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
```

### 6.1 Why these fields exist

- `original_scheduled_date` preserves the recurrence occurrence date forever; it also keys idempotency.
- `scheduled_date` is the date the user currently wants the task on. Rescheduling changes only this field.
- `completed_on` decouples reporting from timezone changes; `completed_at` preserves the exact instant.
- `generated_through` makes generation incremental and restart-safe. The unique index is the final duplicate guard.
- `notes.state` distinguishes archive, missing file, and active notes without deleting metadata.
- `notes_fts` is a derived index; the Markdown file remains the source of truth for content.
- `file_modified_at` + `content_hash` detect external edits/conflicts.

### 6.2 Entity relationships

```
scopes 1 ──< tasks
scopes 1 ──< notes
scopes 1 ──< recurrence_rules
recurrence_rules 1 ──< tasks   (occurrences)
notes 1 ──< attachments
notes 1 ──  notes_fts (1:1 derived)
```

Deleting a scope uses `ON DELETE SET NULL` at the database level, but the application only allows scope deletion after explicit reassignment. Note file moves happen before the scope row is deleted.

---

## 7. Filesystem Organization

```
~/.local/share/dev.growlog/             # release app data (Tauri app_data_dir)
├── growlog.sqlite3                     # structured data
├── growlog.sqlite3-wal
├── logs/
├── backups/
├── staging/                            # restore staging
└── restore-pending.json

~/.local/share/dev.growlog.dev/         # development app data (debug builds)
~/Growlog-Dev/                          # development vault (debug builds)

~/Growlog/                              # default release vault, configurable
├── CP/                                # scope slug folder
│   ├── convex-hull-trick.md
│   └── ...
├── Dev/
├── Debian/
├── Python/
├── System-Design/
├── Notes/                             # unscoped notes
├── Attachments/
│   └── <note-id>/
│       └── <attachment-id>.png
└── .trash/                            # deleted notes + attachments
    └── 2026-11-28T10-15-00-<note-id>/
```

Note file example:

```markdown
---
growlog_id: 019b2f7c-7a1e-7c3b-9f04-2a8c1e5b9d10
title: "Convex Hull Trick"
scope: cp
created_at: 2026-11-28T10:32:00+05:30
updated_at: 2026-11-28T10:45:00+05:30
archived: false
---

# Convex Hull Trick

...
```

The frontmatter is intentionally small and Obsidian-friendly. `scope` stores the stable slug, not the display name.

Scope folders are not automatically renamed when a scope's display name changes. This is a deliberate safety choice: the slug is an immutable filesystem identity. The UI shows both name and folder.

---

## 8. Application Lifecycle

### 8.1 Startup

1. Tauri initializes plugins (single instance, opener, dialog).
2. Resolve app data directory; create `logs/`, `backups/`, `staging/`.
3. Open SQLite, apply pragmas, run migrations.
4. Load settings; resolve vault path (default `~/Growlog`); ensure directories.
5. Run `ensure_occurrences(today)` for active rules.
6. Start background note reconciliation (scan changed files; import new; mark missing). Startup does not block on a full vault scan.
7. Register the global shortcut (portal on Wayland/Linux, plugin elsewhere).
8. Show the main window. Today is the default route.
9. The capture window remains hidden.

If a pending restore marker exists, apply the staged restore before opening the database, then continue.

### 8.2 Runtime

- Task completion is optimistic in the UI, then persisted; activity/streak queries invalidate on success.
- A 30-second frontend timer detects local-date changes. On change: call `refresh_schedule`, invalidate Today/Calendar/Activity.
- Window focus also triggers a lightweight schedule refresh (idempotent).
- The capture window saves via the same commands as the main app and emits `capture:saved`; the main window invalidates tasks/notes/scopes.
- All recurrence generation runs inside a transaction and updates `generated_through` last.

### 8.3 Shutdown

- Pending note edits autosave after a short debounce and are flushed when leaving the editor.
- SQLite WAL is checkpointed on graceful exit.
- The portal session is closed.
- Closing the main window hides it to the tray so the global shortcut stays available. Quit from the tray menu to stop the process.

---

## 9. Global Shortcut Flow

```
KDE global key press
        │
        ▼
org.freedesktop.portal.GlobalShortcuts  (Activated signal)
        │  shortcut_id = "quick-capture"
        │  activation_token
        ▼
Rust integration/shortcut.rs
        │  emit "shortcut:activated"
        ▼
Show hidden capture window
        │  center on active monitor
        │  set focus (activation token where supported)
        ▼
Quick-note React app
        │  restore draft, focus title
        │  Enter moves from title to body; Ctrl+Enter saves; Esc hides
        ▼
Command: capture_note
        │
        ▼
SQLite + Markdown file; emit "capture:saved"
        │
        ▼
Show confirmation, hide window after 500 ms
```

Startup registration order is significant:

```
app starts
  → register host app ID on the portal's D-Bus connection
  → create GlobalShortcuts session
  → bind "quick-capture" (parent = main window surface)
  → KDE permission dialog on first use; stored binding afterwards
  → listen for Activated
```

Failure modes:

- Portal unavailable → the global shortcut is unavailable; quick note remains available from the sidebar button.
- No `.desktop` file for the app ID → registry fails; KDE may reject the session. The packaged app installs one; development uses `scripts/install-dev-portal.sh`.
- Shortcut already taken → KDE's dialog shows the conflict; the user can choose another trigger. On Wayland, change it later through KDE System Settings → Shortcuts.
- Focus denied by compositor → still show the window; the user can click it.
- App not running → shortcut cannot fire. The tray keeps the process available; autostart can start it hidden at login.

---

## 10. Recurrence Architecture

### 10.1 Model

A `recurrence_rule` is a definition. A `task` with `recurrence_rule_id` is one occurrence. Rules and occurrences are separate tables.

Frequency semantics:

- **Daily:** every date from `start_date` through `end_date` (inclusive), ignoring `weekdays`.
- **Weekly:** only dates whose ISO weekday is selected in `weekdays` (bit 0 = Monday).
- Start/end dates are local calendar dates, inclusive.
- Pause: `is_active = 0`; no new generation.
- Resume: set `is_active = 1`, skip paused dates, generate from the next eligible date (today at earliest).
- Stop: `is_active = 0`, `end_date = today`; existing occurrences remain.

Rule management lives in a "Repeat" action on Today and a Recurring list in Settings, so the main navigation stays exactly as specified (no seventh nav item).

### 10.2 Generation algorithm

```
ensure_occurrences(rule, through_date):
    if not rule.is_active: return
    from = rule.generated_through + 1 day, or rule.start_date
    from = max(from, rule.start_date)
    to = min(through_date, rule.end_date or through_date)
    if from > to:
        if rule.end_date is not null and rule.generated_through < rule.end_date:
            rule.generated_through = min(through_date, rule.end_date)
        return
    transaction:
        for date in from..=to:
            if rule.matches(date):
                INSERT OR IGNORE INTO tasks (
                    id, title, scope_id, original_scheduled_date = date,
                    scheduled_date = date, recurrence_rule_id, ...
                )
        rule.generated_through = to
```

- Called at startup with `through_date = today`, and on date change/focus.
- `INSERT OR IGNORE` + the unique partial index guarantee idempotency even if the cursor is stale or a crash occurs.
- If the app was closed for two weeks, every missed eligible date becomes a pending occurrence. They then appear as carried-forward items.
- Previous incomplete occurrences never block generation of later ones.

### 10.3 Editing a rule

- Title/scope/description/weekdays/end date changes affect only future generation.
- Existing historical occurrences are never rewritten.
- Optionally, pending occurrences generated for **today** may be updated to match the new title/scope; this is a small UX decision. Default: update today's pending occurrence, leave past dates alone.
- Changing `start_date` earlier does not backfill; generation starts from the current cursor or today.
- Deleting a rule is not offered; "Stop recurrence" preserves history and the rule definition for auditability.

### 10.4 Carry-forward

Carry-forward is a **view concept**, not a second task table and not a background mutation.

```
carry_forward_days(task, today) =
    if task.completed_at is null and task.scheduled_date < today:
        today - task.scheduled_date
    else:
        0
```

Today view sections:

1. **Today** — `scheduled_date = today`.
2. **Carried forward** — pending, `scheduled_date < today`, oldest first. Each row shows `original_scheduled_date` and "N days pending".
3. **Completed today** — `completed_on = today` (includes carried tasks completed today).

Completing a carried task sets `completed_at`/`completed_on` to now/today. The task remains on its original historical day in the calendar (because `scheduled_date` was never moved), while its completion appears in today's activity. This matches "A carried-forward task counts on the day it is actually completed."

Rescheduling changes `scheduled_date`; `original_scheduled_date` stays for provenance and occurrence idempotency.

---

## 11. Streak and Activity Algorithms

### 11.1 Activity (heatmap)

One grouped query per rolling window (today minus 364 days through today):

```sql
SELECT completed_on AS day, COUNT(*) AS completed
FROM tasks
WHERE completed_on BETWEEN :start AND :end
GROUP BY completed_on;
```

Intensity: 0, 1, 2, 3, 4+ (capped at 4 for the darkest color). The heatmap is independent of streak calculation and moves forward with the local date.

Day detail:

```sql
SELECT id, title, scope_id, completed_at, original_scheduled_date, scheduled_date
FROM tasks
WHERE completed_on = :day
ORDER BY completed_at;
```

### 11.2 Streaks

Input: distinct `completed_on` dates (local), descending.

```
if today is in dates:
    cursor = today
else if yesterday is in dates:
    cursor = yesterday          # today is not over yet; do not break the streak
else:
    current = 0

current = count consecutive dates backwards from cursor

longest = longest consecutive run in the full sorted date set
total_active_days = count(distinct completed_on)
```

Boundary rules:

- A day with one completed task = active.
- Creating tasks or opening the app does not count.
- The current day is given grace until midnight.
- Month/year boundaries are handled by date arithmetic, not string comparisons.
- If a historical completion is edited/deleted, statistics are recomputed from the database; no cached streak is authoritative.

Weekly statistics (Monday–Sunday):

- completed tasks this week
- active days this week
- completion rate = completed / (completed + pending tasks scheduled in the week)
- previous week comparison

Monthly summary:

- completed tasks
- active days
- best day (max completed)
- current/longest streak

All statistics live in `domain/streak.rs` and are tested with a fixed "today".

---

## 12. Notes and Vault Architecture

### 12.1 Source of truth

The `.md` file is the source of truth for note content. SQLite holds metadata, relationships, and the FTS index. A lost or corrupted database can be rebuilt from the vault (IDs are in frontmatter).

### 12.2 Note creation

1. Validate title and resolved scope.
2. Generate UUIDv7 and a unique slug.
3. Choose directory: `vault/<scope-slug>/` or `vault/Notes/`.
4. Choose a collision-free filename: `<slug>.md`, `<slug>-2.md`, ...
5. Write YAML frontmatter + body atomically.
6. Insert metadata and FTS row in a transaction.

### 12.3 Note editing

- Title and body autosave (debounced), with Ctrl+S immediate save.
- Save order: write file first, then update DB/FTS. If the DB update fails, the file still contains the user's content; reconciliation repairs metadata later.
- Before overwriting, compare the file's mtime/hash with the DB snapshot. If it changed externally, show a conflict banner with "Reload" and "Overwrite" choices.
- Renaming a note updates the title in frontmatter, DB, and (where safe) the filename.
- Moving scopes moves the file and updates frontmatter/DB.
- Archive marks `state='archived'` and frontmatter `archived: true`; the file stays in place.
- Delete moves the file and its attachments to `vault/.trash/<timestamp>-<note-id>/`. Metadata and FTS rows are removed. The trash is ordinary files.

### 12.4 Reconciliation

Runs in the background at startup and when the vault screen loads:

- Scan `.md` files under scope folders and `Notes/`, excluding `.trash`.
- If frontmatter has `growlog_id`:
  - known ID + path/title/scope changed externally → update DB metadata, keep the file where it is.
  - unknown ID → import.
- If no ID: generate one, prepend frontmatter, import.
- Known DB note whose file is gone → `state='missing'`; never auto-delete metadata. UI offers "Locate / Recreate / Remove record".
- If content hash/mtime changed, update FTS.
- Invalid YAML: show a warning, index the raw body, never crash.

### 12.5 Attachments

- Pasted/dropped images are written through a Rust command; bytes are sent as base64 over IPC.
- MIME whitelist: PNG, JPEG, GIF, WebP, SVG, PDF. SVG is rendered as an image and sanitized/limited; PDF is linked, not embedded.
- Size limit (configurable, default 20 MB) with a clear error.
- Attachment rows are metadata; files remain under `Attachments/<note-id>/`.
- Markdown preview resolves relative image paths to Tauri asset URLs scoped to the vault.
- Missing file: render a placeholder, keep the Markdown untouched.

### 12.6 Search

- FTS5 over title + body, `unicode61` tokenizer with prefix matching on the last token.
- Results: title, scope, snippet, updated date; ranked by FTS rank.
- Query terms are escaped; empty/short queries fall back to recent notes.
- Task search uses `LIKE` on titles (personal-scale data).
- Rebuild-index action in Settings.

---

## 13. Scopes

- Optional on tasks and notes.
- Name unique (case-insensitive); slug generated at creation and immutable.
- Color/icon are presentation metadata.
- Delete flow:
  1. Choose destination: another scope or "No scope".
  2. Move note files and attachments metadata references safely; update frontmatter `scope`.
  3. Update tasks' `scope_id`.
  4. Delete the scope row in a transaction.
  5. If a file move fails, roll back already-moved files and abort.
- Never delete tasks or Markdown files as a side effect of scope deletion.

---

## 14. Backup and Restore

### 14.1 Backup

1. Begin a read-friendly SQLite backup to `staging/growlog.sqlite3` using the online backup API.
2. Copy vault files into `staging/vault/` (active notes, attachments, trash).
3. Write `manifest.json`:
   ```json
   {
     "format_version": 1,
     "app_version": "0.1.0",
     "schema_version": 1,
     "created_at": "2026-11-28T10:15:00Z",
     "vault_path": "/home/user/Growlog"
   }
   ```
4. Zip to the user-selected location (default `app_data/backups/`).
5. Delete staging.

Backups are created with a temp filename and renamed only after success.

### 14.2 Restore

1. Choose a backup; validate manifest and schema version.
2. Create a safety backup of current data.
3. Extract to `staging/restore-<timestamp>/` and validate.
4. Write `restore-pending.json` and restart the app.
5. At startup, before opening the DB:
   - close any connection,
   - rename current DB/vault to `.pre-restore-<timestamp>`,
   - move staged DB/vault into place,
   - remove the marker,
   - continue startup.
6. If any step fails, restore the renamed originals and report.

A newer schema than the app supports is refused. A missing/corrupt zip leaves current data untouched.

---

## 15. Security and Data Protection

- Tauri capabilities are minimal and window-specific.
- All filesystem access is via Rust commands; no generic frontend FS plugin.
- Path traversal is rejected (`..`, absolute paths, symlink escape).
- Asset protocol scope is limited to the configured vault.
- Markdown preview is sanitized; raw HTML is not rendered by default.
- External links open in the system browser; no arbitrary navigation in the webview.
- SQL is parameterized; no string interpolation of user values.
- Attachment MIME/type and size are validated.
- Logs redact note content and absolute paths where practical.
- Backups may contain private data; the UI warns and never uploads anything.

---

## 16. Performance Strategy

- Indexed date/completion queries; aggregate in SQL, not in React.
- One query per rolling heatmap window, not per day.
- TanStack Query caching and targeted invalidation.
- Lazy-load the Milkdown editor with the vault page; keep it out of main startup.
- Debounced note autosave and search input.
- FTS5 for note search.
- Pre-created capture window; no route initialization on activation.
- Avoid re-running recurrence generation on every command; only startup, date change, focus, and rule edits.
- Background note reconciliation, not blocking startup.

---

## 17. Testing Strategy

### Rust unit tests (pure domain)

- Recurrence: daily, weekly, selected weekdays, start/end dates, leap day, month/year boundaries, pause/resume, idempotent generation, duplicate prevention, multiple pending occurrences.
- Carry-forward: classification, days pending, rescheduling, completion day attribution.
- Streak: no activity, one day, consecutive, broken, today grace, historical edits, year boundary, timezone boundary.
- Calendar: week/month range generation, Monday start.
- Note paths/slug collisions.

### Rust integration tests

- Fresh in-memory SQLite migrations.
- Repository CRUD and foreign keys.
- Transaction rollback.
- Recurrence generation against a temp DB, called twice.
- Note creation/update/delete/search in a temp vault.
- External file modification detection.
- Missing attachment/note handling.
- Backup creation and restore staging.

### Frontend tests (Vitest + Testing Library)

- Date utilities.
- Task row states (pending/completed/carried).
- Today progress calculations from DTOs.
- Capture form validation and keyboard behavior.
- Heatmap accessibility labels.

### Manual/platform acceptance

- Wayland portal shortcut activation and focus.
- Popup speed and Escape behavior.
- KDE light/dark theme.
- `.deb`/AppImage install and launch.
- Offline operation (network disabled).

---

## 18. Project Structure

```
Growlog/
├── docs/
│   ├── ARCHITECTURE.md
│   ├── DECISIONS.md
│   └── ROADMAP.md
├── implementation.md
├── index.html
├── capture.html
├── package.json
├── vite.config.ts
├── tsconfig.json
├── src/                      # React frontend
├── public/
├── src-tauri/
│   ├── Cargo.toml
│   ├── build.rs
│   ├── tauri.conf.json
│   ├── capabilities/
│   ├── icons/
│   ├── migrations/
│   │   └── 0001_initial.sql
│   └── src/
│       ├── main.rs
│       ├── lib.rs
│       ├── commands/
│       ├── domain/
│       ├── db/
│       ├── services/
│       ├── integrations/
│       └── state.rs
└── tests/                    # across-stack fixtures, if needed
```

---

## 19. MVP Boundary

### Included in the first release

Everything in Section 18 of `implementation.md`: Today, tasks, calendar, heatmap, streaks, recurrence, carry-forward, global capture, scopes, Markdown vault, images, search, persistence, backup/restore, offline use.

### Deliberately deferred

- Wiki links, backlinks, tags UI, graph view, templates.
- Kanban, priorities, estimates, dependencies, time tracking.
- Team collaboration, sync, accounts, cloud services.
- Mobile/tablet layouts.
- Automatic future preview of recurrence in the calendar (occurrences materialize when due).
- Rich PDF/office attachments; only images/PDF links.

---

## 20. Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Wayland global shortcut unavailable | Core feature degraded | Portal is the shipped implementation; quick note remains available in-app |
| Portal rejects app identity | Shortcut cannot bind | Register host app ID before portal calls; ship a matching `.desktop` file; dev helper script |
| Permission dialog opens behind app | User misses approval | Raise and focus the main window before portal binding; raw parent export was rejected after heap corruption |
| Wayland focus stealing blocks popup typing | Poor capture UX | Show in response to user shortcut; activation token available; test on KWin |
| WebKitGTK differences | UI bugs | Target WebKitGTK 2.52; test in `tauri dev` early |
| Note external edits conflict | Data loss | mtime/hash conflict banner; file-first save; trash |
| Recurrence duplicates | Corrupt task list | Unique index + cursor + transaction + tests |
| Timezone changes | Wrong streaks | Store `completed_on`; deterministic tests |
| Scope deletion moves files | Data loss | Explicit reassignment; staged moves; abort on failure; trash |
| Backup restore partial failure | Data loss | Safety backup; staging; atomic rename; marker recovery |
| Large vault slows startup | Poor UX | Background reconciliation; FTS; indexed queries |
| Tauri capability misconfiguration | Commands unavailable | Capabilities per window; integration tests/manual smoke |

---

## 21. Phase 0 Validation Checklist

| Check | Status |
|---|---|
| Tauri 2 toolchain and Linux libraries | **Verified** — Rust 1.99.1, WebKitGTK 2.52.6, GTK 3.24.52 |
| Wayland session detection | **Verified** — Plasma 6.6.7, Wayland |
| Portal `GlobalShortcuts` availability | **Verified** — version 2 |
| Host app ID registration | **Verified** — `dev.growlog.dev` registered; release ID `dev.growlog` packaged |
| Portal permission dialog | **Verified** — KDE "Global Shortcuts Requested" dialog appears; parent anchoring deferred |
| Portal activation → capture window | **Verified** — accepted Ctrl+Alt+G binding; KGlobalAccel activation showed and focused the capture window |
| SQLite/FTS5 integration | **Verified** — bundled SQLite 3.54.1, FTS5 probe passes |
| Atomic Markdown/attachment writes | **Verified** — temp-dir tests pass |
| Capture window creation/show | **Verified** — hidden at startup, shown via portal |
| Current dev-build app identity | **Verified** — `dev.growlog.dev` uses a dev desktop entry |
| Linux packaging (`.deb`) | **Verified** — `.deb` built and install-tested; AppImage target configured |
| Quick note WYSIWYG | **Verified** — Milkdown Crepe editor, custom scope menu, save flow |
| Vault images and autosave | **Verified** — local attachment upload, image rendering, debounced save |

Phase 0 details:

- The portal derives host app IDs from systemd cgroups. Launching from VS Code inherits `com.microsoft.VSCode`; the host registry call plus a matching `.desktop` file fixes this.
- Raw Wayland parent-handle export was removed after release-build heap corruption; the main window is raised before binding instead.
- The first accepted binding is stored by KDE. Subsequent starts load the existing trigger and do not prompt.
- `npm run build` and `cargo test` pass. The quick note window uses the Milkdown WYSIWYG editor and note-only capture.

Phase 0 results are recorded in `docs/DECISIONS.md`.
