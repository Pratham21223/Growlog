use tauri::State;

use crate::db::repositories::learning::{self, LearningNote};
use crate::error::AppError;
use crate::state::AppState;

#[tauri::command]
pub fn get_learning_note(
    state: State<'_, AppState>,
    date: String,
) -> Result<Option<LearningNote>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    learning::get(&connection, &date)
}

#[tauri::command]
pub fn save_learning_note(
    state: State<'_, AppState>,
    date: String,
    body: String,
) -> Result<Option<LearningNote>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    learning::save(&connection, &date, &body)
}
