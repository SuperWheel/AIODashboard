use super::*;
use dashboard_storage::{assistant_repo, sync_repo};

#[path = "../../dashboard-storage/tests/support/assistant.rs"]
mod db;

#[test]
fn s3_rollback_and_retry() {
    for stopped in [false, true] {
        let f = fixture(None);
        db::reject_reply(&f.c);
        let mut events = vec![Thinking("待回滚".into()), Text("未保存".into())];
        if stopped {
            events.push(Error(EngineError::Stopped));
        }
        f.fake.push(events);
        let mut out = vec![];
        let err = f
            .app
            .send(request(None, "我的问题"), &mut |e| out.push(json!(e)))
            .unwrap_err();
        assert_eq!(
            err.code,
            if stopped {
                ErrorCode::Stopped
            } else {
                ErrorCode::Unknown
            }
        );
        let id = out[0]["session_id"].as_str().unwrap();
        let messages = svc::load_session(&f.c, id).unwrap().messages;
        assert_eq!(messages.len(), 1);
        assert!(json!(messages[0]).get("process").is_none());
        assert!(!out
            .iter()
            .any(|e| e["type"] == "done" || e.get("process").is_some()));
        if !stopped {
            assert_eq!(out.last().unwrap()["steps"][1]["status"], "failed");
        }
        db::allow_reply(&f.c);
        f.chat(Some(id));
        let (session, prompt) = f.last();
        assert!(!session.resume && !prompt.contains("待回滚") && !prompt.contains("未保存"));
        assert_eq!(
            svc::load_session(&f.c, id).unwrap().messages.len(),
            if stopped { 3 } else { 2 }
        );
    }
}

#[test]
fn s4_bad_process_does_not_hide_session() {
    let f = fixture(None);
    let id = f.chat(None);
    f.chat(Some(&id));
    let messages = svc::load_session(&f.c, &id).unwrap().messages;
    for raw in [
        "{",
        r#"{"version":99,"status":"completed","elapsed_ms":1,"steps":[]}"#,
    ] {
        db::replace_process(&f.c, &messages[1].message_id, raw);
        let read = svc::load_session(&f.c, &id).unwrap().messages;
        assert_eq!(read.len(), 4);
        assert_eq!(read[1].text, "你好");
        assert!(json!(read[1]).get("process").is_none());
        assert_eq!(json!(read[3])["process"]["status"], "completed");
    }
}

#[test]
fn s6_stop_only_visible_content() {
    for (event, stop_at) in [
        (Attempt(1), "step"),
        (Thinking("尚未显示".into()), "step"),
        (Thinking("仅思考".into()), "thinking"),
        (ToolDraft("query".into()), "step"),
        (draft_event(&["不展示"]), "text"),
    ] {
        let empty = stop_at == "step" && !matches!(event, ToolDraft(_));
        let f = fixture(None);
        f.fake.push(vec![event, Text("迟到".into())]);
        let mut id = String::new();
        let mut stopped = false;
        let err = f
            .app
            .send(request(None, "测试停止"), &mut |e| {
                assert!(!stopped);
                let e = json!(e);
                if let Some(session) = e["session_id"].as_str() {
                    id = session.into();
                }
                if e["type"] == stop_at {
                    stopped = true;
                    f.app.cancel();
                }
            })
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Stopped);
        let history = svc::load_session(&f.c, &id).unwrap().messages;
        if empty {
            assert_eq!(history.len(), 1);
            continue;
        }
        assert_eq!(history.len(), 2);
        let reply = &history[1];
        assert!(reply.draft.is_none() && reply.results.is_empty());
        let process = &json!(reply)["process"];
        assert_eq!(process["status"], "stopped");
        let first = &process["steps"][0];
        match stop_at {
            "text" => assert_eq!(reply.text, "请确认"),
            "thinking" => assert_eq!(first["text"], "仅思考"),
            _ => assert_eq!(first["calls"][0]["status"], "failed"),
        }
        if stop_at != "text" {
            assert!(reply.text.is_empty());
            assert_eq!(first["status"], "stopped");
        }
        f.chat(Some(&id));
        let prompt = f.last().1;
        assert!(prompt.contains("用户中途停止"));
        assert!(!prompt.contains("仅思考") && !prompt.contains("call_id"));
    }
}

#[test]
fn s6_restart_drops_invalidated_content_even_when_stopped() {
    let f = fixture(None);
    let id = f.chat(None);
    f.fake.push(vec![
        Thinking("旧思考".into()),
        search("旧查询"),
        Text("旧文字".into()),
        Error(EngineError::SessionLost),
    ]);
    f.fake
        .push(vec![Thinking("新思考".into()), Error(EngineError::Stopped)]);
    let err = f
        .app
        .send(request(Some(&id), "再来"), &mut |_| {})
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Stopped);
    let messages = svc::load_session(&f.c, &id).unwrap().messages;
    assert_eq!(messages.len(), 4);
    assert!(messages[3].text.is_empty() && messages[3].results.is_empty());
    let steps = &json!(messages[3])["process"]["steps"];
    assert_eq!(steps.as_array().unwrap().len(), 1);
    assert_eq!(steps[0]["text"], "新思考");
}

#[test]
fn s6_real_stop_saves_scrubbed_thinking() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let f = fixture(Some(Arc::new(engine)));
    f.service();
    let mut id = String::new();
    let err = f
        .app
        .send(request(None, "短思考 流中停止"), &mut |e| match e {
            AssistantEvent::Session { session_id } => id = session_id,
            AssistantEvent::Text { .. } => f.app.cancel(),
            _ => {}
        })
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Stopped);
    let messages = svc::load_session(&f.c, &id).unwrap().messages;
    assert_eq!(messages.len(), 2);
    let process = &json!(messages[1])["process"];
    assert!(!process.to_string().contains(KEY));
    assert_eq!(process["status"], "stopped");
    assert_eq!(process["steps"][0]["text"], "推理***");
}

#[test]
fn s7_local_only_and_deleted() {
    let f = fixture(None);
    let events = wire(f.turn(None, vec![Thinking("仅本机".into()), Text("好".into())]));
    let id = events[0]["session_id"].as_str().unwrap();
    let clean = || {
        assert!(sync_repo::list(&f.c).unwrap().is_empty());
        assert!(
            !json!(dashboard_core::list_activity(&f.c, 100, None).unwrap())
                .to_string()
                .contains("仅本机")
        );
    };
    assert_eq!(
        json!(assistant_repo::messages(&f.c, id, None).unwrap())[1]["process"]["steps"][0]["text"],
        "仅本机"
    );
    clean();
    f.app.delete_session(id).unwrap();
    assert!(assistant_repo::messages(&f.c, id, None).unwrap().is_empty());
    assert!(assistant_repo::session(&f.c, id).unwrap().is_none());
    clean();
}

#[test]
fn s6_stop_then_remove_does_not_resurrect_session() {
    for clear in [false, true] {
        let f = fixture(None);
        let (id, task) = paused_turn(&f);
        f.app.cancel();
        if clear {
            f.app.clear_sessions().unwrap();
        } else {
            f.app.delete_session(&id).unwrap();
        }
        assert_eq!(task.join().unwrap().unwrap_err().code, ErrorCode::Stopped);
        assert!(assistant_repo::messages(&f.c, &id, None)
            .unwrap()
            .is_empty());
        assert!(assistant_repo::session(&f.c, &id).unwrap().is_none());
    }
}

#[test]
fn s6_late_engine_events_are_not_saved() {
    struct Late;
    impl Engine for Late {
        fn warm(&self, _: &LaunchSpec) -> Result<(), EngineError> {
            Ok(())
        }
        fn turn(
            &self,
            _: &LaunchSpec,
            _: &EngineSession,
            _: &str,
            h: &mut dyn TurnHandler,
        ) -> Result<(), EngineError> {
            h.thinking("已显示");
            assert!(h.stopped());
            h.thinking("迟到");
            h.text("迟到");
            h.tool_draft("query");
            h.attempt(2);
            Ok(())
        }
        fn cancel(&self) {}
        fn shutdown(&self) {}
        fn forget(&self, _: &str) {}
    }
    let f = fixture(Some(Arc::new(Late)));
    let mut id = String::new();
    let err = f
        .app
        .send(request(None, "停"), &mut |e| match e {
            AssistantEvent::Session { session_id } => id = session_id,
            AssistantEvent::Stream(ProcessEvent::Thinking { .. }) => f.app.cancel(),
            _ => {}
        })
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Stopped);
    let messages = svc::load_session(&f.c, &id).unwrap().messages;
    assert!(messages[1].text.is_empty());
    let process = messages[1].process.as_ref().unwrap();
    assert_eq!(process.steps.len(), 1);
    assert_eq!(process.steps[0].text.as_deref(), Some("已显示"));
    assert_eq!(process.steps[0].status, StepStatus::Stopped);
}
