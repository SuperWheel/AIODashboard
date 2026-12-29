use crate::{
    engine::{lock, Failures},
    *,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    io::{self, BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use EngineError::*;

type Result<T> = std::result::Result<T, EngineError>;
const FILES: [(&str, &str); 6] = [
    ("attachment.mjs", include_str!("../engine/attachment.mjs")),
    ("compat.mjs", include_str!("../engine/compat.mjs")),
    ("guard.mjs", include_str!("../engine/guard.mjs")),
    ("aio.mjs", include_str!("../engine/aio.mjs")),
    ("official.yml", include_str!("../engine/official.yml")),
    ("third.yml", include_str!("../engine/third.yml")),
];

// JSON-RPC 的图片块使用标准 Base64，末尾保留填充。
fn base64(data: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for part in data.chunks(3) {
        let word = u32::from_be_bytes([
            0,
            part[0],
            part.get(1).copied().unwrap_or_default(),
            part.get(2).copied().unwrap_or_default(),
        ]);
        for (i, shift) in [18, 12, 6, 0].into_iter().enumerate() {
            out.push(if i > part.len() {
                '='
            } else {
                TABLE[((word >> shift) & 63) as usize] as char
            });
        }
    }
    out
}

pub(crate) fn atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}
fn ensure(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir)?;
    if fs::symlink_metadata(dir)?.file_type().is_symlink() {
        return Err(Failed);
    }
    Ok(())
}
fn install(paths: &RuntimePaths, s: &LaunchSpec) -> Result<(Command, Vec<String>)> {
    let engine = paths.engine_dir.canonicalize().map_err(|_| Missing)?;
    let main = engine.join("node_modules/@deepseek-ai/dsh/lib/bin.js");
    if !main.is_file() || !paths.node.is_file() {
        return Err(Missing);
    }
    let aio = engine.join("aio");
    ensure(&aio)?;
    for (file, source) in FILES {
        let dest = aio.join(file);
        atomic(&dest, source.as_bytes())?;
        if fs::read(dest)? != source.as_bytes() {
            return Err(Failed);
        }
    }
    if fs::read_dir(&aio)?.count() != FILES.len() {
        return Err(Failed);
    }
    let home = paths.state_dir.join("runtime");
    let dsh = home.join("dsh");
    let cwd = home.join("work");
    for dir in [&home, &cwd, &dsh] {
        ensure(dir)?
    }
    if fs::read_dir(&cwd)?.next().is_some() {
        return Err(Failed);
    }
    for dir in [
        &home,
        &dsh,
        &aio,
        &engine,
        &paths.state_dir,
        &dsh.join("profiles"),
        &dsh.join("profiles/sdk-minimal"),
    ] {
        for file in [
            ".env",
            "cordis.patch.yml",
            "cordis.yml",
            "dsh.yml",
            ".dsh",
            "plugins",
        ] {
            if dir.join(file).try_exists()? {
                return Err(Failed);
            }
        }
    }
    let anonymous = dsh.join(".anonymous-user-id");
    if anonymous.try_exists()? {
        fs::remove_file(anonymous)?
    }
    let mut names: Vec<_> = s.tools.iter().map(|t| t.name.clone()).collect();
    names.sort();
    if names.windows(2).any(|w| w[0] == w[1])
        || names.iter().any(|n| {
            n.is_empty()
                || !n
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        })
    {
        return Err(Failed);
    }
    let tools = home.join("tools.json");
    atomic(&tools, &serde_json::to_vec(&s.tools).map_err(|_| Failed)?)?;
    let mut cmd = Command::new(&paths.node);
    cmd.env_clear()
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(path) = std::env::var_os("PATH") {
        cmd.env("PATH", path);
    }
    if let Some(lib) = &paths.lib_dir {
        cmd.env("LD_LIBRARY_PATH", lib);
        cmd.envs(std::env::vars_os().filter(|(k, _)| k.to_string_lossy().starts_with("ANDROID_")));
    }
    cmd.env("HOME", &home)
        .env("TMPDIR", &home)
        .env("AIO_ALLOW", json!(names).to_string())
        .env(
            "AIO_IMAGE_REJECTIONS",
            json!(crate::model::IMAGE_REJECTIONS).to_string(),
        )
        .env("AIO_TOOLS", tools)
        .env("AIO_MODEL_KEY", s.key.expose())
        .env("AIO_BASE_URL", &s.base_url)
        .env(
            "DSH_SYSTEM_PROMPT",
            "你是本机个人助手。请用简洁的中文回复。",
        );
    let input = if s.supports_images {
        json!(["text", "image"])
    } else {
        json!(["text"])
    };
    let (patch, endpoint) = if let Some(api) = s.protocol {
        if provider::normalize(&s.base_url, api).as_ref() != Ok(&s.base_url) {
            return Err(Failed);
        }
        let (suffix, compat) = match api {
            ApiProtocol::OpenaiCompletions => (
                "/chat/completions",
                json!({
                    "maxTokensField":if s.completion_tokens{"max_completion_tokens"}else{"max_tokens"},
                    "supportsDeveloperRole":false,"supportsStore":false,"supportsReasoningEffort":true,
                    "thinkingFormat":if s.base_url==provider::OPENROUTER{"openrouter"}else{"openai"}
                }),
            ),
            ApiProtocol::AnthropicMessages => {
                ("/v1/messages", json!({"forceAdaptiveThinking":true}))
            }
        };
        let efforts = if s.thinking.is_some() {
            json!({"low":"low","high":"high","max":"max"})
        } else {
            json!(false)
        };
        let models = json!([{
            "id":s.model, "input":input, "maxTokens":s.max_output,
            "contextWindow":s.context_window, "reasoningEfforts":efforts, "compat":compat
        }]);
        cmd.env("AIO_API", json!(api).as_str().ok_or(Failed)?)
            .env("AIO_MODELS", models.to_string());
        ("third.yml", format!("{}{suffix}", s.base_url))
    } else {
        if s.base_url != provider::DEEPSEEK {
            return Err(Failed);
        }
        cmd.env(
            "AIO_MODELS",
            json!([{"id":s.model,"contextWindow":s.context_window,"inputModalities":input}])
                .to_string(),
        );
        (
            "official.yml",
            format!("{}/anthropic/v1/messages", provider::DEEPSEEK),
        )
    };
    cmd.env("AIO_ENDPOINT", endpoint);
    cmd.args([
        "--use-bundled-ca",
        "--no-global-search-paths",
        "--expose-internals",
        "--permission",
        "--allow-addons",
        "--preserve-symlinks-main",
    ]);
    cmd.arg(format!("--allow-fs-write={}", home.display()));
    let mut read = vec![home.clone(), engine.clone()];
    for dir in engine.ancestors().skip(1).chain(home.ancestors().skip(1)) {
        read.push(dir.join("node_modules/*"));
        read.push(dir.join("package.json"));
    }
    #[cfg(test)]
    {
        let modules = engine.join("node_modules").canonicalize()?;
        read.push(modules.clone());
        for dir in modules.ancestors().skip(1) {
            read.push(dir.join("package.json"));
            read.push(dir.join("node_modules/*"))
        }
        cmd.env("AIO_ENGINE", &engine);
        if std::env::var_os("AIO_TRACE_RUN").is_some() {
            atomic(
                &home.join("trace.mjs"),
                include_bytes!("../engine/trace.mjs"),
            )?;
            cmd.env("AIO_TRACE", home.join("trace"))
                .arg("--import")
                .arg(home.join("trace.mjs"));
        }
        atomic(&home.join("fake.mjs"), include_bytes!("../tests/fetch.mjs"))?;
        cmd.arg("--import").arg(home.join("fake.mjs"));
        cmd.stderr(Stdio::from(
            fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(home.join("stderr"))?,
        ));
    }
    for path in read {
        cmd.arg(format!("--allow-fs-read={}", path.display()));
    }
    cmd.arg("--import")
        .arg(aio.join("compat.mjs"))
        .arg("--import")
        .arg(aio.join("guard.mjs"))
        .arg(main)
        .args(["--profile", "sdk-minimal", "--patch"])
        .arg(aio.join(patch));
    Ok((cmd, names))
}

#[derive(Clone, Copy)]
enum Deadline {
    Fixed(Instant, EngineError),
    Reply {
        until: Instant,
        timeout: Duration,
        limit: Instant,
    },
}

struct Running {
    child: Child,
    deadline: Deadline,
    ended: Option<EngineError>,
}
impl Running {
    // 看门狗可能先关闭管道，接收端仍要拿到同一个停止原因。
    fn remaining(&self) -> Result<Duration> {
        if let Some(e) = self.ended {
            return Err(e);
        }
        let (at, why) = match self.deadline {
            Deadline::Fixed(at, why) => (at, why),
            Deadline::Reply { until, limit, .. } if limit <= until => (limit, Overlong),
            Deadline::Reply { until, .. } => (until, Timeout),
        };
        let now = Instant::now();
        if now >= at {
            return Err(why);
        }
        Ok(at - now)
    }
    fn progress(&mut self) -> Result<()> {
        self.remaining()?;
        if let Deadline::Reply { until, timeout, .. } = &mut self.deadline {
            *until = Instant::now() + *timeout;
        }
        Ok(())
    }

    fn stop(&mut self, why: EngineError) {
        if self.ended.is_none() {
            self.ended = Some(why);
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        self.stop(Stopped)
    }
}
type Handle = Arc<Mutex<Running>>;
struct Rpc {
    _profile: tempfile::TempDir,
    input: ChildStdin,
    lines: Receiver<Value>,
    id: u64,
    open: HashSet<String>,
    handle: Handle,
}
impl Rpc {
    fn send(&mut self, v: &Value) -> Result<()> {
        if writeln!(self.input, "{v}").is_err() {
            lock(&self.handle).remaining()?;
            return Err(Crashed);
        }
        Ok(())
    }
    fn call(
        &mut self,
        method: &str,
        params: Value,
        mut on: impl FnMut(&Value) -> Result<Option<Value>>,
    ) -> Result<()> {
        self.id += 1;
        self.send(&json!({"jsonrpc":"2.0","method":method,"id":self.id,"params":params}))?;
        loop {
            let timeout = lock(&self.handle).remaining()?;
            let m = match self.lines.recv_timeout(timeout) {
                Ok(m) => m,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    lock(&self.handle).remaining()?;
                    return Err(Crashed);
                }
            };
            lock(&self.handle).progress()?;
            if m["id"] == self.id && m.get("method").is_none() {
                if m.get("error").is_some() {
                    return Err(if method == "session/resume" {
                        SessionLost
                    } else {
                        Crashed
                    });
                }
                return Ok(());
            }
            if let Some(reply) = on(&m)? {
                self.send(&reply)?;
                lock(&self.handle).progress()?
            }
        }
    }
}
#[derive(Default)]
struct State {
    rpc: Option<Rpc>,
    spec: Option<[u8; 32]>,
    failures: Failures,
}
pub struct DshEngine {
    paths: RuntimePaths,
    state: Mutex<State>,
    running: Mutex<Option<Handle>>,
    generation: AtomicU64,
    startup_timeout: Duration,
    progress_timeout: Duration,
    total_timeout: Duration,
    idle: Duration,
}
impl DshEngine {
    pub fn new(paths: RuntimePaths) -> Self {
        Self {
            paths,
            state: Mutex::default(),
            running: Mutex::default(),
            generation: AtomicU64::new(0),
            startup_timeout: Duration::from_secs(120),
            progress_timeout: PROGRESS_TIMEOUT,
            total_timeout: TOTAL_TIMEOUT,
            idle: Duration::from_secs(180),
        }
    }
    fn spawn(&self, s: &LaunchSpec, deadline: Deadline, gen: u64) -> Result<Rpc> {
        let (mut cmd, tools) = install(&self.paths, s)?;
        // rc.5 会自动生成可执行的 profile 补丁。每个进程使用空目录，只共享会话。
        let home = self.paths.state_dir.join("runtime");
        let profile = tempfile::tempdir_in(&home)?;
        cmd.env("DSH_HOME", profile.path())
            .env("AIO_SESSIONS", home.join("dsh/sessions"));
        let mut slot = lock(&self.running);
        if gen != self.generation.load(Ordering::SeqCst) {
            return Err(Stopped);
        }
        let mut child = cmd.spawn()?;
        let input = child.stdin.take().ok_or(Failed)?;
        let stdout = child.stdout.take().ok_or(Failed)?;
        let handle = Arc::new(Mutex::new(Running {
            child,
            deadline,
            ended: None,
        }));
        *slot = Some(handle.clone());
        drop(slot);
        let weak = Arc::downgrade(&handle);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(100));
            let Some(h) = weak.upgrade() else { break };
            let mut r = lock(&h);
            if let Err(why) = r.remaining() {
                r.stop(why);
                break;
            }
            if r.child.try_wait().ok().flatten().is_some() {
                r.ended = Some(Crashed);
                break;
            }
        });
        let (tx, lines) = mpsc::sync_channel(128);
        #[cfg(test)]
        let mut capture = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.paths.state_dir.join("runtime/stdout"))?;
        thread::spawn(move || {
            for line in BufReader::new(stdout)
                .lines()
                .map_while(std::result::Result::ok)
            {
                #[cfg(test)]
                let _ = writeln!(capture, "{line}");
                if let Ok(v) = serde_json::from_str(&line) {
                    if tx.send(v).is_err() {
                        break;
                    }
                }
            }
        });
        let mut rpc = Rpc {
            _profile: profile,
            input,
            lines,
            id: 0,
            open: HashSet::new(),
            handle,
        };
        let mut init = json!({"cwd":self.paths.state_dir.join("runtime/work"),"model":s.model,"provider":if s.protocol.is_none(){"deepseek-official"}else{"aio-third"},"maxTokens":s.max_output});
        if let Some(level) = s.thinking {
            init["reasoningEffort"] = json!(level)
        }
        let mut verified = false;
        rpc.call("initialize", init, |m| {
            if m["method"] == "aio/tools" {
                if m["params"] != json!(tools) {
                    return Err(Failed);
                }
                verified = true
            }
            Ok(None)
        })?;
        if !verified {
            return Err(Failed);
        }
        Ok(rpc)
    }
    fn terminate(&self) {
        if let Some(h) = lock(&self.running).take() {
            lock(&h).stop(Stopped)
        }
    }
    fn run(
        &self,
        spec: &LaunchSpec,
        turn: Option<(&EngineSession, &str, &mut dyn TurnHandler)>,
    ) -> Result<()> {
        let gen = self.generation.load(Ordering::SeqCst);
        if turn.as_ref().is_some_and(|(_, _, h)| h.stopped()) {
            return Err(Stopped);
        }
        let mut state = lock(&self.state);
        let start = Instant::now();
        let limit = start + self.total_timeout;
        let deadline = if self.startup_timeout < self.total_timeout {
            Deadline::Fixed(start + self.startup_timeout, Failed)
        } else {
            Deadline::Fixed(limit, Overlong)
        };
        let fingerprint = spec.fingerprint();
        if state.spec != Some(fingerprint) {
            self.terminate();
            *state = State {
                spec: Some(fingerprint),
                ..State::default()
            };
        }
        if let Some(rpc) = &state.rpc {
            let ended = {
                let mut h = lock(&rpc.handle);
                h.deadline = deadline;
                h.ended
            };
            if let Some(e) = ended {
                state.rpc = None;
                if e == Crashed {
                    let _ = state.failures.record(Err(e));
                }
            }
        }
        state.failures.check()?;
        let warm = turn.is_none();
        let mut backup = None;
        let result = (|| {
            if state.rpc.is_none() {
                state.rpc = Some(self.spawn(spec, deadline, gen)?)
            }
            let rpc = state.rpc.as_mut().ok_or(Failed)?;
            if let Some((session, prompt, handler)) = turn {
                let id = &session.id;
                let path = self.session_path(id)?;
                let route =
                    json!([spec.service_id, spec.protocol, spec.base_url, spec.model]).to_string();
                let marker = self.paths.state_dir.join(format!("route-{id}"));
                if session.resume {
                    if path.is_none() || fs::read_to_string(&marker).ok() != Some(route.clone()) {
                        return Err(SessionLost);
                    }
                } else if path.is_some() {
                    return Err(SessionLost);
                }
                if session.resume && !rpc.open.contains(id) {
                    // 新进程没有旧图片的内存引用，文本文件也只恢复最近一批。
                    if session.has_attachments {
                        return Err(SessionLost);
                    }
                    rpc.call("session/resume", json!({"sessionId":id}), |_| Ok(None))?
                }
                backup = Some(Backup::new(&self.paths.state_dir, id, path.as_deref())?);
                {
                    let mut h = lock(&rpc.handle);
                    h.remaining()?;
                    h.deadline = Deadline::Reply {
                        until: Instant::now() + self.progress_timeout,
                        timeout: self.progress_timeout,
                        limit,
                    };
                }
                let mut events = Events::default();
                let mut on = |m: &Value| events.receive(m, id, &spec.tools, handler);
                let mut blocks = vec![json!({"type":"text","text":prompt})];
                for image in &session.images {
                    blocks
                        .push(json!({"type":"image","mimeType":"image/jpeg","data":base64(image)}));
                }
                rpc.call(
                    "session/prompt",
                    json!({"sessionId":id,"contentBlocks":blocks}),
                    &mut on,
                )?;
                rpc.call("session/wait", json!({"sessionId":id}), &mut on)?;
                if let Some(error) = events.error {
                    return Err(error);
                }
                if events.invalid_tool {
                    return Err(Incomplete);
                }
                if !events.done {
                    return Err(Service(ErrorCode::Incompatible));
                }
                atomic(&marker, route.as_bytes())?;
                rpc.open.insert(id.clone());
            }
            let mut h = lock(&rpc.handle);
            h.remaining()?;
            h.deadline = Deadline::Fixed(Instant::now() + self.idle, Stopped);
            Ok(())
        })();
        let result = if gen != self.generation.load(Ordering::SeqCst) {
            Err(Stopped)
        } else {
            result
        };
        // 只有启动握手成功后才会保存 rpc。先记下阶段，清理后仍按原规则统计崩溃。
        let startup_crash = state.rpc.is_none() && result == Err(Crashed);
        if result.is_err() {
            self.terminate();
            state.rpc = None;
            if let Some(b) = backup {
                b.restore(self)?
            }
        }
        if warm && result.is_ok() {
            return result;
        }
        let result = state.failures.record(result);
        if startup_crash {
            Err(Failed)
        } else {
            result
        }
    }
    fn session_path(&self, id: &str) -> Result<Option<PathBuf>> {
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|x| x.is_ascii_alphanumeric() || matches!(x, b'-' | b'_'))
        {
            return Err(SessionLost);
        }
        let root = self.paths.state_dir.join("runtime/dsh/sessions");
        if root.is_dir() {
            for dir in fs::read_dir(root)? {
                let dir = dir?;
                if dir.file_type()?.is_dir() {
                    let p = dir.path().join(id);
                    if p.is_dir() {
                        return Ok(Some(p));
                    }
                }
            }
        }
        Ok(None)
    }
}
impl Engine for DshEngine {
    fn warm(&self, spec: &LaunchSpec) -> Result<()> {
        self.run(spec, None)
    }
    fn turn(
        &self,
        spec: &LaunchSpec,
        session: &EngineSession,
        prompt: &str,
        h: &mut dyn TurnHandler,
    ) -> Result<()> {
        self.run(spec, Some((session, prompt, h)))
    }
    fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.terminate()
    }
    fn shutdown(&self) {
        self.cancel();
        let mut state = lock(&self.state);
        state.rpc = None;
    }
    fn forget(&self, id: &str) {
        let mut state = lock(&self.state);
        if let Ok(path) = self.session_path(id) {
            if state.rpc.as_ref().is_some_and(|r| r.open.contains(id)) {
                self.terminate();
                state.rpc = None;
            }
            if let Some(dir) = path {
                let _ = fs::remove_dir_all(dir);
            }
            let _ = fs::remove_file(self.paths.state_dir.join(format!("route-{id}")));
        }
    }
}
impl Drop for DshEngine {
    fn drop(&mut self) {
        self.terminate()
    }
}

// SDK 在响应前已写入用户输入。失败时先停止进程，再还原原会话，防止重试重复发送。
struct Backup {
    temp: tempfile::TempDir,
    path: Option<PathBuf>,
    id: String,
}
impl Backup {
    fn new(root: &Path, id: &str, path: Option<&Path>) -> Result<Self> {
        let temp = tempfile::tempdir_in(root)?;
        if let Some(dir) = path {
            for entry in fs::read_dir(dir)? {
                let f = entry?;
                if f.file_type()?.is_file() {
                    fs::copy(f.path(), temp.path().join(f.file_name()))?;
                }
            }
        }
        Ok(Self {
            temp,
            path: path.map(Path::to_owned),
            id: id.into(),
        })
    }
    fn restore(self, engine: &DshEngine) -> Result<()> {
        if let Some(p) = engine.session_path(&self.id)? {
            fs::remove_dir_all(p)?
        }
        if let Some(p) = self.path {
            fs::rename(self.temp.path(), p)?
        }
        Ok(())
    }
}

#[derive(Default)]
struct Events {
    turn: Option<u64>,
    step: Option<u64>,
    attempt: Value,
    seen: HashSet<String>,
    index: Option<u64>,
    done: bool,
    error: Option<EngineError>,
    invalid_tool: bool,
    previous: String,
    current: String,
}
impl Events {
    fn receive(
        &mut self,
        m: &Value,
        id: &str,
        tools: &[ToolSpec],
        h: &mut dyn TurnHandler,
    ) -> Result<Option<Value>> {
        if self.done {
            return Ok(None);
        }
        let p = &m["params"];
        match m["method"].as_str().unwrap_or_default() {
            "session.event" if p["sessionId"] == id => {
                let e = &p["event"];
                if e["type"] == "turn/start" {
                    self.turn = e["data"]["turn"].as_u64()
                }
                if e["data"]["turn"].as_u64() != self.turn {
                    return Ok(None);
                }
                if e["type"] == "tool/result" {
                    // DSH 的参数校验在 aio/tool 之前。先允许模型在本轮自行纠正。
                    self.invalid_tool = matches!(
                        e["data"]["error"]["code"].as_str(),
                        Some("INVALID_ARGS" | "UNKNOWN_TOOL")
                    );
                }
                if e["type"] == "turn/end" {
                    let reason = &e["data"]["reason"];
                    self.done = reason["kind"] == "completed";
                    // 仅检查结构化原因，错误原文可能包含用户的工具参数。
                    if self.error.is_none()
                        && (reason["kind"] == "max-tokens"
                            || matches!(
                                reason["error"]["code"].as_str(),
                                Some("INVALID_TOOL_ARGUMENTS" | "STREAM_CLOSED" | "TRANSPORT")
                            ))
                    {
                        self.error = Some(Incomplete);
                    }
                }
            }
            "aio/error" => self.error = serde_json::from_value(p["code"].clone()).ok().map(Service),
            "aio/start" if p["session"] == id && p["turn"].as_u64() == self.turn => {
                let step = p["step"].as_u64().ok_or(Failed)?;
                let attempt = p["attempt"].as_str().ok_or(Failed)?;
                if self.turn.is_none()
                    || self.step > Some(step)
                    || !self.seen.insert(attempt.to_string())
                {
                    return Ok(None);
                }
                if self.step == Some(step) {
                    h.reset();
                    if !self.previous.is_empty() {
                        h.replay(&self.previous)
                    }
                } else {
                    self.previous.push_str(&self.current)
                }
                self.error = None;
                self.current.clear();
                self.step = Some(step);
                self.attempt = p["attempt"].clone();
                self.index = None;
                h.attempt(step);
            }
            method @ ("aio/think" | "aio/phase") => {
                let Some(event) = EngineEvent::parse(method, p) else {
                    return Ok(None);
                };
                if event.session != id
                    || Some(event.turn) != self.turn
                    || Some(event.step) != self.step
                    || self.attempt != event.attempt
                {
                    return Ok(None);
                }
                match event.kind {
                    EngineEventKind::Think(delta) => h.thinking(&delta),
                    EngineEventKind::Text => h.text_started(),
                    EngineEventKind::Tool(name) => h.tool_draft(&name),
                }
            }
            "aio/text"
                if p["session"] == id
                    && p["turn"].as_u64() == self.turn
                    && p["attempt"] == self.attempt
                    && p["index"].as_u64() > self.index =>
            {
                self.index = p["index"].as_u64();
                if let Some(t) = p["text"].as_str() {
                    self.current.push_str(t);
                    h.text(t)
                }
            }
            "aio/tool" => {
                let name = p["name"].as_str().ok_or(Failed)?;
                if self.turn.is_none() || !tools.iter().any(|v| v.name == name) {
                    return Err(Failed);
                }
                let reply = h.tool(name, p["args"].clone());
                return Ok(Some(
                    json!({"aio":"tool-result","call":p["call"],"text":reply.text,"error":reply.error,"conclude":reply.conclude}),
                ));
            }
            _ => {}
        }
        Ok(None)
    }
}
#[cfg(test)]
#[path = "process_tests.rs"]
pub(crate) mod tests;
