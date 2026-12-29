use crate::*;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};

pub(crate) const PROGRESS_TIMEOUT: Duration = Duration::from_secs(300);
pub(crate) const TOTAL_TIMEOUT: Duration = Duration::from_secs(30 * 60);

#[derive(Clone, Debug)]
pub struct RuntimePaths {
    pub node: PathBuf,
    pub lib_dir: Option<PathBuf>,
    pub engine_dir: PathBuf,
    pub state_dir: PathBuf,
}
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}
#[derive(Clone, PartialEq)]
pub struct LaunchSpec {
    pub service_id: String,
    pub protocol: Option<ApiProtocol>,
    pub base_url: String,
    pub model: String,
    pub supports_images: bool,
    pub consented: bool,
    pub thinking: Option<ThinkingLevel>,
    pub context_window: u32,
    pub max_output: u32,
    pub completion_tokens: bool,
    pub key: Secret,
    pub tools: Vec<ToolSpec>,
}
impl LaunchSpec {
    // 熔断窗口与配置绑定。进程关闭后不在引擎里保留密钥。
    pub(crate) fn fingerprint(&self) -> [u8; 32] {
        let public = serde_json::json!([
            self.service_id,
            self.protocol,
            self.base_url,
            self.model,
            self.supports_images,
            self.thinking,
            self.context_window,
            self.max_output,
            self.completion_tokens,
            self.tools
        ]);
        Sha256::new()
            .chain_update(public.to_string())
            .chain_update(self.key.expose())
            .finalize()
            .into()
    }
}
impl std::fmt::Debug for LaunchSpec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LaunchSpec")
            .field("protocol", &self.protocol)
            .field("thinking", &self.thinking)
            .finish_non_exhaustive()
    }
}
#[derive(Clone)]
pub struct EngineSession {
    pub id: String,
    pub resume: bool,
    pub images: Vec<Vec<u8>>,
    pub has_attachments: bool,
}
#[derive(Clone, Debug)]
pub struct ToolReply {
    pub text: String,
    pub error: bool,
    pub conclude: bool,
}
pub trait TurnHandler {
    fn stopped(&self) -> bool {
        false
    }
    fn attempt(&mut self, _step: u64) {}
    fn thinking(&mut self, _delta: &str) {}
    fn text_started(&mut self) {}
    fn tool_draft(&mut self, _name: &str) {}
    // 重试补回旧文字，不应重新开始回答计时。
    fn replay(&mut self, previous: &str) {
        self.text(previous)
    }
    fn text(&mut self, delta: &str);
    fn reset(&mut self);
    fn tool(&mut self, name: &str, args: Value) -> ToolReply;
}
pub trait Engine: Send + Sync {
    fn warm(&self, spec: &LaunchSpec) -> Result<(), EngineError>;
    fn turn(
        &self,
        spec: &LaunchSpec,
        session: &EngineSession,
        prompt: &str,
        handler: &mut dyn TurnHandler,
    ) -> Result<(), EngineError>;
    fn cancel(&self);
    fn shutdown(&self);
    fn forget(&self, session_id: &str);
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EngineError {
    SessionLost,
    Stopped,
    Timeout,
    Overlong,
    // 仅在引擎和对话层之间传递，沿用前端断流时的 unknown。
    Incomplete,
    Missing,
    Failed,
    Crashed,
    Service(ErrorCode),
}
impl EngineError {
    pub fn code(self) -> ErrorCode {
        match self {
            Self::Stopped => ErrorCode::Stopped,
            Self::Timeout | Self::Overlong => ErrorCode::Timeout,
            Self::Missing => ErrorCode::EngineMissing,
            Self::Failed => ErrorCode::EngineFailed,
            Self::Crashed | Self::SessionLost | Self::Incomplete => ErrorCode::Unknown,
            Self::Service(c) => c,
        }
    }
    pub fn message(self) -> &'static str {
        match self {
            Self::Overlong => "这次回复超过 30 分钟还没完成，已停止。请把要求拆小一些再试。",
            Self::Incomplete => "这次回答中途断了，请再试一次。",
            _ => self.code().message(),
        }
    }
}
impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.message())
    }
}
impl std::error::Error for EngineError {}
impl From<std::io::Error> for EngineError {
    fn from(_: std::io::Error) -> Self {
        Self::Crashed
    }
}
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Default)]
pub(crate) struct Failures {
    times: VecDeque<Instant>,
}
impl Failures {
    pub fn check(&mut self) -> Result<(), EngineError> {
        while self
            .times
            .front()
            .is_some_and(|v| v.elapsed() >= Duration::from_secs(600))
        {
            self.times.pop_front();
        }
        if self.times.len() >= 3 {
            Err(EngineError::Failed)
        } else {
            Ok(())
        }
    }
    pub fn record(&mut self, result: Result<(), EngineError>) -> Result<(), EngineError> {
        match result {
            Err(EngineError::Crashed) => {
                self.times.push_back(Instant::now());
                self.check()?
            }
            Ok(()) => self.times.clear(),
            _ => {}
        }
        result
    }
}
#[derive(Clone, Debug)]
pub enum FakeEvent {
    Attempt(u64),
    Thinking(String),
    TextStarted,
    ToolDraft(String),
    Replay(String),
    Text(String),
    Reset,
    Tool(String, Value),
    Error(EngineError),
    Delay(Duration),
}
#[derive(Default)]
pub struct FakeEngine {
    #[cfg(test)]
    pub(crate) received: Mutex<Vec<(EngineSession, String)>>,
    #[cfg(test)]
    pub(crate) replies: Mutex<Vec<ToolReply>>,
    #[cfg(test)]
    pub(crate) forgotten: Mutex<Vec<String>>,
    turns: Mutex<VecDeque<Vec<FakeEvent>>>,
    generation: AtomicU64,
    failures: Mutex<Failures>,
    spec: Mutex<Option<[u8; 32]>>,
}
impl FakeEngine {
    pub fn new(turns: impl IntoIterator<Item = Vec<FakeEvent>>) -> Self {
        Self {
            turns: Mutex::new(turns.into_iter().collect()),
            ..Self::default()
        }
    }
    pub fn push(&self, events: Vec<FakeEvent>) {
        lock(&self.turns).push_back(events)
    }
}
impl Engine for FakeEngine {
    fn warm(&self, spec: &LaunchSpec) -> Result<(), EngineError> {
        let mut old = lock(&self.spec);
        let fingerprint = spec.fingerprint();
        if *old != Some(fingerprint) {
            *old = Some(fingerprint);
            *lock(&self.failures) = Failures::default()
        }
        lock(&self.failures).check()
    }
    fn turn(
        &self,
        spec: &LaunchSpec,
        _session: &EngineSession,
        _prompt: &str,
        h: &mut dyn TurnHandler,
    ) -> Result<(), EngineError> {
        let generation = self.generation.load(Ordering::SeqCst);
        if h.stopped() {
            return Err(EngineError::Stopped);
        }
        #[cfg(test)]
        lock(&self.received).push((_session.clone(), _prompt.into()));
        self.warm(spec)?;
        let mut last_progress = Instant::now();
        let end = last_progress + TOTAL_TIMEOUT;
        let check = || {
            if generation != self.generation.load(Ordering::SeqCst) {
                Err(EngineError::Stopped)
            } else if Instant::now() >= end {
                Err(EngineError::Overlong)
            } else {
                Ok(())
            }
        };
        let events = lock(&self.turns).pop_front().unwrap_or_default();
        for event in events {
            check()?;
            match event {
                FakeEvent::Attempt(step) => h.attempt(step),
                FakeEvent::Thinking(delta) => h.thinking(&delta),
                FakeEvent::TextStarted => h.text_started(),
                FakeEvent::ToolDraft(name) => h.tool_draft(&name),
                FakeEvent::Replay(previous) => h.replay(&previous),
                FakeEvent::Text(t) => h.text(&t),
                FakeEvent::Reset => h.reset(),
                FakeEvent::Tool(n, v) => {
                    let reply = h.tool(&n, v);
                    #[cfg(test)]
                    lock(&self.replies).push(reply.clone());
                    if reply.conclude {
                        break;
                    }
                }
                FakeEvent::Error(e) => return lock(&self.failures).record(Err(e)),
                FakeEvent::Delay(d) => {
                    let start = Instant::now();
                    loop {
                        check()?;
                        if last_progress.elapsed() >= PROGRESS_TIMEOUT {
                            return Err(EngineError::Timeout);
                        }
                        if start.elapsed() >= d {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(5))
                    }
                    continue;
                }
            }
            last_progress = Instant::now();
        }
        lock(&self.failures).record(check())
    }
    fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }
    fn shutdown(&self) {
        self.cancel()
    }
    fn forget(&self, _id: &str) {
        #[cfg(test)]
        lock(&self.forgotten).push(_id.into());
    }
}

#[test]
fn crash_window_expires() {
    let mut recent = Failures::default();
    recent.times.extend([
        Instant::now() - Duration::from_secs(601),
        Instant::now(),
        Instant::now(),
    ]);
    assert!(recent.check().is_ok());
    assert_eq!(
        recent.record(Err(EngineError::Crashed)),
        Err(EngineError::Failed)
    );
}
