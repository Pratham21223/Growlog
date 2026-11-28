use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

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

pub fn list(connection: &Connection) -> Result<Vec<scope_repo::Scope>, AppError> {
    scope_repo::list(connection)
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

pub fn delete(
    connection: &mut Connection,
    vault_path: &Path,
    id: &str,
    reassign_to: Option<String>,
) -> Result<(), AppError> {
    let existing = scope_repo::find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Scope not found."))?;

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

    let transaction = connection.transaction()?;
    scope_repo::reassign_related(&transaction, id, reassign_to.as_deref())?;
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
}
