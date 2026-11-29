use tauri::State;

use crate::db::repositories::tasks::{self, DaySummary, Task, TodayPayload};
use crate::domain::date;
use crate::error::AppError;
use crate::state::AppState;
use crate::time::today_local;

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub title: String,
    pub scope_id: Option<String>,
    pub scheduled_date: Option<String>,
    pub priority: Option<i64>,
}

#[tauri::command]
pub fn get_today(state: State<'_, AppState>) -> Result<TodayPayload, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::today_payload(&connection, &today_local())
}

#[tauri::command]
pub fn list_tasks_for_date(
    state: State<'_, AppState>,
    date: String,
) -> Result<Vec<Task>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::list_for_date(&connection, &date, &today_local())
}

fn validate_range(start: &str, end: &str) -> Result<(), AppError> {
    date::parse_date(start)?;
    date::parse_date(end)?;
    let span = date::days_between(start, end)?;
    if span < 0 {
        return Err(AppError::new(
            "validation",
            "The range end must not precede the start.",
        ));
    }
    if span > 400 {
        return Err(AppError::new(
            "validation",
            "Calendar ranges are limited to 400 days.",
        ));
    }
    Ok(())
}

#[tauri::command]
pub fn search_tasks(
    state: State<'_, AppState>,
    query: String,
    limit: Option<u32>,
) -> Result<Vec<Task>, AppError> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::search(&connection, query, limit.unwrap_or(20), &today_local())
}

#[tauri::command]
pub fn list_tasks_range(
    state: State<'_, AppState>,
    start: String,
    end: String,
) -> Result<Vec<Task>, AppError> {
    validate_range(&start, &end)?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::list_range(&connection, &start, &end, &today_local())
}

#[tauri::command]
pub fn get_calendar_range(
    state: State<'_, AppState>,
    start: String,
    end: String,
) -> Result<Vec<DaySummary>, AppError> {
    validate_range(&start, &end)?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::summary_range(&connection, &start, &end, &today_local())
}

#[tauri::command]
pub fn create_task(state: State<'_, AppState>, input: TaskInput) -> Result<Task, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let date = input.scheduled_date.unwrap_or_else(today_local);
    tasks::create(
        &connection,
        &input.title,
        input.scope_id.as_deref(),
        &date,
        input.priority.unwrap_or(0),
    )
}

#[tauri::command]
pub fn update_task(
    state: State<'_, AppState>,
    id: String,
    input: TaskInput,
) -> Result<Task, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let date = input.scheduled_date.unwrap_or_else(today_local);
    tasks::update(
        &connection,
        &id,
        &input.title,
        input.scope_id.as_deref(),
        &date,
        input.priority.unwrap_or(0),
    )
}

#[tauri::command]
pub fn set_task_completed(
    state: State<'_, AppState>,
    id: String,
    completed: bool,
) -> Result<Task, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::set_completed(&connection, &id, completed)
}

#[tauri::command]
pub fn delete_task(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::delete(&connection, &id)
}

#[tauri::command]
pub fn reorder_tasks(state: State<'_, AppState>, ids: Vec<String>) -> Result<(), AppError> {
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    tasks::reorder(&mut connection, &ids)
}
