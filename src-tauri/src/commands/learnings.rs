use std::path::PathBuf;

use tauri::State;

use crate::error::AppError;
use crate::services::learnings;
use crate::state::AppState;

fn vault_path(state: &State<'_, AppState>) -> Result<PathBuf, AppError> {
    state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))
        .map(|path| path.clone())
}

#[tauri::command]
pub fn get_learning(state: State<'_, AppState>, date: String) -> Result<Option<String>, AppError> {
    let vault_path = vault_path(&state)?;
    learnings::get_learning(&state.db, &vault_path, &date)
}

#[tauri::command]
pub fn save_learning(
    state: State<'_, AppState>,
    date: String,
    text: String,
) -> Result<Option<String>, AppError> {
    let vault_path = vault_path(&state)?;
    learnings::save_learning(&state.db, &vault_path, &date, &text)
}
