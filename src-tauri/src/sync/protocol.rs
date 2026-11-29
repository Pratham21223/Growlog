use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Bump only when the wire format changes incompatibly.
pub const PROTOCOL_VERSION: u32 = 1;
pub const SERVICE_TYPE: &str = "_growlog._tcp.local.";
pub const DEFAULT_PORT: u16 = 47_821;
pub const INFO_PATH: &str = "/growlog/v1/info";
pub const SYNC_PATH: &str = "/growlog/v1/sync";
pub const PAIR_PATH: &str = "/growlog/v1/pair";
pub const MAX_BODY_BYTES: usize = 40 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerInfo {
    pub device_id: String,
    pub name: String,
    pub app_version: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncChange {
    pub id: String,
    pub device_id: String,
    #[serde(default)]
    pub seq: i64,
    pub entity_type: String,
    pub entity_id: String,
    pub revision: i64,
    #[serde(default)]
    pub base_revision: i64,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub data: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRequest {
    pub protocol: u32,
    pub client: PeerInfo,
    #[serde(default)]
    pub since: i64,
    #[serde(default)]
    pub changes: Vec<SyncChange>,
    #[serde(default)]
    pub pairing_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RejectedChange {
    pub id: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResponse {
    pub protocol: u32,
    pub server: PeerInfo,
    #[serde(default)]
    pub ack_seq: i64,
    #[serde(default)]
    pub cursor: i64,
    #[serde(default)]
    pub changes: Vec<SyncChange>,
    #[serde(default)]
    pub has_more: bool,
    #[serde(default)]
    pub rejected: Vec<RejectedChange>,
    pub server_time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InfoResponse {
    pub protocol: u32,
    pub server: PeerInfo,
    pub sync_enabled: bool,
    pub pairing_required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairRequest {
    pub protocol: u32,
    pub client: PeerInfo,
    pub pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairResponse {
    pub protocol: u32,
    pub server: PeerInfo,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    /// "server", "client", or "disabled"
    pub role: String,
    /// one of "synced", "syncing", "offline", "error"
    pub state: String,
    pub message: String,
    pub enabled: bool,
    pub device_id: String,
    pub server_name: Option<String>,
    pub address: Option<String>,
    pub port: Option<u16>,
    pub peer_name: Option<String>,
    pub last_synced_at: Option<String>,
    pub pending_changes: i64,
    pub conflicts: i64,
    pub mobile: bool,
}

impl SyncStatus {
    pub fn initial(mobile: bool) -> Self {
        Self {
            role: if mobile { "client" } else { "server" }.to_string(),
            state: "offline".to_string(),
            message: if mobile {
                "Looking for Growlog on your Wi-Fi…".to_string()
            } else {
                "LAN sync is starting…".to_string()
            },
            enabled: true,
            device_id: String::new(),
            server_name: None,
            address: None,
            port: None,
            peer_name: None,
            last_synced_at: None,
            pending_changes: 0,
            conflicts: 0,
            mobile,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictSummary {
    pub id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub local_revision: i64,
    pub remote_revision: i64,
    pub created_at: String,
}
