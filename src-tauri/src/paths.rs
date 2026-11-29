use std::env;
use std::fs;
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::error::AppError;

#[derive(Clone, Debug)]
pub struct AppPaths {
    pub app_data_dir: PathBuf,
    pub db_path: PathBuf,
    pub vault_path: PathBuf,
    pub backups_dir: PathBuf,
    pub staging_dir: PathBuf,
}

impl AppPaths {
    pub fn discover(app: &AppHandle) -> Result<Self, AppError> {
        let app_data_dir = app.path().app_data_dir().map_err(|error| {
            AppError::new(
                "paths",
                format!("Cannot resolve app data directory: {error}"),
            )
        })?;

        // Keep development data away from the packaged app's real database and
        // vault. This is based on the build profile, not on the portal app ID.
        // Mobile builds always live inside the app's private sandbox.
        let app_data_dir = if cfg!(debug_assertions) && !cfg!(mobile) {
            app_data_dir.with_file_name("dev.growlog.dev")
        } else {
            app_data_dir
        };
        let vault_path = if cfg!(mobile) {
            // Android does not expose a writable user home directory to the
            // app. Keep the Markdown vault inside the app's private data
            // directory so normal file APIs and backups keep working.
            app_data_dir.join("vault")
        } else {
            let home_dir = app.path().home_dir().map_err(|error| {
                AppError::new("paths", format!("Cannot resolve home directory: {error}"))
            })?;
            env::var_os("GROWLOG_VAULT_PATH")
                .map(PathBuf::from)
                .unwrap_or_else(|| {
                    home_dir.join(if cfg!(debug_assertions) {
                        "Growlog-Dev"
                    } else {
                        "Growlog"
                    })
                })
        };

        let db_path = app_data_dir.join("growlog.sqlite3");
        let backups_dir = app_data_dir.join("backups");
        let staging_dir = app_data_dir.join("staging");

        for directory in [
            &app_data_dir,
            &backups_dir,
            &staging_dir,
            &vault_path,
            &vault_path.join("Notes"),
            &vault_path.join("Attachments"),
            &vault_path.join(".trash"),
        ] {
            fs::create_dir_all(directory).map_err(|error| {
                AppError::io(format!("Cannot create {}", directory.display()), error)
            })?;
        }

        Ok(Self {
            app_data_dir,
            db_path,
            vault_path,
            backups_dir,
            staging_dir,
        })
    }
}
