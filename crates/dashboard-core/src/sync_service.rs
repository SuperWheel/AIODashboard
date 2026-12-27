//! 单轮同步。只在提交确认、回放一页或记录状态时持有写事务，网络 I/O 在事务外。
use crate::{blob_store, log_activity, snapshot, sync_merge, CoreError, CoreResult};
use chrono::Utc;
use dashboard_domain::Actor;
use dashboard_protocol::sync::*;
use dashboard_storage::{
    attachment_repo,
    settings_repo::{get, set},
    sync_repo, with_tx,
};
use rusqlite::Connection;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::json;
use std::{io::Read, path::Path, time::Duration};

const URL: &str = "sync.url";
const TOKEN: &str = "sync.token";
const CURSOR: &str = "sync.cursor";
const SUCCESS: &str = "sync.last_success_at";
const ERROR: &str = "sync.last_error";
const PAGE: usize = 64;
const INCOMPATIBLE: &str = "同步协议不兼容，需 sync.protocol/v1，请升级客户端或服务端";

#[derive(Debug, Serialize)]
pub struct SyncConfig {
    pub url: Option<String>,
    pub token_set: bool,
}
#[derive(Debug, Serialize)]
pub struct SyncStatus {
    pub pending_count: i64,
    pub cursor: i64,
    pub last_success_at: Option<String>,
    pub last_error: Option<String>,
}

fn unavailable(msg: &str) -> CoreError {
    CoreError::Unavailable(msg.into())
}

fn base_url(raw: &str) -> CoreResult<String> {
    let invalid = || {
        CoreError::Validation("同步地址须使用 HTTPS，HTTP 仅允许 localhost、127.0.0.1 或 [::1]，不能包含凭据、查询或片段".into())
    };
    let url = url::Url::parse(raw).map_err(|_| invalid())?;
    let (scheme, rest) = raw.split_once("://").ok_or_else(invalid)?;
    let authority = rest.split('/').next().ok_or_else(invalid)?;
    let local = ["localhost", "127.0.0.1", "[::1]"].iter().any(|host| {
        authority
            .strip_prefix(host)
            .is_some_and(|tail| tail.is_empty() || tail.starts_with(':'))
            && url.host_str() == Some(*host)
    });
    if !(scheme == "https" || scheme == "http" && local)
        || !url.has_host()
        || authority.is_empty()
        || authority.contains('@')
        || raw.contains('\\')
        || raw.chars().any(char::is_control)
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(invalid());
    }
    Ok(url.as_str().trim_end_matches('/').into())
}

pub fn config_get(c: &Connection) -> CoreResult<SyncConfig> {
    Ok(SyncConfig {
        url: get(c, URL)?,
        token_set: get(c, TOKEN)?.is_some_and(|t| !t.is_empty()),
    })
}

pub fn config_set(c: &Connection, url: &str, token: &str, actor: Actor) -> CoreResult<SyncConfig> {
    let url = base_url(url)?;
    if token.is_empty() || token.len() > 4096 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(CoreError::Validation("同步令牌格式错误".into()));
    }
    let changed = with_tx(c, |tx| -> CoreResult<bool> {
        if get(tx, URL)?.as_ref() == Some(&url) && get(tx, TOKEN)?.as_deref() == Some(token) {
            return Ok(false);
        }
        set(tx, URL, &url)?;
        set(tx, TOKEN, token)?;
        // 服务器序号只在原空间有效。重发本地日志，永不把远端日志当成本机变更上传。
        sync_repo::reset_sequences(tx)?;
        set(tx, CURSOR, "0")?;
        set(tx, SUCCESS, "")?;
        set(tx, ERROR, "")?;
        log_activity(
            tx,
            Utc::now(),
            actor,
            "sync.config",
            "sync",
            None,
            &json!({}),
        );
        Ok(true)
    })?;
    if changed {
        snapshot::refresh(c);
    }
    config_get(c)
}

fn cursor(c: &Connection) -> CoreResult<i64> {
    get(c, CURSOR)?.map_or(Ok(0), |v| {
        v.parse().map_err(|_| unavailable("同步游标无效"))
    })
}
pub fn status(c: &Connection) -> CoreResult<SyncStatus> {
    Ok(SyncStatus {
        pending_count: sync_repo::pending_count(c)?,
        cursor: cursor(c)?,
        last_success_at: get(c, SUCCESS)?.filter(|s| !s.is_empty()),
        last_error: get(c, ERROR)?.filter(|s| !s.is_empty()),
    })
}

// 私有且不实现 Debug 或 Serialize。绝不传播网络库、响应体或 JSON 的原始错误。
struct Client {
    url: String,
    token: String,
    agent: ureq::Agent,
}

fn response(result: Result<ureq::Response, ureq::Error>) -> CoreResult<ureq::Response> {
    match result {
        Ok(r) if (200..300).contains(&r.status()) => Ok(r),
        Err(ureq::Error::Status(401, _)) => Err(unavailable("同步鉴权失败，请检查令牌")),
        Err(ureq::Error::Status(413, _)) => Err(unavailable("同步请求过大")),
        Err(ureq::Error::Status(code, _)) => Err(unavailable(&format!("同步服务返回 HTTP {code}"))),
        _ => Err(unavailable("无法连接同步服务或发生重定向")),
    }
}
fn read(r: ureq::Response, limit: u64) -> CoreResult<Vec<u8>> {
    let mut bytes = Vec::new();
    r.into_reader()
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| unavailable("读取同步响应失败"))?;
    if bytes.len() as u64 > limit {
        return Err(unavailable("同步响应过大"));
    }
    Ok(bytes)
}
fn decode<T: DeserializeOwned>(r: ureq::Response, limit: usize) -> CoreResult<T> {
    serde_json::from_slice(&read(r, limit as u64)?).map_err(|_| unavailable("同步响应格式错误"))
}

impl Client {
    fn new(c: &Connection) -> CoreResult<Self> {
        let missing = || unavailable("请先配置同步地址和令牌");
        let (url, token) = with_tx(c, |tx| -> CoreResult<_> {
            Ok((
                get(tx, URL)?.ok_or_else(missing)?,
                get(tx, TOKEN)?.ok_or_else(missing)?,
            ))
        })?;
        Ok(Self {
            url: base_url(&url)?,
            token,
            agent: ureq::AgentBuilder::new()
                .redirects(0)
                .timeout(Duration::from_secs(30))
                .build(),
        })
    }
    fn check(&self, c: &Connection) -> CoreResult<()> {
        if get(c, URL)?.as_ref() != Some(&self.url) || get(c, TOKEN)?.as_ref() != Some(&self.token)
        {
            return Err(unavailable("同步配置已更改，请重新同步"));
        }
        Ok(())
    }
    fn request(&self, method: &str, path: &str) -> ureq::Request {
        self.agent
            .request(method, &format!("{}/v1/{path}", self.url))
            .set("Authorization", &format!("Bearer {}", self.token))
    }
    fn health(&self) -> CoreResult<Health> {
        decode(
            response(self.agent.get(&format!("{}/v1/health", self.url)).call())?,
            4096,
        )
    }
    fn upload(&self, c: &Connection) -> CoreResult<()> {
        // 最多 31 条 64 KiB 操作，给 JSON 外层和分隔符预留空间。
        let mut remaining = sync_repo::pending_count(c)? as usize;
        while remaining > 0 {
            let ops = with_tx(c, |tx| -> CoreResult<_> {
                self.check(tx)?;
                Ok(sync_repo::pending(
                    tx,
                    remaining.min(MAX_REQUEST_BYTES / MAX_OP_BYTES - 1),
                )?)
            })?;
            if ops.is_empty() {
                break;
            }
            remaining -= ops.len();
            let batch = UploadRequest { ops };
            let bytes = serde_json::to_vec(&batch).map_err(|_| unavailable("同步编码失败"))?;
            if bytes.len() > MAX_REQUEST_BYTES {
                return Err(unavailable("同步请求过大"));
            }
            let result = self
                .request("POST", "ops")
                .set("Content-Type", "application/json")
                .send_bytes(&bytes);
            let reply: UploadResponse = decode(response(result)?, MAX_OP_BYTES)?;
            if reply.acks.len() != batch.ops.len() {
                return Err(unavailable("同步确认数量不符"));
            }
            with_tx(c, |tx| -> CoreResult<()> {
                self.check(tx)?;
                for (op, ack) in batch.ops.iter().zip(reply.acks) {
                    if ack.op_id != op.op_id || ack.server_seq <= 0 {
                        return Err(unavailable("同步确认无效"));
                    }
                    sync_repo::confirm(tx, &ack.op_id, ack.server_seq)?;
                }
                Ok(())
            })?;
        }
        Ok(())
    }
    fn pull(&self, c: &Connection) -> CoreResult<()> {
        let mut page = PullRequest {
            after: cursor(c)?,
            limit: PAGE,
        };
        loop {
            let path = format!("ops?after={}&limit={}", page.after, page.limit);
            let batch: PullResponse = decode(
                response(self.request("GET", &path).call())?,
                (MAX_OP_BYTES + 1024) * PAGE,
            )?;
            if batch.ops.is_empty() {
                return Ok(());
            }
            if batch.ops.len() > page.limit {
                return Err(unavailable("超出同步分页上限"));
            }
            for op in &batch.ops {
                page.after = op
                    .server_seq
                    .filter(|seq| *seq > page.after)
                    .ok_or_else(|| unavailable("同步序号无效"))?;
            }
            sync_merge::apply_remote_page(c, &batch.ops, |tx| {
                self.check(tx)?;
                if cursor(tx)? < page.after {
                    set(tx, CURSOR, &page.after.to_string())?;
                }
                Ok(())
            })?;
            if batch.ops.len() < page.limit {
                return Ok(());
            }
        }
    }
    fn images(&self, c: &Connection, dir: &Path) -> CoreResult<()> {
        self.check(c)?;
        let mut missing = false;
        for hash in attachment_repo::image_hashes(c)? {
            if !blob_store::valid_hash(&hash) {
                return Err(unavailable("图片哈希无效"));
            }
            let path = format!("blobs/{hash}");
            if let Ok(bytes) = blob_store::read(dir, &hash) {
                match self.request("HEAD", &path).call() {
                    Err(ureq::Error::Status(404, _)) => {
                        let info = blob_store::inspect(&bytes)?;
                        response(
                            self.request("PUT", &path)
                                .set("Content-Type", info.mime)
                                .send_bytes(&bytes),
                        )?;
                    }
                    other => {
                        response(other)?;
                    }
                }
            } else {
                match self.request("GET", &path).call() {
                    Err(ureq::Error::Status(404, _)) => missing = true,
                    other => {
                        let bytes = read(response(other)?, blob_store::MAX_BYTES)?;
                        blob_store::put_verified(dir, &hash, &bytes)?;
                    }
                }
            }
        }
        if missing {
            return Err(unavailable("部分图片尚未上传，请稍后重试"));
        }
        Ok(())
    }
    fn sync(&self, c: &Connection, dir: &Path) -> CoreResult<SyncStatus> {
        self.upload(c)?;
        self.pull(c)?;
        self.images(c, dir)?;
        with_tx(c, |tx| -> CoreResult<_> {
            self.check(tx)?;
            set(tx, SUCCESS, &Utc::now().to_rfc3339())?;
            set(tx, ERROR, "")?;
            status(tx)
        })
    }
}

fn sanitized(error: CoreError) -> CoreError {
    match error {
        CoreError::Unavailable(msg) => unavailable(&msg),
        _ => unavailable("同步数据校验或存储失败"),
    }
}

pub fn run_once(c: &Connection, dir: &Path) -> CoreResult<SyncStatus> {
    let client = Client::new(c).map_err(sanitized)?;
    let result = match client.health() {
        Ok(health) if health.protocol != PROTOCOL => return Err(unavailable(INCOMPATIBLE)),
        Ok(_) => client.sync(c, dir),
        Err(e) => Err(e),
    }
    .map_err(sanitized);
    if let Err(CoreError::Unavailable(msg)) = &result {
        // 保留已提交的确认和分页进度，旧请求不能覆盖新配置的状态。
        let _ = with_tx(c, |tx| -> CoreResult<()> {
            client.check(tx)?;
            set(tx, ERROR, msg)?;
            Ok(())
        });
    }
    result
}
