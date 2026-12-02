use std::path::{Path, PathBuf};
use std::process::Command;

use tauri::{Emitter, Manager};
#[cfg(desktop)]
use tauri::{PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

use crate::db::repositories::settings as settings_repo;
use crate::state::AppState;

use crate::error::AppError;

fn kwin_config_path() -> Option<PathBuf> {
    if let Some(config) = std::env::var_os("XDG_CONFIG_HOME") {
        return Some(PathBuf::from(config).join("kwinrulesrc"));
    }
    std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config").join("kwinrulesrc"))
}

fn is_kde_session() -> bool {
    std::env::var("XDG_CURRENT_DESKTOP")
        .map(|desktop| {
            let desktop = desktop.to_ascii_lowercase();
            desktop.contains("kde") || desktop.contains("plasma")
        })
        .unwrap_or(false)
}

fn kread(config: &Path, group: &str, key: &str) -> Option<String> {
    let output = Command::new("kreadconfig6")
        .args(["--file", config.to_str()?, "--group", group, "--key", key])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!value.is_empty()).then_some(value)
}

fn kwrite(config: &Path, group: &str, key: &str, value: &str) -> bool {
    Command::new("kwriteconfig6")
        .args([
            "--file",
            config.to_str().unwrap_or_default(),
            "--group",
            group,
            "--key",
            key,
            value,
        ])
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

fn sticky_kwin_rule(config: &Path) -> Option<String> {
    let count = kread(config, "General", "count")?.parse::<u32>().ok()?;
    (1..=count).find_map(|id| {
        let group = id.to_string();
        (kread(config, &group, "Description").as_deref() == Some("Growlog sticky note"))
            .then_some(group)
    })
}

fn reconfigure_kwin() {
    let _ = Command::new("qdbus6")
        .args(["org.kde.KWin", "/KWin", "reconfigure"])
        .status();
}

fn write_sticky_layout_rule(config: &Path, group: &str) {
    // Keep the sticky note on every virtual desktop, including desktops the
    // user creates later. KWin represents "All desktops" as an empty desktop
    // list forced by the rule. Also keep it out of the taskbar, pager and
    // window switcher so it behaves like part of the desktop.
    kwrite(config, group, "desktops", "");
    kwrite(config, group, "desktopsrule", "2");
    kwrite(config, group, "skiptaskbar", "true");
    kwrite(config, group, "skiptaskbarrule", "2");
    kwrite(config, group, "skippager", "true");
    kwrite(config, group, "skippagerrule", "2");
    kwrite(config, group, "skipswitcher", "true");
    kwrite(config, group, "skipswitcherrule", "2");
}

fn write_sticky_kwin_rule(config: &Path, group: &str, position: (i32, i32), pinned: bool) {
    kwrite(config, group, "Description", "Growlog sticky note");
    kwrite(config, group, "title", "Growlog — Today");
    kwrite(config, group, "titlematch", "1");
    kwrite(config, group, "types", "1");
    kwrite(
        config,
        group,
        "position",
        &format!("{},{}", position.0, position.1),
    );
    kwrite(config, group, "positionrule", "4");
    if pinned {
        kwrite(config, group, "above", "true");
        kwrite(config, group, "aboverule", "2");
        kwrite(config, group, "below", "false");
        kwrite(config, group, "belowrule", "0");
    } else {
        kwrite(config, group, "above", "false");
        kwrite(config, group, "aboverule", "0");
        kwrite(config, group, "below", "true");
        kwrite(config, group, "belowrule", "2");
    }
    write_sticky_layout_rule(config, group);
    kwrite(config, group, "growlogVersion", "11");
}

fn set_sticky_kwin_pinned(pinned: bool) {
    #[cfg(target_os = "linux")]
    {
        if !is_kde_session() {
            return;
        }
        let Some(config) = kwin_config_path() else {
            return;
        };
        let Some(group) = sticky_kwin_rule(&config) else {
            return;
        };
        if pinned {
            kwrite(&config, &group, "above", "true");
            kwrite(&config, &group, "aboverule", "2");
            kwrite(&config, &group, "below", "false");
            kwrite(&config, &group, "belowrule", "0");
        } else {
            kwrite(&config, &group, "above", "false");
            kwrite(&config, &group, "aboverule", "0");
            kwrite(&config, &group, "below", "true");
            kwrite(&config, &group, "belowrule", "2");
        }
        write_sticky_layout_rule(&config, &group);
        kwrite(&config, &group, "growlogVersion", "11");
        reconfigure_kwin();
    }
}

fn sticky_pinned(app: &tauri::AppHandle) -> bool {
    let Some(state) = app.try_state::<AppState>() else {
        return false;
    };
    let Ok(connection) = state.db.lock() else {
        return false;
    };
    settings_repo::get(&connection, "sticky_pinned")
        .ok()
        .flatten()
        .map(|value| value == "1" || value == "true")
        .unwrap_or(false)
}

pub fn ensure_sticky_kwin_rule(app: &tauri::AppHandle) {
    #[cfg(target_os = "linux")]
    {
        if !is_kde_session() {
            return;
        }
        let Some(config) = kwin_config_path() else {
            return;
        };
        let Some(window) = app.get_webview_window("sticky") else {
            return;
        };
        let pinned = sticky_pinned(app);
        let monitor = app
            .get_webview_window("main")
            .and_then(|main| main.current_monitor().ok().flatten())
            .or_else(|| window.primary_monitor().ok().flatten());
        let Some(monitor) = monitor else {
            return;
        };
        let area = monitor.work_area();
        let margin = 16;
        // Top-right, with 60px clearing KDE's top panel and a comfortable
        // desktop margin.
        let position = (
            area.position.x + area.size.width as i32 - 350 - margin,
            area.position.y + 60,
        );
        if let Some(group) = sticky_kwin_rule(&config) {
            // Update rules created by older builds that computed the wrong size
            // or did not know about pinning.
            if kread(&config, &group, "growlogVersion").as_deref() != Some("11") {
                write_sticky_kwin_rule(&config, &group, position, pinned);
                reconfigure_kwin();
                tracing::info!("updated KWin sticky note placement rule");
            } else {
                let above = kread(&config, &group, "above").as_deref() == Some("true");
                let below = kread(&config, &group, "below").as_deref() == Some("true");
                if above != pinned || below == pinned {
                    set_sticky_kwin_pinned(pinned);
                }
            }
            return;
        }
        let group = kread(&config, "General", "count")
            .and_then(|count| count.parse::<u32>().ok())
            .unwrap_or(0)
            + 1;
        let group = group.to_string();
        kwrite(&config, "General", "count", &group);
        write_sticky_kwin_rule(&config, &group, position, pinned);
        reconfigure_kwin();
        tracing::info!("installed KWin sticky note placement rule");
    }
}

fn update_sticky_kwin_rule(position: (i32, i32)) {
    #[cfg(target_os = "linux")]
    {
        if !is_kde_session() {
            return;
        }
        let Some(config) = kwin_config_path() else {
            return;
        };
        let Some(group) = sticky_kwin_rule(&config) else {
            return;
        };
        kwrite(
            &config,
            &group,
            "position",
            &format!("{},{}", position.0, position.1),
        );
        write_sticky_layout_rule(&config, &group);
        kwrite(&config, &group, "growlogVersion", "11");
        reconfigure_kwin();
    }
}

fn sticky_saved_position(app: &tauri::AppHandle) -> Option<(i32, i32)> {
    let state = app.try_state::<AppState>()?;
    let connection = state.db.lock().ok()?;
    let x = settings_repo::get(&connection, "sticky_x")
        .ok()??
        .parse::<i32>()
        .ok()?;
    let y = settings_repo::get(&connection, "sticky_y")
        .ok()??
        .parse::<i32>()
        .ok()?;
    Some((x, y))
}

#[cfg(desktop)]
fn save_sticky_position(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("sticky")
        .ok_or_else(|| AppError::new("window", "The sticky note window is not available."))?;
    if !window.is_visible().unwrap_or(false) {
        return Ok(());
    }
    let size = window.inner_size()?;
    if size.width < 200 || size.height < 200 || size.width > 900 || size.height > 900 {
        return Ok(());
    }
    let position = window.outer_position()?;
    if position.x == 0 && position.y == 0 {
        return Ok(());
    }
    update_sticky_kwin_rule((position.x, position.y));
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    settings_repo::set(&connection, "sticky_x", &position.x.to_string())?;
    settings_repo::set(&connection, "sticky_y", &position.y.to_string())?;
    Ok(())
}

pub fn save_sticky_state(app: &tauri::AppHandle) {
    #[cfg(desktop)]
    if let Err(error) = save_sticky_position(app) {
        tracing::debug!("could not save sticky note position: {error}");
    }
    #[cfg(mobile)]
    let _ = app;
}

#[cfg(desktop)]
pub fn show_spotlight_window(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("spotlight")
        .ok_or_else(|| AppError::new("window", "The search window is not available."))?;

    let monitor = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let size = window.outer_size()?;
        let x = area.position.x + ((area.size.width as i32 - size.width as i32) / 2).max(0);
        let y = area.position.y + ((area.size.height as i32 - size.height as i32) / 2).max(0);
        window.set_position(PhysicalPosition::new(x, y))?;
    }

    window.show()?;
    window.set_focus()?;
    let _ = app.emit_to("spotlight", "spotlight:opened", ());
    Ok(())
}

#[cfg(desktop)]
pub fn hide_spotlight_window(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("spotlight")
        .ok_or_else(|| AppError::new("window", "The search window is not available."))?;
    window.hide()?;
    Ok(())
}

#[cfg(mobile)]
pub fn show_spotlight_window(_app: &tauri::AppHandle) -> Result<(), AppError> {
    Err(AppError::new(
        "unsupported",
        "Global search is desktop-only.",
    ))
}

#[cfg(mobile)]
pub fn hide_spotlight_window(_app: &tauri::AppHandle) -> Result<(), AppError> {
    Ok(())
}

#[cfg(desktop)]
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

#[cfg(desktop)]
pub fn show_sticky_window(app: &tauri::AppHandle, focus: bool) -> Result<(), AppError> {
    let window = app
        .get_webview_window("sticky")
        .ok_or_else(|| AppError::new("window", "The sticky note window is not available."))?;

    let pinned = sticky_pinned(app);
    let _ = window.unmaximize();
    let _ = window.set_size(tauri::PhysicalSize::new(350, 430));
    window.show()?;
    let _ = window.set_always_on_top(pinned);

    // Restore the last position when it is still fully visible on a monitor;
    // otherwise start in the top-right corner of the monitor showing Growlog.
    let size = window.inner_size()?;
    let monitors = window.available_monitors().unwrap_or_default();
    let saved = sticky_saved_position(app)
        .filter(|(x, y)| *x != 0 || *y != 0)
        .filter(|(x, y)| {
            monitors.iter().any(|monitor| {
                let area = monitor.work_area();
                *x >= area.position.x
                    && *y >= area.position.y
                    && *x + size.width as i32 <= area.position.x + area.size.width as i32
                    && *y + size.height as i32 <= area.position.y + area.size.height as i32
            })
        });

    let monitor = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());

    let position = saved.or_else(|| {
        monitor.map(|monitor| {
            let area = monitor.work_area();
            let margin = 16;
            let area_right = area.position.x + area.size.width as i32;
            let area_bottom = area.position.y + area.size.height as i32;
            let width = size.width as i32;
            let height = size.height as i32;
            (
                (area.position.x + margin).min(area_right - width - margin),
                (area.position.y + 60).min(area_bottom - height - margin),
            )
        })
    });

    if let Some((x, y)) = position {
        window.set_position(PhysicalPosition::new(x, y))?;
        tracing::info!(
            x,
            y,
            width = size.width,
            height = size.height,
            saved = saved.is_some(),
            "sticky note positioned"
        );
    }

    if focus {
        window.set_focus()?;
    }
    Ok(())
}

#[cfg(desktop)]
fn is_note_window_label(label: &str) -> bool {
    label == "main" || label.starts_with("window-")
}

/// Open a note in exactly one Growlog surface.
///
/// OS file associations and the single-instance callback used to broadcast
/// `growlog:open-note`, which every app window listens for — opening one file
/// navigated every window to the same note. Prefer the window the user is
/// currently working in, then the main window, and deliver the event only to
/// that label.
#[cfg(desktop)]
pub fn open_note_in_window(app: &tauri::AppHandle, note_id: &str) -> Result<(), AppError> {
    let windows = app.webview_windows();
    let focused = windows
        .iter()
        .find(|(label, window)| is_note_window_label(label) && window.is_focused().unwrap_or(false))
        .map(|(label, _)| label.clone());

    let label = focused
        .or_else(|| windows.contains_key("main").then(|| "main".to_string()))
        .or_else(|| {
            windows
                .keys()
                .find(|label| label.starts_with("window-"))
                .cloned()
        })
        .ok_or_else(|| AppError::new("window", "No Growlog window is available."))?;

    let window = app
        .get_webview_window(&label)
        .ok_or_else(|| AppError::new("window", "The target Growlog window is unavailable."))?;

    window.show()?;
    window.unminimize()?;
    window.set_focus()?;
    app.emit_to(
        tauri::EventTarget::webview_window(label.clone()),
        "growlog:open-note",
        note_id.to_string(),
    )
    .map_err(|error| AppError::new("event", error.to_string()))?;
    Ok(())
}

#[cfg(desktop)]
pub fn show_main_window(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::new("window", "The main window is not available."))?;
    window.show()?;
    window.unminimize()?;
    window.set_focus()?;
    Ok(())
}

#[cfg(mobile)]
pub fn show_main_window(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::new("window", "The main window is not available."))?;
    window.show()?;
    window.set_focus()?;
    Ok(())
}

#[cfg(mobile)]
pub fn show_capture_window(_app: &tauri::AppHandle) -> Result<(), AppError> {
    Err(AppError::new(
        "unsupported",
        "Quick-note windows are desktop-only. Use Vault on Android.",
    ))
}

#[cfg(mobile)]
pub fn show_sticky_window(_app: &tauri::AppHandle, _focus: bool) -> Result<(), AppError> {
    Err(AppError::new(
        "unsupported",
        "Sticky notes are desktop-only.",
    ))
}

#[cfg(mobile)]
#[tauri::command]
pub fn open_app_window(_app: tauri::AppHandle, _route: Option<String>) -> Result<(), AppError> {
    Err(AppError::new(
        "unsupported",
        "Multiple windows are desktop-only.",
    ))
}

#[cfg(mobile)]
#[tauri::command]
pub fn hide_capture(_app: tauri::AppHandle) -> Result<(), AppError> {
    Err(AppError::new(
        "unsupported",
        "The quick-note window is desktop-only.",
    ))
}

#[cfg(mobile)]
#[tauri::command]
pub fn hide_sticky_note(_app: tauri::AppHandle) -> Result<(), AppError> {
    Err(AppError::new(
        "unsupported",
        "The sticky note is desktop-only.",
    ))
}

#[cfg(desktop)]
fn route_window_title(route: &Option<String>) -> String {
    let page = route
        .as_deref()
        .and_then(|value| value.strip_prefix("#/"))
        .and_then(|value| {
            value
                .split(|character| character == '?' || character == '/')
                .next()
        })
        .unwrap_or_default();
    let label = match page {
        "today" => "Today",
        "calendar" => "Calendar",
        "activity" => "Activity",
        "vault" => "Vault",
        "scopes" => "Scopes",
        "recurring" => "Recurring",
        "settings" => "Settings",
        _ => return "Growlog".to_string(),
    };
    format!("{label} — Growlog")
}

/// Opens another full Growlog window. All windows share the same backend and
/// database; each one is an independent app surface.
#[cfg(desktop)]
pub fn create_app_window(app: &tauri::AppHandle, route: Option<String>) -> Result<(), AppError> {
    let route = match route {
        Some(route) if route.starts_with("#/") && route.len() <= 2048 => Some(route),
        Some(_) => return Err(AppError::new("validation", "Invalid Growlog route.")),
        None => None,
    };
    let title = route_window_title(&route);

    let mut index = 2;
    let label = loop {
        let candidate = format!("window-{index}");
        if app.get_webview_window(&candidate).is_none() {
            break candidate;
        }
        index += 1;
    };

    let existing = app
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("window-"))
        .count();
    let offset = (existing % 6) as f64 * 24.0;
    let url = match route {
        Some(route) => format!("index.html{route}"),
        None => "index.html".to_string(),
    };
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title(title)
        .inner_size(1280.0, 820.0)
        .min_inner_size(420.0, 360.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .visible(true);

    if let Some(monitor) = app.primary_monitor().ok().flatten() {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let width = 1280.0 * scale;
        let height = 820.0 * scale;
        let margin = 16.0 * scale;
        let base_x = area.position.x as f64 + (area.size.width as f64 - width) / 2.0;
        let base_y = area.position.y as f64 + (area.size.height as f64 - height) / 2.0;
        let max_x = area.position.x as f64 + area.size.width as f64 - width - margin;
        let max_y = area.position.y as f64 + area.size.height as f64 - height - margin;
        let x = (base_x + offset * scale)
            .max(area.position.x as f64 + margin)
            .min(max_x);
        let y = (base_y + offset * scale)
            .max(area.position.y as f64 + margin)
            .min(max_y);
        builder = builder.position(x / scale, y / scale);
    }

    let window = builder.build()?;
    window.set_focus()?;
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
pub fn open_app_window(app: tauri::AppHandle, route: Option<String>) -> Result<(), AppError> {
    create_app_window(&app, route)
}

#[tauri::command]
pub fn show_capture(app: tauri::AppHandle) -> Result<(), AppError> {
    show_capture_window(&app)
}

#[tauri::command]
pub fn show_spotlight(app: tauri::AppHandle) -> Result<(), AppError> {
    show_spotlight_window(&app)
}

#[tauri::command]
pub fn hide_spotlight(app: tauri::AppHandle) -> Result<(), AppError> {
    hide_spotlight_window(&app)
}

#[cfg(desktop)]
#[tauri::command]
pub fn hide_capture(app: tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("capture")
        .ok_or_else(|| AppError::new("window", "The quick note window is not available."))?;
    window.hide()?;
    Ok(())
}

#[tauri::command]
pub fn show_main(app: tauri::AppHandle) -> Result<(), AppError> {
    show_main_window(&app)
}

#[cfg(desktop)]
#[tauri::command]
pub fn hide_sticky_note(app: tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("sticky")
        .ok_or_else(|| AppError::new("window", "The sticky note window is not available."))?;
    save_sticky_state(&app);
    window.hide()?;
    Ok(())
}

#[tauri::command]
pub fn get_sticky_pinned(app: tauri::AppHandle) -> Result<bool, AppError> {
    Ok(sticky_pinned(&app))
}

#[cfg(desktop)]
fn apply_sticky_pinned(app: &tauri::AppHandle, pinned: bool) -> Result<bool, AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    {
        let connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        settings_repo::set(&connection, "sticky_pinned", if pinned { "1" } else { "0" })?;
    }

    let window = app
        .get_webview_window("sticky")
        .ok_or_else(|| AppError::new("window", "The sticky note window is not available."))?;
    window.set_always_on_top(pinned)?;
    set_sticky_kwin_pinned(pinned);
    Ok(pinned)
}

#[cfg(desktop)]
#[tauri::command]
pub fn set_sticky_pinned(app: tauri::AppHandle, pinned: bool) -> Result<bool, AppError> {
    apply_sticky_pinned(&app, pinned)
}

/// Toggle the sticky note's always-on-top state. Used by the global
/// Ctrl+Alt+S shortcut so the shortcut works even when Growlog is not focused.
#[cfg(desktop)]
pub fn toggle_sticky_topmost(app: &tauri::AppHandle) -> Result<bool, AppError> {
    let next = apply_sticky_pinned(app, !sticky_pinned(app))?;
    let _ = app.emit("growlog:sticky-pinned", next);

    if next {
        let hidden = app
            .get_webview_window("sticky")
            .and_then(|window| window.is_visible().ok())
            .map(|visible| !visible)
            .unwrap_or(false);
        if hidden {
            show_sticky_window(app, false)?;
        }
    }
    Ok(next)
}

#[cfg(mobile)]
#[tauri::command]
pub fn set_sticky_pinned(app: tauri::AppHandle, pinned: bool) -> Result<bool, AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    settings_repo::set(&connection, "sticky_pinned", if pinned { "1" } else { "0" })?;
    Ok(pinned)
}
