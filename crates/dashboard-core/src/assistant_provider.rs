//! 助手的本机服务设置。持久化设置和界面视图分开，密钥只交给安全存储与请求端。
use crate::{CoreError, CoreResult};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    sync::{Arc, Mutex},
};
use url::Url;

pub const OFFICIAL: &str = "official";
pub const DEEPSEEK: &str = "https://api.deepseek.com";
pub const OPENROUTER: &str = "https://openrouter.ai/api/v1";
pub const SILICONFLOW: &str = "https://api.siliconflow.cn/v1";

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    AttachmentInvalid,
    AttachmentTooLarge,
    AttachmentTooMany,
    AttachmentsNeedConsent,
    ModelCannotSeeImages,
    NoKey,
    NoticeRequired,
    EngineMissing,
    EngineFailed,
    KeyRejected,
    ModelRejected,
    NoQuota,
    RateLimited,
    ModelMissing,
    Incompatible,
    Unreachable,
    Timeout,
    ServerError,
    Certificate,
    Redirected,
    Conflict,
    Invalid,
    Stopped,
    Unknown,
}
impl ErrorCode {
    /// 对话接口的 401/403 只有在同一服务接受了这把密钥时才归到模型。
    pub fn rejection(key_accepted: bool) -> Self {
        if key_accepted {
            Self::ModelRejected
        } else {
            Self::KeyRejected
        }
    }

    pub fn message(self) -> &'static str {
        use ErrorCode::*;
        match self {
            AttachmentInvalid => "附件无效或已丢失，请重新选择。",
            AttachmentTooLarge => "图片或文件超出大小、尺寸或字数限制。",
            AttachmentTooMany => "每条消息最多发 4 张图片和 4 个文件。",
            AttachmentsNeedConsent => "请先同意将图片和文件发给当前服务。",
            ModelCannotSeeImages => "当前模型看不了图，换一个能看图的模型再发。",
            NoKey => "请先在模型服务里填写密钥。",
            NoticeRequired => "请先确认同意把对话发送给这家服务。",
            EngineMissing => "这台设备没有安装助手引擎。",
            EngineFailed => "助手暂时打不开，请稍后再试。",
            KeyRejected => "密钥无效，请检查后再试。",
            ModelRejected => {
                "服务接受了密钥，但拒绝了这个模型的请求，可能是它背后的账号失效了。换一个模型试试。"
            }
            NoQuota => "服务额度不足。",
            RateLimited => "请求太频繁，请稍后再试。",
            ModelMissing => "没有找到这个模型。",
            Incompatible => "请检查接口地址、协议和模型支持的思考强度。",
            Unreachable => "连不上模型服务，请检查网络。",
            Timeout => "模型一直没有回应，已停止等待。请重试，或换一个模型、调低思考强度。",
            ServerError => "模型服务暂时不可用。",
            Certificate => "无法验证模型服务的证书。",
            Redirected => "服务要求跳转，已停止请求。",
            Conflict => "内容已变化，请重新操作。",
            Invalid => "请检查输入内容。",
            Stopped => "已停止。",
            Unknown => "操作失败，请稍后再试。",
        }
    }
}
impl From<CoreError> for ErrorCode {
    fn from(_: CoreError) -> Self {
        Self::Unknown
    }
}
pub type ProviderResult<T> = Result<T, ErrorCode>;
use ErrorCode::{Invalid, NoKey, NoticeRequired};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThinkingLevel {
    #[default]
    Low,
    High,
    Max,
}
pub const LEVELS: [ThinkingLevel; 3] =
    [ThinkingLevel::Low, ThinkingLevel::High, ThinkingLevel::Max];
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ApiProtocol {
    OpenaiCompletions,
    AnthropicMessages,
}

#[derive(Clone, Debug, Serialize)]
pub struct ProtocolOption {
    pub id: ApiProtocol,
    pub name: &'static str,
    pub example: &'static str,
}
#[derive(Clone, Debug, Serialize)]
pub struct ServicePreset {
    pub id: &'static str,
    pub name: &'static str,
    pub protocol: ApiProtocol,
    pub base_url: &'static str,
    pub key_url: Option<&'static str>,
}
const fn preset(
    id: &'static str,
    name: &'static str,
    base_url: &'static str,
    key_url: &'static str,
) -> ServicePreset {
    ServicePreset {
        id,
        name,
        base_url,
        protocol: ApiProtocol::OpenaiCompletions,
        key_url: Some(key_url),
    }
}
pub const PRESETS: [ServicePreset; 5] = [
    preset(
        "openrouter",
        "OpenRouter",
        OPENROUTER,
        "https://openrouter.ai/settings/keys",
    ),
    preset(
        "siliconflow",
        "硅基流动",
        SILICONFLOW,
        "https://cloud.siliconflow.cn/account/ak",
    ),
    preset(
        "bailian",
        "阿里云百炼（北京）",
        "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "https://bailian.console.aliyun.com/",
    ),
    preset(
        "ark",
        "火山方舟",
        "https://ark.cn-beijing.volces.com/api/v3",
        "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    ),
    preset(
        "kimi",
        "Kimi",
        "https://api.moonshot.cn/v1",
        "https://platform.moonshot.cn/console/api-keys",
    ),
];
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelOption {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub supports_images: Option<bool>,
    #[serde(default)]
    pub images_by_user: bool,
    pub supports_thinking: bool,
    pub thinking_levels: Option<Vec<ThinkingLevel>>,
    pub manual: bool,
    pub levels_by_user: bool,
    pub tools_ok: Option<bool>,
    pub context_window: Option<u32>,
    pub max_output: Option<u32>,
}
impl ModelOption {
    pub fn new(id: &str) -> Self {
        Self {
            id: id.into(),
            name: id.into(),
            supports_images: None,
            images_by_user: false,
            supports_thinking: false,
            thinking_levels: None,
            manual: false,
            levels_by_user: false,
            tools_ok: None,
            context_window: None,
            max_output: None,
        }
    }
    pub fn levels(&mut self, mut levels: Option<Vec<ThinkingLevel>>) {
        if let Some(v) = &mut levels {
            v.sort();
            v.dedup();
        }
        self.supports_thinking = levels.as_ref().is_some_and(|l| !l.is_empty());
        self.thinking_levels = levels;
    }
}
pub fn official_models() -> Vec<ModelOption> {
    [
        ("deepseek-flash", "DeepSeek-V4.1-Flash"),
        ("deepseek-v4-pro", "DeepSeek-V4-Pro"),
    ]
    .into_iter()
    .map(|(id, name)| {
        let mut m = ModelOption::new(id);
        m.name = name.into();
        m.supports_images = Some(id == "deepseek-flash");
        m.tools_ok = Some(true);
        m.levels(Some(LEVELS.to_vec()));
        m
    })
    .collect()
}

/// 刷新已有清单的能力，是否加入新模型由界面决定。
pub fn merge_models(saved: &[ModelOption], found: &[ModelOption]) -> Vec<ModelOption> {
    saved
        .iter()
        .cloned()
        .map(|mut m| {
            if let Some(n) = found.iter().find(|v| v.id == m.id) {
                if n.thinking_levels.is_some() || !m.levels_by_user {
                    m.levels(n.thinking_levels.clone());
                    m.levels_by_user = false
                }
                if !m.images_by_user {
                    m.supports_images = n.supports_images.or(m.supports_images)
                }
                m.tools_ok = n.tools_ok.or(m.tools_ok);
                m.context_window = n.context_window.or(m.context_window);
                m.max_output = n.max_output.or(m.max_output);
            }
            m
        })
        .collect()
}

#[derive(Debug, Serialize)]
pub struct ModelService {
    pub id: String,
    pub official: bool,
    pub name: String,
    pub protocol: Option<ApiProtocol>,
    pub preset: Option<String>,
    pub base_url: String,
    pub key_saved: bool,
    pub key_hint: Option<String>,
    pub model: Option<ModelOption>,
    pub models: Vec<ModelOption>,
    pub notice_accepted: bool,
}
#[derive(Debug, Serialize)]
pub struct ModelSettings {
    pub services: Vec<ModelService>,
    pub service_id: String,
    pub thinking: ThinkingLevel,
    pub protocols: Vec<ProtocolOption>,
    pub presets: Vec<ServicePreset>,
}
#[derive(Clone, Deserialize)]
pub struct ServiceDraft {
    pub service_id: Option<String>,
    pub name: String,
    pub preset: Option<String>,
    pub protocol: ApiProtocol,
    pub base_url: String,
    pub key: Option<String>,
    pub models: Vec<ModelOption>,
    pub model: String,
}
#[derive(Clone, Deserialize)]
pub struct ServiceProbe {
    pub service_id: Option<String>,
    pub preset: Option<String>,
    pub protocol: Option<ApiProtocol>,
    pub base_url: String,
    pub key: Option<String>,
    pub model: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Service {
    id: String,
    name: String,
    preset: Option<String>,
    protocol: ApiProtocol,
    base_url: String,
    models: Vec<ModelOption>,
    model: String,
    #[serde(default)]
    attachment_consent: Option<String>,
    accepted_origin: Option<String>,
    key_origin: Option<String>,
    #[serde(default)]
    completion_tokens: bool,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Settings {
    services: Vec<Service>,
    service_id: String,
    thinking: ThinkingLevel,
    official_model: String,
    #[serde(default)]
    official_consent: Option<String>,
    #[serde(default)]
    official_images: std::collections::BTreeMap<String, ImageSupport>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            services: vec![],
            service_id: OFFICIAL.into(),
            thinking: ThinkingLevel::Low,
            official_model: "deepseek-flash".into(),
            official_consent: None,
            official_images: Default::default(),
        }
    }
}
fn valid_id(id: &str) -> bool {
    id.strip_prefix("svc-").is_some_and(|s| {
        s.len() == 12
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}
fn validate_models(models: &mut [ModelOption], model: &str) -> ProviderResult<()> {
    let mut ids = HashSet::new();
    if models.len() > 1000 || !models.iter().any(|m| m.id == model) {
        return Err(Invalid);
    }
    for m in models {
        if m.id.trim().is_empty()
            || m.id.chars().any(char::is_control)
            || !ids.insert(m.id.clone())
            || m.context_window == Some(0)
            || m.max_output == Some(0)
        {
            return Err(Invalid);
        }
        let levels = m.thinking_levels.take();
        m.levels(levels);
    }
    Ok(())
}
pub fn normalize(raw: &str, protocol: ApiProtocol) -> ProviderResult<String> {
    let s = raw.trim();
    let authority = s
        .split_once("://")
        .ok_or(Invalid)?
        .1
        .split('/')
        .next()
        .ok_or(Invalid)?;
    if authority.is_empty()
        || authority.contains('@')
        || s.contains('\\')
        || s.chars().any(char::is_whitespace)
    {
        return Err(Invalid);
    }
    let url = Url::parse(s).map_err(|_| Invalid)?;
    if url.scheme() != "https"
        || url.host().is_none()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.port() == Some(0)
    {
        return Err(Invalid);
    }
    let base = url.as_str().trim_end_matches('/');
    Ok(match protocol {
        ApiProtocol::OpenaiCompletions => base.strip_suffix("/chat/completions"),
        ApiProtocol::AnthropicMessages => base
            .strip_suffix("/v1/messages")
            .or_else(|| base.strip_suffix("/v1")),
    }
    .unwrap_or(base)
    .trim_end_matches('/')
    .to_string())
}
fn origin(base: &str) -> ProviderResult<String> {
    Ok(Url::parse(base)
        .map_err(|_| Invalid)?
        .origin()
        .ascii_serialization())
}
fn route(
    preset: Option<&str>,
    protocol: Option<ApiProtocol>,
    base: &str,
) -> ProviderResult<(ApiProtocol, String)> {
    if let Some(id) = preset {
        let p = PRESETS.into_iter().find(|p| p.id == id).ok_or(Invalid)?;
        return Ok((p.protocol, p.base_url.into()));
    }
    let api = protocol.ok_or(Invalid)?;
    Ok((api, normalize(base, api)?))
}
#[derive(Clone, Serialize, Deserialize)]
struct ImageSupport {
    supported: bool,
    by_user: bool,
}

#[derive(Debug, Serialize)]
pub struct AttachmentCapability {
    pub images: &'static str,
    pub service: String,
    pub model: String,
    pub consented: bool,
    pub max_images: usize,
    pub max_files: usize,
}
impl Settings {
    fn official_models(&self) -> Vec<ModelOption> {
        let mut models = official_models();
        for m in &mut models {
            if let Some(v) = self.official_images.get(&m.id) {
                m.supports_images = Some(v.supported);
                m.images_by_user = v.by_user;
            }
        }
        models
    }
    fn consented(&self) -> ProviderResult<bool> {
        if self.service_id == OFFICIAL {
            return Ok(self.official_consent.as_deref() == Some(DEEPSEEK));
        }
        let row = self.find(&self.service_id)?;
        Ok(row.attachment_consent.as_ref() == Some(&row.base_url))
    }

    pub fn validate(&mut self) -> ProviderResult<()> {
        let mut ids = HashSet::new();
        for s in &mut self.services {
            if !valid_id(&s.id) || !ids.insert(s.id.clone()) {
                return Err(Invalid);
            }
            validate_models(&mut s.models, &s.model)?;
            if s.preset
                .as_ref()
                .is_some_and(|id| !PRESETS.iter().any(|p| p.id == id))
            {
                s.preset = None
            }
            let (api, url) = route(s.preset.as_deref(), Some(s.protocol), &s.base_url)?;
            if api != s.protocol || url != s.base_url {
                s.invalidate();
                s.protocol = api;
                s.base_url = url
            }
        }
        if !official_models()
            .iter()
            .any(|m| m.id == self.official_model)
        {
            return Err(Invalid);
        }
        self.current()?;
        Ok(())
    }
    fn find(&self, id: &str) -> ProviderResult<&Service> {
        self.services.iter().find(|s| s.id == id).ok_or(Invalid)
    }
    fn edit(&mut self, id: &str) -> ProviderResult<&mut Service> {
        self.services.iter_mut().find(|s| s.id == id).ok_or(Invalid)
    }
    fn current(&self) -> ProviderResult<ModelOption> {
        if self.service_id == OFFICIAL {
            return self
                .official_models()
                .into_iter()
                .find(|m| m.id == self.official_model)
                .ok_or(Invalid);
        }
        let s = self.find(&self.service_id)?;
        s.models
            .iter()
            .find(|m| m.id == s.model)
            .cloned()
            .ok_or(Invalid)
    }
    fn adjust(&mut self) -> ProviderResult<()> {
        if let Some(levels) = self.current()?.thinking_levels {
            if let Some(first) = levels.first() {
                self.thinking = levels
                    .iter()
                    .rev()
                    .find(|l| **l <= self.thinking)
                    .copied()
                    .unwrap_or(*first)
            }
        }
        Ok(())
    }
}
impl Service {
    fn invalidate(&mut self) {
        self.attachment_consent = None;
        self.completion_tokens = false;
        for m in &mut self.models {
            m.supports_images = None;
            m.images_by_user = false;
            m.tools_ok = None
        }
    }
    fn accepted(&self) -> bool {
        self.accepted_origin.is_some() && self.accepted_origin == origin(&self.base_url).ok()
    }
}

pub trait SettingsStore: Send + Sync {
    fn load(&self) -> CoreResult<Settings>;
    fn save(&self, settings: &Settings) -> CoreResult<()>;
}
#[derive(Default, Deserialize)]
pub struct SecretHint {
    pub saved: bool,
    pub hint: Option<String>,
}
pub trait SecretStore: Send + Sync {
    fn put(&self, id: &str, value: &str, hint: Option<&str>) -> CoreResult<()>;
    fn get(&self, id: &str) -> CoreResult<Option<String>>;
    fn hint(&self, id: &str) -> CoreResult<SecretHint>;
    fn delete(&self, id: &str) -> CoreResult<()>;
}
#[derive(Serialize, Deserialize)]
struct Bound {
    origin: String,
    key: String,
}
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);
impl Secret {
    pub fn new(value: &str) -> ProviderResult<Self> {
        if value.is_empty() || !value.bytes().all(|c| c.is_ascii_graphic()) {
            return Err(Invalid);
        }
        Ok(Self(value.into()))
    }
    pub fn expose(&self) -> &str {
        &self.0
    }
    fn hint(&self) -> Option<String> {
        let s = &self.0;
        (s.len() >= 16).then(|| format!("{}••••••••••••{}", &s[..3], &s[s.len() - 4..]))
    }
}
impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("***")
    }
}
#[derive(Clone, PartialEq, Eq)]
pub struct Target {
    pub service_id: Option<String>,
    pub protocol: Option<ApiProtocol>,
    pub base_url: String,
    pub key: Secret,
    pub completion_tokens: bool,
}
pub struct Launch {
    pub consented: bool,
    pub target: Target,
    pub model: ModelOption,
    pub thinking: Option<ThinkingLevel>,
}
pub type Audit = dyn Fn(&str, &str) -> CoreResult<()> + Send + Sync;
pub fn record_change(conn: &rusqlite::Connection, id: &str, action: &str) -> CoreResult<()> {
    dashboard_storage::activity_repo::record(
        conn,
        chrono::Utc::now(),
        dashboard_domain::Actor::User,
        action,
        "assistant_provider",
        Some(id),
        &serde_json::json!({}),
    )?;
    crate::snapshot::refresh(conn);
    Ok(())
}
pub struct Providers {
    store: Arc<dyn SettingsStore>,
    secrets: Arc<dyn SecretStore>,
    audit: Arc<Audit>,
    serial: Mutex<()>,
}
enum KeyChange<'a> {
    Keep,
    Set(&'a str),
    Clear,
}
impl Providers {
    pub fn new(
        store: Arc<dyn SettingsStore>,
        secrets: Arc<dyn SecretStore>,
        audit: Arc<Audit>,
    ) -> Self {
        Self {
            store,
            secrets,
            audit,
            serial: Mutex::new(()),
        }
    }
    fn read(&self) -> ProviderResult<(std::sync::MutexGuard<'_, ()>, Settings)> {
        let guard = self.serial.lock().map_err(|_| ErrorCode::Unknown)?;
        let mut s = self.store.load()?;
        s.validate()?;
        Ok((guard, s))
    }
    pub fn settings(&self) -> ProviderResult<ModelSettings> {
        let (_guard, s) = self.read()?;
        self.view(&s)
    }
    fn key_hint(&self, s: &Settings, id: &str) -> ProviderResult<SecretHint> {
        if id != OFFICIAL {
            let service = s.find(id)?;
            if service.key_origin != Some(origin(&service.base_url)?) {
                return Ok(SecretHint::default());
            }
        }
        let mut h = self.secrets.hint(id)?;
        if !h.saved
            || !h.hint.as_ref().is_some_and(|v| {
                v.chars().count() == 19 && v.chars().skip(3).take(12).all(|c| c == '•')
            })
        {
            h.hint = None
        }
        Ok(h)
    }
    pub fn hint(&self, id: &str) -> ProviderResult<Option<String>> {
        let (_guard, s) = self.read()?;
        Ok(self.key_hint(&s, id)?.hint)
    }
    fn view(&self, s: &Settings) -> ProviderResult<ModelSettings> {
        let h = self.key_hint(s, OFFICIAL)?;
        let models = s.official_models();
        let mut services = vec![ModelService {
            id: OFFICIAL.into(),
            official: true,
            name: "DeepSeek 官方".into(),
            protocol: None,
            preset: None,
            base_url: DEEPSEEK.into(),
            key_saved: h.saved,
            key_hint: h.hint,
            model: models.iter().find(|m| m.id == s.official_model).cloned(),
            models,
            notice_accepted: true,
        }];
        for row in &s.services {
            let h = self.key_hint(s, &row.id)?;
            services.push(ModelService {
                id: row.id.clone(),
                official: false,
                name: row.name.clone(),
                protocol: Some(row.protocol),
                preset: row.preset.clone(),
                base_url: row.base_url.clone(),
                key_saved: h.saved,
                key_hint: h.hint,
                model: row.models.iter().find(|m| m.id == row.model).cloned(),
                models: row.models.clone(),
                notice_accepted: row.accepted(),
            });
        }
        Ok(ModelSettings {
            services,
            service_id: s.service_id.clone(),
            thinking: s.thinking,
            protocols: vec![
                ProtocolOption {
                    id: ApiProtocol::OpenaiCompletions,
                    name: "OpenAI Chat Completions",
                    example: "https://…/v1",
                },
                ProtocolOption {
                    id: ApiProtocol::AnthropicMessages,
                    name: "Anthropic Messages",
                    example: "https://…（不含 /v1）",
                },
            ],
            presets: PRESETS.to_vec(),
        })
    }
    fn commit(
        &self,
        mut s: Settings,
        id: &str,
        action: &str,
        change: KeyChange,
    ) -> ProviderResult<ModelSettings> {
        s.adjust()?;
        let previous = self.store.load()?;
        let old = if matches!(change, KeyChange::Keep) {
            None
        } else {
            Some((self.secrets.get(id)?, self.secrets.hint(id)?))
        };
        match change {
            KeyChange::Set(value) => {
                let key = Secret::new(value)?;
                let origin = if id == OFFICIAL {
                    DEEPSEEK.into()
                } else {
                    let row = s.edit(id)?;
                    let o = origin(&row.base_url)?;
                    row.key_origin = Some(o.clone());
                    o
                };
                let record = serde_json::to_string(&Bound {
                    origin,
                    key: value.into(),
                })
                .map_err(|_| Invalid)?;
                self.secrets.put(id, &record, key.hint().as_deref())?;
            }
            KeyChange::Clear => {
                self.secrets.delete(id)?;
                if let Ok(row) = s.edit(id) {
                    row.key_origin = None
                }
            }
            KeyChange::Keep => {}
        }
        let result = (|| {
            let view = self.view(&s)?;
            self.store.save(&s)?;
            if (self.audit)(id, action).is_err() {
                self.store.save(&previous)?;
                return Err(ErrorCode::Unknown);
            }
            Ok(view)
        })();
        if result.is_err() {
            if let Some((value, h)) = old {
                if let Some(v) = value {
                    self.secrets.put(id, &v, h.hint.as_deref())?
                } else {
                    self.secrets.delete(id)?
                }
            }
        }
        result
    }
    pub fn save(&self, d: ServiceDraft) -> ProviderResult<ModelSettings> {
        self.save_with_tokens(d, ("", None, false))
    }
    pub fn save_with_tokens(
        &self,
        mut d: ServiceDraft,
        discovery: (&str, Option<ApiProtocol>, bool),
    ) -> ProviderResult<ModelSettings> {
        let (_guard, mut s) = self.read()?;
        let (protocol, base_url) = route(d.preset.as_deref(), Some(d.protocol), &d.base_url)?;
        validate_models(&mut d.models, &d.model)?;
        let old = d.service_id.as_deref().map(|id| s.find(id)).transpose()?;
        if old.is_some_and(|r| r.preset != d.preset) {
            return Err(Invalid);
        }
        let changed = old.is_some_and(|r| r.base_url != base_url || r.protocol != protocol);
        let new_origin = origin(&base_url)?;
        let same = old.is_some_and(|r| origin(&r.base_url).ok().as_ref() == Some(&new_origin));
        if !same && d.key.is_none() {
            return Err(NoKey);
        }
        if let Some(key) = d.key.as_deref() {
            Secret::new(key)?;
            if key.len() >= 8
                && (base_url.contains(key)
                    || d.name.contains(key)
                    || d.models
                        .iter()
                        .any(|m| m.id.contains(key) || m.name.contains(key)))
            {
                return Err(Invalid);
            }
        }
        let id = d
            .service_id
            .unwrap_or_else(|| format!("svc-{}", &uuid::Uuid::new_v4().simple().to_string()[..12]));
        let mut name = d.name.trim().to_string();
        if name.is_empty() {
            let p = PRESETS
                .iter()
                .find(|p| Some(p.id) == d.preset.as_deref())
                .ok_or(Invalid)?;
            name = p.name.into();
            let mut n = 2;
            while s.services.iter().any(|r| r.name == name && r.id != id) {
                name = format!("{} {n}", p.name);
                n += 1
            }
        }
        // 设置页可回传陈旧的清单，用户检查的结论只从已保存的同一服务继承。
        for m in &mut d.models {
            let previous = old.and_then(|s| s.models.iter().find(|item| item.id == m.id));
            m.images_by_user = previous.is_some_and(|v| v.images_by_user);
            if m.images_by_user || m.supports_images.is_none() {
                m.supports_images = previous.and_then(|v| v.supports_images);
            }
        }
        let mut row = Service {
            attachment_consent: old.and_then(|v| v.attachment_consent.clone()),
            id: id.clone(),
            name,
            protocol,
            base_url,
            preset: d.preset,
            models: d.models,
            model: d.model,
            key_origin: old.and_then(|r| r.key_origin.clone()),
            accepted_origin: old.filter(|_| same).and_then(|r| r.accepted_origin.clone()),
            completion_tokens: old.is_some_and(|r| r.completion_tokens),
        };
        if changed {
            row.invalidate()
        }
        if discovery.0 == row.base_url && discovery.1 == Some(row.protocol) {
            row.completion_tokens = discovery.2
        }
        let action = if old.is_some() {
            *s.edit(&id)? = row;
            "assistant.provider.update"
        } else {
            if s.find(&id).is_ok() {
                return Err(Invalid);
            }
            s.services.push(row);
            "assistant.provider.create"
        };
        self.commit(
            s,
            &id,
            action,
            d.key.as_deref().map_or(KeyChange::Keep, KeyChange::Set),
        )
    }
    pub fn delete(&self, id: &str) -> ProviderResult<ModelSettings> {
        let (_guard, mut s) = self.read()?;
        s.find(id)?;
        s.services.retain(|r| r.id != id);
        if s.service_id == id {
            s.service_id = OFFICIAL.into()
        }
        self.commit(s, id, "assistant.provider.delete", KeyChange::Clear)
    }
    pub fn set_key(&self, id: &str, key: Option<&str>) -> ProviderResult<ModelSettings> {
        let (_guard, s) = self.read()?;
        if id != OFFICIAL {
            s.find(id)?;
        }
        self.commit(
            s,
            id,
            if key.is_some() {
                "assistant.key.set"
            } else {
                "assistant.key.clear"
            },
            key.map_or(KeyChange::Clear, KeyChange::Set),
        )
    }
    pub fn choose(&self, id: &str, accept: bool) -> ProviderResult<ModelSettings> {
        self.choose_with_attachments(id, accept, false)
    }
    pub fn choose_with_attachments(
        &self,
        id: &str,
        accept: bool,
        attachments: bool,
    ) -> ProviderResult<ModelSettings> {
        let (_guard, mut s) = self.read()?;
        if id != OFFICIAL {
            let row = s.edit(id)?;
            if !row.accepted() && !accept {
                return Err(NoticeRequired);
            }
            if accept && attachments {
                row.attachment_consent = Some(row.base_url.clone())
            }
            row.accepted_origin = Some(origin(&row.base_url)?);
        }
        s.service_id = id.into();
        self.commit(s, id, "assistant.provider.use", KeyChange::Keep)
    }
    pub fn model(&self, id: &str, model: &str) -> ProviderResult<ModelSettings> {
        let (_guard, mut s) = self.read()?;
        if id == OFFICIAL {
            if !official_models().iter().any(|m| m.id == model) {
                return Err(Invalid);
            }
            s.official_model = model.into();
        } else {
            let row = s.edit(id)?;
            if !row.models.iter().any(|m| m.id == model) {
                return Err(Invalid);
            }
            row.model = model.into();
        }
        self.commit(s, id, "assistant.model.set", KeyChange::Keep)
    }
    pub fn thinking(&self, level: ThinkingLevel) -> ProviderResult<ModelSettings> {
        let (_guard, mut s) = self.read()?;
        if !s
            .current()?
            .thinking_levels
            .is_some_and(|v| v.contains(&level))
        {
            return Err(Invalid);
        }
        s.thinking = level;
        let id = s.service_id.clone();
        self.commit(s, &id, "assistant.thinking.set", KeyChange::Keep)
    }
    fn target(&self, s: &Settings, p: &ServiceProbe) -> ProviderResult<Target> {
        let id = p.service_id.as_deref();
        let (protocol, base_url, completion_tokens) = if id == Some(OFFICIAL) {
            (None, DEEPSEEK.into(), false)
        } else {
            let row = id.map(|id| s.find(id)).transpose()?;
            if row.is_some_and(|r| r.preset != p.preset) {
                return Err(Invalid);
            }
            let (api, base) = route(p.preset.as_deref(), p.protocol, &p.base_url)?;
            let completion =
                row.is_some_and(|r| r.base_url == base && r.protocol == api && r.completion_tokens);
            (Some(api), base, completion)
        };
        let key = if let Some(key) = p.key.as_deref().filter(|v| !v.is_empty()) {
            Secret::new(key)?
        } else {
            let id = id.ok_or(NoKey)?;
            let o = origin(&base_url)?;
            if id != OFFICIAL {
                let row = s.find(id)?;
                if origin(&row.base_url)? != o || row.key_origin.as_ref() != Some(&o) {
                    return Err(NoKey);
                }
            }
            let raw = self.secrets.get(id)?.ok_or(NoKey)?;
            let bound: Bound = serde_json::from_str(&raw).map_err(|_| NoKey)?;
            if bound.origin != o {
                return Err(NoKey);
            }
            Secret::new(&bound.key)?
        };
        Ok(Target {
            service_id: p.service_id.clone(),
            protocol,
            base_url,
            key,
            completion_tokens,
        })
    }
    pub fn probe(&self, p: &ServiceProbe) -> ProviderResult<Target> {
        let (_guard, s) = self.read()?;
        self.target(&s, p)
    }
    fn current_launch(&self, s: &Settings, notice: bool) -> ProviderResult<Launch> {
        let row = if s.service_id == OFFICIAL {
            None
        } else {
            Some(s.find(&s.service_id)?)
        };
        let target = self.target(
            s,
            &ServiceProbe {
                service_id: Some(s.service_id.clone()),
                preset: row.and_then(|r| r.preset.clone()),
                protocol: row.map(|r| r.protocol),
                base_url: row.map(|r| r.base_url.clone()).unwrap_or_default(),
                key: None,
                model: None,
            },
        )?;
        if notice && row.is_some_and(|r| !r.accepted()) {
            return Err(NoticeRequired);
        }
        let model = s.current()?;
        let thinking = model.supports_thinking.then_some(s.thinking);
        Ok(Launch {
            consented: s.consented()?,
            target,
            model,
            thinking,
        })
    }
    pub fn capability(&self) -> ProviderResult<AttachmentCapability> {
        let (_guard, s) = self.read()?;
        let model = s.current()?;
        // 同意弹窗直接展示 service。服务允许重名，必须能看见实际接收地址。
        let service = if s.service_id == OFFICIAL {
            format!("DeepSeek 官方（{DEEPSEEK}）")
        } else {
            let row = s.find(&s.service_id)?;
            format!("{}（{}）", row.name, row.base_url)
        };
        Ok(AttachmentCapability {
            images: match model.supports_images {
                Some(true) => "yes",
                Some(false) => "no",
                None => "unknown",
            },
            model: model.name,
            service,
            consented: s.consented()?,
            max_images: crate::assistant_attachments::MAX_IMAGES,
            max_files: crate::assistant_attachments::MAX_FILES,
        })
    }
    pub fn consent(&self) -> ProviderResult<()> {
        let (_guard, mut s) = self.read()?;
        let id = s.service_id.clone();
        if s.consented()? {
            return Ok(());
        }
        if id == OFFICIAL {
            s.official_consent = Some(DEEPSEEK.into())
        } else {
            let row = s.edit(&id)?;
            row.attachment_consent = Some(row.base_url.clone());
        }
        self.commit(s, &id, "assistant.attachment.consent", KeyChange::Keep)?;
        Ok(())
    }
    pub fn image_checked(&self, launch: &Launch, supported: bool) -> ProviderResult<()> {
        let (_guard, mut s) = self.read()?;
        let now = self.current_launch(&s, true)?;
        if now.model != launch.model || now.target != launch.target {
            return Err(ErrorCode::Conflict);
        }
        let id = s.service_id.clone();
        if id == OFFICIAL {
            s.official_images.insert(
                now.model.id,
                ImageSupport {
                    supported,
                    by_user: true,
                },
            );
        } else {
            let m = s
                .edit(&id)?
                .models
                .iter_mut()
                .find(|m| m.id == now.model.id)
                .ok_or(Invalid)?;
            m.supports_images = Some(supported);
            m.images_by_user = true;
        }
        self.commit(s, &id, "assistant.model.image_check", KeyChange::Keep)?;
        Ok(())
    }
    pub fn refresh_official_images(
        &self,
        found: &[ModelOption],
    ) -> ProviderResult<Vec<ModelOption>> {
        let (_guard, mut s) = self.read()?;
        let mut changed = false;
        for m in s.official_models() {
            if m.images_by_user {
                continue;
            }
            if let Some(supported) = found
                .iter()
                .find(|v| v.id == m.id)
                .and_then(|v| v.supports_images)
            {
                if Some(supported) != m.supports_images {
                    s.official_images.insert(
                        m.id,
                        ImageSupport {
                            supported,
                            by_user: false,
                        },
                    );
                    changed = true;
                }
            }
        }
        let models = s.official_models();
        if changed {
            self.commit(s, OFFICIAL, "assistant.model.image_list", KeyChange::Keep)?;
        }
        Ok(models)
    }
    pub fn launch(&self) -> ProviderResult<Launch> {
        let (_guard, s) = self.read()?;
        self.current_launch(&s, true)
    }
    pub fn check_target(&self, id: &str, model: &str) -> ProviderResult<Option<Launch>> {
        let (_guard, s) = self.read()?;
        if s.service_id != id || s.current()?.id != model {
            return Err(Invalid);
        }
        if id == OFFICIAL || s.current()?.tools_ok.is_some() {
            return Ok(None);
        }
        self.current_launch(&s, false).map(Some)
    }
    pub fn checked(
        &self,
        launch: &Launch,
        tools: bool,
        levels: Option<Vec<ThinkingLevel>>,
        completion: bool,
    ) -> ProviderResult<ModelSettings> {
        let (_guard, mut s) = self.read()?;
        let now = self.current_launch(&s, false)?;
        if now.model != launch.model || now.target != launch.target {
            return Err(ErrorCode::Conflict);
        }
        let id = s.service_id.clone();
        let row = s.edit(&id)?;
        row.completion_tokens = completion;
        let m = row
            .models
            .iter_mut()
            .find(|m| m.id == launch.model.id)
            .ok_or(Invalid)?;
        m.tools_ok = Some(tools);
        if m.thinking_levels.is_none() {
            m.levels(levels)
        }
        self.commit(s, &id, "assistant.model.check", KeyChange::Keep)
    }
}
#[cfg(test)]
#[path = "assistant_provider_tests.rs"]
mod tests;
