-- Growlog schema v2: scopes, tasks, recurrence, notes, attachments, settings.
-- Date-only columns are local YYYY-MM-DD strings; instants are RFC3339 UTC.

CREATE TABLE scopes (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL COLLATE NOCASE UNIQUE,
    slug        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL DEFAULT '#2e7d4f',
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
    weekdays          INTEGER NOT NULL DEFAULT 127 CHECK (weekdays BETWEEN 1 AND 127),
    start_date        TEXT NOT NULL,
    end_date          TEXT,
    is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    generated_through TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX idx_rules_active ON recurrence_rules(is_active, start_date);
CREATE INDEX idx_rules_scope ON recurrence_rules(scope_id);

CREATE TABLE tasks (
    id                      TEXT PRIMARY KEY NOT NULL,
    title                   TEXT NOT NULL,
    scope_id                TEXT REFERENCES scopes(id) ON DELETE SET NULL,
    original_scheduled_date TEXT NOT NULL,
    scheduled_date          TEXT NOT NULL,
    completed_at            TEXT,
    completed_on            TEXT,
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
CREATE INDEX idx_tasks_recurrence ON tasks(recurrence_rule_id);
CREATE UNIQUE INDEX uq_tasks_occurrence
    ON tasks(recurrence_rule_id, original_scheduled_date)
    WHERE recurrence_rule_id IS NOT NULL;

CREATE TABLE notes (
    id               TEXT PRIMARY KEY NOT NULL,
    title            TEXT NOT NULL,
    scope_id         TEXT REFERENCES scopes(id) ON DELETE SET NULL,
    file_path        TEXT NOT NULL UNIQUE,
    state            TEXT NOT NULL DEFAULT 'active'
                     CHECK (state IN ('active', 'archived', 'missing')),
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    file_modified_at INTEGER,
    content_hash     TEXT,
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
    file_path     TEXT NOT NULL,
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
