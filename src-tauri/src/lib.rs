mod commands;
mod db;
mod domain;
mod error;
mod integrations;
mod paths;
mod services;
mod state;
mod sync;
mod time;
mod vault;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};

#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};
use tracing_subscriber::EnvFilter;

use crate::db::repositories::settings as settings_repo;
use crate::state::{AppState, ShortcutStatus};

static TRAY_READY: AtomicBool = AtomicBool::new(false);

#[cfg(desktop)]
fn show_main(app: &tauri::AppHandle) {
    if let Err(error) = commands::windows::show_main_window(app) {
        tracing::warn!("could not show main window: {error}");
    }
}

#[cfg(desktop)]
fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Open Growlog", true, None::<&str>)?;
    let new_window = MenuItem::with_id(app, "new", "New window", true, None::<&str>)?;
    let sticky = MenuItem::with_id(app, "sticky", "Show sticky note", true, None::<&str>)?;
    let quick = MenuItem::with_id(app, "quick", "Quick note", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Growlog", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &new_window, &sticky, &quick, &quit])?;

    let mut builder = TrayIconBuilder::with_id("growlog")
        .menu(&menu)
        .tooltip("Growlog · track what you do")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "new" => {
                if let Err(error) = commands::windows::open_app_window(app.clone()) {
                    tracing::warn!("tray new window failed: {error}");
                }
            }
            "sticky" => {
                if let Err(error) = commands::windows::show_sticky_window(app, true) {
                    tracing::warn!("tray sticky note failed: {error}");
                }
            }
            "quick" => {
                if let Err(error) = commands::windows::show_capture_window(app) {
                    tracing::warn!("tray quick note failed: {error}");
                }
            }
            "quit" => {
                commands::windows::save_sticky_state(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    TRAY_READY.store(true, Ordering::Relaxed);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let filter =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("growlog=debug,info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .compact()
        .try_init();

    let startup_paths: Vec<PathBuf> = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .filter(|path| {
            matches!(
                path.extension()
                    .and_then(|value| value.to_str())
                    .map(|value| value.to_ascii_lowercase())
                    .as_deref(),
                Some("md" | "markdown")
            )
        })
        .collect();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());

    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_single_instance::Builder::new()
            // Keep development and packaged instances independent so both can
            // run side by side without stealing each other's D-Bus name.
            .dbus_id(if cfg!(debug_assertions) {
                "dev.growlog.dev.debug"
            } else {
                "dev.growlog"
            })
            .callback(|app, args, cwd| {
                let mut paths = Vec::new();
                for arg in args {
                    let path = PathBuf::from(arg);
                    let path = if path.is_absolute() {
                        path
                    } else {
                        PathBuf::from(&cwd).join(path)
                    };
                    if path
                        .extension()
                        .and_then(|value| value.to_str())
                        .is_some_and(|ext| {
                            matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown")
                        })
                    {
                        paths.push(path);
                    }
                }
                if paths.is_empty() {
                    if let Err(error) = commands::windows::show_main_window(app) {
                        tracing::warn!("could not show main window: {error}");
                    }
                } else {
                    commands::open::queue_open_paths(app, &paths);
                }
            })
            .build(),
    );

    #[cfg(all(desktop, not(target_os = "linux")))]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    // On Linux the shortcut plugin can only reach X11. Register it when an X11
    // display is available (native X11 or XWayland) so it can serve as a
    // fallback when the desktop does not implement the GlobalShortcuts portal.
    #[cfg(all(desktop, target_os = "linux"))]
    let builder = if integrations::shortcut::plugin_available() {
        builder.plugin(tauri_plugin_global_shortcut::Builder::new().build())
    } else {
        builder
    };

    builder
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                match window.label() {
                    "main" if TRAY_READY.load(Ordering::Relaxed) => {
                        api.prevent_close();
                        if let Err(error) = window.hide() {
                            tracing::warn!("could not hide main window: {error}");
                        }
                    }
                    "main" => window.app_handle().exit(0),
                    "capture" => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    "sticky" => {
                        api.prevent_close();
                        commands::windows::save_sticky_state(window.app_handle());
                        let _ = window.hide();
                    }
                    "spotlight" => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    _ => {}
                }
            }
        })
        .setup(move |app| {
            let paths = paths::AppPaths::discover(app.handle())?;
            match services::backup::apply_pending_restore(&paths.app_data_dir) {
                Ok(Some(message)) => tracing::info!("{message}"),
                Ok(None) => {}
                Err(error) => tracing::error!("pending restore failed: {error}"),
            }
            tracing::info!(
                db = %paths.db_path.display(),
                vault = %paths.vault_path.display(),
                "starting Growlog"
            );

            let mut connection = db::open(&paths.db_path)?;
            let version = db::schema_version(&connection)?;
            tracing::info!(schema_version = version, "database ready");

            let today = time::today_local();
            if let Err(error) = services::recurrence::ensure_all(&mut connection, &today) {
                tracing::warn!("recurrence generation failed: {error}");
            } else {
                tracing::info!("recurring occurrences refreshed through {today}");
            }

            let stored_vault = settings_repo::get(&connection, "vault_path")?
                .map(PathBuf::from)
                .filter(|path| path.is_absolute());
            let vault_path = match stored_vault {
                Some(path) if services::scopes::ensure_vault_dirs(&path).is_ok() => path,
                Some(path) => {
                    tracing::warn!(
                        vault = %path.display(),
                        "stored vault path is not usable; falling back to the default"
                    );
                    services::scopes::ensure_vault_dirs(&paths.vault_path)?;
                    paths.vault_path.clone()
                }
                None => {
                    services::scopes::ensure_vault_dirs(&paths.vault_path)?;
                    paths.vault_path.clone()
                }
            };
            tracing::info!(vault = %vault_path.display(), "vault ready");
            if let Err(error) = sync::store::backfill(&mut connection) {
                tracing::warn!("sync change-log backfill failed: {error}");
            }
            if let Err(error) = sync::store::device_id(&connection) {
                tracing::warn!("sync device id initialization failed: {error}");
            }

            let sync_controller = Arc::new(sync::SyncController::new(cfg!(mobile)));
            app.manage(AppState {
                db: Mutex::new(connection),
                paths,
                vault_path: RwLock::new(vault_path),
                shortcut: Mutex::new(ShortcutStatus::default()),
                sync: sync_controller,
                pending_open_note: Mutex::new(None),
            });

            #[cfg(desktop)]
            {
                commands::windows::ensure_sticky_kwin_rule(app.handle());

                let tray_ready = match setup_tray(app.handle()) {
                    Ok(()) => true,
                    Err(error) => {
                        tracing::warn!("system tray unavailable: {error}");
                        false
                    }
                };

                // The main window starts hidden. Growlog launches as a desktop
                // sticky note; users open the full app from the tray, hotkey, or
                // the sticky note itself.
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.hide();
                }
                if let Err(error) = commands::windows::show_sticky_window(app.handle(), false) {
                    tracing::warn!("could not show sticky note on startup: {error}");
                    if let Some(main) = app.get_webview_window("main") {
                        let _ = main.show();
                        let _ = main.set_focus();
                    }
                } else if !tray_ready {
                    // Without a tray the sticky note has no quit or restore path;
                    // keep the main window reachable.
                    if let Some(main) = app.get_webview_window("main") {
                        let _ = main.show();
                    }
                }
            }

            #[cfg(mobile)]
            {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                }
            }

            #[cfg(desktop)]
            integrations::shortcut::start(app.handle().clone());
            sync::start(app.handle());
            commands::open::queue_open_paths(app.handle(), &startup_paths);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::health::health_check,
            commands::spotlight::search_system_apps,
            commands::spotlight::open_system_app,
            commands::spotlight::open_main_route,
            commands::windows::show_spotlight,
            commands::windows::hide_spotlight,
            commands::sync::get_sync_status,
            commands::sync::set_lan_sync_enabled,
            commands::sync::sync_now,
            commands::sync::list_sync_conflicts,
            commands::sync::clear_sync_conflicts,
            commands::open::take_pending_open_note,
            commands::open::import_markdown_folder,
            commands::open::import_markdown_zip_scope,
            commands::open::import_markdown_zip,
            commands::windows::show_capture,
            commands::windows::hide_capture,
            commands::windows::show_main,
            commands::windows::open_app_window,
            commands::windows::hide_sticky_note,
            commands::windows::get_sticky_pinned,
            commands::windows::set_sticky_pinned,
            commands::scopes::list_scopes,
            commands::scopes::export_scope_zip,
            commands::scopes::create_scope,
            commands::scopes::update_scope,
            commands::scopes::delete_scope,
            commands::settings::get_settings,
            commands::settings::set_setting,
            commands::settings::set_vault_path,
            commands::tasks::get_today,
            commands::tasks::list_tasks_for_date,
            commands::tasks::search_tasks,
            commands::tasks::list_tasks_range,
            commands::tasks::get_calendar_range,
            commands::tasks::create_task,
            commands::tasks::update_task,
            commands::tasks::set_task_completed,
            commands::tasks::delete_task,
            commands::tasks::reorder_tasks,
            commands::activity::get_activity,
            commands::activity::get_activity_day,
            commands::recurrence::list_recurrence_rules,
            commands::recurrence::create_recurrence_rule,
            commands::recurrence::update_recurrence_rule,
            commands::recurrence::pause_recurrence_rule,
            commands::recurrence::resume_recurrence_rule,
            commands::recurrence::stop_recurrence_rule,
            commands::recurrence::refresh_schedule,
            commands::capture::capture_note,
            commands::notes::list_recent_notes,
            commands::notes::list_notes_created_on,
            commands::notes::list_notes_touched_on,
            commands::notes::download_note_markdown,
            commands::notes::list_note_scopes,
            commands::notes::list_notes,
            commands::notes::create_note,
            commands::notes::read_note,
            commands::notes::save_note,
            commands::notes::move_note,
            commands::notes::set_note_pinned,
            commands::notes::archive_note,
            commands::notes::delete_note,
            commands::notes::reconcile_vault,
            commands::notes::save_attachment,
            commands::notes::read_note_image,
            commands::backup::create_backup,
            commands::backup::list_backups,
            commands::backup::restore_backup,
            commands::backup::delete_backup,
            commands::backup::restart_app,
            commands::autostart::get_autostart,
            commands::autostart::set_autostart,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Growlog");
}
