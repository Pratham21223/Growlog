use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, Manager};
#[cfg(mobile)]
use tauri::Emitter;
use walkdir::WalkDir;

use crate::db::repositories::scopes as scope_repo;
use crate::error::AppError;
use crate::services::notes;
use crate::services::scopes::{self as scope_service, ScopeInput};
use crate::state::AppState;

const MAX_MARKDOWN_BYTES: u64 = 5 * 1024 * 1024;
const MAX_ZIP_BYTES: usize = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 10_000;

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownImportResult {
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

fn frontmatter_id(frontmatter: Option<&str>) -> Option<String> {
    let line = frontmatter?
        .lines()
        .find(|line| line.trim_start().starts_with("id:"))?;
    let value = line.trim_start().strip_prefix("id:")?.trim();
    let value = value.trim_matches('"').trim_matches('\'').trim();
    (!value.is_empty()).then(|| value.chars().take(200).collect())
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

fn collect_markdown_files(folder: &Path) -> Result<(Vec<PathBuf>, usize), AppError> {
    let mut files = Vec::new();
    let mut skipped = 0usize;
    for entry in WalkDir::new(folder)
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
    Ok((files, skipped))
}

fn import_markdown_files_into_scope(
    connection: &rusqlite::Connection,
    vault_path: &Path,
    files: &[PathBuf],
    scope_id: Option<&str>,
) -> Result<(usize, usize), AppError> {
    let mut imported = 0usize;
    let mut skipped = 0usize;
    for path in files {
        let content = match fs::read_to_string(path) {
            Ok(content) => content,
            Err(error) => {
                tracing::warn!(path = %path.display(), %error, "could not read Markdown file");
                skipped += 1;
                continue;
            }
        };
        let (frontmatter, body) = notes::split_frontmatter(&content);
        let title =
            frontmatter_title(frontmatter).unwrap_or_else(|| title_from_markdown_path(path));
        let already_exists: i64 = connection.query_row(
            "SELECT COUNT(*) FROM notes
             WHERE scope_id IS ?1 AND title = ?2 AND state != 'missing'",
            params![scope_id, title],
            |row| row.get(0),
        )?;
        if already_exists > 0 {
            skipped += 1;
            continue;
        }
        match notes::create_note(connection, vault_path, &title, scope_id, Some(body)) {
            Ok(_) => imported += 1,
            Err(error) => {
                tracing::warn!(path = %path.display(), %error, "could not import Markdown file");
                skipped += 1;
            }
        }
    }
    Ok((imported, skipped))
}

fn find_or_create_scope(
    connection: &rusqlite::Connection,
    vault_path: &Path,
    name: &str,
    description: &str,
) -> Result<scope_repo::Scope, AppError> {
    let existing = scope_repo::list(connection, true)?
        .into_iter()
        .find(|scope| scope.name.eq_ignore_ascii_case(name));
    if let Some(scope) = existing {
        if scope.archived {
            return scope_repo::set_archived(connection, &scope.id, false);
        }
        return Ok(scope);
    }
    scope_service::create(
        connection,
        vault_path,
        ScopeInput {
            name: name.to_string(),
            description: Some(description.chars().take(500).collect()),
            color: None,
            icon: None,
        },
    )
}

fn import_scope_name(value: &str) -> String {
    let name = value.trim().chars().take(60).collect::<String>();
    if name.is_empty() {
        "Notes".to_string()
    } else {
        name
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

    let (files, mut skipped) = collect_markdown_files(&folder)?;
    if files.is_empty() {
        return Err(AppError::new(
            "validation",
            "That folder does not contain any Markdown files.",
        ));
    }

    let folder_name = import_scope_name(
        folder
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("Notes"),
    );
    let description = format!("Markdown notes from {}", folder.display());
    let scope = find_or_create_scope(connection, vault_path, &folder_name, &description)?;
    let (imported, import_skipped) =
        import_markdown_files_into_scope(connection, vault_path, &files, Some(&scope.id))?;
    skipped += import_skipped;

    Ok(FolderImportResult {
        scope,
        imported,
        skipped,
    })
}

/// Extracts Markdown entries from a ZIP into a temporary folder so ZIP imports
/// behave exactly like importing a folder. The temporary tree is removed when
/// this value is dropped.
struct ExtractedZip {
    directory: PathBuf,
    skipped: usize,
}

impl Drop for ExtractedZip {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
        if let Some(parent) = self.directory.parent() {
            let _ = fs::remove_dir(parent);
        }
    }
}

fn extract_markdown_zip(vault_path: &Path, bytes: Vec<u8>) -> Result<ExtractedZip, AppError> {
    if bytes.len() > MAX_ZIP_BYTES {
        return Err(AppError::new(
            "validation",
            "ZIP archives larger than 50 MB are not supported.",
        ));
    }

    let directory = vault_path
        .join(".imports")
        .join(uuid::Uuid::now_v7().to_string());
    fs::create_dir_all(&directory)
        .map_err(|error| AppError::io("Cannot prepare the ZIP import", error))?;
    let mut extracted = ExtractedZip {
        directory,
        skipped: 0,
    };

    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|error| {
        AppError::new(
            "validation",
            format!("That ZIP file could not be opened: {error}"),
        )
    })?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(AppError::new(
            "validation",
            "That ZIP archive contains too many files.",
        ));
    }

    let mut extracted_bytes = 0u64;
    for index in 0..archive.len() {
        let mut entry = match archive.by_index(index) {
            Ok(entry) => entry,
            Err(error) => {
                tracing::warn!(index, %error, "could not read ZIP entry");
                extracted.skipped += 1;
                continue;
            }
        };
        if entry.is_dir() {
            continue;
        }
        let Some(relative) = entry.enclosed_name() else {
            extracted.skipped += 1;
            continue;
        };
        if relative
            .components()
            .any(|component| component.as_os_str().to_string_lossy().starts_with('.'))
        {
            continue;
        }
        if !is_markdown_path(&relative) {
            continue;
        }
        if entry.size() > MAX_MARKDOWN_BYTES {
            extracted.skipped += 1;
            continue;
        }
        extracted_bytes = extracted_bytes.saturating_add(entry.size());
        if extracted_bytes > MAX_ZIP_BYTES as u64 {
            return Err(AppError::new(
                "validation",
                "That ZIP archive expands to too much Markdown data.",
            ));
        }
        let destination = extracted.directory.join(&relative);
        if let Some(parent) = destination.parent()
            && let Err(error) = fs::create_dir_all(parent)
        {
            tracing::warn!(path = %parent.display(), %error, "could not create ZIP import folder");
            extracted.skipped += 1;
            continue;
        }
        let mut data = Vec::with_capacity(entry.size() as usize);
        if entry.read_to_end(&mut data).is_err() {
            extracted.skipped += 1;
            continue;
        }
        if let Err(error) = fs::write(&destination, data) {
            tracing::warn!(path = %destination.display(), %error, "could not write ZIP import file");
            extracted.skipped += 1;
        }
    }

    Ok(extracted)
}

fn zip_scope_name(path: &Path) -> String {
    import_scope_name(
        path.file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("Notes"),
    )
}

fn import_markdown_zip_scope_inner(
    connection: &rusqlite::Connection,
    vault_path: &Path,
    path: &Path,
) -> Result<FolderImportResult, AppError> {
    let path = path
        .canonicalize()
        .map_err(|error| AppError::io("Cannot open the selected ZIP file", error))?;
    if !path.is_file() {
        return Err(AppError::new(
            "validation",
            "The selected path is not a ZIP file.",
        ));
    }
    if !path
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case("zip"))
    {
        return Err(AppError::new(
            "validation",
            "Only .zip archives can be imported.",
        ));
    }
    let metadata = fs::metadata(&path)
        .map_err(|error| AppError::io("Cannot inspect the selected ZIP file", error))?;
    if metadata.len() > MAX_ZIP_BYTES as u64 {
        return Err(AppError::new(
            "validation",
            "ZIP archives larger than 50 MB are not supported.",
        ));
    }
    let bytes = fs::read(&path)
        .map_err(|error| AppError::io("Cannot read the selected ZIP file", error))?;
    let extracted = extract_markdown_zip(vault_path, bytes)?;
    let (files, mut skipped) = collect_markdown_files(&extracted.directory)?;
    skipped += extracted.skipped;
    if files.is_empty() {
        return Err(AppError::new(
            "validation",
            "That ZIP archive does not contain any Markdown files.",
        ));
    }

    let scope_name = zip_scope_name(&path);
    let description = format!("Markdown notes from {}", path.display());
    let scope = find_or_create_scope(connection, vault_path, &scope_name, &description)?;
    let (imported, import_skipped) =
        import_markdown_files_into_scope(connection, vault_path, &files, Some(&scope.id))?;
    skipped += import_skipped;

    Ok(FolderImportResult {
        scope,
        imported,
        skipped,
    })
}

fn import_markdown_zip_inner(
    connection: &rusqlite::Connection,
    vault_path: &Path,
    bytes: Vec<u8>,
    scope_id: Option<&str>,
) -> Result<MarkdownImportResult, AppError> {
    if let Some(scope_id) = scope_id
        && scope_repo::find_by_id(connection, scope_id)?.is_none()
    {
        return Err(AppError::new(
            "validation",
            "The selected scope does not exist.",
        ));
    }

    let extracted = extract_markdown_zip(vault_path, bytes)?;
    let (files, mut skipped) = collect_markdown_files(&extracted.directory)?;
    skipped += extracted.skipped;
    if files.is_empty() {
        return Err(AppError::new(
            "validation",
            "That ZIP archive does not contain any Markdown files.",
        ));
    }

    let (imported, import_skipped) =
        import_markdown_files_into_scope(connection, vault_path, &files, scope_id)?;
    skipped += import_skipped;
    Ok(MarkdownImportResult { imported, skipped })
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

fn import_markdown_zip_scope_data_inner(
    connection: &rusqlite::Connection,
    vault_path: &Path,
    file_name: &str,
    bytes: Vec<u8>,
) -> Result<FolderImportResult, AppError> {
    let extracted = extract_markdown_zip(vault_path, bytes)?;
    let (files, mut skipped) = collect_markdown_files(&extracted.directory)?;
    skipped += extracted.skipped;
    if files.is_empty() {
        return Err(AppError::new(
            "validation",
            "That ZIP archive does not contain any Markdown files.",
        ));
    }
    let scope_name = zip_scope_name(Path::new(file_name));
    let description = format!("Markdown notes from {file_name}");
    let scope = find_or_create_scope(connection, vault_path, &scope_name, &description)?;
    let (imported, import_skipped) =
        import_markdown_files_into_scope(connection, vault_path, &files, Some(&scope.id))?;
    skipped += import_skipped;
    Ok(FolderImportResult {
        scope,
        imported,
        skipped,
    })
}

#[tauri::command]
pub fn import_markdown_zip_scope_data(
    state: tauri::State<'_, AppState>,
    file_name: String,
    data_base64: String,
) -> Result<FolderImportResult, AppError> {
    if !file_name.trim().to_ascii_lowercase().ends_with(".zip") {
        return Err(AppError::new(
            "validation",
            "Only .zip archives can be imported with this command.",
        ));
    }
    let bytes = STANDARD
        .decode(data_base64)
        .map_err(|_| AppError::new("validation", "The ZIP archive data is not valid base64."))?;
    if bytes.len() > MAX_ZIP_BYTES {
        return Err(AppError::new(
            "validation",
            "ZIP archives larger than 50 MB are not supported.",
        ));
    }
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    import_markdown_zip_scope_data_inner(&connection, &vault_path, &file_name, bytes)
}

#[tauri::command]
pub fn import_markdown_zip_scope(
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
    import_markdown_zip_scope_inner(&connection, &vault_path, Path::new(&path))
}

#[tauri::command]
pub fn import_markdown_zip(
    state: tauri::State<'_, AppState>,
    file_name: String,
    data_base64: String,
    scope_id: Option<String>,
) -> Result<MarkdownImportResult, AppError> {
    if !file_name.trim().to_ascii_lowercase().ends_with(".zip") {
        return Err(AppError::new(
            "validation",
            "Only .zip archives can be imported with this command.",
        ));
    }
    let bytes = STANDARD
        .decode(data_base64)
        .map_err(|_| AppError::new("validation", "The ZIP archive data is not valid base64."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    import_markdown_zip_inner(&connection, &vault_path, bytes, scope_id.as_deref())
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
        // `destination` is built from `vault_path`, so strip that exact root
        // first. Canonicalizing the vault can resolve `/data/user/0` to
        // `/data/data` on Android and make a canonical-prefix match fail.
        destination
            .strip_prefix(vault_path)
            .or_else(|_| destination.strip_prefix(&canonical_vault))
            .map(normalize_relative)
            .map_err(|_| {
                AppError::new(
                    "paths",
                    "The copied Markdown file was placed outside the vault.",
                )
            })?
    };

    // Reconciliation also imports any other files that appeared in the
    // vault. A problem with an unrelated note must not prevent this newly
    // opened file from being handed back to the UI.
    if let Err(error) = notes::reconcile_vault(connection, vault_path) {
        tracing::warn!(%error, "vault reconciliation failed while opening a note");
    }
    let note_id: Option<String> = connection
        .query_row(
            "SELECT id FROM notes WHERE file_path = ?1",
            [&relative],
            |row| row.get(0),
        )
        .optional()?;
    // Older Android builds could write an absolute path into the inventory
    // query while reconciliation still stored the correct vault-relative
    // path. If that happens, recover the ID from the frontmatter that
    // reconciliation just wrote so the imported note still opens.
    let note_id = match note_id {
        Some(id) => Some(id),
        None => {
            let absolute = vault_path.join(&relative);
            fs::read_to_string(&absolute)
                .ok()
                .and_then(|content| {
                    let (frontmatter, _) = notes::split_frontmatter(&content);
                    frontmatter_id(frontmatter)
                })
                .and_then(|id| {
                    connection
                        .query_row(
                            "SELECT id FROM notes WHERE id = ?1 AND state != 'missing'",
                            [&id],
                            |row| row.get(0),
                        )
                        .optional()
                        .ok()
                        .flatten()
                })
        }
    };
    note_id.ok_or_else(|| {
        AppError::new(
            "not_found",
            "The Markdown file was copied but could not be added to the vault.",
        )
    })
}

fn show_note(app: &AppHandle, note_id: &str) {
    #[cfg(desktop)]
    {
        if let Err(error) = crate::commands::windows::open_note_in_window(app, note_id) {
            tracing::warn!("could not open the requested note: {error}");
        }
    }
    #[cfg(mobile)]
    {
        if let Err(error) = crate::commands::windows::show_main_window(app) {
            tracing::warn!("could not show main window for opened note: {error}");
        }
        let _ = app.emit("growlog:open-note", note_id);
    }
}

fn queue_paths(app: &AppHandle, paths: &[PathBuf]) -> Option<String> {
    let state = app.try_state::<AppState>()?;
    let vault_path = state.vault_path.read().ok()?.clone();
    let ui_ready = state.ui_ready.load(Ordering::Relaxed);
    let connection = state.db.lock().ok()?;
    for path in paths {
        if !is_markdown_path(path) {
            continue;
        }
        match import_markdown_file(&connection, &vault_path, path) {
            Ok(note_id) => {
                drop(connection);
                // Before the first frontend is mounted the event would be
                // lost, so keep a handoff for `take_pending_open_note`. Once a
                // window is ready, deliver directly and leave nothing queued
                // for a later window to open by accident.
                if !ui_ready
                    && let Ok(mut pending) = state.pending_open_note.lock()
                {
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
    state.ui_ready.store(true, Ordering::Relaxed);
    if cfg!(mobile) {
        let pending_path = state.paths.app_data_dir.join("pending-open-note.txt");
        if let Ok(value) = fs::read_to_string(&pending_path) {
            let path = PathBuf::from(value.trim());
            if path.as_os_str().is_empty() {
                let _ = fs::remove_file(&pending_path);
            } else {
                let vault_path = state
                    .vault_path
                    .read()
                    .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
                    .clone();
                let connection = state
                    .db
                    .lock()
                    .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
                match import_markdown_file(&connection, &vault_path, &path) {
                    Ok(note_id) => {
                        drop(connection);
                        let _ = fs::remove_file(&pending_path);
                        // Emit as well as returning the ID: the event also
                        // covers the case where the app was just resumed and
                        // the invoking promise is no longer around.
                        show_note(&app, &note_id);
                        return Ok(Some(note_id));
                    }
                    Err(error) => {
                        // Keep the handoff file so the next poll can retry;
                        // deleting it here loses the request if the vault is
                        // still being initialized.
                        tracing::warn!(
                            path = %path.display(),
                            %error,
                            "could not open the pending Markdown file"
                        );
                    }
                }
            }
        }
    }

    let note_id = state
        .pending_open_note
        .lock()
        .map_err(|_| AppError::new("state", "The open-note lock is poisoned."))?
        .take();
    // Desktop callers navigate the window that consumed the handoff, so an
    // extra broadcast here would make a second window open the same note.
    #[cfg(mobile)]
    if let Some(note_id) = &note_id {
        show_note(&app, note_id);
    }
    Ok(note_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use rusqlite::Connection;
    use std::io::Write;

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

    fn zip_bytes(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut buffer = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buffer);
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for (name, content) in entries {
                writer.start_file(*name, options).expect("zip entry");
                writer.write_all(content.as_bytes()).expect("zip write");
            }
            writer.finish().expect("zip finish");
        }
        buffer.into_inner()
    }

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

    #[test]
    fn zip_imports_all_markdown_files_and_skips_other_entries() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let bytes = zip_bytes(&[
            ("Alpha.md", "# Alpha\n\nBody"),
            (
                "folder/beta.markdown",
                "---\ntitle: \"Beta Note\"\n---\n\nBeta body",
            ),
            ("folder/image.png", "not really an image"),
            ("__MACOSX/._Alpha.md", "junk"),
        ]);

        let result =
            import_markdown_zip_inner(&connection, vault.path(), bytes, None).expect("ZIP import");
        assert_eq!(result.imported, 2);
        assert_eq!(result.skipped, 0);

        let mut statement = connection
            .prepare("SELECT title FROM notes ORDER BY title")
            .expect("query");
        let titles = statement
            .query_map([], |row| row.get::<_, String>(0))
            .expect("titles")
            .collect::<Result<Vec<_>, _>>()
            .expect("rows");
        assert_eq!(titles, vec!["Alpha", "Beta Note"]);

        let again = import_markdown_zip_inner(
            &connection,
            vault.path(),
            zip_bytes(&[
                ("Alpha.md", "# Alpha\n\nBody"),
                (
                    "folder/beta.markdown",
                    "---\ntitle: \"Beta Note\"\n---\n\nBeta body",
                ),
            ]),
            None,
        )
        .expect("second ZIP import");
        assert_eq!(again.imported, 0);
        assert_eq!(again.skipped, 2);
    }

    #[test]
    fn zip_scope_import_creates_scope_named_after_archive() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        let archive_dir = tempfile::tempdir().expect("archive dir");
        let archive_path = archive_dir.path().join("Operating Systems.zip");
        fs::write(
            &archive_path,
            zip_bytes(&[
                ("processes.md", "# Processes\n\nScheduling."),
                ("memory.md", "# Memory\n\nPaging."),
            ]),
        )
        .expect("write ZIP");

        let result = import_markdown_zip_scope_inner(&connection, vault.path(), &archive_path)
            .expect("scope ZIP import");
        assert_eq!(result.scope.name, "Operating Systems");
        assert_eq!(result.imported, 2);
        assert_eq!(result.skipped, 0);
        assert!(!vault.path().join(".imports").exists());
    }

    #[test]
    fn zip_import_rejects_invalid_archives_and_empty_markdown() {
        let connection = connection();
        let vault = tempfile::tempdir().expect("vault");
        assert!(
            import_markdown_zip_inner(&connection, vault.path(), b"not a zip".to_vec(), None)
                .is_err()
        );
        assert!(
            import_markdown_zip_inner(
                &connection,
                vault.path(),
                zip_bytes(&[("image.png", "not markdown")]),
                None,
            )
            .is_err()
        );
    }
}
