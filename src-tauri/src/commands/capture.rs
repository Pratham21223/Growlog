use tauri::{Emitter, State};

use crate::error::AppError;
use crate::services::notes::{self, NoteSummary};
use crate::state::AppState;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSaved {
    pub kind: String,
    pub id: String,
    pub title: String,
}

#[tauri::command]
pub fn capture_note(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    title: String,
    scope_id: Option<String>,
    body: Option<String>,
) -> Result<NoteSummary, AppError> {
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    let note = notes::create_note(
        &connection,
        &vault_path,
        &title,
        scope_id.as_deref(),
        body.as_deref(),
    )?;
    let _ = app.emit(
        "capture:saved",
        CaptureSaved {
            kind: "note".to_string(),
            id: note.id.clone(),
            title: note.title.clone(),
        },
    );
    Ok(note)
}
