use std::net::{IpAddr, Ipv4Addr, SocketAddr};

use axum::extract::DefaultBodyLimit;
use axum::extract::{Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mdns_sd::{ServiceDaemon, ServiceInfo};
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::error::AppError;
use crate::state::AppState;

use super::protocol::{
    INFO_PATH, InfoResponse, MAX_BODY_BYTES, PAIR_PATH, PairRequest, PairResponse, PROTOCOL_VERSION,
    PeerInfo, SERVICE_TYPE, SYNC_PATH, SyncRequest, SyncResponse,
};
use super::{SYNC_STATUS_EVENT, SYNC_UPDATED_EVENT, store};

#[derive(Clone)]
struct ServerState {
    app: AppHandle,
    info: PeerInfo,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiErrorBody {
    error: String,
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn bad(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: message.into(),
        }
    }

    fn unauthorized(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            message: message.into(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(ApiErrorBody {
                error: self.message,
            }),
        )
            .into_response()
    }
}

fn api_error(error: AppError) -> ApiError {
    ApiError::bad(error.to_string())
}

fn tokens_equal(expected: &str, provided: &str) -> bool {
    if expected.len() != provided.len() {
        return false;
    }
    expected
        .bytes()
        .zip(provided.bytes())
        .fold(0u8, |difference, (left, right)| difference | (left ^ right))
        == 0
}

fn pairing_is_valid(
    app: &AppHandle,
    client: &PeerInfo,
    token: Option<&str>,
) -> Result<bool, AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    if !store::pairing_required(&connection) {
        return Ok(true);
    }
    let Some(expected) = store::peer_token(&connection, &client.device_id)? else {
        return Ok(false);
    };
    let Some(provided) = token else {
        return Ok(false);
    };
    Ok(tokens_equal(&expected, provided))
}

async fn reject_browser_requests(request: Request, next: Next) -> Response {
    if request.headers().contains_key(header::ORIGIN)
        || request.headers().contains_key("sec-fetch-site")
    {
        return (StatusCode::FORBIDDEN, "Browser requests are not allowed.").into_response();
    }
    next.run(request).await
}

fn private_ipv4() -> Option<Ipv4Addr> {
    let interfaces = if_addrs::get_if_addrs().ok()?;
    let mut candidates = Vec::new();
    for interface in interfaces {
        if interface.is_loopback() {
            continue;
        }
        let IpAddr::V4(address) = interface.ip() else {
            continue;
        };
        if !is_private_lan(address) {
            continue;
        }
        let name = interface.name.to_ascii_lowercase();
        let virtual_interface = [
            "docker",
            "br-",
            "veth",
            "virbr",
            "incus",
            "lxc",
            "tun",
            "tap",
            "tailscale",
            "zt",
            "wg",
            "utun",
            "vmnet",
            "vbox",
        ]
        .iter()
        .any(|needle| name.contains(needle));
        if virtual_interface {
            continue;
        }
        let score = if name.starts_with("wl") || name.starts_with("wlan") {
            3
        } else if name.starts_with("en") || name.starts_with("eth") {
            2
        } else {
            1
        };
        candidates.push((score, address));
    }
    candidates.sort_by_key(|(score, address)| (std::cmp::Reverse(*score), *address));
    candidates.first().map(|(_, address)| *address)
}

fn is_private_lan(address: Ipv4Addr) -> bool {
    address.is_private()
        || address.is_link_local()
        || (address.octets()[0] == 100 && (64..=127).contains(&address.octets()[1]))
}

fn hostname() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| {
            std::fs::read_to_string("/etc/hostname")
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        })
        .unwrap_or_else(|| "growlog".to_string())
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-')
        .take(40)
        .collect::<String>()
}

fn build_info(app: &AppHandle, device_id: String) -> PeerInfo {
    PeerInfo {
        device_id,
        name: if cfg!(mobile) {
            "Android".to_string()
        } else {
            hostname()
        },
        app_version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

async fn handle_info(State(state): State<ServerState>) -> Json<InfoResponse> {
    let (enabled, pairing_required) = state
        .app
        .try_state::<AppState>()
        .and_then(|app_state| {
            app_state.db.lock().ok().map(|connection| {
                (
                    super::lan_sync_enabled(&connection),
                    store::pairing_required(&connection),
                )
            })
        })
        .unwrap_or((true, false));
    Json(InfoResponse {
        protocol: PROTOCOL_VERSION,
        server: state.info.clone(),
        sync_enabled: enabled,
        pairing_required,
    })
}

fn process_sync(
    app: &AppHandle,
    info: PeerInfo,
    request: SyncRequest,
) -> Result<SyncResponse, AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    let vault_path = state
        .vault_path
        .read()
        .map_err(|_| AppError::new("vault_lock", "The vault path lock is poisoned."))?
        .clone();
    let mut connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    let local_device = store::device_id(&connection)?;
    if request.client.device_id == local_device {
        return Err(AppError::new(
            "validation",
            "A device cannot synchronize with itself.",
        ));
    }

    let summary = store::apply_changes(
        &mut connection,
        &vault_path,
        &local_device,
        &request.changes,
    );
    let (changes, cursor, has_more) = store::feed_changes(
        &connection,
        &vault_path,
        request.since.max(0),
        &request.client.device_id,
        100,
    )?;
    let ack_seq = request
        .changes
        .iter()
        .map(|change| change.seq)
        .max()
        .unwrap_or(0);
    store::record_peer_state(
        &connection,
        &request.client.device_id,
        &request.client.name,
        cursor,
        0,
    )?;

    state.sync.update_status(|status| {
        status.state = if summary.rejected.is_empty() {
            "synced".to_string()
        } else {
            "error".to_string()
        };
        status.message = if summary.rejected.is_empty() {
            format!("Synced with {}", request.client.name)
        } else {
            format!(
                "Synced with {} · {} change(s) rejected",
                request.client.name,
                summary.rejected.len()
            )
        };
        status.peer_name = Some(request.client.name.clone());
        status.last_synced_at = Some(crate::time::now_utc());
        status.server_name = Some(info.name.clone());
        status.role = "server".to_string();
    });
    state.sync.emit_status(app);
    if summary.applied > 0 || summary.conflicts > 0 {
        let _ = app.emit(
            SYNC_UPDATED_EVENT,
            json!({
                "applied": summary.applied,
                "conflicts": summary.conflicts,
            }),
        );
        // The sync event only reaches the webview that owns the server. Emit
        // the normal task-change broadcast as well so the sticky note and any
        // other open window refresh immediately, even when the main window is
        // hidden in the tray.
        let _ = app.emit("growlog:tasks-changed", json!({ "source": "lan-sync" }));
    }

    Ok(SyncResponse {
        protocol: PROTOCOL_VERSION,
        server: info,
        ack_seq,
        cursor,
        changes,
        has_more,
        rejected: summary
            .rejected
            .into_iter()
            .map(|(id, error)| super::protocol::RejectedChange { id, error })
            .collect(),
        server_time: crate::time::now_utc(),
    })
}

async fn handle_sync(
    State(state): State<ServerState>,
    Json(request): Json<SyncRequest>,
) -> Result<Json<SyncResponse>, ApiError> {
    if request.protocol != PROTOCOL_VERSION {
        return Err(ApiError::bad(format!(
            "Unsupported sync protocol {}. Expected {}.",
            request.protocol, PROTOCOL_VERSION
        )));
    }
    if request.changes.len() > 500 {
        return Err(ApiError::bad("Too many changes in one request."));
    }
    if request.client.device_id.trim().is_empty() || request.client.name.len() > 80 {
        return Err(ApiError::bad("Invalid client identity."));
    }
    if !pairing_is_valid(&state.app, &request.client, request.pairing_token.as_deref())
        .map_err(api_error)?
    {
        return Err(ApiError::unauthorized("pairing_required"));
    }
    let app = state.app.clone();
    let info = state.info.clone();
    let response = tokio::task::spawn_blocking(move || process_sync(&app, info, request))
        .await
        .map_err(|error| ApiError::bad(format!("Sync worker failed: {error}")))?
        .map_err(api_error)?;
    Ok(Json(response))
}

fn pair_client(
    app: &AppHandle,
    info: PeerInfo,
    request: PairRequest,
) -> Result<PairResponse, AppError> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
    let connection = state
        .db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    if !store::pairing_required(&connection) {
        return Err(AppError::new("validation", "Pairing is not enabled."));
    }
    let pin = store::pairing_pin(&connection)
        .ok_or_else(|| AppError::new("validation", "No pairing key is configured."))?;
    if !tokens_equal(&pin, &request.pin) {
        return Err(AppError::new("pairing", "The pairing key is incorrect."));
    }
    let token = store::random_pairing_token();
    store::set_peer_token(&connection, &request.client.device_id, &token)?;
    Ok(PairResponse {
        protocol: PROTOCOL_VERSION,
        server: info,
        token,
    })
}

async fn handle_pair(
    State(state): State<ServerState>,
    Json(request): Json<PairRequest>,
) -> Result<Json<PairResponse>, ApiError> {
    if request.protocol != PROTOCOL_VERSION {
        return Err(ApiError::bad(format!(
            "Unsupported sync protocol {}. Expected {}.",
            request.protocol, PROTOCOL_VERSION
        )));
    }
    if request.client.device_id.trim().is_empty() || request.client.name.len() > 80 {
        return Err(ApiError::bad("Invalid client identity."));
    }
    if request.pin.len() != 4 || !request.pin.chars().all(|character| character.is_ascii_digit()) {
        return Err(ApiError::bad("The pairing key must contain four digits."));
    }
    let app = state.app.clone();
    let info = state.info.clone();
    let result = tokio::task::spawn_blocking(move || pair_client(&app, info, request))
        .await
        .map_err(|error| ApiError::bad(format!("Pairing worker failed: {error}")))?;
    match result {
        Ok(response) => Ok(Json(response)),
        Err(error) if error.code == "pairing" => {
            tokio::time::sleep(std::time::Duration::from_millis(750)).await;
            Err(ApiError::unauthorized(error.message))
        }
        Err(error) => Err(ApiError::bad(error.to_string())),
    }
}

fn router(state: ServerState) -> Router {
    Router::new()
        .route(INFO_PATH, get(handle_info))
        .route(SYNC_PATH, post(handle_sync))
        .route(PAIR_PATH, post(handle_pair))
        .fallback(|| async { (StatusCode::NOT_FOUND, "Not found") })
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(middleware::from_fn(reject_browser_requests))
        .layer(middleware::from_fn(
            |request: Request, next: Next| async move {
                let mut response = next.run(request).await;
                response
                    .headers_mut()
                    .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
                response.headers_mut().insert(
                    header::X_CONTENT_TYPE_OPTIONS,
                    HeaderValue::from_static("nosniff"),
                );
                response
            },
        ))
        .with_state(state)
}

async fn register_mdns(
    info: &PeerInfo,
    address: Ipv4Addr,
    port: u16,
) -> Result<ServiceDaemon, AppError> {
    let daemon = ServiceDaemon::new()
        .map_err(|error| AppError::new("mdns", format!("Cannot start mDNS: {error}")))?;
    let host = format!(
        "growlog-{}.local.",
        &info.device_id[..info.device_id.len().min(20)]
    );
    let instance = format!("{} on {}", "Growlog", info.name);
    let service = ServiceInfo::new(
        SERVICE_TYPE,
        &instance,
        &host,
        address.to_string().as_str(),
        port,
        &[
            ("app".to_string(), "growlog".to_string()),
            ("protocol".to_string(), PROTOCOL_VERSION.to_string()),
            ("device".to_string(), info.device_id.clone()),
            ("name".to_string(), info.name.clone()),
            ("version".to_string(), info.app_version.clone()),
        ][..],
    )
    .map_err(|error| AppError::new("mdns", format!("Cannot build mDNS service: {error}")))?;
    daemon
        .register(service)
        .map_err(|error| AppError::new("mdns", format!("Cannot advertise Growlog: {error}")))?;
    Ok(daemon)
}

async fn bind_server(address: Ipv4Addr) -> Result<tokio::net::TcpListener, AppError> {
    let preferred = SocketAddr::new(IpAddr::V4(address), super::protocol::DEFAULT_PORT);
    match tokio::net::TcpListener::bind(preferred).await {
        Ok(listener) => Ok(listener),
        Err(error) => {
            tracing::warn!(
                %preferred,
                %error,
                "Growlog sync port unavailable; choosing an ephemeral port"
            );
            let fallback = SocketAddr::new(IpAddr::V4(address), 0);
            tokio::net::TcpListener::bind(fallback)
                .await
                .map_err(|error| AppError::new("network", format!("Cannot bind LAN sync: {error}")))
        }
    }
}

pub async fn run_desktop(app: AppHandle, mut stop: watch::Receiver<bool>) -> Result<(), AppError> {
    let controller = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
        let mut connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        store::backfill(&mut connection)?;
        state.sync.clone()
    };

    let Some(address) = private_ipv4() else {
        return Err(AppError::new(
            "network",
            "No private Wi-Fi or LAN address was found. Connect this computer to the same Wi-Fi network as your Android device.",
        ));
    };
    let device_id = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::new("state", "Application state is unavailable."))?;
        let connection = state
            .db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        store::device_id(&connection)?
    };
    let info = build_info(&app, device_id.clone());
    let listener = bind_server(address).await?;
    let port = listener.local_addr()?.port();
    let mdns = register_mdns(&info, address, port).await?;

    controller.update_status(|status| {
        status.enabled = true;
        status.role = "server".to_string();
        status.state = "synced".to_string();
        status.device_id = device_id.clone();
        status.server_name = Some(info.name.clone());
        status.address = Some(address.to_string());
        status.port = Some(port);
        status.message = format!("LAN sync ready on {}:{}", address, port);
    });
    controller.emit_status(&app);
    tracing::info!(%address, port, "LAN sync server listening");

    let server_state = ServerState {
        app: app.clone(),
        info,
    };
    let app_router = router(server_state);
    let mut shutdown = stop.clone();
    let serve = axum::serve(listener, app_router).with_graceful_shutdown(async move {
        loop {
            if *shutdown.borrow() {
                break;
            }
            if shutdown.changed().await.is_err() {
                break;
            }
        }
    });

    let result = tokio::select! {
        result = serve => result.map_err(|error| AppError::new("network", format!("LAN sync server error: {error}"))),
        _ = async {
            loop {
                if *stop.borrow() {
                    break;
                }
                if stop.changed().await.is_err() {
                    break;
                }
            }
        } => Ok(()),
    };

    let _ = mdns.shutdown();
    let _ = app.emit(SYNC_STATUS_EVENT, controller.status());
    result
}
