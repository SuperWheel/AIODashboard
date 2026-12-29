use super::*;
use dashboard_core::{assistant_attachments as files, assistant_service as svc};
use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    thread,
};
use ApiProtocol::*;
const KEY: &str = "sk-test-only-key-9876";
const OTHER: &str = "sk-another-key-1234";
use crate::MemorySecrets as Secrets;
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
        service.http.local = Some(format!("http://{addr}"));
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
        assert_eq!(srv.count(), 2);
        assert!(lock(&srv.requests)[1].line.starts_with("GET /models "));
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
        let result = ok_list(s.assistant_models_probe(probe(api), vec!["a".into()]));
        assert_eq!(result[0].tools_ok, Some(false));
        assert_eq!(result[0].thinking_levels, models[0].thinking_levels);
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
fn regression_probe_only_stops_for_unverified_credentials() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        let (srv, s) = Server::start(|r| {
            if r.line.starts_with("GET") {
                return (
                    200,
                    json!({"data":[{"id":"invalid-key"},{"id":"blocked"},{"id":"all"},{"id":"two"},{"id":"none"}]})
                        .to_string(),
                );
            }
            if r.body["model"] == "blocked"
                && r.body
                    .get("thinking")
                    .or(r.body.get("reasoning_effort"))
                    .is_some()
            {
                return (403, KEY.into());
            }
            response(r)
        });
        ok_list(s.assistant_models_list(probe(api)));
        let ids = ["invalid-key", "blocked", "all", "two", "none"]
            .map(String::from)
            .to_vec();
        let models = ok_list(s.assistant_models_probe(probe(api), ids));
        assert_eq!(models[0].tools_ok, Some(false));
        assert_eq!(models[1].tools_ok, Some(false));
        assert_eq!(models[2].thinking_levels, Some(LEVELS.to_vec()));
        assert_eq!(models[3].thinking_levels, Some(LEVELS[..2].to_vec()));
        assert_eq!(models[4].thinking_levels, Some(vec![]));
        assert_eq!(srv.count(), 1 + 1 + 2 + 3 * 5);
        let mut changed = probe(api);
        changed.key = Some(OTHER.into());
        let mut moved = probe(api);
        moved.base_url = "https://other.test".into();
        let switched = probe(if api == OpenaiCompletions {
            AnthropicMessages
        } else {
            OpenaiCompletions
        });
        for p in [changed, moved, switched] {
            ok_list(s.assistant_models_list(probe(api)));
            let result = s.assistant_models_probe(p, vec!["invalid-key".into()]);
            assert_eq!(json!(result)["failure"], "key_rejected");
            let original = s.assistant_models_probe(probe(api), vec!["invalid-key".into()]);
            assert_eq!(json!(original)["failure"], "key_rejected");
        }
    }
}

#[test]
#[ignore = "实测等待超过 30 秒后再试探，单独运行"]
fn confirmed_list_survives_user_selection_delay() {
    let (srv, s) = Server::start(response);
    let p = probe(OpenaiCompletions);
    ok_list(s.assistant_models_list(p.clone()));
    thread::sleep(Duration::from_secs(31));
    let result = ok_list(s.assistant_models_probe(p, vec!["invalid-key".into()]));
    assert_eq!(result[0].tools_ok, Some(false));
    assert_eq!(srv.count(), 2);
}

#[test]
fn confirmed_list_survives_save_and_repeated_calls() {
    let (srv, s) = Server::start(|r| {
        if r.line.starts_with("GET") {
            response(r)
        } else {
            (403, String::new())
        }
    });
    let mut p = probe(OpenaiCompletions);
    ok_list(s.assistant_models_list(p.clone()));
    let id = s
        .assistant_provider_save(draft(OpenaiCompletions))
        .unwrap()
        .services[1]
        .id
        .clone();
    p.service_id = Some(id.clone());
    p.key = None;
    for _ in 0..2 {
        let result = ok_list(s.assistant_models_probe(p.clone(), vec!["abc".into()]));
        assert_eq!(result[0].tools_ok, Some(false));
    }
    s.assistant_provider_use(&id, true).unwrap();
    assert_eq!(
        s.assistant_model_check(&id, "abc").unwrap().services[1].models[0].tools_ok,
        Some(false)
    );
    assert_eq!(srv.count(), 4);
    s.assistant_key_set(&id, OTHER).unwrap();
    s.assistant_key_set(&id, KEY).unwrap();
    let result = ok_list(s.assistant_models_probe(p, vec!["abc".into()]));
    assert_eq!(result[0].tools_ok, Some(false));
    assert_eq!(srv.count(), 6);
}

#[test]
fn saved_models_recheck_once_after_restart() {
    for status in [204, 401, 404] {
        // 同时覆盖批量试探、单个模型先试探强度、单个模型直接检查工具。
        for (single, known_levels) in [(false, false), (true, false), (true, true)] {
            let (srv, service) = Server::start(move |r| {
                if r.line.starts_with("GET") {
                    (status, String::new())
                } else {
                    (401, KEY.into())
                }
            });
            let settings = Arc::new(MemorySettings::default());
            let secrets = Arc::new(Secrets::default());
            let restart = || {
                let mut s = ModelService::new(
                    settings.clone(),
                    secrets.clone(),
                    Arc::new(|_, _| Ok(())),
                    Arc::new(FakeEngine::default()),
                );
                s.http = service.http.clone();
                s
            };
            let api = AnthropicMessages;
            let id = {
                let s = restart();
                let mut saved = draft(api);
                if !known_levels {
                    saved.models[0].levels(None);
                }
                let id = s.assistant_provider_save(saved).unwrap().services[1]
                    .id
                    .clone();
                s.assistant_provider_use(&id, true).unwrap();
                id
            };
            let s = restart();
            if single {
                let checked = s.assistant_model_check(&id, "abc");
                if status == 204 {
                    assert_eq!(checked.unwrap().services[1].models[0].tools_ok, Some(false));
                } else {
                    assert_eq!(checked.unwrap_err(), KeyRejected);
                }
            } else {
                let mut p = probe(api);
                p.service_id = Some(id);
                p.key = None;
                let result = s.assistant_models_probe(p, vec!["abc".into(), "xyz".into()]);
                if status == 204 {
                    let models = ok_list(result);
                    assert_eq!(models.len(), 2);
                    assert!(models.iter().all(|m| m.tools_ok == Some(false)));
                } else {
                    assert_eq!(json!(result)["failure"], "key_rejected");
                }
            }
            let requests = lock(&srv.requests);
            let checks: Vec<_> = requests
                .iter()
                .filter(|r| r.line.starts_with("GET"))
                .collect();
            assert_eq!(checks.len(), 1);
            assert!(checks[0].line.starts_with("GET /v1/models?limit=1000 "));
            assert!(checks[0].headers.contains(KEY));
        }
    }
}

#[test]
fn regression_failed_list_invalidates_previous_success() {
    let first = AtomicBool::new(true);
    let (_srv, s) = Server::start(move |r| {
        if first.swap(false, Ordering::SeqCst) {
            response(r)
        } else {
            (403, KEY.into())
        }
    });
    let p = probe(OpenaiCompletions);
    ok_list(s.assistant_models_list(p.clone()));
    assert_eq!(
        json!(s.assistant_models_list(p.clone()))["failure"],
        "key_rejected"
    );
    assert_eq!(
        json!(s.assistant_models_probe(p, vec!["abc".into()]))["failure"],
        "key_rejected"
    );
}

fn rejected_turn(server: &Server, models: ModelService) -> AssistantError {
    let path = server.dir.path().join("assistant.sqlite");
    let app = Assistant::new(models, move || Ok(dashboard_storage::open(&path)?));
    let request = SendRequest {
        session_id: None,
        text: "BADKEY".into(),
        source: dashboard_domain::AssistantSource::Typed,
        attachments: None,
        revises: None,
    };
    app.send(request, &mut |_| {}).unwrap_err()
}

#[test]
fn regression_chat_rechecks_same_service_without_reading_body() {
    for api in [None, Some(OpenaiCompletions), Some(AnthropicMessages)] {
        let (srv, mut s) = Server::start(|_| (204, String::new()));
        if let Some(api) = api {
            let id = s.assistant_provider_save(draft(api)).unwrap().services[1]
                .id
                .clone();
            s.assistant_provider_use(&id, true).unwrap();
        } else {
            s.assistant_key_set(OFFICIAL, KEY).unwrap();
        }
        s.engine = Arc::new(FakeEngine::new([vec![FakeEvent::Error(
            EngineError::Service(KeyRejected),
        )]]));
        let err = rejected_turn(&srv, s);
        assert_eq!(json!(err)["code"], "model_rejected");
        let requests = lock(&srv.requests);
        assert_eq!(requests.len(), 1);
        let r = &requests[0];
        let anth = api == Some(AnthropicMessages);
        assert!(r.line.starts_with(if anth {
            "GET /v1/models?limit=1000 "
        } else {
            "GET /models "
        }));
        assert!(r.headers.contains(KEY));
        assert_eq!(r.headers.to_lowercase().contains("x-api-key:"), anth);
        assert_eq!(r.headers.contains("Bearer "), !anth);
        assert!(r.body.is_null());
    }
}

#[test]
fn regression_chat_recheck_fallback_and_scrubbing() {
    for status in [200, 401, 403, 404, 500, 307, 408] {
        let (srv, mut s) = Server::start(move |_| (status, format!("上游原文{KEY}")));
        s.assistant_key_set(OFFICIAL, KEY).unwrap();
        s.engine = Arc::new(FakeEngine::new([vec![FakeEvent::Error(
            EngineError::Service(KeyRejected),
        )]]));
        let err = rejected_turn(&srv, s);
        assert_eq!(srv.count(), 1);
        assert_eq!(
            json!(err)["code"],
            if status == 200 {
                "model_rejected"
            } else {
                "key_rejected"
            }
        );
        for output in [json!(err).to_string(), lock(&srv.log).join("")] {
            assert!(!output.contains(KEY) && !output.contains("上游原文"));
        }
    }
}

#[test]
fn regression_only_recheck_chat_auth_errors() {
    let (srv, mut s) = Server::start(response);
    s.assistant_key_set(OFFICIAL, KEY).unwrap();
    s.engine = Arc::new(FakeEngine::new([vec![FakeEvent::Error(
        EngineError::Service(NoQuota),
    )]]));
    assert_eq!(rejected_turn(&srv, s).code, NoQuota);
    assert_eq!(srv.count(), 0);
}

#[test]
fn regression_chat_recheck_deadline_and_connection_failure() {
    assert!(KEY_CHECK <= Duration::from_secs(5));
    let (srv, s) = Server::start(|_| {
        thread::sleep(Duration::from_secs(7));
        (200, String::new())
    });
    s.assistant_key_set(OFFICIAL, KEY).unwrap();
    let spec = s.launch_spec(vec![]).unwrap();
    let start = Instant::now();
    assert_eq!(s.chat_rejection(spec.clone()), KeyRejected);
    assert!(start.elapsed() < Duration::from_secs(6));
    assert_eq!(srv.count(), 0);
    drop(srv);
    assert_eq!(s.chat_rejection(spec), KeyRejected);
}

#[test]
fn regression_dsh_authenticated_list_after_chat_401() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let (srv, mut s) = Server::start(response);
    s.assistant_key_set(OFFICIAL, KEY).unwrap();
    s.engine = Arc::new(engine);
    assert_eq!(json!(rejected_turn(&srv, s))["code"], "model_rejected");
    assert_eq!(srv.count(), 1);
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

#[test]
fn c1_list_image_modalities() {
    for (v, expected) in [
        (
            json!({"id":"a","input_modalities":["text","image"]}),
            Some(true),
        ),
        (
            json!({"id":"b","architecture":{"input_modalities":["text"]}}),
            Some(false),
        ),
        (json!({"id":"c","supports_image_in":true}), Some(true)),
        (json!({"id":"deepseek-flash"}), None),
    ] {
        assert_eq!(parse_model(&v, KEY).unwrap().supports_images, expected);
    }
}

#[test]
fn c2_official_list_overrides_defaults() {
    let (_srv, s) = Server::start(|_| {
        (
            200,
            json!({"data":[{"id":"deepseek-flash","input_modalities":["text"]}]}).to_string(),
        )
    });
    s.assistant_key_set(OFFICIAL, KEY).unwrap();
    assert_eq!(s.attachment_capability().unwrap().images, "yes");
    let mut p = probe(OpenaiCompletions);
    p.service_id = Some(OFFICIAL.into());
    p.key = None;
    let models = ok_list(s.assistant_models_list(p));
    assert_eq!(models[0].supports_images, Some(false));
    assert_eq!(models[1].supports_images, Some(false));
    assert_eq!(s.attachment_capability().unwrap().images, "no");
}

#[test]
fn c3_c4_only_conclusive_probes_survive_list_refresh() {
    for api in [OpenaiCompletions, AnthropicMessages] {
        for (status, answer, expected) in [
            (200, "correct", Ok("yes")),
            (200, "purple", Err(Incompatible)),
            (400, "This model does not support image input", Ok("no")),
            (400, "Invalid image format", Err(Incompatible)),
            (504, "", Err(Timeout)),
            (401, "", Err(KeyRejected)),
            (429, "", Err(RateLimited)),
        ] {
            let (_srv, s) = Server::start(move |r| {
                if r.line.starts_with("GET") {
                    return (
                        200,
                        json!({"data":[{"id":"abc","supports_image_in":false}]}).to_string(),
                    );
                }
                let data = r.body["messages"][0]["content"].to_string();
                let (color, _) = PROBE_COLORS
                    .iter()
                    .find(|(_, png)| data.contains(png))
                    .unwrap();
                let value = if answer == "correct" { color } else { answer };
                (
                    status,
                    if status == 200 {
                        if api == AnthropicMessages {
                            json!({"content":[{"type":"text","text":value}]})
                        } else {
                            json!({"choices":[{"message":{"content":value}}]})
                        }
                    } else {
                        json!({"error":{"message":value}})
                    }
                    .to_string(),
                )
            });
            let id = s.assistant_provider_save(draft(api)).unwrap().services[1]
                .id
                .clone();
            s.assistant_provider_use(&id, true).unwrap();
            assert!(!s.attachment_capability().unwrap().consented);
            s.attachment_consent().unwrap();
            assert_eq!(s.attachment_probe().map(|x| x.images), expected);
            assert_eq!(
                s.attachment_capability().unwrap().images,
                expected.unwrap_or("unknown")
            );
            let mut d = draft(api);
            d.service_id = Some(id.clone());
            d.models = ok_list(s.assistant_models_list(probe(api)));
            s.assistant_provider_save(d).unwrap();
            assert_eq!(
                s.attachment_capability().unwrap().images,
                expected.unwrap_or("no")
            );
            assert!(s.attachment_capability().unwrap().consented);
            let mut d = draft(api);
            d.service_id = Some(id);
            d.base_url.push_str("/new");
            s.assistant_provider_save(d).unwrap();
            assert!(!s.attachment_capability().unwrap().consented);
            assert!(s
                .attachment_capability()
                .unwrap()
                .service
                .contains("https://example.test/new"));
            assert_eq!(s.attachment_capability().unwrap().images, "unknown");
        }
    }
}

#[test]
fn c5_old_providers_keep_selected_model_and_key() {
    let (srv, s) = Server::start(response);
    let id = s
        .assistant_provider_save(draft(OpenaiCompletions))
        .unwrap()
        .services[1]
        .id
        .clone();
    s.assistant_provider_use(&id, true).unwrap();
    let file = srv.dir.path().join("providers.json");
    let mut old: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    let row = old["services"][0].as_object_mut().unwrap();
    row.remove("attachment_consent");
    let m = row.get_mut("models").unwrap()[0].as_object_mut().unwrap();
    m.remove("supports_images");
    m.remove("images_by_user");
    old.as_object_mut().unwrap().retain(|k, _| {
        ["service_id", "services", "thinking", "official_model"].contains(&k.as_str())
    });
    std::fs::write(&file, old.to_string()).unwrap();
    let spec = s.launch_spec(vec![]).unwrap();
    assert_eq!(spec.service_id, id);
    assert_eq!(spec.model, "abc");
    assert_eq!(spec.key.expose(), KEY);
    assert_eq!(s.attachment_capability().unwrap().images, "unknown");
    assert!(!s.attachment_capability().unwrap().consented);
    assert!(file.exists());
}

fn image_app(engine: Arc<dyn Engine>, api: ApiProtocol) -> (Server, Assistant) {
    let (srv, mut models) = Server::start(|r| {
        if r.line.starts_with("GET") {
            return (401, String::new());
        }
        let data = r.body["messages"][0]["content"].to_string();
        let (color, _) = PROBE_COLORS
            .iter()
            .find(|(_, png)| data.contains(png))
            .unwrap();
        (
            200,
            json!({"choices":[{"message":{"content":color}}]}).to_string(),
        )
    });
    let id = models.assistant_provider_save(draft(api)).unwrap().services[1]
        .id
        .clone();
    models.assistant_provider_use(&id, true).unwrap();
    models.engine = engine;
    let path = srv.dir.path().join("assistant.sqlite");
    (
        srv,
        Assistant::new(models, move || Ok(dashboard_storage::open(&path)?)),
    )
}

fn picture(app: &Assistant, text: &str) -> SendRequest {
    let c = app.connection().unwrap();
    let id = files::add_image(&c, include_bytes!("../tests/white.jpg"), "图.jpg")
        .unwrap()
        .attachment_id;
    input(text, vec![id])
}

fn input(text: &str, attachments: Vec<String>) -> SendRequest {
    SendRequest {
        session_id: None,
        text: text.into(),
        source: dashboard_domain::AssistantSource::Typed,
        attachments: Some(attachments),
        revises: None,
    }
}

#[test]
fn e5_no_probe_before_or_after_consent_and_manual_probe_can_override() {
    let engine = Arc::new(FakeEngine::default());
    let (srv, app) = image_app(engine.clone(), OpenaiCompletions);
    let c = app.connection().unwrap();
    let ids = picture(&app, "").attachments.unwrap();
    let send = |text| app.send(input(text, ids.clone()), &mut |_| {});
    assert_eq!(send("未同意").unwrap_err().code, AttachmentsNeedConsent);
    assert!(lock(&engine.received).is_empty());
    app.models.attachment_consent().unwrap();
    engine.push(vec![FakeEvent::Error(EngineError::Service(
        ModelCannotSeeImages,
    ))]);
    assert_eq!(send("拒图").unwrap_err().code, ModelCannotSeeImages);
    assert_eq!(app.models.attachment_capability().unwrap().images, "no");
    assert_eq!(send("再次发送").unwrap_err().code, ModelCannotSeeImages);
    assert_eq!(lock(&engine.received).len(), 1);
    assert!(svc::list_sessions(&c, 5).unwrap().is_empty());
    assert_eq!(srv.count(), 0);
    assert_eq!(app.models.attachment_probe().unwrap().images, "yes");
    assert_eq!(srv.count(), 1);
    engine.push(vec![FakeEvent::Text("收到".into())]);
    send("手动检查后").unwrap();
    assert_eq!(srv.count(), 1);
}

#[test]
fn e5_dsh_only_real_images_and_rollback_rejected_turn() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let engine = Arc::new(engine);
    let (srv, app) = image_app(engine.clone(), OpenaiCompletions);
    let c = app.connection().unwrap();
    app.models.attachment_consent().unwrap();
    app.send(picture(&app, "读这张图"), &mut |_| {}).unwrap();
    assert_eq!(srv.count(), 0);
    let requests = process::tests::requests(&engine);
    assert_eq!(requests.len(), 1);
    let sent = requests[0]["body"]["messages"].to_string();
    assert!(sent.contains("读这张图") && sent.contains("image/jpeg") && sent.contains("/9j/"));
    assert!(!sent.contains("image/png") && !sent.contains("What color"));
    assert_eq!(
        app.models.attachment_capability().unwrap().images,
        "unknown"
    );
    let before = svc::list_sessions(&c, 5).unwrap();
    let id = &before[0].session_id;
    let original = svc::load_session(&c, id).unwrap();
    let mut req = picture(&app, "模拟响应400");
    req.session_id = Some(id.clone());
    req.attachments
        .as_mut()
        .unwrap()
        .push(files::add_text(&c, "资料", "a.txt").unwrap().attachment_id);
    let ids = req.attachments.clone().unwrap();
    let err = app.send(req, &mut |_| {}).unwrap_err();
    assert_eq!(err.code, ModelCannotSeeImages);
    assert_eq!(err.message, "当前模型看不了图，换一个能看图的模型再发。");
    assert_eq!(json!(svc::load_session(&c, id).unwrap()), json!(original));
    assert_eq!(json!(svc::list_sessions(&c, 5).unwrap()), json!(before));
    for item in &ids {
        assert!(dashboard_storage::assistant_attachment_repo::get(&c, item)
            .unwrap()
            .unwrap()
            .message_id
            .is_none());
    }
    assert_eq!(app.models.attachment_capability().unwrap().images, "no");
    let req = input("再试", ids.clone());
    assert_eq!(
        app.send(req, &mut |_| panic!()).unwrap_err().code,
        ModelCannotSeeImages
    );
    assert_eq!(process::tests::requests(&engine).len(), 2);
    assert_eq!(srv.count(), 0);
    let text = input("只发文件", vec![ids[1].clone()]);
    app.send(text, &mut |_| {}).unwrap();
    files::remove(&c, &ids[0]).unwrap();
    app.shutdown();
}

#[test]
fn e5_dsh_stream_rejection_removes_published_session() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let engine = Arc::new(engine);
    let (srv, app) = image_app(engine.clone(), AnthropicMessages);
    app.models.attachment_consent().unwrap();
    let mut events = vec![];
    let req = picture(&app, "流中拒图");
    let id = req.attachments.as_ref().unwrap()[0].clone();
    let err = app.send(req, &mut |e| events.push(json!(e))).unwrap_err();
    assert_eq!(err.code, ModelCannotSeeImages);
    assert_eq!(app.models.attachment_capability().unwrap().images, "no");
    assert_eq!(events[0]["type"], "session");
    let session_id = events[0]["session_id"].as_str().unwrap();
    assert!(events.iter().any(|e| e["type"] == "text"), "{events:?}");
    assert!(!events[1..]
        .iter()
        .any(|e| e["type"] == "session" || e["type"] == "done"));
    let last = events.last().unwrap();
    assert_eq!(last["type"], "process");
    assert!(last["steps"]
        .as_array()
        .unwrap()
        .iter()
        .any(|step| step["status"] == "failed"));
    let c = app.connection().unwrap();
    assert!(svc::list_sessions(&c, 5).unwrap().is_empty());
    assert!(matches!(
        svc::load_session(&c, session_id),
        Err(CoreError::NotFound(_))
    ));
    // 用纯文字绕开已记住的拒图结论，验证旧编号不会创建新会话。
    let mut follow_up = input("再问一句", vec![]);
    follow_up.session_id = Some(session_id.into());
    let err = app.send(follow_up, &mut |_| panic!()).unwrap_err();
    assert_eq!(err.code, Conflict);
    assert!(svc::list_sessions(&c, 5).unwrap().is_empty());
    files::remove(&c, &id).unwrap();
    assert_eq!(srv.count(), 0);
    assert_eq!(process::tests::requests(&engine).len(), 1);
    app.shutdown();
}

#[test]
fn e5_dsh_other_failures_do_not_change_capability() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let engine = Arc::new(engine);
    let (srv, app) = image_app(engine.clone(), OpenaiCompletions);
    app.models.attachment_consent().unwrap();
    for (i, (text, code)) in [
        ("模拟断网", Unreachable),
        ("模拟响应401", KeyRejected),
        ("模拟响应403", KeyRejected),
        ("模拟响应429", RateLimited),
        ("模拟响应504", Timeout),
        ("模拟响应400格式错误", Incompatible),
        ("无状态码流中错误", Incompatible),
        ("模拟响应415", ModelCannotSeeImages),
    ]
    .into_iter()
    .enumerate()
    {
        assert_eq!(
            app.send(picture(&app, text), &mut |_| {}).unwrap_err().code,
            code,
            "{text}"
        );
        assert_eq!(
            app.models.attachment_capability().unwrap().images,
            if code == ModelCannotSeeImages {
                "no"
            } else {
                "unknown"
            }
        );
        assert_eq!(process::tests::requests(&engine).len(), i + 1);
    }
    assert_eq!(srv.count(), 2); // 401 和 403 沿用原有的模型清单鉴权自检。
    app.shutdown();
}
