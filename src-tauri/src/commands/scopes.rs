use tauri::State;

use crate::db::repositories::scopes::Scope;
use crate::error::AppError;
use crate::services::scopes::{self, ScopeInput};
use crate::state::AppState;

#[tauri::command]
pub fn list_scopes(state: State<'_, AppState>) -> Result<Vec<Scope>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    scopes::list(&connection)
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
    scopes::delete(&mut connection, &vault_path, &id, reassign_to)
}
