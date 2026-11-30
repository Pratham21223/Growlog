use tauri::{Manager, State};

use crate::db::repositories::scopes::Scope;
use crate::error::AppError;
use crate::services::scopes::{self, ScopeExportInfo, ScopeInput};
use crate::state::AppState;

#[tauri::command]
pub fn list_scopes(
    state: State<'_, AppState>,
    include_archived: Option<bool>,
) -> Result<Vec<Scope>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    scopes::list(&connection, include_archived.unwrap_or(false))
}

#[tauri::command]
pub fn export_scope_zip(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    scope_id: String,
) -> Result<ScopeExportInfo, AppError> {
    let directory = app.path().download_dir().map_err(|error| {
        AppError::new(
            "paths",
            format!("Cannot find the Downloads folder: {error}"),
        )
    })?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    scopes::export_zip(&connection, &vault_path, &scope_id, &directory)
}

#[tauri::command]
pub fn archive_scope(
    state: State<'_, AppState>,
    id: String,
    archived: bool,
) -> Result<Scope, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    scopes::archive(&connection, &vault_path, &id, archived)
}

#[tauri::command]
pub fn create_scope(state: State<'_, AppState>, input: ScopeInput) -> Result<Scope, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    scopes::create(&connection, &vault_path, input)
}

#[tauri::command]
pub fn update_scope(
    state: State<'_, AppState>,
    id: String,
    input: ScopeInput,
) -> Result<Scope, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    scopes::update(&connection, &id, input)
}

#[tauri::command]
pub fn delete_scope(
    state: State<'_, AppState>,
    id: String,
    reassign_to: Option<String>,
    delete_notes: bool,
    delete_tasks: bool,
) -> Result<(), AppError> {
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    scopes::delete(
        &mut connection,
        &vault_path,
        &id,
        reassign_to,
        delete_notes,
        delete_tasks,
    )
}
