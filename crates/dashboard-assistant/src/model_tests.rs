use super::*;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    thread,
};
use ApiProtocol::*;
const KEY: &str = "sk-test-only-key-9876";
const OTHER: &str = "sk-another-key-1234";
#[derive(Default)]
struct Secrets(Mutex<HashMap<String, (String, Option<String>)>>);
impl SecretStore for Secrets {
    fn put(&self, id: &str, v: &str, h: Option<&str>) -> CoreResult<()> {
        lock(&self.0).insert(id.into(), (v.into(), h.map(String::from)));
        Ok(())
    }
    fn get(&self, id: &str) -> CoreResult<Option<String>> {
        Ok(lock(&self.0).get(id).map(|v| v.0.clone()))
    }
    fn hint(&self, id: &str) -> CoreResult<SecretHint> {
        Ok(lock(&self.0)
            .get(id)
            .map(|v| SecretHint {
                saved: true,
                hint: v.1.clone(),
            })
            .unwrap_or_default())
    }
    fn delete(&self, id: &str) -> CoreResult<()> {
        lock(&self.0).remove(id);
        Ok(())
    }
}
struct Request {
    line: String,
    headers: String,
    body: Value,
}
struct Server {
    addr: String,
    requests: Arc<Mutex<Vec<Request>>>,
    max: Arc<AtomicUsize>,
    dir: tempfile::TempDir,
    log: Arc<Mutex<Vec<String>>>,
}
impl Drop for Server {
    fn drop(&mut self) {
        let _ = TcpStream::connect(&self.addr);
    }
}
impl Server {
    fn start(
        respond: impl Fn(&Request) -> (u16, String) + Sync + Send + 'static,
    ) -> (Self, ModelService) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let requests = Arc::new(Mutex::new(vec![]));
        let max = Arc::new(AtomicUsize::new(0));
        let dir = tempfile::tempdir().unwrap();
        let log = Arc::new(Mutex::new(vec![]));
        let server = Self {
            addr: addr.clone(),
            requests: requests.clone(),
            max: max.clone(),
            dir,
            log: log.clone(),
        };
        let mut service = ModelService::new(
            Arc::new(FileSettings::new(server.dir.path())),
            Arc::new(Secrets::default()),
            Arc::new(move |id, action| {
                lock(&log).push(format!("{id} {action}"));
                Ok(())
            }),
            Arc::new(FakeEngine::default()),
        );
        service.http = Http {
            local: Some(format!("http://{addr}")),
        };
        let current = Arc::new(AtomicUsize::new(0));
        let respond = Arc::new(respond);
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut input = BufReader::new(stream);
                let mut line = String::new();
                if input.read_line(&mut line).unwrap_or_default() == 0 {
                    break;
                }
                let mut headers = String::new();
                let mut len = 0;
                loop {
                    let mut h = String::new();
                    if input.read_line(&mut h).unwrap_or_default() == 0 || h == "\r\n" {
                        break;
                    }
                    if let Some(size) = h.to_lowercase().strip_prefix("content-length:") {
                        len = size.trim().parse().unwrap()
                    }
                    headers.push_str(&h);
                }
                let mut buf = vec![0; len];
                input.read_exact(&mut buf).unwrap();
                let req = Request {
                    line,
                    headers,
                    body: serde_json::from_slice(&buf).unwrap_or_default(),
                };
                let current = current.clone();
                let max = max.clone();
                let respond = respond.clone();
                let requests = requests.clone();
                let addr = addr.clone();
                thread::spawn(move || {
                    max.fetch_max(
                        current.fetch_add(1, Ordering::Relaxed) + 1,
                        Ordering::Relaxed,
                    );
                    let (code, body) = respond(&req);
                    lock(&requests).push(req);
                    current.fetch_sub(1, Ordering::Relaxed);
                    let mut stream = input.into_inner();
                    let _=write!(stream,"HTTP/1.1 {code} Result\r\nContent-Length: {}\r\nLocation: http://{addr}/redirected\r\nConnection: close\r\n\r\n{body}",body.len());
                });
            }
        });
        (server, service)
    }
    fn count(&self) -> usize {
        lock(&self.requests).len()
    }
}
fn probe(api: ApiProtocol) -> ServiceProbe {
    ServiceProbe {
        service_id: None,
        preset: None,
        protocol: Some(api),
        base_url: "https://example.test".into(),
        key: Some(KEY.into()),
        model: None,
    }
}
fn draft(api: ApiProtocol) -> ServiceDraft {
    let mut m = ModelOption::new("abc");
    m.levels(Some(LEVELS.to_vec()));
    ServiceDraft {
        service_id: None,
        preset: None,
        protocol: api,
        base_url: "https://example.test".into(),
        name: "第一家".into(),
        key: Some(KEY.into()),
        models: vec![m],
        model: "abc".into(),
    }
}
fn ok_list(result: ModelList) -> Vec<ModelOption> {
    match result {
        ModelList::Success { models, .. } => models,
        _ => panic!("{result:?}"),
    }
}
fn response(req: &Request) -> (u16, String) {
    if req.line.starts_with("GET /user/balance") {
        return (200, json!({"is_available":true}).to_string());
    }
    if req.line.starts_with("GET") {
        return (
            200,
            json!({"data":[{"id":"abc","reasoning_levels":["low","high","max"]}]}).to_string(),
        );
    }
    if req.body["stream"] == false {
        return (200,json!({"content":[{"type":"tool_use","name":"ping"}],"choices":[{"message":{"tool_calls":[{"function":{"name":"ping"}}]}}]}).to_string());
    }
    let level = req.body["reasoning_effort"]
        .as_str()
        .or_else(|| req.body["output_config"]["effort"].as_str())
        .or_else(|| req.body["reasoning"]["effort"].as_str());
    let code = match req.body["model"].as_str().unwrap_or_default() {
        "ignored" => 200,
        "vector" | "no-tools" => 400,
        "none" if level.is_some() => 422,
        "two" if level == Some("max") => 400,
        "completion" if req.body.get("max_tokens").is_some() => 400,
        "limited" => 429,
        "quota" => 402,
        "invalid-key" => 401,
        "err" => 503,
        _ if level == Some("invalid") => 400,
        _ => 200,
    };
    (code, "{}".into())
}
#[test]
fn f3_separate_credentials() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        let (srv, s) = Server::start(response);
        let add = |key: &str| {
            let mut d = draft(api);
            d.key = Some(key.into());
            s.assistant_provider_save(d)
                .unwrap()
                .services
                .last()
                .unwrap()
                .id
                .clone()
        };
        let ids = [add(KEY), add(OTHER)];
        for (id, key) in ids.into_iter().zip([KEY, OTHER]) {
            let mut p = probe(api);
            p.service_id = Some(id.clone());
            p.key = None;
            ok_list(s.assistant_models_list(p));
            s.assistant_provider_use(&id, true).unwrap();
            assert_eq!(s.launch_spec(vec![]).unwrap().key.expose(), key);
        }
        for (i, r) in lock(&srv.requests).iter().enumerate() {
            assert!(r.headers.contains([KEY, OTHER][i]) && !r.headers.contains([OTHER, KEY][i]));
            assert_eq!(
                r.headers.to_lowercase().contains("x-api-key:"),
                api == AnthropicMessages
            );
        }
    }
}
#[test]
fn f4_no_redirect() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        let (srv, s) = Server::start(|_| (307, String::new()));
        let r = s.assistant_models_list(probe(api));
        assert_eq!(json!(r)["failure"], "redirected");
        assert_eq!(srv.count(), 1)
    }
}
#[test]
fn f8_official() {
    for (code, body, expected) in [
        (200, r#"{"is_available":true}"#, None),
        (200, r#"{"is_available":false}"#, Some(NoQuota)),
        (401, "", Some(KeyRejected)),
        (403, "", Some(KeyRejected)),
        (402, "", Some(NoQuota)),
        (429, "", Some(RateLimited)),
        (504, "", Some(Timeout)),
        (500, "", Some(ServerError)),
        (200, "{}", Some(Incompatible)),
        (307, "", Some(Redirected)),
        (404, "", Some(Incompatible)),
    ] {
        let (srv, s) = Server::start(move |_| (code, body.into()));
        let mut p = probe(OpenaiCompletions);
        p.service_id = Some(OFFICIAL.into());
        let r = s.assistant_provider_test(p.clone());
        assert_eq!(json!(r)["failure"], json!(expected));
        assert_eq!(ok_list(s.assistant_models_list(p)).len(), 2);
        assert_eq!(srv.count(), 1);
        assert!(lock(&srv.requests)[0]
            .line
            .starts_with("GET /user/balance "))
    }
}
#[test]
fn f9_lists() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        let (srv, s) = Server::start(|r| {
            if r.line.starts_with("POST") {
                (401, KEY.into())
            } else {
                (200,json!({"data":[{"id":"a","reasoning_levels":["low"],"tool_call":true,"max_output_tokens":1024},{"id":"b","supports_reasoning":false,"tool_call":false},{"id":"c","supports_reasoning":true},{"id":"d","capabilities":{"effort":{"max":{"supported":true}}}},{"id":"e","reasoning":{"supported_efforts":["high"]}},{"id":"f","effort":{"supported_levels":["low"]}},{"id":"g","supported_reasoning_levels":["max"]}]}).to_string())
            }
        });
        let models = ok_list(s.assistant_models_list(probe(api)));
        assert_eq!(models.len(), 7);
        assert_eq!(models[0].max_output, Some(1024));
        assert!(models[0].tools_ok.is_none());
        assert_eq!(models[1].tools_ok, Some(false));
        assert_eq!(models[1].thinking_levels, Some(vec![]));
        assert_eq!(models[2].thinking_levels, None);
        assert!(models[3..].iter().all(|m| m.supports_thinking));
        assert_eq!(
            lock(&srv.requests)[0]
                .line
                .contains("/v1/models?limit=1000"),
            api == AnthropicMessages
        );
        let result = s.assistant_models_probe(probe(api), vec!["a".into()]);
        assert_eq!(json!(result)["failure"], "key_rejected");
        for (code, body) in [
            (200, "{".into()),
            (200, r#"{"data":[]}"#.into()),
            (404, "{}".into()),
            (
                200,
                " ".repeat(LIMIT as usize + 1) + r#"{"data":[{"id":"ok"}]}"#,
            ),
        ] {
            let (_server, s) = Server::start(move |_| (code, body.clone()));
            assert_eq!(
                json!(s.assistant_models_list(probe(api)))["failure"],
                "incompatible"
            )
        }
        let (_server, s) = Server::start(|_| {
            (
                200,
                json!({"data":(0..1010).map(|i|json!({"id":i.to_string()})).collect::<Vec<_>>()})
                    .to_string(),
            )
        });
        assert_eq!(ok_list(s.assistant_models_list(probe(api))).len(), 1000);
    }
}
#[test]
fn f12_commands_and_tamper() {
    let (srv, s) = Server::start(response);
    let api = OpenaiCompletions;
    let mut values = vec![json!(s.assistant_settings_get().unwrap())];
    let saved = s.assistant_provider_save(draft(api)).unwrap();
    let id = &saved.services[1].id;
    values.extend([
        json!(saved),
        json!(s.assistant_key_set(OFFICIAL, OTHER).unwrap()),
        json!(s.assistant_key_hint(OFFICIAL).unwrap()),
        json!(s.assistant_provider_use(id, true).unwrap()),
        json!(s.assistant_model_set(id, "abc").unwrap()),
        json!(s.assistant_thinking_set(ThinkingLevel::High).unwrap()),
        json!(s.assistant_model_check(id, "abc").unwrap()),
        json!(s.assistant_models_list(probe(api))),
        json!(s.assistant_models_probe(probe(api), vec!["abc".into()])),
    ]);
    let mut p = probe(api);
    p.service_id = Some(OFFICIAL.into());
    p.key = None;
    values.push(json!(s.assistant_provider_test(p)));
    values.push(json!(s.assistant_key_clear(OFFICIAL).unwrap()));
    let path = srv.dir.path().join("providers.json");
    let settings = fs::read_to_string(&path).unwrap();
    assert!(!settings.contains("••") && !settings.contains(KEY));
    fs::write(&path, settings.replace("example.test", "new.example")).unwrap();
    let before = srv.count();
    let mut p = probe(api);
    p.service_id = Some(id.clone());
    p.base_url = "https://new.example".into();
    p.key = None;
    assert_eq!(s.launch_spec(vec![]).unwrap_err(), NoKey);
    assert_eq!(json!(s.assistant_models_list(p))["failure"], "key_rejected");
    assert_eq!(before, srv.count());
    values.push(json!(s.assistant_provider_delete(id).unwrap()));
    let all = json!(values).to_string();
    assert!(!all.contains(KEY) && !all.contains(OTHER));
    fs::write(&path, "broken").unwrap();
    assert_eq!(s.assistant_settings_get().unwrap().service_id, OFFICIAL);
    assert!(fs::read_dir(srv.dir.path())
        .unwrap()
        .flatten()
        .any(|e| fs::read_to_string(e.path()).unwrap() == "broken"))
}
#[test]
fn f15_probe_matrix() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        let (srv, s) = Server::start(response);
        let ids = ["all", "two", "none", "ignored", "vector", "no-tools", "err"];
        let models = ok_list(s.assistant_models_probe(probe(api), ids.map(String::from).to_vec()));
        assert_eq!(models[0].thinking_levels, Some(LEVELS.to_vec()));
        assert_eq!(models[1].thinking_levels, Some(LEVELS[..2].to_vec()));
        assert_eq!(models[2].thinking_levels, Some(vec![]));
        assert!(models[3].thinking_levels.is_none());
        assert_eq!(models[4].tools_ok, Some(false));
        assert_eq!(models[5].tools_ok, Some(false));
        assert!(models[6].thinking_levels.is_none());
        for r in lock(&srv.requests).iter() {
            assert!(r.body["max_tokens"] == 16 || r.body["max_completion_tokens"] == 16);
            assert_eq!(
                r.body["messages"],
                json!([{"role":"user","content":"Hello"}])
            );
            if api == AnthropicMessages {
                assert_eq!(
                    r.body["thinking"]["type"] == "adaptive",
                    r.body.get("output_config").is_some()
                );
                assert!(r.body.get("reasoning_effort").is_none())
            } else {
                assert!(r.body.get("output_config").is_none())
            }
        }
    }
}
#[test]
fn f16_limits() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        let (srv, s) = Server::start(|r| {
            thread::sleep(Duration::from_millis(4));
            response(r)
        });
        let ids: Vec<String> = (0..13).map(|i| i.to_string()).collect();
        assert!(matches!(
            s.assistant_models_probe(probe(api), ids.clone()),
            ModelList::Failed(_)
        ));
        assert_eq!(srv.count(), 0);
        let mut batch = ids[..12].to_vec();
        batch[0] = "completion".into();
        let result = ok_list(s.assistant_models_probe(probe(api), batch.clone()));
        assert_eq!(result.len(), 12);
        assert!(srv.max.load(Ordering::Relaxed) <= 4);
        assert!(batch.iter().all(|id| lock(&srv.requests)
            .iter()
            .filter(|r| r.body["model"] == *id)
            .count()
            <= 6));
        assert_eq!(BATCH, Duration::from_secs(30));
        for id in ["limited", "quota", "invalid-key"] {
            let before = srv.count();
            let mut ids = batch.clone();
            ids[0] = id.into();
            let result = s.assistant_models_probe(probe(api), ids);
            assert_eq!(matches!(result, ModelList::Success { .. }), id == "limited");
            assert!(srv.count() - before < 12);
        }
    }
}
#[test]
fn f17_ephemeral() {
    let (srv, s) = Server::start(response);
    let api = OpenaiCompletions;
    ok_list(s.assistant_models_list(probe(api)));
    assert_eq!(fs::read_dir(srv.dir.path()).unwrap().count(), 0);
    assert!(lock(&srv.log).is_empty());
    let id = s.assistant_provider_save(draft(api)).unwrap().services[1]
        .id
        .clone();
    let mut p = probe(api);
    p.service_id = Some(id);
    p.key = None;
    p.base_url = "https://new.example".into();
    assert_eq!(json!(s.assistant_models_list(p))["failure"], "key_rejected");
    assert_eq!(srv.count(), 1)
}
#[test]
fn f19_once() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        let first = AtomicBool::new(true);
        let (srv, s) = Server::start(move |r| {
            if first.swap(false, Ordering::SeqCst) {
                (429, KEY.into())
            } else {
                response(r)
            }
        });
        let id = s.assistant_provider_save(draft(api)).unwrap().services[1]
            .id
            .clone();
        assert!(s.assistant_model_check(&id, "abc").is_err());
        assert_eq!(srv.count(), 0);
        s.assistant_provider_use(&id, true).unwrap();
        assert_eq!(
            s.assistant_model_check(&id, "abc").unwrap_err(),
            RateLimited
        );
        assert_eq!(
            s.assistant_settings_get().unwrap().services[1].models[0].tools_ok,
            None
        );
        for _ in 0..2 {
            assert_eq!(
                s.assistant_model_check(&id, "abc").unwrap().services[1].models[0].tools_ok,
                Some(true)
            )
        }
        assert_eq!(srv.count(), 2);
        assert_eq!(lock(&srv.requests)[0].body["max_tokens"], 2048);
    }
}
#[test]
fn f20_anthropic_probe_header_and_redirect() {
    let (srv, s) = Server::start(|_| (302, KEY.into()));
    let result = s.assistant_models_probe(probe(AnthropicMessages), vec!["abc".into()]);
    assert_eq!(json!(result)["failure"], "redirected");
    assert_eq!(srv.count(), 1);
    let requests = lock(&srv.requests);
    let r = &requests[0];
    assert!(r.line.starts_with("POST /v1/messages "));
    assert!(
        r.headers.contains(KEY)
            && r.headers.to_lowercase().contains("anthropic-version:")
            && !r.headers.to_lowercase().contains("authorization:")
    );
}

#[test]
fn f5_debug_logging_blocks_unmasked_api_key() {
    thread_local! {static TRACE:std::cell::Cell<bool>=const {std::cell::Cell::new(false)};}
    struct Logger;
    impl log::Log for Logger {
        fn enabled(&self, meta: &log::Metadata) -> bool {
            TRACE.get() && meta.target() == "ureq::unit"
        }
        fn log(&self, r: &log::Record) {
            if self.enabled(r.metadata()) {
                assert!(!r.args().to_string().contains(KEY));
            }
        }
        fn flush(&self) {}
    }
    log::set_logger(&Logger).unwrap();
    log::set_max_level(log::LevelFilter::Debug);
    TRACE.set(true);
    let (srv, s) = Server::start(response);
    let r = s.assistant_models_list(probe(AnthropicMessages));
    TRACE.set(false);
    assert!(matches!(r, ModelList::Failed(_)));
    assert_eq!(srv.count(), 0);
}

#[test]
fn f16_deadline_and_partial_results() {
    let (srv, s) = Server::start(|r| {
        if r.body["model"] == "later" {
            thread::sleep(Duration::from_millis(120));
            return (429, String::new());
        }
        response(r)
    });
    let t = s.providers.probe(&probe(OpenaiCompletions)).unwrap();
    let mut batch = Batch::new(&s.http, &t);
    batch.until = Instant::now() + Duration::from_millis(35);
    let mut m = ModelOption::new("later");
    assert_eq!(batch.probe(&mut m).unwrap_err().failure, Timeout);
    assert!(m.thinking_levels.is_none());
    let result = ok_list(
        s.assistant_models_probe(probe(OpenaiCompletions), vec!["all".into(), "later".into()]),
    );
    assert!(result[0].supports_thinking && result[1].thinking_levels.is_none());
    assert!(srv.count() <= 7);
}
