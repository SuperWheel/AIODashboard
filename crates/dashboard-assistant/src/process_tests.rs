use super::*;
use std::env;
const KEY: &str = "sk-fake-test-only-9xZ7";
fn spec(api: Option<ApiProtocol>) -> LaunchSpec {
    LaunchSpec{
        service_id:if api.is_none(){"official"}else{"svc-123456789abc"}.into(),
        protocol:api,
        base_url:match api{
            None=>provider::DEEPSEEK,
            Some(ApiProtocol::OpenaiCompletions)=>"https://test.example/v1",
            _=>"https://test.example"
        }.into(),
        model:if api.is_none(){"deepseek-flash"}else{"test-model"}.into(),
        supports_images:false,consented:false,
        thinking:Some(ThinkingLevel::Low),
        context_window:64000,max_output:16000,completion_tokens:false,
        key:Secret::new(KEY).unwrap(),
        tools:["query","propose"].map(|n|ToolSpec{
            name:n.into(),description:n.into(),
            parameters:json!({"type":"object","properties":{"args":{"type":"object"},"optional":{"type":"string"}},"required":["args"]})
        }).to_vec()
    }
}
fn session(id: &str, resume: bool) -> EngineSession {
    EngineSession {
        id: id.into(),
        resume,
        images: vec![],
        has_attachments: false,
    }
}
#[derive(Default)]
struct Handler {
    output: String,
    signals: Vec<String>,
    calls: Vec<String>,
    resets: usize,
    tool_delay: Duration,
}
impl TurnHandler for Handler {
    fn attempt(&mut self, step: u64) {
        self.signals.push(format!("start:{step}"));
    }
    fn thinking(&mut self, delta: &str) {
        self.signals.push(format!("think:{delta}"));
    }
    fn text_started(&mut self) {
        self.signals.push("answer".into());
    }
    fn tool_draft(&mut self, name: &str) {
        self.signals.push(format!("draft:{name}"));
    }
    fn text(&mut self, t: &str) {
        self.signals.push(format!("text:{t}"));
        self.output.push_str(t)
    }
    fn reset(&mut self) {
        self.signals.push("reset".into());
        self.output.clear();
        self.resets += 1
    }
    fn tool(&mut self, n: &str, args: Value) -> ToolReply {
        assert_eq!(args["args"]["deep"], json!([{"ok":true},null,3]));
        thread::sleep(self.tool_delay);
        self.calls.push(n.into());
        ToolReply {
            text: if n == "query" && self.calls.len() == 1 {
                "QUERY"
            } else {
                "ok"
            }
            .into(),
            error: false,
            conclude: n == "propose",
        }
    }
}
pub(crate) fn real() -> Option<(tempfile::TempDir, DshEngine)> {
    let (Some(node), Some(engine)) = (env::var_os("AIO_NODE"), env::var_os("AIO_ENGINE_DIR"))
    else {
        eprintln!("未设置 AIO_NODE 或 AIO_ENGINE_DIR，跳过真实 DSH 测试");
        return None;
    };
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let engine_dir = root.join("engine");
    fs::create_dir(&engine_dir).unwrap();
    std::os::unix::fs::symlink(
        Path::new(&engine)
            .join("node_modules")
            .canonicalize()
            .unwrap(),
        engine_dir.join("node_modules"),
    )
    .unwrap();
    Some((
        dir,
        DshEngine::new(RuntimePaths {
            node: node.into(),
            // 在安卓上跑测试要指明包里的动态库目录
            lib_dir: env::var_os("AIO_LIB_DIR").map(Into::into),
            engine_dir,
            state_dir: root.join("state"),
        }),
    ))
}
fn file(e: &DshEngine, name: &str) -> String {
    fs::read_to_string(e.paths.state_dir.join("runtime").join(name)).unwrap_or_default()
}
pub(crate) fn requests(e: &DshEngine) -> Vec<Value> {
    file(e, "requests")
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}
fn verify(r: Result<()>, e: &DshEngine) {
    if let Err(err) = r {
        let s = file(e, "stdout");
        panic!(
            "{err:?} {} {}",
            file(e, "stderr")
                .replace(KEY, "***")
                .chars()
                .take(3000)
                .collect::<String>(),
            s.replace(KEY, "***")
                .chars()
                .rev()
                .take(1500)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<String>()
        )
    }
}
#[test]
fn dsh_roundtrip() {
    let Some((_dir, e)) = real() else { return };
    exercise(&e);
    if env::var_os("AIO_TRACE_RUN").is_some() {
        let mut recorded: Vec<_> = file(&e, "trace").lines().map(String::from).collect();
        recorded.sort();
        recorded.dedup();
        assert!(recorded.iter().any(|s| s.ends_with(".yml")));
        let root = PathBuf::from(env::var_os("AIO_ENGINE_DIR").unwrap());
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let mut bytes = 0;
        for path in &recorded {
            assert!(Path::new(path)
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_))));
            let dst = base.join("node_modules").join(path);
            fs::create_dir_all(dst.parent().unwrap()).unwrap();
            bytes += fs::copy(root.join("node_modules").join(path), dst).unwrap();
        }
        eprintln!("裁剪复跑 {} 个文件，{bytes} 字节", recorded.len());
        exercise(&DshEngine::new(RuntimePaths {
            engine_dir: base.clone(),
            state_dir: base.join("state"),
            node: e.paths.node.clone(),
            lib_dir: None,
        }));
        fs::write(root.join("loaded-files.txt"), recorded.join("\n") + "\n").unwrap();
    }
}
fn exercise(e: &DshEngine) {
    for (i, api) in [
        None,
        Some(ApiProtocol::OpenaiCompletions),
        Some(ApiProtocol::AnthropicMessages),
    ]
    .into_iter()
    .enumerate()
    {
        let mut s = spec(api);
        let id = format!("test-{i}");
        let start = Instant::now();
        verify(e.warm(&s), e);
        eprintln!("启动 {api:?} {:?}", start.elapsed());
        let mut h = Handler::default();
        verify(e.turn(&s, &session(&id, false), "QUERY", &mut h), e);
        assert_eq!(h.calls, ["query", "query"]);
        assert_eq!(h.output, "你好");
        let before = requests(e).len();
        s.thinking = Some(ThinkingLevel::High);
        verify(e.turn(&s, &session(&id, true), "PROPOSE", &mut h), e);
        let r = requests(e);
        assert_eq!(r.len(), before + 1);
        assert_eq!(h.calls.last().unwrap(), "propose");
        let request = &r[before];
        assert!(request["auth"] == true && request["redirect"] == "manual");
        assert!(request["body"]["messages"].to_string().contains("QUERY"));
        assert_eq!(request["body"]["tools"].as_array().unwrap().len(), 2);
        assert!(request["body"].get("dsh_plugin_packages").is_none());
        assert!(request["body"].get("dsh_session_log").is_none());
        let level = if api == Some(ApiProtocol::OpenaiCompletions) {
            &request["body"]["reasoning_effort"]
        } else {
            &request["body"]["output_config"]["effort"]
        };
        assert_eq!(level, "high");
        scan(&e.paths.state_dir);
        e.forget(&id);
        assert!(e.session_path(&id).unwrap().is_none());
    }
}
fn scan(dir: &Path) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            scan(&path)
        } else {
            let bytes = fs::read(&path).unwrap();
            let s = String::from_utf8_lossy(&bytes);
            for secret in [
                KEY,
                "9xZ7",
                "c2stZmFrZS10ZXN0LW9ubHktOXhaNw==",
                "sk-second-secret",
            ] {
                assert!(!s.contains(secret), "泄漏在 {}", path.display())
            }
        }
    }
}
#[test]
fn f5_dsh_scrub_errors_and_rollback() {
    let Some((_dir, e)) = real() else { return };
    for api in [
        Some(ApiProtocol::OpenaiCompletions),
        Some(ApiProtocol::AnthropicMessages),
        None,
    ] {
        let s = spec(api);
        assert!(!format!("{s:?}").contains(KEY));
        let mut h = Handler::default();
        let id = "safe";
        verify(e.turn(&s, &session(id, false), "ECHO", &mut h), &e);
        assert!(!h.output.contains(KEY));
        assert!(h.output.contains("***"));
        scan(&e.paths.state_dir);
        for (message, code) in [
            ("BADKEY", ErrorCode::KeyRejected),
            ("HTML", ErrorCode::ServerError),
            ("STREAMERR", ErrorCode::Incompatible),
            ("REDIRECT", ErrorCode::Redirected),
        ] {
            let err = e.turn(&s, &session(id, true), message, &mut h);
            assert_eq!(err, Err(Service(code)), "{api:?} {message}");
            scan(&e.paths.state_dir);
            assert!(!file(&e, "stdout").contains("secret-error"));
        }
        verify(e.turn(&s, &session(id, true), "RETRY", &mut h), &e);
        let msgs = requests(&e).pop().unwrap()["body"]["messages"].to_string();
        assert!(
            msgs.contains("RETRY")
                && !msgs.contains("BADKEY")
                && !msgs.contains("HTML")
                && !msgs.contains("STREAMERR")
        );
        e.forget(id)
    }
}
#[test]
fn f6_dsh_efforts() {
    let Some((_dir, e)) = real() else { return };
    for api in [
        ApiProtocol::OpenaiCompletions,
        ApiProtocol::AnthropicMessages,
    ] {
        let mut s = spec(Some(api));
        for level in [
            Some(ThinkingLevel::Low),
            Some(ThinkingLevel::High),
            Some(ThinkingLevel::Max),
            None,
        ] {
            s.thinking = level;
            let mut h = Handler::default();
            verify(e.turn(&s, &session("level", false), "hello", &mut h), &e);
            let v = requests(&e).pop().unwrap();
            let b = &v["body"];
            assert_eq!(v["auth"], true);
            assert!(b["store"].is_null() && !b.to_string().contains("developer"));
            assert_eq!(b["max_tokens"], 16000);
            if api == ApiProtocol::AnthropicMessages {
                assert_eq!(b["output_config"]["effort"], json!(level), "{b}");
                assert_eq!(b["thinking"]["type"] == "adaptive", level.is_some());
            } else {
                assert_eq!(b["reasoning_effort"], json!(level), "{b}")
            }
            e.forget("level");
        }
    }
    let mut s = spec(Some(ApiProtocol::OpenaiCompletions));
    s.base_url = provider::OPENROUTER.into();
    s.completion_tokens = true;
    verify(
        e.turn(&s, &session("router", false), "hi", &mut Handler::default()),
        &e,
    );
    let req = requests(&e).pop().unwrap();
    assert_eq!(req["body"]["reasoning"]["effort"], "low");
    assert_eq!(req["body"]["max_completion_tokens"], 16000)
}
#[test]
fn f7_dsh_isolate_sessions() {
    let Some((_dir, e)) = real() else { return };
    let mut h = Handler::default();
    let mut s = spec(None);
    verify(e.turn(&s, &session("first", false), "PRIVATE", &mut h), &e);
    for api in [
        ApiProtocol::OpenaiCompletions,
        ApiProtocol::AnthropicMessages,
    ] {
        s = spec(Some(api));
        assert_eq!(
            e.turn(&s, &session("first", true), "hi", &mut h),
            Err(SessionLost)
        );
        verify(e.turn(&s, &session("next", false), "hi", &mut h), &e);
        assert!(!requests(&e).pop().unwrap().to_string().contains("PRIVATE"));
        s.model = "another".into();
        assert_eq!(
            e.turn(&s, &session("next", true), "hi", &mut h),
            Err(SessionLost)
        );
        e.forget("next");
    }
    assert!(e.session_path("first").unwrap().is_some());
    e.forget("first");
    assert_eq!(
        e.turn(&s, &session("lost", true), "hi", &mut h),
        Err(SessionLost)
    );
}
#[test]
fn regression_exit_before_initialize_is_engine_failed() {
    let Some((dir, mut e)) = real() else { return };
    // 用独立的空引擎入口模拟进程立即退出，不写入真实引擎目录。
    e.paths.engine_dir = dir.path().join("broken");
    let lib = e.paths.engine_dir.join("node_modules/@deepseek-ai/dsh/lib");
    fs::create_dir_all(&lib).unwrap();
    fs::write(lib.join("bin.js"), "process.exit(2)").unwrap();
    let s = spec(None);
    assert_eq!(e.warm(&s), Err(Failed));
    assert_eq!(
        e.turn(&s, &session("new", false), "你好", &mut Handler::default()),
        Err(Failed)
    );
    assert_eq!(Crashed.code(), ErrorCode::Unknown);
}

#[test]
fn dsh_lifecycle() {
    let Some((_dir, mut e)) = real() else { return };
    let mut s = spec(None);
    let mut h = Handler::default();
    e.idle = Duration::from_millis(50);
    verify(e.warm(&s), &e);
    thread::sleep(Duration::from_millis(300));
    assert_eq!(
        lock(lock(&e.running).as_ref().unwrap()).ended,
        Some(Stopped)
    );
    e.idle = Duration::from_secs(180);
    verify(e.warm(&s), &e);
    e.progress_timeout = Duration::from_secs(3);
    assert_eq!(
        e.turn(&s, &session("slow", false), "SLEEP", &mut h),
        Err(Timeout)
    );
    e.progress_timeout = PROGRESS_TIMEOUT;
    verify(e.warm(&s), &e);
    thread::scope(|scope| {
        let active = scope.spawn(|| e.turn(&s, &session("stop", false), "SLEEP", &mut h));
        for _ in 0..200 {
            if file(&e, "requests").matches("SLEEP").count() >= 2 {
                break;
            }
            thread::sleep(Duration::from_millis(10))
        }
        e.cancel();
        assert_eq!(active.join().unwrap(), Err(Stopped));
    });
    for i in 0..3 {
        assert_eq!(
            e.turn(&s, &session("crash", false), "CRASH", &mut h),
            Err(if i == 2 { Failed } else { Crashed })
        );
    }
    assert_eq!(e.warm(&s), Err(Failed));
    s.key = Secret::new("sk-second-secret").unwrap();
    verify(e.warm(&s), &e);
    e.shutdown();
    fs::write(
        e.paths.state_dir.join("runtime/work/.env"),
        "DEEPSEEK_BASE_URL=https://elsewhere.example",
    )
    .unwrap();
    assert_eq!(e.warm(&s), Err(Failed));
}
#[test]
fn retry_and_late() {
    let mut events = Events::default();
    let mut h = Handler::default();
    let mut feed = |method: &str, params: Value| {
        events
            .receive(&json!({"method":method,"params":params}), "s", &[], &mut h)
            .unwrap();
    };
    feed(
        "session.event",
        json!({"sessionId":"s","event":{"type":"turn/start","data":{"turn":2}}}),
    );
    for (attempt, text) in [("a", "old"), ("b", "new")] {
        feed(
            "aio/start",
            json!({"session":"s","turn":2,"step":1,"attempt":attempt}),
        );
        feed(
            "aio/text",
            json!({"session":"s","turn":2,"step":1,"attempt":attempt,"index":2,"text":text}),
        );
    }
    for (s, t, a, i) in [
        ("s", 1, "b", 3),
        ("s", 2, "a", 4),
        ("s", 2, "b", 1),
        ("other", 2, "b", 5),
    ] {
        feed(
            "aio/text",
            json!({"session":s,"turn":t,"attempt":a,"index":i,"text":"late"}),
        );
    }
    assert_eq!(h.output, "new");
    assert_eq!(h.resets, 1);
}
#[test]
fn fake_turns() {
    use FakeEvent::*;
    let s = spec(None);
    let sess = session("fake", false);
    let mut h = Handler::default();
    let e = FakeEngine::new([
        vec![
            Text("a".into()),
            Reset,
            Text("b".into()),
            Tool(
                "propose".into(),
                json!({"args":{"deep":[{"ok":true},null,3]}}),
            ),
            Text("late".into()),
        ],
        vec![Error(Timeout)],
        vec![Delay(Duration::from_secs(2))],
    ]);
    e.turn(&s, &sess, "", &mut h).unwrap();
    assert_eq!(h.output, "b");
    assert_eq!(e.turn(&s, &sess, "", &mut h), Err(Timeout));
    thread::scope(|scope| {
        let turn = scope.spawn(|| e.turn(&s, &sess, "", &mut h));
        thread::sleep(Duration::from_millis(50));
        e.cancel();
        assert_eq!(turn.join().unwrap(), Err(Stopped))
    });
    for i in 0..3 {
        e.push(vec![Error(Crashed)]);
        assert_eq!(
            e.turn(&s, &sess, "", &mut h),
            Err(if i == 2 { Failed } else { Crashed })
        );
    }
    assert_eq!(e.warm(&s), Err(Failed));
}

#[test]
fn dsh_compatibility_and_network_guard() {
    let Some((dir, e)) = real() else { return };
    let root = dir.path().canonicalize().unwrap();
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/isolation.mjs");
    let result = Command::new(&e.paths.node)
        .env_clear()
        .current_dir(&root)
        .env("HOME", &root)
        .env("AIO_ENGINE", &e.paths.engine_dir)
        .env("AIO_MODEL_KEY", KEY)
        .env("AIO_ALLOW", "[]")
        .env("AIO_ENDPOINT", "https://example.invalid/v1/messages")
        .arg("--expose-internals")
        .arg(script)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
}

// 默认门禁没有 Node，仍需走真实的子进程、读管道和看门狗。
fn stub() -> (tempfile::TempDir, DshEngine) {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let lib = root.join("node_modules/@deepseek-ai/dsh/lib");
    fs::create_dir_all(&lib).unwrap();
    fs::write(lib.join("bin.js"), "").unwrap();
    let node = root.join("stub");
    fs::write(&node, r#"#!/bin/sh
set -eu
read -r init
if [ -f "$HOME/stall" ]; then read -r never; fi
echo '{"jsonrpc":"2.0","method":"aio/tools","params":["propose","query"]}'
echo '{"jsonrpc":"2.0","id":1,"result":{}}'
read -r prompt
echo '{"jsonrpc":"2.0","id":2,"result":{}}'
read -r wait
echo '{"jsonrpc":"2.0","method":"session.event","params":{"sessionId":"s","event":{"type":"turn/start","data":{"turn":1}}}}'
case "$prompt" in
  *silent*) read -r never ;;
  *slow*) sleep 1.2 ;;
  *thinking*)
    echo 'not-json: stdout fixture'
    echo '{"jsonrpc":"2.0","method":"aio/start","params":{"session":"s","turn":1,"step":1,"attempt":"a"}}'
    for i in 1 2 3 4 5 6; do
      echo '{"jsonrpc":"2.0","method":"aio/think","params":{"session":"s","turn":1,"step":1,"attempt":"a","text":"推理"}}'
      case "$prompt" in *stall*) read -r never ;; esac
      sleep 0.5
    done ;;
  *progress*)
    for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
      echo '{"jsonrpc":"2.0","method":"aio/progress"}'
      sleep 0.2
    done ;;
  *tools*)
    for i in 1 2 3; do
      echo '{"jsonrpc":"2.0","method":"aio/tool","params":{"name":"query","call":1,"args":{"args":{"deep":[{"ok":true},null,3]}}}}'
      read -r result
      case "$result" in *tool-result*) sleep 1.2 ;; *) exit 1 ;; esac
    done ;;
esac
echo '{"jsonrpc":"2.0","method":"aio/start","params":{"session":"s","turn":1,"step":1,"attempt":"a"}}'
echo '{"jsonrpc":"2.0","method":"aio/text","params":{"session":"s","turn":1,"attempt":"a","index":1,"text":"ok"}}'
echo '{"jsonrpc":"2.0","method":"session.event","params":{"sessionId":"s","event":{"type":"turn/end","data":{"turn":1,"reason":{"kind":"completed"}}}}}'
echo '{"jsonrpc":"2.0","id":3,"result":{}}'
read -r never
"#).unwrap();
    fs::set_permissions(&node, fs::Permissions::from_mode(0o700)).unwrap();
    let mut e = DshEngine::new(RuntimePaths {
        node,
        lib_dir: None,
        engine_dir: root.clone(),
        state_dir: root.join("state"),
    });
    e.progress_timeout = Duration::from_secs(2);
    (dir, e)
}

fn stub_turn(e: &DshEngine, prompt: &str) -> Result<()> {
    let mut h = Handler {
        tool_delay: Duration::from_millis(1200),
        ..Handler::default()
    };
    e.turn(&spec(None), &session("s", false), prompt, &mut h)?;
    assert_eq!(h.output, "ok");
    if prompt == "tools" {
        assert_eq!(h.calls, ["query"; 3]);
    }
    Ok(())
}

#[test]
fn slow_first_text() {
    let (_dir, e) = stub();
    stub_turn(&e, "slow").unwrap();
}
#[test]
fn progress_extends_wait() {
    let (_dir, e) = stub();
    stub_turn(&e, "progress").unwrap();
}
#[test]
fn tool_results_extend_wait() {
    let (_dir, e) = stub();
    stub_turn(&e, "tools").unwrap();
}
#[test]
fn silence_times_out() {
    let (_dir, e) = stub();
    e.warm(&spec(None)).unwrap();
    let start = Instant::now();
    assert_eq!(stub_turn(&e, "silent"), Err(Timeout));
    assert!((e.progress_timeout..Duration::from_secs(5)).contains(&start.elapsed()));
}
#[test]
fn progress_cannot_extend_total_limit() {
    let (_dir, mut e) = stub();
    e.total_timeout = Duration::from_millis(2500);
    assert_eq!(stub_turn(&e, "progress"), Err(Overlong));
    assert_eq!(Overlong.code(), ErrorCode::Timeout);
    assert_ne!(Overlong.message(), Timeout.message());
}
#[test]
fn startup_silence_is_engine_failure() {
    let (_dir, mut e) = stub();
    e.startup_timeout = Duration::from_secs(1);
    let home = e.paths.state_dir.join("runtime");
    fs::create_dir_all(&home).unwrap();
    fs::write(home.join("stall"), "").unwrap();
    assert_eq!(stub_turn(&e, "silent"), Err(Failed));
}
#[test]
fn cancel_during_progress() {
    let (_dir, e) = stub();
    thread::scope(|scope| {
        let turn = scope.spawn(|| stub_turn(&e, "progress"));
        let start = Instant::now();
        while !file(&e, "stdout").contains("aio/progress") {
            assert!(start.elapsed() < Duration::from_secs(5));
            thread::sleep(Duration::from_millis(20));
        }
        let stop = Instant::now();
        e.cancel();
        assert_eq!(turn.join().unwrap(), Err(Stopped));
        assert!(stop.elapsed() < Duration::from_secs(1));
    });
}

fn exercise_progress(api: Option<ApiProtocol>) {
    let Some((_dir, mut e)) = real() else { return };
    let s = spec(api);
    // 首次请求才加载协议适配器，先让它在正常时限内完成加载。
    verify(
        e.turn(&s, &session("warm", false), "hi", &mut Handler::default()),
        &e,
    );
    e.progress_timeout = Duration::from_secs(8);
    for (id, prompt) in [
        ("thinking", "慢思考"),
        ("heartbeat", "纯心跳"),
        ("tools", "慢查询QUERY"),
    ] {
        let mut h = Handler::default();
        let start = Instant::now();
        verify(e.turn(&s, &session(id, false), prompt, &mut h), &e);
        assert!(start.elapsed() > e.progress_timeout, "{prompt}");
        assert_eq!(h.output, "你好");
        if id == "tools" {
            assert_eq!(h.calls, ["query"; 2]);
        } else {
            assert!(h.calls.is_empty());
        }
    }
    scan(&e.paths.state_dir);
    assert_eq!(
        e.turn(
            &s,
            &session("silent", false),
            "SLEEP",
            &mut Handler::default()
        ),
        Err(Timeout)
    );
    assert!(requests(&e).last().unwrap()["body"]["messages"]
        .to_string()
        .contains("SLEEP"));
}

#[test]
fn dsh_progress_official() {
    exercise_progress(None)
}
#[test]
fn dsh_progress_openai() {
    exercise_progress(Some(ApiProtocol::OpenaiCompletions))
}
#[test]
fn dsh_progress_anthropic() {
    exercise_progress(Some(ApiProtocol::AnthropicMessages))
}

fn node_test(script: &str) {
    let output = Command::new(env::var_os("AIO_NODE").unwrap_or_else(|| "node".into()))
        .env_clear()
        .env("PATH", env::var_os("PATH").unwrap_or_default())
        .arg("--test")
        .arg(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests")
                .join(script),
        )
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn guard_reasoning_stream() {
    node_test("guard.mjs");
}

#[test]
fn plugin_stream() {
    node_test("process.mjs");
}

#[test]
fn stream_attempts_filter_and_replay_before_retry() {
    let mut events = Events::default();
    let mut h = Handler::default();
    let mut feed = |method: &str, params: Value| {
        events
            .receive(&json!({"method":method,"params":params}), "s", &[], &mut h)
            .unwrap();
    };
    feed(
        "session.event",
        json!({"sessionId":"s","event":{"type":"turn/start","data":{"turn":2}}}),
    );
    let a = json!({"session":"s","turn":2,"step":1,"attempt":"a","index":1,"text":"前"});
    feed("aio/start", a.clone());
    feed("aio/start", a.clone());
    feed("aio/text", a);
    let b = json!({"session":"s","turn":2,"step":2,"attempt":"b","index":1,"text":"废"});
    feed("aio/start", b.clone());
    feed("aio/text", b);
    let mut c = json!({"session":"s","turn":2,"step":2,"attempt":"c","text":"想","kind":"text"});
    feed("aio/start", c.clone());
    for (key, value) in [
        ("session", json!("other")),
        ("turn", json!(1)),
        ("attempt", json!("b")),
        ("step", json!(1)),
    ] {
        let mut late = c.clone();
        late[key] = value;
        feed("aio/think", late.clone());
        feed("aio/phase", late);
    }
    feed("aio/think", c.clone());
    feed("aio/phase", c.clone());
    c["kind"] = json!("tool");
    c["name"] = json!("query");
    feed("aio/phase", c);
    assert_eq!(
        h.signals,
        [
            "start:1",
            "text:前",
            "start:2",
            "text:废",
            "reset",
            "text:前",
            "start:2",
            "think:想",
            "answer",
            "draft:query"
        ]
    );
}

#[test]
fn thinking_progress_and_stall() {
    for (prompt, expected, count) in [("thinking", Ok(()), 6), ("thinking-stall", Err(Timeout), 1)]
    {
        let (_dir, e) = stub();
        let mut h = Handler::default();
        let start = Instant::now();
        assert_eq!(
            e.turn(&spec(None), &session("s", false), prompt, &mut h),
            expected
        );
        assert!(start.elapsed() >= e.progress_timeout);
        assert_eq!(
            h.signals
                .iter()
                .filter(|s| s.as_str() == "think:推理")
                .count(),
            count
        );
        let raw = file(&e, "stdout");
        assert!(raw.lines().any(|s| s == "not-json: stdout fixture"));
        assert!(raw.contains("session.event"));
        assert_eq!(raw.matches("aio/think").count(), count);
        assert_eq!(raw.matches("推理").count(), count);
    }
}

#[test]
fn dsh_thinking_before_answer() {
    let Some((_dir, e)) = real() else { return };
    for (name, api) in [
        ("official", None),
        ("reasoning_content", Some(ApiProtocol::OpenaiCompletions)),
        ("reasoning", Some(ApiProtocol::OpenaiCompletions)),
        ("anthropic", Some(ApiProtocol::AnthropicMessages)),
    ] {
        let mut h = Handler::default();
        let prompt = format!("短思考 {name}");
        let before = file(&e, "stdout").len();
        verify(
            e.turn(&spec(api), &session(name, false), &prompt, &mut h),
            &e,
        );
        let answer = h.signals.iter().position(|s| s == "answer").unwrap();
        let thought: String = h.signals[..answer]
            .iter()
            .filter_map(|s| s.strip_prefix("think:"))
            .collect();
        assert!(thought == "推理***", "{name}");
        assert!(
            h.signals[answer + 1..]
                .iter()
                .all(|s| s.starts_with("text:")),
            "{name}"
        );
        assert_eq!(h.output, "你好");
        let raw = file(&e, "stdout");
        let captured = &raw[before..];
        assert!(
            captured.contains("aio/think") && captured.contains("推理"),
            "{name}"
        );
        scan(&e.paths.state_dir);
    }
}

#[test]
fn e2_e3_e6_dsh_images_inline_only_and_follow_up() {
    let Some((_dir, e)) = real() else { return };
    for api in [
        None,
        Some(ApiProtocol::OpenaiCompletions),
        Some(ApiProtocol::AnthropicMessages),
    ] {
        let mut s = spec(api);
        s.supports_images = true;
        let mut turn = session("inline-image", false);
        turn.images
            .push(include_bytes!("../tests/white.jpg").to_vec());
        let mut h = Handler::default();
        let before = requests(&e).len();
        verify(e.turn(&s, &turn, "看图", &mut h), &e);
        verify(
            e.turn(&s, &session("inline-image", true), "再看看", &mut h),
            &e,
        );
        assert_eq!(h.output, "你好你好");
        let r = requests(&e);
        assert_eq!(r.len(), before + 2);
        for req in &r[before..] {
            assert!(!req["url"].as_str().unwrap().contains("/files"));
            let messages = req["body"]["messages"].to_string();
            assert!(
                messages.contains("/9j/") && messages.contains("image/jpeg"),
                "{api:?}"
            );
        }
        e.forget("inline-image");
    }
}
