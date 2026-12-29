use crate::{
    engine::lock,
    provider::{self, Providers, Target, LEVELS, OFFICIAL},
    *,
};
use dashboard_core::{CoreError, CoreResult};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use ErrorCode::*;

pub struct FileSettings(PathBuf);
impl FileSettings {
    pub fn new(dir: impl AsRef<Path>) -> Self {
        Self(dir.as_ref().join("providers.json"))
    }

    // 缺文件使用默认设置，损坏时由调用方决定是否隔离文件。
    fn read_validated(&self) -> CoreResult<Option<Settings>> {
        let bytes = match fs::read(&self.0) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Some(Settings::default()))
            }
            _ => return Err(storage_error()),
        };
        Ok(serde_json::from_slice::<Settings>(&bytes)
            .ok()
            .and_then(|mut s| {
                s.validate().ok()?;
                Some(s)
            }))
    }

    /// 只投影公开字段，不调用会查询密钥存储的 Providers::settings。
    pub fn current_model(&self) -> CoreResult<Value> {
        let settings = self.read_validated()?.ok_or_else(storage_error)?;
        let data = serde_json::to_value(settings).map_err(|_| storage_error())?;
        let id = data["service_id"].as_str().ok_or_else(storage_error)?;
        let (name, model) = if id == OFFICIAL {
            ("DeepSeek 官方", &data["official_model"])
        } else {
            let row = data["services"]
                .as_array()
                .and_then(|rows| rows.iter().find(|r| r["id"] == id))
                .ok_or_else(storage_error)?;
            (
                row["name"].as_str().ok_or_else(storage_error)?,
                &row["model"],
            )
        };
        Ok(json!({
            "service_id":id, "service_name":name, "model":model,
            "thinking":data["thinking"], "official":id == OFFICIAL
        }))
    }
}
fn storage_error() -> CoreError {
    CoreError::Unavailable("助手设置读写失败".into())
}
impl SettingsStore for FileSettings {
    fn load(&self) -> CoreResult<Settings> {
        if let Some(settings) = self.read_validated()? {
            return Ok(settings);
        }
        let path = self.0.with_extension(format!(
            "broken-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        fs::rename(&self.0, path).map_err(|_| storage_error())?;
        Ok(Settings::default())
    }
    fn save(&self, s: &Settings) -> CoreResult<()> {
        fs::create_dir_all(self.0.parent().ok_or_else(storage_error)?)
            .map_err(|_| storage_error())?;
        process::atomic(
            &self.0,
            &serde_json::to_vec(s).map_err(|_| storage_error())?,
        )
        .map_err(|_| storage_error())
    }
}
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Failed {
    ok: bool,
    pub failure: ErrorCode,
    pub http_status: Option<u16>,
}
impl From<ErrorCode> for Failed {
    fn from(code: ErrorCode) -> Self {
        Self {
            ok: false,
            failure: match code {
                NoKey => KeyRejected,
                Invalid => Incompatible,
                _ => code,
            },
            http_status: None,
        }
    }
}
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum ModelList {
    Success { ok: bool, models: Vec<ModelOption> },
    Failed(Failed),
}
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum TestResult {
    Success {
        ok: bool,
        tools_ok: bool,
        thinking_levels: Option<Vec<ThinkingLevel>>,
    },
    Failed(Failed),
}
type Net<T> = Result<T, Failed>;
fn list(result: Net<Vec<ModelOption>>) -> ModelList {
    match result {
        Ok(models) => ModelList::Success { ok: true, models },
        Err(f) => ModelList::Failed(f),
    }
}

// 64×64 纯色 PNG。请求问题不包含答案，检查不会读取任何用户图片。
const PROBE_COLORS:[(&str,&str);4]=[
("red","iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAS0lEQVR42u3PQQkAAAgAsetfWiP4FgYrsKZeS0BAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEDgsqnc8OJg6Ln3AAAAAElFTkSuQmCC"),
("blue","iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAS0lEQVR42u3PQQkAAAgAsetfWiP4FgYrsGqeExAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBA4LMf88OL0EKXAAAAAAElFTkSuQmCC"),
("green","iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAS0lEQVR42u3PQQkAAAgAsetfWiP4FgYrsJp+ExAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBC4LLjs8OJxKlMxAAAAAElFTkSuQmCC"),
("yellow","iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAATElEQVR42u3PMQkAAAwDsPo33UnoPQjEQNLmtQgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgILAcyl+HSEp61MQAAAABJRU5ErkJggg=="),
];
#[derive(Debug, Serialize)]
pub struct ProbeResult {
    pub images: &'static str,
}

const REQUEST: Duration = Duration::from_secs(20);
const KEY_CHECK: Duration = Duration::from_secs(5);
const BATCH: Duration = Duration::from_secs(30);
const LIMIT: u64 = 4 * 1024 * 1024;
#[derive(Clone, Default)]
struct Http {
    #[cfg(debug_assertions)]
    offline: bool,
    #[cfg(test)]
    local: Option<String>,
}
impl Http {
    fn models(&self, t: &Target, timeout: Duration, status_only: bool) -> Net<Value> {
        let path = match t.protocol {
            Some(ApiProtocol::AnthropicMessages) => "/v1/models?limit=1000",
            _ if t.base_url == provider::SILICONFLOW => "/models?sub_type=chat",
            _ => "/models",
        };
        self.send(t, path, None, timeout, status_only)
    }

    fn accepts_key(&self, target: Target, until: Instant) -> bool {
        // DNS 和连接可能分段计时，整次自检也受批次剩余时间约束。
        let deadline = until.min(Instant::now() + KEY_CHECK);
        let http = self.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let timeout = deadline.saturating_duration_since(Instant::now());
            let _ = tx.send(http.models(&target, timeout, true).is_ok());
        });
        rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .unwrap_or(false)
    }

    fn send(
        &self,
        t: &Target,
        path: &str,
        body: Option<&Value>,
        timeout: Duration,
        headers_only: bool,
    ) -> Net<Value> {
        #[cfg(debug_assertions)]
        if self.offline {
            return Err(Unreachable.into());
        }
        if timeout.is_zero() {
            return Err(Timeout.into());
        }
        // ureq 2.12 的调试日志只遮盖 Authorization 和 Cookie。
        if t.protocol == Some(ApiProtocol::AnthropicMessages)
            && log::log_enabled!(target: "ureq::unit", log::Level::Debug)
        {
            return Err(Incompatible.into());
        }
        let url = format!("{}{path}", t.base_url);
        #[cfg(test)]
        let url = if let Some(base) = &self.local {
            format!("{base}{path}")
        } else {
            url
        };
        // ureq 2 的请求超时不约束系统 DNS，而且连接超时独立计时。
        let until = Instant::now() + timeout;
        let builder = ureq::AgentBuilder::new()
            .https_only(true)
            .try_proxy_from_env(false)
            .redirects(0)
            .timeout_connect(timeout)
            .resolver(move |addr: &str| {
                use std::net::ToSocketAddrs;
                let (tx, rx) = std::sync::mpsc::channel();
                let host = addr.to_owned();
                std::thread::spawn(move || {
                    let _ = tx.send(host.to_socket_addrs().map(Iterator::collect));
                });
                rx.recv_timeout(until.saturating_duration_since(Instant::now()))
                    .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))?
            });
        #[cfg(test)]
        let builder = builder.https_only(self.local.is_none());
        let mut req = builder
            .build()
            .request(if body.is_some() { "POST" } else { "GET" }, &url)
            .timeout(timeout);
        req = if t.protocol == Some(ApiProtocol::AnthropicMessages) {
            req.set("x-api-key", t.key.expose())
                .set("anthropic-version", "2023-06-01")
        } else {
            req.set("Authorization", &format!("Bearer {}", t.key.expose()))
        };
        let response = match if let Some(b) = body {
            req.set("content-type", "application/json")
                .send_string(&b.to_string())
        } else {
            req.call()
        } {
            Ok(r) | Err(ureq::Error::Status(_, r)) => r,
            Err(ureq::Error::Transport(e)) => {
                let reason = e.to_string().to_lowercase();
                return Err(if Instant::now() >= until
                    || reason.contains("timed out")
                    || reason.contains("timeout")
                {
                    Timeout
                } else if reason.contains("certificat") || reason.contains("unknownissuer") {
                    Certificate
                } else {
                    Unreachable
                }
                .into());
            }
        };
        let status = response.status();
        let fail = |failure| Failed {
            ok: false,
            failure,
            http_status: Some(status),
        };
        if (300..400).contains(&status) {
            return Err(fail(Redirected));
        }
        match status {
            401 | 403 => return Err(fail(KeyRejected)),
            402 => return Err(fail(NoQuota)),
            408 | 504 => return Err(fail(Timeout)),
            _ => {}
        }
        if headers_only && (200..300).contains(&status) {
            return Ok(Value::Null);
        }
        // 密钥自检只看状态码，失败正文也不读取。
        if headers_only && body.is_none() {
            return Err(fail(Incompatible));
        }
        let mut data = Vec::new();
        let read = response
            .into_reader()
            .take(LIMIT + 1)
            .read_to_end(&mut data);
        if !(200..300).contains(&status) {
            let text = String::from_utf8_lossy(&data).to_lowercase();
            return Err(fail(match status {
                400 | 415 | 422
                    if body.is_some_and(|b| b["messages"][0]["content"].is_array())
                        && explicitly_rejects_images(&text) =>
                {
                    ModelCannotSeeImages
                }
                _ if text.contains("insufficient_quota")
                    || text.contains("insufficient balance")
                    || text.contains("insufficient_balance")
                    || text.contains("quota exceeded") =>
                {
                    NoQuota
                }
                429 => RateLimited,
                500..=599 => ServerError,
                404 if body.is_some() => ModelMissing,
                _ if text.contains("model_not_found") => ModelMissing,
                _ => Incompatible,
            }));
        }
        read.map_err(|e| {
            fail(if e.kind() == std::io::ErrorKind::TimedOut {
                Timeout
            } else {
                Unreachable
            })
        })?;
        if data.len() as u64 > LIMIT {
            return Err(fail(Incompatible));
        }
        let value: Value = serde_json::from_slice(&data).map_err(|_| fail(Incompatible))?;
        if !value["error"].is_null() {
            return Err(fail(Incompatible));
        }
        Ok(value)
    }
    fn chat(
        &self,
        t: &Target,
        model: &str,
        effort: Option<&str>,
        completion: bool,
        check: bool,
        until: Instant,
    ) -> Net<Value> {
        let anth = t.protocol == Some(ApiProtocol::AnthropicMessages);
        let path = if anth {
            "/v1/messages"
        } else {
            "/chat/completions"
        };
        let content = if check {
            "Call the ping tool once."
        } else {
            "Hello"
        };
        let schema = json!({"type":"object","properties":{}});
        let tool = if anth {
            json!({"name":"ping","description":"Ping","input_schema":schema})
        } else {
            json!({"type":"function","function":{"name":"ping","description":"Ping","parameters":schema}})
        };
        let mut body = json!({"model":model,"messages":[{"role":"user","content":content}],"tools":[tool],"stream":!check});
        body[if completion && !anth {
            "max_completion_tokens"
        } else {
            "max_tokens"
        }] = json!(if check { 2048 } else { 16 });
        if let Some(level) = effort {
            if anth {
                body["thinking"] = json!({"type":"adaptive"});
                body["output_config"] = json!({"effort":level})
            } else if t.base_url == provider::OPENROUTER {
                body["reasoning"] = json!({"effort":level})
            } else {
                body["reasoning_effort"] = json!(level)
            }
        }
        self.send(
            t,
            path,
            Some(&body),
            until
                .saturating_duration_since(Instant::now())
                .min(if check { BATCH } else { REQUEST }),
            !check,
        )
    }
}
// 手动检查与引擎对真实请求使用同一份拒图词表。
pub(crate) const IMAGE_REJECTIONS: &[&str] = &[
    "does not support image",
    "doesn't support image",
    "does not support vision",
    "images are not supported",
    "image input is not supported",
    "image is not supported",
    "unsupported_image_input",
    "image_input_not_supported",
    "image_url is only supported by certain models",
    "does not accept images",
    "image inputs are not supported",
    "image_url is not supported",
    "unsupported image input",
    "text-only model",
    "only supports text",
    "不支持图片",
    "不支持图像",
    "不支持视觉",
];
fn explicitly_rejects_images(text: &str) -> bool {
    IMAGE_REJECTIONS.iter().any(|s| text.contains(s))
}

fn parse_model(v: &Value, key: &str) -> Option<ModelOption> {
    let id = v["id"].as_str()?.trim();
    if id.is_empty() || id.contains(key) || id.chars().any(char::is_control) {
        return None;
    }
    let mut model = ModelOption::new(id);
    model.supports_images = [
        &v["input_modalities"],
        &v["architecture"]["input_modalities"],
    ]
    .into_iter()
    .find_map(|m| {
        m.as_array()
            .filter(|m| !m.is_empty() && m.iter().all(Value::is_string))
    })
    .map(|m| m.iter().any(|s| s == "image"))
    .or_else(|| v["supports_image_in"].as_bool());
    if let Some(name) = v["name"].as_str().filter(|s| !s.contains(key)) {
        model.name = name.into()
    }
    let num = |paths: &[&str]| {
        paths.iter().find_map(|p| {
            u32::try_from(v.pointer(p)?.as_u64()?)
                .ok()
                .filter(|n| *n > 0)
        })
    };
    model.context_window = num(&[
        "/context_window",
        "/context_length",
        "/max_context_length",
        "/max_input_tokens",
        "/top_provider/context_length",
    ]);
    model.max_output = num(&[
        "/max_output_tokens",
        "/max_tokens",
        "/top_provider/max_completion_tokens",
    ]);
    if v["tool_call"] == false {
        model.tools_ok = Some(false)
    }
    for path in [
        "/reasoning_levels",
        "/supported_reasoning_levels",
        "/reasoning/supported_efforts",
        "/effort/supported_levels",
        "/capabilities/effort",
    ] {
        let Some(levels) = v.pointer(path) else {
            continue;
        };
        if levels.is_array() || levels.is_object() {
            let known = LEVELS
                .into_iter()
                .filter(|l| {
                    let k = json!(l);
                    if let Some(a) = levels.as_array() {
                        return a.iter().any(|v| *v == k || v["level"] == k);
                    }
                    let entry = &levels[k.as_str().unwrap_or_default()];
                    *entry == true || entry["supported"] == true
                })
                .collect();
            model.levels(Some(known));
            return Some(model);
        }
    }
    if v["supports_reasoning"] == false {
        model.levels(Some(vec![]))
    }
    Some(model)
}

struct Batch<'a> {
    http: &'a Http,
    target: &'a Target,
    until: Instant,
    stop: Mutex<Option<Failed>>,
    completion: AtomicBool,
    key_accepted: OnceLock<bool>,
}
impl<'a> Batch<'a> {
    fn new(http: &'a Http, target: &'a Target) -> Self {
        Self {
            http,
            target,
            until: Instant::now() + BATCH,
            stop: Mutex::default(),
            completion: AtomicBool::new(target.completion_tokens),
            key_accepted: OnceLock::new(),
        }
    }
    fn with_key_status(mut self, confirmed: bool, saved: bool) -> Self {
        // 仅已保存且没有列表确认的密钥需要自检。并发试探共用一次结果。
        if confirmed || !saved {
            self.key_accepted = OnceLock::from(confirmed);
        }
        self
    }
    fn key_accepted(&self) -> bool {
        *self
            .key_accepted
            .get_or_init(|| self.http.accepts_key(self.target.clone(), self.until))
    }
    fn attempt(&self, id: &str, level: Option<&str>, completion: bool) -> Net<bool> {
        if let Some(err) = *lock(&self.stop) {
            return Err(err);
        }
        match self
            .http
            .chat(self.target, id, level, completion, false, self.until)
        {
            Ok(_) => Ok(true),
            Err(f) if matches!(f.http_status, Some(400 | 422)) && f.failure == Incompatible => {
                Ok(false)
            }
            Err(mut f) => {
                if f.failure == KeyRejected {
                    f.failure = ErrorCode::rejection(self.key_accepted());
                }
                if matches!(
                    f.failure,
                    KeyRejected | NoQuota | RateLimited | Redirected | Certificate
                ) {
                    let mut stop = lock(&self.stop);
                    if stop.is_none() || f.failure == KeyRejected {
                        *stop = Some(f)
                    }
                }
                Err(f)
            }
        }
    }
    fn probe(&self, m: &mut ModelOption) -> Net<()> {
        match self.probe_levels(m) {
            Err(f) if f.failure == ModelRejected => {
                m.tools_ok = Some(false);
                Ok(())
            }
            result => result,
        }
    }
    fn probe_levels(&self, m: &mut ModelOption) -> Net<()> {
        let mut completion = self.completion.load(Ordering::Relaxed);
        let mut accepted = self.attempt(&m.id, None, completion)?;
        if !accepted && !completion && self.target.protocol == Some(ApiProtocol::OpenaiCompletions)
        {
            completion = true;
            accepted = self.attempt(&m.id, None, true)?;
            if accepted {
                self.completion.store(true, Ordering::Relaxed)
            }
        }
        if !accepted {
            m.tools_ok = Some(false);
            return Ok(());
        }
        if m.thinking_levels.is_some() || self.attempt(&m.id, Some("invalid"), completion)? {
            return Ok(());
        }
        let mut levels = vec![];
        for (level, name) in LEVELS.into_iter().zip(["low", "high", "max"]) {
            if self.attempt(&m.id, Some(name), completion)? {
                levels.push(level)
            }
        }
        m.levels(Some(levels));
        Ok(())
    }
    fn run(&self, models: Vec<ModelOption>) -> Net<Vec<ModelOption>> {
        let next = AtomicUsize::new(0);
        let slots: Vec<_> = models.into_iter().map(Mutex::new).collect();
        std::thread::scope(|scope| {
            for _ in 0..slots.len().min(4) {
                scope.spawn(|| {
                    while lock(&self.stop).is_none() && Instant::now() < self.until {
                        let Some(slot) = slots.get(next.fetch_add(1, Ordering::Relaxed)) else {
                            break;
                        };
                        let _ = self.probe(&mut lock(slot));
                    }
                });
            }
        });
        if let Some(err) = *lock(&self.stop) {
            let partial =
                err.failure == NoQuota && slots.iter().any(|s| lock(s).thinking_levels.is_some());
            if err.failure != RateLimited && !partial {
                return Err(err);
            }
        }
        Ok(slots.iter().map(|slot| lock(slot).clone()).collect())
    }
}
#[derive(Default)]
struct Discovery {
    base: String,
    api: Option<ApiProtocol>,
    models: Vec<ModelOption>,
    completion: bool,
    // 只在内存中保留密钥摘要。保存草稿时分配的服务编号不影响确认。
    confirmed: Option<[u8; 32]>,
}
impl Discovery {
    fn fingerprint(key: &str) -> [u8; 32] {
        Sha256::digest(key).into()
    }

    fn confirms(&mut self, t: &Target) -> bool {
        if !self.matches(t) || self.confirmed != Some(Self::fingerprint(t.key.expose())) {
            self.confirmed = None;
        }
        self.confirmed.is_some()
    }

    fn matches(&self, t: &Target) -> bool {
        self.base == t.base_url && self.api == t.protocol
    }
}
pub struct ModelService {
    providers: Providers,
    pub(crate) engine: Arc<dyn Engine>,
    http: Http,
    discovery: Mutex<Discovery>,
    checking: Mutex<()>,
}
impl ModelService {
    #[cfg(debug_assertions)]
    pub fn offline(mut self) -> Self {
        self.http.offline = true;
        self
    }

    pub fn new(
        store: Arc<dyn SettingsStore>,
        secrets: Arc<dyn SecretStore>,
        audit: Arc<Audit>,
        engine: Arc<dyn Engine>,
    ) -> Self {
        Self {
            providers: Providers::new(store, secrets, audit),
            engine,
            http: Http::default(),
            discovery: Mutex::default(),
            checking: Mutex::default(),
        }
    }
    pub fn assistant_settings_get(&self) -> ProviderResult<ModelSettings> {
        self.providers.settings()
    }
    fn updated(&self, result: ProviderResult<ModelSettings>) -> ProviderResult<ModelSettings> {
        let s = result?;
        self.engine.shutdown();
        Ok(s)
    }
    pub fn assistant_provider_use(
        &self,
        service_id: &str,
        accept_notice: bool,
    ) -> ProviderResult<ModelSettings> {
        self.updated(self.providers.choose(service_id, accept_notice))
    }
    pub fn use_with_attachment_notice(
        &self,
        id: &str,
        accept: bool,
    ) -> ProviderResult<ModelSettings> {
        self.updated(self.providers.choose_with_attachments(id, accept, true))
    }
    pub fn assistant_model_set(
        &self,
        service_id: &str,
        model_id: &str,
    ) -> ProviderResult<ModelSettings> {
        self.updated(self.providers.model(service_id, model_id))
    }
    pub fn assistant_thinking_set(&self, level: ThinkingLevel) -> ProviderResult<ModelSettings> {
        self.updated(self.providers.thinking(level))
    }
    pub fn assistant_key_set(&self, service_id: &str, key: &str) -> ProviderResult<ModelSettings> {
        let settings = self.updated(self.providers.set_key(service_id, Some(key)))?;
        let mut d = lock(&self.discovery);
        if d.confirmed != Some(Discovery::fingerprint(key)) {
            d.confirmed = None;
        }
        Ok(settings)
    }
    pub fn assistant_key_clear(&self, service_id: &str) -> ProviderResult<ModelSettings> {
        let settings = self.updated(self.providers.set_key(service_id, None))?;
        lock(&self.discovery).confirmed = None;
        Ok(settings)
    }
    pub fn assistant_key_hint(&self, service_id: &str) -> ProviderResult<Option<String>> {
        self.providers.hint(service_id)
    }
    pub fn assistant_provider_save(&self, draft: ServiceDraft) -> ProviderResult<ModelSettings> {
        let mut d = lock(&self.discovery);
        let id = draft.service_id.clone();
        let key = draft.key.as_deref().map(Discovery::fingerprint);
        let settings = self.updated(
            self.providers
                .save_with_tokens(draft, (&d.base, d.api, d.completion)),
        )?;
        let saved = match id {
            Some(id) => settings.services.iter().find(|s| s.id == id),
            None => settings.services.last(),
        };
        if saved.is_none_or(|s| s.base_url != d.base || s.protocol != d.api)
            || key.is_some() && key != d.confirmed
        {
            d.confirmed = None;
        }
        Ok(settings)
    }
    pub fn assistant_provider_delete(&self, service_id: &str) -> ProviderResult<ModelSettings> {
        self.updated(self.providers.delete(service_id))
    }
    pub fn assistant_provider_test(&self, probe: ServiceProbe) -> TestResult {
        let test = || -> Net<()> {
            if probe.service_id.as_deref() != Some(OFFICIAL) {
                return Err(Incompatible.into());
            }
            let t = self.providers.probe(&probe)?;
            let v = self.http.send(&t, "/user/balance", None, REQUEST, false)?;
            match v["is_available"].as_bool() {
                Some(true) => Ok(()),
                Some(false) => Err(Failed {
                    ok: false,
                    failure: NoQuota,
                    http_status: Some(200),
                }),
                None => Err(Incompatible.into()),
            }
        };
        match test() {
            Ok(()) => TestResult::Success {
                ok: true,
                tools_ok: true,
                thinking_levels: Some(LEVELS.to_vec()),
            },
            Err(e) => TestResult::Failed(e),
        }
    }
    pub fn assistant_models_list(&self, probe: ServiceProbe) -> ModelList {
        list(self.models(&probe))
    }
    pub(crate) fn chat_rejection(&self, spec: LaunchSpec) -> ErrorCode {
        // 沿用本轮启动时的服务和密钥，避免自检时读到刚切换的设置。
        let target = Target {
            service_id: Some(spec.service_id),
            protocol: spec.protocol,
            base_url: spec.base_url,
            key: spec.key,
            completion_tokens: spec.completion_tokens,
        };
        ErrorCode::rejection(self.http.accepts_key(target, Instant::now() + KEY_CHECK))
    }
    fn models(&self, probe: &ServiceProbe) -> Net<Vec<ModelOption>> {
        lock(&self.discovery).confirmed = None;
        if probe.service_id.as_deref() == Some(OFFICIAL) {
            // 官方的可选模型仍由内置表限定。列表不可用时沿用本机的能力记录。
            let found = self
                .providers
                .probe(probe)
                .ok()
                .and_then(|t| {
                    let response = self.http.models(&t, REQUEST, false).ok()?;
                    Some(
                        response["data"]
                            .as_array()?
                            .iter()
                            .filter_map(|v| parse_model(v, t.key.expose()))
                            .collect::<Vec<_>>(),
                    )
                })
                .unwrap_or_default();
            return Ok(self.providers.refresh_official_images(&found)?);
        }
        let t = self.providers.probe(probe)?;
        let response = self.http.models(&t, REQUEST, false)?;
        let data = response["data"].as_array().ok_or(Incompatible)?;
        let mut seen = HashSet::new();
        let models: Vec<_> = data
            .iter()
            .filter_map(|v| parse_model(v, t.key.expose()))
            .filter(|m| seen.insert(m.id.clone()))
            .take(1000)
            .collect();
        if models.is_empty() {
            return Err(Failed {
                ok: false,
                failure: Incompatible,
                http_status: Some(200),
            });
        }
        *lock(&self.discovery) = Discovery {
            confirmed: Some(Discovery::fingerprint(t.key.expose())),
            base: t.base_url,
            api: t.protocol,
            models: models.clone(),
            completion: t.completion_tokens,
        };
        Ok(models)
    }
    pub fn assistant_models_probe(&self, probe: ServiceProbe, model_ids: Vec<String>) -> ModelList {
        list(self.probe(&probe, model_ids))
    }
    fn probe(&self, probe: &ServiceProbe, ids: Vec<String>) -> Net<Vec<ModelOption>> {
        let mut target = self.providers.probe(probe)?;
        if target.protocol.is_none() || ids.is_empty() || ids.len() > 12 {
            return Err(Incompatible.into());
        }
        let mut seen = HashSet::new();
        let (models, key_accepted) = {
            let mut d = lock(&self.discovery);
            let key_accepted = d.confirms(&target);
            if d.matches(&target) {
                target.completion_tokens |= d.completion
            }
            let mut models = vec![];
            for id in ids {
                if id.trim().is_empty()
                    || id.contains(target.key.expose())
                    || !seen.insert(id.clone())
                {
                    return Err(Incompatible.into());
                }
                models.push(
                    d.models
                        .iter()
                        .find(|m| key_accepted && m.id == id)
                        .cloned()
                        .unwrap_or_else(|| ModelOption::new(&id)),
                )
            }
            (models, key_accepted)
        };
        let saved = target.service_id.is_some() && probe.key.as_deref().is_none_or(str::is_empty);
        let batch = Batch::new(&self.http, &target).with_key_status(key_accepted, saved);
        let result = batch.run(models)?;
        let mut d = lock(&self.discovery);
        if d.matches(&target) || d.base.is_empty() {
            d.base = target.base_url.clone();
            d.api = target.protocol;
            d.completion = batch.completion.load(Ordering::Relaxed)
        }
        Ok(result)
    }
    pub fn assistant_model_check(
        &self,
        service_id: &str,
        model_id: &str,
    ) -> ProviderResult<ModelSettings> {
        let _guard = lock(&self.checking);
        let Some(launch) = self.providers.check_target(service_id, model_id)? else {
            return self.providers.settings();
        };
        let mut m = launch.model.clone();
        let confirmed = lock(&self.discovery).confirms(&launch.target);
        let batch = Batch::new(&self.http, &launch.target).with_key_status(confirmed, true);
        if m.thinking_levels.is_none() {
            batch.probe(&mut m).map_err(|f| f.failure)?
        }
        let mut completion = batch.completion.load(Ordering::Relaxed);
        if m.tools_ok == Some(false) {
            return self
                .providers
                .checked(&launch, false, m.thinking_levels, completion);
        }
        let check = |field| {
            self.http
                .chat(&launch.target, model_id, None, field, true, batch.until)
        };
        let mut response = check(completion);
        if matches!(
            response,
            Err(Failed {
                http_status: Some(400 | 422),
                failure: Incompatible,
                ..
            })
        ) && !completion
            && launch.target.protocol == Some(ApiProtocol::OpenaiCompletions)
        {
            response = check(true);
            completion = response.is_ok();
        }
        let tools = match response {
            Ok(v) => {
                if launch.target.protocol == Some(ApiProtocol::AnthropicMessages) {
                    v["content"]
                        .as_array()
                        .ok_or(Incompatible)?
                        .iter()
                        .any(|c| c["type"] == "tool_use" && c["name"] == "ping")
                } else {
                    let message = &v["choices"][0]["message"];
                    if !message.is_object() {
                        return Err(Incompatible);
                    }
                    message["tool_calls"]
                        .as_array()
                        .is_some_and(|a| a.iter().any(|c| c["function"]["name"] == "ping"))
                }
            }
            Err(Failed {
                http_status: Some(400 | 422),
                failure: Incompatible,
                ..
            }) => false,
            Err(f) if f.failure == KeyRejected && batch.key_accepted() => false,
            Err(f) => return Err(f.failure),
        };
        self.providers
            .checked(&launch, tools, m.thinking_levels, completion)
    }
    pub fn attachment_capability(&self) -> ProviderResult<AttachmentCapability> {
        self.providers.capability()
    }
    pub fn attachment_consent(&self) -> ProviderResult<()> {
        self.providers.consent()
    }
    pub fn attachment_probe(&self) -> ProviderResult<ProbeResult> {
        let _guard = lock(&self.checking);
        let launch = self.providers.launch()?;
        let supported = self.probe_images(&launch)?;
        Ok(ProbeResult {
            images: if supported { "yes" } else { "no" },
        })
    }
    pub(crate) fn remember_image_rejection(&self, launch: &provider::Launch) -> ProviderResult<()> {
        let _guard = lock(&self.checking);
        self.providers.image_checked(launch, false)
    }
    fn probe_images(&self, launch: &provider::Launch) -> ProviderResult<bool> {
        if !launch.consented {
            return Err(AttachmentsNeedConsent);
        }
        let t = &launch.target;
        let (answer, png) =
            PROBE_COLORS[usize::from(uuid::Uuid::now_v7().as_bytes()[15]) % PROBE_COLORS.len()];
        let anth = t.protocol == Some(ApiProtocol::AnthropicMessages);
        let (path, image) = if anth {
            (
                "/v1/messages",
                json!({"type":"image","source":{"type":"base64","media_type":"image/png","data":png}}),
            )
        } else {
            (
                "/chat/completions",
                json!({"type":"image_url","image_url":{"url":format!("data:image/png;base64,{png}")}}),
            )
        };
        let mut body = json!({"model":launch.model.id,"stream":false,"messages":[{"role":"user","content":[
            {"type":"text","text":"What color is the image? Reply with just one English color word."},image
        ]}]});
        body[if !anth && t.completion_tokens {
            "max_completion_tokens"
        } else {
            "max_tokens"
        }] = json!(256);
        let supported = match self.http.send(t, path, Some(&body), REQUEST, false) {
            Ok(v) => {
                let text = if anth {
                    v["content"]
                        .as_array()
                        .and_then(|a| a.iter().find(|b| b["type"] == "text"))
                        .and_then(|b| b["text"].as_str())
                } else {
                    v["choices"][0]["message"]["content"].as_str()
                };
                if !text
                    .is_some_and(|s| s.trim().trim_end_matches('.').eq_ignore_ascii_case(answer))
                {
                    return Err(Incompatible);
                }
                true
            }
            Err(f) if f.failure == ModelCannotSeeImages => false,
            Err(f) => return Err(f.failure),
        };
        self.providers.image_checked(launch, supported)?;
        Ok(supported)
    }
    pub(crate) fn launch(&self) -> ProviderResult<provider::Launch> {
        self.providers.launch()
    }
    pub fn launch_spec(&self, tools: Vec<ToolSpec>) -> ProviderResult<LaunchSpec> {
        Self::build_spec(&self.launch()?, tools)
    }
    pub(crate) fn build_spec(
        launch: &provider::Launch,
        tools: Vec<ToolSpec>,
    ) -> ProviderResult<LaunchSpec> {
        let t = launch.target.clone();
        Ok(LaunchSpec {
            service_id: t.service_id.ok_or(Invalid)?,
            protocol: t.protocol,
            base_url: t.base_url,
            // 未知时允许适配器传图，成功响应也可能忽略图片，不能据此写成已验证。
            supports_images: launch.model.supports_images != Some(false),
            consented: launch.consented,
            model: launch.model.id.clone(),
            thinking: launch.thinking,
            context_window: launch
                .model
                .context_window
                .unwrap_or(if t.protocol.is_none() { 1048576 } else { 64000 }),
            max_output: launch.model.max_output.unwrap_or(16000),
            completion_tokens: t.completion_tokens,
            key: t.key,
            tools,
        })
    }
}

#[cfg(test)]
#[path = "model_tests.rs"]
mod tests;
