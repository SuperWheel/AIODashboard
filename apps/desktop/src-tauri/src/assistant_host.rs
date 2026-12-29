use dashboard_assistant::*;
use dashboard_core::{CoreError, CoreResult};
use dashboard_storage as storage;
use std::{path::PathBuf, sync::Arc};

fn data_dir() -> PathBuf {
    let mut path = storage::default_db_path();
    path.pop();
    path
}
fn unavailable() -> CoreError {
    CoreError::Unavailable("此设备暂不可用".into())
}

pub(crate) struct Host {
    pub assistant: Assistant,
    platform: Arc<platform::Platform>,
}
impl Host {
    #[cfg(target_os = "android")]
    pub fn image_processed(&self, name: &str) {
        self.platform.image_processed(name)
    }

    #[cfg(target_os = "android")]
    pub fn recent_photos(&self, limit: u32) -> Result<serde_json::Value, AssistantError> {
        self.platform
            .call("recentPhotos", serde_json::json!({"limit": limit.min(40)}))
            .map_err(|_| AssistantError {
                code: ErrorCode::Unknown,
                message: "无法读取最近的照片，请稍后再试。".into(),
            })
    }

    #[cfg(target_os = "android")]
    pub fn read_photo(&self, photo_id: &str) -> Result<serde_json::Value, AssistantError> {
        self.platform
            .call("readPhoto", serde_json::json!({"photoId": photo_id}))
            .map_err(|_| AssistantError {
                code: ErrorCode::AttachmentInvalid,
                message: "照片已不可用，请重新选择。".into(),
            })
    }

    pub fn open_external(&self, url: &str) -> Result<(), AssistantError> {
        let url = tauri::Url::parse(url).map_err(|_| ErrorCode::Invalid)?;
        if url.scheme() != "https"
            || url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(ErrorCode::Invalid.into());
        }
        self.platform.open(url.as_str()).map_err(Into::into)
    }
}

type Api<C> = tauri::plugin::PluginApi<tauri::Wry, C>;

/// 用插件初始化，桌面和手机走同一处。注册在数据目录设好之后。
pub(crate) fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri::Manager;
    tauri::plugin::Builder::<tauri::Wry>::new("aio-mobile")
        .setup(|app, api| {
            let host = init(platform::install(api)?);
            host.assistant
                .connection()
                .and_then(|c| dashboard_core::assistant_attachments::cleanup(&c))?;
            app.manage(host);
            Ok(())
        })
        .on_event(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(host) = app.try_state::<Arc<Host>>() {
                    host.assistant.shutdown()
                }
            }
        })
        .build()
}

fn init(platform: platform::Platform) -> Arc<Host> {
    let platform = Arc::new(platform);
    #[cfg(debug_assertions)]
    if std::env::var_os("AIO_FAKE_ENGINE").as_deref() == Some(std::ffi::OsStr::new("1")) {
        return Arc::new(Host {
            assistant: demo::assistant(|| Ok(storage::open_default()?)),
            platform,
        });
    }
    let runtime = platform.clone();
    let models = ModelService::new(
        Arc::new(FileSettings::new(data_dir().join("assistant"))),
        platform.clone(),
        Arc::new(|id, action| provider::record_change(&storage::open_default()?, id, action)),
        Arc::new(LazyEngine::new(move || runtime.paths())),
    );
    Arc::new(Host {
        assistant: Assistant::new(models, || Ok(storage::open_default()?)),
        platform,
    })
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };
    const KEY: &str = "com.aiolist.assistant.key";
    const HINT: &str = "com.aiolist.assistant.hint";
    const NOT_FOUND: i32 = -25300;
    pub struct Platform;
    pub fn install<C: serde::de::DeserializeOwned>(_: Api<C>) -> tauri::Result<Platform> {
        Ok(Platform)
    }
    impl Platform {
        pub fn paths(&self) -> Result<RuntimePaths, EngineError> {
            let path = |name| {
                std::env::var_os(name)
                    .map(PathBuf::from)
                    .ok_or(EngineError::Missing)
            };
            let node = path("AIO_NODE")?;
            let engine_dir = path("AIO_ENGINE_DIR")?;
            if !node.is_file() || !engine_dir.join("node_modules").is_dir() {
                return Err(EngineError::Missing);
            }
            let state_dir = data_dir().join("assistant/engine");
            std::fs::create_dir_all(&state_dir).map_err(|_| EngineError::Missing)?;
            Ok(RuntimePaths {
                node,
                engine_dir,
                lib_dir: None,
                state_dir,
            })
        }
        pub fn open(&self, url: &str) -> CoreResult<()> {
            let status = std::process::Command::new("/usr/bin/open")
                .arg(url)
                .stderr(std::process::Stdio::null())
                .status()
                .map_err(|_| unavailable())?;
            status.success().then_some(()).ok_or_else(unavailable)
        }
    }
    fn read(service: &str, id: &str) -> CoreResult<Option<String>> {
        match get_generic_password(service, id) {
            Ok(v) => Ok(Some(String::from_utf8(v).map_err(|_| unavailable())?)),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(_) => Err(unavailable()),
        }
    }
    fn store(service: &str, id: &str, value: Option<&str>) -> CoreResult<()> {
        if let Some(s) = value {
            return set_generic_password(service, id, s.as_bytes()).map_err(|_| unavailable());
        }
        match delete_generic_password(service, id) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(_) => Err(unavailable()),
        }
    }
    impl SecretStore for Platform {
        fn put(&self, id: &str, value: &str, hint: Option<&str>) -> CoreResult<()> {
            let old = self.get(id)?;
            let old_hint = read(HINT, id)?;
            // 先撤掉旧提示。即使恢复失败，新密钥也不会对应旧提示。
            store(HINT, id, None)?;
            let result = store(KEY, id, Some(value))
                .and_then(|_| store(HINT, id, Some(hint.unwrap_or_default())));
            if result.is_err() {
                store(KEY, id, old.as_deref())?;
                store(HINT, id, old_hint.as_deref())?;
            }
            result
        }
        fn get(&self, id: &str) -> CoreResult<Option<String>> {
            read(KEY, id)
        }
        fn hint(&self, id: &str) -> CoreResult<SecretHint> {
            let hint = read(HINT, id)?;
            Ok(SecretHint {
                saved: hint.is_some(),
                hint: hint.filter(|s| !s.is_empty()),
            })
        }
        fn delete(&self, id: &str) -> CoreResult<()> {
            store(HINT, id, None)?;
            store(KEY, id, None)
        }
    }
    #[test]
    #[ignore = "会访问系统钥匙串"]
    fn keychain_roundtrip() {
        let id = format!("test-{}", uuid::Uuid::now_v7());
        Platform.put(&id, "fixture", Some("f…")).unwrap();
        assert_eq!(Platform.hint(&id).unwrap().hint.as_deref(), Some("f…"));
        assert_eq!(Platform.get(&id).unwrap().as_deref(), Some("fixture"));
        Platform.delete(&id).unwrap();
        assert!(!Platform.hint(&id).unwrap().saved)
    }
}

#[cfg(target_os = "android")]
mod platform {
    use super::*;
    use serde::{de::DeserializeOwned, Deserialize};
    use serde_json::{json, Value};
    use tauri::plugin::PluginHandle;
    pub struct Platform(PluginHandle<tauri::Wry>);
    pub fn install<C: DeserializeOwned>(api: Api<C>) -> tauri::Result<Platform> {
        Ok(Platform(api.register_android_plugin(
            "com.aiolist.mobile",
            "AioMobilePlugin",
        )?))
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Info {
        node: PathBuf,
        lib_dir: PathBuf,
        engine_dir: PathBuf,
        state_dir: PathBuf,
    }
    #[derive(Deserialize)]
    struct Stored {
        value: Option<String>,
    }
    impl Platform {
        pub(super) fn call<T: DeserializeOwned>(&self, method: &str, args: Value) -> CoreResult<T> {
            self.0
                .run_mobile_plugin(method, args)
                .map_err(|_| unavailable())
        }
        pub fn image_processed(&self, name: &str) {
            let _ = self.call::<Value>("imageProcessed", json!({"name":name}));
        }
        pub fn paths(&self) -> Result<RuntimePaths, EngineError> {
            let i: Info = self
                .call("engineInfo", json!({}))
                .map_err(|_| EngineError::Missing)?;
            Ok(RuntimePaths {
                node: i.node,
                lib_dir: Some(i.lib_dir),
                engine_dir: i.engine_dir,
                state_dir: i.state_dir,
            })
        }
        pub fn open(&self, url: &str) -> CoreResult<()> {
            self.call::<Value>("openExternal", json!({"url":url}))
                .map(drop)
        }
    }
    impl SecretStore for Platform {
        fn put(&self, id: &str, value: &str, hint: Option<&str>) -> CoreResult<()> {
            self.call::<Value>("secretPut", json!({"id":id,"value":value,"hint":hint}))
                .map(drop)
        }
        fn get(&self, id: &str) -> CoreResult<Option<String>> {
            Ok(self.call::<Stored>("secretGet", json!({"id":id}))?.value)
        }
        fn hint(&self, id: &str) -> CoreResult<SecretHint> {
            self.call("secretHint", json!({"id":id}))
        }
        fn delete(&self, id: &str) -> CoreResult<()> {
            self.call::<Value>("secretDelete", json!({"id":id}))
                .map(drop)
        }
    }
}
#[cfg(not(any(target_os = "macos", target_os = "android")))]
mod platform {
    use super::*;
    pub struct Platform;
    pub fn install<C: serde::de::DeserializeOwned>(_: Api<C>) -> tauri::Result<Platform> {
        Ok(Platform)
    }
    impl Platform {
        pub fn paths(&self) -> Result<RuntimePaths, EngineError> {
            Err(EngineError::Missing)
        }
        pub fn open(&self, _: &str) -> CoreResult<()> {
            Err(unavailable())
        }
    }
    impl SecretStore for Platform {
        fn put(&self, _: &str, _: &str, _: Option<&str>) -> CoreResult<()> {
            Err(unavailable())
        }
        fn get(&self, _: &str) -> CoreResult<Option<String>> {
            Err(unavailable())
        }
        fn hint(&self, _: &str) -> CoreResult<SecretHint> {
            Err(unavailable())
        }
        fn delete(&self, _: &str) -> CoreResult<()> {
            Err(unavailable())
        }
    }
}

#[cfg(debug_assertions)]
mod demo {
    use super::*;
    use serde_json::json;

    fn process_events() -> Vec<FakeEvent> {
        use FakeEvent::*;
        let pause = |ms| {
            let ms = if cfg!(test) { 0 } else { ms };
            Delay(std::time::Duration::from_millis(ms))
        };
        let thought = concat!(
            "先看看这周已经完成了多少件待办，再看看还有哪些事情没做完。把这两个数字放在一起，就能知道这周的进度。",
            "我会先查询本周统计。每个人习惯的一周起始日可能不同，所以日期范围沿用设置里的选择。",
            "这次只需要读取统计，不会修改任何待办，也不会给它们添加新标签。",
            "拿到结果后，先看卡片上方的完成数量，再看下方的按时完成和顺延完成。它们都算在已完成的总数里，不需要再加一次。",
            "如果本周还没有完成记录，卡片也会照常显示。可以从剩下的事情里挑一件今天能做完的小事，给自己留一点余地。",
        );
        let mut events = vec![Attempt(1)];
        for chunk in thought.chars().collect::<Vec<_>>().chunks(3) {
            events.push(Thinking(chunk.iter().collect()));
            events.push(pause(80));
        }
        events.extend([
            ToolDraft("query".into()),
            pause(800),
            Tool("query".into(), json!({"action":"stats.summary","args":{}})),
            Attempt(2),
            pause(500),
            TextStarted,
        ]);
        let answer = "本周统计已经查好了。可以先看**已完成**的总数，再看看还有多少件待办。";
        for ch in answer.chars() {
            events.push(Text(ch.to_string()));
            events.push(pause(80));
        }
        events
    }

    #[cfg(not(target_os = "android"))]
    #[test]
    fn demo_process_stream_and_cancel() {
        let dir = tempfile::tempdir().unwrap();
        let host = test_host(dir.path().join("assistant.sqlite"));
        let request = || SendRequest {
            session_id: None,
            text: "演示过程，查看统计".into(),
            source: dashboard_domain::AssistantSource::Typed,
            attachments: None,
            revises: None,
        };
        let mut events = Vec::new();
        host.assistant
            .send(request(), &mut |e| events.push(json!(e)))
            .unwrap();
        let parts = |kind: &str| {
            events
                .iter()
                .filter(|e| e["type"] == kind)
                .filter_map(|e| e["delta"].as_str())
                .collect::<String>()
        };
        assert!(parts("thinking").chars().count() >= 150);
        assert!(events.iter().filter(|e| e["type"] == "text").count() > 1);
        assert_eq!(parts("text").matches("**").count(), 2);
        assert!(events
            .iter()
            .any(|e| e["type"] == "step" && e["step"]["kind"] == "tools"));
        assert!(events
            .iter()
            .any(|e| e["type"] == "result" && e["result"]["action"] == "stats.summary"));
        let end = &events[events.len() - 2..];
        assert_eq!(end[0]["type"], "process");
        assert_eq!(end[1]["type"], "done");

        let mut stopped = None;
        let err = host
            .assistant
            .send(request(), &mut |e| {
                assert!(stopped.is_none());
                if matches!(e, AssistantEvent::Stream(ProcessEvent::Thinking { .. })) {
                    stopped = Some(std::time::Instant::now());
                    host.assistant.cancel();
                }
            })
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Stopped);
        assert!(stopped.unwrap().elapsed() < std::time::Duration::from_secs(1));
    }

    struct Demo(FakeEngine);
    impl Engine for Demo {
        fn warm(&self, s: &LaunchSpec) -> Result<(), EngineError> {
            self.0.warm(s)
        }
        fn cancel(&self) {
            self.0.cancel()
        }
        fn shutdown(&self) {
            self.0.shutdown()
        }
        fn forget(&self, id: &str) {
            self.0.forget(id)
        }
        fn turn(
            &self,
            s: &LaunchSpec,
            session: &EngineSession,
            prompt: &str,
            h: &mut dyn TurnHandler,
        ) -> Result<(), EngineError> {
            let text = prompt
                .rsplit_once("<用户本次输入>")
                .and_then(|(_, t)| t.strip_suffix("</用户本次输入>"))
                .and_then(|v| serde_json::from_str::<String>(v).ok())
                .unwrap_or_default();
            if text.contains("演示过程") {
                self.0.push(process_events());
                return self.0.turn(s, session, prompt, h);
            }
            let event = if text.contains("统计") {
                FakeEvent::Tool(
                    "propose".into(),
                    json!({"direct":true,"actions":[{"action":"open.page","args":{"page":"stats"}}]}),
                )
            } else if text.contains("主题色") {
                FakeEvent::Tool(
                    "propose".into(),
                    json!({"say":"要改这项设置吗？","actions":[{"action":"settings.update","args":{"accent":"blue"}}]}),
                )
            } else if text.contains("生日") {
                FakeEvent::Tool(
                    "propose".into(),
                    json!({"say":"请确认这个生日。","actions":[{"action":"special_day.create","args":{"kind":"birthday","name":text,"day":"1970-03-08"}}]}),
                )
            } else if text.contains("明天") {
                let dates = dashboard_core::assistant_service::date_table()
                    .map_err(|_| EngineError::Failed)?;
                let day = &dates.get(1).ok_or(EngineError::Failed)?.day;
                FakeEvent::Tool(
                    "propose".into(),
                    json!({"say":"请确认这条待办。","actions":[{"action":"todo.create","args":{"title":text,"schedule":{"start":{"day":day}}}}]}),
                )
            } else {
                FakeEvent::Text("你好！可以试试“明天买菜”或“打开统计”。".into())
            };
            self.0.push(vec![event]);
            self.0.turn(s, session, prompt, h)
        }
    }
    pub fn assistant(
        open: impl Fn() -> CoreResult<rusqlite::Connection> + Send + Sync + 'static,
    ) -> Assistant {
        let models = ModelService::new(
            Arc::new(MemorySettings::default()),
            Arc::new(MemorySecrets::default()),
            Arc::new(|_, _| Ok(())),
            Arc::new(Demo(FakeEngine::default())),
        )
        .offline();
        let _ = models.assistant_key_set("official", "demo-local-only");
        Assistant::new(models, open)
    }
}
#[cfg(all(test, debug_assertions, not(target_os = "android")))]
pub(crate) fn test_host(path: PathBuf) -> Arc<Host> {
    Arc::new(Host {
        assistant: demo::assistant(move || Ok(storage::open(&path)?)),
        platform: Arc::new(platform::Platform),
    })
}
