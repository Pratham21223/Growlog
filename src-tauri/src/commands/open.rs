use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

use crate::db::repositories::scopes as scope_repo;
use crate::error::AppError;
use crate::services::notes;
use crate::services::scopes::{self as scope_service, ScopeInput};
use crate::state::AppState;

const MAX_MARKDOWN_BYTES: u64 = 5 * 1024 * 1024;

fn is_markdown_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "markdown")
    )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderImportResult {
    pub scope: scope_repo::Scope,
    pub imported: usize,
    pub skipped: usize,
}

fn frontmatter_title(frontmatter: Option<&str>) -> Option<String> {
    let frontmatter = frontmatter?;
    let line = frontmatter
        .lines()
        .find(|line| line.trim_start().starts_with("title:"))?;
    let raw = line.trim_start().strip_prefix("title:")?.trim();
    let title = if raw.starts_with('"') && raw.ends_with('"') {
        serde_json::from_str::<String>(raw).unwrap_or_else(|_| raw.to_string())
    } else if raw.starts_with('\'') && raw.ends_with('\'') {
        raw.trim_matches('\'').to_string()
    } else {
        raw.to_string()
    };
    let title = title.trim();
    (!title.is_empty()).then(|| title.chars().take(200).collect())
}

fn title_from_markdown_path(path: &Path) -> String {
    let title = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Imported note")
        .replace(['-', '_'], " ");
    let title = title.trim();
    if title.is_empty() {
        "Imported note".to_string()
    } else {
        title.chars().take(200).collect()
    }
}

fn import_markdown_folder_inner(
    connection: &rusqlite::Connection,
    vault_path: &Path,
    folder: &Path,
) -> Result<FolderImportResult, AppError> {
    let folder = folder
        .canonicalize()
        .map_err(|error| AppError::io("Cannot open the selected folder", error))?;
    if !folder.is_dir() {
        return Err(AppError::new(
            "validation",
            "The selected path is not a folder.",
        ));
    }

    let mut files = Vec::new();
    let mut skipped = 0usize;
    for entry in WalkDir::new(&folder)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0 || !entry.file_name().to_string_lossy().starts_with('.')
        })
    {
        let Ok(entry) = entry else {
            skipped += 1;
            continue;
        };
        if !entry.file_type().is_file() || !is_markdown_path(entry.path()) {
            continue;
        }
        let too_large = entry
            .metadata()
            .map(|metadata| metadata.len() > MAX_MARKDOWN_BYTES)
            .unwrap_or(true);
        if too_large {
            skipped += 1;
            continue;
        }
        files.push(entry.into_path());
    }
    files.sort();

    if files.is_empty() {
        return Err(AppError::new(
            "validation",
            "That folder does not contain any Markdown files.",
        ));
    }

    let folder_name = folder
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("Notes")
        .trim()
        .chars()
        .take(60)
        .collect::<String>();
    let folder_name = if folder_name.is_empty() {
        "Notes".to_string()
    } else {
        folder_name
    };

    let existing = scope_repo::list(connection)?
        .into_iter()
        .find(|scope| scope.name.eq_ignore_ascii_case(&folder_name));
    let scope = match existing {
        Some(scope) => scope,
        None => {
            let description = format!("Markdown notes from {}", folder.display());
            scope_service::create(
                connection,
                vault_path,
                ScopeInput {
                    name: folder_name,
                    description: Some(description.chars().take(500).collect()),
                    color: None,
                    icon: None,
                },
            )?
        }
    };

    let mut imported = 0usize;
    for path in files {
        let content = match fs::read_to_string(&path) {
            Ok(content) => content,
            Err(error) => {
                tracing::warn!(path = %path.display(), %error, "could not read Markdown file");
                skipped += 1;
                continue;
            }
        };
        let (frontmatter, body) = notes::split_frontmatter(&content);
        let title =
            frontmatter_title(frontmatter).unwrap_or_else(|| title_from_markdown_path(&path));
        let already_exists: i64 = connection.query_row(
            "SELECT COUNT(*) FROM notes
             WHERE scope_id = ?1 AND title = ?2 AND state != 'missing'",
            params![scope.id, title],
            |row| row.get(0),
        )?;
        if already_exists > 0 {
            skipped += 1;
            continue;
        }
        match notes::create_note(connection, vault_path, &title, Some(&scope.id), Some(body)) {
            Ok(_) => imported += 1,
            Err(error) => {
                tracing::warn!(path = %path.display(), %error, "could not import Markdown file");
                skipped += 1;
            }
        }
    }

    Ok(FolderImportResult {
        scope,
        imported,
        skipped,
    })
}

#[tauri::command]
pub fn import_markdown_folder(
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<FolderImportResult, AppError> {
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    import_markdown_folder_inner(&connection, &vault_path, Path::new(&path))
}

fn normalize_relative(path: &Path) -> String {
    path.components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn unique_import_path(vault_path: &Path, source: &Path) -> Result<PathBuf, AppError> {
    let directory = vault_path.join("Notes");
    fs::create_dir_all(&directory)
        .map_err(|error| AppError::io("Cannot create the Notes folder", error))?;
    let stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("imported-note");
    let stem = crate::domain::scope::slugify(stem);
    for suffix in 0..10_000 {
        let name = if suffix == 0 {
            format!("{stem}.md")
        } else {
            format!("{stem}-{}.md", suffix + 1)
        };
        let candidate = directory.join(name);
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(AppError::new(
        "conflict",
        "Could not allocate a name for the imported note.",
    ))
}

/// Copy an external Markdown file into the vault, or use its existing vault
/// path. The vault is reconciled afterwards so the note appears in the app.
fn import_markdown_file(
    connection: &rusqlite::Connection,
    vault_path: &Path,
    path: &Path,
) -> Result<String, AppError> {
    let source = path
        .canonicalize()
        .map_err(|error| AppError::io("Cannot open the selected Markdown file", error))?;
    if !source.is_file() {
        return Err(AppError::new(
            "validation",
            "The selected path is not a file.",
        ));
    }
    if !is_markdown_path(&source) {
        return Err(AppError::new(
            "validation",
            "Only Markdown (.md/.markdown) files can be opened.",
        ));
    }
    let metadata = fs::metadata(&source)
        .map_err(|error| AppError::io("Cannot inspect the selected Markdown file", error))?;
    if metadata.len() > MAX_MARKDOWN_BYTES {
        return Err(AppError::new(
            "validation",
            "Markdown files larger than 5 MB are not supported.",
        ));
    }

    let canonical_vault = vault_path
        .canonicalize()
        .map_err(|error| AppError::io("Cannot resolve the vault", error))?;
    let relative = if let Ok(inside) = source.strip_prefix(&canonical_vault) {
        normalize_relative(inside)
    } else {
        let destination = unique_import_path(vault_path, &source)?;
        fs::copy(&source, &destination).map_err(|error| {
            AppError::io(
                format!(
                    "Cannot copy {} into {}",
                    source.display(),
                    destination.display()
                ),
                error,
            )
        })?;
        normalize_relative(
            destination
                .strip_prefix(&canonical_vault)
                .unwrap_or(destination.as_path()),
        )
    };

    notes::reconcile_vault(connection, vault_path)?;
    let note_id: Option<String> = connection
        .query_row(
            "SELECT id FROM notes WHERE file_path = ?1",
            [&relative],
            |row| row.get(0),
        )
        .optional()?;
    note_id.ok_or_else(|| {
        AppError::new(
            "not_found",
            "The Markdown file was copied but could not be added to the vault.",
        )
    })
}

fn show_note(app: &AppHandle, note_id: &str) {
    #[cfg(desktop)]
    if let Err(error) = crate::commands::windows::show_main_window(app) {
        tracing::warn!("could not show main window for opened note: {error}");
    }
    let _ = app.emit("growlog:open-note", note_id);
}

fn queue_paths(app: &AppHandle, paths: &[PathBuf]) -> Option<String> {
    let state = app.try_state::<AppState>()?;
    let vault_path = state.vault_path.read().ok()?.clone();
    let connection = state.db.lock().ok()?;
    for path in paths {
        if !is_markdown_path(path) {
            continue;
        }
        match import_markdown_file(&connection, &vault_path, path) {
            Ok(note_id) => {
                drop(connection);
                if let Ok(mut pending) = state.pending_open_note.lock() {
                    *pending = Some(note_id.clone());
                }
                show_note(app, &note_id);
                return Some(note_id);
            }
            Err(error) => {
                tracing::warn!(path = %path.display(), "could not open Markdown file: {error}");
            }
        }
    }
    None
}

/// Queue files passed by the OS or an already-running instance.
pub fn queue_open_paths(app: &AppHandle, paths: &[PathBuf]) {
    if paths.is_empty() {
        return;
    }
    let _ = queue_paths(app, paths);
}

/// Return a note queued by a desktop file association or an Android VIEW
/// intent. Android's MainActivity writes the incoming file path to the app's
/// private data directory before the frontend is ready.
#[tauri::command]
pub fn take_pending_open_note(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Option<String>, AppError> {
    if cfg!(mobile) {
        let pending_path = state.paths.app_data_dir.join("pending-open-note.txt");
        if let Ok(value) = fs::read_to_string(&pending_path) {
            let _ = fs::remove_file(&pending_path);
            let path = PathBuf::from(value.trim());
            if !path.as_os_str().is_empty() {
                let vault_path = state
                    .vault_path
                    .read()
                    .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
                    .clone();
                let connection = state
                    .db
                    .lock()
                    .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
                if let Ok(note_id) = import_markdown_file(&connection, &vault_path, &path) {
                    drop(connection);
                    return Ok(Some(note_id));
                }
            }
        }
    }

    let note_id = state
        .pending_open_note
        .lock()
        .map_err(|_| AppError::new("state", "The open-note lock is poisoned."))?
        .take();
    if let Some(note_id) = &note_id {
        show_note(&app, note_id);
    }
    Ok(note_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_extension_detection_is_case_insensitive() {
        assert!(is_markdown_path(Path::new("note.md")));
        assert!(is_markdown_path(Path::new("note.MARKDOWN")));
        assert!(!is_markdown_path(Path::new("note.txt")));
    }

    #[test]
    fn frontmatter_titles_are_parsed() {
        assert_eq!(
            frontmatter_title(Some("title: \"Convex Hull Trick\"")),
            Some("Convex Hull Trick".to_string())
        );
        assert_eq!(
            frontmatter_title(Some("title: Plain title")),
            Some("Plain title".to_string())
        );
        assert_eq!(frontmatter_title(Some("tags: notes")), None);
    }
}
