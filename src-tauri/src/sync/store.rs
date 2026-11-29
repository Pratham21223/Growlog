use std::fs;
use std::path::Path;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use crate::db::repositories::scopes as scope_repo;
use crate::db::repositories::settings as settings_repo;
use crate::domain::scope as scope_domain;
use crate::error::AppError;
use crate::services::notes as note_service;
use crate::time::now_utc;
use crate::vault::atomic_write;

use super::protocol::{SyncChange, SyncConflictSummary};

const MAX_NOTE_BYTES: usize = 5 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES: usize = 20 * 1024 * 1024;
const MAX_TEXT: usize = 500;
/// Keep one sync request comfortably below the 40 MB HTTP body cap.
const MAX_BATCH_BYTES: usize = 30 * 1024 * 1024;

#[derive(Debug, Default, Clone)]
pub struct ApplySummary {
    pub applied: usize,
    pub merged: usize,
    pub conflicts: usize,
    pub rejected: Vec<(String, String)>,
}

#[derive(Debug, Clone)]
struct CurrentEntity {
    exists: bool,
    revision: i64,
    payload: Value,
    change_id: String,
}

fn clean(value: &str, limit: usize) -> bool {
    !value.is_empty() && value.chars().count() <= limit && !value.contains('\0')
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        })
}

pub fn meta_get(connection: &Connection, key: &str) -> Result<Option<String>, AppError> {
    Ok(connection
        .query_row("SELECT value FROM sync_meta WHERE key = ?1", [key], |row| {
            row.get(0)
        })
        .optional()?)
}

pub fn meta_set(connection: &Connection, key: &str, value: &str) -> Result<(), AppError> {
    connection.execute(
        "INSERT INTO sync_meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn device_id(connection: &Connection) -> Result<String, AppError> {
    if let Some(existing) = meta_get(connection, "device_id")?
        && valid_id(&existing)
    {
        return Ok(existing);
    }
    let value = uuid::Uuid::now_v7().to_string();
    meta_set(connection, "device_id", &value)?;
    Ok(value)
}

fn set_applying(connection: &Connection, applying: bool) -> Result<(), AppError> {
    meta_set(connection, "applying", if applying { "1" } else { "0" })
}

/// Seed the change log for databases that predate LAN sync. Runs in one
/// transaction and is safe to call repeatedly.
pub fn backfill(connection: &mut Connection) -> Result<usize, AppError> {
    let transaction = connection.transaction()?;
    set_applying(&transaction, true)?;

    let mut inserted = 0usize;

    inserted += transaction.execute("UPDATE scopes SET rev = 1 WHERE rev = 0", [])?;
    inserted += transaction.execute(
        "INSERT INTO sync_changes
            (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
         SELECT lower(hex(randomblob(16))),
                (SELECT value FROM sync_meta WHERE key = 'device_id'),
                'scope', s.id, 1, 0, 0,
                json_object('id', s.id, 'name', s.name, 'slug', s.slug,
                            'description', s.description, 'color', s.color,
                            'icon', s.icon, 'createdAt', s.created_at,
                            'updatedAt', s.updated_at),
                s.updated_at
         FROM scopes s
         WHERE s.rev = 1
           AND NOT EXISTS (SELECT 1 FROM sync_changes c
                           WHERE c.entity_type = 'scope' AND c.entity_id = s.id)",
        [],
    )?;

    inserted += transaction.execute("UPDATE recurrence_rules SET rev = 1 WHERE rev = 0", [])?;
    inserted += transaction.execute(
        "INSERT INTO sync_changes
            (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
         SELECT lower(hex(randomblob(16))),
                (SELECT value FROM sync_meta WHERE key = 'device_id'),
                'recurrence', r.id, 1, 0, 0,
                json_object('id', r.id, 'title', r.title, 'scopeId', r.scope_id,
                            'description', r.description, 'frequency', r.frequency,
                            'weekdays', r.weekdays, 'startDate', r.start_date,
                            'endDate', r.end_date, 'isActive', r.is_active,
                            'generatedThrough', r.generated_through,
                            'createdAt', r.created_at, 'updatedAt', r.updated_at),
                r.updated_at
         FROM recurrence_rules r
         WHERE r.rev = 1
           AND NOT EXISTS (SELECT 1 FROM sync_changes c
                           WHERE c.entity_type = 'recurrence' AND c.entity_id = r.id)",
        [],
    )?;

    inserted += transaction.execute("UPDATE tasks SET rev = 1 WHERE rev = 0", [])?;
    inserted += transaction.execute(
        "INSERT INTO sync_changes
            (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
         SELECT lower(hex(randomblob(16))),
                (SELECT value FROM sync_meta WHERE key = 'device_id'),
                'task', t.id, 1, 0, 0,
                json_object('id', t.id, 'title', t.title, 'scopeId', t.scope_id,
                            'originalScheduledDate', t.original_scheduled_date,
                            'scheduledDate', t.scheduled_date,
                            'completedAt', t.completed_at, 'completedOn', t.completed_on,
                            'recurrenceRuleId', t.recurrence_rule_id,
                            'priority', t.priority, 'sortOrder', t.sort_order,
                            'createdAt', t.created_at, 'updatedAt', t.updated_at),
                t.updated_at
         FROM tasks t
         WHERE t.rev = 1
           AND NOT EXISTS (SELECT 1 FROM sync_changes c
                           WHERE c.entity_type = 'task' AND c.entity_id = t.id)",
        [],
    )?;

    inserted += transaction.execute("UPDATE notes SET rev = 1 WHERE rev = 0", [])?;
    inserted += transaction.execute(
        "INSERT INTO sync_changes
            (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
         SELECT lower(hex(randomblob(16))),
                (SELECT value FROM sync_meta WHERE key = 'device_id'),
                'note', n.id, 1, 0, 0,
                json_object('id', n.id, 'title', n.title, 'scopeId', n.scope_id,
                            'filePath', n.file_path, 'state', n.state,
                            'createdAt', n.created_at, 'updatedAt', n.updated_at,
                            'archivedAt', n.archived_at, 'pinned', n.pinned),
                n.updated_at
         FROM notes n
         WHERE n.rev = 1
           AND NOT EXISTS (SELECT 1 FROM sync_changes c
                           WHERE c.entity_type = 'note' AND c.entity_id = n.id)",
        [],
    )?;

    inserted += transaction.execute("UPDATE attachments SET rev = 1 WHERE rev = 0", [])?;
    inserted += transaction.execute(
        "INSERT INTO sync_changes
            (id, device_id, entity_type, entity_id, revision, base_revision, deleted, payload, created_at)
         SELECT lower(hex(randomblob(16))),
                (SELECT value FROM sync_meta WHERE key = 'device_id'),
                'attachment', a.id, 1, 0, 0,
                json_object('id', a.id, 'noteId', a.note_id, 'filePath', a.file_path,
                            'mimeType', a.mime_type, 'originalName', a.original_name,
                            'byteSize', a.byte_size, 'createdAt', a.created_at),
                a.created_at
         FROM attachments a
         WHERE a.rev = 1
           AND NOT EXISTS (SELECT 1 FROM sync_changes c
                           WHERE c.entity_type = 'attachment' AND c.entity_id = a.id)",
        [],
    )?;

    set_applying(&transaction, false)?;
    transaction.commit()?;
    Ok(inserted)
}

pub fn max_seq(connection: &Connection) -> Result<i64, AppError> {
    Ok(connection.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM sync_changes",
        [],
        |row| row.get(0),
    )?)
}

pub fn count_conflicts(connection: &Connection) -> i64 {
    connection
        .query_row("SELECT COUNT(*) FROM sync_conflicts", [], |row| row.get(0))
        .unwrap_or(0)
}

pub fn list_conflicts(
    connection: &Connection,
    limit: i64,
) -> Result<Vec<SyncConflictSummary>, AppError> {
    let mut statement = connection.prepare(
        "SELECT id, entity_type, entity_id, local_revision, remote_revision, created_at
         FROM sync_conflicts ORDER BY created_at DESC LIMIT ?1",
    )?;
    let rows = statement.query_map([limit.clamp(1, 100)], |row| {
        Ok(SyncConflictSummary {
            id: row.get(0)?,
            entity_type: row.get(1)?,
            entity_id: row.get(2)?,
            local_revision: row.get(3)?,
            remote_revision: row.get(4)?,
            created_at: row.get(5)?,
        })
    })?;
    let mut conflicts = Vec::new();
    for row in rows {
        conflicts.push(row?);
    }
    Ok(conflicts)
}

pub fn clear_conflicts(connection: &Connection) -> Result<usize, AppError> {
    Ok(connection.execute("DELETE FROM sync_conflicts", [])?)
}

pub fn pairing_required(connection: &Connection) -> bool {
    settings_repo::get(connection, "lan_pairing_required")
        .ok()
        .flatten()
        .is_some_and(|value| value == "1" || value == "true")
}

pub fn pairing_pin(connection: &Connection) -> Option<String> {
    settings_repo::get(connection, "lan_pairing_pin")
        .ok()
        .flatten()
        .filter(|pin| pin.len() == 4 && pin.chars().all(|character| character.is_ascii_digit()))
}

pub fn set_pairing_pin(connection: &Connection, pin: &str) -> Result<(), AppError> {
    if pin.len() != 4 || !pin.chars().all(|character| character.is_ascii_digit()) {
        return Err(AppError::new(
            "validation",
            "The pairing key must contain exactly four digits.",
        ));
    }
    settings_repo::set(connection, "lan_pairing_pin", pin)
}

pub fn set_pairing_required(connection: &Connection, required: bool) -> Result<(), AppError> {
    settings_repo::set(
        connection,
        "lan_pairing_required",
        if required { "1" } else { "0" },
    )
}

pub fn peer_token(connection: &Connection, device_id: &str) -> Result<Option<String>, AppError> {
    meta_get(connection, &format!("pair_token:{device_id}"))
}

pub fn set_peer_token(
    connection: &Connection,
    device_id: &str,
    token: &str,
) -> Result<(), AppError> {
    meta_set(connection, &format!("pair_token:{device_id}"), token)
}

pub fn paired_device_count(connection: &Connection) -> i64 {
    connection
        .query_row(
            "SELECT COUNT(*) FROM sync_meta WHERE key LIKE 'pair_token:%'",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0)
}

pub fn random_pairing_pin() -> String {
    let value = uuid::Uuid::now_v7().as_u128() % 10_000;
    format!("{value:04}")
}

pub fn random_pairing_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::now_v7().simple(),
        uuid::Uuid::now_v7().simple()
    )
}

pub fn peer_state(connection: &Connection, peer_id: &str) -> Result<(i64, i64), AppError> {
    let state = connection
        .query_row(
            "SELECT last_pull_seq, last_push_seq FROM sync_peers WHERE peer_id = ?1",
            [peer_id],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()?;
    Ok(state.unwrap_or((0, 0)))
}

pub fn record_peer_state(
    connection: &Connection,
    peer_id: &str,
    name: &str,
    pull_seq: i64,
    push_seq: i64,
) -> Result<(), AppError> {
    let now = now_utc();
    connection.execute(
        "INSERT INTO sync_peers (peer_id, name, last_pull_seq, last_push_seq, last_seen_at, last_synced_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(peer_id) DO UPDATE SET
             name = excluded.name,
             last_pull_seq = excluded.last_pull_seq,
             last_push_seq = excluded.last_push_seq,
             last_seen_at = excluded.last_seen_at,
             last_synced_at = excluded.last_synced_at",
        params![peer_id, name, pull_seq, push_seq, now],
    )?;
    Ok(())
}

pub fn count_pending(connection: &Connection, device_id: &str) -> i64 {
    let cursor: i64 = connection
        .query_row(
            "SELECT COALESCE(MAX(last_push_seq), 0) FROM sync_peers",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);
    connection
        .query_row(
            "SELECT COUNT(*) FROM sync_changes WHERE device_id = ?1 AND seq > ?2",
            params![device_id, cursor],
            |row| row.get(0),
        )
        .unwrap_or(0)
}

fn valid_relative_path(relative: &str) -> Result<(), AppError> {
    if relative.is_empty() || relative.len() > 512 || relative.contains('\\') {
        return Err(AppError::new("path", "Invalid relative path."));
    }
    if relative.starts_with('/') || relative.contains(':') {
        return Err(AppError::new("path", "Path must be relative."));
    }
    for component in Path::new(relative).components() {
        match component {
            std::path::Component::Normal(value) => {
                if value.to_string_lossy().starts_with('.') {
                    return Err(AppError::new("path", "Hidden paths are not synchronized."));
                }
            }
            _ => return Err(AppError::new("path", "Path escapes the vault.")),
        }
    }
    Ok(())
}

fn allowed_attachment_extension(extension: &str) -> bool {
    matches!(
        extension,
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "pdf"
    )
}

fn attachment_relative_path(note_id: &str, path: &str) -> Result<(), AppError> {
    valid_relative_path(path)?;
    let components = Path::new(path)
        .components()
        .map(|component| component.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>();
    if components.len() != 3 || components[0] != "Attachments" || components[1] != note_id {
        return Err(AppError::new(
            "path",
            "Attachments must live under Attachments/<note-id>/.",
        ));
    }
    let extension = Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    if !allowed_attachment_extension(&extension) {
        return Err(AppError::new("validation", "Unsupported attachment type."));
    }
    Ok(())
}

fn enrich_change(
    connection: &Connection,
    vault_path: &Path,
    change: &mut SyncChange,
) -> Result<(), AppError> {
    if change.deleted {
        return Ok(());
    }
    match change.entity_type.as_str() {
        "note" => {
            let path = change
                .data
                .get("filePath")
                .and_then(Value::as_str)
                .ok_or_else(|| AppError::new("validation", "Note change has no file path."))?;
            let body = note_service::read_synced_body(vault_path, path)?;
            if body.len() > MAX_NOTE_BYTES {
                return Err(AppError::new(
                    "validation",
                    "Note is too large to synchronize.",
                ));
            }
            change.data["body"] = Value::String(body);
        }
        "attachment" => {
            let note_id = change
                .data
                .get("noteId")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let path = change
                .data
                .get("filePath")
                .and_then(Value::as_str)
                .ok_or_else(|| AppError::new("validation", "Attachment change has no path."))?;
            attachment_relative_path(note_id, path)?;
            let bytes = fs::read(vault_path.join(path))
                .map_err(|error| AppError::io("Cannot read attachment", error))?;
            if bytes.len() > MAX_ATTACHMENT_BYTES {
                return Err(AppError::new(
                    "validation",
                    "Attachment is too large to synchronize.",
                ));
            }
            change.data["dataBase64"] = Value::String(STANDARD.encode(bytes));
        }
        _ => {
            let _ = connection;
        }
    }
    Ok(())
}

/// Local changes authored by this device after `after_seq`.
pub fn pending_changes(
    connection: &Connection,
    vault_path: &Path,
    device_id: &str,
    after_seq: i64,
    limit: usize,
) -> Result<(Vec<SyncChange>, i64), AppError> {
    let limit = limit.clamp(1, 100) as i64;
    let mut statement = connection.prepare(
        "SELECT seq, id, device_id, entity_type, entity_id, revision,
                base_revision, deleted, payload, created_at
         FROM sync_changes
         WHERE device_id = ?1 AND seq > ?2
         ORDER BY seq ASC LIMIT ?3",
    )?;
    let rows = statement.query_map(params![device_id, after_seq, limit], |row| {
        let payload: String = row.get(8)?;
        Ok(SyncChange {
            seq: row.get(0)?,
            id: row.get(1)?,
            device_id: row.get(2)?,
            entity_type: row.get(3)?,
            entity_id: row.get(4)?,
            revision: row.get(5)?,
            base_revision: row.get(6)?,
            deleted: row.get::<_, i64>(7)? != 0,
            data: serde_json::from_str(&payload).unwrap_or(Value::Null),
            updated_at: row.get(9)?,
        })
    })?;

    let mut changes = Vec::new();
    let mut scanned_through = after_seq;
    let mut batch_bytes = 0usize;
    for row in rows {
        let mut change = row?;
        match enrich_change(connection, vault_path, &mut change) {
            Ok(()) => {
                let size = serde_json::to_vec(&change)
                    .map(|value| value.len())
                    .unwrap_or(0);
                if !changes.is_empty() && batch_bytes + size > MAX_BATCH_BYTES {
                    // Leave this change and everything after it for the next
                    // request so the client can make progress without a 413.
                    break;
                }
                batch_bytes += size;
                scanned_through = change.seq;
                changes.push(change);
            }
            Err(error) => {
                scanned_through = change.seq;
                tracing::warn!(
                    change = %change.id,
                    entity = %change.entity_id,
                    "skipping a local change that cannot be read: {error}"
                );
            }
        }
    }
    Ok((changes, scanned_through))
}

/// Changes that can be served to a peer. A peer never receives its own
/// changes back, which prevents echo loops.
pub fn feed_changes(
    connection: &Connection,
    vault_path: &Path,
    since: i64,
    exclude_device: &str,
    limit: usize,
) -> Result<(Vec<SyncChange>, i64, bool), AppError> {
    let upper = max_seq(connection)?;
    let limit = limit.clamp(1, 100) as i64;
    let mut statement = connection.prepare(
        "SELECT seq, id, device_id, entity_type, entity_id, revision,
                base_revision, deleted, payload, created_at
         FROM sync_changes
         WHERE seq > ?1 AND seq <= ?2 AND device_id != ?3
         ORDER BY seq ASC LIMIT ?4",
    )?;
    let rows = statement.query_map(params![since, upper, exclude_device, limit], |row| {
        let payload: String = row.get(8)?;
        Ok(SyncChange {
            seq: row.get(0)?,
            id: row.get(1)?,
            device_id: row.get(2)?,
            entity_type: row.get(3)?,
            entity_id: row.get(4)?,
            revision: row.get(5)?,
            base_revision: row.get(6)?,
            deleted: row.get::<_, i64>(7)? != 0,
            data: serde_json::from_str(&payload).unwrap_or(Value::Null),
            updated_at: row.get(9)?,
        })
    })?;
    let mut changes = Vec::with_capacity(limit as usize);
    let mut cursor = since;
    let mut batch_bytes = 0usize;
    for row in rows {
        let mut change = row?;
        match enrich_change(connection, vault_path, &mut change) {
            Ok(()) => {
                let size = serde_json::to_vec(&change)
                    .map(|value| value.len())
                    .unwrap_or(0);
                if !changes.is_empty() && batch_bytes + size > MAX_BATCH_BYTES {
                    break;
                }
                batch_bytes += size;
                cursor = change.seq;
                changes.push(change);
            }
            Err(error) => {
                cursor = change.seq;
                tracing::warn!(
                    change = %change.id,
                    entity = %change.entity_id,
                    "cannot serve a change: {error}"
                );
                // Keep the feed moving; a later edit to the same entity will
                // produce a complete snapshot.
            }
        }
    }
    if changes.is_empty() && cursor == since {
        cursor = upper;
    }
    let has_more = if changes.is_empty() {
        false
    } else {
        cursor < upper
    };
    Ok((changes, cursor, has_more))
}

fn strip_change_payload(change: &SyncChange) -> Value {
    let mut data = change.data.clone();
    if let Some(object) = data.as_object_mut() {
        object.remove("body");
        object.remove("dataBase64");
    }
    data
}

fn record_change(connection: &Connection, change: &SyncChange) -> Result<(), AppError> {
    let payload = serde_json::to_string(&strip_change_payload(change))
        .map_err(|error| AppError::new("sync", error.to_string()))?;
    let created = if change.updated_at.trim().is_empty() {
        now_utc()
    } else {
        change.updated_at.clone()
    };
    connection.execute(
        "INSERT OR IGNORE INTO sync_changes
            (id, device_id, entity_type, entity_id, revision, base_revision,
             deleted, payload, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            change.id,
            change.device_id,
            change.entity_type,
            change.entity_id,
            change.revision,
            change.base_revision,
            change.deleted as i64,
            payload,
            created
        ],
    )?;
    Ok(())
}

fn latest_change(
    connection: &Connection,
    entity_type: &str,
    entity_id: &str,
) -> Result<Option<SyncChange>, AppError> {
    let mut statement = connection.prepare(
        "SELECT seq, id, device_id, entity_type, entity_id, revision,
                base_revision, deleted, payload, created_at
         FROM sync_changes
         WHERE entity_type = ?1 AND entity_id = ?2
         ORDER BY seq DESC LIMIT 1",
    )?;
    Ok(statement
        .query_row(params![entity_type, entity_id], |row| {
            let payload: String = row.get(8)?;
            Ok(SyncChange {
                seq: row.get(0)?,
                id: row.get(1)?,
                device_id: row.get(2)?,
                entity_type: row.get(3)?,
                entity_id: row.get(4)?,
                revision: row.get(5)?,
                base_revision: row.get(6)?,
                deleted: row.get::<_, i64>(7)? != 0,
                data: serde_json::from_str(&payload).unwrap_or(Value::Null),
                updated_at: row.get(9)?,
            })
        })
        .optional()?)
}

fn load_current(
    connection: &Connection,
    vault_path: &Path,
    entity_type: &str,
    entity_id: &str,
) -> Result<Option<CurrentEntity>, AppError> {
    let latest = latest_change(connection, entity_type, entity_id)?;
    let change_id = latest
        .as_ref()
        .map(|change| change.id.clone())
        .unwrap_or_default();

    let (query, payload_builder): (&str, fn(&rusqlite::Row<'_>) -> rusqlite::Result<String>) =
        match entity_type {
            "scope" => (
                "SELECT rev, updated_at, json_object(
                    'id', id, 'name', name, 'slug', slug, 'description', description,
                    'color', color, 'icon', icon, 'createdAt', created_at, 'updatedAt', updated_at)
                 FROM scopes WHERE id = ?1",
                |row| row.get(2),
            ),
            "recurrence" => (
                "SELECT rev, updated_at, json_object(
                    'id', id, 'title', title, 'scopeId', scope_id, 'description', description,
                    'frequency', frequency, 'weekdays', weekdays, 'startDate', start_date,
                    'endDate', end_date, 'isActive', is_active,
                    'generatedThrough', generated_through, 'createdAt', created_at,
                    'updatedAt', updated_at)
                 FROM recurrence_rules WHERE id = ?1",
                |row| row.get(2),
            ),
            "task" => (
                "SELECT rev, updated_at, json_object(
                    'id', id, 'title', title, 'scopeId', scope_id,
                    'originalScheduledDate', original_scheduled_date,
                    'scheduledDate', scheduled_date, 'completedAt', completed_at,
                    'completedOn', completed_on, 'recurrenceRuleId', recurrence_rule_id,
                    'priority', priority, 'sortOrder', sort_order,
                    'createdAt', created_at, 'updatedAt', updated_at)
                 FROM tasks WHERE id = ?1",
                |row| row.get(2),
            ),
            "note" => (
                "SELECT rev, updated_at, json_object(
                    'id', id, 'title', title, 'scopeId', scope_id,
                    'filePath', file_path, 'state', state, 'createdAt', created_at,
                    'updatedAt', updated_at, 'archivedAt', archived_at, 'pinned', pinned)
                 FROM notes WHERE id = ?1",
                |row| row.get(2),
            ),
            "attachment" => (
                "SELECT rev, created_at, json_object(
                    'id', id, 'noteId', note_id, 'filePath', file_path,
                    'mimeType', mime_type, 'originalName', original_name,
                    'byteSize', byte_size, 'createdAt', created_at)
                 FROM attachments WHERE id = ?1",
                |row| row.get(2),
            ),
            _ => return Err(AppError::new("validation", "Unknown entity type.")),
        };

    let row = connection
        .query_row(query, [entity_id], |row| {
            let revision: i64 = row.get(0)?;
            let updated_at: String = row.get(1)?;
            let payload = payload_builder(row)?;
            Ok((revision, updated_at, payload))
        })
        .optional()?;

    if let Some((revision, _updated_at, payload)) = row {
        let mut payload: Value = serde_json::from_str(&payload)
            .map_err(|error| AppError::new("sync", format!("Invalid local payload: {error}")))?;
        if entity_type == "note" {
            let path = payload
                .get("filePath")
                .and_then(Value::as_str)
                .ok_or_else(|| AppError::new("validation", "Note has no file path."))?;
            let body = note_service::read_synced_body(vault_path, path)?;
            payload["body"] = Value::String(body);
        }
        return Ok(Some(CurrentEntity {
            exists: true,
            revision,
            payload,
            change_id,
        }));
    }

    if let Some(latest) = latest
        && latest.deleted
    {
        return Ok(Some(CurrentEntity {
            exists: false,
            revision: latest.revision,
            payload: latest.data,
            change_id: latest.id,
        }));
    }
    Ok(None)
}

fn payload_updated_at(payload: &Value) -> String {
    payload
        .get("updatedAt")
        .or_else(|| payload.get("createdAt"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn normalize_remote_payload(change: &SyncChange) -> Value {
    let mut data = change.data.clone();
    if let Some(object) = data.as_object_mut() {
        object.remove("dataBase64");
        if change.deleted {
            object.remove("body");
        }
    }
    data
}

fn journal_conflict(
    connection: &Connection,
    change: &SyncChange,
    local: &CurrentEntity,
) -> Result<(), AppError> {
    let local_payload = serde_json::to_string(&local.payload)
        .map_err(|error| AppError::new("sync", error.to_string()))?;
    let remote_payload = serde_json::to_string(&normalize_remote_payload(change))
        .map_err(|error| AppError::new("sync", error.to_string()))?;
    connection.execute(
        "INSERT INTO sync_conflicts
            (id, entity_type, entity_id, local_revision, remote_revision,
             local_payload, remote_payload, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            uuid::Uuid::now_v7().to_string(),
            change.entity_type,
            change.entity_id,
            local.revision,
            change.revision,
            local_payload,
            remote_payload,
            now_utc()
        ],
    )?;
    Ok(())
}

/// Deterministic winner for concurrent edits: newest timestamp, then the
/// lexicographically greatest change id. Both devices compare the same values.
fn incoming_wins(change: &SyncChange, local: &CurrentEntity) -> bool {
    let local_time = payload_updated_at(&local.payload);
    match change.updated_at.cmp(&local_time) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => change.id > local.change_id,
    }
}

fn create_conflict_copy(
    connection: &Connection,
    vault_path: &Path,
    title: &str,
    scope_id: Option<&str>,
    body: &str,
) -> Result<(), AppError> {
    let folder = match scope_id {
        Some(id) => scope_repo::find_by_id(connection, id)?
            .map(|scope| scope.slug)
            .unwrap_or_else(|| "Notes".to_string()),
        None => "Notes".to_string(),
    };
    let directory = vault_path.join(&folder);
    fs::create_dir_all(&directory)
        .map_err(|error| AppError::io("Cannot create the conflict-note folder", error))?;
    let base = scope_domain::slugify(title);
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let mut relative = format!("{folder}/{base}-conflict-{stamp}.md");
    for suffix in 2..1000 {
        if !vault_path.join(&relative).exists() {
            break;
        }
        relative = format!("{folder}/{base}-conflict-{stamp}-{suffix}.md");
    }
    let id = uuid::Uuid::now_v7().to_string();
    let now = now_utc();
    let conflict_title = format!("{title} (conflict {stamp})");
    let scope_slug = match scope_id {
        Some(id) => scope_repo::find_by_id(connection, id)?.map(|scope| scope.slug),
        None => None,
    };
    note_service::write_synced_note(
        vault_path,
        &id,
        &conflict_title,
        scope_slug.as_deref(),
        &now,
        &now,
        false,
        body,
        &relative,
    )?;
    connection.execute(
        "INSERT INTO notes
            (id, title, scope_id, file_path, state, created_at, updated_at, file_modified_at, rev)
         VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5, ?6, 1)",
        params![
            id,
            conflict_title,
            scope_id,
            relative,
            now,
            fs::metadata(vault_path.join(&relative))
                .ok()
                .and_then(|metadata| metadata.modified().ok())
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|duration| duration.as_millis() as i64)
        ],
    )?;
    connection.execute("DELETE FROM notes_fts WHERE note_id = ?1", [&id])?;
    connection.execute(
        "INSERT INTO notes_fts (note_id, title, content) VALUES (?1, ?2, ?3)",
        params![id, conflict_title, body],
    )?;
    Ok(())
}

fn preserve_note_conflict(
    connection: &Connection,
    vault_path: &Path,
    payload: &Value,
) -> Result<(), AppError> {
    let title = payload
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Untitled note");
    let scope_id = payload.get("scopeId").and_then(Value::as_str);
    let body = payload.get("body").and_then(Value::as_str).unwrap_or("");
    if body.is_empty() && payload.get("filePath").and_then(Value::as_str).is_none() {
        return Ok(());
    }
    create_conflict_copy(connection, vault_path, title, scope_id, body)
}

fn ensure_scope_id(connection: &Connection, value: Option<&str>) -> Option<String> {
    value
        .filter(|id| {
            scope_repo::find_by_id(connection, id)
                .ok()
                .flatten()
                .is_some()
        })
        .map(str::to_string)
}

fn ensure_recurrence_id(connection: &Connection, value: Option<&str>) -> Option<String> {
    value
        .filter(|id| {
            connection
                .query_row("SELECT 1 FROM recurrence_rules WHERE id = ?1", [id], |_| {
                    Ok(())
                })
                .optional()
                .ok()
                .flatten()
                .is_some()
        })
        .map(str::to_string)
}

fn unique_scope_name(connection: &Connection, name: &str, id: &str) -> Result<String, AppError> {
    let exists = |candidate: &str| -> Result<bool, AppError> {
        Ok(connection
            .query_row(
                "SELECT 1 FROM scopes WHERE name = ?1 COLLATE NOCASE AND id != ?2",
                params![candidate, id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    };
    if !exists(name)? {
        return Ok(name.to_string());
    }
    for suffix in 2..1000 {
        let candidate = format!("{name} ({suffix})");
        if !exists(&candidate)? {
            return Ok(candidate);
        }
    }
    Err(AppError::new(
        "conflict",
        "Could not allocate a scope name.",
    ))
}

fn unique_scope_slug(connection: &Connection, slug: &str, id: &str) -> Result<String, AppError> {
    let exists = |candidate: &str| -> Result<bool, AppError> {
        Ok(connection
            .query_row(
                "SELECT 1 FROM scopes WHERE slug = ?1 AND id != ?2",
                params![candidate, id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    };
    if !exists(slug)? {
        return Ok(slug.to_string());
    }
    for suffix in 2..1000 {
        let candidate = format!("{slug}-{suffix}");
        if !exists(&candidate)? {
            return Ok(candidate);
        }
    }
    Err(AppError::new(
        "conflict",
        "Could not allocate a scope folder.",
    ))
}

fn apply_scope(connection: &Connection, change: &SyncChange, data: &Value) -> Result<(), AppError> {
    let id = change.entity_id.as_str();
    let name = data
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("validation", "Scope has no name."))?;
    let name = scope_domain::validate_name(name)?;
    let description = scope_domain::validate_description(
        data.get("description")
            .and_then(Value::as_str)
            .unwrap_or(""),
    )?;
    let color = scope_domain::validate_color(
        data.get("color")
            .and_then(Value::as_str)
            .unwrap_or("#2e7d4f"),
    )?;
    let icon =
        scope_domain::validate_icon(data.get("icon").and_then(Value::as_str).unwrap_or("folder"))?;
    let slug = data
        .get("slug")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 80))
        .map(scope_domain::slugify)
        .unwrap_or_else(|| scope_domain::slugify(&name));
    let created = data
        .get("createdAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(now_utc);
    let updated = data
        .get("updatedAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(|| created.clone());

    let exists: bool = connection
        .query_row("SELECT 1 FROM scopes WHERE id = ?1", [id], |_| Ok(()))
        .optional()?
        .is_some();

    if exists {
        let name = unique_scope_name(connection, &name, id)?;
        let slug = unique_scope_slug(connection, &slug, id)?;
        connection.execute(
            "UPDATE scopes SET name = ?1, slug = ?2, description = ?3, color = ?4,
                    icon = ?5, updated_at = ?6, rev = ?7 WHERE id = ?8",
            params![
                name,
                slug,
                description,
                color,
                icon,
                updated,
                change.revision,
                id
            ],
        )?;
    } else {
        let name = unique_scope_name(connection, &name, id)?;
        let slug = unique_scope_slug(connection, &slug, id)?;
        connection.execute(
            "INSERT INTO scopes
                (id, name, slug, description, color, icon, created_at, updated_at, rev)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                name,
                slug,
                description,
                color,
                icon,
                created,
                updated,
                change.revision
            ],
        )?;
    }
    Ok(())
}

fn apply_recurrence(
    connection: &Connection,
    change: &SyncChange,
    data: &Value,
) -> Result<(), AppError> {
    let id = change.entity_id.as_str();
    let title = data
        .get("title")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("validation", "Recurring task has no title."))?;
    if !clean(title, 200) {
        return Err(AppError::new(
            "validation",
            "Recurring task title is invalid.",
        ));
    }
    let frequency = data
        .get("frequency")
        .and_then(Value::as_str)
        .filter(|value| *value == "daily" || *value == "weekly")
        .ok_or_else(|| AppError::new("validation", "Invalid recurrence frequency."))?;
    let weekdays = data
        .get("weekdays")
        .and_then(Value::as_i64)
        .unwrap_or(127)
        .clamp(1, 127) as i32;
    let start_date = data
        .get("startDate")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("validation", "Recurrence has no start date."))?;
    let start_date = crate::domain::date::validate_date(start_date)?;
    let end_date = match data.get("endDate").and_then(Value::as_str) {
        Some(value) if !value.is_empty() => Some(crate::domain::date::validate_date(value)?),
        _ => None,
    };
    if let Some(end) = &end_date
        && end < &start_date
    {
        return Err(AppError::new(
            "validation",
            "Recurrence end date precedes its start.",
        ));
    }
    let scope_id = ensure_scope_id(connection, data.get("scopeId").and_then(Value::as_str));
    let description = data
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("");
    let description: String = description.chars().take(MAX_TEXT).collect();
    let is_active = data
        .get("isActive")
        .map(|value| value.as_bool().unwrap_or_else(|| value.as_i64() == Some(1)))
        .unwrap_or(true);
    let generated_through = match data.get("generatedThrough").and_then(Value::as_str) {
        Some(value) if !value.is_empty() => Some(crate::domain::date::validate_date(value)?),
        _ => None,
    };
    let created = data
        .get("createdAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(now_utc);
    let updated = data
        .get("updatedAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(|| created.clone());

    connection.execute(
        "INSERT INTO recurrence_rules
            (id, title, scope_id, description, frequency, weekdays, start_date,
             end_date, is_active, generated_through, created_at, updated_at, rev)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, scope_id = excluded.scope_id,
            description = excluded.description, frequency = excluded.frequency,
            weekdays = excluded.weekdays, start_date = excluded.start_date,
            end_date = excluded.end_date, is_active = excluded.is_active,
            generated_through = excluded.generated_through,
            updated_at = excluded.updated_at, rev = excluded.rev",
        params![
            id,
            title,
            scope_id,
            description,
            frequency,
            weekdays,
            start_date,
            end_date,
            is_active as i64,
            generated_through,
            created,
            updated,
            change.revision
        ],
    )?;
    Ok(())
}

fn merge_duplicate_occurrence(
    connection: &Connection,
    change: &SyncChange,
    data: &Value,
) -> Result<bool, AppError> {
    let Some(rule_id) = data.get("recurrenceRuleId").and_then(Value::as_str) else {
        return Ok(false);
    };
    let Some(original) = data.get("originalScheduledDate").and_then(Value::as_str) else {
        return Ok(false);
    };
    let existing: Option<String> = connection
        .query_row(
            "SELECT id FROM tasks WHERE recurrence_rule_id = ?1 AND original_scheduled_date = ?2",
            params![rule_id, original],
            |row| row.get(0),
        )
        .optional()?;
    let Some(existing_id) = existing else {
        return Ok(false);
    };
    if existing_id == change.entity_id {
        return Ok(false);
    }
    if let Some(completed_at) = data.get("completedAt").and_then(Value::as_str) {
        let existing_completed: Option<String> = connection.query_row(
            "SELECT completed_at FROM tasks WHERE id = ?1",
            [&existing_id],
            |row| row.get(0),
        )?;
        if existing_completed.is_none() {
            let completed_on = data
                .get("completedOn")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let updated = data
                .get("updatedAt")
                .and_then(Value::as_str)
                .unwrap_or(completed_at);
            connection.execute(
                "UPDATE tasks SET completed_at = ?1, completed_on = ?2, updated_at = ?3
                 WHERE id = ?4",
                params![completed_at, completed_on, updated, existing_id],
            )?;
        }
    }
    Ok(true)
}

fn apply_task(connection: &Connection, change: &SyncChange, data: &Value) -> Result<(), AppError> {
    let id = change.entity_id.as_str();
    let title = data
        .get("title")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("validation", "Task has no title."))?;
    if !clean(title, 200) {
        return Err(AppError::new("validation", "Task title is invalid."));
    }
    let original = crate::domain::date::validate_date(
        data.get("originalScheduledDate")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::new("validation", "Task has no original date."))?,
    )?;
    let scheduled = crate::domain::date::validate_date(
        data.get("scheduledDate")
            .and_then(Value::as_str)
            .unwrap_or(&original),
    )?;
    if merge_duplicate_occurrence(connection, change, data)? {
        return Ok(());
    }

    let scope_id = ensure_scope_id(connection, data.get("scopeId").and_then(Value::as_str));
    let recurrence_id = ensure_recurrence_id(
        connection,
        data.get("recurrenceRuleId").and_then(Value::as_str),
    );
    let completed_at = data
        .get("completedAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string);
    let completed_on = data
        .get("completedOn")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 10))
        .map(str::to_string);
    let (completed_at, completed_on) = match (completed_at, completed_on) {
        (Some(at), Some(on)) => (Some(at), Some(on)),
        _ => (None, None),
    };
    let priority = data
        .get("priority")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .clamp(0, 3);
    let sort_order = data.get("sortOrder").and_then(Value::as_i64);
    let created = data
        .get("createdAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(now_utc);
    let updated = data
        .get("updatedAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(|| created.clone());

    connection.execute(
        "INSERT INTO tasks
            (id, title, scope_id, original_scheduled_date, scheduled_date,
             completed_at, completed_on, recurrence_rule_id, priority, sort_order,
             created_at, updated_at, rev)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, scope_id = excluded.scope_id,
            original_scheduled_date = excluded.original_scheduled_date,
            scheduled_date = excluded.scheduled_date,
            completed_at = excluded.completed_at, completed_on = excluded.completed_on,
            recurrence_rule_id = excluded.recurrence_rule_id,
            priority = excluded.priority, sort_order = excluded.sort_order,
            updated_at = excluded.updated_at, rev = excluded.rev",
        params![
            id,
            title,
            scope_id,
            original,
            scheduled,
            completed_at,
            completed_on,
            recurrence_id,
            priority,
            sort_order,
            created,
            updated,
            change.revision
        ],
    )?;
    Ok(())
}

fn note_file_path_available(
    connection: &Connection,
    vault_path: &Path,
    path: &str,
    note_id: &str,
) -> Result<bool, AppError> {
    let owner: Option<String> = connection
        .query_row(
            "SELECT id FROM notes WHERE file_path = ?1 AND id != ?2",
            params![path, note_id],
            |row| row.get(0),
        )
        .optional()?;
    if owner.is_some() {
        return Ok(false);
    }
    let absolute = vault_path.join(path);
    if !absolute.exists() {
        return Ok(true);
    }
    let own_record: bool = connection
        .query_row(
            "SELECT 1 FROM notes WHERE id = ?1 AND file_path = ?2",
            params![note_id, path],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    Ok(own_record)
}

fn unique_note_path(
    connection: &Connection,
    vault_path: &Path,
    preferred: &str,
    note_id: &str,
) -> Result<String, AppError> {
    if note_file_path_available(connection, vault_path, preferred, note_id)? {
        return Ok(preferred.to_string());
    }
    let path = Path::new(preferred);
    let parent = path.parent().and_then(Path::to_str).unwrap_or("Notes");
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("note");
    for suffix in 2..10_000 {
        let candidate = format!("{parent}/{stem}-sync-{suffix}.md");
        if note_file_path_available(connection, vault_path, &candidate, note_id)? {
            return Ok(candidate);
        }
    }
    Err(AppError::new(
        "conflict",
        "Could not allocate a note file name.",
    ))
}

fn bool_field(data: &Value, key: &str) -> bool {
    data.get(key)
        .map(|value| value.as_bool().unwrap_or_else(|| value.as_i64() == Some(1)))
        .unwrap_or(false)
}

fn apply_note(
    connection: &Connection,
    vault_path: &Path,
    change: &SyncChange,
    data: &Value,
) -> Result<(), AppError> {
    let id = change.entity_id.as_str();
    let title = data
        .get("title")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 200))
        .unwrap_or("Untitled note");
    let body = data.get("body").and_then(Value::as_str).unwrap_or("");
    if body.len() > MAX_NOTE_BYTES {
        return Err(AppError::new(
            "validation",
            "Note is too large to synchronize.",
        ));
    }
    let preferred = data
        .get("filePath")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("validation", "Note has no file path."))?;
    let preferred = note_service::validate_note_relative_path(preferred)?;
    let file_path = unique_note_path(connection, vault_path, &preferred, id)?;
    let scope_id = ensure_scope_id(connection, data.get("scopeId").and_then(Value::as_str));
    let archived = bool_field(data, "archived")
        || data.get("archivedAt").and_then(Value::as_str).is_some()
        || data.get("state").and_then(Value::as_str) == Some("archived");
    let state = if archived { "archived" } else { "active" };
    let pinned = bool_field(data, "pinned");
    let created = data
        .get("createdAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(now_utc);
    let updated = data
        .get("updatedAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(|| created.clone());
    let archived_at = if archived {
        data.get("archivedAt")
            .and_then(Value::as_str)
            .filter(|value| clean(value, 40))
            .map(str::to_string)
            .or_else(|| Some(updated.clone()))
    } else {
        None
    };
    let scope_slug = match &scope_id {
        Some(scope_id) => scope_repo::find_by_id(connection, scope_id)?.map(|scope| scope.slug),
        None => None,
    };
    let modified = note_service::write_synced_note(
        vault_path,
        id,
        title,
        scope_slug.as_deref(),
        &created,
        &updated,
        archived,
        body,
        &file_path,
    )?;

    let old_path: Option<String> = connection
        .query_row("SELECT file_path FROM notes WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()?;
    connection.execute(
        "INSERT INTO notes
            (id, title, scope_id, file_path, state, created_at, updated_at,
             file_modified_at, archived_at, pinned, rev)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, scope_id = excluded.scope_id,
            file_path = excluded.file_path, state = excluded.state,
            updated_at = excluded.updated_at,
            file_modified_at = excluded.file_modified_at,
            archived_at = excluded.archived_at, pinned = excluded.pinned,
            rev = excluded.rev",
        params![
            id,
            title,
            scope_id,
            file_path,
            state,
            created,
            updated,
            modified,
            archived_at,
            pinned as i64,
            change.revision
        ],
    )?;
    if let Some(old_path) = old_path
        && old_path != file_path
    {
        let old_absolute = vault_path.join(&old_path);
        if old_absolute.is_file() {
            let _ = fs::remove_file(old_absolute);
        }
    }
    connection.execute("DELETE FROM notes_fts WHERE note_id = ?1", [id])?;
    connection.execute(
        "INSERT INTO notes_fts (note_id, title, content) VALUES (?1, ?2, ?3)",
        params![id, title, body],
    )?;
    Ok(())
}

fn apply_attachment(
    connection: &Connection,
    vault_path: &Path,
    change: &SyncChange,
    data: &Value,
) -> Result<(), AppError> {
    let id = change.entity_id.as_str();
    let note_id = data
        .get("noteId")
        .and_then(Value::as_str)
        .filter(|value| valid_id(value))
        .ok_or_else(|| AppError::new("validation", "Attachment has no note."))?;
    let note_exists: bool = connection
        .query_row("SELECT 1 FROM notes WHERE id = ?1", [note_id], |_| Ok(()))
        .optional()?
        .is_some();
    if !note_exists {
        return Err(AppError::new(
            "validation",
            "The attachment's note has not arrived yet.",
        ));
    }
    let path = data
        .get("filePath")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("validation", "Attachment has no path."))?;
    attachment_relative_path(note_id, path)?;
    let encoded = data
        .get("dataBase64")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("validation", "Attachment has no data."))?;
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| AppError::new("validation", "Attachment data is not valid base64."))?;
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err(AppError::new(
            "validation",
            "Attachment is too large to synchronize.",
        ));
    }
    let mime = data
        .get("mimeType")
        .and_then(Value::as_str)
        .filter(|value| value.starts_with("image/") || *value == "application/pdf")
        .ok_or_else(|| AppError::new("validation", "Unsupported attachment MIME type."))?;
    if mime.len() > 120 {
        return Err(AppError::new("validation", "Invalid attachment MIME type."));
    }
    let original = data
        .get("originalName")
        .and_then(Value::as_str)
        .filter(|value| value.chars().count() <= 255)
        .unwrap_or("attachment");
    let created = data
        .get("createdAt")
        .and_then(Value::as_str)
        .filter(|value| clean(value, 40))
        .map(str::to_string)
        .unwrap_or_else(now_utc);

    let absolute = vault_path.join(path);
    if let Some(parent) = absolute.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| AppError::io("Cannot create the attachment folder", error))?;
    }
    atomic_write(&absolute, &bytes)?;
    connection.execute(
        "INSERT INTO attachments
            (id, note_id, file_path, mime_type, original_name, byte_size, created_at, rev)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
            note_id = excluded.note_id, file_path = excluded.file_path,
            mime_type = excluded.mime_type, original_name = excluded.original_name,
            byte_size = excluded.byte_size, rev = excluded.rev",
        params![
            id,
            note_id,
            path,
            mime,
            original,
            bytes.len() as i64,
            created,
            change.revision
        ],
    )?;
    Ok(())
}

fn move_note_to_trash(vault_path: &Path, id: &str, file_path: &str) -> Result<(), AppError> {
    let relative = note_service::validate_note_relative_path(file_path)?;
    let source = vault_path.join(&relative);
    if !source.is_file() {
        return Ok(());
    }
    let trash_root = vault_path.join(".trash");
    fs::create_dir_all(&trash_root)
        .map_err(|error| AppError::io("Cannot create the vault trash", error))?;
    let stamp = chrono::Local::now().format("%Y-%m-%dT%H-%M-%S");
    let trash = trash_root.join(format!("{stamp}-sync-{id}"));
    fs::create_dir_all(&trash)
        .map_err(|error| AppError::io("Cannot create a trash folder", error))?;
    if let Some(name) = source.file_name() {
        let _ = fs::rename(&source, trash.join(name));
    }
    Ok(())
}

fn apply_delete(
    connection: &Connection,
    vault_path: &Path,
    change: &SyncChange,
    data: &Value,
) -> Result<(), AppError> {
    match change.entity_type.as_str() {
        "scope" => {
            connection.execute("DELETE FROM scopes WHERE id = ?1", [&change.entity_id])?;
        }
        "recurrence" => {
            connection.execute(
                "DELETE FROM recurrence_rules WHERE id = ?1",
                [&change.entity_id],
            )?;
        }
        "task" => {
            connection.execute("DELETE FROM tasks WHERE id = ?1", [&change.entity_id])?;
        }
        "note" => {
            let file_path = connection
                .query_row(
                    "SELECT file_path FROM notes WHERE id = ?1",
                    [&change.entity_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .or_else(|| {
                    data.get("filePath")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                });
            if let Some(path) = file_path {
                move_note_to_trash(vault_path, &change.entity_id, &path)?;
            }
            let attachments = vault_path.join("Attachments").join(&change.entity_id);
            if attachments.is_dir() {
                let trash_root = vault_path.join(".trash");
                let stamp = chrono::Local::now().format("%Y-%m-%dT%H-%M-%S");
                let target =
                    trash_root.join(format!("{stamp}-sync-{}-attachments", change.entity_id));
                let _ = fs::create_dir_all(&trash_root);
                let _ = fs::rename(&attachments, target);
            }
            connection.execute(
                "DELETE FROM notes_fts WHERE note_id = ?1",
                [&change.entity_id],
            )?;
            connection.execute("DELETE FROM notes WHERE id = ?1", [&change.entity_id])?;
        }
        "attachment" => {
            let file_path = connection
                .query_row(
                    "SELECT file_path FROM attachments WHERE id = ?1",
                    [&change.entity_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .or_else(|| {
                    data.get("filePath")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                });
            connection.execute("DELETE FROM attachments WHERE id = ?1", [&change.entity_id])?;
            if let Some(path) = file_path
                && valid_relative_path(&path).is_ok()
            {
                let absolute = vault_path.join(path);
                if absolute.is_file() {
                    let _ = fs::remove_file(absolute);
                }
            }
        }
        other => {
            return Err(AppError::new(
                "validation",
                format!("Unknown entity type {other}."),
            ));
        }
    }
    Ok(())
}

fn apply_upsert(
    connection: &Connection,
    vault_path: &Path,
    change: &SyncChange,
    data: &Value,
) -> Result<(), AppError> {
    match change.entity_type.as_str() {
        "scope" => apply_scope(connection, change, data),
        "recurrence" => apply_recurrence(connection, change, data),
        "task" => apply_task(connection, change, data),
        "note" => apply_note(connection, vault_path, change, data),
        "attachment" => apply_attachment(connection, vault_path, change, data),
        other => Err(AppError::new(
            "validation",
            format!("Unknown entity type {other}."),
        )),
    }
}

fn transaction_apply(
    connection: &mut Connection,
    vault_path: &Path,
    change: &SyncChange,
) -> Result<&'static str, AppError> {
    let transaction = connection.transaction()?;
    set_applying(&transaction, true)?;

    let result = (|| -> Result<&'static str, AppError> {
        let data = normalize_remote_payload(change);
        let current = load_current(
            &transaction,
            vault_path,
            &change.entity_type,
            &change.entity_id,
        )?;

        if change.deleted {
            let Some(current) = current else {
                return Ok("ignored");
            };
            if !current.exists {
                return Ok("ignored");
            }
            let fast_forward = change.base_revision >= current.revision;
            if fast_forward {
                apply_delete(&transaction, vault_path, change, &change.data)?;
                return Ok("applied");
            }
            let wins = incoming_wins(change, &current);
            journal_conflict(&transaction, change, &current)?;
            if wins {
                if change.entity_type == "note" {
                    preserve_note_conflict(&transaction, vault_path, &current.payload)?;
                }
                apply_delete(&transaction, vault_path, change, &change.data)?;
                return Ok("applied");
            }
            return Ok("conflict");
        }

        let Some(current) = current else {
            apply_upsert(&transaction, vault_path, change, &change.data)?;
            return Ok("applied");
        };

        let same = current.payload == data;
        if same {
            if change.revision > current.revision && current.exists {
                let rev_sql = match change.entity_type.as_str() {
                    "scope" => "UPDATE scopes SET rev = ?1 WHERE id = ?2",
                    "recurrence" => "UPDATE recurrence_rules SET rev = ?1 WHERE id = ?2",
                    "task" => "UPDATE tasks SET rev = ?1 WHERE id = ?2",
                    "note" => "UPDATE notes SET rev = ?1 WHERE id = ?2",
                    "attachment" => "UPDATE attachments SET rev = ?1 WHERE id = ?2",
                    _ => "",
                };
                if !rev_sql.is_empty() {
                    transaction.execute(rev_sql, params![change.revision, change.entity_id])?;
                }
            }
            return Ok("merged");
        }

        let fast_forward = !current.exists || change.base_revision >= current.revision;
        if fast_forward {
            if change.entity_type == "note" && current.exists {
                // A normal fast-forward move/update replaces the file; there is
                // no losing edit because the remote change is a descendant.
            }
            apply_upsert(&transaction, vault_path, change, &change.data)?;
            return Ok("applied");
        }

        let wins = incoming_wins(change, &current);
        journal_conflict(&transaction, change, &current)?;
        if wins {
            if change.entity_type == "note" {
                preserve_note_conflict(&transaction, vault_path, &current.payload)?;
            }
            apply_upsert(&transaction, vault_path, change, &change.data)?;
            Ok("applied")
        } else {
            if change.entity_type == "note" {
                preserve_note_conflict(&transaction, vault_path, &data)?;
            }
            Ok("conflict")
        }
    })();

    match result {
        Ok(outcome) => {
            record_change(&transaction, change)?;
            set_applying(&transaction, false)?;
            transaction.commit()?;
            Ok(outcome)
        }
        Err(error) => Err(error),
    }
}

fn validate_change(change: &SyncChange, local_device: &str) -> Result<(), AppError> {
    if !valid_id(&change.id) {
        return Err(AppError::new("validation", "Invalid change id."));
    }
    if !valid_id(&change.device_id) {
        return Err(AppError::new("validation", "Invalid device id."));
    }
    if change.device_id == local_device {
        return Err(AppError::new(
            "validation",
            "A device cannot push its own changes.",
        ));
    }
    if !matches!(
        change.entity_type.as_str(),
        "scope" | "recurrence" | "task" | "note" | "attachment"
    ) {
        return Err(AppError::new("validation", "Unknown entity type."));
    }
    if !valid_id(&change.entity_id) {
        return Err(AppError::new("validation", "Invalid entity id."));
    }
    if change.revision <= 0 || change.base_revision < 0 {
        return Err(AppError::new("validation", "Invalid revision."));
    }
    if change.updated_at.chars().count() > 60 {
        return Err(AppError::new("validation", "Invalid change timestamp."));
    }
    if !change.deleted && !change.data.is_object() {
        return Err(AppError::new("validation", "Invalid change payload."));
    }
    Ok(())
}

/// Apply incoming changes one at a time. Each change is idempotent and
/// independently journaled.
pub fn apply_changes(
    connection: &mut Connection,
    vault_path: &Path,
    local_device: &str,
    changes: &[SyncChange],
) -> ApplySummary {
    let mut summary = ApplySummary::default();
    for change in changes {
        if let Err(error) = validate_change(change, local_device) {
            summary
                .rejected
                .push((change.id.clone(), error.to_string()));
            continue;
        }
        let duplicate: bool = connection
            .query_row(
                "SELECT 1 FROM sync_changes WHERE id = ?1",
                [&change.id],
                |_| Ok(()),
            )
            .optional()
            .unwrap_or(None)
            .is_some();
        if duplicate {
            continue;
        }
        let conflicts_before = count_conflicts(connection);
        match transaction_apply(connection, vault_path, change) {
            Ok(outcome) => {
                if count_conflicts(connection) > conflicts_before {
                    summary.conflicts += 1;
                }
                match outcome {
                    "applied" => summary.applied += 1,
                    "merged" => summary.merged += 1,
                    "conflict" => {}
                    _ => {}
                }
            }
            Err(error) => {
                tracing::warn!(
                    change = %change.id,
                    entity = %change.entity_id,
                    "rejected remote change: {error}"
                );
                summary
                    .rejected
                    .push((change.id.clone(), error.to_string()));
            }
        }
    }
    summary
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn connection() -> Connection {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        connection
            .execute_batch("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = OFF;")
            .expect("pragmas");
        db::migrations()
            .to_latest(&mut connection)
            .expect("migrations");
        connection
    }

    #[test]
    fn triggers_capture_changes_and_tombstones() {
        let connection = connection();
        let now = now_utc();
        connection
            .execute(
                "INSERT INTO tasks (id, title, original_scheduled_date, scheduled_date, created_at, updated_at)
                 VALUES ('task-1', 'Write tests', '2026-11-29', '2026-11-29', ?1, ?1)",
                [&now],
            )
            .expect("insert task");
        let (revision, count): (i64, i64) = connection
            .query_row(
                "SELECT t.rev, (SELECT COUNT(*) FROM sync_changes WHERE entity_id = 'task-1')
                 FROM tasks t WHERE id = 'task-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("row");
        assert_eq!(revision, 1);
        assert_eq!(count, 1);

        connection
            .execute(
                "UPDATE tasks SET completed_at = ?1, completed_on = '2026-11-29' WHERE id = 'task-1'",
                [&now],
            )
            .expect("complete");
        let revision: i64 = connection
            .query_row("SELECT rev FROM tasks WHERE id = 'task-1'", [], |row| {
                row.get(0)
            })
            .expect("revision");
        assert_eq!(revision, 2);

        connection
            .execute("DELETE FROM tasks WHERE id = 'task-1'", [])
            .expect("delete");
        let tombstone: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sync_changes WHERE entity_id = 'task-1' AND deleted = 1",
                [],
                |row| row.get(0),
            )
            .expect("tombstone");
        assert_eq!(tombstone, 1);
    }

    #[test]
    fn backfill_seeds_existing_rows_once() {
        let mut connection = connection();
        let now = now_utc();
        connection
            .execute(
                "INSERT INTO scopes (id, name, slug, created_at, updated_at)
                 VALUES ('scope-1', 'CP', 'cp', ?1, ?1)",
                [&now],
            )
            .expect("scope");
        connection
            .execute("UPDATE scopes SET rev = 0", [])
            .expect("reset rev");
        connection
            .execute("DELETE FROM sync_changes", [])
            .expect("clear log");
        let inserted = backfill(&mut connection).expect("backfill");
        assert!(inserted >= 1);
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM sync_changes", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 1);
        backfill(&mut connection).expect("second backfill");
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM sync_changes", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 1);
    }
    fn two_devices() -> (Connection, Connection, tempfile::TempDir, tempfile::TempDir) {
        let mut left = connection();
        let mut right = connection();
        meta_set(&left, "device_id", "device-left").expect("left id");
        meta_set(&right, "device_id", "device-right").expect("right id");
        let left_vault = tempfile::tempdir().expect("left vault");
        let right_vault = tempfile::tempdir().expect("right vault");
        crate::services::scopes::ensure_vault_dirs(left_vault.path()).expect("left dirs");
        crate::services::scopes::ensure_vault_dirs(right_vault.path()).expect("right dirs");
        (left, right, left_vault, right_vault)
    }

    fn exchange(
        source: &Connection,
        source_vault: &Path,
        source_device: &str,
        target: &mut Connection,
        target_vault: &Path,
    ) -> ApplySummary {
        let (changes, _) =
            pending_changes(source, source_vault, source_device, 0, 100).expect("pending");
        let target_device = device_id(target).expect("target device");
        apply_changes(target, target_vault, &target_device, &changes)
    }

    #[test]
    fn incremental_task_note_and_attachment_sync_is_idempotent() {
        let (mut left, mut right, left_vault, right_vault) = two_devices();
        let today = crate::time::today_local();
        let scope = crate::services::scopes::create(
            &left,
            left_vault.path(),
            crate::services::scopes::ScopeInput {
                name: "CP".to_string(),
                description: None,
                color: None,
                icon: None,
            },
        )
        .expect("scope");
        let task = crate::db::repositories::tasks::create(
            &left,
            "Solve graphs",
            Some(&scope.id),
            &today,
            2,
        )
        .expect("task");
        let note = note_service::create_note(
            &left,
            left_vault.path(),
            "Graph Theory",
            Some(&scope.id),
            Some("Euler paths and trees."),
        )
        .expect("note");
        let attachment = note_service::save_attachment(
            &left,
            left_vault.path(),
            &note.id,
            "graph.png",
            "image/png",
            "iVBORw0KGgo=",
        )
        .expect("attachment");

        let summary = exchange(
            &left,
            left_vault.path(),
            "device-left",
            &mut right,
            right_vault.path(),
        );
        assert_eq!(summary.applied, 4, "scope, task, note, attachment");
        assert!(summary.rejected.is_empty());

        let synced_task: String = right
            .query_row("SELECT title FROM tasks WHERE id = ?1", [&task.id], |row| {
                row.get(0)
            })
            .expect("task copied");
        assert_eq!(synced_task, "Solve graphs");
        let note_body = note_service::read_synced_body(right_vault.path(), "cp/graph-theory.md")
            .expect("note copied");
        assert!(note_body.contains("Euler paths"));
        let copied_attachment = right_vault.path().join(&attachment.file_path);
        assert!(copied_attachment.is_file());

        // Replaying the same change feed is a no-op.
        let summary = exchange(
            &left,
            left_vault.path(),
            "device-left",
            &mut right,
            right_vault.path(),
        );
        assert_eq!(summary.applied, 0);
        let task_count: i64 = right
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count");
        assert_eq!(task_count, 1);

        // A local edit on the right arrives back on the left as a normal update.
        crate::db::repositories::tasks::set_completed(&right, &task.id, true).expect("complete");
        let summary = exchange(
            &right,
            right_vault.path(),
            "device-right",
            &mut left,
            left_vault.path(),
        );
        assert_eq!(summary.applied, 1);
        let completed: Option<String> = left
            .query_row(
                "SELECT completed_at FROM tasks WHERE id = ?1",
                [&task.id],
                |row| row.get(0),
            )
            .expect("completion copied");
        assert!(completed.is_some());

        // Deleting the task produces a tombstone.
        crate::db::repositories::tasks::delete(&left, &task.id).expect("delete");
        let summary = exchange(
            &left,
            left_vault.path(),
            "device-left",
            &mut right,
            right_vault.path(),
        );
        assert!(summary.applied >= 1);
        let remaining: i64 = right
            .query_row(
                "SELECT COUNT(*) FROM tasks WHERE id = ?1",
                [&task.id],
                |row| row.get(0),
            )
            .expect("deleted");
        assert_eq!(remaining, 0);
    }

    #[test]
    fn note_image_and_attachment_body_sync_to_a_second_device() {
        let (left, mut right, left_vault, right_vault) = two_devices();
        let note = note_service::create_note(
            &left,
            left_vault.path(),
            "Image Note",
            None,
            Some("Before image"),
        )
        .expect("note");
        let attachment = note_service::save_attachment(
            &left,
            left_vault.path(),
            &note.id,
            "diagram.png",
            "image/png",
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlGQAAAAASUVORK5CYII=",
        )
        .expect("attachment");
        let body = format!("Before image\n\n{}", attachment.markdown);
        note_service::save_note(
            &left,
            left_vault.path(),
            &note.id,
            "Image Note",
            &body,
            None,
            true,
        )
        .expect("save body");

        let summary = exchange(
            &left,
            left_vault.path(),
            "device-left",
            &mut right,
            right_vault.path(),
        );
        eprintln!("IMAGE SYNC: {summary:?}");
        let detail =
            note_service::read_note(&right, right_vault.path(), &note.id).expect("read right");
        assert!(detail.body.contains(attachment.markdown.as_str()));
        let image = note_service::read_note_image(
            &right,
            right_vault.path(),
            &note.id,
            &format!("../{}", attachment.file_path),
        )
        .expect("image should load on second device");
        assert!(image.starts_with("data:image/png;base64,"));
    }

    #[test]
    fn concurrent_edits_converge_and_are_preserved_in_the_conflict_journal() {
        let (mut left, mut right, left_vault, right_vault) = two_devices();
        let today = crate::time::today_local();
        let task = crate::db::repositories::tasks::create(&left, "Original", None, &today, 0)
            .expect("task");
        exchange(
            &left,
            left_vault.path(),
            "device-left",
            &mut right,
            right_vault.path(),
        );

        crate::db::repositories::tasks::update(&left, &task.id, "Left edit", None, &today, 0)
            .expect("left edit");
        crate::db::repositories::tasks::update(&right, &task.id, "Right edit", None, &today, 0)
            .expect("right edit");

        let left_to_right = exchange(
            &left,
            left_vault.path(),
            "device-left",
            &mut right,
            right_vault.path(),
        );
        let right_to_left = exchange(
            &right,
            right_vault.path(),
            "device-right",
            &mut left,
            left_vault.path(),
        );
        assert_eq!(left_to_right.conflicts + right_to_left.conflicts, 2);

        let left_title: String = left
            .query_row("SELECT title FROM tasks WHERE id = ?1", [&task.id], |row| {
                row.get(0)
            })
            .expect("left title");
        let right_title: String = right
            .query_row("SELECT title FROM tasks WHERE id = ?1", [&task.id], |row| {
                row.get(0)
            })
            .expect("right title");
        assert_eq!(left_title, right_title, "both devices converge");
        assert!(left_title == "Left edit" || left_title == "Right edit");
        assert_eq!(count_conflicts(&left), 1);
        assert_eq!(count_conflicts(&right), 1);
    }
}
