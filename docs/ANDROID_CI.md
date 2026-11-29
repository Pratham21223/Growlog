# Android CI builds

`.github/workflows/build.yml` builds the universal Android APK on every `v*` tag
and on manual `workflow_dispatch`. The APK is uploaded as the
`growlog-android-apk` workflow artifact.

## Signing

The workflow reads these repository secrets when present:

- `ANDROID_KEYSTORE_BASE64` — base64 of the release JKS
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS` (optional, defaults to `growlog`)
- `ANDROID_KEY_PASSWORD` (optional, defaults to the store password)

Generate the base64 value locally without committing the key:

```bash
base64 -w0 ~/.config/growlog-signing/growlog-release.jks
```

Without these secrets the workflow generates an ephemeral release key for that
run. The resulting APK is installable, but later CI builds will not update over
it unless the same key is configured in secrets.

## Build requirements

The job installs JDK 17, Android platform/build-tools 37, NDK 27, the four Rust
Android targets, npm dependencies, and caches Cargo + Gradle work. The output
path is `dist/releases/Growlog-<version>-android.apk` inside the artifact.
