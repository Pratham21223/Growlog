# Project: Personal Productivity OS : Growlog

## 1. Project Vision

Build a personal productivity and knowledge management desktop application that combines:

1. A calendar-based daily task manager.
2. A GitHub-style activity heatmap.
3. Daily streak and productivity tracking.
4. A global keyboard shortcut for quick capture.
5. A lightweight Obsidian-inspired Markdown knowledge vault.
6. Recurring tasks with automatic carry-forward.
7. A completely local-first data architecture.

The objective is to build an application where I can track what I accomplish every day and preserve the technical knowledge I acquire while learning.

The application should feel like a combination of a minimal calendar-based to-do application, GitHub contributions, and a lightweight Obsidian vault.

**Core philosophy: Track what I do. Capture what I learn. Never lose either.**

This is a personal productivity application, not a team collaboration platform or enterprise project management system.

---

# 2. Confirmed Technology and Product Decisions

These decisions are finalized. Do not change them without discussing the trade-offs first.

| Component | Decision |
|---|---|
| Application type | Desktop application |
| Desktop framework | Tauri 2 |
| Database | SQLite |
| Notes storage | Actual Markdown files |
| Attachments | Local filesystem |
| Data architecture | Local-first |
| Internet dependency | None for core functionality |
| Quick capture | Global keyboard shortcut |
| Default landing page | Today |
| Task management | Calendar-based checklist |
| Recurring tasks | Supported |
| Missed recurring tasks | Carry forward |
| Streak definition | At least one completed task per day |
| Initial platform priority | Linux (Kubuntu/Ubuntu) |

The application must be bundled and distributable as a desktop application.

Do not introduce a separately managed database server. SQLite is sufficient for this single-user application.

---

# 3. Application Navigation and Information Architecture

When I open the application, it should immediately display the Today page.

The main navigation should contain:

1. Today
2. Calendar
3. Activity
4. Knowledge Vault
5. Scopes
6. Settings

The navigation should remain consistent throughout the application.

The interface should be minimal, modern, keyboard-friendly and visually polished.

Avoid overcrowded dashboards and unnecessary UI elements.

## 3.1 Today — Primary Workspace

This is the most important screen.

It should contain:

- Current date.
- Daily task checklist.
- Completed task count.
- Remaining task count.
- Daily completion progress.
- Add task action.
- Carried-forward tasks.
- Recently created notes.
- Quick access to scopes.

### Task Interaction

I should be able to:

- Add a task.
- Complete or uncomplete a task.
- Edit a task.
- Delete a task.
- Change its scheduled date.
- Assign an optional scope.

Tasks should remain simple checklist items.

I do not need complicated project management features such as Kanban boards, task dependencies, time tracking, estimated hours or multiple priority levels.

The Today screen should make it extremely easy to see what needs to be accomplished.

---

# 4. Calendar-Based Task Management

The calendar should be a first-class feature, not just a visualization of historical activity.

Implement three views:

### Day View

- Display all tasks for the selected date.
- Show completed and pending tasks.
- Add and edit tasks.
- Display carried-forward tasks distinctly.

### Week View

- Display tasks distributed across the week.
- Show completion indicators.
- Navigate between weeks.
- Allow selecting a day to inspect its tasks.

### Month View

- Display a conventional monthly calendar.
- Show task counts and completion indicators.
- Allow navigation between months.
- Select any date to view its task history.

### Calendar Behaviour

- Tasks can be created for today or future dates.
- Historical tasks remain accessible.
- Tasks can be rescheduled.
- Calendar and Today must use the same underlying task records.
- Changing the date of a task must preserve its completion history.
- The interface must clearly distinguish completed, pending and carried-forward tasks.

There should be no mandatory time slots or time-based scheduling.

This is a calendar-based to-do application, not a meeting scheduler.

---

# 5. GitHub-Style Activity Heatmap

Create a yearly contribution heatmap inspired by GitHub.

Each cell represents one calendar day.

### Heatmap Intensity

| Completed tasks | Intensity |
|---|---|
| 0 | No contribution / background |
| 1 | Lightest green |
| 2 | Lighter green |
| 3 | Medium green |
| 4+ | Darkest green |

### Interactions

- Navigate between years.
- Hover over a day to see its activity summary.
- Click a day to open its daily activity history.
- Display the number of completed tasks.
- Display the date.
- Show completed task titles when the day is selected.

The heatmap must update automatically when task completion changes.

Use actual task completion dates, not task creation dates.

Do not count opening the application or creating an incomplete task as a contribution.

---

# 6. Streak Tracking

Implement a simple consistency tracking system.

### Statistics

Display:

- Current streak.
- Longest streak.
- Total active days.
- Weekly completion statistics.
- Monthly activity summary.

### Streak Definition

A day counts as active when at least one task is completed on that calendar day.

Examples:

- Completing one task: Active day.
- Completing five tasks: Active day.
- Creating tasks without completing any: Inactive day.
- Opening the application without completing tasks: Inactive day.

### Important Rules

- Use actual completion timestamps.
- Use the user's local timezone.
- Do not break today's streak before the current day ends.
- A carried-forward task counts on the day it is actually completed.
- Recalculate statistics when historical task records are edited.
- Keep streak calculations separate from heatmap calculations.

---

# 7. Recurring Tasks

Recurring tasks are an important feature.

I should be able to define tasks that automatically appear on their scheduled dates.

### Examples

- Solve 2 CSES problems — Every day.
- Read Debian source code — Monday to Friday.
- Revise Python concepts — Every Sunday.
- Review college notes — Every Saturday.

### Recurrence Options

Support:

- Daily.
- Weekly.
- Selected weekdays.
- Start date.
- Optional end date.
- Pause recurrence.
- Resume recurrence.
- Edit recurrence rules.
- Stop recurrence.

### Carry-Forward Behaviour

My selected behaviour is to carry missed tasks forward.

Example:

Monday:
- Solve 2 CSES problems — Incomplete.

Tuesday:
- Monday's incomplete task carries forward.
- Tuesday's new recurring occurrence is also generated.

Wednesday:
- If Monday's task remains incomplete, it continues to carry forward.
- Tuesday's and Wednesday's scheduled occurrences remain independently tracked.

### Important Requirements

1. Preserve the original scheduled date.
2. Display a carried-forward indicator.
3. Never mark missed tasks completed automatically.
4. Never silently discard incomplete tasks.
5. Generate future occurrences even if previous occurrences remain incomplete.
6. Preserve historical occurrences.
7. Allow completing a carried-forward task.
8. Allow editing and stopping recurrence without rewriting historical records.
9. Handle missed dates when the application has been closed.
10. Recurrence generation must be idempotent.

Keep recurring task definitions separate from their individual task instances.

A recurring task definition should describe the recurrence rule. Each occurrence should be a separate task record.

Do not generate duplicate occurrences when the application restarts or recalculates schedules.

### Carry-Forward Presentation

On the Today screen:

- Show newly scheduled tasks.
- Show carried-forward tasks separately or with a clear visual indicator.
- Preserve the original due date.
- Allow inspecting how long a task has been pending.

Do not automatically change the original scheduled date when carrying a task forward. Track the current scheduled date and original occurrence date separately.

---

# 8. Global Quick Capture

This is one of the most important features.

I want to capture tasks and concepts without navigating through the application.

## 8.1 Global Keyboard Shortcut

Implement a configurable global keyboard shortcut.

When triggered:

- Open a small popup/overlay.
- Display it above other applications.
- Allow keyboard navigation.
- Close with Escape.
- Open quickly.
- Avoid unnecessary navigation.

The popup should be lightweight and minimal.

## 8.2 Quick Capture Interface

The popup should support two capture modes.

### Mode A: Task

Fields:

- Task title.
- Scope dropdown.
- Date (default: today).
- Save button.

### Mode B: Note

Fields:

- Note title.
- Scope dropdown.
- Save button.

Do not put a full Markdown editor inside this popup.

For notes, create a Markdown file immediately and allow editing it later through the main Knowledge Vault.

### Scope Dropdown

Allow selecting an existing scope or creating a new scope.

### Behaviour

- Save captured information automatically.
- Show a small confirmation.
- Support keyboard shortcuts and navigation.
- Allow closing with Escape.
- Prevent accidental data loss.
- Avoid unnecessary dialogs.

---

# 9. Personal Knowledge Vault — Mini Obsidian

The notes section should behave like a lightweight personal Obsidian vault.

Its purpose is to preserve small concepts and technical knowledge that I learn.

### Examples

- A DP optimization technique learned while solving a CP problem.
- A Python decorator.
- A Django ORM concept.
- A Debian packaging workflow.
- A backend architecture concept.
- Something interesting discovered while reading a source code repository.

These should be small, focused notes rather than necessarily long-form documents.

## 9.1 Markdown Support

Implement a comfortable Markdown editing experience.

Required features:

- Headings.
- Bold and italic.
- Ordered and unordered lists.
- Inline code.
- Code blocks.
- Syntax highlighting.
- Tables.
- Links.
- Blockquotes.
- Checklists.
- Markdown preview.

Support editing and preview modes.

## 9.2 Images and Attachments

- Attach images to notes.
- Paste images into the editor where supported.
- Store images locally.
- Reference images from Markdown.
- Display embedded images inside notes.
- Support common image formats.
- Keep attachments organized.

## 9.3 Note Organization

- Organize notes by scope.
- Browse notes within a scope.
- Search note titles and content.
- View recently created notes.
- View recently updated notes.
- Edit and delete notes.
- Archive notes.

## 9.4 Obsidian-Inspired Capabilities

Keep the architecture extensible for:

- Wiki-style links: `[[Note Name]]`
- Backlinks.
- Tags.
- Note graph visualization.
- Note templates.
- Full-text search.

These are future enhancements. Do not overcomplicate the MVP.

## 9.5 Main Knowledge Vault Screen

Display:

- Recently created notes.
- Recently updated notes.
- Notes grouped by scope.
- Search functionality.
- Scope navigation.
- Quick capture action.

Opening a note should provide a comfortable reading and editing interface.

---

# 10. Scopes and Categories

Scopes represent different areas of learning and work.

Initial examples:

- CP — Competitive Programming.
- Dev — Software Development.
- Debian — Open Source Contributions.
- Python — Python Learning.
- System Design — Backend and Architecture.

These are examples, not hardcoded values.

The user must be able to:

- Create scopes.
- Rename scopes.
- Edit descriptions.
- Change scope appearance or icon.
- Delete scopes.
- Browse notes and tasks belonging to a scope.

Tasks and notes may optionally belong to a scope.

Deleting a scope must not accidentally delete its associated tasks or Markdown files. Provide a sensible reassignment or unscoped option.

---

# 11. Local-First Architecture

The application must function completely offline.

All core functionality must work without an internet connection.

Requirements:

- No mandatory authentication.
- No mandatory cloud services.
- No external API dependency.
- All data stored locally.
- No separately managed database server.
- Reliable data persistence.
- Data portability.

Use SQLite for structured application data.

Use the filesystem for Markdown files and attachments.

## 11.1 Database Choice

Use SQLite.

Evaluate suitable Rust SQLite libraries and Tauri plugins.

The application should not require the user to install or operate PostgreSQL.

Implement:

- Database initialization.
- Schema migrations.
- Appropriate indexes.
- Foreign key constraints.
- Transactions.
- Error handling.
- Backup and recovery.

## 11.2 Markdown Storage

Notes must exist as actual `.md` files.

Suggested structure:

vault/
  CP/
  Dev/
  Debian/
  Python/
  System-Design/
  Attachments/

Store note metadata and file paths in SQLite.

Do not make SQLite the only location containing note content.

The Markdown files should remain accessible outside the application through tools such as Obsidian and VS Code.

## 11.3 Backup and Recovery

Implement:

- Database backup.
- Markdown vault export.
- Attachment export.
- Full application data export.
- Data restoration.
- Safe backup creation.
- Protection against accidental data loss.

A backup should contain everything required to restore the application.

---

# 12. Non-Functional Requirements

## Performance

- Global shortcut should open quickly.
- Application startup should be fast.
- Searching notes should feel instantaneous for a personal-sized vault.
- UI should remain responsive.
- Avoid unnecessary database queries.

## Reliability

- Handle application crashes safely.
- Prevent duplicate task occurrences.
- Preserve historical records.
- Handle invalid Markdown gracefully.
- Protect against attachment loss.
- Use database transactions where appropriate.

## Maintainability

- Modular architecture.
- Separation of concerns.
- Reusable UI components.
- Clear domain models.
- Testable business logic.
- Database migrations.
- Documented architectural decisions.

## User Experience

- Minimal and modern interface.
- Keyboard-friendly navigation.
- Consistent typography.
- Thoughtful spacing.
- Clear visual hierarchy.
- Light and dark themes.
- Smooth interactions without excessive animations.

---

# 13. Proposed Technical Architecture

Evaluate and implement a clean separation of responsibilities.

### Presentation Layer

- Main application layout.
- Navigation.
- Today screen.
- Calendar.
- Activity heatmap.
- Knowledge Vault.
- Quick capture window.
- Settings.

### Domain Layer

- Task management.
- Recurrence engine.
- Carry-forward logic.
- Calendar calculations.
- Streak calculations.
- Scope management.
- Notes management.

### Persistence Layer

- SQLite repositories.
- Database migrations.
- Markdown file operations.
- Attachment management.
- Search indexing.

### Desktop Integration Layer

- Global keyboard shortcuts.
- Popup window management.
- System tray.
- Native filesystem access.
- Application lifecycle.

Keep domain logic independent of UI components.

Do not put recurrence calculations, task rules or streak calculations directly inside UI components.

---

# 14. Proposed Database Design

Design and validate a normalized SQLite schema.

Potential entities:

### scopes

- id
- name
- description
- icon
- created_at
- updated_at

### tasks

- id
- title
- scope_id
- original_scheduled_date
- scheduled_date
- completed_at
- status
- recurrence_rule_id
- carry_forward_count
- created_at
- updated_at

### recurrence_rules

- id
- title
- scope_id
- frequency
- selected_weekdays
- start_date
- end_date
- is_active
- created_at
- updated_at

### notes

- id
- title
- scope_id
- file_path
- created_at
- updated_at

### attachments

- id
- note_id
- file_path
- mime_type
- created_at

### settings

- key
- value

Additional tables may be introduced when justified.

For example:
- Task occurrence tracking.
- Note tags.
- Note links.
- Search indexes.
- Backup metadata.

Use stable UUIDs for entities.

Use appropriate indexes for task dates, scopes, completion timestamps and note searches.

Use database migrations from the beginning.

The proposed schema is a starting point. Validate it before implementation rather than blindly following it.

---

# 15. Development Phases

Do not implement everything simultaneously.

Build incrementally and ensure each milestone is testable.

## Phase 0 — Architecture and Technical Validation

Before building the complete application:

- Validate Tauri 2 setup.
- Validate SQLite integration.
- Validate global shortcut functionality.
- Validate popup window behaviour.
- Validate Markdown filesystem operations.
- Validate attachment storage.
- Validate Linux packaging.

Produce an architecture document and project structure.

## Phase 1 — Foundation

- Initialize the application.
- Set up the UI design system.
- Configure SQLite.
- Implement database migrations.
- Implement repositories.
- Implement scopes.
- Implement Markdown vault storage.

## Phase 2 — Task Management

- Today screen.
- Task CRUD.
- Task completion.
- Daily progress.
- Historical task tracking.
- Calendar day view.

## Phase 3 — Calendar and Activity

- Calendar week view.
- Calendar month view.
- Yearly contribution heatmap.
- Daily activity history.
- Current streak.
- Longest streak.
- Weekly and monthly statistics.

## Phase 4 — Recurring Tasks

- Recurrence definitions.
- Daily recurrence.
- Weekly recurrence.
- Selected weekdays.
- Occurrence generation.
- Carry-forward behaviour.
- Historical preservation.
- Idempotency tests.

## Phase 5 — Global Quick Capture

- Global shortcut.
- Popup window.
- Task capture.
- Note capture.
- Scope dropdown.
- Keyboard navigation.
- Save confirmation.

## Phase 6 — Knowledge Vault

- Markdown editor.
- Preview mode.
- Syntax highlighting.
- Image support.
- Attachment handling.
- Search.
- Scope-based browsing.
- Recently updated notes.

## Phase 7 — Polish and Release

- System tray.
- Light and dark themes.
- Keyboard shortcuts.
- Backup and restore.
- Export functionality.
- Performance improvements.
- Error handling.
- Automated testing.
- Linux packaging.

---

# 16. Testing Requirements

Write automated tests for important business logic.

### Task Tests

- Task creation.
- Task completion.
- Task editing.
- Date changes.
- Historical activity.
- Deletion behaviour.

### Recurrence Tests

- Daily recurrence.
- Weekly recurrence.
- Selected weekdays.
- Missed occurrences.
- Carry-forward.
- Multiple pending occurrences.
- Application restart.
- Duplicate generation prevention.
- Paused recurrence.
- Recurrence end dates.

### Streak Tests

- One completed task.
- Multiple completed tasks.
- Inactive day.
- Consecutive active days.
- Broken streak.
- Current day handling.
- Historical completion edits.
- Month/year boundaries.
- Timezone boundaries.

### Notes Tests

- Markdown creation.
- Markdown updates.
- Image attachment.
- File deletion.
- External file modification.
- Search indexing.
- Scope changes.

### Persistence Tests

- Application restart.
- Database migrations.
- Transaction rollback.
- Backup.
- Recovery.
- Missing attachment handling.

Prioritize deterministic tests for date-sensitive logic.

---

# 17. Important Agent Instructions

I do not want you to immediately start implementing the entire application.

First understand the requirements and prepare an architecture.

Follow this workflow:

## Step 1 — Requirement Analysis

Identify:

- Functional requirements.
- Non-functional requirements.
- Ambiguous behaviour.
- Potential edge cases.
- Dependencies between modules.

## Step 2 — Technical Research

Evaluate:

- Tauri 2.
- SQLite integration.
- Rust backend architecture.
- Frontend framework.
- Markdown editor libraries.
- Global keyboard shortcut implementation.
- Popup window management.
- Markdown file organization.
- Image attachment management.

Explain important technology trade-offs.

## Step 3 — Architecture Proposal

Provide:

- High-level architecture.
- Module breakdown.
- Database schema.
- Entity relationships.
- Filesystem organization.
- Application lifecycle.
- Global shortcut flow.
- Task recurrence architecture.
- Carry-forward algorithm.
- Streak calculation algorithm.

## Step 4 — Project Structure

Propose a maintainable directory structure.

Clearly separate:

- Frontend.
- Backend.
- Domain logic.
- Database.
- Filesystem operations.
- Desktop integrations.
- Tests.

## Step 5 — MVP Definition

Separate essential features from future enhancements.

Do not over-engineer.

## Step 6 — Implementation Roadmap

Break implementation into small milestones.

For every milestone specify:

- What to build.
- Relevant modules.
- Expected behaviour.
- Acceptance criteria.
- Automated tests.

## Step 7 — Approval

Present the architecture and implementation plan before starting substantial development.

Ask me focused questions only when an important decision cannot reasonably be inferred.

Do not repeatedly ask questions whose answers are already present in this document.

Do not silently change confirmed requirements.

---

# 18. Definition of Success

The first complete release should allow me to:

1. Open the application and immediately see today's tasks.
2. Add, edit and complete daily tasks.
3. Navigate a calendar and inspect historical activity.
4. View a GitHub-style yearly heatmap.
5. Track active days and streaks.
6. Create recurring tasks.
7. Automatically carry forward missed recurring tasks.
8. Quickly capture tasks and concepts using a global keyboard shortcut.
9. Organize notes through custom scopes.
10. Write Markdown notes with code blocks and images.
11. Access notes as ordinary files outside the application.
12. Search tasks and notes.
13. Close and reopen the application without losing data.
14. Back up and restore the entire knowledge base.
15. Use every core feature without an internet connection.

The application should be reliable enough to become my everyday productivity and knowledge management tool.

**Build for long-term personal use. Prioritize simplicity, data ownership, correctness and maintainability over unnecessary features.**