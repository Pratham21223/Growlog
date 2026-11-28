use tauri::{Emitter, Manager};

use crate::error::AppError;

pub fn show_capture_window(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("capture")
        .ok_or_else(|| AppError::new("window", "The quick note window is not available."))?;

    window.center()?;
    window.show()?;
    window.set_focus()?;
    let _ = app.emit_to("capture", "capture:opened", ());
    tracing::debug!("quick note window shown");
    Ok(())
}

pub fn show_main_window(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::new("window", "The main window is not available."))?;
    window.show()?;
    window.unminimize()?;
    window.set_focus()?;
    Ok(())
}

#[tauri::command]
pub fn show_capture(app: tauri::AppHandle) -> Result<(), AppError> {
    show_capture_window(&app)
}

#[tauri::command]
pub fn hide_capture(app: tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("capture")
        .ok_or_else(|| AppError::new("window", "The quick note window is not available."))?;
    window.hide()?;
    Ok(())
}
