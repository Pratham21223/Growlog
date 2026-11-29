#!/usr/bin/env bash
# fix-hotkeys-macos.sh - repair Growlog global shortcuts on macOS.
#
# Growlog keeps running in the menu bar so Cmd+Option+G (open) and
# Cmd+Option+N (quick note) work from any app. The common post-download
# problems are: the app is not running, an old copy is still running, the
# login item points at a deleted copy, or Gatekeeper/quarantine prevents the
# downloaded app from launching at all.
#
# This script is safe by default: it inspects the app, repairs a stale
# LaunchAgent path, and starts Growlog if it is not running. It only quits a
# running copy when you pass --restart, and only removes quarantine when you
# pass --dequarantine.
#
# Usage:
#   ./scripts/fix-hotkeys-macos.sh [options]
#
# Options:
#   --app PATH          Growlog.app or its executable (auto-detected by default)
#   --diagnose          Only inspect; change nothing and do not launch
#   --restart           Quit the running Growlog and start it again
#   --no-launch         Do not start Growlog when it is not running
#   --dequarantine      Remove the com.apple.quarantine attribute from the app
#   --install           Copy the app to /Applications (or ~/Applications)
#   --no-color          Disable colored output
#   -h, --help          Show this help
#
# Exit status: 0 when no fatal problem was found, 1 when the app was not found
# or a repair could not be written.

set -uo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This script is for macOS. On Linux use fix-hotkeys-linux.sh; on Windows use fix-hotkeys-windows.ps1." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_BUNDLE=""
APP_BINARY=""
MODE="fix"
RESTART=0
LAUNCH=1
DEQUARANTINE=0
INSTALL=0
USE_COLOR=auto
CHANGES=0
PROBLEMS=0

usage() {
  sed -n '2,29p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --app)
      [ "$#" -ge 2 ] || { echo "--app needs a path" >&2; exit 2; }
      APP_BUNDLE="$2"
      shift 2
      ;;
    --app=*)
      APP_BUNDLE="${1#--app=}"
      shift
      ;;
    --diagnose)
      MODE="diagnose"
      LAUNCH=0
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
    --dequarantine)
      DEQUARANTINE=1
      shift
      ;;
    --install)
      INSTALL=1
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

normalize_app() {
  local candidate="$1" dir
  [ -n "$candidate" ] || return 1
  [ -e "$candidate" ] || return 1
  candidate="${candidate%/}"
  APP_BUNDLE=""
  APP_BINARY=""

  if [ -d "$candidate" ] && [ "${candidate##*.}" = "app" ]; then
    APP_BUNDLE="$(cd "$candidate" && pwd)"
  elif [ -f "$candidate" ]; then
    if [ "$(basename "$candidate")" = "Growlog" ] || [ "$(basename "$candidate")" = "growlog" ]; then
      APP_BINARY="$(cd "$(dirname "$candidate")" && pwd)/$(basename "$candidate")"
      dir="$(dirname "$APP_BINARY")"
      if [ "$(basename "$dir")" = "MacOS" ]; then
        dir="$(dirname "$dir")"
      fi
      if [ "$(basename "$dir")" = "Contents" ]; then
        APP_BUNDLE="$(dirname "$dir")"
      fi
    else
      return 1
    fi
  else
    return 1
  fi

  if [ -z "$APP_BINARY" ] && [ -n "$APP_BUNDLE" ]; then
    APP_BINARY="$(find "$APP_BUNDLE/Contents/MacOS" -maxdepth 1 -type f -perm -111 2>/dev/null | head -n 1 || true)"
  fi
  [ -n "$APP_BINARY" ] && [ -x "$APP_BINARY" ] || return 1
  return 0
}

bundle_id() {
  local plist="$APP_BUNDLE/Contents/Info.plist"
  [ -f "$plist" ] || return 1
  /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist" 2>/dev/null
}

current_pids() {
  {
    pgrep -f 'Growlog.app/Contents/MacOS/' 2>/dev/null || true
    pgrep -x Growlog 2>/dev/null || true
    pgrep -x growlog 2>/dev/null || true
  } | sort -u
}

is_running() {
  [ -n "$(current_pids)" ]
}

find_app() {
  local candidate found pid
  if [ -n "$APP_BUNDLE" ]; then
    local requested="$APP_BUNDLE"
    normalize_app "$requested" || fail "Growlog was not found at: $requested"
    return 0
  fi

  for pid in $(current_pids); do
    candidate="$(ps -p "$pid" -o comm= 2>/dev/null | head -n 1 || true)"
    candidate="${candidate%% *}"
    if normalize_app "$candidate" 2>/dev/null; then
      return 0
    fi
  done

  for candidate in \
    "/Applications/Growlog.app" \
    "$HOME/Applications/Growlog.app"
  do
    if normalize_app "$candidate" 2>/dev/null; then
      return 0
    fi
  done

  if command -v mdfind >/dev/null 2>&1; then
    found="$(mdfind "kMDItemCFBundleIdentifier == 'dev.growlog'" 2>/dev/null | while IFS= read -r line; do
      case "$line" in
        *.app) printf '%s\n' "$line"; break ;;
      esac
    done)"
    if [ -n "$found" ] && normalize_app "$found" 2>/dev/null; then
      return 0
    fi
  fi

  for candidate in \
    "$SCRIPT_DIR/../Growlog.app" \
    "$SCRIPT_DIR/../../Growlog.app" \
    "$SCRIPT_DIR/../src-tauri/target/release/bundle/macos/Growlog.app" \
    "$SCRIPT_DIR/../src-tauri/target/debug/bundle/macos/Growlog.app"
  do
    if normalize_app "$candidate" 2>/dev/null; then
      return 0
    fi
  done

  for candidate in /Volumes/*/Growlog.app; do
    [ -e "$candidate" ] || continue
    if normalize_app "$candidate" 2>/dev/null; then
      return 0
    fi
  done

  return 1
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

install_app() {
  local target source
  [ -n "$APP_BUNDLE" ] || fail "Cannot install: no Growlog.app was found."
  if [ "$(cd "$(dirname "$APP_BUNDLE")" && pwd)/$(basename "$APP_BUNDLE")" = "/Applications/Growlog.app" ]; then
    ok "Growlog is already in /Applications."
    return 0
  fi

  if is_running; then
    warn "Quit Growlog before installing a copy."
    if [ "$RESTART" = 1 ]; then
      stop_running_app
    else
      return 0
    fi
  fi

  if [ -w "/Applications" ]; then
    target="/Applications/Growlog.app"
  else
    target="$HOME/Applications/Growlog.app"
    mkdir -p "$HOME/Applications" 2>/dev/null || true
  fi

  if [ -e "$target" ]; then
    fail "$target already exists. Remove or rename it first, then rerun --install."
  fi

  info "Copying Growlog.app to $target"
  ditto "$APP_BUNDLE" "$target" || fail "Could not copy Growlog.app to $target"
  source="$APP_BUNDLE"
  APP_BUNDLE="$target"
  APP_BINARY="$(find "$APP_BUNDLE/Contents/MacOS" -maxdepth 1 -type f -perm -111 2>/dev/null | head -n 1 || true)"
  [ -x "$APP_BINARY" ] || fail "The copied app has no executable in Contents/MacOS."
  changed "Installed Growlog at $APP_BUNDLE (source: $source)"
}

check_quarantine() {
  local attr spctl_output
  [ -n "$APP_BUNDLE" ] || return 0
  attr="$(xattr -p com.apple.quarantine "$APP_BUNDLE" 2>/dev/null || true)"
  if [ -n "$attr" ]; then
    warn "Growlog is quarantined (com.apple.quarantine)."
    info "If macOS refuses to open it, use System Settings -> Privacy & Security -> Open Anyway,"
    info "or rerun this script with --dequarantine if you trust the download."
    if [ "$DEQUARANTINE" = 1 ]; then
      if [ "$MODE" = "diagnose" ]; then
        warn "Quarantine would be removed (run without --diagnose)."
      elif xattr -dr com.apple.quarantine "$APP_BUNDLE" 2>/dev/null; then
        changed "Removed the quarantine attribute from $APP_BUNDLE"
      else
        warn "Could not remove the quarantine attribute. Check the folder permissions."
      fi
    fi
  else
    ok "No quarantine attribute on the app."
  fi

  if command -v spctl >/dev/null 2>&1; then
    spctl_output="$(spctl --assess --type execute "$APP_BUNDLE" 2>&1 || true)"
    case "$spctl_output" in
      *"accepted"*) ok "Gatekeeper accepts the app." ;;
      *"rejected"*|*"origin="*) warn "Gatekeeper does not accept the app: $spctl_output" ;;
    esac
  fi
}

check_translocation() {
  local target
  [ -n "$APP_BUNDLE" ] || return 0
  case "$APP_BUNDLE" in
    *AppTranslocation*|*/Volumes/*)
      warn "Growlog is running from a read-only or temporary location: $APP_BUNDLE"
      info "Move it to /Applications so the login item and shortcut survive a reboot."
      if [ "$INSTALL" = 1 ]; then
        install_app
      fi
      ;;
  esac
  case "$APP_BUNDLE" in
    "$HOME/Downloads/"*)
      warn "Growlog is in Downloads. macOS may clean or isolate that folder."
      info "Move it to /Applications (or rerun with --install)."
      if [ "$INSTALL" = 1 ]; then
        install_app
      fi
      ;;
  esac
}

repair_launch_agent() {
  local plist old_path backup
  plist="$HOME/Library/LaunchAgents/dev.growlog.plist"
  [ -f "$plist" ] || return 0

  old_path="$(/usr/libexec/PlistBuddy -c 'Print :ProgramArguments:0' "$plist" 2>/dev/null || true)"
  if [ -z "$old_path" ]; then
    warn "Could not read the executable from $plist"
    return 0
  fi

  if [ -x "$old_path" ]; then
    info "Login item is valid: $old_path"
    if [ "$old_path" != "$APP_BINARY" ]; then
      info "Login item uses a different Growlog build; leaving it unchanged."
    fi
    return 0
  fi

  if [ "$MODE" = "diagnose" ]; then
    warn "Login item points at a missing binary: $old_path"
    return 0
  fi

  backup="$plist.bak.$(date +%Y%m%d-%H%M%S)"
  cp -p "$plist" "$backup" 2>/dev/null || true

  if command -v plutil >/dev/null 2>&1; then
    plutil -replace ProgramArguments.0 -string "$APP_BINARY" "$plist" 2>/dev/null || {
      /usr/libexec/PlistBuddy -c "Set :ProgramArguments:0 $APP_BINARY" "$plist" 2>/dev/null || {
        warn "Could not update $plist"
        return 0
      }
    }
  else
    /usr/libexec/PlistBuddy -c "Set :ProgramArguments:0 $APP_BINARY" "$plist" 2>/dev/null || {
      warn "Could not update $plist"
      return 0
    }
  fi

  plutil -lint "$plist" >/dev/null 2>&1 || warn "The updated login item is not a valid plist."
  launchctl bootout "gui/$(id -u)/dev.growlog" >/dev/null 2>&1 || true
  changed "Repaired login item to use $APP_BINARY (backup: $backup)"
  info "The repaired login item takes effect at the next login."
}

check_conflicts() {
  local running
  running=""
  for name in Raycast Alfred BetterTouchTool Karabiner-Elements karabiner_grabber \
    Rectangle Hammerspoon Keyboard\ Maestro KeyboardMaestro Magnet Amethyst
  do
    if pgrep -x "$name" >/dev/null 2>&1 || pgrep -f "$name.app/Contents/MacOS/" >/dev/null 2>&1; then
      running="$running $name"
    fi
  done
  if [ -n "$running" ]; then
    info "Keyboard utilities running (possible conflicts):$running"
  fi
  info "Growlog's shortcuts use Carbon hotkeys; Accessibility permission is not required for them."
}

show_recent_logs() {
  command -v log >/dev/null 2>&1 || return 0
  local lines
  lines="$(log show --last 3m --style compact \
    --predicate 'process CONTAINS[c] "growlog"' 2>/dev/null \
    | grep -iE 'shortcut|portal|global|RegisterEventHotKey|AlreadyRegistered' \
    | tail -n 20 || true)"
  if [ -n "$lines" ]; then
    info "Recent shortcut log lines:"
    printf '%s\n' "$lines" | sed 's/^/    /'
    if printf '%s\n' "$lines" | grep -qiE 'AlreadyRegistered|RegisterEventHotKey failed|shortcut.*(failed|unavailable)'; then
      warn "macOS rejected a shortcut registration. Close apps that may own Cmd+Option+G/N and relaunch Growlog."
    fi
  fi
}

launch_app() {
  [ -n "$APP_BINARY" ] || return 1
  if [ -n "$APP_BUNDLE" ]; then
    info "Opening $APP_BUNDLE"
    open "$APP_BUNDLE" --args --hidden >/dev/null 2>&1 || {
      warn "Could not open Growlog with Launch Services; trying the executable directly."
      nohup "$APP_BINARY" --hidden >/tmp/growlog-hotkey-repair.log 2>&1 </dev/null &
    }
  else
    info "Starting $APP_BINARY"
    nohup "$APP_BINARY" --hidden >/tmp/growlog-hotkey-repair.log 2>&1 </dev/null &
  fi
  sleep 3
  if is_running; then
    ok "Growlog is running."
    show_recent_logs
  else
    warn "Growlog did not stay running."
    if [ -f /tmp/growlog-hotkey-repair.log ]; then
      info "Last output:"
      tail -n 30 /tmp/growlog-hotkey-repair.log | sed 's/^/    /'
    fi
    info "Try opening Growlog manually. If Gatekeeper blocks it, see the quarantine advice above."
  fi
}

# ---------------------------------------------------------------------------
step "Locating Growlog"
if ! find_app; then
  fail "Could not find Growlog.app. Pass it with: --app /Applications/Growlog.app"
fi
ok "App: ${APP_BUNDLE:-$APP_BINARY}"
ok "Executable: $APP_BINARY"
id="$(bundle_id || true)"
if [ -n "$id" ]; then
  if [ "$id" = "dev.growlog" ]; then
    ok "Bundle identifier: $id"
  else
    warn "Unexpected bundle identifier: $id (expected dev.growlog)"
  fi
else
  warn "Could not read the bundle identifier from Info.plist."
fi

step "Checking download state"
check_translocation
check_quarantine
check_conflicts

step "Checking the running instance"
if is_running; then
  for pid in $(current_pids); do
    info "Running pid $pid"
  done
else
  info "Growlog is not running. Hotkeys only work while it is running in the menu bar."
fi

if [ "$RESTART" = 1 ] && is_running; then
  if [ "$MODE" = "diagnose" ]; then
    warn "--restart is ignored with --diagnose."
  else
    stop_running_app
  fi
fi

step "Repairing the login item"
repair_launch_agent

if [ "$MODE" != "diagnose" ] && ! is_running && [ "$LAUNCH" = 1 ]; then
  step "Starting Growlog"
  launch_app
fi

step "Summary"
if [ "$PROBLEMS" -eq 0 ] && [ "$CHANGES" -eq 0 ]; then
  ok "No changes were needed from this script."
else
  info "Changes applied: $CHANGES"
  info "Warnings: $PROBLEMS"
fi
echo
echo "Verify in Growlog: Settings -> Global shortcuts."
echo "Expected: Cmd+Option+G opens Growlog and Cmd+Option+N opens a quick note."
if is_running; then
  echo "Growlog is running now. If you changed the app path or login item, restart it"
  echo "from the menu bar (or rerun this script with --restart)."
fi
echo "If the shortcuts still do not respond, rerun with --restart and close any app"
echo "that may own Cmd+Option+G or Cmd+Option+N."
exit 0
