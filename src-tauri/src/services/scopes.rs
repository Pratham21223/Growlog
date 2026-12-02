use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use rusqlite::Connection;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::db::repositories::scopes as scope_repo;
use crate::domain::scope;
use crate::error::AppError;
use crate::time::now_utc;

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeInput {
    pub name: String,
    pub description: Option<String>,
    pub color: Option<String>,
    pub icon: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeExportInfo {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub note_count: usize,
}

fn ensure_scope_folder(vault_path: &Path, slug: &str) -> Result<PathBuf, AppError> {
    let folder = vault_path.join(slug);
    fs::create_dir_all(&folder)
        .map_err(|error| AppError::io(format!("Cannot create {}", folder.display()), error))?;
    Ok(folder)
}

fn remove_empty_folder(folder: &Path) {
    if let Ok(mut entries) = fs::read_dir(folder)
        && entries.next().is_none()
    {
        let _ = fs::remove_dir(folder);
    }
}

fn unique_slug(connection: &Connection, base: &str) -> Result<String, AppError> {
    if !scope_repo::slug_exists(connection, base)? {
        return Ok(base.to_string());
    }
    for suffix in 2..10_000 {
        let candidate = format!("{base}-{suffix}");
        if !scope_repo::slug_exists(connection, &candidate)? {
            return Ok(candidate);
        }
    }
    Err(AppError::new(
        "conflict",
        "Could not allocate a unique scope folder name.",
    ))
}

pub fn ensure_vault_dirs(vault_path: &Path) -> Result<(), AppError> {
    for directory in [
        vault_path.to_path_buf(),
        vault_path.join("Notes"),
        vault_path.join("Attachments"),
        vault_path.join(".trash"),
    ] {
        fs::create_dir_all(&directory).map_err(|error| {
            AppError::io(format!("Cannot create {}", directory.display()), error)
        })?;
    }
    Ok(())
}

pub fn list(
    connection: &Connection,
    include_archived: bool,
) -> Result<Vec<scope_repo::Scope>, AppError> {
    scope_repo::list(connection, include_archived)
}

fn safe_relative_path(value: &str) -> Option<&Path> {
    let path = Path::new(value);
    if path.is_absolute()
        || !path
            .components()
            .all(|component| matches!(component, Component::Normal(_)))
    {
        return None;
    }
    Some(path)
}

fn zip_path(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(value) => Some(value.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn unique_export_name(directory: &Path, slug: &str) -> String {
    for suffix in 0..10_000 {
        let name = if suffix == 0 {
            format!("{slug}.zip")
        } else {
            format!("{slug}-{}.zip", suffix + 1)
        };
        if !directory.join(&name).exists() {
            return name;
        }
    }
    format!("{slug}-{}.zip", uuid::Uuid::now_v7())
}

fn export_stem(name: &str, slug: &str) -> String {
    let stem = name
        .chars()
        .map(|character| {
            if character.is_alphanumeric() || matches!(character, ' ' | '-' | '_') {
                character
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if stem.is_empty() {
        slug.to_string()
    } else {
        stem.chars().take(60).collect()
    }
}

/// Export every note in a scope, plus its attachments, as a shareable ZIP.
/// Notes keep their vault-relative paths so Markdown image links still work
/// when the archive is opened outside Growlog.
pub fn export_zip(
    connection: &Connection,
    vault_path: &Path,
    scope_id: &str,
    directory: &Path,
) -> Result<ScopeExportInfo, AppError> {
    let scope = scope_repo::find_by_id(connection, scope_id)?
        .ok_or_else(|| AppError::new("not_found", "Scope not found."))?;
    fs::create_dir_all(directory)
        .map_err(|error| AppError::io(format!("Cannot create {}", directory.display()), error))?;

    let file_name = unique_export_name(directory, &export_stem(&scope.name, &scope.slug));
    let path = directory.join(&file_name);
    let file =
        File::create(&path).map_err(|error| AppError::io("Cannot create the scope ZIP", error))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut note_count = 0usize;
    let mut seen = HashSet::new();

    let result = (|| -> Result<(), AppError> {
        let mut statement = connection.prepare(
            "SELECT file_path FROM notes
             WHERE scope_id = ?1 AND state != 'missing'
             ORDER BY file_path",
        )?;
        let rows = statement.query_map([scope_id], |row| row.get::<_, String>(0))?;
        for row in rows {
            let relative = row?;
            let Some(relative) = safe_relative_path(&relative) else {
                continue;
            };
            let source = vault_path.join(relative);
            let Ok(bytes) = fs::read(&source) else {
                tracing::warn!(path = %source.display(), "skipping missing note in scope export");
                continue;
            };
            let name = zip_path(relative);
            if name.is_empty() || !seen.insert(name.clone()) {
                continue;
            }
            zip.start_file(name, options)
                .map_err(|error| AppError::new("export", error.to_string()))?;
            zip.write_all(&bytes)
                .map_err(|error| AppError::new("export", error.to_string()))?;
            note_count += 1;
        }

        let mut statement = connection.prepare(
            "SELECT a.file_path FROM attachments a
             JOIN notes n ON n.id = a.note_id
             WHERE n.scope_id = ?1 AND n.state != 'missing'",
        )?;
        let rows = statement.query_map([scope_id], |row| row.get::<_, String>(0))?;
        for row in rows {
            let relative = row?;
            let Some(relative) = safe_relative_path(&relative) else {
                continue;
            };
            let source = vault_path.join(relative);
            let Ok(bytes) = fs::read(&source) else {
                tracing::warn!(path = %source.display(), "skipping missing attachment in scope export");
                continue;
            };
            let name = zip_path(relative);
            if name.is_empty() || !seen.insert(name.clone()) {
                continue;
            }
            zip.start_file(name, options)
                .map_err(|error| AppError::new("export", error.to_string()))?;
            zip.write_all(&bytes)
                .map_err(|error| AppError::new("export", error.to_string()))?;
        }
        Ok(())
    })();

    if let Err(error) = result {
        drop(zip);
        let _ = fs::remove_file(&path);
        return Err(error);
    }
    if note_count == 0 {
        drop(zip);
        let _ = fs::remove_file(&path);
        return Err(AppError::new(
            "validation",
            "This scope does not have any notes to export.",
        ));
    }

    zip.finish()
        .map_err(|error| AppError::new("export", error.to_string()))?;
    let size_bytes = fs::metadata(&path)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    Ok(ScopeExportInfo {
        path: path.display().to_string(),
        file_name,
        size_bytes,
        note_count,
    })
}

pub fn create(
    connection: &Connection,
    vault_path: &Path,
    input: ScopeInput,
) -> Result<scope_repo::Scope, AppError> {
    let name = scope::validate_name(&input.name)?;
    let description = scope::validate_description(input.description.as_deref().unwrap_or(""))?;
    let color = scope::validate_color(input.color.as_deref().unwrap_or("#2e7d4f"))?;
    let icon = scope::validate_icon(input.icon.as_deref().unwrap_or("folder"))?;

    if scope_repo::name_exists(connection, &name, None)? {
        return Err(AppError::new(
            "conflict",
            "A scope with this name already exists.",
        ));
    }

    let base_slug = scope::slugify(&name);
    let slug = unique_slug(connection, &base_slug)?;
    let folder = ensure_scope_folder(vault_path, &slug)?;
    let now = now_utc();
    let id = uuid::Uuid::now_v7().to_string();

    let result = scope_repo::insert(
        connection,
        &scope_repo::Scope {
            id: id.clone(),
            name,
            slug,
            description,
            color,
            icon,
            created_at: now.clone(),
            updated_at: now,
            archived: false,
            archived_at: None,
            task_count: 0,
            note_count: 0,
        },
    );

    if let Err(error) = result {
        remove_empty_folder(&folder);
        return Err(error);
    }

    scope_repo::find_by_id(connection, &id)?
        .ok_or_else(|| AppError::new("not_found", "Scope not found after creation."))
}

pub fn update(
    connection: &Connection,
    id: &str,
    input: ScopeInput,
) -> Result<scope_repo::Scope, AppError> {
    let name = scope::validate_name(&input.name)?;
    let description = scope::validate_description(input.description.as_deref().unwrap_or(""))?;
    let color = scope::validate_color(input.color.as_deref().unwrap_or("#2e7d4f"))?;
    let icon = scope::validate_icon(input.icon.as_deref().unwrap_or("folder"))?;

    if scope_repo::find_by_id(connection, id)?.is_none() {
        return Err(AppError::new("not_found", "Scope not found."));
    }
    if scope_repo::name_exists(connection, &name, Some(id))? {
        return Err(AppError::new(
            "conflict",
            "A scope with this name already exists.",
        ));
    }

    scope_repo::update(connection, id, &name, &description, &color, &icon)
}

pub fn archive(
    connection: &Connection,
    vault_path: &Path,
    id: &str,
    archived: bool,
) -> Result<scope_repo::Scope, AppError> {
    scope_repo::find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Scope not found."))?;
    if archived {
        let note_ids: Vec<String> = {
            let mut statement = connection.prepare(
                "SELECT id FROM notes
                 WHERE scope_id = ?1 AND state = 'active'
                 ORDER BY created_at",
            )?;
            let rows = statement.query_map([id], |row| row.get(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        for note_id in note_ids {
            crate::services::notes::archive_note_locked(connection, vault_path, &note_id, true)?;
        }
    } else {
        let note_ids: Vec<String> = {
            let mut statement = connection.prepare(
                "SELECT id FROM notes
                 WHERE scope_id = ?1 AND state = 'archived'
                 ORDER BY created_at",
            )?;
            let rows = statement.query_map([id], |row| row.get(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        for note_id in note_ids {
            crate::services::notes::archive_note_locked(connection, vault_path, &note_id, false)?;
        }
    }
    scope_repo::set_archived(connection, id, archived)
}

pub fn delete(
    connection: &mut Connection,
    vault_path: &Path,
    id: &str,
    reassign_to: Option<String>,
    delete_notes: bool,
    delete_tasks: bool,
) -> Result<(), AppError> {
    let existing = scope_repo::find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Scope not found."))?;
    // When both categories are deleted, any reassignment target is irrelevant.
    let reassign_to = if delete_notes && delete_tasks {
        None
    } else {
        reassign_to
    };

    if let Some(destination) = reassign_to.as_deref() {
        if destination == id {
            return Err(AppError::new(
                "validation",
                "A scope cannot be reassigned to itself.",
            ));
        }
        if scope_repo::find_by_id(connection, destination)?.is_none() {
            return Err(AppError::new(
                "not_found",
                "The destination scope does not exist.",
            ));
        }
    }

    if delete_notes {
        let note_ids: Vec<String> = {
            let mut statement = connection.prepare("SELECT id FROM notes WHERE scope_id = ?1")?;
            let rows = statement.query_map([id], |row| row.get(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        for note_id in note_ids {
            crate::services::notes::delete_note_locked(connection, vault_path, &note_id)?;
        }
    }

    let transaction = connection.transaction()?;
    if delete_tasks {
        transaction.execute("DELETE FROM tasks WHERE scope_id = ?1", [id])?;
    } else {
        scope_repo::reassign_tasks(&transaction, id, reassign_to.as_deref())?;
    }
    if !delete_notes {
        scope_repo::reassign_notes(&transaction, id, reassign_to.as_deref())?;
    }
    scope_repo::delete(&transaction, id)?;
    transaction.commit()?;

    remove_empty_folder(&vault_path.join(&existing.slug));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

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

    fn input(name: &str) -> ScopeInput {
        ScopeInput {
            name: name.to_string(),
            description: Some("Description".to_string()),
            color: Some("#123456".to_string()),
            icon: Some("code".to_string()),
        }
    }

    #[test]
    fn create_creates_folder_and_slug() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let created = create(&connection, vault.path(), input("System Design")).expect("create");
        assert_eq!(created.slug, "system-design");
        assert!(vault.path().join("system-design").is_dir());
    }

    #[test]
    fn export_zip_contains_scope_notes_and_attachments() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let scope = create(&connection, vault.path(), input("Operating Systems")).expect("scope");
        let note = crate::services::notes::create_note_locked(
            &connection,
            vault.path(),
            "Scheduling",
            Some(&scope.id),
            Some("Round robin."),
        )
        .expect("note");
        let attachment = crate::services::notes::save_attachment(
            &connection,
            vault.path(),
            &note.id,
            "diagram.png",
            "image/png",
            "iVBORw0KGgo=",
        )
        .expect("attachment");

        let downloads = tempfile::tempdir().expect("downloads");
        let info = export_zip(&connection, vault.path(), &scope.id, downloads.path())
            .expect("scope export");
        assert_eq!(info.note_count, 1);
        assert!(info.file_name.ends_with(".zip"));
        assert!(Path::new(&info.path).is_file());

        let file = File::open(&info.path).expect("ZIP file");
        let mut archive = zip::ZipArchive::new(file).expect("ZIP archive");
        let mut names = Vec::new();
        for index in 0..archive.len() {
            names.push(
                archive
                    .by_index(index)
                    .expect("ZIP entry")
                    .name()
                    .expect("ZIP entry name")
                    .to_string(),
            );
        }
        assert!(names.iter().any(|name| name.ends_with("scheduling.md")));
        assert!(names.iter().any(|name| name == &attachment.file_path));
    }

    #[test]
    fn archiving_a_scope_archives_its_notes_and_hides_it() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let scope = create(&connection, vault.path(), input("Operating Systems")).expect("scope");
        let note = crate::services::notes::create_note_locked(
            &connection,
            vault.path(),
            "Scheduling",
            Some(&scope.id),
            Some("Round robin."),
        )
        .expect("note");

        let archived = archive(&connection, vault.path(), &scope.id, true).expect("archive");
        assert!(archived.archived);
        let loaded = crate::services::notes::find_by_id(&connection, &note.id)
            .expect("find note")
            .expect("note exists");
        assert_eq!(loaded.state, "archived");
        assert!(list(&connection, false).expect("active scopes").is_empty());
        assert_eq!(list(&connection, true).expect("all scopes").len(), 1);

        let unarchived = archive(&connection, vault.path(), &scope.id, false).expect("unarchive");
        assert!(!unarchived.archived);
        let restored = crate::services::notes::find_by_id(&connection, &note.id)
            .expect("find note")
            .expect("note exists");
        assert_eq!(restored.state, "active");
        assert_eq!(list(&connection, false).expect("active scopes").len(), 1);
    }

    #[test]
    fn duplicate_names_are_rejected_case_insensitively() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        create(&connection, vault.path(), input("CP")).expect("create");
        let error = create(&connection, vault.path(), input("cp")).expect_err("duplicate");
        assert_eq!(error.code, "conflict");
    }

    #[test]
    fn slug_collisions_get_suffixes() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let first = create(&connection, vault.path(), input("C++")).expect("create");
        let second = create(&connection, vault.path(), input("C#")).expect("create");
        assert_eq!(first.slug, "c");
        assert_eq!(second.slug, "c-2");
        assert!(vault.path().join("c-2").is_dir());
    }

    #[test]
    fn delete_reassigns_related_rows_and_removes_empty_folder() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let source = create(&connection, vault.path(), input("CP")).expect("source");
        let destination = create(&connection, vault.path(), input("Dev")).expect("destination");
        let now = now_utc();
        connection
            .execute(
                "INSERT INTO tasks (id, title, scope_id, original_scheduled_date, scheduled_date, created_at, updated_at)
                 VALUES ('t1', 'Task', ?1, '2026-11-28', '2026-11-28', ?2, ?2)",
                rusqlite::params![source.id, now],
            )
            .expect("task");

        let mut connection = connection;
        delete(
            &mut connection,
            vault.path(),
            &source.id,
            Some(destination.id.clone()),
            false,
            false,
        )
        .expect("delete");

        let scope_id: Option<String> = connection
            .query_row("SELECT scope_id FROM tasks WHERE id = 't1'", [], |row| {
                row.get(0)
            })
            .expect("scope id");
        assert_eq!(scope_id.as_deref(), Some(destination.id.as_str()));
        assert!(!vault.path().join("cp").exists());
    }

    #[test]
    fn delete_can_remove_notes_while_keeping_tasks() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let source = create(&connection, vault.path(), input("CP")).expect("source");
        let note = crate::services::notes::create_note_locked(
            &connection,
            vault.path(),
            "Graphs",
            Some(&source.id),
            Some("BFS."),
        )
        .expect("note");
        let now = now_utc();
        connection
            .execute(
                "INSERT INTO tasks (id, title, scope_id, original_scheduled_date, scheduled_date, created_at, updated_at)
                 VALUES ('t1', 'Task', ?1, '2026-11-28', '2026-11-28', ?2, ?2)",
                rusqlite::params![source.id, now],
            )
            .expect("task");

        let mut connection = connection;
        delete(&mut connection, vault.path(), &source.id, None, true, false).expect("delete scope");

        let note_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM notes WHERE id = ?1",
                [&note.id],
                |row| row.get(0),
            )
            .expect("note count");
        assert_eq!(note_count, 0);
        assert!(!vault.path().join(&note.file_path).exists());
        assert!(vault.path().join(".trash").is_dir());
        let task_scope: Option<String> = connection
            .query_row("SELECT scope_id FROM tasks WHERE id = 't1'", [], |row| {
                row.get(0)
            })
            .expect("task scope");
        assert_eq!(task_scope, None);
    }

    #[test]
    fn delete_can_remove_tasks_while_keeping_notes() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let source = create(&connection, vault.path(), input("CP")).expect("source");
        let note = crate::services::notes::create_note_locked(
            &connection,
            vault.path(),
            "Graphs",
            Some(&source.id),
            Some("BFS."),
        )
        .expect("note");
        let now = now_utc();
        connection
            .execute(
                "INSERT INTO tasks (id, title, scope_id, original_scheduled_date, scheduled_date, created_at, updated_at)
                 VALUES ('t1', 'Task', ?1, '2026-11-28', '2026-11-28', ?2, ?2)",
                rusqlite::params![source.id, now],
            )
            .expect("task");

        let mut connection = connection;
        delete(&mut connection, vault.path(), &source.id, None, false, true).expect("delete scope");

        let task_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM tasks WHERE id = 't1'", [], |row| {
                row.get(0)
            })
            .expect("task count");
        assert_eq!(task_count, 0);
        let note_scope: Option<String> = connection
            .query_row(
                "SELECT scope_id FROM notes WHERE id = ?1",
                [&note.id],
                |row| row.get(0),
            )
            .expect("note scope");
        assert_eq!(note_scope, None);
        assert!(vault.path().join(&note.file_path).is_file());
    }
}
