pub mod activity;
pub mod autostart;
pub mod backup;
pub mod capture;
pub mod health;
pub mod learnings;
pub mod notes;
pub mod open;
pub mod recurrence;
pub mod scopes;
pub mod settings;
pub mod spotlight;
pub mod sync;
pub mod tasks;
pub mod windows;

use tauri::Manager;

/// Resolve the public Downloads folder. Android WebView/`dirs` often has no
/// download directory, so fall back to the shared storage path users expect.
pub fn download_directory(
    app: &tauri::AppHandle,
) -> Result<std::path::PathBuf, crate::error::AppError> {
    #[cfg(target_os = "android")]
    {
        for candidate in [
            "/storage/emulated/0/Download",
            "/storage/emulated/0/Downloads",
        ] {
            let path = std::path::PathBuf::from(candidate);
            if path.is_dir() {
                return Ok(path);
            }
        }
    }
    app.path().download_dir().map_err(|error| {
        crate::error::AppError::new(
            "paths",
            format!("Cannot find the Downloads folder: {error}"),
        )
    })
}
