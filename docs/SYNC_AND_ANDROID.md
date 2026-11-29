# LAN Sync and Android

Growlog keeps a separate SQLite database on every installation. LAN sync exchanges
small, versioned entity changes over the local network; it never copies or replaces a
database file.

## Zero-configuration discovery

- The desktop exposes an mDNS service, `_growlog._tcp.local.`, while Growlog is running
  and LAN sync is enabled.
- The Android app browses for that service on launch and after every disconnect. It
  validates the advertised protocol, app id, device id, and private IPv4 address before
  connecting.
- There is no pairing screen, PIN, QR code, manual address, account, or approval step.
- The Android app holds an Android `WifiManager.MulticastLock` so mDNS works in the
  WebView-adjacent Rust runtime.

## Protocol

All sync traffic is JSON over HTTP on a private LAN interface.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/growlog/v1/info` | Protocol version, device identity, enabled state |
| `POST` | `/growlog/v1/sync` | Push local changes and pull server changes in one round trip |

Each change contains:

- a unique change UUID
- the authoring device id
- entity type (`scope`, `recurrence`, `task`, `note`, `attachment`)
- entity UUID
- monotonic revision and base revision
- deletion tombstone flag
- timestamp
- a complete entity snapshot (note body or attachment bytes are added when the change
  is sent)

The receiver applies a change if its base revision matches the current local revision.
Concurrent edits are detected when the base revision differs; both payloads are stored
in `sync_conflicts`. Deterministic tie-breaking (newer timestamp, then change id) makes
both installations converge. Losing note bodies are also written as visible
`…-conflict-<timestamp>.md` copies in the vault, so a conflicting Markdown edit is never
silently discarded.

Revisions, a `sync_changes` append-only log, `sync_peers` cursors, and `sync_conflicts`
live in migration `0006_lan_sync.sql`. SQLite triggers record normal local writes. Remote
application suppresses those triggers with an `applying` flag and records the original
change id once, which makes replay idempotent and prevents echo loops.

## What syncs

- scopes and their folder names
- tasks, completion state, priority, manual order, and carry-forward dates
- recurring task definitions and generated occurrences (deterministic occurrence UUIDs
  prevent duplicates)
- notes: metadata plus Markdown body, scope folder, archive/pin state
- attachments: metadata plus file bytes

Markdown files stay ordinary `.md` files in the receiving installation's vault. Note
paths are validated as relative, non-hidden, `.md`-only paths before any filesystem
access. Attachment paths must be under `Attachments/<note-id>/` and use an allowed
image/PDF extension.

## Security model

This mode deliberately trusts the reachable private LAN and has no pairing. That is a
trade-off, not a claim that all networks are safe.

- The desktop HTTP listener binds to a single private IPv4 address (RFC1918, link-local,
  or CGNAT). It never binds `0.0.0.0` or a public interface. If no private interface is
  available, sync stays off with a visible error.
- Only the two sync endpoints exist; there is no static file server, directory listing,
  database route, or vault export route.
- Requests with an `Origin` or `Sec-Fetch-Site` header are rejected, which blocks casual
  browser cross-origin access. JSON content type is required.
- Every incoming change, path, UUID, date, MIME type, extension, base64 payload, and
  size limit is validated. Attachment bodies are limited to 20 MB and notes to 5 MB;
  HTTP bodies are capped at 40 MB.
- The mDNS record exposes only app id, protocol, device id, display name, and version.
- The Settings screen states clearly when LAN sync is enabled and warns that devices on
  the reachable network can read and change data without approval.

Use this mode only on a Wi-Fi network you trust. Do not port-forward the sync port or
run it on a public network.

## Android packaging

`src-tauri/gen/android` contains the Tauri-generated Android project. Growlog-specific
changes:

- application id `dev.growlog`, version `0.1.2`, universal APK with all four ABIs
- `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, and
  `CHANGE_WIFI_MULTICAST_STATE` permissions
- multicast lock in `MainActivity.kt`
- local-network cleartext HTTP allowed, with server-side private-address validation
- launcher icons generated from `src-tauri/icons/icon.png`

Release signing is optional and read from the gitignored
`src-tauri/gen/android/keystore.properties`. Keys and passwords are not committed.

```bash
npm run tauri android build -- --apk
```

## Verification status

Verified on a fresh Android 15 (`x86_64`, API 35) emulator with the universal release
APK:

- application launch, first-run name prompt, and the phone-sized responsive shell
- SQLite persistence across a force-stop and relaunch
- task creation and completion from the Android UI, propagated to the desktop
- automatic mDNS discovery and two-way sync with the desktop while the desktop
  Sync screen reported the connected peer
- Markdown note creation and body read-back from the real vault file
- attachment save and image read-back through the app's attachment API
- month calendar, completion stats, and the horizontally scrollable activity heatmap
- release APK signed with the locally generated release key (signing material is not in
  the repository)

Limitations of the automated run:

- The attachment **file picker** was not exercised end-to-end; attachment storage and
  retrieval were verified through the same Tauri commands the picker uses.
- The final visual check after the top-bar sync indicator was made compact should be
  repeated after installing `dist/releases/Growlog-android.apk`.
