#!/usr/bin/env bash
# build-android.sh - build Growlog's universal Android APK.
#
# Usage:
#   ./scripts/build-android.sh [extra tauri build args...]
#
# Examples:
#   ./scripts/build-android.sh
#   ./scripts/build-android.sh --debug
#   ./scripts/build-android.sh --target x86_64
#
# The script:
#   1. locates JDK 17, Android SDK, build-tools, platform-tools, and NDK
#   2. creates a local release signing key on first use (never committed)
#   3. runs the Tauri Android release APK build
#   4. copies the APK to dist/releases/ and ~/Downloads/
#   5. prints the version, ABI list, signature and SHA-256
#
# Requirements:
#   - Node.js, Rust with the four Android targets
#   - JDK 17
#   - Android SDK platform/build-tools 37 and NDK 27.x
#   - For a new signing key: keytool and openssl

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

die() {
  printf '\nError: %s\n' "$*" >&2
  exit 1
}

step() {
  printf '\n==> %s\n' "$*"
}

# ---------------------------------------------------------------------------
# Java
# ---------------------------------------------------------------------------
if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -x "/usr/lib/jvm/java-17-openjdk-amd64/bin/java" ]]; then
    JAVA_HOME="/usr/lib/jvm/java-17-openjdk-amd64"
  elif command -v java >/dev/null 2>&1; then
    JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
  fi
fi
[[ -n "${JAVA_HOME:-}" && -x "$JAVA_HOME/bin/java" ]] || \
  die "JDK 17 was not found. Set JAVA_HOME to a JDK 17 installation."
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

# ---------------------------------------------------------------------------
# Android SDK / NDK
# ---------------------------------------------------------------------------
if [[ -z "${ANDROID_HOME:-}" ]]; then
  ANDROID_HOME="${ANDROID_SDK_ROOT:-}"
fi
if [[ -z "${ANDROID_HOME:-}" ]]; then
  for candidate in \
    "$HOME/Android/Sdk" \
    "$HOME/android-sdk" \
    "/usr/lib/android-sdk" \
    "/opt/android-sdk"
  do
    if [[ -d "$candidate/platform-tools" ]]; then
      ANDROID_HOME="$candidate"
      break
    fi
  done
fi
[[ -n "${ANDROID_HOME:-}" && -d "$ANDROID_HOME" ]] || \
  die "Android SDK not found. Set ANDROID_HOME (for example ~/Android/Sdk)."
export ANDROID_HOME
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"

if [[ -z "${NDK_HOME:-}" ]]; then
  if [[ -d "$ANDROID_HOME/ndk" ]]; then
    NDK_HOME="$(find "$ANDROID_HOME/ndk" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
  fi
fi
[[ -n "${NDK_HOME:-}" && -d "$NDK_HOME" ]] || \
  die "Android NDK not found. Set NDK_HOME to the NDK directory."
export NDK_HOME

# Prefer the newest build-tools that supports the project's compileSdk.
BUILD_TOOLS="$ANDROID_HOME/build-tools/37.0.0"
if [[ ! -x "$BUILD_TOOLS/aapt" && -d "$ANDROID_HOME/build-tools" ]]; then
  BUILD_TOOLS="$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
fi
export PATH="$BUILD_TOOLS:$PATH"

# ---------------------------------------------------------------------------
# Rust Android targets
# ---------------------------------------------------------------------------
missing_targets=0
for target in aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android; do
  if ! rustup target list --installed | grep -qx "$target"; then
    printf 'Rust target missing: %s\n' "$target" >&2
    missing_targets=1
  fi
done
if [[ "$missing_targets" -ne 0 ]]; then
  die "Install the Android Rust targets: rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android"
fi

# ---------------------------------------------------------------------------
# Local release signing key
# ---------------------------------------------------------------------------
SIGNING_PROPERTIES="$ROOT/src-tauri/gen/android/keystore.properties"
SIGNING_DIR="${GROWLOG_SIGNING_DIR:-$HOME/.config/growlog-signing}"
SIGNING_KEY="$SIGNING_DIR/growlog-release.jks"

if [[ ! -f "$SIGNING_PROPERTIES" ]]; then
  step "Creating a local release signing key"
  [[ -x "$JAVA_HOME/bin/keytool" ]] || die "keytool was not found in JAVA_HOME."
  command -v openssl >/dev/null 2>&1 || die "openssl is required to generate a signing password."

  if [[ -e "$SIGNING_KEY" ]]; then
    die "The signing key exists but $SIGNING_PROPERTIES is missing. Restore that file, or move the existing key before retrying."
  fi

  mkdir -p "$SIGNING_DIR"
  chmod 700 "$SIGNING_DIR"
  PASSWORD="$(openssl rand -hex 24)"
  "$JAVA_HOME/bin/keytool" -genkeypair \
    -keystore "$SIGNING_KEY" \
    -alias growlog \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "$PASSWORD" \
    -keypass "$PASSWORD" \
    -dname "CN=Growlog, OU=Local, O=Growlog, L=Local, ST=Local, C=IN" \
    >/dev/null 2>&1
  chmod 600 "$SIGNING_KEY"

  mkdir -p "$(dirname "$SIGNING_PROPERTIES")"
  cat >"$SIGNING_PROPERTIES" <<EOF
storeFile=$SIGNING_KEY
storePassword=$PASSWORD
keyAlias=growlog
keyPassword=$PASSWORD
EOF
  chmod 600 "$SIGNING_PROPERTIES"
  printf 'Created %s\n' "$SIGNING_KEY"
  printf 'Signing settings are stored in the gitignored %s\n' "$SIGNING_PROPERTIES"
else
  step "Using existing local signing configuration"
  STORE_FILE="$(sed -n 's/^storeFile=//p' "$SIGNING_PROPERTIES" | head -1)"
  [[ -n "$STORE_FILE" && -f "$STORE_FILE" ]] || \
    die "The signing key referenced by $SIGNING_PROPERTIES does not exist."
  printf '%s\n' "$SIGNING_PROPERTIES"
fi

# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------
VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
step "Building Growlog $VERSION universal Android APK"
npm run tauri android build -- --apk "$@"

# The universal release APK is the normal output; fall back to the newest APK
# when a caller passes --target or other Gradle variants.
APK="$ROOT/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk"
if [[ ! -f "$APK" ]]; then
  APK="$(find "$ROOT/src-tauri/gen/android/app/build/outputs/apk" -type f -name '*.apk' \
    -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -1 | cut -d' ' -f2- || true)"
fi
[[ -n "$APK" && -f "$APK" ]] || die "The build succeeded but no APK was found."

# ---------------------------------------------------------------------------
# Copy artifacts
# ---------------------------------------------------------------------------
mkdir -p "$ROOT/dist/releases"
RELEASE_APK="$ROOT/dist/releases/Growlog-android.apk"
EXPORT_DIR="${GROWLOG_EXPORT_DIR:-$HOME/Downloads}"
mkdir -p "$EXPORT_DIR"
EXPORTED_APK="$EXPORT_DIR/Growlog-${VERSION}-android.apk"
cp "$APK" "$RELEASE_APK"
cp "$APK" "$EXPORTED_APK"

# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------
step "Artifact"
printf 'APK:    %s\n' "$EXPORTED_APK"
printf 'Copy:   %s\n' "$RELEASE_APK"
printf 'Size:   %s bytes\n' "$(stat -c '%s' "$EXPORTED_APK" 2>/dev/null || stat -f '%z' "$EXPORTED_APK")"

if [[ -x "$BUILD_TOOLS/aapt" ]]; then
  "$BUILD_TOOLS/aapt" dump badging "$EXPORTED_APK" | head -1 || true
fi
if [[ -x "$BUILD_TOOLS/apksigner" ]]; then
  "$BUILD_TOOLS/apksigner" verify --print-certs "$EXPORTED_APK" 2>&1 | \
    grep -E "^(Verifies|V[0-9]+ Signer: certificate DN)" || true
fi
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$EXPORTED_APK"
fi

printf '\nDone.\n'
