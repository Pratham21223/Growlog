use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{Local, NaiveTime, SecondsFormat, TimeZone, Utc};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use walkdir::WalkDir;

use crate::db::repositories::scopes as scope_repo;
use crate::domain::scope;
use crate::error::AppError;
use crate::time::now_utc;
use crate::vault::atomic_write;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub id: String,
    pub title: String,
    pub scope_id: Option<String>,
    pub scope_name: Option<String>,
    pub scope_color: Option<String>,
    pub scope_icon: Option<String>,
    pub file_path: String,
    pub state: String,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
    pub file_modified_at: Option<i64>,
    pub pinned: bool,
    pub last_viewed_at: Option<String>,
    pub snippet: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDetail {
    pub note: NoteSummary,
    pub body: String,
    pub file_modified_at: Option<i64>,
    pub missing: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub note_id: String,
    pub file_path: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub original_name: Option<String>,
    pub created_at: String,
    pub markdown: String,
}

const SELECT_NOTE: &str = "
    SELECT n.id, n.title, n.scope_id, s.name, s.color, s.icon,
           n.file_path, n.state, n.created_at, n.updated_at, n.archived_at,
           n.file_modified_at, n.pinned, n.last_viewed_at
    FROM notes n
    LEFT JOIN scopes s ON s.id = n.scope_id
";

fn map_note(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSummary> {
    Ok(NoteSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        scope_id: row.get(2)?,
        scope_name: row.get(3)?,
        scope_color: row.get(4)?,
        scope_icon: row.get(5)?,
        file_path: row.get(6)?,
        state: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        archived_at: row.get(10)?,
        file_modified_at: row.get(11)?,
        pinned: row.get::<_, i64>(12)? != 0,
        last_viewed_at: row.get(13)?,
        snippet: row.get::<_, Option<String>>(14).ok().flatten(),
    })
}

fn note_slug(title: &str) -> String {
    let slug = scope::slugify(title);
    if slug == "scope" {
        "note".to_string()
    } else {
        slug
    }
}

fn mtime_ms(path: &Path) -> Option<i64> {
    fs::metadata(path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
}

fn unique_note_path(
    vault_path: &Path,
    folder: &str,
    slug: &str,
) -> Result<(String, PathBuf), AppError> {
    let directory = vault_path.join(folder);
    fs::create_dir_all(&directory)
        .map_err(|error| AppError::io(format!("Cannot create {}", directory.display()), error))?;

    for suffix in 0..10_000 {
        let file_name = if suffix == 0 {
            format!("{slug}.md")
        } else {
            format!("{slug}-{}.md", suffix + 1)
        };
        let absolute = directory.join(&file_name);
        if !absolute.exists() {
            let relative = format!("{folder}/{file_name}");
            return Ok((relative, absolute));
        }
    }
    Err(AppError::new(
        "conflict",
        "Could not allocate a unique note file name.",
    ))
}

fn normalize_relative(path: &Path) -> String {
    path.components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

pub(crate) fn split_frontmatter(content: &str) -> (Option<&str>, &str) {
    if let Some(rest) = content.strip_prefix("---\n")
        && let Some(end) = rest.find("\n---\n")
    {
        return (Some(&rest[..end]), &rest[end + 5..]);
    }
    (None, content)
}

#[derive(Debug, Default)]
struct ParsedFrontmatter {
    id: Option<String>,
    title: Option<String>,
    scope_set: bool,
    scope_slug: Option<String>,
    archived: Option<bool>,
    created_at: Option<String>,
}

fn parse_frontmatter(frontmatter: Option<&str>) -> ParsedFrontmatter {
    let Some(frontmatter) = frontmatter else {
        return ParsedFrontmatter::default();
    };
    let mut parsed = ParsedFrontmatter::default();
    for line in frontmatter.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        match key {
            "growlog_id" => {
                if !value.is_empty() {
                    parsed.id = Some(value.trim_matches(['"', '\'']).to_string());
                }
            }
            "title" => {
                parsed.title = Some(if value.starts_with('"') {
                    serde_json::from_str(value).unwrap_or_else(|_| value.to_string())
                } else {
                    value.to_string()
                });
            }
            "scope" => {
                parsed.scope_set = true;
                parsed.scope_slug = if value.is_empty() || value == "null" {
                    None
                } else {
                    Some(value.trim_matches(['"', '\'']).to_string())
                };
            }
            "archived" => parsed.archived = Some(value == "true"),
            "created_at" if !value.is_empty() => {
                parsed.created_at = Some(value.to_string());
            }
            _ => {}
        }
    }
    parsed
}

pub(crate) fn render_note(
    id: &str,
    title: &str,
    scope_slug: Option<&str>,
    created_at: &str,
    updated_at: &str,
    archived: bool,
    body: &str,
) -> String {
    let title = serde_json::to_string(title).unwrap_or_else(|_| "\"\"".to_string());
    let scope_line = match scope_slug {
        Some(value) => format!("scope: {value}"),
        None => "scope: null".to_string(),
    };
    format!(
        "---\ngrowlog_id: {id}\ntitle: {title}\n{scope_line}\ncreated_at: {created_at}\nupdated_at: {updated_at}\narchived: {archived}\n---\n\n{body}"
    )
}

fn title_from_filename(path: &Path) -> String {
    path.file_stem()
        .and_then(|value| value.to_str())
        .map(|value| {
            value
                .replace(['-', '_'], " ")
                .split_whitespace()
                .map(|word| {
                    let mut characters = word.chars();
                    match characters.next() {
                        Some(first) => {
                            first.to_uppercase().collect::<String>() + characters.as_str()
                        }
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ")
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "Untitled note".to_string())
}

fn scope_slug_for(
    connection: &Connection,
    scope_id: Option<&str>,
) -> Result<Option<String>, AppError> {
    match scope_id {
        Some(id) => Ok(scope_repo::find_by_id(connection, id)?.map(|scope| scope.slug)),
        None => Ok(None),
    }
}

fn scope_id_for_slug(
    connection: &Connection,
    slug: Option<&str>,
) -> Result<Option<String>, AppError> {
    match slug {
        Some(slug) => Ok(scope_repo::find_by_slug(connection, slug)?.map(|scope| scope.id)),
        None => Ok(None),
    }
}

fn reindex(connection: &Connection, id: &str, title: &str, body: &str) -> Result<(), AppError> {
    connection.execute("DELETE FROM notes_fts WHERE note_id = ?1", [id])?;
    connection.execute(
        "INSERT INTO notes_fts (note_id, title, content) VALUES (?1, ?2, ?3)",
        params![id, title, body],
    )?;
    Ok(())
}

/// Validate a vault-relative Markdown path supplied by a sync peer. Rejects
/// absolute paths, parent traversal, backslashes, and non-Markdown files.
pub fn validate_note_relative_path(relative: &str) -> Result<String, AppError> {
    let trimmed = relative.trim();
    if trimmed.is_empty() || trimmed.len() > 512 || trimmed.contains('\\') {
        return Err(AppError::new("path", "Invalid Markdown note path."));
    }
    if trimmed.starts_with('/') || trimmed.contains(':') {
        return Err(AppError::new(
            "path",
            "Note paths must be relative to the vault.",
        ));
    }
    let path = Path::new(trimmed);
    let mut depth = 0usize;
    for component in path.components() {
        match component {
            std::path::Component::Normal(value) => {
                let name = value.to_string_lossy();
                if name.starts_with('.') {
                    return Err(AppError::new(
                        "path",
                        "Hidden vault paths cannot be synchronized.",
                    ));
                }
                depth += 1;
            }
            _ => {
                return Err(AppError::new("path", "Note paths cannot escape the vault."));
            }
        }
    }
    if depth < 1 || depth > 4 {
        return Err(AppError::new("path", "Invalid note folder depth."));
    }
    if path.extension().and_then(|value| value.to_str()) != Some("md") {
        return Err(AppError::new(
            "path",
            "Synchronized notes must be Markdown files.",
        ));
    }
    Ok(trimmed.replace('\\', "/"))
}

/// Read the body of a note file, dropping its Growlog frontmatter.
pub fn read_synced_body(vault_path: &Path, relative: &str) -> Result<String, AppError> {
    let relative = validate_note_relative_path(relative)?;
    let absolute = vault_path.join(relative);
    let content = fs::read_to_string(&absolute)
        .map_err(|error| AppError::io(format!("Cannot read {}", absolute.display()), error))?;
    let (_, body) = split_frontmatter(&content);
    Ok(body.to_string())
}

/// Write a note received from another device. The path is validated first and
/// the Markdown frontmatter is regenerated locally so it always matches the
/// synchronized metadata.
pub fn write_synced_note(
    vault_path: &Path,
    id: &str,
    title: &str,
    scope_slug: Option<&str>,
    created_at: &str,
    updated_at: &str,
    archived: bool,
    body: &str,
    relative: &str,
) -> Result<i64, AppError> {
    let relative = validate_note_relative_path(relative)?;
    let absolute = vault_path.join(&relative);
    if let Some(parent) = absolute.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| AppError::io("Cannot create the note folder", error))?;
    }
    let markdown = render_note(
        id, title, scope_slug, created_at, updated_at, archived, body,
    );
    atomic_write(&absolute, markdown.as_bytes())?;
    Ok(mtime_ms(&absolute).unwrap_or(0))
}

pub fn create_note(
    db: &Mutex<Connection>,
    vault_path: &Path,
    title: &str,
    scope_id: Option<&str>,
    body: Option<&str>,
) -> Result<NoteSummary, AppError> {
    let scope = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        match scope_id {
            Some(id) => Some(scope_repo::find_by_id(&connection, id)?.ok_or_else(|| {
                AppError::new("validation", "The selected scope does not exist.")
            })?),
            None => None,
        }
    };
    let folder = scope
        .as_ref()
        .map(|scope| scope.slug.as_str())
        .unwrap_or("Notes");
    let slug = note_slug(title);
    let (relative_path, absolute_path) = unique_note_path(vault_path, folder, &slug)?;

    let id = uuid::Uuid::now_v7().to_string();
    let now = now_utc();
    let mut body = body.unwrap_or("").trim_end().to_string();
    if !body.is_empty() {
        body.push('\n');
    }
    let markdown = render_note(
        &id,
        title,
        scope.as_ref().map(|scope| scope.slug.as_str()),
        &now,
        &now,
        false,
        &body,
    );
    atomic_write(&absolute_path, markdown.as_bytes())?;

    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let result = (|| -> Result<(), AppError> {
        connection.execute(
            "INSERT INTO notes
                (id, title, scope_id, file_path, state, created_at, updated_at, file_modified_at)
             VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5, ?6)",
            params![
                id,
                title,
                scope_id,
                relative_path,
                now,
                mtime_ms(&absolute_path)
            ],
        )?;
        let indexed = if body.is_empty() { title } else { &body };
        reindex(&connection, &id, title, indexed)?;
        Ok(())
    })();

    if let Err(error) = result {
        let _ = fs::remove_file(&absolute_path);
        return Err(error);
    }

    find_by_id(&connection, &id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after creation."))
}

pub fn create_note_locked(
    connection: &Connection,
    vault_path: &Path,
    title: &str,
    scope_id: Option<&str>,
    body: Option<&str>,
) -> Result<NoteSummary, AppError> {
    create_note_named_locked(connection, vault_path, title, scope_id, body, None)
}

/// Create a note inside the normal vault hierarchy. When `file_stem` is set,
/// the file keeps exactly that name (used by monthly learning notes); otherwise
/// the title is slugified like every other note.
pub(crate) fn create_note_named_locked(
    connection: &Connection,
    vault_path: &Path,
    title: &str,
    scope_id: Option<&str>,
    body: Option<&str>,
    file_stem: Option<&str>,
) -> Result<NoteSummary, AppError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::new("validation", "Note title cannot be empty."));
    }
    if title.chars().count() > 200 {
        return Err(AppError::new(
            "validation",
            "Note title must be 200 characters or fewer.",
        ));
    }

    let scope = match scope_id {
        Some(id) => Some(
            scope_repo::find_by_id(connection, id)?
                .ok_or_else(|| AppError::new("validation", "The selected scope does not exist."))?,
        ),
        None => None,
    };
    let folder = scope
        .as_ref()
        .map(|scope| scope.slug.as_str())
        .unwrap_or("Notes");
    let (relative_path, absolute_path) = match file_stem {
        Some(stem) => {
            let directory = vault_path.join(folder);
            fs::create_dir_all(&directory).map_err(|error| {
                AppError::io(format!("Cannot create {}", directory.display()), error)
            })?;
            let file_name = format!("{stem}.md");
            let absolute = directory.join(&file_name);
            if absolute.exists() {
                return Err(AppError::new(
                    "conflict",
                    "A note with this file name already exists.",
                ));
            }
            (format!("{folder}/{file_name}"), absolute)
        }
        None => unique_note_path(vault_path, folder, &note_slug(title))?,
    };

    let id = uuid::Uuid::now_v7().to_string();
    let now = now_utc();
    let mut body = body.unwrap_or("").trim_end().to_string();
    if !body.is_empty() {
        body.push('\n');
    }
    let markdown = render_note(
        &id,
        title,
        scope.as_ref().map(|scope| scope.slug.as_str()),
        &now,
        &now,
        false,
        &body,
    );
    atomic_write(&absolute_path, markdown.as_bytes())?;

    let result = (|| -> Result<(), AppError> {
        connection.execute(
            "INSERT INTO notes
                (id, title, scope_id, file_path, state, created_at, updated_at, file_modified_at)
             VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5, ?6)",
            params![
                id,
                title,
                scope_id,
                relative_path,
                now,
                mtime_ms(&absolute_path)
            ],
        )?;
        let indexed = if body.is_empty() { title } else { &body };
        reindex(connection, &id, title, indexed)?;
        Ok(())
    })();

    if let Err(error) = result {
        let _ = fs::remove_file(&absolute_path);
        return Err(error);
    }

    find_by_id(connection, &id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after creation."))
}

pub fn find_by_id(connection: &Connection, id: &str) -> Result<Option<NoteSummary>, AppError> {
    let mut statement = connection.prepare(&format!("{SELECT_NOTE} WHERE n.id = ?1"))?;
    Ok(statement.query_row([id], map_note).optional()?)
}

pub fn find_by_file_path(
    connection: &Connection,
    file_path: &str,
) -> Result<Option<NoteSummary>, AppError> {
    let mut statement = connection.prepare(&format!("{SELECT_NOTE} WHERE n.file_path = ?1"))?;
    Ok(statement.query_row([file_path], map_note).optional()?)
}

fn fts_query(query: &str) -> Option<String> {
    let terms: Vec<String> = query
        .split_whitespace()
        .map(|term| {
            term.chars()
                .filter(|character| character.is_alphanumeric() || *character == '_')
                .collect::<String>()
        })
        .filter(|term| !term.is_empty())
        .map(|term| format!("{term}*"))
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

pub fn list_notes(
    connection: &Connection,
    search: Option<&str>,
    scope_id: Option<&str>,
    include_archived: bool,
) -> Result<Vec<NoteSummary>, AppError> {
    let search = search.and_then(fts_query);
    if let Some(query) = search {
        let mut statement = connection.prepare(
            "SELECT n.id, n.title, n.scope_id, s.name, s.color, s.icon,
                    n.file_path, n.state, n.created_at, n.updated_at, n.archived_at,
                    n.file_modified_at, n.pinned, n.last_viewed_at,
                    snippet(notes_fts, 2, char(1), char(2), ' … ', 18) AS snippet
             FROM notes_fts f
             JOIN notes n ON n.id = f.note_id
             LEFT JOIN scopes s ON s.id = n.scope_id
             WHERE notes_fts MATCH ?1
               AND n.state != 'missing'
               AND (?2 IS NULL OR n.scope_id = ?2)
               AND (?3 = 1 OR n.state = 'active')
             ORDER BY rank
             LIMIT 100",
        )?;
        let rows =
            statement.query_map(params![query, scope_id, include_archived as i64], map_note)?;
        let mut notes = Vec::new();
        for row in rows {
            notes.push(row?);
        }
        Ok(notes)
    } else {
        let mut statement = connection.prepare(&format!(
            "{SELECT_NOTE}
             WHERE n.state != 'missing'
               AND (?1 IS NULL OR n.scope_id = ?1)
               AND (?2 = 1 OR n.state = 'active')
             ORDER BY n.updated_at DESC
             LIMIT 200"
        ))?;
        let rows = statement.query_map(params![scope_id, include_archived as i64], map_note)?;
        let mut notes = Vec::new();
        for row in rows {
            notes.push(row?);
        }
        Ok(notes)
    }
}

pub fn list_recent(connection: &Connection, limit: i64) -> Result<Vec<NoteSummary>, AppError> {
    let limit = limit.clamp(1, 100);
    let mut statement = connection.prepare(&format!(
        "{SELECT_NOTE} WHERE n.state != 'missing'
         ORDER BY COALESCE(n.last_viewed_at, n.updated_at) DESC, n.updated_at DESC
         LIMIT ?1"
    ))?;
    let rows = statement.query_map([limit], map_note)?;
    let mut notes = Vec::new();
    for row in rows {
        notes.push(row?);
    }
    Ok(notes)
}

fn local_day_bounds(day: &str) -> Result<(String, String), AppError> {
    let date = crate::domain::date::parse_date(day)?;
    let start = date.and_time(NaiveTime::MIN);
    let end = date
        .succ_opt()
        .ok_or_else(|| AppError::new("validation", "The date is out of range."))?
        .and_time(NaiveTime::MIN);
    let start = Local
        .from_local_datetime(&start)
        .earliest()
        .ok_or_else(|| AppError::new("validation", "The local day start is invalid."))?;
    let end = Local
        .from_local_datetime(&end)
        .earliest()
        .ok_or_else(|| AppError::new("validation", "The local day end is invalid."))?;
    Ok((
        start
            .with_timezone(&Utc)
            .to_rfc3339_opts(SecondsFormat::Millis, true),
        end.with_timezone(&Utc)
            .to_rfc3339_opts(SecondsFormat::Millis, true),
    ))
}

/// Notes created during the local calendar day, regardless of later edits.
pub fn list_created_on(connection: &Connection, day: &str) -> Result<Vec<NoteSummary>, AppError> {
    let (start, end) = local_day_bounds(day)?;
    let mut statement = connection.prepare(&format!(
        "{SELECT_NOTE}
         WHERE n.state != 'missing'
           AND n.created_at >= ?1
           AND n.created_at < ?2
         ORDER BY n.created_at DESC"
    ))?;
    let rows = statement.query_map(params![start, end], map_note)?;
    let mut notes = Vec::new();
    for row in rows {
        notes.push(row?);
    }
    Ok(notes)
}

/// Notes created or updated during the local calendar day.
pub fn list_touched_on(connection: &Connection, day: &str) -> Result<Vec<NoteSummary>, AppError> {
    let (start, end) = local_day_bounds(day)?;
    let mut statement = connection.prepare(&format!(
        "{SELECT_NOTE}
         WHERE n.state != 'missing'
           AND (
             (n.created_at >= ?1 AND n.created_at < ?2)
             OR (n.updated_at >= ?1 AND n.updated_at < ?2)
           )
         ORDER BY n.updated_at DESC"
    ))?;
    let rows = statement.query_map(params![start, end], map_note)?;
    let mut notes = Vec::new();
    for row in rows {
        notes.push(row?);
    }
    Ok(notes)
}

pub fn read_note(
    db: &Mutex<Connection>,
    vault_path: &Path,
    id: &str,
) -> Result<NoteDetail, AppError> {
    let note = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        find_by_id(&connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?
    };

    let absolute = vault_path.join(&note.file_path);
    if !absolute.is_file() {
        let viewed = now_utc();
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        connection.execute(
            "UPDATE notes SET state = 'missing', updated_at = ?1, last_viewed_at = ?1
             WHERE id = ?2",
            params![viewed, id],
        )?;
        let note = find_by_id(&connection, id)?.ok_or_else(|| {
            AppError::new("not_found", "Note not found after missing-file update.")
        })?;
        return Ok(NoteDetail {
            note,
            body: String::new(),
            file_modified_at: None,
            missing: true,
        });
    }

    // Read and parse the file without holding the DB lock so other commands
    // can proceed while disk I/O is in flight.
    let content = fs::read_to_string(&absolute)
        .map_err(|error| AppError::io(format!("Cannot read {}", absolute.display()), error))?;
    let (frontmatter, body) = split_frontmatter(&content);
    let parsed = parse_frontmatter(frontmatter);
    if parsed
        .id
        .as_deref()
        .is_some_and(|file_id| file_id != note.id)
    {
        return Err(AppError::new(
            "conflict",
            "The file's growlog_id does not match this note.",
        ));
    }

    let modified = mtime_ms(&absolute);
    let title = parsed.title.unwrap_or_else(|| note.title.clone());
    let archived = parsed.archived.unwrap_or(note.state == "archived");
    let state = if archived { "archived" } else { "active" };
    let archived_at = if archived {
        note.archived_at.clone().or_else(|| Some(now_utc()))
    } else {
        None
    };

    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let scope_id = if parsed.scope_set {
        scope_id_for_slug(&connection, parsed.scope_slug.as_deref())?
    } else {
        note.scope_id.clone()
    };

    let changed = modified != note.file_modified_at
        || title != note.title
        || scope_id != note.scope_id
        || state != note.state;
    if changed {
        connection.execute(
            "UPDATE notes
             SET title = ?1, scope_id = ?2, state = ?3, archived_at = ?4,
                 file_modified_at = ?5, updated_at = ?6
             WHERE id = ?7",
            params![title, scope_id, state, archived_at, modified, now_utc(), id],
        )?;
        reindex(&connection, id, &title, body)?;
    }

    let viewed = now_utc();
    connection.execute(
        "UPDATE notes SET last_viewed_at = ?1 WHERE id = ?2",
        params![viewed, id],
    )?;
    let note = find_by_id(&connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after refresh."))?;
    Ok(NoteDetail {
        note,
        body: body.to_string(),
        file_modified_at: modified,
        missing: false,
    })
}

#[cfg(test)]
pub fn read_note_locked(
    connection: &Connection,
    vault_path: &Path,
    id: &str,
) -> Result<NoteDetail, AppError> {
    let note =
        find_by_id(connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?;
    let absolute = vault_path.join(&note.file_path);
    if !absolute.is_file() {
        let viewed = now_utc();
        connection.execute(
            "UPDATE notes SET state = 'missing', updated_at = ?1, last_viewed_at = ?1
             WHERE id = ?2",
            params![viewed, id],
        )?;
        let note = find_by_id(connection, id)?.ok_or_else(|| {
            AppError::new("not_found", "Note not found after missing-file update.")
        })?;
        return Ok(NoteDetail {
            note,
            body: String::new(),
            file_modified_at: None,
            missing: true,
        });
    }

    let content = fs::read_to_string(&absolute)
        .map_err(|error| AppError::io(format!("Cannot read {}", absolute.display()), error))?;
    let (frontmatter, body) = split_frontmatter(&content);
    let parsed = parse_frontmatter(frontmatter);
    if parsed
        .id
        .as_deref()
        .is_some_and(|file_id| file_id != note.id)
    {
        return Err(AppError::new(
            "conflict",
            "The file's growlog_id does not match this note.",
        ));
    }

    let modified = mtime_ms(&absolute);
    let title = parsed.title.unwrap_or_else(|| note.title.clone());
    let scope_id = if parsed.scope_set {
        scope_id_for_slug(connection, parsed.scope_slug.as_deref())?
    } else {
        note.scope_id.clone()
    };
    let archived = parsed.archived.unwrap_or(note.state == "archived");
    let state = if archived { "archived" } else { "active" };
    let archived_at = if archived {
        note.archived_at.clone().or_else(|| Some(now_utc()))
    } else {
        None
    };

    let changed = modified != note.file_modified_at
        || title != note.title
        || scope_id != note.scope_id
        || state != note.state;
    if changed {
        connection.execute(
            "UPDATE notes
             SET title = ?1, scope_id = ?2, state = ?3, archived_at = ?4,
                 file_modified_at = ?5, updated_at = ?6
             WHERE id = ?7",
            params![title, scope_id, state, archived_at, modified, now_utc(), id],
        )?;
        reindex(connection, id, &title, body)?;
    }

    let viewed = now_utc();
    connection.execute(
        "UPDATE notes SET last_viewed_at = ?1 WHERE id = ?2",
        params![viewed, id],
    )?;
    let note = find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after refresh."))?;
    Ok(NoteDetail {
        note,
        body: body.to_string(),
        file_modified_at: modified,
        missing: false,
    })
}

pub fn save_note(
    db: &Mutex<Connection>,
    vault_path: &Path,
    id: &str,
    title: &str,
    body: &str,
    expected_modified_at: Option<i64>,
    force: bool,
) -> Result<NoteDetail, AppError> {
    // Phase 1: validate and read metadata under the lock.
    let note = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        find_by_id(&connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?
    };

    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::new("validation", "Note title cannot be empty."));
    }
    if title.chars().count() > 200 {
        return Err(AppError::new(
            "validation",
            "Note title must be 200 characters or fewer.",
        ));
    }

    let absolute = vault_path.join(&note.file_path);
    if !absolute.is_file() {
        return Err(AppError::new(
            "not_found",
            "The note file is missing. Recreate or remove the note record.",
        ));
    }
    let current_modified = mtime_ms(&absolute);
    if !force
        && let Some(expected) = expected_modified_at
        && current_modified != Some(expected)
    {
        return Err(AppError::new(
            "conflict",
            "The note changed on disk. Reload it or overwrite deliberately.",
        ));
    }

    let scope_slug = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        scope_slug_for(&connection, note.scope_id.as_deref())?
    };
    let now = now_utc();
    let archived = note.state == "archived";
    let markdown = render_note(
        id,
        title,
        scope_slug.as_deref(),
        &note.created_at,
        &now,
        archived,
        body,
    );
    atomic_write(&absolute, markdown.as_bytes())?;
    let modified = mtime_ms(&absolute);

    // Phase 2: update DB under the lock.
    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    connection.execute(
        "UPDATE notes SET title = ?1, updated_at = ?2, file_modified_at = ?3 WHERE id = ?4",
        params![title, now, modified, id],
    )?;
    reindex(&connection, id, title, body)?;

    let note = find_by_id(&connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after save."))?;
    Ok(NoteDetail {
        note,
        body: body.to_string(),
        file_modified_at: modified,
        missing: false,
    })
}

pub fn save_note_locked(
    connection: &Connection,
    vault_path: &Path,
    id: &str,
    title: &str,
    body: &str,
    expected_modified_at: Option<i64>,
    force: bool,
) -> Result<NoteDetail, AppError> {
    let note =
        find_by_id(connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?;
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::new("validation", "Note title cannot be empty."));
    }
    if title.chars().count() > 200 {
        return Err(AppError::new(
            "validation",
            "Note title must be 200 characters or fewer.",
        ));
    }

    let absolute = vault_path.join(&note.file_path);
    if !absolute.is_file() {
        return Err(AppError::new(
            "not_found",
            "The note file is missing. Recreate or remove the note record.",
        ));
    }
    let current_modified = mtime_ms(&absolute);
    if !force
        && let Some(expected) = expected_modified_at
        && current_modified != Some(expected)
    {
        return Err(AppError::new(
            "conflict",
            "The note changed on disk. Reload it or overwrite deliberately.",
        ));
    }

    let scope_slug = scope_slug_for(connection, note.scope_id.as_deref())?;
    let now = now_utc();
    let archived = note.state == "archived";
    let markdown = render_note(
        id,
        title,
        scope_slug.as_deref(),
        &note.created_at,
        &now,
        archived,
        body,
    );
    atomic_write(&absolute, markdown.as_bytes())?;
    let modified = mtime_ms(&absolute);

    connection.execute(
        "UPDATE notes SET title = ?1, updated_at = ?2, file_modified_at = ?3 WHERE id = ?4",
        params![title, now, modified, id],
    )?;
    reindex(connection, id, title, body)?;

    let note = find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after save."))?;
    Ok(NoteDetail {
        note,
        body: body.to_string(),
        file_modified_at: modified,
        missing: false,
    })
}

pub fn move_note(
    db: &Mutex<Connection>,
    vault_path: &Path,
    id: &str,
    target_scope_id: Option<&str>,
) -> Result<NoteDetail, AppError> {
    let note = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        find_by_id(&connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?
    };
    if target_scope_id == note.scope_id.as_deref() {
        return read_note(db, vault_path, id);
    }
    let target_scope = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        match target_scope_id {
            Some(scope_id) => Some(scope_repo::find_by_id(&connection, scope_id)?.ok_or_else(
                || AppError::new("validation", "The destination scope does not exist."),
            )?),
            None => None,
        }
    };
    let target_folder = target_scope
        .as_ref()
        .map(|scope| scope.slug.as_str())
        .unwrap_or("Notes");
    let old_absolute = vault_path.join(&note.file_path);
    if !old_absolute.is_file() {
        return Err(AppError::new("not_found", "The note file is missing."));
    }

    let content = fs::read_to_string(&old_absolute)
        .map_err(|error| AppError::io(format!("Cannot read {}", old_absolute.display()), error))?;
    let (_, body) = split_frontmatter(&content);
    let slug = old_absolute
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("note");
    let (new_relative, new_absolute) = unique_note_path(vault_path, target_folder, slug)?;
    if new_absolute == old_absolute {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        return save_note_locked(
            &connection,
            vault_path,
            id,
            &note.title,
            body,
            mtime_ms(&old_absolute),
            true,
        )
        .map(|detail| NoteDetail {
            note: detail.note,
            body: body.to_string(),
            file_modified_at: detail.file_modified_at,
            missing: false,
        });
    }

    fs::create_dir_all(new_absolute.parent().unwrap_or(vault_path))
        .map_err(|error| AppError::io("Cannot create the destination folder", error))?;
    fs::rename(&old_absolute, &new_absolute).map_err(|error| {
        AppError::io(
            format!(
                "Cannot move {} to {}",
                old_absolute.display(),
                new_absolute.display()
            ),
            error,
        )
    })?;

    let now = now_utc();
    let scope_slug = target_scope.as_ref().map(|scope| scope.slug.as_str());
    let markdown = render_note(
        id,
        &note.title,
        scope_slug,
        &note.created_at,
        &now,
        note.state == "archived",
        body,
    );
    if let Err(error) = atomic_write(&new_absolute, markdown.as_bytes()) {
        let _ = fs::rename(&new_absolute, &old_absolute);
        return Err(error);
    }
    let modified = mtime_ms(&new_absolute);

    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    if let Err(error) = connection.execute(
        "UPDATE notes SET file_path = ?1, scope_id = ?2, updated_at = ?3, file_modified_at = ?4
         WHERE id = ?5",
        params![new_relative, target_scope_id, now, modified, id],
    ) {
        let _ = fs::rename(&new_absolute, &old_absolute);
        return Err(AppError::from(error));
    }

    let note = find_by_id(&connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after move."))?;
    Ok(NoteDetail {
        note,
        body: body.to_string(),
        file_modified_at: modified,
        missing: false,
    })
}

pub fn set_pinned(
    connection: &Connection,
    id: &str,
    pinned: bool,
) -> Result<NoteSummary, AppError> {
    let changed = connection.execute(
        "UPDATE notes SET pinned = ?1 WHERE id = ?2",
        params![if pinned { 1 } else { 0 }, id],
    )?;
    if changed == 0 {
        return Err(AppError::new("not_found", "Note not found."));
    }
    find_by_id(connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))
}

pub fn archive_note(
    db: &Mutex<Connection>,
    vault_path: &Path,
    id: &str,
    archived: bool,
) -> Result<NoteSummary, AppError> {
    let note = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        find_by_id(&connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?
    };

    let absolute = vault_path.join(&note.file_path);
    if absolute.is_file() {
        let content = fs::read_to_string(&absolute)
            .map_err(|error| AppError::io(format!("Cannot read {}", absolute.display()), error))?;
        let (_, body) = split_frontmatter(&content);
        let scope_slug = {
            let connection = db
                .lock()
                .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
            scope_slug_for(&connection, note.scope_id.as_deref())?
        };
        let now = now_utc();
        let markdown = render_note(
            id,
            &note.title,
            scope_slug.as_deref(),
            &note.created_at,
            &now,
            archived,
            body,
        );
        atomic_write(&absolute, markdown.as_bytes())?;
    }

    let now = now_utc();
    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    connection.execute(
        "UPDATE notes SET state = ?1, archived_at = ?2, updated_at = ?3, file_modified_at = ?4
         WHERE id = ?5",
        params![
            if archived { "archived" } else { "active" },
            if archived { Some(now.clone()) } else { None },
            now,
            mtime_ms(&absolute),
            id
        ],
    )?;
    find_by_id(&connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after archive update."))
}

pub fn archive_note_locked(
    connection: &Connection,
    vault_path: &Path,
    id: &str,
    archived: bool,
) -> Result<NoteSummary, AppError> {
    let note =
        find_by_id(connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?;
    let absolute = vault_path.join(&note.file_path);
    if absolute.is_file() {
        let content = fs::read_to_string(&absolute)
            .map_err(|error| AppError::io(format!("Cannot read {}", absolute.display()), error))?;
        let (_, body) = split_frontmatter(&content);
        let scope_slug = scope_slug_for(connection, note.scope_id.as_deref())?;
        let now = now_utc();
        let markdown = render_note(
            id,
            &note.title,
            scope_slug.as_deref(),
            &note.created_at,
            &now,
            archived,
            body,
        );
        atomic_write(&absolute, markdown.as_bytes())?;
    }

    let now = now_utc();
    connection.execute(
        "UPDATE notes SET state = ?1, archived_at = ?2, updated_at = ?3, file_modified_at = ?4
         WHERE id = ?5",
        params![
            if archived { "archived" } else { "active" },
            if archived { Some(now.clone()) } else { None },
            now,
            mtime_ms(&absolute),
            id
        ],
    )?;
    find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found after archive update."))
}

pub fn delete_note(db: &Mutex<Connection>, vault_path: &Path, id: &str) -> Result<(), AppError> {
    let note = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        find_by_id(&connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?
    };

    let source = vault_path.join(&note.file_path);
    let trash_root = vault_path.join(".trash");
    fs::create_dir_all(&trash_root)
        .map_err(|error| AppError::io("Cannot create the vault trash", error))?;
    let stamp = chrono::Local::now().format("%Y-%m-%dT%H-%M-%S");
    let trash = trash_root.join(format!("{stamp}-{id}"));
    fs::create_dir_all(&trash)
        .map_err(|error| AppError::io("Cannot create a trash folder", error))?;

    if source.is_file() {
        let target = trash.join(
            source
                .file_name()
                .ok_or_else(|| AppError::new("path", "Note file has no name."))?,
        );
        fs::rename(&source, &target).map_err(|error| {
            AppError::io(format!("Cannot move {} to trash", source.display()), error)
        })?;
    }

    let attachments = vault_path.join("Attachments").join(id);
    if attachments.is_dir() {
        let target = trash.join("attachments");
        fs::rename(&attachments, &target)
            .map_err(|error| AppError::io(format!("Cannot move attachments for {}", id), error))?;
    }

    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    connection.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    connection.execute("DELETE FROM notes_fts WHERE note_id = ?1", [id])?;
    connection.execute("DELETE FROM attachments WHERE note_id = ?1", [id])?;
    Ok(())
}

pub fn delete_note_locked(
    connection: &mut Connection,
    vault_path: &Path,
    id: &str,
) -> Result<(), AppError> {
    let note =
        find_by_id(connection, id)?.ok_or_else(|| AppError::new("not_found", "Note not found."))?;
    let source = vault_path.join(&note.file_path);
    let trash_root = vault_path.join(".trash");
    fs::create_dir_all(&trash_root)
        .map_err(|error| AppError::io("Cannot create the vault trash", error))?;
    let stamp = chrono::Local::now().format("%Y-%m-%dT%H-%M-%S");
    let trash = trash_root.join(format!("{stamp}-{id}"));
    fs::create_dir_all(&trash)
        .map_err(|error| AppError::io("Cannot create a trash folder", error))?;

    if source.is_file() {
        let target = trash.join(
            source
                .file_name()
                .ok_or_else(|| AppError::new("path", "Note file has no name."))?,
        );
        fs::rename(&source, &target).map_err(|error| {
            AppError::io(format!("Cannot move {} to trash", source.display()), error)
        })?;
    }

    let attachments = vault_path.join("Attachments").join(id);
    if attachments.is_dir() {
        let target = trash.join("attachments");
        fs::rename(&attachments, &target).map_err(|error| {
            AppError::io(format!("Cannot move attachments for {id} to trash"), error)
        })?;
    }

    let transaction = connection.transaction()?;
    transaction.execute("DELETE FROM notes_fts WHERE note_id = ?1", [id])?;
    transaction.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    transaction.commit()?;
    Ok(())
}

pub fn reconcile_vault(connection: &Connection, vault_path: &Path) -> Result<usize, AppError> {
    if !vault_path.is_dir() {
        return Ok(0);
    }
    let scope_by_slug: HashMap<String, String> = scope_repo::list(connection, true)?
        .into_iter()
        .map(|scope| (scope.slug, scope.id))
        .collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut changed = 0usize;

    for entry in WalkDir::new(vault_path).into_iter().filter_entry(|entry| {
        let name = entry.file_name().to_string_lossy();
        entry.depth() == 0 || (!name.starts_with('.') && name != "Attachments")
    }) {
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("md") {
            continue;
        }
        let Ok(relative) = path.strip_prefix(vault_path) else {
            continue;
        };
        let relative = normalize_relative(relative);
        seen.insert(relative.clone());

        let content = match fs::read_to_string(path) {
            Ok(content) => content,
            Err(error) => {
                tracing::warn!(path = %path.display(), %error, "could not read vault note");
                continue;
            }
        };
        if content.len() > 5 * 1024 * 1024 {
            tracing::warn!(path = %path.display(), "skipping a very large markdown file");
            continue;
        }
        let (frontmatter, body) = split_frontmatter(&content);
        let parsed = parse_frontmatter(frontmatter);
        let now = now_utc();
        let modified = mtime_ms(path);
        let folder_scope = path
            .strip_prefix(vault_path)
            .ok()
            .and_then(|relative| relative.components().next())
            .map(|component| component.as_os_str().to_string_lossy().to_string())
            .filter(|name| name != "Notes")
            .and_then(|name| scope_by_slug.get(&name).cloned());
        let scope_id = if parsed.scope_set {
            scope_id_for_slug(connection, parsed.scope_slug.as_deref())?
        } else {
            folder_scope
        };
        let title = parsed.title.unwrap_or_else(|| title_from_filename(path));
        let archived = parsed.archived.unwrap_or(false);
        let state = if archived { "archived" } else { "active" };

        let existing = if let Some(id) = parsed.id.as_deref() {
            find_by_id(connection, id)?
        } else {
            None
        };

        if let Some(existing) = existing {
            let existing_modified: Option<i64> = connection
                .query_row(
                    "SELECT file_modified_at FROM notes WHERE id = ?1",
                    [&existing.id],
                    |row| row.get(0),
                )
                .optional()?
                .flatten();
            let archived_at = if archived {
                existing.archived_at.clone().or_else(|| Some(now.clone()))
            } else {
                None
            };
            if existing.title != title
                || existing.scope_id != scope_id
                || existing.file_path != relative
                || existing.state != state
                || existing_modified != modified
            {
                connection.execute(
                    "UPDATE notes
                     SET title = ?1, scope_id = ?2, file_path = ?3, state = ?4,
                         archived_at = ?5, file_modified_at = ?6, updated_at = ?7
                     WHERE id = ?8",
                    params![
                        title,
                        scope_id,
                        relative,
                        state,
                        archived_at,
                        modified,
                        now,
                        existing.id
                    ],
                )?;
                reindex(connection, &existing.id, &title, body)?;
                changed += 1;
            }
        } else {
            let had_id = parsed.id.is_some();
            let id = parsed
                .id
                .clone()
                .unwrap_or_else(|| uuid::Uuid::now_v7().to_string());
            if !had_id {
                let markdown = render_note(
                    &id,
                    &title,
                    scope_slug_for(connection, scope_id.as_deref())?.as_deref(),
                    &now,
                    &now,
                    archived,
                    body,
                );
                atomic_write(path, markdown.as_bytes())?;
            }
            connection.execute(
                "INSERT OR IGNORE INTO notes
                    (id, title, scope_id, file_path, state, created_at, updated_at, file_modified_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)",
                params![id, title, scope_id, relative, state, now, modified],
            )?;
            reindex(connection, &id, &title, body)?;
            changed += 1;
        }
    }

    let all_notes = {
        let mut statement = connection.prepare("SELECT id, file_path, state FROM notes")?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        let mut notes = Vec::new();
        for row in rows {
            notes.push(row?);
        }
        notes
    };
    for (id, file_path, state) in all_notes {
        if !seen.contains(&file_path) && state != "missing" {
            connection.execute(
                "UPDATE notes SET state = 'missing', updated_at = ?1 WHERE id = ?2",
                params![now_utc(), id],
            )?;
        }
    }

    Ok(changed)
}

/// Every image format Growlog can keep in the vault. The list is deliberately
/// broad: common formats render in the webview, while less common camera and
/// design formats are still stored and synchronized instead of being rejected
/// at upload time. PDF stays supported because notes can attach documents too.
pub(crate) fn allowed_attachment_extension(extension: &str) -> bool {
    matches!(
        extension,
        "png"
            | "apng"
            | "jpg"
            | "jpeg"
            | "jpe"
            | "jfif"
            | "pjpeg"
            | "pjp"
            | "gif"
            | "webp"
            | "avif"
            | "svg"
            | "svgz"
            | "bmp"
            | "dib"
            | "ico"
            | "cur"
            | "tif"
            | "tiff"
            | "heic"
            | "heif"
            | "jxl"
            | "pdf"
    )
}

fn attachment_mime_for_extension(extension: &str) -> Option<&'static str> {
    match extension {
        "png" | "apng" => Some("image/png"),
        "jpg" | "jpeg" | "jpe" | "jfif" | "pjpeg" | "pjp" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "avif" => Some("image/avif"),
        "svg" | "svgz" => Some("image/svg+xml"),
        "bmp" | "dib" => Some("image/bmp"),
        "ico" | "cur" => Some("image/x-icon"),
        "tif" | "tiff" => Some("image/tiff"),
        "heic" | "heif" => Some("image/heic"),
        "jxl" => Some("image/jxl"),
        "pdf" => Some("application/pdf"),
        _ => None,
    }
}

fn attachment_extension_for_mime(mime_type: &str) -> Option<&'static str> {
    match mime_type.trim().to_ascii_lowercase().as_str() {
        "image/png" => Some("png"),
        "image/jpeg" | "image/pjpeg" => Some("jpg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "image/avif" => Some("avif"),
        "image/svg+xml" => Some("svg"),
        "image/bmp" | "image/x-ms-bmp" => Some("bmp"),
        "image/x-icon" | "image/vnd.microsoft.icon" => Some("ico"),
        "image/tiff" => Some("tiff"),
        "image/heic" => Some("heic"),
        "image/heif" => Some("heif"),
        "image/jxl" => Some("jxl"),
        "application/pdf" => Some("pdf"),
        _ => None,
    }
}

fn resolve_attachment_mime(mime_type: &str, original_name: &str, extension: &str) -> String {
    let declared = mime_type.trim().to_ascii_lowercase();
    if declared.starts_with("image/") || declared == "application/pdf" {
        return declared;
    }
    mime_guess::from_path(original_name)
        .first_raw()
        .filter(|value| *value != "application/octet-stream")
        .map(str::to_string)
        .or_else(|| attachment_mime_for_extension(extension).map(str::to_string))
        .unwrap_or_else(|| "application/octet-stream".to_string())
}

pub fn save_attachment(
    connection: &Connection,
    vault_path: &Path,
    note_id: &str,
    original_name: &str,
    mime_type: &str,
    data_base64: &str,
) -> Result<Attachment, AppError> {
    let note = find_by_id(connection, note_id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found."))?;
    let bytes = STANDARD
        .decode(data_base64)
        .map_err(|_| AppError::new("validation", "Attachment data is not valid base64."))?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err(AppError::new(
            "validation",
            "Attachments are limited to 20 MB.",
        ));
    }
    let declared_extension = Path::new(original_name)
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    let extension = if allowed_attachment_extension(&declared_extension) {
        declared_extension
    } else {
        mime_guess::get_mime_extensions_str(mime_type)
            .and_then(|extensions| {
                extensions
                    .iter()
                    .find(|extension| allowed_attachment_extension(extension))
                    .copied()
            })
            .or_else(|| attachment_extension_for_mime(mime_type))
            .unwrap_or(declared_extension.as_str())
            .to_string()
    };
    if !allowed_attachment_extension(&extension) {
        return Err(AppError::new(
            "validation",
            "Unsupported attachment type. Use any common image format or PDF.",
        ));
    }
    let mime_type = resolve_attachment_mime(mime_type, original_name, &extension);
    if !(mime_type.starts_with("image/") || mime_type == "application/pdf") {
        return Err(AppError::new(
            "validation",
            "Unsupported attachment MIME type.",
        ));
    }

    let id = uuid::Uuid::now_v7().to_string();
    let relative = format!("Attachments/{note_id}/{id}.{extension}");
    let absolute = vault_path.join(&relative);
    if let Some(parent) = absolute.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| AppError::io("Cannot create the attachment folder", error))?;
    }
    atomic_write(&absolute, &bytes)?;
    let now = now_utc();
    connection.execute(
        "INSERT INTO attachments
            (id, note_id, file_path, mime_type, original_name, byte_size, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            id,
            note_id,
            relative,
            mime_type,
            original_name,
            bytes.len() as i64,
            now
        ],
    )?;

    // Notes live one level deep (scope/Notes); attachments live at the vault
    // root, so ../Attachments/... works from either location.
    let markdown = format!("![{original_name}](../{relative})");
    Ok(Attachment {
        id,
        note_id: note.id,
        file_path: relative,
        mime_type: mime_type.to_string(),
        byte_size: bytes.len() as i64,
        original_name: Some(original_name.to_string()),
        created_at: now,
        markdown,
    })
}

pub fn read_note_image(
    connection: &Connection,
    vault_path: &Path,
    note_id: &str,
    source: &str,
) -> Result<String, AppError> {
    let note = find_by_id(connection, note_id)?
        .ok_or_else(|| AppError::new("not_found", "Note not found."))?;
    let source = source.trim();
    if source.is_empty() {
        return Err(AppError::new("not_found", "Image not found."));
    }
    if source.starts_with("http://")
        || source.starts_with("https://")
        || source.starts_with("data:")
        || source.starts_with("blob:")
        || source.contains("://")
    {
        return Err(AppError::new(
            "validation",
            "Only local vault images can be rendered.",
        ));
    }
    if Path::new(source).is_absolute() {
        return Err(AppError::new("path", "Image path must be relative."));
    }

    let note_directory = Path::new(&note.file_path)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let source_from_root = source.trim_start_matches("../").trim_start_matches("./");
    let candidates = [
        // Normal Markdown relative to the note: ../Attachments/<note>/<file>
        note_directory.join(source.trim_start_matches("./")),
        // Also accept attachment paths relative to the vault root, which is
        // how some synced and imported notes store them.
        PathBuf::from(source_from_root),
        // Last fallback for a bare file name next to the note.
        note_directory.join(source),
    ];

    let canonical_vault = vault_path
        .canonicalize()
        .map_err(|error| AppError::io("Cannot resolve the vault", error))?;
    for candidate in candidates {
        let Ok(canonical) = vault_path.join(candidate).canonicalize() else {
            continue;
        };
        if !canonical.starts_with(&canonical_vault) {
            continue;
        }
        let extension = canonical
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
            .unwrap_or_default();
        let guessed_mime = mime_guess::from_path(&canonical).first_raw();
        let is_image = guessed_mime.is_some_and(|value| value.starts_with("image/"))
            || attachment_mime_for_extension(&extension)
                .is_some_and(|value| value.starts_with("image/"));
        if !is_image {
            continue;
        }
        // Return the canonical path instead of base64-encoding the whole file.
        // The frontend resolves it through Tauri's asset protocol, avoiding
        // large base64 strings in memory.
        return Ok(canonical.display().to_string());
    }

    Err(AppError::new("not_found", "Image not found."))
}

pub fn export_markdown(title: &str, body: &str, directory: &Path) -> Result<PathBuf, AppError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::new("validation", "Note title cannot be empty."));
    }
    if title.chars().count() > 200 {
        return Err(AppError::new(
            "validation",
            "Note title must be 200 characters or fewer.",
        ));
    }

    fs::create_dir_all(directory)
        .map_err(|error| AppError::io(format!("Cannot create {}", directory.display()), error))?;
    let slug = note_slug(title);
    let mut destination = None;
    for suffix in 0..10_000 {
        let file_name = if suffix == 0 {
            format!("{slug}.md")
        } else {
            format!("{slug}-{}.md", suffix + 1)
        };
        let candidate = directory.join(file_name);
        if !candidate.exists() {
            destination = Some(candidate);
            break;
        }
    }
    let destination = destination.ok_or_else(|| {
        AppError::new(
            "conflict",
            "Could not allocate a unique Markdown file name.",
        )
    })?;

    let content = format!("# {title}\n\n{}\n", body.trim());
    atomic_write(&destination, content.as_bytes())?;
    Ok(destination)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::services::scopes::{self as scope_service, ScopeInput};

    fn connection() -> Connection {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        connection
            .execute_batch("PRAGMA foreign_keys = ON;")
            .expect("foreign keys");
        db::migrations()
            .to_latest(&mut connection)
            .expect("migrations");
        connection
    }

    #[test]
    fn creates_real_markdown_file_and_indexes_it() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let scope = scope_service::create(
            &connection,
            vault.path(),
            ScopeInput {
                name: "CP".to_string(),
                description: None,
                color: None,
                icon: None,
            },
        )
        .expect("scope");

        let note = create_note_locked(
            &connection,
            vault.path(),
            "Convex Hull Trick",
            Some(&scope.id),
            Some("A DP optimization technique."),
        )
        .expect("note");
        assert_eq!(note.file_path, "cp/convex-hull-trick.md");
        let absolute = vault.path().join(&note.file_path);
        assert!(absolute.is_file());
        let content = fs::read_to_string(&absolute).expect("markdown");
        assert!(content.contains("growlog_id:"));
        assert!(content.contains("title: \"Convex Hull Trick\""));
        assert!(content.contains("A DP optimization technique."));

        let fts: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM notes_fts WHERE notes_fts MATCH 'convex'",
                [],
                |row| row.get(0),
            )
            .expect("fts");
        assert_eq!(fts, 1);

        let recent = list_recent(&connection, 5).expect("recent");
        assert_eq!(recent.len(), 1);
        assert_eq!(recent[0].scope_name.as_deref(), Some("CP"));

        let matches = list_notes(&connection, Some("optimization"), None, false).expect("search");
        assert_eq!(matches.len(), 1);
        let snippet = matches[0].snippet.as_deref().unwrap_or("");
        assert!(snippet.contains("optimization"));
        assert!(snippet.contains('\u{1}'));
    }

    #[test]
    fn creates_unscoped_notes_in_notes_folder() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let note = create_note_locked(&connection, vault.path(), "Python Decorators", None, None)
            .expect("note");
        assert_eq!(note.file_path, "Notes/python-decorators.md");
        assert!(vault.path().join("Notes").is_dir());
    }

    #[test]
    fn note_file_names_are_unique() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let first =
            create_note_locked(&connection, vault.path(), "Same", None, None).expect("first");
        let second =
            create_note_locked(&connection, vault.path(), "Same", None, None).expect("second");
        assert_eq!(first.file_path, "Notes/same.md");
        assert_eq!(second.file_path, "Notes/same-2.md");
    }

    #[test]
    fn read_and_save_preserve_frontmatter_and_detect_conflicts() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let note = create_note_locked(&connection, vault.path(), "Title", None, Some("Body"))
            .expect("note");
        let db = std::sync::Mutex::new(connection);
        let detail = read_note(&db, vault.path(), &note.id).expect("read");
        assert_eq!(detail.body.trim(), "Body");

        let saved = save_note(
            &db,
            vault.path(),
            &note.id,
            "Better title",
            "# Better title\n\nBody",
            detail.file_modified_at,
            false,
        )
        .expect("save");
        assert_eq!(saved.note.title, "Better title");
        let content = fs::read_to_string(vault.path().join(&saved.note.file_path)).expect("file");
        assert!(content.contains("title: \"Better title\""));
        assert!(content.contains("Body"));

        let error = save_note(&db, vault.path(), &note.id, "Again", "body", Some(0), false)
            .expect_err("conflict");
        assert_eq!(error.code, "conflict");
    }

    #[test]
    fn external_file_is_detected_and_reconciled() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let note =
            create_note_locked(&connection, vault.path(), "External", None, None).expect("note");
        let path = vault.path().join(&note.file_path);
        fs::write(&path, "# External\n\nChanged outside the app.\n").expect("external write");
        let db = std::sync::Mutex::new(connection);
        let detail = read_note(&db, vault.path(), &note.id).expect("read");
        assert!(detail.body.contains("Changed outside"));

        let imported_path = vault.path().join("Notes").join("from-obsidian.md");
        fs::write(&imported_path, "A note created in Obsidian.").expect("new file");
        let connection = db.lock().expect("lock");
        let changed = reconcile_vault(&connection, vault.path()).expect("reconcile");
        assert!(changed >= 1);
        let notes = list_notes(&connection, None, None, true).expect("notes");
        assert!(
            notes
                .iter()
                .any(|item| item.file_path == "Notes/from-obsidian.md")
        );
        let content = fs::read_to_string(&imported_path).expect("imported");
        assert!(content.contains("growlog_id:"));
    }

    #[test]
    fn lists_notes_by_creation_day_not_update_day() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let note = create_note_locked(
            &connection,
            vault.path(),
            "Today's idea",
            None,
            Some("First version"),
        )
        .expect("note");
        save_note_locked(
            &connection,
            vault.path(),
            &note.id,
            "Today's idea",
            "Edited later",
            None,
            false,
        )
        .expect("update");

        let today = crate::time::today_local();
        let notes = list_created_on(&connection, &today).expect("today's notes");
        assert!(notes.iter().any(|entry| entry.id == note.id));
        assert!(
            list_created_on(&connection, "2000-01-01")
                .expect("other day")
                .is_empty()
        );
    }

    #[test]
    fn exports_clean_markdown_with_unique_names() {
        let directory = tempfile::tempdir().expect("downloads");
        let first = export_markdown(
            "Convex Hull Trick",
            "  ## Idea\n\nKeep only useful lines.  ",
            directory.path(),
        )
        .expect("first export");
        assert_eq!(
            first.file_name().and_then(|name| name.to_str()),
            Some("convex-hull-trick.md")
        );
        let content = fs::read_to_string(&first).expect("export content");
        assert_eq!(
            content,
            "# Convex Hull Trick\n\n## Idea\n\nKeep only useful lines.\n"
        );

        let second =
            export_markdown("Convex Hull Trick", "Again", directory.path()).expect("second export");
        assert_eq!(
            second.file_name().and_then(|name| name.to_str()),
            Some("convex-hull-trick-2.md")
        );
        assert!(export_markdown("   ", "body", directory.path()).is_err());
    }

    #[test]
    fn archive_delete_and_attachment_round_trip() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let note =
            create_note_locked(&connection, vault.path(), "Assets", None, None).expect("note");
        let archived =
            archive_note_locked(&connection, vault.path(), &note.id, true).expect("archive");
        assert_eq!(archived.state, "archived");

        let attachment = save_attachment(
            &connection,
            vault.path(),
            &note.id,
            "image.png",
            "image/png",
            "iVBORw0KGgo=",
        )
        .expect("attachment");
        let source = format!("../{}", attachment.file_path);
        let image = read_note_image(&connection, vault.path(), &note.id, &source)
            .expect("attachment renders");
        assert!(image.ends_with(&attachment.file_path));
        let root_relative =
            read_note_image(&connection, vault.path(), &note.id, &attachment.file_path)
                .expect("vault-relative attachment renders");
        assert!(root_relative.ends_with(&attachment.file_path));
        let wrong =
            read_note_image(&connection, vault.path(), &note.id, "../Attachments/hmm").err();
        // The deliberately wrong path must not render.
        assert!(wrong.is_some());

        let mut connection = connection;
        delete_note_locked(&mut connection, vault.path(), &note.id).expect("delete");
        assert!(find_by_id(&connection, &note.id).expect("find").is_none());
        let trash = vault.path().join(".trash");
        assert!(trash.is_dir());
    }

    #[test]
    fn common_image_formats_round_trip() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let note =
            create_note_locked(&connection, vault.path(), "Images", None, None).expect("note");

        let cases = [
            ("photo.jpeg", "image/jpeg"),
            ("photo.jfif", "image/jpeg"),
            ("animation.gif", "image/gif"),
            ("picture.webp", "image/webp"),
            ("next-gen.avif", "image/avif"),
            ("drawing.svg", "image/svg+xml"),
            ("bitmap.bmp", "image/bmp"),
            ("icon.ico", "image/x-icon"),
            ("scan.tiff", "image/tiff"),
            ("camera.heic", "application/octet-stream"),
        ];
        for (name, mime) in cases {
            let attachment = save_attachment(
                &connection,
                vault.path(),
                &note.id,
                name,
                mime,
                "iVBORw0KGgo=",
            )
            .unwrap_or_else(|error| panic!("{name} should be accepted: {error:?}"));
            let source = format!("../{}", attachment.file_path);
            let image = read_note_image(&connection, vault.path(), &note.id, &source)
                .unwrap_or_else(|error| panic!("{name} should render: {error:?}"));
            assert!(image.ends_with(&attachment.file_path), "{name}: {image}");
        }

        assert!(
            save_attachment(
                &connection,
                vault.path(),
                &note.id,
                "notes.txt",
                "text/plain",
                "aGVsbG8=",
            )
            .is_err()
        );
    }
}
