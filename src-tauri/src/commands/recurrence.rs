use tauri::State;

use crate::db::repositories::recurrence_rules::RecurrenceRule;
use crate::error::AppError;
use crate::services::recurrence::{self, RecurrenceInput};
use crate::state::AppState;
use crate::time::today_local;

#[tauri::command]
pub fn list_recurrence_rules(state: State<'_, AppState>) -> Result<Vec<RecurrenceRule>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    recurrence::list(&connection, &today_local())
}

#[tauri::command]
pub fn create_recurrence_rule(
    state: State<'_, AppState>,
    input: RecurrenceInput,
) -> Result<RecurrenceRule, AppError> {
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    recurrence::create(&mut connection, input, &today_local())
}

#[tauri::command]
pub fn update_recurrence_rule(
    state: State<'_, AppState>,
    id: String,
    input: RecurrenceInput,
) -> Result<RecurrenceRule, AppError> {
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    recurrence::update(&mut connection, &id, input, &today_local())
}

#[tauri::command]
pub fn pause_recurrence_rule(
    state: State<'_, AppState>,
    id: String,
) -> Result<RecurrenceRule, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    recurrence::pause(&connection, &id, &today_local())
}

#[tauri::command]
pub fn resume_recurrence_rule(
    state: State<'_, AppState>,
    id: String,
) -> Result<RecurrenceRule, AppError> {
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    recurrence::resume(&mut connection, &id, &today_local())
}

#[tauri::command]
pub fn stop_recurrence_rule(
    state: State<'_, AppState>,
    id: String,
) -> Result<RecurrenceRule, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    recurrence::stop(&connection, &id, &today_local())
}

#[tauri::command]
pub fn refresh_schedule(state: State<'_, AppState>) -> Result<(), AppError> {
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    recurrence::ensure_all(&mut connection, &today_local())
}
