use tauri::State;

use crate::error::AppError;
use crate::services::backup::{self, BackupInfo};
use crate::state::AppState;

#[tauri::command]
pub fn create_backup(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BackupInfo, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    let version = app.package_info().version.to_string();
    backup::create_backup(&connection, &state.paths, &vault_path, &version)
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> Result<Vec<BackupInfo>, AppError> {
    backup::list_backups(&state.paths)
}

#[tauri::command]
pub fn delete_backup(state: State<'_, AppState>, path: String) -> Result<(), AppError> {
    backup::delete_backup(&state.paths, std::path::Path::new(&path))
}

#[tauri::command]
pub fn restore_backup(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    let safety = backup::prepare_restore(
        &connection,
        &state.paths,
        &vault_path,
        std::path::Path::new(&path),
        &app.package_info().version.to_string(),
    )?;
    Ok(format!(
        "Restore is staged. A safety backup was created at {safety}. Restart Growlog to apply it."
    ))
}

#[tauri::command]
pub fn restart_app(app: tauri::AppHandle) {
    app.request_restart();
}
