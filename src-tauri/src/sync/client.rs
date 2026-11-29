use std::net::Ipv4Addr;
use std::time::{Duration, Instant};

use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::error::AppError;
use crate::state::AppState;

use super::protocol::{
    PAIR_PATH, PROTOCOL_VERSION, PairRequest, PairResponse, PeerInfo, SERVICE_TYPE, SYNC_PATH,
    SyncRequest, SyncResponse,
};
use super::{SYNC_UPDATED_EVENT, SyncController, store};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveredServer {
    name: String,
    device_id: String,
    address: Ipv4Addr,
    port: u16,
    app_version: String,
}

fn is_private_lan(address: Ipv4Addr) -> bool {
    address.is_private()
        || address.is_link_local()
        || (address.octets()[0] == 100 && (64..=127).contains(&address.octets()[1]))
}

fn discover(timeout: Duration) -> Result<Vec<DiscoveredServer>, AppError> {
    let daemon = ServiceDaemon::new()
        .map_err(|error| AppError::new("mdns", format!("Cannot start mDNS discovery: {error}")))?;
    let receiver = daemon
        .browse(SERVICE_TYPE)
        .map_err(|error| AppError::new("mdns", format!("Cannot browse for Growlog: {error}")))?;
    let deadline = Instant::now() + timeout;
    let mut servers: Vec<DiscoveredServer> = Vec::new();
    let mut last_error = "No Growlog sync server was found on this Wi-Fi network.".to_string();

    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        match receiver.recv_timeout(remaining) {
            Ok(ServiceEvent::ServiceResolved(service)) => {
                let protocol = service.get_property_val_str("protocol");
                let app = service.get_property_val_str("app");
                if protocol != Some("1") || app != Some("growlog") {
                    continue;
                }
                let Some(device_id) = service.get_property_val_str("device") else {
                    continue;
                };
                if servers.iter().any(|server| server.device_id == device_id) {
                    continue;
                }
                let Some(address) = service
                    .get_addresses_v4()
                    .into_iter()
                    .find(|address| is_private_lan(*address))
                else {
                    last_error =
                        "A Growlog server was found but it is not on a private LAN address."
                            .to_string();
                    continue;
                };
                let name = service
                    .get_property_val_str("name")
                    .unwrap_or("Growlog desktop")
                    .to_string();
                let app_version = service
                    .get_property_val_str("version")
                    .unwrap_or("unknown")
                    .to_string();
                servers.push(DiscoveredServer {
                    name,
                    device_id: device_id.to_string(),
                    address,
                    port: service.get_port(),
                    app_version,
                });
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }
    let _ = daemon.shutdown();
    if servers.is_empty() {
        Err(AppError::new("offline", last_error))
    } else {
        Ok(servers)
    }
}

fn device_name() -> String {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        if cfg!(mobile) {
            if let Ok(output) = std::process::Command::new("getprop")
                .arg("ro.product.model")
                .output()
            {
                let model = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !model.is_empty() {
                    return format!("Android · {model}");
                }
            }
            return "Android".to_string();
        }
        std::env::var("HOSTNAME")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .map(|value| value.chars().take(40).collect())
            .unwrap_or_else(|| "Growlog".to_string())
    })
    .clone()
}

struct SyncOutcome {
    has_more: bool,
}

async fn sync_once(
    app: &AppHandle,
    http: &reqwest::Client,
    server: &DiscoveredServer,
    controller: &SyncController,
) -> Result<SyncOutcome, AppError> {
    let (request, scanned_through, since) = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
        let connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        let device_id = store::device_id(&connection)?;
        let (pull, push) = store::peer_state(&connection, &server.device_id)?;
        let vault_path = state
            .vault_path
            .read()
            .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
            .clone();
        let (changes, scanned) =
            store::pending_changes(&connection, &vault_path, &device_id, push, 50)?;
        (
            SyncRequest {
                protocol: PROTOCOL_VERSION,
                client: PeerInfo {
                    device_id,
                    name: device_name(),
                    app_version: app.package_info().version.to_string(),
                    platform: std::env::consts::OS.to_string(),
                },
                since: pull,
                changes,
                pairing_token: store::peer_token(&connection, &server.device_id)?,
            },
            scanned,
            pull,
        )
    };

    let has_outgoing = !request.changes.is_empty();
    let was_synced = controller.status().state == "synced";
    // Routine 2-second polls stay visually quiet. The "Synchronizing" state is
    // only surfaced when this device has something to send or when a fresh
    // connection is being established.
    if has_outgoing || !was_synced {
        controller.update_status(|status| {
            status.state = "syncing".to_string();
            status.message = if request.changes.is_empty() {
                format!("Checking {} for new changes…", server.name)
            } else {
                format!(
                    "Sending {} change(s) to {}…",
                    request.changes.len(),
                    server.name
                )
            };
            status.server_name = Some(server.name.clone());
            status.address = Some(server.address.to_string());
            status.port = Some(server.port);
        });
        controller.emit_status(app);
    }

    let started = Instant::now();
    let url = format!("http://{}:{}{}", server.address, server.port, SYNC_PATH);
    let response = http
        .post(&url)
        .json(&request)
        .send()
        .await
        .map_err(|error| {
            AppError::new(
                "network",
                format!("Could not reach {}: {error}", server.name),
            )
        })?;
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(AppError::new(
                "pairing",
                "Pairing is required. Open Settings to enter the desktop key.",
            ));
        }
        return Err(AppError::new(
            "network",
            format!(
                "{} rejected the sync request ({}): {}",
                server.name,
                status,
                body.chars().take(300).collect::<String>()
            ),
        ));
    }
    let response: SyncResponse = response
        .json()
        .await
        .map_err(|error| AppError::new("protocol", format!("Invalid sync response: {error}")))?;
    if response.protocol != PROTOCOL_VERSION {
        return Err(AppError::new(
            "protocol",
            "The desktop is running an incompatible Growlog sync protocol.",
        ));
    }
    if response.server.device_id != server.device_id {
        return Err(AppError::new(
            "protocol",
            "The discovered Growlog server identity changed.",
        ));
    }

    let (summary, pending) = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
        let mut connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        let vault_path = state
            .vault_path
            .read()
            .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
            .clone();
        let device_id = store::device_id(&connection)?;

        let summary =
            store::apply_changes(&mut connection, &vault_path, &device_id, &response.changes);

        // If the desktop database was reset, its cursor moves backwards. Start
        // from the beginning on the next pass instead of missing changes.
        let next_cursor = if response.cursor < since {
            response.cursor.max(0)
        } else {
            response.cursor
        };
        let push_through = response.ack_seq.max(scanned_through);
        store::record_peer_state(
            &connection,
            &server.device_id,
            &server.name,
            next_cursor,
            push_through,
        )?;
        let pending = store::count_pending(&connection, &device_id);
        (summary, pending)
    };

    let applied = summary.applied + summary.merged;
    if has_outgoing {
        // Give the compact indicator enough time to animate in instead of
        // flashing for a few milliseconds on a fast LAN request.
        let elapsed = started.elapsed();
        let minimum = Duration::from_millis(650);
        if elapsed < minimum {
            tokio::time::sleep(minimum - elapsed).await;
        }
    }
    controller.update_status(|status| {
        status.enabled = true;
        status.role = if cfg!(mobile) { "client" } else { "server" }.to_string();
        status.device_id = request.client.device_id.clone();
        status.server_name = Some(server.name.clone());
        status.peer_name = Some(server.name.clone());
        status.address = Some(server.address.to_string());
        status.port = Some(server.port);
        status.pending_changes = pending;
        status.last_synced_at = Some(crate::time::now_utc());
        let rejected = summary.rejected.len();
        if rejected > 0 {
            status.state = "error".to_string();
            status.message = format!(
                "Synced with {} · {} change(s) could not be applied",
                server.name, rejected
            );
        } else if !summary.rejected.is_empty() {
            status.state = "error".to_string();
            status.message = format!("Some changes were rejected by {}", server.name);
        } else {
            status.state = "synced".to_string();
            status.message = if applied > 0 || summary.conflicts > 0 {
                format!(
                    "Synced with {} · {} update(s){}",
                    server.name,
                    applied,
                    if summary.conflicts > 0 {
                        format!(" · {} conflict(s) preserved", summary.conflicts)
                    } else {
                        String::new()
                    }
                )
            } else {
                format!("Synced with {} · everything is up to date", server.name)
            };
        }
    });
    controller.emit_status(app);

    if applied > 0 || summary.conflicts > 0 {
        let _ = app.emit(
            SYNC_UPDATED_EVENT,
            serde_json::json!({
                "applied": applied,
                "conflicts": summary.conflicts,
            }),
        );
        let _ = app.emit(
            "growlog:tasks-changed",
            serde_json::json!({ "source": "lan-sync" }),
        );
    }

    Ok(SyncOutcome {
        has_more: response.has_more,
    })
}

fn run_backfill(app: &AppHandle) -> Result<(), AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    store::backfill(&mut connection)?;
    store::device_id(&connection)?;
    Ok(())
}

async fn wait(stop: &mut watch::Receiver<bool>, seconds: u64) {
    if *stop.borrow() {
        return;
    }
    tokio::select! {
        _ = tokio::time::sleep(Duration::from_secs(seconds)) => {}
        result = stop.changed() => {
            let _ = result;
        }
    }
}

/// Pair this installation with a desktop using a four-digit key. The resulting
/// token is stored locally and sent on subsequent sync requests, so the key is
/// only needed once.
pub async fn pair_with_pin(app: &AppHandle, pin: &str) -> Result<String, AppError> {
    if pin.len() != 4 || !pin.chars().all(|character| character.is_ascii_digit()) {
        return Err(AppError::new(
            "validation",
            "The pairing key must contain exactly four digits.",
        ));
    }
    let (local_device, local_name, app_version, platform) = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
        let connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        (
            store::device_id(&connection)?,
            device_name(),
            app.package_info().version.to_string(),
            std::env::consts::OS.to_string(),
        )
    };
    let discovery = tokio::task::spawn_blocking(|| discover(Duration::from_secs(3)))
        .await
        .map_err(|error| AppError::new("discovery", error.to_string()))??;
    let servers: Vec<_> = discovery
        .into_iter()
        .filter(|server| server.device_id != local_device)
        .collect();
    if servers.is_empty() {
        return Err(AppError::new(
            "offline",
            "No other Growlog device was found on this Wi-Fi network.",
        ));
    }
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(5))
        .build()
        .map_err(|error| AppError::new("network", error.to_string()))?;
    let mut last_error = "The pairing key was rejected.".to_string();
    let mut paired = Vec::new();
    for server in servers {
        let url = format!("http://{}:{}{}", server.address, server.port, PAIR_PATH);
        let response = http
            .post(&url)
            .json(&PairRequest {
                protocol: PROTOCOL_VERSION,
                client: PeerInfo {
                    device_id: local_device.clone(),
                    name: local_name.clone(),
                    app_version: app_version.clone(),
                    platform: platform.clone(),
                },
                pin: pin.to_string(),
            })
            .send()
            .await;
        let response = match response {
            Ok(response) => response,
            Err(error) => {
                last_error = format!("Could not reach {}: {error}", server.name);
                continue;
            }
        };
        if !response.status().is_success() {
            last_error = response
                .text()
                .await
                .unwrap_or_else(|_| "The pairing key was rejected.".to_string());
            continue;
        }
        let response: PairResponse = response
            .json()
            .await
            .map_err(|error| AppError::new("protocol", format!("Invalid pairing response: {error}")))?;
        if response.protocol != PROTOCOL_VERSION {
            return Err(AppError::new(
                "protocol",
                "The desktop is running an incompatible Growlog protocol.",
            ));
        }
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
        let connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        store::set_peer_token(&connection, &response.server.device_id, &response.token)?;
        store::record_peer_state(&connection, &response.server.device_id, &response.server.name, 0, 0)?;
        paired.push(response.server.name);
    }
    if paired.is_empty() {
        Err(AppError::new("pairing", last_error))
    } else {
        Ok(paired.join(", "))
    }
}

pub async fn run_client(app: AppHandle, mut stop: watch::Receiver<bool>) {
    let mobile = cfg!(mobile);
    let controller = match app.try_state::<AppState>() {
        Some(state) => state.sync.clone(),
        None => return,
    };
    let http = match reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .connect_timeout(Duration::from_secs(6))
        .user_agent(format!(
            "Growlog/{} (LAN sync)",
            app.package_info().version
        ))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            controller.update_status(|status| {
                status.state = "error".to_string();
                status.message = format!("Cannot create the sync client: {error}");
            });
            controller.emit_status(&app);
            return;
        }
    };

    let mut backfill_done = false;
    loop {
        if *stop.borrow() {
            break;
        }
        let (enabled, local_device) = {
            let Some(state) = app.try_state::<AppState>() else {
                break;
            };
            let Ok(connection) = state.db.lock() else {
                wait(&mut stop, 5).await;
                continue;
            };
            (
                super::lan_sync_enabled(&connection),
                store::device_id(&connection).unwrap_or_default(),
            )
        };
        if !enabled {
            controller.update_status(|status| {
                status.enabled = false;
                status.state = "offline".to_string();
                status.message = "LAN sync is turned off in Settings.".to_string();
            });
            controller.emit_status(&app);
            wait(&mut stop, 5).await;
            continue;
        }
        if !backfill_done {
            match run_backfill(&app) {
                Ok(()) => backfill_done = true,
                Err(error) => {
                    tracing::warn!("could not prepare the sync log: {error}");
                    wait(&mut stop, 5).await;
                    continue;
                }
            }
        }

        if mobile {
            controller.update_status(|status| {
                status.enabled = true;
                status.role = "client".to_string();
                status.state = "offline".to_string();
                status.message = "Looking for Growlog devices on your Wi-Fi network…".to_string();
                status.address = None;
                status.port = None;
                status.peer_name = None;
            });
            controller.emit_status(&app);
        }

        let discovery = tokio::task::spawn_blocking(|| discover(Duration::from_secs(2))).await;
        let mut servers = match discovery {
            Ok(Ok(servers)) => servers,
            Ok(Err(error)) => {
                if mobile {
                    controller.update_status(|status| {
                        status.state = "offline".to_string();
                        status.message = error.message.clone();
                        status.peer_name = None;
                    });
                    controller.emit_status(&app);
                }
                wait(&mut stop, 4).await;
                continue;
            }
            Err(error) => {
                tracing::warn!("LAN discovery worker failed: {error}");
                if mobile {
                    controller.update_status(|status| {
                        status.state = "error".to_string();
                        status.message = format!("Discovery worker failed: {error}");
                    });
                    controller.emit_status(&app);
                }
                wait(&mut stop, 4).await;
                continue;
            }
        };
        servers.retain(|server| server.device_id != local_device);

        if servers.is_empty() {
            if mobile {
                controller.update_status(|status| {
                    status.state = "offline".to_string();
                    status.message = "No other Growlog device is online on this Wi-Fi network."
                        .to_string();
                    status.peer_name = None;
                });
                controller.emit_status(&app);
            }
            wait(&mut stop, 4).await;
            continue;
        }

        let mut synced_any = false;
        let mut last_error: Option<AppError> = None;
        for server in &servers {
            if *stop.borrow() {
                break;
            }
            let mut pages = 0;
            loop {
                match sync_once(&app, &http, server, &controller).await {
                    Ok(outcome) => {
                        synced_any = true;
                        if !outcome.has_more || pages >= 8 {
                            break;
                        }
                        pages += 1;
                    }
                    Err(error) => {
                        tracing::info!("LAN sync with {} paused: {error}", server.name);
                        last_error = Some(error);
                        break;
                    }
                }
            }
        }

        if !synced_any && mobile {
            controller.update_status(|status| {
                let error = last_error
                    .as_ref()
                    .map(|error| error.message.clone())
                    .unwrap_or_else(|| "Could not reach a Growlog device.".to_string());
                let pairing = last_error
                    .as_ref()
                    .is_some_and(|error| error.code == "pairing");
                status.state = if pairing
                    || last_error
                        .as_ref()
                        .is_some_and(|error| error.code == "protocol")
                {
                    "error".to_string()
                } else {
                    "offline".to_string()
                };
                status.message = if pairing {
                    "Pairing required. Open Settings to enter the desktop key.".to_string()
                } else {
                    format!("Waiting for Growlog on your Wi-Fi… ({error})")
                };
                status.peer_name = None;
            });
            controller.emit_status(&app);
        }
        wait(&mut stop, if synced_any { 2 } else { 3 }).await;
    }
}
