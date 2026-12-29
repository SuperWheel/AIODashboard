//! 单轮同步。只在提交确认、回放一页或记录状态时持有写事务，网络 I/O 在事务外。
use crate::{blob_store, log_activity, snapshot, sync_merge, CoreError, CoreResult};
use chrono::{DateTime, TimeDelta, Utc};
use dashboard_domain::Actor;
use dashboard_protocol::sync::*;
use dashboard_storage::{
    attachment_repo,
    settings_repo::{get, set},
    sync_repo, with_tx,
};
use rusqlite::Connection;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Read,
    path::Path,
    time::Duration,
};

const URL: &str = "sync.url";
const TOKEN: &str = "sync.token";
const CURSOR: &str = "sync.cursor";
const SUCCESS: &str = "sync.last_success_at";
const ERROR: &str = "sync.last_error";
const IMAGES: &str = "sync.images";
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
    /// 同步成功但还缺图片时也有内容，此时 `last_success_at` 照常更新。
    pub last_error: Option<String>,
}

/// 图片核对进度，只对当前地址和令牌有效。丢失或读不懂时从头核对。
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct ImageState {
    /// 已确认在服务器上的图片
    stored: BTreeSet<String>,
    /// 服务器和本机都没有的图片
    missing: BTreeMap<String, Retry>,
    /// 上次发现服务器数据重置时的游标。新序号追上它之前不重复清空。
    reset_at: i64,
}

#[derive(Clone, Serialize, Deserialize)]
struct Retry {
    attempts: u32,
    at: DateTime<Utc>,
}

impl ImageState {
    fn load(c: &Connection) -> CoreResult<Self> {
        Ok(get(c, IMAGES)?
            .and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default())
    }
    fn save(&self, c: &Connection) -> CoreResult<()> {
        let value = serde_json::to_string(self).map_err(|_| unavailable("同步编码失败"))?;
        if get(c, IMAGES)?.as_ref() != Some(&value) {
            set(c, IMAGES, &value)?;
        }
        Ok(())
    }
}

impl Retry {
    /// 依次等 1、2、4……分钟，最长 1 小时。对方多半正在上传，所以头几次隔得近。
    fn after(previous: Option<&Self>, now: DateTime<Utc>) -> Self {
        let attempts = previous.map_or(0, |r| r.attempts).saturating_add(1);
        let minutes = (1_i64 << (attempts - 1).min(6)).min(60);
        Self {
            attempts,
            at: now + TimeDelta::minutes(minutes),
        }
    }
    /// 系统时间往回拨过时，不按过远的时间等。
    fn waiting(&self, now: DateTime<Utc>) -> bool {
        now < self.at && self.at - now <= TimeDelta::hours(1)
    }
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
        set(tx, IMAGES, "")?;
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
                let cursor = cursor(tx)?;
                let mut restarted = false;
                for (op, ack) in batch.ops.iter().zip(reply.acks) {
                    if ack.op_id != op.op_id || ack.server_seq <= 0 {
                        return Err(unavailable("同步确认无效"));
                    }
                    restarted |= ack.server_seq <= cursor;
                    sync_repo::confirm(tx, &ack.op_id, ack.server_seq)?;
                }
                // 新变更的序号本应大于游标，否则服务器数据重置过，图片也可能没了。
                // 误判只会多核对一遍。
                if restarted && ImageState::load(tx)?.reset_at != cursor {
                    ImageState {
                        reset_at: cursor,
                        ..Default::default()
                    }
                    .save(tx)?;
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
    /// 补传或补下一张图片，返回服务器上是否已有。
    fn image(&self, dir: &Path, hash: &str, local: Option<Vec<u8>>) -> CoreResult<bool> {
        let path = format!("blobs/{hash}");
        if let Some(bytes) = local {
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
                Err(ureq::Error::Status(404, _)) => return Ok(false),
                other => {
                    let bytes = read(response(other)?, blob_store::MAX_BYTES)?;
                    blob_store::put_verified(dir, hash, &bytes)?;
                }
            }
        }
        Ok(true)
    }
    /// 只处理还没确认的图片，返回两边都没有的张数。
    fn images(&self, c: &Connection, dir: &Path, now: DateTime<Utc>) -> CoreResult<usize> {
        self.check(c)?;
        let hashes: BTreeSet<_> = attachment_repo::image_hashes(c)?.into_iter().collect();
        let known = ImageState::load(c)?;
        let mut checked = Vec::new();
        let result = hashes.iter().try_for_each(|hash| -> CoreResult<()> {
            if !blob_store::valid_hash(hash) {
                return Err(unavailable("图片哈希无效"));
            }
            if known.stored.contains(hash) && blob_store::present(dir, hash) {
                return Ok(());
            }
            let local = blob_store::read(dir, hash).ok();
            let retry = known.missing.get(hash);
            if local.is_none() && retry.is_some_and(|r| r.waiting(now)) {
                return Ok(());
            }
            let found = self.image(dir, hash, local)?;
            checked.push((hash, (!found).then(|| Retry::after(retry, now))));
            Ok(())
        });
        // 中途失败也记下已经确认的。重新读取再合并，不覆盖别的进程记的进度。
        let missing = with_tx(c, |tx| -> CoreResult<_> {
            self.check(tx)?;
            let mut state = ImageState::load(tx)?;
            for (hash, retry) in checked {
                if let Some(retry) = retry {
                    state.stored.remove(hash);
                    state.missing.insert(hash.clone(), retry);
                } else {
                    state.missing.remove(hash);
                    state.stored.insert(hash.clone());
                }
            }
            state.stored.retain(|hash| hashes.contains(hash));
            state.missing.retain(|hash, _| hashes.contains(hash));
            state.save(tx)?;
            Ok(state.missing.len())
        })?;
        result.map(|()| missing)
    }
    fn sync(&self, c: &Connection, dir: &Path, now: DateTime<Utc>) -> CoreResult<SyncStatus> {
        self.upload(c)?;
        self.pull(c)?;
        // 缺图要等有原图的设备上传，不算这次同步失败，只留一句提示。
        let notice = match self.images(c, dir, now)? {
            0 => String::new(),
            n => format!("部分图片尚未上传（{n} 张），稍后会自动重试"),
        };
        with_tx(c, |tx| -> CoreResult<_> {
            self.check(tx)?;
            set(tx, SUCCESS, &now.to_rfc3339())?;
            set(tx, ERROR, &notice)?;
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
    run_once_at(c, dir, Utc::now())
}

/// `now` 决定缺图何时重试，也记作成功时间。
pub fn run_once_at(c: &Connection, dir: &Path, now: DateTime<Utc>) -> CoreResult<SyncStatus> {
    let client = Client::new(c).map_err(sanitized)?;
    let result = match client.health() {
        Ok(health) if health.protocol != PROTOCOL => return Err(unavailable(INCOMPATIBLE)),
        Ok(_) => client.sync(c, dir, now),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_image_retry_backs_off_to_one_hour() {
        let now = Utc::now();
        let mut retry = None;
        let mut waits = Vec::new();
        for _ in 0..8 {
            let next = Retry::after(retry.as_ref(), now);
            waits.push((next.at - now).num_minutes());
            retry = Some(next);
        }
        assert_eq!(waits, [1, 2, 4, 8, 16, 32, 60, 60]);
        let last = Retry {
            attempts: u32::MAX,
            at: now,
        };
        assert_eq!(Retry::after(Some(&last), now).attempts, u32::MAX);
        assert!(!last.waiting(now));
    }
}
