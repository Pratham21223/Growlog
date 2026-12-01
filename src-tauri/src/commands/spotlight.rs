use serde::Serialize;
use tauri::AppHandle;
#[cfg(mobile)]
use tauri::Emitter;

use crate::error::AppError;

#[cfg(target_os = "linux")]
use std::collections::HashMap;
#[cfg(target_os = "linux")]
use std::path::{Path, PathBuf};
#[cfg(target_os = "linux")]
use std::sync::{Mutex, OnceLock};

#[cfg(target_os = "linux")]
use base64::{Engine as _, engine::general_purpose::STANDARD};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemApp {
    pub id: String,
    pub name: String,
    pub description: String,
    pub desktop_path: String,
    pub icon: Option<String>,
    pub categories: String,
}

#[cfg(target_os = "linux")]
#[derive(Debug, Clone)]
struct RawApp {
    id: String,
    name: String,
    description: String,
    desktop_path: String,
    icon_name: String,
    categories: String,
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
fn parse_desktop_entry(path: &Path) -> Option<RawApp> {
    let content = std::fs::read_to_string(path).ok()?;
    let mut in_desktop_entry = false;
    let mut name = String::new();
    let mut description = String::new();
    let mut keywords = String::new();
    let mut entry_type = String::new();
    let mut icon_name = String::new();
    let mut categories = String::new();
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
        let key = key.trim();
        let value = value.trim();
        match key {
            "Name" if name.is_empty() => name = value.to_string(),
            "Comment" if description.is_empty() => description = value.to_string(),
            "Keywords" if keywords.is_empty() => keywords = value.to_string(),
            "Type" => entry_type = value.to_string(),
            "Icon" if icon_name.is_empty() => icon_name = value.to_string(),
            "Categories" if categories.is_empty() => categories = value.to_string(),
            "NoDisplay" | "Hidden" => {
                hidden = value.eq_ignore_ascii_case("true");
            }
            _ => {}
        }
    }
    if hidden || entry_type != "Application" || name.is_empty() {
        return None;
    }
    Some(RawApp {
        id: path.display().to_string(),
        name,
        description: if keywords.is_empty() {
            description
        } else {
            format!("{description} {keywords}").trim().to_string()
        },
        desktop_path: path.display().to_string(),
        icon_name,
        categories,
    })
}

#[cfg(target_os = "linux")]
fn icon_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        let home = PathBuf::from(home);
        roots.push(home.join(".local/share/icons"));
        roots.push(home.join(".icons"));
    }
    if let Some(data_dirs) = std::env::var_os("XDG_DATA_DIRS") {
        for directory in data_dirs.to_string_lossy().split(':') {
            if !directory.is_empty() {
                roots.push(PathBuf::from(directory).join("icons"));
            }
        }
    }
    roots.push(PathBuf::from("/usr/local/share/icons"));
    roots.push(PathBuf::from("/usr/share/icons"));
    roots.push(PathBuf::from("/usr/share/pixmaps"));
    roots.sort();
    roots.dedup();
    roots
}

#[cfg(target_os = "linux")]
fn icon_path_score(path: &Path) -> u32 {
    let text = path.to_string_lossy().to_ascii_lowercase();
    let mut score = 0u32;

    if text.contains("/apps/") || text.contains("/applications/") {
        score += 10_000;
    } else if text.contains("/actions/") || text.contains("/categories/") {
        score += 5_000;
    } else if text.contains("/devices/") {
        score += 4_000;
    } else {
        score += 1_000;
    }

    for (theme, points) in [
        ("/hicolor/", 3_000),
        ("/adwaita/", 2_900),
        ("/breeze/", 2_800),
        ("/breeze-dark/", 2_700),
        ("/papirus/", 2_600),
        ("/yaru/", 2_500),
        ("/elementary/", 2_400),
    ] {
        if text.contains(theme) {
            score += points;
            break;
        }
    }

    for component in path.components() {
        let name = component.as_os_str().to_string_lossy().to_ascii_lowercase();
        if name == "scalable" {
            score += 1_500;
            break;
        }
        if let Some((width, _)) = name.split_once('x') {
            if let Ok(value) = width.parse::<u32>() {
                score += value.min(1_024);
                break;
            }
        } else if let Ok(value) = name.parse::<u32>() {
            score += value.min(1_024);
            break;
        }
    }

    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("svg") => score += 500,
        Some("png") => score += 400,
        Some("webp") => score += 300,
        Some("ico") => score += 200,
        _ => {}
    }

    score
}

#[cfg(target_os = "linux")]
fn icon_index() -> &'static HashMap<String, PathBuf> {
    static INDEX: OnceLock<HashMap<String, PathBuf>> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut index: HashMap<String, (u32, PathBuf)> = HashMap::new();
        for root in icon_roots() {
            if !root.is_dir() {
                continue;
            }
            for entry in walkdir::WalkDir::new(&root)
                .max_depth(6)
                .follow_links(false)
                .into_iter()
                .filter_map(Result::ok)
            {
                if !entry.path().is_file() {
                    continue;
                }
                let extension = entry
                    .path()
                    .extension()
                    .and_then(|value| value.to_str())
                    .map(str::to_ascii_lowercase);
                if !matches!(extension.as_deref(), Some("png" | "svg" | "webp" | "ico")) {
                    continue;
                }
                let Some(stem) = entry.path().file_stem().and_then(|value| value.to_str()) else {
                    continue;
                };
                let score = icon_path_score(entry.path());
                let replace = index
                    .get(stem)
                    .map(|(current, _)| score > *current)
                    .unwrap_or(true);
                if replace {
                    index.insert(stem.to_string(), (score, entry.path().to_path_buf()));
                }
            }
        }
        index
            .into_iter()
            .map(|(name, (_, path))| (name, path))
            .collect()
    })
}

#[cfg(target_os = "linux")]
fn icon_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("svg") => "image/svg+xml",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        _ => "image/png",
    }
}

#[cfg(target_os = "linux")]
fn icon_data_uri(icon_name: &str) -> Option<String> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(cache) = cache.lock()
        && let Some(value) = cache.get(icon_name)
    {
        return value.clone();
    }

    let resolved = (|| {
        let trimmed = icon_name.trim();
        if trimmed.is_empty() {
            return None;
        }
        let candidate = PathBuf::from(trimmed);
        let path = if candidate.is_absolute() && candidate.is_file() {
            Some(candidate)
        } else {
            let index = icon_index();
            index.get(trimmed).cloned().or_else(|| {
                let stem = candidate.file_stem().and_then(|value| value.to_str())?;
                index.get(stem).cloned()
            })
        }?;
        let metadata = std::fs::metadata(&path).ok()?;
        if metadata.len() == 0 || metadata.len() > 1024 * 1024 {
            return None;
        }
        let bytes = std::fs::read(&path).ok()?;
        Some(format!(
            "data:{};base64,{}",
            icon_mime(&path),
            STANDARD.encode(bytes)
        ))
    })();

    if let Ok(mut cache) = cache.lock() {
        // Icons are stored as base64 data URIs, so keep the cache bounded
        // instead of retaining every icon the user has ever searched for.
        if cache.len() >= 256 {
            cache.clear();
        }
        cache.insert(icon_name.to_string(), resolved.clone());
    }
    resolved
}

#[cfg(target_os = "linux")]
fn load_system_apps() -> Vec<RawApp> {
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
    apps
}

/// Parsed launchers change only when software is installed, so keep them in
/// memory instead of walking every applications directory on each keystroke.
/// A periodic refresh still picks up newly installed apps without a restart.
#[cfg(target_os = "linux")]
fn with_system_apps<R>(f: impl FnOnce(&[RawApp]) -> R) -> R {
    static CACHE: OnceLock<Mutex<(std::time::Instant, Vec<RawApp>)>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new((std::time::Instant::now(), load_system_apps())));
    let mut guard = cache
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.0.elapsed() >= std::time::Duration::from_secs(300) {
        *guard = (std::time::Instant::now(), load_system_apps());
    }
    f(&guard.1)
}

#[cfg(target_os = "linux")]
fn search_system_apps_impl(query: Option<String>, limit: Option<usize>) -> Vec<SystemApp> {
    let needle = query.unwrap_or_default().trim().to_lowercase();
    let limit = limit.unwrap_or(8).clamp(1, 20);

    let selected = with_system_apps(|apps| {
        if needle.is_empty() {
            return apps.iter().take(limit).cloned().collect::<Vec<_>>();
        }
        let score = |app: &RawApp| -> u32 {
            let name = app.name.to_lowercase();
            if name == needle {
                1_000
            } else if name.starts_with(&needle) {
                700
            } else if name
                .split_whitespace()
                .any(|word| word.starts_with(&needle))
            {
                500
            } else if name.contains(&needle) {
                300
            } else {
                100
            }
        };
        let mut matches = apps
            .iter()
            .filter(|app| {
                app.name.to_lowercase().contains(&needle)
                    || app.description.to_lowercase().contains(&needle)
            })
            .map(|app| (score(app), app))
            .collect::<Vec<_>>();
        matches.sort_by(|(left_score, left), (right_score, right)| {
            right_score
                .cmp(left_score)
                .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
        });
        matches
            .into_iter()
            .take(limit)
            .map(|(_, app)| app.clone())
            .collect::<Vec<_>>()
    });

    selected
        .into_iter()
        .map(|app| SystemApp {
            icon: icon_data_uri(&app.icon_name),
            id: app.id,
            name: app.name,
            description: app.description,
            desktop_path: app.desktop_path,
            categories: app.categories,
        })
        .collect()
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
    #[cfg(desktop)]
    {
        crate::commands::windows::create_app_window(&app, Some(route))?;
        return Ok(());
    }
    #[cfg(mobile)]
    {
        crate::commands::windows::show_main_window(&app)?;
        app.emit("growlog:navigate", route)
            .map_err(|error| AppError::new("event", error.to_string()))?;
        return Ok(());
    }
}
