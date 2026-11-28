#!/usr/bin/env bash
# Installs a development-only desktop entry for Growlog.
#
# xdg-desktop-portal identifies host applications by their app ID and requires
# a matching .desktop file before it will expose the GlobalShortcuts portal.
# The packaged app installs its own entry; this is only for `tauri dev`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_ID="dev.growlog.dev"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$DESKTOP_DIR/$APP_ID.desktop"

chmod +x "$ROOT/scripts/dev-launch.sh"
mkdir -p "$DESKTOP_DIR"

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=Growlog (Dev)
Comment=Development build of the local-first Growlog app
Exec=$ROOT/scripts/dev-launch.sh
Icon=$ROOT/src-tauri/icons/128x128.png
Terminal=false
Categories=Utility;Office;
StartupWMClass=$APP_ID
EOF

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true
fi

echo "Installed $DESKTOP_FILE"
echo "Launch 'Growlog (Dev)' from the app launcher, or run: npm run tauri dev"
echo "The first launch will ask KDE to approve the quick-capture shortcut."
