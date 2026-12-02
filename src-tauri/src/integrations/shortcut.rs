#[cfg(target_os = "linux")]
use ashpd::desktop::global_shortcuts::{GlobalShortcuts, NewShortcut};
#[cfg(target_os = "linux")]
use futures_util::StreamExt;
#[cfg(target_os = "linux")]
use std::fs;
use tauri::{AppHandle, Manager};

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
#[cfg(target_os = "linux")]
const SEARCH_SHORTCUT_ID: &str = "global-search";
#[cfg(target_os = "linux")]
const SEARCH_TRIGGER: &str = "CTRL+ALT+k";
#[cfg(target_os = "linux")]
const TOPMOST_SHORTCUT_ID: &str = "sticky-topmost";
#[cfg(target_os = "linux")]
const TOPMOST_TRIGGER: &str = "CTRL+ALT+s";

#[cfg(all(target_os = "linux", debug_assertions))]
const PORTAL_APP_ID: &str = "dev.growlog.dev";
#[cfg(all(target_os = "linux", not(debug_assertions)))]
const PORTAL_APP_ID: &str = "dev.growlog";

#[cfg(target_os = "linux")]
pub fn plugin_available() -> bool {
    std::env::var_os("DISPLAY").is_some()
}

#[cfg(target_os = "linux")]
fn x11_session() -> bool {
    std::env::var("XDG_SESSION_TYPE").is_ok_and(|value| value.eq_ignore_ascii_case("x11"))
        || (std::env::var_os("WAYLAND_DISPLAY").is_none() && std::env::var_os("DISPLAY").is_some())
}

fn register_plugin_shortcuts(app: &AppHandle) -> Result<(), String> {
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

    let search_handle = app.clone();
    let search = app.global_shortcut().on_shortcut(
        "CommandOrControl+Alt+K",
        move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed
                && let Err(error) = crate::commands::windows::show_spotlight_window(&search_handle)
            {
                tracing::warn!("global shortcut failed to show search: {error}");
            }
        },
    );

    let topmost_handle = app.clone();
    let topmost = app.global_shortcut().on_shortcut(
        "CommandOrControl+Alt+S",
        move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed
                && let Err(error) = crate::commands::windows::toggle_sticky_topmost(&topmost_handle)
            {
                tracing::warn!("global shortcut failed to toggle sticky always-on-top: {error}");
            }
        },
    );

    let open_error = open.err();
    let note_error = note.err();
    let search_error = search.err();
    let topmost_error = topmost.err();
    if open_error.is_none() && note_error.is_none() && search_error.is_none() {
        if let Some(error) = topmost_error {
            tracing::warn!("Ctrl+Alt+S is unavailable: {error}");
            set_status(
                app,
                "plugin",
                true,
                "Registered with the operating system, but Ctrl+Alt+S is already in use.",
            );
        } else {
            tracing::info!("registered global shortcuts with the OS plugin");
            set_status(app, "plugin", true, "Registered with the operating system.");
        }
        Ok(())
    } else {
        Err(open_error
            .or(note_error)
            .or(search_error)
            .map(|error| error.to_string())
            .unwrap_or_else(|| "unknown shortcut error".to_string()))
    }
}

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
            search_trigger: if cfg!(target_os = "macos") {
                "Cmd+Alt+K".to_string()
            } else {
                "Ctrl+Alt+K".to_string()
            },
            message: message.to_string(),
        };
    }
}

#[cfg(target_os = "linux")]
fn ensure_portal_launcher() {
    let app_id = PORTAL_APP_ID;
    let data_home = std::env::var_os("XDG_DATA_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|home| std::path::PathBuf::from(home).join(".local/share"))
        });
    let Some(data_home) = data_home else {
        return;
    };
    let user_path = data_home
        .join("applications")
        .join(format!("{app_id}.desktop"));
    if user_path.is_file()
        || std::path::Path::new("/usr/share/applications")
            .join(format!("{app_id}.desktop"))
            .is_file()
        || std::path::Path::new("/usr/local/share/applications")
            .join(format!("{app_id}.desktop"))
            .is_file()
    {
        return;
    }
    let executable = std::env::var_os("APPIMAGE")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::current_exe().ok());
    let Some(executable) = executable else {
        return;
    };
    let Some(parent) = user_path.parent() else {
        return;
    };
    if let Err(error) = fs::create_dir_all(parent) {
        tracing::warn!("could not create portal launcher directory: {error}");
        return;
    }
    let desktop = format!(
        "[Desktop Entry]\nType=Application\nName=Growlog\nExec=\"{}\"\nIcon=growlog\nTerminal=false\nNoDisplay=true\nStartupWMClass=Growlog\n",
        executable.display()
    );
    match fs::write(&user_path, desktop) {
        Ok(()) => tracing::info!("installed portal desktop entry at {}", user_path.display()),
        Err(error) => tracing::warn!("could not write portal desktop entry: {error}"),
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

    ensure_portal_launcher();

    if x11_session() {
        // The plugin dispatches to the main thread internally; registering from
        // the setup callback blocks the event loop on X11. Run it on the async
        // runtime so the window and event loop can start first.
        tauri::async_runtime::spawn(async move {
            if let Err(error) = register_plugin_shortcuts(&app) {
                tracing::warn!("X11 global shortcut registration failed: {error}");
                set_status(
                    &app,
                    "unavailable",
                    false,
                    &format!("Global shortcuts unavailable on X11: {error}"),
                );
            }
        });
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
            tracing::warn!("portal shortcut registration failed: {error}");
            if plugin_available() {
                match register_plugin_shortcuts(&app) {
                    Ok(()) => {
                        tracing::info!("using the X11 fallback for global shortcuts");
                    }
                    Err(plugin_error) => {
                        tracing::warn!("X11 shortcut fallback failed: {plugin_error}");
                        set_status(
                            &app,
                            "unavailable",
                            false,
                            &format!(
                                "Global shortcuts unavailable. Portal: {error}. X11 fallback: {plugin_error}"
                            ),
                        );
                    }
                }
            } else {
                set_status(
                    &app,
                    "unavailable",
                    false,
                    &format!("Global shortcuts unavailable: {error}"),
                );
            }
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
        NewShortcut::new(SEARCH_SHORTCUT_ID, "Search Growlog and apps")
            .preferred_trigger(SEARCH_TRIGGER),
        NewShortcut::new(TOPMOST_SHORTCUT_ID, "Toggle sticky note always on top")
            .preferred_trigger(TOPMOST_TRIGGER),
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
    let has_search = accepted
        .iter()
        .any(|shortcut| shortcut.id() == SEARCH_SHORTCUT_ID);
    let has_topmost = accepted
        .iter()
        .any(|shortcut| shortcut.id() == TOPMOST_SHORTCUT_ID);

    for shortcut in accepted {
        tracing::info!(
            "registered global shortcut '{}' ({})",
            shortcut.description(),
            shortcut.trigger_description()
        );
    }

    if !has_open && !has_note && !has_search {
        return Err("the desktop did not accept the shortcuts".to_string());
    }

    let core_registered = has_open && has_note && has_search;
    set_status(
        app,
        "portal",
        core_registered,
        if !core_registered {
            "The desktop accepted only some of the shortcuts."
        } else if has_topmost {
            "Registered through the desktop portal."
        } else {
            "Registered through the desktop portal, but Ctrl+Alt+S is already in use."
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
        } else if id == SEARCH_SHORTCUT_ID
            && let Err(error) = crate::commands::windows::show_spotlight_window(app)
        {
            tracing::warn!("global shortcut failed to show search: {error}");
        } else if id == TOPMOST_SHORTCUT_ID
            && let Err(error) = crate::commands::windows::toggle_sticky_topmost(app)
        {
            tracing::warn!("global shortcut failed to toggle sticky always-on-top: {error}");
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

    tauri::async_runtime::spawn(async move {
        if let Err(error) = register_plugin_shortcuts(&app) {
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
