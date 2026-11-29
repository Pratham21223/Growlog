-- LAN synchronization: per-record revisions, an append-only change log with
-- tombstones, peer cursors, and a conflict journal.
--
-- Every installation keeps its own SQLite database. Changes are exchanged as
-- small entity snapshots; database files are never transferred.

ALTER TABLE scopes ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recurrence_rules ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attachments ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;

CREATE TABLE sync_meta (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
);

INSERT OR IGNORE INTO sync_meta (key, value)
VALUES ('device_id', lower(hex(randomblob(16))));
INSERT OR IGNORE INTO sync_meta (key, value)
VALUES ('applying', '0');

CREATE TABLE sync_changes (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    id            TEXT NOT NULL UNIQUE,
    device_id     TEXT NOT NULL,
    entity_type   TEXT NOT NULL
                  CHECK (entity_type IN ('scope', 'recurrence', 'task', 'note', 'attachment')),
    entity_id     TEXT NOT NULL,
    revision      INTEGER NOT NULL CHECK (revision > 0),
    base_revision INTEGER NOT NULL DEFAULT 0,
    deleted       INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    payload       TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL
);
CREATE INDEX idx_sync_changes_device_seq ON sync_changes(device_id, seq);
CREATE INDEX idx_sync_changes_seq ON sync_changes(seq);
CREATE INDEX idx_sync_changes_entity ON sync_changes(entity_type, entity_id);

CREATE TABLE sync_peers (
    peer_id        TEXT PRIMARY KEY NOT NULL,
    name           TEXT NOT NULL DEFAULT '',
    last_pull_seq  INTEGER NOT NULL DEFAULT 0,
    last_push_seq  INTEGER NOT NULL DEFAULT 0,
    last_seen_at   TEXT,
    last_synced_at TEXT
);

CREATE TABLE sync_conflicts (
    id              TEXT PRIMARY KEY NOT NULL,
    entity_type     TEXT NOT NULL,
    entity_id       TEXT NOT NULL,
    local_revision  INTEGER NOT NULL,
    remote_revision INTEGER NOT NULL,
    local_payload   TEXT NOT NULL,
    remote_payload  TEXT NOT NULL,
    created_at      TEXT NOT NULL
);
CREATE INDEX idx_sync_conflicts_created ON sync_conflicts(created_at DESC);

-- Change capture. The `applying` flag suppresses triggers while a remote
-- change is being applied; the sync code records that change explicitly with
-- its original device id so it is not echoed back to its author.
CREATE TRIGGER sync_scopes_insert
AFTER INSERT ON scopes
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    UPDATE scopes SET rev = 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'scope', NEW.id, 1, 0, 0,
         json_object(
            'id', NEW.id, 'name', NEW.name, 'slug', NEW.slug,
            'description', NEW.description, 'color', NEW.color, 'icon', NEW.icon,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;

CREATE TRIGGER sync_scopes_update
AFTER UPDATE OF name, slug, description, color, icon, updated_at ON scopes
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
  AND NEW.rev = OLD.rev
BEGIN
    UPDATE scopes SET rev = OLD.rev + 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'scope', NEW.id, OLD.rev + 1, OLD.rev, 0,
         json_object(
            'id', NEW.id, 'name', NEW.name, 'slug', NEW.slug,
            'description', NEW.description, 'color', NEW.color, 'icon', NEW.icon,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;

CREATE TRIGGER sync_scopes_delete
AFTER DELETE ON scopes
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'scope', OLD.id, OLD.rev + 1, OLD.rev, 1,
         json_object('id', OLD.id), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER sync_recurrence_insert
AFTER INSERT ON recurrence_rules
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    UPDATE recurrence_rules SET rev = 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'recurrence', NEW.id, 1, 0, 0,
         json_object(
            'id', NEW.id, 'title', NEW.title, 'scopeId', NEW.scope_id,
            'description', NEW.description, 'frequency', NEW.frequency,
            'weekdays', NEW.weekdays, 'startDate', NEW.start_date,
            'endDate', NEW.end_date, 'isActive', NEW.is_active,
            'generatedThrough', NEW.generated_through,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;

CREATE TRIGGER sync_recurrence_update
AFTER UPDATE OF title, scope_id, description, frequency, weekdays, start_date,
                end_date, is_active, generated_through, updated_at ON recurrence_rules
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
  AND NEW.rev = OLD.rev
BEGIN
    UPDATE recurrence_rules SET rev = OLD.rev + 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'recurrence', NEW.id, OLD.rev + 1, OLD.rev, 0,
         json_object(
            'id', NEW.id, 'title', NEW.title, 'scopeId', NEW.scope_id,
            'description', NEW.description, 'frequency', NEW.frequency,
            'weekdays', NEW.weekdays, 'startDate', NEW.start_date,
            'endDate', NEW.end_date, 'isActive', NEW.is_active,
            'generatedThrough', NEW.generated_through,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;

CREATE TRIGGER sync_recurrence_delete
AFTER DELETE ON recurrence_rules
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'recurrence', OLD.id, OLD.rev + 1, OLD.rev, 1,
         json_object('id', OLD.id), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER sync_tasks_insert
AFTER INSERT ON tasks
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    UPDATE tasks SET rev = 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'task', NEW.id, 1, 0, 0,
         json_object(
            'id', NEW.id, 'title', NEW.title, 'scopeId', NEW.scope_id,
            'originalScheduledDate', NEW.original_scheduled_date,
            'scheduledDate', NEW.scheduled_date,
            'completedAt', NEW.completed_at, 'completedOn', NEW.completed_on,
            'recurrenceRuleId', NEW.recurrence_rule_id, 'priority', NEW.priority,
            'sortOrder', NEW.sort_order, 'createdAt', NEW.created_at,
            'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;

CREATE TRIGGER sync_tasks_update
AFTER UPDATE OF title, scope_id, original_scheduled_date, scheduled_date,
                completed_at, completed_on, recurrence_rule_id, priority,
                sort_order, updated_at ON tasks
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
  AND NEW.rev = OLD.rev
BEGIN
    UPDATE tasks SET rev = OLD.rev + 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'task', NEW.id, OLD.rev + 1, OLD.rev, 0,
         json_object(
            'id', NEW.id, 'title', NEW.title, 'scopeId', NEW.scope_id,
            'originalScheduledDate', NEW.original_scheduled_date,
            'scheduledDate', NEW.scheduled_date,
            'completedAt', NEW.completed_at, 'completedOn', NEW.completed_on,
            'recurrenceRuleId', NEW.recurrence_rule_id, 'priority', NEW.priority,
            'sortOrder', NEW.sort_order, 'createdAt', NEW.created_at,
            'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;

CREATE TRIGGER sync_tasks_delete
AFTER DELETE ON tasks
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'task', OLD.id, OLD.rev + 1, OLD.rev, 1,
         json_object('id', OLD.id, 'recurrenceRuleId', OLD.recurrence_rule_id,
                     'originalScheduledDate', OLD.original_scheduled_date),
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER sync_notes_insert
AFTER INSERT ON notes
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    UPDATE notes SET rev = 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'note', NEW.id, 1, 0, 0,
         json_object(
            'id', NEW.id, 'title', NEW.title, 'scopeId', NEW.scope_id,
            'filePath', NEW.file_path, 'state', NEW.state,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at,
            'archivedAt', NEW.archived_at, 'pinned', NEW.pinned),
         NEW.updated_at);
END;

CREATE TRIGGER sync_notes_update
AFTER UPDATE OF title, scope_id, file_path, state, created_at, updated_at,
                archived_at, file_modified_at, pinned, content_hash ON notes
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
  AND NEW.rev = OLD.rev
BEGIN
    UPDATE notes SET rev = OLD.rev + 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'note', NEW.id, OLD.rev + 1, OLD.rev, 0,
         json_object(
            'id', NEW.id, 'title', NEW.title, 'scopeId', NEW.scope_id,
            'filePath', NEW.file_path, 'state', NEW.state,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at,
            'archivedAt', NEW.archived_at, 'pinned', NEW.pinned),
         NEW.updated_at);
END;

CREATE TRIGGER sync_notes_delete
AFTER DELETE ON notes
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'note', OLD.id, OLD.rev + 1, OLD.rev, 1,
         json_object('id', OLD.id, 'filePath', OLD.file_path),
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER sync_attachments_insert
AFTER INSERT ON attachments
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    UPDATE attachments SET rev = 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'attachment', NEW.id, 1, 0, 0,
         json_object(
            'id', NEW.id, 'noteId', NEW.note_id, 'filePath', NEW.file_path,
            'mimeType', NEW.mime_type, 'originalName', NEW.original_name,
            'byteSize', NEW.byte_size, 'createdAt', NEW.created_at),
         NEW.created_at);
END;

CREATE TRIGGER sync_attachments_update
AFTER UPDATE OF note_id, file_path, mime_type, original_name, byte_size, created_at ON attachments
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
  AND NEW.rev = OLD.rev
BEGIN
    UPDATE attachments SET rev = OLD.rev + 1 WHERE id = NEW.id;
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'attachment', NEW.id, OLD.rev + 1, OLD.rev, 0,
         json_object(
            'id', NEW.id, 'noteId', NEW.note_id, 'filePath', NEW.file_path,
            'mimeType', NEW.mime_type, 'originalName', NEW.original_name,
            'byteSize', NEW.byte_size, 'createdAt', NEW.created_at),
         NEW.created_at);
END;

CREATE TRIGGER sync_attachments_delete
AFTER DELETE ON attachments
WHEN COALESCE((SELECT value FROM sync_meta WHERE key = 'applying'), '0') <> '1'
BEGIN
    INSERT INTO sync_changes
        (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
    VALUES
        (lower(hex(randomblob(16))),
         COALESCE((SELECT value FROM sync_meta WHERE key = 'device_id'), 'local'),
         'attachment', OLD.id, OLD.rev + 1, OLD.rev, 1,
         json_object('id', OLD.id, 'noteId', OLD.note_id, 'filePath', OLD.file_path),
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
