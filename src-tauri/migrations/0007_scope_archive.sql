-- Scopes can be archived as a unit. Archiving a scope also archives its notes
-- through the note service, while the scope itself is hidden from the default
-- scope list.

ALTER TABLE scopes ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
ALTER TABLE scopes ADD COLUMN archived_at TEXT;
CREATE INDEX idx_scopes_archived ON scopes(archived);

DROP TRIGGER IF EXISTS sync_scopes_insert;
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
            'archived', NEW.archived, 'archivedAt', NEW.archived_at,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;

DROP TRIGGER IF EXISTS sync_scopes_update;
CREATE TRIGGER sync_scopes_update
AFTER UPDATE OF name, slug, description, color, icon, updated_at, archived, archived_at ON scopes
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
            'archived', NEW.archived, 'archivedAt', NEW.archived_at,
            'createdAt', NEW.created_at, 'updatedAt', NEW.updated_at),
         NEW.updated_at);
END;
