use std::fs;

use rusqlite::Connection;
use tauri::State;

use crate::db;
use crate::error::AppError;
use crate::state::{AppState, ShortcutStatus};

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthCheck {
    pub app_version: String,
    pub db_path: String,
    pub db_exists: bool,
    pub schema_version: i64,
    pub sqlite_version: String,
    pub fts5: bool,
    pub vault_path: String,
    pub vault_writable: bool,
    pub platform: String,
    pub session_type: Option<String>,
    pub shortcut: ShortcutStatus,
}

fn vault_writable(path: &std::path::Path) -> bool {
    let probe = path.join(format!(".growlog-write-test-{}", uuid::Uuid::now_v7()));
    let result = (|| -> std::io::Result<bool> {
        fs::write(&probe, b"growlog")?;
        let content = fs::read(&probe)?;
        Ok(content == b"growlog")
    })();
    let _ = fs::remove_file(&probe);
    matches!(result, Ok(true))
}

#[tauri::command]
pub fn health_check(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<HealthCheck, AppError> {
    let connection: std::sync::MutexGuard<'_, Connection> = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;

    let schema_version = db::schema_version(&connection)?;
    let fts5 = db::fts5_available(&connection);
    drop(connection);

    let shortcut = state
        .shortcut
        .lock()
        .map_err(|_| AppError::new("shortcut_lock", "The shortcut lock is poisoned."))?
        .clone();
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();

    Ok(HealthCheck {
        app_version: app.package_info().version.to_string(),
        db_path: state.paths.db_path.display().to_string(),
        db_exists: state.paths.db_path.exists(),
        schema_version,
        sqlite_version: rusqlite::version().to_string(),
        fts5,
        vault_path: vault_path.display().to_string(),
        vault_writable: vault_writable(&vault_path),
        platform: std::env::consts::OS.to_string(),
        session_type: std::env::var("XDG_SESSION_TYPE").ok(),
        shortcut,
    })
}
