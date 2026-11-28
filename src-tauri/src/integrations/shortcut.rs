#[cfg(target_os = "linux")]
use ashpd::desktop::global_shortcuts::{GlobalShortcuts, NewShortcut};
#[cfg(target_os = "linux")]
use futures_util::StreamExt;
use tauri::{AppHandle, Manager};

#[cfg(not(target_os = "linux"))]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::state::ShortcutStatus;

#[cfg(target_os = "linux")]
const OPEN_SHORTCUT_ID: &str = "open-app";
#[cfg(target_os = "linux")]
const NOTE_SHORTCUT_ID: &str = "quick-note";
#[cfg(target_os = "linux")]
const OPEN_TRIGGER: &str = "CTRL+ALT+g";
#[cfg(target_os = "linux")]
const NOTE_TRIGGER: &str = "CTRL+ALT+n";

#[cfg(all(target_os = "linux", debug_assertions))]
const PORTAL_APP_ID: &str = "dev.growlog.dev";
#[cfg(all(target_os = "linux", not(debug_assertions)))]
const PORTAL_APP_ID: &str = "dev.growlog";

fn set_status(app: &AppHandle, mode: &str, registered: bool, message: &str) {
    if let Some(state) = app.try_state::<crate::state::AppState>()
        && let Ok(mut status) = state.shortcut.lock()
    {
        *status = ShortcutStatus {
            mode: mode.to_string(),
            registered,
            open_trigger: if cfg!(target_os = "macos") {
                "Cmd+Alt+G".to_string()
            } else {
                "Ctrl+Alt+G".to_string()
            },
            trigger: if cfg!(target_os = "macos") {
                "Cmd+Alt+N".to_string()
            } else {
                "Ctrl+Alt+N".to_string()
            },
            message: message.to_string(),
        };
    }
}

#[cfg(target_os = "linux")]
pub fn start(app: AppHandle) {
    if std::env::var("GROWLOG_DISABLE_GLOBAL_SHORTCUT").as_deref() == Ok("1") {
        set_status(
            &app,
            "unavailable",
            false,
            "Global shortcuts disabled by GROWLOG_DISABLE_GLOBAL_SHORTCUT.",
        );
        return;
    }

    // Anchor the portal permission dialog as well as we safely can: raise the
    // main window first. We intentionally do not pass an ashpd raw Wayland
    // parent handle here; exporting GTK3's surface through a separate
    // wayland-client connection corrupted heap state in the release build.
    // A GTK-native xdg-foreign export can restore parent anchoring later.
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = window.show() {
            tracing::debug!("could not show main window before shortcut bind: {error}");
        }
        if let Err(error) = window.set_focus() {
            tracing::debug!("could not focus main window before shortcut bind: {error}");
        }
    }

    // Raw window handles are not Send on every platform. Build the portal's
    // parent-window identifier here, on the main thread, then move the owned
    // identifier into the async shortcut task.
    tauri::async_runtime::spawn(async move {
        if let Err(error) = register_portal(&app).await {
            tracing::warn!("global shortcut registration failed: {error}");
            set_status(
                &app,
                "unavailable",
                false,
                &format!("Global shortcuts unavailable: {error}"),
            );
        }
    });
}

#[cfg(target_os = "linux")]
async fn register_portal(app: &AppHandle) -> Result<(), String> {
    // xdg-desktop-portal 1.21+ requires host apps to declare an app ID on the
    // D-Bus connection. Without this, GlobalShortcuts rejects the session with
    // "An app id is required". The app ID must have a matching .desktop file.
    let app_id = PORTAL_APP_ID
        .parse::<ashpd::AppID>()
        .map_err(|error| format!("invalid portal app id: {error}"))?;
    match ashpd::register_host_app(app_id).await {
        Ok(()) => tracing::info!("registered host portal app id {PORTAL_APP_ID}"),
        Err(error) => {
            tracing::warn!("could not register host portal app id (continuing): {error}");
        }
    }

    let shortcuts = GlobalShortcuts::new()
        .await
        .map_err(|error| format!("GlobalShortcuts portal: {error}"))?;

    tracing::info!("GlobalShortcuts portal version {}", shortcuts.version());

    let session = shortcuts
        .create_session(Default::default())
        .await
        .map_err(|error| format!("create portal session: {error}"))?;

    let bindings = [
        NewShortcut::new(OPEN_SHORTCUT_ID, "Open Growlog").preferred_trigger(OPEN_TRIGGER),
        NewShortcut::new(NOTE_SHORTCUT_ID, "New quick note").preferred_trigger(NOTE_TRIGGER),
    ];
    let request = shortcuts
        .bind_shortcuts(&session, &bindings, None, Default::default())
        .await
        .map_err(|error| format!("bind shortcuts: {error}"))?;

    let response = request
        .response()
        .map_err(|error| format!("shortcut response: {error}"))?;

    let accepted = response.shortcuts();
    let has_open = accepted
        .iter()
        .any(|shortcut| shortcut.id() == OPEN_SHORTCUT_ID);
    let has_note = accepted
        .iter()
        .any(|shortcut| shortcut.id() == NOTE_SHORTCUT_ID);

    for shortcut in accepted {
        tracing::info!(
            "registered global shortcut '{}' ({})",
            shortcut.description(),
            shortcut.trigger_description()
        );
    }

    if !has_open && !has_note {
        return Err("the desktop did not accept the shortcuts".to_string());
    }

    set_status(
        app,
        "portal",
        has_open && has_note,
        if has_open && has_note {
            "Registered through the desktop portal."
        } else {
            "The desktop accepted only some of the shortcuts."
        },
    );

    let mut activated = shortcuts
        .receive_activated()
        .await
        .map_err(|error| format!("listen for shortcuts: {error}"))?;

    // Keep the portal session and proxy alive for as long as the app runs.
    let _session = session;

    while let Some(activation) = activated.next().await {
        let id = activation.shortcut_id();
        if id == OPEN_SHORTCUT_ID
            && let Err(error) = crate::commands::windows::show_main_window(app)
        {
            tracing::warn!("global shortcut failed to show Growlog: {error}");
        } else if id == NOTE_SHORTCUT_ID
            && let Err(error) = crate::commands::windows::show_capture_window(app)
        {
            tracing::warn!("global shortcut failed to show quick note: {error}");
        }
    }

    Err("shortcut event stream ended".to_string())
}

#[cfg(not(target_os = "linux"))]
pub fn start(app: AppHandle) {
    if std::env::var("GROWLOG_DISABLE_GLOBAL_SHORTCUT").as_deref() == Ok("1") {
        set_status(
            &app,
            "unavailable",
            false,
            "Global shortcuts disabled by GROWLOG_DISABLE_GLOBAL_SHORTCUT.",
        );
        return;
    }

    let open_handle = app.clone();
    let open = app.global_shortcut().on_shortcut(
        "CommandOrControl+Alt+G",
        move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed
                && let Err(error) = crate::commands::windows::show_main_window(&open_handle)
            {
                tracing::warn!("global shortcut failed to show Growlog: {error}");
            }
        },
    );

    let note_handle = app.clone();
    let note = app.global_shortcut().on_shortcut(
        "CommandOrControl+Alt+N",
        move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed
                && let Err(error) = crate::commands::windows::show_capture_window(&note_handle)
            {
                tracing::warn!("global shortcut failed to show quick note: {error}");
            }
        },
    );

    let open_error = open.err();
    let note_error = note.err();
    if open_error.is_none() && note_error.is_none() {
        set_status(
            &app,
            "plugin",
            true,
            "Registered with the operating system.",
        );
    } else {
        let message = open_error
            .or(note_error)
            .map(|error| error.to_string())
            .unwrap_or_default();
        set_status(
            &app,
            "unavailable",
            false,
            &format!("Global shortcuts unavailable: {message}"),
        );
    }
}
