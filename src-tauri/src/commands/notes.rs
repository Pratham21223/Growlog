use std::path::PathBuf;

use tauri::{Manager, State};

use crate::db::repositories::scopes::Scope;
use crate::error::AppError;
use crate::services::notes::{self, Attachment, NoteDetail, NoteSummary};
use crate::state::AppState;

fn vault_path(state: &State<'_, AppState>) -> Result<PathBuf, AppError> {
    state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))
        .map(|path| path.clone())
}

#[tauri::command]
pub fn list_notes(
    state: State<'_, AppState>,
    search: Option<String>,
    scope_id: Option<String>,
    include_archived: Option<bool>,
) -> Result<Vec<NoteSummary>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    notes::list_notes(
        &connection,
        search.as_deref(),
        scope_id.as_deref(),
        include_archived.unwrap_or(false),
    )
}

#[tauri::command]
pub fn list_notes_created_on(
    state: State<'_, AppState>,
    date: String,
) -> Result<Vec<NoteSummary>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    notes::list_created_on(&connection, &date)
}

#[tauri::command]
pub fn list_notes_touched_on(
    state: State<'_, AppState>,
    date: String,
) -> Result<Vec<NoteSummary>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    notes::list_touched_on(&connection, &date)
}

#[tauri::command]
pub fn download_note_markdown(
    app: tauri::AppHandle,
    title: String,
    body: String,
) -> Result<String, AppError> {
    let directory = app.path().download_dir().map_err(|error| {
        AppError::new(
            "paths",
            format!("Cannot find the Downloads folder: {error}"),
        )
    })?;
    let path = notes::export_markdown(&title, &body, &directory)?;
    Ok(path.display().to_string())
}

#[tauri::command]
pub fn list_recent_notes(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<NoteSummary>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    notes::list_recent(&connection, limit.unwrap_or(5))
}

#[tauri::command]
pub fn list_note_scopes(state: State<'_, AppState>) -> Result<Vec<Scope>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    crate::db::repositories::scopes::list(&connection, true)
}

#[tauri::command]
pub fn create_note(
    state: State<'_, AppState>,
    title: String,
    scope_id: Option<String>,
    body: Option<String>,
) -> Result<NoteSummary, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::create_note(
        &connection,
        &vault_path,
        &title,
        scope_id.as_deref(),
        body.as_deref(),
    )
}

#[tauri::command]
pub fn read_note(state: State<'_, AppState>, id: String) -> Result<NoteDetail, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::read_note(&connection, &vault_path, &id)
}

#[tauri::command]
pub fn save_note(
    state: State<'_, AppState>,
    id: String,
    title: String,
    body: String,
    expected_modified_at: Option<i64>,
    force: Option<bool>,
) -> Result<NoteDetail, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::save_note(
        &connection,
        &vault_path,
        &id,
        &title,
        &body,
        expected_modified_at,
        force.unwrap_or(false),
    )
}

#[tauri::command]
pub fn move_note(
    state: State<'_, AppState>,
    id: String,
    scope_id: Option<String>,
) -> Result<NoteDetail, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::move_note(&connection, &vault_path, &id, scope_id.as_deref())
}

#[tauri::command]
pub fn set_note_pinned(
    state: State<'_, AppState>,
    id: String,
    pinned: bool,
) -> Result<NoteSummary, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    notes::set_pinned(&connection, &id, pinned)
}

#[tauri::command]
pub fn archive_note(
    state: State<'_, AppState>,
    id: String,
    archived: bool,
) -> Result<NoteSummary, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::archive_note(&connection, &vault_path, &id, archived)
}

#[tauri::command]
pub fn delete_note(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::delete_note(&mut connection, &vault_path, &id)
}

#[tauri::command]
pub fn reconcile_vault(state: State<'_, AppState>) -> Result<usize, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::reconcile_vault(&connection, &vault_path)
}

#[tauri::command]
pub fn save_attachment(
    state: State<'_, AppState>,
    note_id: String,
    file_name: String,
    mime_type: String,
    data_base64: String,
) -> Result<Attachment, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::save_attachment(
        &connection,
        &vault_path,
        &note_id,
        &file_name,
        &mime_type,
        &data_base64,
    )
}

#[tauri::command]
pub fn read_note_image(
    state: State<'_, AppState>,
    note_id: String,
    source: String,
) -> Result<String, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = vault_path(&state)?;
    notes::read_note_image(&connection, &vault_path, &note_id, &source)
}
