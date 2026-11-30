pub mod client;
pub mod protocol;
pub mod server;
pub mod store;

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::db::repositories::settings as settings_repo;
use crate::error::AppError;
use crate::state::AppState;

use protocol::SyncStatus;

pub const SYNC_STATUS_EVENT: &str = "growlog:sync-status";
pub const SYNC_UPDATED_EVENT: &str = "growlog:sync-updated";

#[derive(Default)]
pub struct SyncController {
    status: Mutex<Option<SyncStatus>>,
    desktop_stop: Mutex<Option<watch::Sender<bool>>>,
    client_stop: Mutex<Option<watch::Sender<bool>>>,
    wake: tokio::sync::Notify,
    mobile: bool,
}

impl SyncController {
    pub fn new(mobile: bool) -> Self {
        Self {
            status: Mutex::new(Some(SyncStatus::initial(mobile))),
            desktop_stop: Mutex::new(None),
            client_stop: Mutex::new(None),
            wake: tokio::sync::Notify::new(),
            mobile,
        }
    }

    pub fn status(&self) -> SyncStatus {
        self.status
            .lock()
            .ok()
            .and_then(|status| status.clone())
            .unwrap_or_else(|| SyncStatus::initial(self.mobile))
    }

    pub fn update_status(&self, f: impl FnOnce(&mut SyncStatus)) {
        if let Ok(mut status) = self.status.lock()
            && let Some(status) = status.as_mut()
        {
            f(status);
        }
    }

    pub fn emit_status(&self, app: &AppHandle) {
        let status = self.status();
        let _ = app.emit(SYNC_STATUS_EVENT, status);
    }

    pub fn set_enabled(&self, app: &AppHandle, enabled: bool) {
        self.update_status(|status| {
            status.enabled = enabled;
            if !enabled {
                status.state = "offline".to_string();
                status.message = "LAN sync is turned off.".to_string();
                status.address = None;
                status.port = None;
                status.peer_name = None;
            }
        });
        if enabled {
            if self.mobile {
                self.start_client(app);
            } else {
                // Every desktop is both a server and a client. This lets
                // several computers and phones on the same Wi-Fi form one
                // workspace: each device pushes its own edits and pulls the
                // merged log from every other desktop.
                self.start_desktop(app);
                self.start_client(app);
            }
        } else {
            self.stop_desktop();
            self.stop_client();
        }
        self.emit_status(app);
    }

    pub fn start_desktop(&self, app: &AppHandle) {
        if self
            .desktop_stop
            .lock()
            .map(|value| value.is_some())
            .unwrap_or(false)
        {
            return;
        }
        let (stop, receiver) = watch::channel(false);
        if let Ok(mut slot) = self.desktop_stop.lock() {
            *slot = Some(stop);
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = server::run_desktop(app.clone(), receiver).await {
                tracing::warn!("LAN sync server stopped: {error}");
                if let Some(state) = app.try_state::<AppState>() {
                    state.sync.update_status(|status| {
                        status.state = "error".to_string();
                        status.message = format!("LAN sync could not start: {error}");
                    });
                    state.sync.emit_status(&app);
                }
            }
        });
    }

    pub fn stop_desktop(&self) {
        if let Ok(mut slot) = self.desktop_stop.lock()
            && let Some(stop) = slot.take()
        {
            let _ = stop.send(true);
        }
    }

    pub fn start_client(&self, app: &AppHandle) {
        if self
            .client_stop
            .lock()
            .map(|value| value.is_some())
            .unwrap_or(false)
        {
            return;
        }
        let (stop, receiver) = watch::channel(false);
        if let Ok(mut slot) = self.client_stop.lock() {
            *slot = Some(stop);
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            client::run_client(app, receiver).await;
        });
    }

    pub fn stop_client(&self) {
        if let Ok(mut slot) = self.client_stop.lock()
            && let Some(stop) = slot.take()
        {
            let _ = stop.send(true);
        }
    }

    pub fn wake(&self) {
        self.wake.notify_waiters();
    }

    pub async fn wait_for_wake(&self, seconds: u64) {
        tokio::select! {
            _ = tokio::time::sleep(std::time::Duration::from_secs(seconds)) => {}
            _ = self.wake.notified() => {}
        }
    }
}

pub fn lan_sync_enabled(connection: &rusqlite::Connection) -> bool {
    settings_repo::get(connection, "lan_sync_enabled")
        .ok()
        .flatten()
        .map(|value| value != "0" && value != "false")
        .unwrap_or(false)
}

pub fn set_lan_sync_enabled(app: &AppHandle, enabled: bool) -> Result<SyncStatus, AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    {
        let connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        settings_repo::set(
            &connection,
            "lan_sync_enabled",
            if enabled { "1" } else { "0" },
        )?;
        store::device_id(&connection)?;
    }
    state.sync.set_enabled(app, enabled);
    Ok(state.sync.status())
}

pub fn start(app: &AppHandle) {
    let state = match app.try_state::<AppState>() {
        Some(state) => state,
        None => return,
    };
    let enabled = {
        let Ok(connection) = state.db.lock() else {
            return;
        };
        if let Err(error) = store::device_id(&connection) {
            tracing::warn!("could not initialize sync device id: {error}");
        }
        lan_sync_enabled(&connection)
    };
    state.sync.update_status(|status| status.enabled = enabled);
    if enabled {
        if cfg!(mobile) {
            state.sync.start_client(app);
        } else {
            state.sync.start_desktop(app);
            state.sync.start_client(app);
        }
    } else {
        state.sync.update_status(|status| {
            status.state = "offline".to_string();
            status.message = "LAN sync is turned off in Settings.".to_string();
        });
    }
    state.sync.emit_status(app);
}

pub fn refresh_counts(app: &AppHandle, status: &mut SyncStatus) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Ok(connection) = state.db.lock() else {
        return;
    };
    if let Ok(device_id) = store::device_id(&connection) {
        status.device_id = device_id.clone();
        status.pending_changes = store::count_pending(&connection, &device_id);
    }
    status.conflicts = store::count_conflicts(&connection);
}
