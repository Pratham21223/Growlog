# Growlog — Implementation Roadmap

> Status: complete for the Growlog 0.1.1 desktop release. Linux is validated; Windows and macOS bundle configurations are present but not yet run on those platforms. Deferred items are noted in M9.
> Architecture: [`ARCHITECTURE.md`](./ARCHITECTURE.md).
> Decisions: [`DECISIONS.md`](./DECISIONS.md).

## How to use this roadmap

Milestones are small, independently testable, and ordered by dependency. Each one must leave the app runnable. A milestone is done only when its acceptance criteria and automated tests pass, and the app has been smoke-tested on Linux (Wayland).

Definition of done for every milestone:

- Code compiles without warnings where practical.
- New business logic has automated tests.
- No regression in earlier milestones.
- Data migrations are forward-only and tested on a fresh DB.
- UI works with keyboard only and with light/dark themes once themes exist.
- No network dependency is introduced.

---

## M0 — Phase 0: Technical validation and skeleton

**Status:** Complete. The prototype integrations were validated and retained by the shipped app.

**Goal:** Prove the risky integrations before building features.

**Build**

- Scaffold Tauri 2 + React 19 + TypeScript + Vite.
- Configure app identity (`dev.growlog`), window labels, capabilities, CSP.
- Minimal Rust state, error type, logging, and one health-check command.
- SQLite connection + one migration; FTS5 smoke test.
- Temp-vault Markdown write/read; atomic write helper; attachment copy.
- Prototype XDG `GlobalShortcuts` registration and the hidden capture window.
- Add capture window entry (`capture.html`) with a minimal form.
- Add project scripts (`dev`, `build`, `test`, `check`, `lint`).
- Produce `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/ROADMAP.md`.

**Acceptance criteria**

- `npm run build` and `cargo check` pass.
- App launches with `npm run tauri dev` on Wayland.
- Health check reports DB path, schema version, FTS5 availability, vault path.
- A test note can be written and read from the temp vault.
- Hidden capture window can be shown programmatically.
- Portal shortcut activation is either working or a documented blocker with a fallback plan.
- Linux packaging produces at least an unpacked binary; `.deb`/AppImage attempted.

**Tests**

- `cargo test`: migration on in-memory DB; FTS5 insert/query; atomic file write; frontmatter round-trip.
- Manual: launch, health check, capture window show/hide, shortcut activation.
- Manual: `.deb` install/launch on Kubuntu.

**Risks to resolve:** portal focus behavior; WebKitGTK asset loading; Tauri capability errors.

---

## M1 — Foundation: shell, design system, database, scopes

**Status:** Complete.

**Goal:** A usable skeleton with navigation, persistence, and scope management.

**Build**

- Application shell: sidebar (Today, Calendar, Activity, Knowledge Vault, Scopes, Settings), page header, content area.
- Design tokens: light/dark themes, typography, spacing, focus rings, green accent scale for heatmap.
- Reusable UI: Button, IconButton, Input, Textarea, Select, Dialog, Dropdown, Checkbox, Tooltip, Toast, EmptyState, ProgressBar.
- Router and query client.
- Full v1 schema + migrations, repositories, transactions.
- Settings repository (theme, vault path, shortcut preference, week start).
- Scope CRUD with slug/color/icon, description, delete/reassign flow (notes may be empty at this stage).
- Vault directory initialization (`vault/<slug>/`, `Notes/`, `Attachments/`, `.trash/`).
- Single-instance plugin.
- Error surface: toast + non-blocking banner for command errors.
- Settings screen: theme, vault path display/change (validation only in this milestone).

**Acceptance criteria**

- App opens on Today with an empty-state checklist.
- Navigation works with mouse and keyboard; active page is clear.
- Theme toggle persists across restart.
- Scopes can be created, renamed, described, colored, and deleted.
- Deleting a scope with no notes/tasks works; reassignment UI is present.
- Database and vault directories are created on first run; restart preserves data.
- All commands are exposed through capabilities correctly.

**Tests**

- Migration test on fresh DB; foreign keys and unique constraints.
- Scope repository CRUD; duplicate name rejection; slug collision.
- Slug generation edge cases.
- Settings round-trip.
- Frontend: navigation render, theme toggle, scope form validation.

---

## M2 — Tasks and Today

**Status:** Complete.

**Goal:** The primary daily workflow.

**Build**

- Task model and service: create, edit, delete, complete/uncomplete, reschedule, assign scope.
- Today view:
  - current date and greeting
  - progress bar/counts (completed, remaining, total)
  - inline task composer
  - pending tasks for today
  - carried-forward section (pending, earlier dates) with original date and days pending
  - completed today section (including carried tasks completed today)
  - recently created notes placeholder
  - scope quick-access chips
- Task row: checkbox, title, scope badge, carried badge, edit/delete/reschedule actions, keyboard support.
- Task edit dialog/popover: title, scope, date.
- Optimistic completion with rollback on error.
- Today query assembly in Rust; no task logic in React.
- `refresh_schedule` command available (recurrence not implemented yet; it is a no-op).

**Acceptance criteria**

- Add a task for today; it persists across restart.
- Complete/uncomplete updates progress and the completed section immediately.
- Create a task for a future date; it does not appear in Today.
- Reschedule a task; it moves dates without losing completion state.
- Overdue pending tasks appear only in Carried forward, with correct days pending.
- Deleting a task asks for confirmation and removes it.
- Empty, one-item, and many-item states look intentional.
- Keyboard: `n` focuses composer, `Enter` adds, `Space` toggles focused task, `e` edits, `Delete` confirms delete.

**Tests**

- Domain: pending/completed/carried classification, days pending boundaries.
- Service: create/complete/uncomplete/reschedule/delete; completion day attribution.
- Rescheduling a completed task preserves `completed_on`.
- Frontend: Today progress, carried section, task row states, optimistic rollback.

---

## M3 — Calendar day, week, month

**Status:** Complete.

**Goal:** First-class calendar navigation over the same task records.

**Build**

- Calendar page with Day / Week / Month segmented control and date navigation (previous, next, today).
- Day view: selected date header, tasks, add task for that date, completed/pending/carried indicators, edit/reschedule/delete.
- Week view: Monday–Sunday columns, task chips, completion indicators, click day to open Day view.
- Month view: 6-week grid, task count + completion ratio indicators, click day to open Day view.
- Range query endpoint returning per-day summaries in one query.
- URL state for `view` and `date`.
- Empty and dense-day handling.

**Acceptance criteria**

- Today, Calendar, and task edits use the same records.
- Navigating weeks/months handles month/year boundaries correctly.
- Day view can add/edit/complete tasks for historical and future dates.
- Month cells show accurate total/completed counts.
- Carried tasks are clearly marked (pending, past scheduled date).
- Calendar remains responsive with ~1,000 tasks.
- Keyboard: arrow keys move selected day; `t` jumps to today; `1/2/3` switch views.

**Tests**

- Calendar range generation: week start Monday; month grid includes adjacent days correctly; leap year.
- Aggregate query returns correct totals/completed per day.
- Frontend: month grid keyboard navigation; day selection updates URL/state.

---

## M4 — Activity heatmap and streaks

**Status:** Complete.

**Goal:** GitHub-style history and consistency statistics.

**Build**

- Activity page with year navigation.
- 53×7 heatmap, Monday-first, month labels, weekday labels, legend (0, 1, 2, 3, 4+).
- Hover/focus tooltip: date + completed count.
- Click day: detail panel with date, completed count, completed task titles + scopes.
- Stat cards: current streak, longest streak, total active days.
- Weekly summary: active days, completed tasks, completion rate, previous-week comparison.
- Monthly summary: completed tasks, active days, best day.
- Empty/zero states.
- Invalidate activity queries on task completion/uncompletion/reschedule/delete.

**Acceptance criteria**

- Heatmap uses `completed_on`, not creation/scheduled dates.
- Completing a task updates heatmap and stats without a reload.
- Current streak does not break on a day with no completions until the day ends.
- Longest streak is computed over all history, including before the displayed year.
- Year navigation handles first/last week partials.
- Day detail lists only tasks completed that local day.
- Heatmap is accessible: every cell has an aria-label; keyboard focus works.

**Tests**

- Streak domain: none, one, consecutive, broken, today grace, month/year boundary, duplicate completions same day.
- Activity query: counts per day, year range, leap day.
- Heatmap intensity mapping 0/1/2/3/4+.
- Frontend: aria labels, legend, empty state.

---

## M5 — Recurring tasks and carry-forward

**Status:** Complete.

**Goal:** Reliable automatic occurrences without duplicates or history loss.

**Build**

- Recurrence rule CRUD: title, scope, frequency (daily/weekly), selected weekdays, start/end date, active/paused.
- Recurring tasks screen/section (could live in Scopes or Settings; default: a "Repeat" dialog accessible from Today and a Recurring section in Settings or Scopes).
- Generation service with `generated_through`, transaction, `INSERT OR IGNORE`.
- Startup/date-change/focus refresh.
- Pause/resume/stop actions with described semantics.
- Edit rule affecting future generation only; update today's pending occurrence if safe.
- Carry-forward integration: generated missed occurrences appear in Today's carried section.
- Original date + pending-days display.
- Rule list showing next occurrence and status.
- Idempotency guard migration/index.

**Acceptance criteria**

- Creating a daily rule for today creates one occurrence; restart does not duplicate it.
- App closed for several days: on reopen, one occurrence exists per eligible missed day; all are pending and carried.
- Completing one occurrence does not affect others.
- Pausing stops new occurrences; resuming skips paused dates.
- Stopping a rule preserves historical and pending occurrences.
- Editing a rule does not rewrite past occurrences.
- End date stops generation.
- Weekday selection works (Mon–Fri, Sunday, etc.).
- Multiple pending occurrences of one rule coexist independently.

**Tests**

- Domain: daily/weekly matching, weekdays bitmask, start/end, leap year, pause/resume, month/year boundaries.
- Integration: generate twice → no duplicates; restart simulation; app-closed-for-N-days; pause/resume; stop; edit; end date; multiple pending.
- Transaction failure does not advance `generated_through`.
- Frontend: recurrence form validation; carried badge.

---

## M6 — Global quick capture

**Status:** Complete.

**Goal:** Capture tasks/notes from anywhere with a keystroke.

**Build**

- Portal global shortcut integration (`quick-capture`) with X11/desktop fallback.
- Shortcut settings UI: current trigger, "Change" (portal configure or re-register), failure warning.
- Capture window UI:
  - Task / Note modes (`Ctrl+1` / `Ctrl+2`)
  - title field auto-focused
  - scope picker + inline "New scope"
  - date for tasks (default today)
  - Save (`Enter`/`Ctrl+Enter`), confirmation, auto-hide
  - Escape hides; draft persisted; no accidental loss
  - lightweight frameless styling matching app
- Commands: `capture_task`, `capture_note`, `capture_scopes`, `create_scope_inline`.
- Cross-window event: `capture:saved`; main window invalidates relevant queries.
- Window positioning and focus handling.
- Portal failure diagnostics in Settings.

**Acceptance criteria**

- Pressing the shortcut while another app is focused shows the capture window above it.
- Task capture saves title, optional scope, and date; Today updates immediately.
- Note capture creates a real `.md` file; Vault shows it.
- Scope can be created from the popup without leaving it.
- Escape closes without saving; re-opening restores unsaved draft.
- Shortcut survives app restart and is configurable.
- No shortcut registration crash when the portal is unavailable; a clear fallback message appears.
- Window activation is fast (target < 150 ms after keypress; measure and record).

**Tests**

- Rust: capture commands validate empty titles, invalid dates, unknown scopes; note file creation.
- Frontend: keyboard mode switch, validation, draft persistence, success state.
- Manual: KWin Wayland activation/focus; X11 fallback; shortcut conflict handling.

---

## M7 — Knowledge Vault

**Status:** Complete.

**Goal:** A comfortable, portable Markdown vault.

**Build**

- Vault page: search bar, scope filter, recent created, recent updated, all notes (grouped/list), archive filter, quick capture action.
- Note page: title editing, Milkdown WYSIWYG editor, save/autosave status.
- Frontmatter service: read/write/validate; UUID generation; path/slug collisions.
- Note service: create, read, update title/body, move scope, archive/unarchive, delete to trash.
- External modification detection (mtime/hash) with conflict banner.
- Reconciliation scan/import/missing-file handling.
- Attachments:
  - paste/drop/upload image
  - save under `Attachments/<note-id>/`
  - insert relative Markdown
  - render images in preview via asset protocol
  - missing attachment placeholder
  - size/MIME validation
- FTS5 search with snippets; rebuild index command.
- Recently created/updated queries.
- Markdown toolbar/keymaps: headings, bold, italic, lists, code, link, quote, checklist, table.
- Syntax highlighting theme for both light/dark.
- Archive and trash UX.
- Lazy-load editor.

**Acceptance criteria**

- Create a note; a real `.md` file exists under the correct scope folder with valid frontmatter.
- Edit and save; content persists in the file and survives restart.
- Open the same file in an external editor, modify it, and return: Growlog shows the external content (or a clear conflict).
- Search finds title and body terms with snippets; rebuild index works.
- Scope move relocates the file and preserves content/metadata.
- Recent created/updated lists are accurate.
- Paste an image: file is stored, Markdown link inserted, preview renders it, and the link works in Obsidian relative to the note.
- Delete moves note + attachments to `.trash`; no data is permanently removed.
- Archive hides the note from default lists but keeps the file.
- Missing file shows a recoverable state, not a crash.
- Markdown features render: headings, emphasis, lists, code blocks with highlighting, tables, links, blockquotes, checklists.
- Editor and preview work in light/dark themes.

**Tests**

- Frontmatter round-trip; invalid YAML handling.
- Slug/filename collision and Unicode titles.
- Create/update/move/archive/delete; trash contains files.
- External edit detection via mtime/hash.
- FTS search, snippets, rebuild.
- Attachment save, missing file handling, path traversal rejection.
- Scope deletion moves notes and preserves content.
- Frontend: editor save debounce, conflict banner, search results, image rendering fallback.

---

## M8 — Backup, restore, export

**Status:** Complete.

**Goal:** Complete data ownership and recovery.

**Build**

- Backup service: SQLite online backup + vault copy + manifest + ZIP; default backup directory; save-as dialog.
- Settings/Backup UI: create backup, list recent backups, copy path.
- Restore: choose ZIP, validate manifest/schema, safety backup, staging, pending marker, restart, atomic apply.
- Full data export: ZIP (same format) and plain vault export (folder copy/ZIP without DB).
- Missing/corrupt backup handling.
- Backup progress/error states.
- Restore confirmation dialog with clear consequences.

**Acceptance criteria**

- Backup ZIP contains manifest, DB, notes, attachments, and trash.
- Restoring on a clean app data directory recreates tasks, scopes, notes, attachments, and settings.
- Restore refuses a newer schema without touching current data.
- A corrupt ZIP leaves current data intact.
- A safety backup exists before restore.
- Notes can be exported as a plain folder for Obsidian use.
- Backup while the app is running produces a consistent DB.
- Restore survives an interrupted startup (marker/original folders).

**Tests**

- Backup manifest/schema validation.
- SQLite online backup consistency (write during backup).
- ZIP round-trip.
- Restore staging and apply with temp directories.
- Corrupt/missing file cases; rollback.
- Integration: create data → backup → fresh dir → restore → verify counts/content.

---

## M9 — Polish and release

**Status:** Complete for the Linux/Wayland 0.1.1 release. Search is available as a Ctrl+K task/note palette. The X11 global shortcut remains out of scope because the shipped integration uses the XDG portal.

**Goal:** Everyday reliability and a distributable Linux build.

**Build**

- System tray: show/hide main window, quick capture, quit; close-to-tray setting.
- Autostart at login (optional setting) if tray/background mode is enabled.
- Global navigation/search polish: `Ctrl+K` palette searches task titles and note content.
- Keyboard shortcuts reference in Settings.
- Light/dark theme refinement; reduced motion.
- Error boundaries; retry actions; offline status (no network needed).
- Performance pass: startup, heatmap year, 1,000 tasks, 500 notes, search.
- Logging rotation; crash-safe startup recovery.
- Linux packaging: `.deb` and AppImage; icons; desktop file; portal app ID validation; install test.
- README: install, first run, vault location, backup, shortcut, development.
- Test suite stabilization; deterministic time tests.
- Accessibility pass: focus order, labels, contrast, keyboard-only flows.

**Acceptance criteria**

- Fresh `.deb` install launches, creates DB/vault, and all core flows work offline.
- Global shortcut works on KWin Wayland through the XDG portal.
- Tray/background mode keeps quick capture available after closing the main window (if enabled).
- No data loss after force-kill during task/note edits.
- Startup < 1 s on a warm run with personal-scale data (target; measure).
- Search feels instantaneous (< 100 ms for 500 notes).
- All 15 success criteria in `implementation.md` §18 are demonstrably met.

**Tests**

- Full Rust + frontend test suite.
- Manual release checklist on a clean VM/user account.
- Offline test with network disabled.
- Backup/restore on the packaged app.
- Upgrade test: old DB → new migrations.

---

## Dependency graph

```
M0 → M1 → M2 → M3 → M4
              ↘ M5
M1 → M7 (vault storage can start after schema)
M2 + M6 → M6
M1 → M8
M4 + M5 + M6 + M7 + M8 → M9
```

Notes:

- M5 depends on M2/M3 for task views.
- M6 can be prototyped in M0 but ships after task/note commands exist (M2/M7). To avoid blocking quick capture on the full vault, note capture can create a minimal note file early.
- M7 is the largest milestone; split into 7a (storage/basic editor), 7b (search/attachments/archive/reconcile) if needed.

---

## MVP cut line

Ship after M8 plus the essential parts of M9 (packaging, themes, tray/background if quick capture requires it, backup UI). Defer:

- Wiki links/backlinks/tags/graph/templates.
- Command palette beyond basic navigation.
- Mobile/responsive layouts.
- Rich attachment types.
- Recurrence future preview in calendar.
- Sync/cloud.
