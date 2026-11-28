#!/usr/bin/env bash
set -euo pipefail

DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
rm -f "$DESKTOP_DIR/dev.growlog.dev.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true
fi

echo "Removed the Growlog (Dev) desktop entry."
