#!/usr/bin/env bash
# fix-hotkeys-linux.sh - repair Growlog global shortcuts on Linux.
#
# Global shortcuts need a running Growlog process plus, on Wayland, a desktop
# entry whose filename matches the portal app ID (dev.growlog). The portable
# tarball and many AppImage setups do not install that entry, so the portal
# rejects the shortcut session even though the app itself starts normally.
#
# This script is safe by default: it writes/repairs the user-level desktop
# entry, repairs a stale autostart path, reports portal/KDE state, and starts
# Growlog if it is not already running. It does not kill a running instance
# unless you pass --restart.
#
# Usage:
#   ./scripts/fix-hotkeys-linux.sh [options]
#
# Options:
#   --app PATH           Growlog binary or AppImage (auto-detected by default)
#   --dev                Use the development app ID (dev.growlog.dev)
#   --diagnose           Only inspect; change nothing and do not launch
#   --reset-shortcuts    Remove KDE's saved Growlog bindings so KDE asks again
#   --restart            Quit the running Growlog and start the repaired build
#   --no-launch          Do not start Growlog when it is not running
#   --no-color           Disable colored output
#   -h, --help           Show this help
#
# Exit status: 0 when no fatal problem was found, 1 when Growlog could not be
# located or the repair could not be written.

set -uo pipefail

if [ "$(uname -s)" != "Linux" ]; then
  echo "This script is for Linux. On macOS use fix-hotkeys-macos.sh; on Windows use fix-hotkeys-windows.ps1." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ID="dev.growlog"
APP_PATH=""
MODE="fix"
FORCE_DEV=0
RESET_KDE=0
RESTART=0
LAUNCH=1
USE_COLOR=auto
LOG_FILE=""
CHANGES=0
PROBLEMS=0

usage() {
  sed -n '2,28p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --app)
      [ "$#" -ge 2 ] || { echo "--app needs a path" >&2; exit 2; }
      APP_PATH="$2"
      shift 2
      ;;
    --app=*)
      APP_PATH="${1#--app=}"
      shift
      ;;
    --dev)
      FORCE_DEV=1
      shift
      ;;
    --diagnose)
      MODE="diagnose"
      LAUNCH=0
      shift
      ;;
    --reset-shortcuts)
      RESET_KDE=1
      shift
      ;;
    --restart)
      RESTART=1
      shift
      ;;
    --no-launch)
      LAUNCH=0
      shift
      ;;
    --no-color)
      USE_COLOR=never
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      echo "Run with --help for usage." >&2
      exit 2
      ;;
  esac
done

if [ -t 1 ] && [ "$USE_COLOR" != "never" ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
  C_BLUE=$'\033[34m'
else
  C_RESET=""
  C_BOLD=""
  C_GREEN=""
  C_YELLOW=""
  C_RED=""
  C_BLUE=""
fi

step() { printf '\n%s==>%s %s%s%s\n' "$C_BLUE" "$C_RESET" "$C_BOLD" "$*" "$C_RESET"; }
ok()   { printf '%s[ok]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
info() { printf '[info] %s\n' "$*"; }
warn() { printf '%s[warn]%s %s\n' "$C_YELLOW" "$C_RESET" "$*"; PROBLEMS=$((PROBLEMS + 1)); }
fail() { printf '%s[error]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }
changed() { printf '%s[fixed]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; CHANGES=$((CHANGES + 1)); }

run_quiet() {
  if command -v timeout >/dev/null 2>&1; then
    timeout 8 "$@" >/dev/null 2>&1
  else
    "$@" >/dev/null 2>&1
  fi
}

normalize_path() {
  local candidate="$1"
  [ -n "$candidate" ] || return 1
  [ -e "$candidate" ] || return 1
  if [ -d "$candidate" ]; then
    candidate="$candidate/growlog"
  fi
  [ -f "$candidate" ] || return 1
  (cd "$(dirname "$candidate")" 2>/dev/null && printf '%s/%s\n' "$PWD" "$(basename "$candidate")")
}

appimage_from_pid() {
  local pid="$1" candidate
  if [ -r "/proc/$pid/environ" ]; then
    candidate="$(tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | sed -n 's/^APPIMAGE=//p' | head -n 1)"
    if [ -n "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  fi
  if [ -r "/proc/$pid/cmdline" ]; then
    candidate="$(tr '\0' '\n' < "/proc/$pid/cmdline" 2>/dev/null | head -n 1)"
    case "$candidate" in
      *.AppImage) printf '%s\n' "$candidate"; return 0 ;;
    esac
  fi
  return 1
}

find_app() {
  local pid exe candidate appimage found

  if [ -n "$APP_PATH" ]; then
    candidate="$(normalize_path "$APP_PATH")" || {
      fail "Growlog was not found at: $APP_PATH"
    }
    APP_PATH="$candidate"
    return 0
  fi

  # Prefer the executable of a running instance. For an AppImage, /proc/pid/exe
  # points inside the mount; APPIMAGE points at the file the user actually has.
  for pid in $(current_pids); do
    appimage="$(appimage_from_pid "$pid" || true)"
    if [ -n "$appimage" ] && [ -f "$appimage" ]; then
      APP_PATH="$(normalize_path "$appimage" || true)"
      [ -n "$APP_PATH" ] && return 0
    fi
    exe="$(readlink -f "/proc/$pid/exe" 2>/dev/null || true)"
    if [ -n "$exe" ] && [ -f "$exe" ]; then
      APP_PATH="$exe"
      return 0
    fi
  done

  if command -v growlog >/dev/null 2>&1; then
    APP_PATH="$(normalize_path "$(command -v growlog)" || true)"
    [ -n "$APP_PATH" ] && return 0
  fi

  for candidate in \
    "/usr/bin/growlog" \
    "/usr/local/bin/growlog" \
    "$HOME/.local/bin/growlog" \
    "$HOME/Applications/Growlog.AppImage" \
    "$HOME/Applications/growlog" \
    "$SCRIPT_DIR/../growlog" \
    "$SCRIPT_DIR/../Growlog.AppImage" \
    "$SCRIPT_DIR/../src-tauri/target/release/growlog" \
    "$SCRIPT_DIR/../src-tauri/target/debug/growlog" \
    "./growlog" \
    "./Growlog.AppImage"
  do
    candidate="$(normalize_path "$candidate" || true)"
    if [ -n "$candidate" ]; then
      APP_PATH="$candidate"
      return 0
    fi
  done

  found="$(find "$HOME/Downloads" "$HOME/Applications" "$HOME/Desktop" \
    -maxdepth 4 -type f \( -name 'growlog' -o -name 'Growlog*.AppImage' \) \
    -perm -u+x 2>/dev/null | head -n 1 || true)"
  if [ -n "$found" ]; then
    APP_PATH="$(normalize_path "$found" || true)"
    [ -n "$APP_PATH" ] && return 0
  fi

  return 1
}

current_pids() {
  pgrep -u "$(id -u)" -ix growlog 2>/dev/null || true
}

is_running() {
  [ -n "$(current_pids)" ]
}

running_matches_app() {
  local pid exe appimage
  for pid in $(current_pids); do
    exe="$(readlink -f "/proc/$pid/exe" 2>/dev/null || true)"
    [ "$exe" = "$APP_PATH" ] && return 0
    appimage="$(appimage_from_pid "$pid" || true)"
    [ "$appimage" = "$APP_PATH" ] && return 0
  done
  return 1
}

desktop_exec_path() {
  local file="$1" line path
  line="$(grep -m1 '^Exec=' "$file" 2>/dev/null | cut -d= -f2- || true)"
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  if [ "${line#\"}" != "$line" ]; then
    path="${line#\"}"
    path="${path%%\"*}"
  else
    path="${line%% *}"
  fi
  printf '%s\n' "$path"
}

path_is_executable() {
  local candidate="$1"
  [ -n "$candidate" ] || return 1
  case "$candidate" in
    */*) [ -x "$candidate" ] ;;
    *) command -v "$candidate" >/dev/null 2>&1 ;;
  esac
}

var_is_disabled() {
  [ "${GROWLOG_DISABLE_GLOBAL_SHORTCUT:-}" = "1" ]
}

print_env_warning() {
  local file
  if var_is_disabled; then
    warn "GROWLOG_DISABLE_GLOBAL_SHORTCUT=1 is set in this shell. Growlog will start without hotkeys."
  fi
  for file in \
    "$HOME/.profile" \
    "$HOME/.bash_profile" \
    "$HOME/.bashrc" \
    "$HOME/.zshrc" \
    "${XDG_CONFIG_HOME:-$HOME/.config}/environment.d/"*.conf
  do
    [ -f "$file" ] || continue
    if grep -q 'GROWLOG_DISABLE_GLOBAL_SHORTCUT' "$file" 2>/dev/null; then
      warn "GROWLOG_DISABLE_GLOBAL_SHORTCUT is present in $file. Remove it if shortcuts should be enabled."
    fi
  done
}

repair_desktop_entry() {
  local desktop_dir desktop_file system_file system_exec icon_line exec_quoted
  local tmp backup

  desktop_dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  desktop_file="$desktop_dir/$APP_ID.desktop"
  system_file="/usr/share/applications/$APP_ID.desktop"

  if [ -f "$system_file" ]; then
    system_exec="$(desktop_exec_path "$system_file")"
    if path_is_executable "$system_exec"; then
      ok "Desktop entry already installed by the system package: $system_file"
      if [ -f "$desktop_file" ] && [ "$(desktop_exec_path "$desktop_file")" != "$APP_PATH" ]; then
        local user_exec
        user_exec="$(desktop_exec_path "$desktop_file")"
        if [ -n "$user_exec" ] && ! path_is_executable "$user_exec"; then
          if [ "$MODE" = "diagnose" ]; then
            warn "Stale user desktop entry shadows the package: $desktop_file -> $user_exec"
          else
            backup="$desktop_file.bak.$(date +%Y%m%d-%H%M%S)"
            cp -p "$desktop_file" "$backup" 2>/dev/null || true
            rm -f "$desktop_file"
            run_quiet update-desktop-database "$desktop_dir"
            changed "Removed stale user desktop entry (backup: $backup)"
          fi
        fi
      fi
      return 0
    fi
    warn "System desktop entry points at a missing binary: $system_exec"
  fi

  if [ -f "$desktop_file" ]; then
    local existing_exec
    existing_exec="$(desktop_exec_path "$desktop_file")"
    if path_is_executable "$existing_exec"; then
      ok "Portal desktop entry already exists: $desktop_file -> $existing_exec"
      if [ "$existing_exec" != "$APP_PATH" ]; then
        info "It points at a different Growlog build; leaving it unchanged."
      fi
      return 0
    fi
    if [ "$MODE" = "diagnose" ]; then
      warn "Portal desktop entry points at a missing binary: $existing_exec"
      return 0
    fi
  elif [ "$MODE" = "diagnose" ]; then
    warn "Missing portal desktop entry: $desktop_file"
    return 0
  fi

  if [ "$MODE" != "diagnose" ]; then

    case "$APP_PATH" in
      *$'\n'*) fail "The Growlog path contains a newline and cannot be written to a desktop entry." ;;
    esac

    mkdir -p "$desktop_dir" || fail "Cannot create $desktop_dir"
    exec_quoted="$(printf '%s' "$APP_PATH" | sed 's/\\/\\\\/g; s/"/\\"/g; s/%/%%/g')"

    icon_line="growlog"
    if [ -f "$SCRIPT_DIR/../src-tauri/icons/128x128.png" ]; then
      icon_line="$SCRIPT_DIR/../src-tauri/icons/128x128.png"
    elif [ -f "$(dirname "$APP_PATH")/Growlog.png" ]; then
      icon_line="$(dirname "$APP_PATH")/Growlog.png"
    elif [ -f "$(dirname "$APP_PATH")/growlog.png" ]; then
      icon_line="$(dirname "$APP_PATH")/growlog.png"
    fi

    if [ -f "$desktop_file" ]; then
      backup="$desktop_file.bak.$(date +%Y%m%d-%H%M%S)"
      cp -p "$desktop_file" "$backup" 2>/dev/null || true
    fi

    tmp="$(mktemp "${TMPDIR:-/tmp}/growlog-desktop.XXXXXX")" || fail "Cannot create a temporary file."
    cat > "$tmp" <<EOF
[Desktop Entry]
Type=Application
Name=Growlog
Comment=Local-first daily tasks, streaks, and a Markdown vault
Exec="$exec_quoted" --hidden
Icon=$icon_line
Terminal=false
Categories=Utility;Office;
StartupWMClass=Growlog
NoDisplay=true
X-Growlog-Portal-Alias=true
EOF
    chmod 644 "$tmp"
    mv "$tmp" "$desktop_file" || fail "Cannot write $desktop_file"
    run_quiet update-desktop-database "$desktop_dir"
    changed "Installed portal identity: $desktop_file -> $APP_PATH"
  fi

  if command -v desktop-file-validate >/dev/null 2>&1; then
    if ! desktop-file-validate "$desktop_file" >/dev/null 2>&1; then
      warn "desktop-file-validate rejected $desktop_file"
    fi
  fi
}

repair_autostart() {
  local autostart_dir autostart_file exec_line exec_path backup
  autostart_dir="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
  autostart_file="$autostart_dir/growlog.desktop"

  [ -f "$autostart_file" ] || return 0

  exec_line="$(grep -m1 '^Exec=' "$autostart_file" 2>/dev/null | cut -d= -f2- || true)"
  exec_path="$(desktop_exec_path "$autostart_file")"

  if [ -z "$exec_path" ]; then
    warn "Could not parse the autostart entry: $autostart_file"
    return 0
  fi

  if path_is_executable "$exec_path"; then
    info "Autostart entry is valid: $exec_path"
    if [ "$exec_path" != "$APP_PATH" ]; then
      info "Autostart uses a different build than this script; leaving it unchanged."
    fi
    return 0
  fi

  if [ "$MODE" = "diagnose" ]; then
    warn "Autostart points at a missing binary: $exec_path"
    return 0
  fi

  if [ "$exec_line" != "\"$exec_path\" --hidden" ] && [ "$exec_line" != "$exec_path --hidden" ]; then
    warn "Autostart entry uses a custom command; not rewriting it: $exec_line"
    return 0
  fi

  mkdir -p "$autostart_dir" || fail "Cannot create $autostart_dir"
  backup="$autostart_file.bak.$(date +%Y%m%d-%H%M%S)"
  cp -p "$autostart_file" "$backup" 2>/dev/null || true
  cat > "$autostart_file" <<EOF
[Desktop Entry]
Type=Application
Name=Growlog
Comment=Local-first daily tasks and Markdown notes
Exec="$APP_PATH" --hidden
Terminal=false
X-GNOME-Autostart-enabled=true
EOF
  chmod 644 "$autostart_file"
  changed "Repaired stale autostart entry (backup: $backup)"
}

session_type() {
  local session="${XDG_SESSION_TYPE:-}"
  if [ -n "$session" ]; then
    printf '%s\n' "$session"
  elif [ -n "${WAYLAND_DISPLAY:-}" ]; then
    printf 'wayland\n'
  elif [ -n "${DISPLAY:-}" ]; then
    printf 'x11\n'
  else
    printf 'unknown\n'
  fi
}

portal_version() {
  local out
  if ! command -v gdbus >/dev/null 2>&1; then
    return 1
  fi
  if command -v timeout >/dev/null 2>&1; then
    out="$(timeout 6 gdbus call --session \
      --dest org.freedesktop.portal.Desktop \
      --object-path /org/freedesktop/portal/desktop \
      --method org.freedesktop.DBus.Properties.Get \
      org.freedesktop.portal.GlobalShortcuts version 2>/dev/null || true)"
  else
    out="$(gdbus call --session \
      --dest org.freedesktop.portal.Desktop \
      --object-path /org/freedesktop/portal/desktop \
      --method org.freedesktop.DBus.Properties.Get \
      org.freedesktop.portal.GlobalShortcuts version 2>/dev/null || true)"
  fi
  [ -n "$out" ] || return 1
  printf '%s\n' "$out"
}

report_portal() {
  local session desktop version backend found
  session="$(session_type)"
  desktop="${XDG_CURRENT_DESKTOP:-unknown}"

  info "Session: $session"
  info "Desktop: $desktop"
  info "App ID: $APP_ID"

  if [ "$session" = "x11" ]; then
    ok "X11 session detected. Growlog uses the native global-shortcut plugin here."
    return 0
  fi

  if [ "$session" != "wayland" ]; then
    warn "Could not detect Wayland or X11 from the environment."
    return 0
  fi

  version="$(portal_version || true)"
  if [ -n "$version" ]; then
    ok "GlobalShortcuts portal is available: $version"
  else
    warn "The GlobalShortcuts portal is not reachable on this Wayland session."
    info "Install xdg-desktop-portal plus the backend for your desktop, then log out and back in."
    case "$desktop" in
      *GNOME*)
        info "GNOME Wayland needs GNOME 48+ for GlobalShortcuts; older releases need an X11 session."
        ;;
      *KDE*|*Plasma*)
        info "On Kubuntu: sudo apt install xdg-desktop-portal-kde"
        ;;
      *)
        info "On Kubuntu: sudo apt install xdg-desktop-portal xdg-desktop-portal-kde"
        ;;
    esac
    return 0
  fi

  found=0
  for backend in /usr/share/xdg-desktop-portal/portals/*.portal; do
    [ -f "$backend" ] || continue
    if grep -q 'org.freedesktop.impl.portal.GlobalShortcuts' "$backend" 2>/dev/null; then
      info "Portal backend: $(basename "$backend")"
      found=1
    fi
  done
  [ "$found" = 1 ] || warn "No installed portal backend advertises GlobalShortcuts."

  if pgrep -u "$(id -u)" -f '/xdg-desktop-portal$' >/dev/null 2>&1; then
    info "xdg-desktop-portal is running (pid $(pgrep -u "$(id -u)" -f '/xdg-desktop-portal$' | tr '\n' ' '))."
  else
    warn "xdg-desktop-portal is not running. It is normally D-Bus activated; try logging out and back in."
  fi
}

kde_config_file() {
  printf '%s\n' "${XDG_CONFIG_HOME:-$HOME/.config}/kglobalshortcutsrc"
}

kde_section() {
  local file="$1"
  awk -v target="[$APP_ID]" '
    $0 == target { inside = 1; next }
    /^\[/ { inside = 0 }
    inside { print }
  ' "$file"
}

kde_has_bad_binding() {
  local section="$1"
  printf '%s\n' "$section" | grep -Eq '^(open-app|quick-note)=(none)?(,|$)'
}

report_kde_bindings() {
  local file section conflicts
  file="$(kde_config_file)"
  [ -f "$file" ] || return 0

  section="$(kde_section "$file")"
  if [ -n "$section" ]; then
    info "KDE saved Growlog bindings:"
    printf '%s\n' "$section" | sed 's/^/    /'
    if kde_has_bad_binding "$section"; then
      warn "KDE has an empty or disabled Growlog binding. A reset is needed."
    fi
  else
    info "KDE has no saved Growlog binding yet; the first launch should ask for approval."
  fi

  conflicts="$(awk -v target="[$APP_ID]" '
    /^\[/ { group = $0; next }
    group == target { next }
    /=/ {
      line = $0
      sub(/^[^=]*=/, "", line)
      split(line, parts, ",")
      current = tolower(parts[1])
      if (current ~ /ctrl\+alt\+[gn]/) print group " -> " $0
    }
  ' "$file")"
  if [ -n "$conflicts" ]; then
    warn "Another KDE component may already use Ctrl+Alt+G or Ctrl+Alt+N:"
    printf '%s\n' "$conflicts" | sed 's/^/    /'
    info "Open System Settings -> Shortcuts and move the conflicting action."
  fi
}

reset_kde_bindings() {
  local file section backup tmp
  file="$(kde_config_file)"
  [ -f "$file" ] || return 0

  section="$(kde_section "$file")"
  [ -n "$section" ] || return 0

  if is_running && [ "$RESTART" != 1 ]; then
    warn "KDE bindings cannot be reset while Growlog is running. Quit it and rerun with --reset-shortcuts."
    return 0
  fi

  if [ "$MODE" = "diagnose" ]; then
    warn "KDE bindings would be reset (run without --diagnose)."
    return 0
  fi

  backup="$file.bak.$(date +%Y%m%d-%H%M%S)"
  cp -p "$file" "$backup" 2>/dev/null || true
  tmp="$(mktemp "${TMPDIR:-/tmp}/growlog-kde.XXXXXX")" || fail "Cannot create a temporary file."
  awk -v target="[$APP_ID]" '
    /^\[/ { skip = ($0 == target) }
    !skip { print }
  ' "$file" > "$tmp"
  chmod "$(stat -c '%a' "$file" 2>/dev/null || printf '600')" "$tmp" 2>/dev/null || true
  mv "$tmp" "$file" || fail "Cannot update $file"
  run_quiet kbuildsycoca6 --noincremental
  run_quiet kbuildsycoca5 --noincremental
  changed "Cleared KDE's saved Growlog bindings (backup: $backup)"
  info "The next Growlog launch will ask KDE to approve the shortcuts again."
}

stop_running_app() {
  local pids pid waited
  pids="$(current_pids)"
  [ -n "$pids" ] || return 0

  info "Stopping Growlog (pids: $(printf '%s' "$pids" | tr '\n' ' '))"
  for pid in $pids; do
    kill -TERM "$pid" 2>/dev/null || true
  done

  waited=0
  while [ "$waited" -lt 20 ]; do
    [ -z "$(current_pids)" ] && break
    sleep 0.25
    waited=$((waited + 1))
  done

  pids="$(current_pids)"
  if [ -n "$pids" ]; then
    warn "Growlog did not exit cleanly; forcing it to stop."
    for pid in $pids; do
      kill -KILL "$pid" 2>/dev/null || true
    done
    sleep 1
  fi
  ok "Growlog stopped."
}

launch_app() {
  local log_dir
  if [ ! -x "$APP_PATH" ]; then
    warn "Growlog is not executable: $APP_PATH"
    if [ "$MODE" != "diagnose" ]; then
      if chmod +x "$APP_PATH" 2>/dev/null; then
        changed "Made Growlog executable: $APP_PATH"
      fi
    fi
  fi
  [ -x "$APP_PATH" ] || return 1

  log_dir="${XDG_STATE_HOME:-$HOME/.local/state}/growlog"
  mkdir -p "$log_dir" 2>/dev/null || log_dir="${TMPDIR:-/tmp}"
  LOG_FILE="$log_dir/hotkey-repair.log"
  : > "$LOG_FILE" 2>/dev/null || LOG_FILE="${TMPDIR:-/tmp}/growlog-hotkey-repair.log"

  info "Starting Growlog hidden; the tray keeps it available for hotkeys."
  if command -v setsid >/dev/null 2>&1; then
    nohup setsid "$APP_PATH" --hidden >"$LOG_FILE" 2>&1 </dev/null &
  else
    nohup "$APP_PATH" --hidden >"$LOG_FILE" 2>&1 </dev/null &
  fi
  sleep 3

  if running_matches_app; then
    ok "Growlog is running."
    if [ -s "$LOG_FILE" ]; then
      local lines
      lines="$(grep -iE 'shortcut|portal|global' "$LOG_FILE" 2>/dev/null | tail -n 20 || true)"
      if [ -n "$lines" ]; then
        info "Shortcut startup log:"
        printf '%s\n' "$lines" | sed 's/^/    /'
      fi
      if grep -qi 'portal shortcut registration failed' "$LOG_FILE" 2>/dev/null; then
        warn "The portal rejected the shortcut session. Check the portal output above."
      elif grep -qi 'X11 fallback' "$LOG_FILE" 2>/dev/null; then
        warn "Growlog fell back to X11. X11 grabs do not work globally on a Wayland desktop."
      elif grep -qi 'registered global shortcuts' "$LOG_FILE" 2>/dev/null; then
        ok "The shortcut handler reported a successful registration."
      fi
    else
      info "No startup log was captured. Check Settings -> Global shortcuts inside Growlog."
    fi
  else
    warn "Growlog exited during startup."
    if [ -s "$LOG_FILE" ]; then
      info "Last output from $LOG_FILE:"
      tail -n 30 "$LOG_FILE" | sed 's/^/    /'
    fi
  fi
}

print_summary() {
  step "Summary"
  if [ "$PROBLEMS" -eq 0 ] && [ "$CHANGES" -eq 0 ]; then
    ok "No changes were needed from this script."
  else
    info "Changes applied: $CHANGES"
    info "Warnings: $PROBLEMS"
  fi
  echo
  echo "Verify in Growlog: Settings -> Global shortcuts."
  echo "Expected: Ctrl+Alt+G opens Growlog and Ctrl+Alt+N opens a quick note."
  if running_matches_app; then
    echo "Growlog is running now. If you changed the desktop entry or KDE bindings, quit it"
    echo "from the tray and start it again (or rerun this script with --restart)."
  elif is_running; then
    echo "Another Growlog build is running. Quit it from the tray, then start $APP_PATH."
  fi
  echo "If the shortcuts still do not respond, rerun with --restart and check for"
  echo "conflicts in Settings -> Global shortcuts."
  if [ -n "$LOG_FILE" ] && [ -f "$LOG_FILE" ]; then
    echo "Startup log: $LOG_FILE"
  fi
}

# ---------------------------------------------------------------------------
step "Locating Growlog"
if ! find_app; then
  fail "Could not find Growlog. Pass the binary path with: --app /path/to/growlog"
fi
case "$APP_PATH" in
  */target/debug/*) [ "$FORCE_DEV" = 1 ] || { FORCE_DEV=1; info "Debug build detected."; } ;;
esac
if [ "$FORCE_DEV" = 1 ]; then
  APP_ID="dev.growlog.dev"
fi
ok "Found: $APP_PATH"
info "Portal app ID: $APP_ID"

step "Checking session and portal"
report_portal
print_env_warning

step "Checking the running instance"
if is_running; then
  for pid in $(current_pids); do
    exe="$(readlink -f "/proc/$pid/exe" 2>/dev/null || true)"
    info "Running pid $pid: ${exe:-unknown}"
    if [ -n "$exe" ] && [ "$exe" != "$APP_PATH" ] && [[ "$APP_PATH" != *.AppImage ]]; then
      warn "A different Growlog build is running: $exe"
      info "Use --restart to switch to $APP_PATH."
    fi
  done
else
  info "Growlog is not running. Hotkeys only work while the app is running in the tray."
fi

if [ "$RESTART" = 1 ] && is_running; then
  if [ "$MODE" = "diagnose" ]; then
    warn "--restart is ignored with --diagnose."
  else
    stop_running_app
  fi
fi

step "Repairing the portal desktop entry"
if [ "$MODE" = "diagnose" ]; then
  info "Diagnose mode: no files will be changed."
fi
repair_desktop_entry

step "Repairing autostart"
repair_autostart

step "Checking KDE shortcut state"
report_kde_bindings
if [ "$MODE" = "diagnose" ]; then
  if [ "$RESET_KDE" = 1 ]; then
    warn "KDE bindings would be reset (run without --diagnose)."
  fi
else
  file="$(kde_config_file)"
  section=""
  [ -f "$file" ] && section="$(kde_section "$file")"
  if [ "$RESET_KDE" = 1 ] || { [ -n "$section" ] && kde_has_bad_binding "$section"; }; then
    reset_kde_bindings
  fi
fi

if [ "$MODE" != "diagnose" ] && ! is_running && [ "$LAUNCH" = 1 ]; then
  step "Starting Growlog"
  launch_app || warn "Could not start Growlog automatically. Start it from the app menu."
fi

print_summary
exit 0
