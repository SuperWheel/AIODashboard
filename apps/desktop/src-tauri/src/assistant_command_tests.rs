use super::*;
use serde_json::json;
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};

#[test]
fn h13_registered_commands_and_shapes() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::assistant_host::test_host(dir.path().join("assistant.sqlite"));
    let (tx, rx) = std::sync::mpsc::channel();
    let app = mock_builder()
        .channel_interceptor(move |_, _, _, body| {
            let tauri::ipc::InvokeResponseBody::Json(data) = body else {
                panic!()
            };
            assert!(!data.contains(KEY));
            tx.send(serde_json::from_str::<Value>(data).unwrap())
                .unwrap();
            true
        })
        .manage(host)
        .invoke_handler(tauri::generate_handler![
            assistant_attachment_capability,
            assistant_attachment_probe,
            assistant_attachment_consent,
            assistant_attachment_add_image,
            assistant_attachment_add_text,
            assistant_attachment_remove,
            assistant_attachment_read,
            assistant_send,
            assistant_cancel,
            assistant_warm,
            assistant_confirm,
            assistant_undo,
            assistant_sessions,
            assistant_session_load,
            assistant_session_delete,
            assistant_sessions_clear,
            assistant_include_todos_get,
            assistant_include_todos_set,
            preferences_get,
            preferences_set,
            open_external,
            assistant_settings_get,
            assistant_provider_use,
            assistant_model_set,
            assistant_thinking_set,
            assistant_key_set,
            assistant_key_clear,
            assistant_key_hint,
            assistant_provider_save,
            assistant_provider_delete,
            assistant_provider_test,
            assistant_models_list,
            assistant_models_probe,
            assistant_model_check,
        ])
        .build(mock_context(noop_assets()))
        .unwrap();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let call = |cmd: &str, body: Value| {
        assert!(include_str!("lib.rs").contains(&format!("assistant_commands::{cmd},")));
        let response = get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|b| b.deserialize::<Value>().unwrap());
        assert!(!format!("{response:?}").contains(KEY));
        response
    };
    const KEY: &str = "sk-command-test-local-54667";
    let ok = |cmd: &str, body: Value| call(cmd, body).unwrap();
    assert_eq!(ok("assistant_cancel", json!({})), Value::Null);
    let nothing = |cmd: &str, args: Value| assert_eq!(ok(cmd, args), Value::Null);
    let settings = |cmd: &str, args: Value| {
        let v = ok(cmd, args);
        for key in ["services", "service_id", "thinking", "protocols", "presets"] {
            assert!(!v[key].is_null(), "{cmd} {key}")
        }
        v
    };
    nothing("assistant_warm", json!({}));
    let service = json!({"serviceId":"official"});
    assert_eq!(
        settings("assistant_settings_get", json!({}))["service_id"],
        "official"
    );
    settings(
        "assistant_key_set",
        json!({"serviceId":"official","key":KEY}),
    );
    assert!(ok("assistant_key_hint", service.clone()).is_string());
    let capability = || ok("assistant_attachment_capability", json!({}));
    assert_eq!(capability()["images"], "yes");
    assert_eq!(capability()["consented"], false);
    assert_eq!(capability()["max_files"], 4);
    assert_eq!(
        call("assistant_attachment_probe", json!({})).unwrap_err()["code"],
        "attachments_need_consent"
    );
    nothing("assistant_attachment_consent", json!({}));
    assert_eq!(capability()["consented"], true);
    assert_eq!(
        call("assistant_attachment_probe", json!({})).unwrap_err()["code"],
        "unreachable"
    );
    let bytes = include_bytes!("../../../../crates/dashboard-assistant/tests/white.jpg").as_slice();
    let image = ok(
        "assistant_attachment_add_image",
        json!({"bytes":bytes,"name":"a.jpg"}),
    );
    let file = ok(
        "assistant_attachment_add_text",
        json!({"text":"私有文本","name":"b.txt"}),
    );
    assert_eq!(
        ok(
            "assistant_attachment_read",
            json!({"attachmentId":image["attachment_id"]})
        ),
        json!(bytes)
    );
    for attachment in [&image, &file] {
        assert!(attachment.get("content").is_none());
        nothing(
            "assistant_attachment_remove",
            json!({"attachmentId":attachment["attachment_id"]}),
        );
    }
    assert_eq!(
        call(
            "assistant_attachment_read",
            json!({"attachmentId":image["attachment_id"]})
        )
        .unwrap_err()["code"],
        "attachment_invalid"
    );
    settings(
        "assistant_provider_use",
        json!({"serviceId":"official","acceptNotice":false}),
    );
    let model = json!({"serviceId":"official","modelId":"deepseek-v4-pro"});
    settings("assistant_model_set", model.clone());
    settings("assistant_thinking_set", json!({"level":"high"}));
    settings("assistant_model_check", model);
    let probe = json!({"service_id":"official","base_url":"","protocol":null});
    let result = ok("assistant_provider_test", json!({"probe":probe}));
    assert_eq!(
        result,
        json!({"ok":false,"failure":"unreachable","http_status":null})
    );
    let models = ok("assistant_models_list", json!({"probe":probe}));
    assert_eq!(models["ok"], true);
    assert!(models["models"].is_array());
    assert_eq!(
        ok(
            "assistant_models_probe",
            json!({"probe":probe,"modelIds":["abc"]})
        )["ok"],
        false
    );
    let draft = json!({"name":"第三方","protocol":"openai-completions","base_url":"https://example.test","key":KEY,"model":"abc","models":[ModelOption::new("abc")]});
    let v = settings("assistant_provider_save", json!({"draft":draft}));
    let id = &v["services"][1]["id"];
    assert_eq!(
        call(
            "assistant_provider_use",
            json!({"serviceId":id,"acceptNotice":false})
        )
        .unwrap_err(),
        "notice_required"
    );
    settings(
        "assistant_provider_use",
        json!({"serviceId":id,"acceptNotice":true,"acceptAttachments":true}),
    );
    assert_eq!(capability()["consented"], true);
    settings("assistant_provider_delete", json!({"serviceId":id}));
    settings("assistant_key_clear", service.clone());
    assert_eq!(ok("assistant_key_hint", service), Value::Null);
    nothing("assistant_warm", json!({}));
    let send = |text: &str| {
        call(
            "assistant_send",
            json!({"request":{"session_id":null,"source":"typed","text":text,"revises":null},"onEvent":"__CHANNEL__:3"}),
        )
    };
    let err = send("没有密钥").unwrap_err();
    assert_eq!(err["code"], "no_key");
    assert!(err["message"].is_string());
    settings(
        "assistant_key_set",
        json!({"serviceId":"official","key":KEY}),
    );
    assert_eq!(ok("assistant_include_todos_get", json!({})), true);
    nothing("assistant_include_todos_set", json!({"enabled":false}));
    assert_eq!(ok("assistant_include_todos_get", json!({})), false);
    let patch = json!({"theme":"dark"});
    assert_eq!(ok("preferences_set", json!({"patch":patch})), patch);
    assert_eq!(ok("preferences_get", json!({})), patch);
    assert_eq!(
        call("open_external", json!({"url":"http://example.test"})).unwrap_err()["code"],
        "invalid"
    );
    for text in ["你好", "打开统计", "明天买菜"] {
        assert_eq!(send(text).unwrap(), Value::Null)
    }
    let mut events: Vec<_> = rx.try_iter().collect();
    assert_eq!(
        events
            .iter()
            .map(|e| e["type"].as_str().unwrap())
            .collect::<Vec<_>>(),
        concat!(
            "session step text step process done ",
            "session step step navigate process done ",
            "session step step step text draft step process done"
        )
        .split_whitespace()
        .collect::<Vec<_>>()
    );
    for e in &events {
        match e["type"].as_str().unwrap() {
            "process" => assert_eq!(e["process"]["status"], "completed"),
            "step" => {
                assert!(!e["step"]["step_id"].as_str().unwrap().is_empty());
                assert!(matches!(
                    e["step"]["kind"].as_str(),
                    Some("thinking" | "tools" | "answer")
                ));
            }
            _ => {}
        }
    }
    events.retain(|e| !matches!(e["type"].as_str(), Some("step" | "thinking" | "process")));
    assert_eq!(
        events
            .iter()
            .map(|e| e["type"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
            "session", "text", "done", "session", "navigate", "done", "session", "text", "draft",
            "done"
        ]
    );
    assert!(events[4]["url"].is_string() && events[4]["label"].is_string());
    assert!(events[8]["draft"]["draft_id"].is_string());
    let sessions = ok("assistant_sessions", json!({}));
    assert_eq!(sessions.as_array().unwrap().len(), 3);
    let mut seen = 0;
    for s in sessions.as_array().unwrap() {
        let session = json!({"sessionId":s["session_id"]});
        let stored = ok("assistant_session_load", session.clone());
        let msg = &stored["messages"][1];
        match stored["messages"][0]["text"].as_str().unwrap() {
            "明天买菜" => {
                let d = &msg["draft"];
                let commit = ok(
                    "assistant_confirm",
                    json!({"draftId":d["draft_id"],"itemIds":[d["items"][0]["item_id"]]}),
                );
                assert!(
                    commit["commit_id"].is_string()
                        && commit["message"].is_string()
                        && commit["item_ids"].is_array()
                );
                assert_eq!(
                    ok("assistant_undo", json!({"commitId":commit["commit_id"]})),
                    json!({"kept":[]})
                );
                seen |= 1
            }
            "打开统计" => {
                assert!(msg["text"].as_str().unwrap().starts_with("已打开"));
                seen |= 2
            }
            _ => {
                assert!(msg["text"].as_str().unwrap().starts_with("你好"));
                seen |= 4
            }
        }
    }
    assert_eq!(seen, 7);
    let session = json!({"sessionId":sessions[0]["session_id"]});
    nothing("assistant_session_delete", session.clone());
    let err = call("assistant_session_load", session).unwrap_err();
    assert_eq!(err["code"], "conflict");
    assert!(!err
        .to_string()
        .contains(sessions[0]["session_id"].as_str().unwrap()));
    nothing("assistant_sessions_clear", json!({}));
    assert_eq!(ok("assistant_sessions", json!({"limit":2})), json!([]));
}
