use std::path::PathBuf;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::RwLock;
use std::sync::atomic::AtomicBool;

use rusqlite::Connection;

use crate::paths::AppPaths;
use crate::sync::SyncController;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    pub mode: String,
    pub registered: bool,
    pub open_trigger: String,
    pub trigger: String,
    pub search_trigger: String,
    pub message: String,
}

impl Default for ShortcutStatus {
    fn default() -> Self {
        Self {
            mode: "pending".to_string(),
            registered: false,
            open_trigger: "Ctrl+Alt+G".to_string(),
            trigger: "Ctrl+Alt+N".to_string(),
            search_trigger: "Ctrl+Alt+K".to_string(),
            message: "Registering the global shortcuts…".to_string(),
        }
    }
}

pub struct AppState {
    pub db: Mutex<Connection>,
    pub paths: AppPaths,
    pub vault_path: RwLock<PathBuf>,
    pub shortcut: Mutex<ShortcutStatus>,
    pub sync: Arc<SyncController>,
    pub pending_open_note: Mutex<Option<String>>,
    /// Set once a frontend has asked for pending OS file opens. After that an
    /// already-running window can receive `growlog:open-note` directly instead
    /// of leaving the request queued for a future window to pick up.
    pub ui_ready: AtomicBool,
}
