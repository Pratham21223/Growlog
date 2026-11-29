use tauri::{Manager, State};

use crate::error::AppError;
use crate::state::AppState;
use crate::sync::protocol::{SyncConflictSummary, SyncStatus};
use crate::sync::store;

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

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingStatus {
    pub required: bool,
    pub pin: Option<String>,
    pub paired_devices: i64,
    pub mobile: bool,
}

fn pairing_status(connection: &rusqlite::Connection) -> PairingStatus {
    let mobile = cfg!(mobile);
    let required = store::pairing_required(connection);
    PairingStatus {
        required,
        pin: if required && !mobile {
            store::pairing_pin(connection)
        } else {
            None
        },
        paired_devices: store::paired_device_count(connection),
        mobile,
    }
}

#[tauri::command]
pub fn get_pairing_status(state: State<'_, AppState>) -> Result<PairingStatus, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    Ok(pairing_status(&connection))
}

#[tauri::command]
pub fn set_pairing_required(
    state: State<'_, AppState>,
    required: bool,
) -> Result<PairingStatus, AppError> {
    if cfg!(mobile) {
        return Err(AppError::new(
            "unsupported",
            "Pairing is configured on the desktop.",
        ));
    }
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    store::set_pairing_required(&connection, required)?;
    if required && store::pairing_pin(&connection).is_none() {
        store::set_pairing_pin(&connection, &store::random_pairing_pin())?;
    }
    Ok(pairing_status(&connection))
}

#[tauri::command]
pub fn regenerate_pairing_key(state: State<'_, AppState>) -> Result<PairingStatus, AppError> {
    if cfg!(mobile) {
        return Err(AppError::new(
            "unsupported",
            "Pairing is configured on the desktop.",
        ));
    }
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    store::set_pairing_pin(&connection, &store::random_pairing_pin())?;
    store::set_pairing_required(&connection, true)?;
    Ok(pairing_status(&connection))
}

#[tauri::command]
pub async fn pair_with_desktop(app: tauri::AppHandle, pin: String) -> Result<String, AppError> {
    let name = crate::sync::client::pair_with_pin(&app, pin.trim()).await?;
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    state.sync.stop_client();
    state.sync.start_client(&app);
    Ok(name)
}

#[tauri::command]
pub fn set_lan_sync_enabled(app: tauri::AppHandle, enabled: bool) -> Result<SyncStatus, AppError> {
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
