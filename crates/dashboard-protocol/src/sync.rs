//! 同步线协议独立于 CLI 信封版本。推送时 server_seq 为空，拉取时由服务器填充。
pub use dashboard_domain::SyncOp;
use serde::{Deserialize, Serialize};

pub const PROTOCOL: &str = "sync.protocol/v1";
pub const MAX_OP_BYTES: usize = 64 * 1024;
pub const MAX_REQUEST_BYTES: usize = 2 * 1024 * 1024;
pub const DEFAULT_LIMIT: usize = 500;
pub const MAX_LIMIT: usize = 1000;

#[derive(Serialize, Deserialize)]
pub struct Health {
    pub version: String,
    pub protocol: String,
}

#[derive(Serialize, Deserialize)]
pub struct UploadRequest<T = SyncOp> {
    pub ops: Vec<T>,
}
#[derive(Serialize, Deserialize)]
pub struct Ack {
    pub op_id: String,
    pub server_seq: i64,
}
#[derive(Serialize, Deserialize)]
pub struct UploadResponse {
    pub acks: Vec<Ack>,
}
#[derive(Serialize, Deserialize)]
pub struct PullRequest {
    pub after: i64,
    pub limit: usize,
}
#[derive(Serialize, Deserialize)]
pub struct PullResponse {
    pub ops: Vec<SyncOp>,
}
#[derive(Serialize, Deserialize)]
pub struct ErrorBody {
    pub error: String,
}
