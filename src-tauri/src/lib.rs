mod commands;
mod db;
mod domain;
mod error;
mod integrations;
mod paths;
mod services;
mod state;
mod time;
mod vault;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, RwLock};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};
use tracing_subscriber::EnvFilter;

use crate::db::repositories::settings as settings_repo;
use crate::state::{AppState, ShortcutStatus};

static TRAY_READY: AtomicBool = AtomicBool::new(false);

fn show_main(app: &tauri::AppHandle) {
    if let Err(error) = commands::windows::show_main_window(app) {
        tracing::warn!("could not show main window: {error}");
    }
}

fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Open Growlog", true, None::<&str>)?;
    let quick = MenuItem::with_id(app, "quick", "Quick note", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Growlog", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quick, &quit])?;

    let mut builder = TrayIconBuilder::with_id("growlog")
        .menu(&menu)
        .tooltip("Growlog · track what you do")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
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

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Err(error) = commands::windows::show_main_window(app) {
                tracing::warn!("could not show main window: {error}");
            }
        }))
        .plugin(tauri_plugin_opener::init());

    #[cfg(not(target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    // On Linux the shortcut plugin can only reach X11. Register it when an X11
    // display is available (native X11 or XWayland) so it can serve as a
    // fallback when the desktop does not implement the GlobalShortcuts portal.
    #[cfg(target_os = "linux")]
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
                        if let Err(error) =
                            commands::windows::collapse_to_sticky(window.app_handle())
                        {
                            tracing::warn!("could not collapse to sticky note: {error}");
                            let _ = window.hide();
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
                    _ => {}
                }
            }

            if let WindowEvent::Resized(_) = event
                && window.label() == "main"
                && window.is_visible().unwrap_or(false)
                && window.is_minimized().unwrap_or(false)
                && TRAY_READY.load(Ordering::Relaxed)
                && let Err(error) = commands::windows::collapse_to_sticky(window.app_handle())
            {
                tracing::warn!("could not collapse minimized window to sticky note: {error}");
            }
        })
        .setup(|app| {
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
            if let Err(error) = services::notes::reconcile_vault(&connection, &vault_path) {
                tracing::warn!("vault reconciliation failed: {error}");
            }

            app.manage(AppState {
                db: Mutex::new(connection),
                paths,
                vault_path: RwLock::new(vault_path),
                shortcut: Mutex::new(ShortcutStatus::default()),
            });

            commands::windows::ensure_sticky_kwin_rule(app.handle());

            if let Err(error) = setup_tray(app.handle()) {
                tracing::warn!("system tray unavailable: {error}");
            }

            if std::env::args().any(|argument| argument == "--hidden")
                && let Some(window) = app.get_webview_window("main")
            {
                if TRAY_READY.load(Ordering::Relaxed) {
                    let _ = window.hide();
                } else {
                    // Without a tray icon a hidden window would be unreachable.
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }

            integrations::shortcut::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::health::health_check,
            commands::windows::show_capture,
            commands::windows::hide_capture,
            commands::windows::show_main,
            commands::windows::collapse_to_sticky_note,
            commands::windows::hide_sticky_note,
            commands::windows::get_sticky_pinned,
            commands::windows::set_sticky_pinned,
            commands::scopes::list_scopes,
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
            commands::learning::get_learning_note,
            commands::learning::save_learning_note,
            commands::recurrence::list_recurrence_rules,
            commands::recurrence::create_recurrence_rule,
            commands::recurrence::update_recurrence_rule,
            commands::recurrence::pause_recurrence_rule,
            commands::recurrence::resume_recurrence_rule,
            commands::recurrence::stop_recurrence_rule,
            commands::recurrence::refresh_schedule,
            commands::capture::capture_note,
            commands::notes::list_recent_notes,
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
