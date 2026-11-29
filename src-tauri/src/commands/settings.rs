use std::collections::HashMap;
use std::path::PathBuf;

use tauri::State;

use crate::db::repositories::settings as settings_repo;
use crate::error::AppError;
use crate::state::{AppState, ShortcutStatus};
use crate::vault;

const SETTING_KEYS: &[&str] = &[
    "theme",
    "week_starts_on",
    "quick_capture_shortcut",
    "search_shortcut",
    "quick_capture_draft",
];

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPayload {
    pub app_version: String,
    pub app_data_dir: String,
    pub db_path: String,
    pub vault_path: String,
    pub platform: String,
    pub session_type: Option<String>,
    pub settings: HashMap<String, String>,
    pub shortcut: ShortcutStatus,
    pub autostart_enabled: bool,
}

fn now_settings(connection: &rusqlite::Connection) -> Result<HashMap<String, String>, AppError> {
    settings_repo::all(connection)
}

#[tauri::command]
pub fn get_settings(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SettingsPayload, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let settings = now_settings(&connection)?;
    drop(connection);

    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .display()
        .to_string();
    let shortcut = state
        .shortcut
        .lock()
        .map_err(|_| AppError::new("shortcut_lock", "The shortcut lock is poisoned."))?
        .clone();

    Ok(SettingsPayload {
        app_version: app.package_info().version.to_string(),
        app_data_dir: state.paths.app_data_dir.display().to_string(),
        db_path: state.paths.db_path.display().to_string(),
        vault_path,
        platform: std::env::consts::OS.to_string(),
        session_type: std::env::var("XDG_SESSION_TYPE").ok(),
        settings,
        shortcut,
        autostart_enabled: crate::commands::autostart::is_autostart_enabled(),
    })
}

#[tauri::command]
pub fn set_setting(state: State<'_, AppState>, key: String, value: String) -> Result<(), AppError> {
    if !SETTING_KEYS.contains(&key.as_str()) {
        return Err(AppError::new("validation", "Unknown setting key."));
    }
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    settings_repo::set(&connection, &key, &value)
}

fn expand_home(path: &str) -> Result<PathBuf, AppError> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::new("validation", "Vault path cannot be empty."));
    }
    let path = if let Some(rest) = trimmed.strip_prefix("~/") {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or_else(|| AppError::new("paths", "Cannot resolve the home directory."))?;
        home.join(rest)
    } else {
        PathBuf::from(trimmed)
    };
    if !path.is_absolute() {
        return Err(AppError::new("validation", "Vault path must be absolute."));
    }
    Ok(path)
}

#[tauri::command]
pub fn set_vault_path(state: State<'_, AppState>, path: String) -> Result<String, AppError> {
    let new_path = expand_home(&path)?;
    let current = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    if current == new_path {
        return Ok(current.display().to_string());
    }

    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;

    vault::relocate_vault(&current, &new_path)?;
    if let Err(error) =
        settings_repo::set(&connection, "vault_path", &new_path.display().to_string())
    {
        // Best-effort rollback so the database never points at a missing vault.
        let _ = vault::relocate_vault(&new_path, &current);
        return Err(error);
    }

    drop(connection);
    *state
        .vault_path
        .write()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))? =
        new_path.clone();
    tracing::info!(vault = %new_path.display(), "vault path changed");
    Ok(new_path.display().to_string())
}
