use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::error::AppError;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemApp {
    pub id: String,
    pub name: String,
    pub description: String,
    pub desktop_path: String,
}

#[cfg(target_os = "linux")]
fn application_directories() -> Vec<PathBuf> {
    let mut directories = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        directories.push(PathBuf::from(home).join(".local/share/applications"));
    }
    if let Some(data_dirs) = std::env::var_os("XDG_DATA_DIRS") {
        for directory in data_dirs.to_string_lossy().split(':') {
            if !directory.is_empty() {
                directories.push(PathBuf::from(directory).join("applications"));
            }
        }
    }
    directories.push(PathBuf::from("/usr/local/share/applications"));
    directories.push(PathBuf::from("/usr/share/applications"));
    directories.sort();
    directories.dedup();
    directories
}

#[cfg(target_os = "linux")]
fn parse_desktop_entry(path: &Path) -> Option<SystemApp> {
    let content = std::fs::read_to_string(path).ok()?;
    let mut in_desktop_entry = false;
    let mut name = String::new();
    let mut description = String::new();
    let mut keywords = String::new();
    let mut entry_type = String::new();
    let mut hidden = false;
    for line in content.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_desktop_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_desktop_entry {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        match key.trim() {
            "Name" if name.is_empty() => name = value.trim().to_string(),
            "Comment" if description.is_empty() => description = value.trim().to_string(),
            "Keywords" if keywords.is_empty() => keywords = value.trim().to_string(),
            "Type" => entry_type = value.trim().to_string(),
            "NoDisplay" | "Hidden" => {
                hidden = value.trim().eq_ignore_ascii_case("true");
            }
            _ => {}
        }
    }
    if hidden || entry_type != "Application" || name.is_empty() {
        return None;
    }
    Some(SystemApp {
        id: path.display().to_string(),
        name,
        description: if keywords.is_empty() {
            description
        } else {
            format!("{description} {keywords}").trim().to_string()
        },
        desktop_path: path.display().to_string(),
    })
}

#[cfg(target_os = "linux")]
fn search_system_apps_impl(query: Option<String>, limit: Option<usize>) -> Vec<SystemApp> {
    let needle = query.unwrap_or_default().trim().to_lowercase();
    let mut apps = Vec::new();
    for directory in application_directories() {
        if !directory.is_dir() {
            continue;
        }
        for entry in walkdir::WalkDir::new(&directory)
            .max_depth(3)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file()
                || entry.path().extension().and_then(|value| value.to_str()) != Some("desktop")
            {
                continue;
            }
            if let Some(app) = parse_desktop_entry(entry.path()) {
                apps.push(app);
            }
        }
    }
    apps.sort_by(|left, right| left.name.to_lowercase().cmp(&right.name.to_lowercase()));
    apps.dedup_by(|left, right| left.name.eq_ignore_ascii_case(&right.name));
    if !needle.is_empty() {
        apps.retain(|app| {
            app.name.to_lowercase().contains(&needle)
                || app.description.to_lowercase().contains(&needle)
        });
    }
    apps.truncate(limit.unwrap_or(8).clamp(1, 20));
    apps
}

#[cfg(not(target_os = "linux"))]
fn search_system_apps_impl(_query: Option<String>, _limit: Option<usize>) -> Vec<SystemApp> {
    Vec::new()
}

#[tauri::command]
pub fn search_system_apps(
    query: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<SystemApp>, AppError> {
    Ok(search_system_apps_impl(query, limit))
}

#[tauri::command]
pub fn open_system_app(desktop_path: String) -> Result<(), AppError> {
    #[cfg(target_os = "linux")]
    {
        let path = PathBuf::from(&desktop_path);
        if path.extension().and_then(|value| value.to_str()) != Some("desktop") || !path.is_file() {
            return Err(AppError::new(
                "validation",
                "That application launcher could not be found.",
            ));
        }
        let status = std::process::Command::new("gio")
            .arg("launch")
            .arg(&path)
            .status()
            .map_err(|error| AppError::new("open", error.to_string()))?;
        if !status.success() {
            return Err(AppError::new(
                "open",
                "The application could not be launched.",
            ));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = desktop_path;
        Err(AppError::new(
            "unsupported",
            "System app search is currently available on Linux.",
        ))
    }
}

#[tauri::command]
pub fn open_main_route(app: AppHandle, route: String) -> Result<(), AppError> {
    if !route.starts_with("#/") || route.len() > 2048 {
        return Err(AppError::new("validation", "Invalid Growlog route."));
    }
    crate::commands::windows::show_main_window(&app)?;
    app.emit("growlog:navigate", route)
        .map_err(|error| AppError::new("event", error.to_string()))?;
    Ok(())
}
