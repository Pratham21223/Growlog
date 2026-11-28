#[cfg(any(target_os = "linux", target_os = "macos"))]
use std::fs;
#[cfg(any(target_os = "linux", target_os = "macos"))]
use std::path::PathBuf;

use crate::error::AppError;

#[cfg(target_os = "linux")]
fn autostart_file() -> Option<PathBuf> {
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))?;
    Some(config.join("autostart").join("growlog.desktop"))
}

#[cfg(target_os = "linux")]
fn is_enabled_impl() -> bool {
    autostart_file().is_some_and(|path| path.is_file())
}

#[cfg(target_os = "linux")]
fn set_enabled_impl(enabled: bool) -> Result<bool, AppError> {
    let path = autostart_file()
        .ok_or_else(|| AppError::new("unsupported", "Cannot resolve the autostart folder."))?;
    if !enabled {
        if path.exists() {
            fs::remove_file(&path)
                .map_err(|error| AppError::io("Cannot disable autostart", error))?;
        }
        return Ok(false);
    }

    let executable = std::env::current_exe()
        .map_err(|error| AppError::io("Cannot resolve the Growlog executable", error))?;
    let parent = path
        .parent()
        .ok_or_else(|| AppError::new("paths", "Invalid autostart path."))?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::io("Cannot create the autostart directory", error))?;
    let desktop = format!(
        "[Desktop Entry]\nType=Application\nName=Growlog\nComment=Local-first daily tasks and Markdown notes\nExec=\"{}\" --hidden\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
        executable.display()
    );
    fs::write(&path, desktop)
        .map_err(|error| AppError::io("Cannot write the autostart entry", error))?;
    Ok(true)
}

#[cfg(windows)]
fn is_enabled_impl() -> bool {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .and_then(|key| key.get_value::<String, _>("Growlog"))
        .is_ok()
}

#[cfg(windows)]
fn set_enabled_impl(enabled: bool) -> Result<bool, AppError> {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .map_err(|error| AppError::io("Cannot open the Windows startup registry key", error))?;
    if enabled {
        let executable = std::env::current_exe()
            .map_err(|error| AppError::io("Cannot resolve the Growlog executable", error))?;
        let command = format!("\"{}\" --hidden", executable.display());
        key.set_value("Growlog", &command)
            .map_err(|error| AppError::io("Cannot enable autostart", error))?;
    } else {
        let _ = key.delete_value("Growlog");
    }
    Ok(enabled)
}

#[cfg(target_os = "macos")]
fn launch_agent_path() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|home| {
        PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join("dev.growlog.plist")
    })
}

#[cfg(target_os = "macos")]
fn is_enabled_impl() -> bool {
    launch_agent_path().is_some_and(|path| path.is_file())
}

#[cfg(target_os = "macos")]
fn set_enabled_impl(enabled: bool) -> Result<bool, AppError> {
    let path = launch_agent_path()
        .ok_or_else(|| AppError::new("unsupported", "Cannot resolve the LaunchAgents folder."))?;
    if !enabled {
        if path.exists() {
            fs::remove_file(&path)
                .map_err(|error| AppError::io("Cannot disable autostart", error))?;
        }
        return Ok(false);
    }

    let executable = std::env::current_exe()
        .map_err(|error| AppError::io("Cannot resolve the Growlog executable", error))?;
    let parent = path
        .parent()
        .ok_or_else(|| AppError::new("paths", "Invalid autostart path."))?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::io("Cannot create the LaunchAgents folder", error))?;
    let executable = executable.display().to_string();
    let executable = executable
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.growlog</string>
  <key>ProgramArguments</key>
  <array>
    <string>{executable}</string>
    <string>--hidden</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
"#
    );
    fs::write(&path, plist)
        .map_err(|error| AppError::io("Cannot write the autostart entry", error))?;
    Ok(true)
}

#[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
fn is_enabled_impl() -> bool {
    false
}

#[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
fn set_enabled_impl(_enabled: bool) -> Result<bool, AppError> {
    Err(AppError::new(
        "unsupported",
        "Autostart is not implemented on this platform.",
    ))
}

pub fn is_autostart_enabled() -> bool {
    is_enabled_impl()
}

#[tauri::command]
pub fn get_autostart() -> bool {
    is_enabled_impl()
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<bool, AppError> {
    set_enabled_impl(enabled)
}
