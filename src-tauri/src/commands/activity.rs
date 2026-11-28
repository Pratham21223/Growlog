use tauri::State;

use crate::db::repositories::activity::{self, ActivityPayload};
use crate::db::repositories::tasks::{self, Task};
use crate::domain::date;
use crate::error::AppError;
use crate::state::AppState;
use crate::time::today_local;

#[tauri::command]
pub fn get_activity(state: State<'_, AppState>) -> Result<ActivityPayload, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let today = date::parse_date(&today_local())?;
    activity::activity_payload(&connection, today)
}

#[tauri::command]
pub fn get_activity_day(state: State<'_, AppState>, date: String) -> Result<Vec<Task>, AppError> {
    date::parse_date(&date)?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::list_completed_on(&connection, &date, &today_local())
}
