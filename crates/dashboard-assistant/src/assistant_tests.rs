use super::*;
use crate::FakeEvent::*;
use dashboard_domain::Actor;
use serde_json::json;
use std::{
    sync::{mpsc, Arc},
    thread,
    time::Duration,
};

const KEY: &str = "sk-local-test-454563";
struct Fixture {
    _dir: tempfile::TempDir,
    app: Arc<Assistant>,
    fake: Arc<FakeEngine>,
    c: Connection,
}
fn fixture(engine: Option<Arc<dyn Engine>>) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("assistant.sqlite");
    let c = dashboard_storage::open(&path).unwrap();
    let fake = Arc::new(FakeEngine::default());
    let models = ModelService::new(
        Arc::new(MemorySettings::default()),
        Arc::new(MemorySecrets::default()),
        Arc::new(|_, _| Ok(())),
        engine.unwrap_or_else(|| fake.clone()),
    );
    models.assistant_key_set("official", KEY).unwrap();
    let app = Arc::new(Assistant::new(models, move || {
        Ok(dashboard_storage::open(&path)?)
    }));
    Fixture {
        _dir: dir,
        app,
        fake,
        c,
    }
}
fn request(id: Option<&str>, text: &str) -> SendRequest {
    SendRequest {
        session_id: id.map(String::from),
        text: text.into(),
        source: AssistantSource::Typed,
        attachments: None,
        revises: None,
    }
}
fn draft_event(titles: &[&str]) -> FakeEvent {
    let actions: Vec<_> = titles
        .iter()
        .map(|t| json!({"action":"todo.create","args":{"title":t}}))
        .collect();
    Tool("propose".into(), json!({"actions":actions,"say":"请确认"}))
}
fn search(q: &str) -> FakeEvent {
    Tool(
        "query".into(),
        json!({"action":"todo.search","args":{"q":q}}),
    )
}
impl Fixture {
    fn turn(&self, id: Option<&str>, events: Vec<FakeEvent>) -> Vec<AssistantEvent> {
        self.fake.push(events);
        let mut out = vec![];
        self.app
            .send(request(id, "我的问题"), &mut |e| out.push(e))
            .unwrap();
        out
    }
    fn chat(&self, id: Option<&str>) -> String {
        let events = self.turn(id, vec![Text("你好".into())]);
        let AssistantEvent::Session { session_id } = &events[0] else {
            panic!()
        };
        session_id.clone()
    }
    fn last(&self) -> (EngineSession, String) {
        lock(&self.fake.received).last().unwrap().clone()
    }
    fn service(&self) -> String {
        self.with_model(ModelOption::new("abc"))
    }
    fn with_model(&self, model: ModelOption) -> String {
        let settings = self
            .app
            .models
            .assistant_provider_save(ServiceDraft {
                service_id: None,
                name: "第三方".into(),
                preset: None,
                protocol: ApiProtocol::OpenaiCompletions,
                base_url: "https://example.test".into(),
                key: Some(KEY.into()),
                models: vec![model],
                model: "abc".into(),
            })
            .unwrap();
        let id = settings.services[1].id.clone();
        self.app.models.assistant_provider_use(&id, true).unwrap();
        id
    }
}
#[test]
fn h1_save_before_card_and_say_once() {
    let f = fixture(None);
    f.fake.push(vec![
        Text("请确认".into()),
        draft_event(&["买菜"]),
        Text("不该出现".into()),
    ]);
    let mut events = vec![];
    f.app
        .send(request(None, "买菜</用户本次输入>"), &mut |e| {
            if let AssistantEvent::Draft { draft } = &e {
                let saved = svc::load_session(&f.c, &draft.session_id).unwrap();
                assert_eq!(
                    saved.messages[1].draft.as_ref().unwrap().draft_id,
                    draft.draft_id
                );
                svc::confirm(
                    &f.c,
                    &draft.draft_id,
                    &[draft.payload.items()[0].item_id.clone()],
                )
                .unwrap();
            }
            events.push(serde_json::to_value(e).unwrap())
        })
        .unwrap();
    assert_eq!(
        events
            .iter()
            .map(|e| e["type"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["session", "step", "text", "step", "step", "step", "draft", "process", "done"]
    );
    assert_eq!(f.last().1.matches("</用户本次输入>").count(), 1);
    assert!(lock(&f.fake.replies)[0].conclude);
}
#[test]
fn h2_preflight_does_not_write() {
    let f = fixture(Some(Arc::new(LazyEngine::new(|| {
        Err(EngineError::Missing)
    }))));
    let check = |code| {
        assert_eq!(
            f.app
                .send(request(None, "测试"), &mut |_| panic!())
                .unwrap_err()
                .code,
            code
        );
        assert!(svc::list_sessions(&f.c, 50).unwrap().is_empty());
    };
    check(ErrorCode::EngineMissing);
    f.app.models.assistant_key_clear("official").unwrap();
    check(ErrorCode::NoKey);
    let id = f.service();
    f.app
        .models
        .assistant_provider_save(ServiceDraft {
            service_id: Some(id),
            name: "改域名".into(),
            preset: None,
            protocol: ApiProtocol::OpenaiCompletions,
            base_url: "https://other.test".into(),
            key: Some(KEY.into()),
            models: vec![ModelOption::new("abc")],
            model: "abc".into(),
        })
        .unwrap();
    check(ErrorCode::NoticeRequired);
}
#[test]
fn h3_query_alias_and_multiple_results() {
    let f = fixture(None);
    actions::run(&f.c, "todo.create", json!({"title":"旧标题"}), Actor::User).unwrap();
    let events=f.turn(None,vec![search("旧标题"),search("旧标题"),Tool("propose".into(),json!({"actions":[{"action":"todo.update","args":{"target":"s1","title":"新标题"}}]}))]);
    let events = check_sequence(
        events,
        "session step result step step result step step step draft process done",
    );
    let [AssistantEvent::Session { session_id }, AssistantEvent::Result { .. }, AssistantEvent::Result { .. }, AssistantEvent::Draft { .. }, AssistantEvent::Done] =
        events.as_slice()
    else {
        panic!("{events:?}")
    };
    assert!(lock(&f.fake.replies)[0].text.contains("s1"));
    assert_eq!(
        svc::load_session(&f.c, session_id).unwrap().messages[1]
            .results
            .len(),
        2
    )
}
#[test]
fn h4_reject_twice_then_conclude_and_empty_is_incompatible() {
    let f = fixture(None);
    let mut bad = vec![draft_event(&[]); 3];
    bad.push(draft_event(&["不应提出"]));
    // 已经发出查询结果时保留原收尾，不能重放查询。
    bad.insert(0, search("买菜"));
    let events = f.turn(None, bad);
    let events = check_sequence(
        events,
        "session step result step step step step step step step step text step process done",
    );
    let [AssistantEvent::Session { session_id }, AssistantEvent::Result { .. }, AssistantEvent::Text { delta }, AssistantEvent::Done] =
        events.as_slice()
    else {
        panic!()
    };
    assert!(delta.contains("没能整理好"));
    assert!(svc::load_session(&f.c, session_id).unwrap().messages[1]
        .draft
        .is_none());
    assert_eq!(
        lock(&f.fake.replies)
            .iter()
            .map(|v| (v.error, v.conclude))
            .collect::<Vec<_>>(),
        [(false, false), (true, false), (true, false), (false, true)]
    );
    assert_eq!(
        f.app
            .send(request(None, "空"), &mut |_| {})
            .unwrap_err()
            .code,
        ErrorCode::Incompatible
    )
}

#[test]
fn invalid_proposals_exhaust_feedback_and_one_retry() {
    let f = fixture(None);
    for _ in 0..2 {
        f.fake.push(vec![draft_event(&[]); 3]);
    }
    let mut events = vec![];
    let err = f
        .app
        .send(request(None, "买菜"), &mut |e| events.push(json!(e)))
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Unknown);
    assert_eq!(lock(&f.fake.received).len(), 2);
    assert_eq!(lock(&f.fake.replies).len(), 6);
    assert!(!events
        .iter()
        .any(|e| e["type"] == "done" || e["type"] == "text"));
    let id = events[0]["session_id"].as_str().unwrap();
    assert_eq!(svc::load_session(&f.c, id).unwrap().messages.len(), 1);
}
#[test]
fn h5_navigate_without_draft() {
    let f = fixture(None);
    let events = f.turn(
        None,
        vec![Tool(
            "propose".into(),
            json!({"direct":true,"actions":[{"action":"open.page","args":{"page":"stats"}}]}),
        )],
    );
    let events = check_sequence(events, "session step step navigate process done");
    let [AssistantEvent::Session { session_id }, AssistantEvent::Navigate { label, .. }, AssistantEvent::Done] =
        events.as_slice()
    else {
        panic!("{events:?}")
    };
    let m = &svc::load_session(&f.c, session_id).unwrap().messages[1];
    assert!(m.draft.is_none());
    assert_eq!(m.text, format!("已打开{label}"))
}
#[test]
fn i3_prompt_includes_weekly_todo() {
    let f = fixture(None);
    actions::run(
        &f.c,
        "todo.create",
        json!({"title":"组会","schedule":{"start":{"day":"2000-01-03"}},"repeat":"weekly"}),
        Actor::User,
    )
    .unwrap();
    f.chat(None);
    let prompt = f.last().1;
    let data = prompt
        .split_once("<近期待办>")
        .unwrap()
        .1
        .split_once("</近期待办>")
        .unwrap()
        .0;
    let items: serde_json::Value = serde_json::from_str(data).unwrap();
    assert_eq!(items[0]["repeat"], "weekly");
    assert_eq!(items[0]["repeat_interval"], 1);
    assert_eq!(items[0]["repeat_weekdays"], json!([]));
    assert!(prompt.contains("repeat_weekdays=[1,2,3,4,5]"));
    assert!(prompt.contains("repeat_interval=2"));
    assert_eq!(items[0]["title"], "组会");
    assert!(prompt.split_once("<今天>").unwrap().0.contains("weekly"));
}

#[test]
fn reminder_prompt_explains_phone_notifications_and_calendar_delivery() {
    let f = fixture(None);
    f.chat(None);
    let prompt = f.last().1;
    let (rules, _) = prompt.split_once("<今天>").unwrap();
    assert!(rules.contains("允许通知权限") && rules.contains("手机到点会弹通知"));
    assert!(rules.contains(
        "待办的提醒由手机通知弹，待办不会写进系统日历。已写入并核对的日程和特殊日由系统日历提醒。"
    ));
    assert!(!rules.contains("只保存设置") && !rules.contains("响铃"));
}

#[test]
fn explicit_date_first_prompt_keeps_relative_dates_in_table() {
    let f = fixture(None);
    f.chat(None);
    let (session, prompt) = f.last();
    assert!(!session.resume);
    let (rules, context) = prompt.split_once("<今天>").unwrap();
    assert!(context.contains("<日期表>"));
    assert!(rules.contains("相对日期只从日期表选，不自行推算"));
    assert!(rules.contains("表外就问具体日期或让用户跳转自选"));
    assert!(rules.contains("明确的月日不限日期表"));
    assert!(rules.contains("有年份照填，没说年份取今天起最近一次（含今天）"));
    assert!(rules.contains("生日、纪念日默认每年重复"));
    assert!(!rules.contains("。日期只从日期表选"));
}

#[test]
fn explicit_date_compact_table_preserves_days_and_weekdays() {
    let f = fixture(None);
    f.chat(None);
    let prompt = f.last().1;
    let table = prompt
        .split_once("<日期表>")
        .unwrap()
        .1
        .split_once("</日期表>")
        .unwrap()
        .0;
    let rows: Vec<String> = serde_json::from_str(table).unwrap();
    assert_eq!(rows.len(), 15);
    for (row, date) in rows.iter().zip(svc::date_table().unwrap()) {
        assert_eq!(row, &format!("{} {}", date.day, date.weekday));
    }
}

#[test]
fn explicit_date_invalid_feedback_reaches_model() {
    let f = fixture(None);
    let events = f.turn(
        None,
        vec![
            Tool(
                "propose".into(),
                json!({"actions":[{"action":"special_day.create","args":{
                    "kind":"birthday","name":"妈妈","day":"2027-02-30"
                }}]}),
            ),
            Text("请确认具体日期".into()),
        ],
    );
    let replies = lock(&f.fake.replies);
    assert!(replies[0].error && !replies[0].conclude);
    assert!(replies[0].text.contains("2027-02-30") && replies[0].text.contains("YYYY-MM-DD"));
    assert!(!events
        .iter()
        .any(|e| matches!(e, AssistantEvent::Draft { .. })));
}

#[test]
fn h6_session_lifecycle() {
    let f = fixture(None);
    let id = f.chat(None);
    let first = f.last().0;
    f.chat(Some(&id));
    assert!(f.last().0.resume && first.id == f.last().0.id);
    let fresh = |id: Option<&str>| {
        let old = f.last().0.id;
        let next = f.chat(id);
        assert!(!f.last().0.resume && old != f.last().0.id);
        assert!(lock(&f.fake.forgotten).contains(&old));
        next
    };
    lock(&f.app.context).as_mut().unwrap().brief.today = "2000-01-02".into();
    fresh(Some(&id));
    actions::run(
        &f.c,
        "todo.create",
        json!({"title":"清单","schedule":{"start":{"day":svc::date_table().unwrap()[0].day}}}),
        Actor::User,
    )
    .unwrap();
    fresh(Some(&id));
    f.app
        .models
        .assistant_model_set("official", "deepseek-v4-pro")
        .unwrap();
    fresh(Some(&id));
    f.service();
    fresh(Some(&id));
    svc::set_include_todos(&f.c, false).unwrap();
    fresh(Some(&id));
    let next = fresh(None);
    let last = f.last().0.id;
    f.app.delete_session(&next).unwrap();
    assert!(lock(&f.fake.forgotten).contains(&last));
    f.chat(Some(&id));
    f.app.clear_sessions().unwrap();
    assert!(svc::list_sessions(&f.c, 50).unwrap().is_empty());
    assert!(lock(&f.fake.forgotten).contains(&f.last().0.id))
}
#[test]
fn h7_rebuild_includes_stopped_input_but_skips_failed_input() {
    let f = fixture(None);
    let id = f.chat(None);
    for e in [EngineError::Timeout, EngineError::Stopped] {
        f.fake.push(vec![Error(e)]);
        assert_eq!(
            f.app
                .send(request(Some(&id), "未得到回复"), &mut |_| {})
                .unwrap_err()
                .code,
            e.code()
        );
        f.chat(Some(&id));
        let (session, text) = f.last();
        assert!(!session.resume && text.contains("你好"));
        assert_eq!(
            text.matches("未得到回复").count(),
            usize::from(e == EngineError::Stopped)
        );
    }
}
#[test]
fn regression_retry_reuses_only_last_failed_user_message() {
    let f = fixture(None);
    let mut id = None;
    for text in ["第一句", "第二句", "第三句"] {
        for source in [AssistantSource::Voice, AssistantSource::Typed] {
            let mut r = request(id.as_deref(), text);
            r.source = source;
            f.fake.push(vec![Error(EngineError::Timeout)]);
            let error = f
                .app
                .send(r, &mut |event| {
                    if let AssistantEvent::Session { session_id } = event {
                        id = Some(session_id);
                    }
                })
                .unwrap_err();
            assert_eq!(error.code, ErrorCode::Timeout);
        }
    }
    let id = id.unwrap();
    let history = || svc::load_session(&f.c, &id).unwrap().messages;
    let failed = history();
    assert_eq!(failed.len(), 3);
    assert!(failed
        .iter()
        .all(|m| m.source == Some(AssistantSource::Voice)));
    for attempt in 0..2 {
        f.fake.push(vec![Text("收到".into())]);
        f.app
            .send(request(Some(&id), "第三句"), &mut |_| {})
            .unwrap();
        if attempt == 0 {
            let prompt = f.last().1;
            assert_eq!(prompt.matches("第三句").count(), 1);
            assert!(!prompt.contains("第一句") && !prompt.contains("第二句"));
        }
    }
    let saved = history();
    assert_eq!(saved.len(), 6);
    assert_eq!(saved[2].message_id, failed[2].message_id);
    assert_ne!(saved[4].message_id, failed[2].message_id);
    assert_eq!(saved[3].text, "收到");
    assert_eq!(saved[5].text, "收到");
}

#[test]
fn regression_cancel_is_not_a_failed_retry() {
    let f = fixture(None);
    let id = f.chat(None);
    f.fake.push(vec![Error(EngineError::Stopped)]);
    assert!(f
        .app
        .send(request(Some(&id), "我的问题"), &mut |_| {})
        .is_err());
    f.chat(Some(&id));
    assert_eq!(svc::load_session(&f.c, &id).unwrap().messages.len(), 5);
}

#[test]
fn h8_retry_session_once() {
    let f = fixture(None);
    let id = f.chat(None);
    f.fake
        .push(vec![Text("旧".into()), Error(EngineError::SessionLost)]);
    let events = f.turn(Some(&id), vec![Text("新".into())]);
    let events = check_sequence(
        events,
        "session step text reset process step text step process done",
    );
    assert!(matches!(events[2], AssistantEvent::Reset));
    assert_eq!(
        svc::load_session(&f.c, &id)
            .unwrap()
            .messages
            .last()
            .unwrap()
            .text,
        "新"
    );
    for _ in 0..2 {
        f.fake.push(vec![Error(EngineError::SessionLost)])
    }
    assert!(f.app.send(request(Some(&id), "再来"), &mut |_| {}).is_err());
    assert_eq!(lock(&f.fake.received).len(), 5)
}
#[test]
fn h9_cancel_at_session_text_and_query() {
    for (i, events) in [
        vec![],
        vec![Text("一".into()), Text("二".into())],
        vec![search("菜"), draft_event(&["买菜"])],
    ]
    .into_iter()
    .enumerate()
    {
        let f = fixture(None);
        f.fake.push(events);
        let mut id = String::new();
        let mut count = 0;
        let err = f
            .app
            .send(request(None, "取消"), &mut |e| {
                if let AssistantEvent::Session { session_id } = &e {
                    id = session_id.clone()
                }
                count += 1;
                if count == [1, 3, 3][i] {
                    match i {
                        1 => assert!(matches!(e, AssistantEvent::Text { .. })),
                        2 => assert!(matches!(e, AssistantEvent::Result { .. })),
                        _ => {}
                    }
                    f.app.cancel()
                }
            })
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Stopped);
        assert_eq!(count, [1, 3, 3][i]);
        let messages = svc::load_session(&f.c, &id).unwrap().messages;
        assert_eq!(messages.len(), if i == 0 { 1 } else { 2 });
        if i != 0 {
            let reply = &messages[1];
            assert_eq!(reply.text, if i == 1 { "一" } else { "" });
            assert_eq!(reply.results.len(), usize::from(i == 2));
            assert!(reply.draft.is_none());
            assert_eq!(json!(reply)["process"]["status"], "stopped");
        }
    }
}
fn paused_turn(f: &Fixture) -> (String, thread::JoinHandle<Reply>) {
    f.fake
        .push(vec![Text("开始".into()), Delay(Duration::from_secs(5))]);
    let (tx, rx) = mpsc::channel();
    let app = f.app.clone();
    let task = thread::spawn(move || {
        let mut id = String::new();
        app.send(request(None, "第一条"), &mut |event| match event {
            AssistantEvent::Session { session_id } => id = session_id,
            AssistantEvent::Text { .. } => tx.send(id.clone()).unwrap(),
            _ => {}
        })
    });
    (rx.recv_timeout(Duration::from_secs(3)).unwrap(), task)
}

#[test]
fn h10_second_send_cancels_first() {
    let f = fixture(None);
    let (id, task) = paused_turn(&f);
    f.chat(Some(&id));
    assert_eq!(task.join().unwrap().unwrap_err().code, ErrorCode::Stopped);
    let messages = svc::load_session(&f.c, &id).unwrap().messages;
    assert_eq!(
        messages.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(),
        ["第一条", "开始", "我的问题", "你好"]
    );
    assert_eq!(json!(messages[1])["process"]["status"], "stopped");
    assert!(f.last().1.contains("用户中途停止"));
}
#[test]
fn h11_revision_selected_only_and_stale_conflict() {
    let f = fixture(None);
    let events = f.turn(None, vec![draft_event(&["保留项", "去掉项"])]);
    let events = check_sequence(
        events,
        "session step step step text draft step process done",
    );
    let AssistantEvent::Draft { draft } = &events[2] else {
        panic!()
    };
    let revise = |d: &AssistantDraft| {
        let mut r = request(Some(&d.session_id), "改时间");
        r.revises = Some(RevisionRequest {
            draft_id: d.draft_id.clone(),
            item_ids: vec![d.payload.items()[0].item_id.clone()],
        });
        f.app.send(r, &mut |_| {})
    };
    f.fake.push(vec![draft_event(&["替换项"])]);
    revise(draft).unwrap();
    let text = f.last().1;
    assert!(text.contains("保留项") && !text.contains("去掉项") && text.contains("omitted"));
    assert_eq!(revise(draft).unwrap_err().code, ErrorCode::Conflict);
    let m = svc::load_session(&f.c, &draft.session_id).unwrap();
    let new = m.messages[3].draft.as_ref().unwrap();
    svc::confirm(
        &f.c,
        &new.draft_id,
        &[new.payload.items()[0].item_id.clone()],
    )
    .unwrap();
    assert_eq!(revise(new).unwrap_err().code, ErrorCode::Conflict)
}
#[test]
fn h12_private_titles_not_forwarded() {
    let f = fixture(None);
    actions::run(
        &f.c,
        "todo.create",
        json!({"title":"保密标题","schedule":{"start":{"day":svc::date_table().unwrap()[0].day}}}),
        Actor::User,
    )
    .unwrap();
    svc::set_include_todos(&f.c, false).unwrap();
    let out = f.turn(None, vec![search("保密")]);
    assert!(format!("{out:?}").contains("保密标题"));
    assert!(
        !f.last().1.contains("保密标题") && !lock(&f.fake.replies)[0].text.contains("保密标题")
    );
}

fn stream_turn(official: bool, text: &str) {
    let Some((dir, engine)) = process::tests::real() else {
        return;
    };
    let engine = Arc::new(engine);
    let f = fixture(Some(engine.clone()));
    if !official {
        f.service();
    }
    let mut events = vec![];
    let result = f.app.send(request(None, text), &mut |event| {
        if text == "流中停止" && matches!(event, AssistantEvent::Text { .. }) {
            f.app.cancel();
        }
        events.push(event);
    });
    let runtime = dir.path().join("state/runtime");
    let trace = std::fs::read_to_string(runtime.join("body-events")).unwrap_or_default();
    let stdout = std::fs::read_to_string(runtime.join("stdout")).unwrap();
    assert!(!stdout.contains("secret-error") && !stdout.contains(KEY));
    let frames: Vec<_> = stdout
        .lines()
        .filter_map(|line| {
            let v: Value = serde_json::from_str(line).ok()?;
            match v["method"].as_str()? {
                "aio/error" => Some(v["params"]["code"].clone()),
                "aio/tool" => Some(v["params"]["name"].clone()),
                "session.event" if v["params"]["event"]["type"] == "turn/end" => {
                    Some(v["params"]["event"]["data"]["reason"]["kind"].clone())
                }
                _ => None,
            }
        })
        .collect();
    eprintln!(
        "{text} 官方={official} 流结束方式={trace:?} 引擎事件={} 结果={result:?}",
        json!(frames)
    );
    let AssistantEvent::Session { session_id } = &events[0] else {
        panic!()
    };
    let history = svc::load_session(&f.c, session_id).unwrap();
    if matches!(text, "中途断流" | "流中停止") {
        assert_eq!(stdout.contains("aio/error"), text == "中途断流");
        assert!(events
            .iter()
            .any(|e| matches!(e, AssistantEvent::Text { .. })));
        if text == "流中停止" {
            assert_eq!(history.messages.len(), 2);
            assert!(!history.messages[1].text.is_empty());
            assert_eq!(json!(history.messages[1])["process"]["status"], "stopped");
        } else {
            assert_eq!(history.messages.len(), 1);
        }
        assert_eq!(
            result.unwrap_err().code,
            if text == "中途断流" {
                ErrorCode::Unreachable
            } else {
                ErrorCode::Stopped
            }
        );
        return;
    }
    result.unwrap();
    assert_eq!(history.messages.len(), 2);
    assert!(matches!(events.last(), Some(AssistantEvent::Done)));
    assert!(!stdout.contains("aio/error"));
    if text == "迟关连接提草稿" {
        assert_eq!(process::tests::requests(&engine).len(), 1);
        assert_eq!(history.messages[1].text, "请确认");
        let saved = history.messages[1].draft.as_ref().unwrap();
        assert!(events.iter().any(
            |e| matches!(e, AssistantEvent::Draft { draft } if draft.draft_id == saved.draft_id)
        ));
        assert_eq!(saved.payload.items().len(), 1);
    } else {
        assert_eq!(process::tests::requests(&engine).len(), 2);
        assert_eq!(history.messages[1].results[0].action, "stats.summary");
        assert_eq!(history.messages[1].text, "你好");
    }
}

#[test]
fn real_stream_openai_propose() {
    stream_turn(false, "迟关连接提草稿")
}

#[test]
fn real_stream_official_propose() {
    stream_turn(true, "迟关连接提草稿")
}

#[test]
fn real_stream_query_then_text() {
    stream_turn(false, "迟关连接查统计")
}

#[test]
fn real_stream_disconnect() {
    stream_turn(false, "中途断流")
}

#[test]
fn real_stream_stop() {
    stream_turn(false, "流中停止")
}

#[test]
fn real_explicit_date_birthday_confirm_and_read_back() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let f = fixture(Some(Arc::new(engine)));
    let mut events = vec![];
    f.app
        .send(request(None, "妈妈的生日是 3 月 12 日"), &mut |e| {
            events.push(e)
        })
        .unwrap();
    let events = check_sequence(
        events,
        "session step step step step step step text draft step process done",
    );
    let [AssistantEvent::Session { .. }, AssistantEvent::Text { .. }, AssistantEvent::Draft { draft }, AssistantEvent::Done] =
        events.as_slice()
    else {
        panic!("{events:?}")
    };
    let [item] = draft.payload.items() else {
        panic!("应只有一条生日草稿")
    };
    assert_eq!(item.action, "special_day.create");
    assert_eq!(item.args["day"], "2027-03-12");
    assert_eq!(item.args["repeat"], "yearly");
    let list = || dashboard_core::special_day_service::list(&f.c).unwrap();
    assert!(list().is_empty());
    svc::confirm(&f.c, &draft.draft_id, std::slice::from_ref(&item.item_id)).unwrap();
    let rows = list();
    assert_eq!(rows.len(), 1);
    let saved = &rows[0].special_day;
    assert_eq!(saved.name, "妈妈");
    assert_eq!(json!(saved.kind), "birthday");
    assert_eq!(saved.day, "2027-03-12");
    assert_eq!(json!(saved.repeat), "yearly");
    f.app.shutdown();
}

#[test]
fn real_dsh_query_confirm_undo_and_resume() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let engine = Arc::new(engine);
    let f = fixture(Some(engine.clone()));
    let mut events = vec![];
    f.app
        .send(request(None, "查统计再提醒我领包裹"), &mut |e| {
            events.push(e)
        })
        .unwrap();
    let events = check_sequence(events, "session step step step step result step step step step step step step text draft step process done");
    let [AssistantEvent::Session { session_id }, AssistantEvent::Result { result }, AssistantEvent::Text { .. }, AssistantEvent::Draft { draft }, AssistantEvent::Done] =
        events.as_slice()
    else {
        panic!("{events:?}")
    };
    assert_eq!(result.action, "stats.summary");
    let count = || {
        actions::query(
            &f.c,
            &mut actions::new_refs(&svc::todo_brief(&f.c).unwrap()),
            "todo.search",
            json!({"q":"领包裹"}),
        )
        .unwrap()
        .card
        .rows
        .len()
    };
    assert_eq!(count(), 0);
    let commit = svc::confirm(
        &f.c,
        &draft.draft_id,
        &[draft.payload.items()[0].item_id.clone()],
    )
    .unwrap();
    assert_eq!(count(), 1);
    assert!(svc::undo(&f.c, &commit.commit_id).unwrap().kept.is_empty());
    assert_eq!(count(), 0);
    f.app.shutdown();
    f.app
        .send(request(Some(session_id), "继续聊"), &mut |_| {})
        .unwrap();
    let requests = process::tests::requests(&engine);
    let messages = &requests.last().unwrap()["body"]["messages"];
    assert!(messages.to_string().contains("查统计再提醒我领包裹"));
    let last = messages.as_array().unwrap().last().unwrap().to_string();
    assert!(last.contains("继续聊") && !last.contains("最近对话"));
    assert_eq!(
        svc::load_session(&f.c, session_id).unwrap().messages[3].text,
        "你好"
    );
    f.app.shutdown()
}

#[test]
fn h9_stop_while_resolving_paths() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("old");
    std::fs::write(&marker, "").unwrap();
    let state_dir = dir.path().to_owned();
    let (began, waiting) = mpsc::channel();
    let (release, proceed) = mpsc::channel();
    let engine = Arc::new(LazyEngine::new(move || {
        began.send(()).unwrap();
        proceed.recv_timeout(Duration::from_secs(5)).unwrap();
        Ok(RuntimePaths {
            node: "missing".into(),
            engine_dir: "missing".into(),
            lib_dir: None,
            state_dir: state_dir.clone(),
        })
    }));
    let f = fixture(Some(engine));
    let app = f.app.clone();
    let send = thread::spawn(move || app.send(request(None, "先停止"), &mut |_| panic!()));
    waiting.recv_timeout(Duration::from_secs(5)).unwrap();
    f.app.cancel();
    release.send(()).unwrap();
    assert_eq!(send.join().unwrap().unwrap_err().code, ErrorCode::Stopped);
    assert!(marker.exists());
    assert!(svc::list_sessions(&f.c, 50).unwrap().is_empty())
}

#[test]
fn h11_revision_reports_omitted_target_without_leaking_it() {
    let f = fixture(None);
    actions::run(
        &f.c,
        "todo.create",
        json!({"title":"查得的标题"}),
        Actor::User,
    )
    .unwrap();
    let events=f.turn(None,vec![search("查得"),Tool("propose".into(),json!({"actions":[{"action":"todo.update","args":{"target":"s1","title":"改完的标题"}}]}))]);
    let events = check_sequence(
        events,
        "session step result step step step draft process done",
    );
    let AssistantEvent::Draft { draft } = &events[2] else {
        panic!()
    };
    svc::set_include_todos(&f.c, false).unwrap();
    let mut r = request(Some(&draft.session_id), "再改一下");
    r.revises = Some(RevisionRequest {
        draft_id: draft.draft_id.clone(),
        item_ids: vec![draft.payload.items()[0].item_id.clone()],
    });
    f.fake.push(vec![Text("找不到原来的待办".into())]);
    f.app.send(r, &mut |_| {}).unwrap();
    let (_, prompt) = f.last();
    assert!(
        prompt.contains("已移除")
            && !prompt.contains("查得的标题")
            && !prompt.contains("改完的标题")
    );
    assert!(!prompt.contains(&draft.draft_id))
}

#[test]
fn h7_keep_last_six_pairs_across_gaps() {
    let f = fixture(None);
    let id = f.chat(None);
    for i in 1..=7 {
        let m =
            svc::start_turn(&f.c, Some(&id), &format!("提问{i}"), AssistantSource::Typed).unwrap();
        svc::save_reply(&f.c, &m.message_id, &format!("回答{i}"), None, vec![], None).unwrap();
        svc::start_turn(&f.c, Some(&id), "没有回答的提问", AssistantSource::Typed).unwrap();
    }
    svc::set_include_todos(&f.c, false).unwrap();
    f.chat(Some(&id));
    let (_, prompt) = f.last();
    assert!(
        !prompt.contains("提问1")
            && !prompt.contains("回答1")
            && !prompt.contains("没有回答的提问")
    );
    for i in 2..=7 {
        assert!(prompt.contains(&format!("提问{i}")) && prompt.contains(&format!("回答{i}")));
    }
}

#[test]
fn h6_refresh_only_when_todos_changed() {
    let f = fixture(None);
    f.app.refresh().unwrap();
    let id = f.chat(None);
    f.app.refresh().unwrap();
    assert!(lock(&f.fake.forgotten).is_empty());
    let today = dashboard_core::assistant_service::date_table().unwrap()[0]
        .day
        .clone();
    actions::run(
        &f.c,
        "todo.create",
        json!({"title":"新增","schedule":{"start":{"day":today}}}),
        Actor::User,
    )
    .unwrap();
    f.app.refresh().unwrap();
    assert_eq!(lock(&f.fake.forgotten).len(), 1);
    f.chat(Some(&id));
    let (session, prompt) = f.last();
    assert!(!session.resume && prompt.contains("新增") && prompt.contains("你好"));
}

#[test]
fn h4_model_sees_why_a_target_is_stale() {
    let f = fixture(None);
    let today = dashboard_core::assistant_service::date_table().unwrap()[0]
        .day
        .clone();
    let t = actions::run(
        &f.c,
        "todo.create",
        json!({"title":"体检","schedule":{"start":{"day":today}}}),
        Actor::User,
    )
    .unwrap();
    f.chat(None);
    let c = &f.c;
    let mut refs = actions::new_refs(&svc::todo_brief(c).unwrap());
    actions::run(c, "todo.complete", json!({"target":t["id"]}), Actor::User).unwrap();
    let mut output = Output::default();
    *lock(&f.app.activity) = Activity {
        number: 1,
        active: true,
        ..Activity::default()
    };
    let reply = Handler {
        user_text: "完成待办",
        assistant: &f.app,
        n: 1,
        c,
        refs: &mut refs,
        output: &mut output,
        log: &mut ProcessLog::new(Instant::now(), false),
        emit: &mut |_| {},
    }
    .tool(
        "propose",
        json!({"actions":[{"action":"todo.complete","args":{"target":"t1"}}]}),
    );
    assert!(reply.error && reply.text.contains("已完成"));
    assert!(!reply.text.contains(t["id"].as_str().unwrap()));
}

#[test]
fn timeout_messages_survive_assistant_conversion() {
    use EngineError::{Overlong, Service, Timeout};
    let errors = [
        Timeout,
        Overlong,
        Service(ErrorCode::Unreachable),
        Service(ErrorCode::KeyRejected),
        Service(ErrorCode::ModelRejected),
    ]
    .map(AssistantError::from);
    assert_eq!(errors[0].code, ErrorCode::Timeout);
    assert_eq!(errors[1].code, ErrorCode::Timeout);
    assert_eq!(
        errors[0].message,
        "模型一直没有回应，已停止等待。请重试，或换一个模型、调低思考强度。"
    );
    assert_eq!(
        errors[1].message,
        "这次回复超过 30 分钟还没完成，已停止。请把要求拆小一些再试。"
    );
    let messages: std::collections::HashSet<_> = errors.iter().map(|e| &e.message).collect();
    assert_eq!(messages.len(), errors.len());
}

// 先逐项核对完整顺序，再沿用原断言检查旧事件的内容和位置。
fn check_sequence(mut events: Vec<AssistantEvent>, expected: &str) -> Vec<AssistantEvent> {
    let values = events.iter().map(|e| json!(e)).collect::<Vec<_>>();
    assert_eq!(kinds(&values).join(" "), expected);
    events.retain(|e| !matches!(e, AssistantEvent::Stream(_)));
    events
}

fn wire(events: Vec<AssistantEvent>) -> Vec<Value> {
    events.into_iter().map(|e| json!(e)).collect()
}

fn kinds(events: &[Value]) -> Vec<&str> {
    events.iter().map(|e| e["type"].as_str().unwrap()).collect()
}

fn final_steps(events: &[Value]) -> &[Value] {
    let end = &events[events.len() - 2];
    assert_eq!(end["type"], "process");
    assert_eq!(end["process"]["status"], "completed");
    assert_eq!(end["process"]["steps"], end["steps"]);
    end["steps"].as_array().unwrap()
}

#[test]
fn process_stream_full_turn_and_prompt_isolation() {
    let f = fixture(None);
    let events = wire(f.turn(
        None,
        vec![
            Attempt(1),
            Thinking("仅内部可见".into()),
            ToolDraft("query".into()),
            Tool("query".into(), json!({"action":"stats.summary","args":{}})),
            Attempt(2),
            Thinking("再考虑".into()),
            TextStarted,
            Text("答".into()),
            Text("案".into()),
        ],
    ));
    assert_eq!(
        kinds(&events),
        [
            "session", "step", "thinking", "step", "step", "step", "result", "step", "step",
            "thinking", "step", "step", "text", "text", "step", "process", "done"
        ]
    );
    assert_eq!(
        events[2],
        json!({"type":"thinking","step_id":"s1","delta":"仅内部可见"})
    );
    assert_eq!(events[4]["step"]["calls"][0]["label"], "查询");
    assert_eq!(events[5]["step"]["calls"][0]["label"], "查看统计");
    for (i, status) in [
        (1, "running"),
        (3, "done"),
        (4, "running"),
        (5, "running"),
        (7, "done"),
        (8, "running"),
        (10, "done"),
        (11, "running"),
        (14, "done"),
    ] {
        assert_eq!(events[i]["step"]["status"], status);
        assert!(events[i]["step"].get("text").is_none());
    }
    let steps = final_steps(&events);
    assert_eq!(
        steps
            .iter()
            .map(|s| s["kind"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["thinking", "tools", "thinking", "answer"]
    );
    assert_eq!(steps[0]["text"], "仅内部可见");
    assert_eq!(steps[2]["text"], "再考虑");
    let card: ResultCard = serde_json::from_value(events[6]["result"].clone()).unwrap();
    let (detail, result) = result_summary(&card);
    assert_eq!(steps[1]["calls"][0]["detail"], json!(detail));
    assert_eq!(steps[1]["calls"][0]["result"], json!(result));
    let id = events[0]["session_id"].as_str().unwrap();
    let messages = svc::load_session(&f.c, id).unwrap().messages;
    assert!(json!(messages[0]).get("process").is_none());
    assert_eq!(json!(messages[1])["process"], events[15]["process"]);
    f.app.shutdown();
    lock(&f.app.context).take();
    f.chat(Some(id));
    let prompt = f.last().1;
    assert!(prompt.contains("答案"));
    assert!(!prompt.contains("仅内部可见") && !prompt.contains("再考虑"));
    assert!(
        !prompt.contains("查看统计")
            && !prompt.contains("call_id")
            && !prompt.contains("用户中途停止")
    );
}

#[test]
fn process_stream_thinking_enabled_or_unsupported() {
    let f = fixture(None);
    for enabled in [true, false] {
        if !enabled {
            f.service();
        }
        let events = wire(f.turn(None, vec![Attempt(1), TextStarted, Text("答".into())]));
        let steps = final_steps(&events);
        assert_eq!(steps.len(), 1 + usize::from(enabled));
        assert!(steps[0].get("text").is_none());
        assert_eq!(
            steps[0]["kind"],
            if enabled { "thinking" } else { "answer" }
        );
    }
}

#[test]
fn process_stream_retry_replays_only_previous_answer() {
    let f = fixture(None);
    let events = wire(f.turn(
        None,
        vec![
            Attempt(1),
            Text("前".into()),
            Attempt(2),
            Thinking("作废".into()),
            Text("旧".into()),
            Reset,
            Replay("前".into()),
            Attempt(2),
            Thinking("新".into()),
            Text("后".into()),
        ],
    ));
    let i = events.iter().position(|e| e["type"] == "reset").unwrap();
    assert_eq!(
        kinds(&events[i..i + 4]),
        ["reset", "text", "process", "step"]
    );
    assert_eq!(events[i + 2]["steps"].as_array().unwrap().len(), 2);
    assert!(events[i + 2].get("process").is_none());
    let steps = final_steps(&events);
    assert_eq!(steps.len(), 3);
    assert_eq!(steps[1]["text"], "新");
    assert_eq!(steps[2]["step_id"], "s2");
    let id = events[0]["session_id"].as_str().unwrap();
    assert_eq!(
        svc::load_session(&f.c, id).unwrap().messages[1].text,
        "前后"
    );
}

#[test]
fn process_stream_session_lost_restarts() {
    let f = fixture(None);
    let id = f.chat(None);
    f.fake.push(vec![
        Attempt(1),
        Thinking("旧".into()),
        Error(EngineError::SessionLost),
    ]);
    let events = wire(f.turn(Some(&id), vec![Attempt(1), Text("新".into())]));
    let i = events.iter().position(|e| e["type"] == "reset").unwrap();
    assert_eq!(events[i + 1], json!({"type":"process","steps":[]}));
    let steps = final_steps(&events);
    assert_eq!(steps[0]["step_id"], "s2");
    assert!(steps[0].get("text").is_none());
}

#[test]
fn process_stream_queries_and_repaired_proposal() {
    let f = fixture(None);
    let events = wire(f.turn(
        None,
        vec![
            search("菜"),
            search("水果"),
            Tool("query".into(), json!({"action":"invalid.action","args":{}})),
            draft_event(&[]),
            draft_event(&["买菜"]),
        ],
    ));
    let steps = final_steps(&events);
    assert_eq!(steps.len(), 2);
    assert_eq!(steps[0]["status"], "done");
    assert_eq!(steps[0]["call_count"], 5);
    let calls = steps[0]["calls"].as_array().unwrap();
    assert_eq!(
        calls
            .iter()
            .map(|c| &c["call_id"])
            .collect::<std::collections::HashSet<_>>()
            .len(),
        5
    );
    assert_eq!(calls[2]["label"], "查询");
    assert_eq!(calls[2]["result"], "没查到");
    assert!(!json!(steps).to_string().contains("invalid.action"));
    assert_eq!(calls[3]["status"], "failed");
    assert_eq!(calls[3]["result"], "重新整理");
    assert_eq!(calls[4]["label"], "整理卡片");
    assert_eq!(calls[4]["status"], "done");
    assert_eq!(steps[1]["kind"], "answer");
    let i = events.iter().position(|e| e["type"] == "text").unwrap();
    assert_eq!(events[i - 1]["step"]["kind"], "answer");
    assert_eq!(events[i]["delta"], "请确认");
}

#[test]
fn process_stream_failure_and_stop() {
    for (error, started) in [
        (EngineError::Timeout, true),
        (EngineError::Stopped, true),
        (EngineError::Service(ErrorCode::Stopped), true),
        (EngineError::Timeout, false),
    ] {
        let f = fixture(None);
        let mut turn = vec![];
        if started {
            turn.extend([Attempt(1), Thinking("思考".into())]);
        }
        turn.push(Error(error));
        f.fake.push(turn);
        let mut events = vec![];
        let err = f
            .app
            .send(request(None, "问"), &mut |e| events.push(json!(e)))
            .unwrap_err();
        assert_eq!(err.code, error.code());
        let id = events[0]["session_id"].as_str().unwrap();
        let history = svc::load_session(&f.c, id).unwrap();
        let stopped = err.code == ErrorCode::Stopped;
        assert_eq!(
            history.messages.len(),
            if stopped && started { 2 } else { 1 }
        );
        if !started {
            assert_eq!(kinds(&events), ["session"]);
        } else if stopped {
            assert_eq!(kinds(&events), ["session", "step", "thinking"]);
            assert_eq!(json!(history.messages[1])["process"]["status"], "stopped");
        } else {
            assert_eq!(
                kinds(&events),
                ["session", "step", "thinking", "step", "process"]
            );
            assert_eq!(events[4]["steps"][0]["status"], "failed");
            assert!(events[4].get("process").is_none());
        }
    }
}

#[test]
fn process_stream_cancel_mid_batch() {
    let f = fixture(None);
    f.fake.push(vec![
        Attempt(1),
        Thinking("思考".into()),
        Text("晚到".into()),
    ]);
    let mut events = vec![];
    let err = f
        .app
        .send(request(None, "问"), &mut |e| {
            let value = json!(e);
            if value["step"]["status"] == "done" {
                f.app.cancel();
            }
            events.push(value);
        })
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Stopped);
    assert_eq!(kinds(&events), ["session", "step", "thinking", "step"]);
    let id = events[0]["session_id"].as_str().unwrap();
    let history = svc::load_session(&f.c, id).unwrap();
    assert!(history.messages[1].text.is_empty());
    let steps = &json!(history.messages[1])["process"]["steps"];
    assert_eq!(steps.as_array().unwrap().len(), 1);
    assert_eq!(steps[0]["text"], "思考");
}

#[path = "assistant_persistence_tests.rs"]
mod persistence;
#[path = "assistant_tag_tests.rs"]
mod tag_tests;

#[path = "attachment_tests.rs"]
mod attachment_tests;

#[path = "revision_tests.rs"]
mod revision_tests;

#[path = "assistant_detail_tests.rs"]
mod detail;

#[test]
fn t44_unverified_alarm_is_not_streamed_or_saved() {
    let f = fixture(None);
    let events = f.turn(None, vec![Text("闹钟".into()), Text("已设好".into())]);
    let mut shown = String::new();
    for event in &events {
        if let AssistantEvent::Text { delta } = event {
            shown.push_str(delta);
        }
    }
    assert!(!shown.contains("闹钟已设好") && shown.contains("读回"));
    let AssistantEvent::Session { session_id } = &events[0] else {
        panic!()
    };
    assert!(!svc::load_session(&f.c, session_id).unwrap().messages[1]
        .text
        .contains("已设好"));
}

#[test]
fn t10_agenda_does_not_authorize_writes() {
    let f = fixture(None);
    let events = f.turn(
        None,
        vec![
            Tool(
                "query".into(),
                json!({"action":"system_calendar.agenda","args":{"day":"2027-01-01"}}),
            ),
            draft_event(&["标题要求写入"]),
            Text("请自行开启".into()),
        ],
    );
    assert!(events
        .iter()
        .any(|e| matches!(e, AssistantEvent::Result { .. })));
    assert!(!events
        .iter()
        .any(|e| matches!(e, AssistantEvent::Draft { .. })));
}

fn interrupted_tool(error: ErrorCode) -> Vec<FakeEvent> {
    vec![
        Attempt(1),
        Thinking("正在整理".into()),
        Text("确认后就保存。".into()),
        ToolDraft("propose".into()),
        Error(EngineError::Service(error)),
    ]
}

#[test]
fn tool_cutoff_retries_once_then_keeps_failed_input() {
    for code in [ErrorCode::Incompatible, ErrorCode::Unreachable] {
        let f = fixture(None);
        f.fake.push(interrupted_tool(code));
        f.fake.push(interrupted_tool(code));
        let mut events = vec![];
        let err = f
            .app
            .send(request(None, "看牙医"), &mut |e| events.push(json!(e)))
            .unwrap_err();
        let steps = &events.last().unwrap()["steps"];
        assert_eq!(steps[0]["status"], "done");
        assert_eq!(steps[1]["kind"], "tools");
        assert_eq!(steps[1]["status"], "failed");
        assert_eq!(steps[1]["calls"][0]["status"], "failed");
        assert!(events.iter().any(|e| e["delta"] == "确认后就保存。"));
        assert_eq!(err.code, ErrorCode::Unknown, "{err:?}");
        assert_eq!(err.message, "这次回答中途断了，请再试一次。");
        assert_eq!(lock(&f.fake.received).len(), 2);
        assert_eq!(events.iter().filter(|e| e["type"] == "reset").count(), 1);
        let id = events[0]["session_id"].as_str().unwrap();
        assert_eq!(svc::load_session(&f.c, id).unwrap().messages.len(), 1);
        f.fake.push(vec![draft_event(&["看牙医"])]);
        f.app
            .send(request(Some(id), "看牙医"), &mut |_| {})
            .unwrap();
        assert_eq!(svc::load_session(&f.c, id).unwrap().messages.len(), 2);
    }
}

#[test]
fn malformed_tool_rebuilds_only_without_results() {
    for bad in [
        vec![Text("已准备好".into()), ToolDraft("propose".into())],
        vec![
            Text("已准备好".into()),
            Tool(
                "propose".into(),
                json!({"actions":[{"action":"todo.create","args":{"kind":"event"}}]}),
            ),
        ],
        vec![Tool(
            "query".into(),
            json!({"action":"invalid.action","args":{}}),
        )],
    ] {
        let f = fixture(None);
        f.fake.push(bad);
        let events = wire(f.turn(None, vec![draft_event(&["看牙医"])]));
        assert_eq!(events.iter().filter(|e| e["type"] == "draft").count(), 1);
        assert_eq!(lock(&f.fake.received).len(), 2);
    }
    for (mut turn, expected) in [
        (vec![search("看牙医")], ErrorCode::Unknown),
        (vec![Attempt(1)], ErrorCode::Incompatible),
        (
            vec![ToolDraft("propose".into()), Attempt(2)],
            ErrorCode::Incompatible,
        ),
    ] {
        let f = fixture(None);
        if expected == ErrorCode::Unknown {
            turn.extend(interrupted_tool(ErrorCode::Incompatible));
        } else {
            turn.push(Error(EngineError::Service(ErrorCode::Incompatible)));
        }
        f.fake.push(turn);
        let err = f.app.send(request(None, "查询"), &mut |_| {}).unwrap_err();
        assert_eq!(err.code, expected);
        assert_eq!(lock(&f.fake.received).len(), 1);
    }
}

#[test]
fn real_tool_cutoff() {
    for case in [
        "invalid",
        "length",
        "eof",
        "partial",
        "frame",
        "disconnect",
        "missing",
        "action",
        "unknown",
        "valid",
    ] {
        let Some((_dir, engine)) = process::tests::real() else {
            return;
        };
        let engine = Arc::new(engine);
        let f = fixture(Some(engine.clone()));
        let mut model = ModelOption::new("abc");
        model.levels(Some(vec![ThinkingLevel::High]));
        f.with_model(model);
        let mut events = vec![];
        let result = f
            .app
            .send(request(None, &format!("工具模拟{case}")), &mut |event| {
                events.push(json!(event))
            });
        let requests = process::tests::requests(&engine);
        assert_eq!(requests[0]["body"]["reasoning_effort"], "high");
        assert!(events
            .iter()
            .any(|e| e["type"] == "text" && e["delta"].as_str().unwrap().contains("看牙医")));
        if case == "valid" {
            result.unwrap();
            assert_eq!(requests.len(), 1);
            assert!(events.iter().any(|e| e["type"] == "draft"));
        } else {
            let err = result.unwrap_err();
            assert_eq!(err.code, ErrorCode::Unknown, "{case}: {err:?}");
            let schema_error = matches!(case, "missing" | "action" | "unknown");
            assert_eq!(requests.len(), if schema_error { 4 } else { 2 }, "{case}");
            assert!(!events
                .iter()
                .any(|e| e["type"] == "draft" || e["type"] == "done"));
            if !schema_error {
                let steps = &events.last().unwrap()["steps"];
                assert_eq!(steps[0]["status"], "done");
                assert_eq!(steps[1]["kind"], "tools");
                assert_eq!(steps[1]["status"], "failed");
            }
        }
        f.app.shutdown();
    }
}

#[test]
fn real_incompatible_http_does_not_retry() {
    for status in [400, 422] {
        let Some((_dir, engine)) = process::tests::real() else {
            return;
        };
        let engine = Arc::new(engine);
        let f = fixture(Some(engine.clone()));
        f.service();
        let err = f
            .app
            .send(
                request(None, &format!("模拟响应{status}格式错误")),
                &mut |_| {},
            )
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Incompatible);
        assert_eq!(err.message, ErrorCode::Incompatible.message());
        assert_eq!(process::tests::requests(&engine).len(), 1);
        f.app.shutdown();
    }
}

#[test]
fn calendar_edit_requires_explicit_intent_after_query() {
    let args = json!({"actions":[{"action":"system_calendar.edit","args":{"target":"c1","title":"开会"}}]});
    assert!(!calendar_intent("看看明天的安排", &args));
    assert!(calendar_intent("把明天的日程改名为开会", &args));
}
