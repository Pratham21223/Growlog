# Growlog Build Guide

This guide contains the commands to build Growlog for Android and Debian Linux.

## Android APK

Run the following command from a terminal:

```bash
cd /mnt/CP_DEV/Growlog && \
rm -rf src-tauri/gen/android/app/src/main/jniLibs \
       src-tauri/gen/android/app/build && \
export ANDROID_HOME=/mnt/CP_DEV/android-sdk && \
export NDK_HOME=/mnt/CP_DEV/android-sdk/ndk/27.0.12077973 && \
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 && \
./scripts/build-android.sh > /tmp/android-scopes-menu-build.log 2>&1

echo "BUILD_EXIT=$?"
tail -25 /tmp/android-scopes-menu-build.log
```

### Check the Android build output

- `BUILD_EXIT=0` means the build script completed successfully.
- A non-zero exit code indicates that the build failed. Inspect more of the log with:

```bash
tail -100 /tmp/android-scopes-menu-build.log
```

### Locate the generated Android package

```bash
cd /mnt/CP_DEV/Growlog && \
find src-tauri/gen/android/app/build/outputs \
  -type f \( -name "*.apk" -o -name "*.aab" \) -print
```

### Install an APK on a connected Android device

Enable USB debugging, connect your phone, and verify that ADB detects it:

```bash
adb devices
```

Install the APK using the path returned by the `find` command:

```bash
adb install -r /path/to/your/app.apk
```

## Debian package (.deb)

Build the Debian package from the project directory:

```bash
cd /mnt/CP_DEV/Growlog && \
npm run tauri build -- --bundles deb
```

### Locate the generated Debian package

```bash
cd /mnt/CP_DEV/Growlog && \
find src-tauri/target/release/bundle/deb -type f -name "*.deb" -print
```

### Install the Debian package

Use the actual `.deb` path returned by the previous command:

```bash
sudo apt install ./src-tauri/target/release/bundle/deb/<package-name>.deb
```

## Notes

- Run the commands from the Growlog repository at `/mnt/CP_DEV/Growlog`.
- The Android command removes the generated Android `jniLibs` and app build directories before rebuilding. It does not remove the application source code.
- The Android build log is written to `/tmp/android-scopes-menu-build.log`.
- The Debian command uses the Tauri CLI through the project's npm script. It assumes the project dependencies are installed.
