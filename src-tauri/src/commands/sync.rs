use tauri::{Manager, State};

use crate::error::AppError;
use crate::state::AppState;
use crate::sync::protocol::{SyncConflictSummary, SyncStatus};

#[tauri::command]
pub fn get_sync_status(app: tauri::AppHandle, state: State<'_, AppState>) -> SyncStatus {
    let mut status = state.sync.status();
    let enabled = state
        .db
        .lock()
        .map(|connection| crate::sync::lan_sync_enabled(&connection))
        .unwrap_or(true);
    status.enabled = enabled;
    if !enabled {
        status.state = "offline".to_string();
        status.message = "LAN sync is turned off in Settings.".to_string();
    }
    crate::sync::refresh_counts(&app, &mut status);
    if status.role == "server" {
        status.pending_changes = 0;
    }
    status.mobile = cfg!(mobile);
    status
}

#[tauri::command]
pub fn set_lan_sync_enabled(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<SyncStatus, AppError> {
    let status = crate::sync::set_lan_sync_enabled(&app, enabled)?;
    Ok(status)
}

#[tauri::command]
pub fn sync_now(app: tauri::AppHandle) -> Result<(), AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    if cfg!(mobile) {
        state.sync.stop_client();
        state.sync.start_client(&app);
    }
    state.sync.wake();
    Ok(())
}

#[tauri::command]
pub fn list_sync_conflicts(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<SyncConflictSummary>, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    crate::sync::store::list_conflicts(&connection, limit.unwrap_or(20))
}

#[tauri::command]
pub fn clear_sync_conflicts(state: State<'_, AppState>) -> Result<usize, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    crate::sync::store::clear_conflicts(&connection)
}
