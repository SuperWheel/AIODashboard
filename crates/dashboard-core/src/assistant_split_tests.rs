use super::*;
use crate::context_service::fixed_now;
use dashboard_domain::TodoKind;

fn event() -> Value {
    json!({"title":"评审会","kind":"event","location":"一楼","schedule":{"start":{"day":TODAY,"time":"15:00"}}})
}
fn timed(c: &Connection) -> String {
    run(
        c,
        "todo.create",
        json!({"title":"报告","schedule":{"end":{"day":TODAY,"time":"15:00"}}}),
    )["id"]
        .as_str()
        .unwrap()
        .into()
}
fn update(c: &Connection, mut args: Value) -> AssistantDraft {
    args["target"] = json!("t1");
    propose(c, None, one("todo.update", args))
}
fn reject(c: &Connection, name: &str, args: Value, message: &str) {
    let err = actions::prepare(c, &refs(c), one(name, args))
        .unwrap_err()
        .to_string();
    assert!(err.contains(message), "{err}");
}
#[test]
fn j1_create_event_and_undo() {
    let _today = fixed_day(TODAY);
    let c = db();
    let d = propose(&c, None, one("todo.create", event()));
    let item = &d.payload.items()[0];
    assert_eq!(format!("{}{}", item.verb, item.object), "新建日程");
    assert_eq!(field(&d, "kind").text, item.object);
    assert_eq!(field(&d, "color").text, "湖蓝");
    assert_eq!(field(&d, "color").value, "#4C97D8");
    assert!(!item.fields.iter().any(|f| f.key == "reminders"));
    assert_eq!(field(&d, "location").text, "一楼");
    assert_eq!(field(&d, "schedule").value["end"]["time"], "16:00");
    assert!(created(&c).is_empty());
    let a = commit(&c, &d);
    let t = created(&c).pop().unwrap();
    assert_eq!(t.kind, TodoKind::Event);
    assert_eq!(json!(t.schedule), field(&d, "schedule").value);
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert!(todo::show(&c, &t.id).is_err());
}
#[test]
fn j2_due_defaults_and_validation() {
    let c = db();
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"交报告","schedule":Schedule::due_on(TODAY)}),
        ),
    );
    assert_eq!(field(&d, "schedule").label, "到期");
    assert!(!field(&d, "schedule").text.contains('前'));
    assert!(d.payload.items()[0].args.get("reminders").is_none());
    assert!(!d.payload.items()[0]
        .fields
        .iter()
        .any(|f| f.key == "reminders"));
    commit(&c, &d);
    assert!(created(&c)[0].reminders.is_empty());
    let d = propose(&c, None, one("todo.create", json!({"title":"无日期"})));
    assert!(!d.payload.items()[0]
        .fields
        .iter()
        .any(|f| f.key == "reminders"));
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"准时","schedule":Schedule::due_on(TODAY),"reminders":[0]}),
        ),
    );
    assert_eq!(field(&d, "reminders").text, "准时（当天 09:00 起算）");
    let d = propose(
        &c,
        None,
        one("todo.create", json!({"title":"静音","reminders":[]})),
    );
    assert!(field(&d, "reminders").text.contains("填了到期时间才会提醒"));
    reject(
        &c,
        "todo.create",
        json!({"title":"无日期","reminders":[0]}),
        "到期",
    );
    reject(
        &c,
        "todo.create",
        json!({"title":"旧","remind_minutes":null}),
        "remind_minutes",
    );
    reject(
        &c,
        "todo.create",
        json!({"title":"旧","schedule":{"start":{"day":TODAY,"period":null}}}),
        "时段",
    );
    reject(
        &c,
        "todo.create",
        json!({"title":"甲","color":"暖金"}),
        "日程",
    );
    for (key, value, reason) in [
        ("children", json!(["步骤"]), "子任务"),
        ("color", json!("red"), "颜色"),
        ("reminders", json!([0, 1, 2, 3, 4, 5]), "5"),
        ("reminders", json!([527041]), "527040"),
    ] {
        let mut a = event();
        a[key] = value;
        reject(&c, "todo.create", a, reason);
    }
}
#[test]
fn j3_convert_and_reject_children() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = timed(&c);
    let d = update(&c, json!({"kind":"event"}));
    let k = field(&d, "kind");
    assert_eq!(
        format!("{} → {}", k.before_text.as_ref().unwrap(), k.text),
        "待办 → 日程"
    );
    let s = field(&d, "schedule");
    assert_eq!(s.before["end"]["time"], "15:00");
    assert_eq!(s.value["start"]["time"], "15:00");
    assert_eq!(s.value["end"]["time"], "16:00");
    add(&c, "子", 0, Some(&id));
    let code = refs(&c).code(&id).unwrap().to_owned();
    reject(
        &c,
        "todo.update",
        json!({"target":code,"kind":"event"}),
        "子任务",
    );
    assert!(matches!(
        confirm(&c, &d.draft_id, &ids(&d)),
        Err(CoreError::Conflict(_))
    ));
}
#[test]
fn j4_reminders_and_j6_restore_array() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = timed(&c);
    let d = update(&c, json!({"reminders":[15,0,15]}));
    assert_eq!(field(&d, "reminders").text, "准时、提前 15 分钟");
    commit(&c, &d);
    let d = update(&c, json!({"reminders":[1440,15,0]}));
    assert_eq!(field(&d, "reminders").text, "准时、提前 15 分钟、提前 1 天");
    let a = commit(&c, &d);
    assert_eq!(todo::get_todo(&c, &id).unwrap().reminders, [0, 15, 1440]);
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert_eq!(todo::get_todo(&c, &id).unwrap().reminders, [0, 15]);
}
#[test]
fn j5_no_event_completion() {
    let _today = fixed_day(TODAY);
    let c = db();
    run(
        &c,
        "todo.create",
        json!({"title":"会","schedule":{"start":{"day":TODAY,"time":"11:00"},"end":{"day":TODAY,"time":"12:00"}}}),
    );
    for action in ["todo.complete", "todo.reopen"] {
        reject(&c, action, json!({"target":"t1"}), "到点自动结束，不用打勾");
    }
}
#[test]
fn j6_restore_kind_schedule_and_completion() {
    let _today = fixed_day(TODAY);
    for repeat in ["none", "daily"] {
        let c = db();
        let id = timed(&c);
        let r = refs(&c);
        if repeat == "none" {
            todo::set_done(&c, &id, true, None, Actor::User).unwrap();
        } else {
            run(&c, "todo.update", json!({"target":id,"repeat":repeat}));
        }
        let old = todo_repo::get(&c, &id).unwrap().unwrap();
        let d = save(
            &c,
            &r,
            one(
                "todo.update",
                json!({"target":r.code(&id).unwrap(),"kind":"event","color":"青玉"}),
            ),
        );
        let a = commit(&c, &d);
        let t = todo::get_todo(&c, &id).unwrap();
        assert_eq!(t.kind, TodoKind::Event);
        assert_eq!(t.color.as_deref(), Some("#087F5B"));
        assert!(undo(&c, &a).unwrap().kept.is_empty());
        let t = todo_repo::get(&c, &id).unwrap().unwrap();
        assert_eq!(
            (t.kind, &t.schedule, t.completed_at, &t.color),
            (old.kind, &old.schedule, old.completed_at, &old.color)
        );
    }
}
#[test]
fn j6b_guard_changes_and_color_undo() {
    let _today = fixed_day(TODAY);
    for (change, other) in [
        (
            json!({"kind":"event"}),
            json!({"schedule":{"start":{"day":TODAY,"time":"10:00"},"end":{"day":TODAY,"time":"11:00"}}}),
        ),
        (json!({"reminders":[0,15]}), json!({"reminders":[30]})),
        (json!({"kind":"event"}), json!({"color":"#087F5B"})),
    ] {
        let c = db();
        let id = timed(&c);
        let a = commit(&c, &update(&c, change));
        let mut op = sync_repo::list(&c).unwrap().pop().unwrap();
        op.device_id = "dev_other".into();
        op.op_id = "op_other".into();
        op.hlc = sync_merge::next_hlc(0, Some(&op.hlc), &op.device_id).unwrap();
        op.patch = other;
        assert_eq!(sync_merge::apply_remote_ops(&c, &[op]).unwrap(), 1);
        let t = todo::get_todo(&c, &id).unwrap();
        assert!(!undo(&c, &a).unwrap().kept[0].reason.is_empty());
        assert_eq!(todo::get_todo(&c, &id).unwrap(), t);
    }
    let c = db();
    let id = run(&c, "todo.create", event())["id"].clone();
    let stale = update(&c, json!({"title":"换名"}));
    reject(
        &c,
        "todo.update",
        json!({"target":"t1","color":"red"}),
        "颜色",
    );
    let d = update(&c, json!({"color":"藤紫"}));
    assert_eq!(field(&d, "color").before_text.as_deref(), Some("湖蓝"));
    let a = commit(&c, &d);
    assert!(matches!(
        confirm(&c, &stale.draft_id, &ids(&stale)),
        Err(CoreError::Conflict(_))
    ));
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert_eq!(
        todo::get_todo(&c, id.as_str().unwrap())
            .unwrap()
            .color
            .as_deref(),
        Some("#4C97D8")
    );
}
#[test]
fn j6c_legacy_clock_and_undo() {
    let c = db();
    let id = "tdo_a";
    let mut op = {
        add(&c, "样本", 0, None);
        sync_repo::list(&c).unwrap().pop().unwrap()
    };
    op.entity_id = id.into();
    op.op_id = "op_other".into();
    op.device_id = "dev_other".into();
    op.hlc = sync_merge::next_hlc(0, Some(&op.hlc), &op.device_id).unwrap();
    op.patch = json!({"title":"旧","remind_minutes":30});
    sync_merge::apply_remote_ops(&c, &[op]).unwrap();
    let row=serde_json::from_value(json!({"item_id":"i","action":"todo.update","object":"待办","verb":"修改","title":"旧","target_id":id,"args":{"target":id,"remind_minutes":30},"before":{"remind_minutes":15},"fields":[]})).unwrap();
    let record=serde_json::from_value(json!({"item_id":"i","entity_id":id,"clocks":sync_repo::clocks(&c,id).unwrap(),"written_at":{}})).unwrap();
    assert_eq!(
        actions::undo(&c, &row, &record, Actor::User.into()).unwrap(),
        None
    );
    assert_eq!(todo::get_todo(&c, id).unwrap().reminders, [15]);
}
#[test]
fn j7_confirm_legacy_draft() {
    let c = db();
    let m = start_turn(&c, None, "旧", AssistantSource::Typed).unwrap();
    let reply = save_reply(&c, &m.message_id, "确认", None, vec![], None).unwrap();
    let d:AssistantDraft=serde_json::from_value(json!({"draft_id":"old","session_id":m.session_id,"message_id":reply.message_id,"kind":"items","template":"single","items":[{"item_id":"i","object":"待办","verb":"新建","action":"todo.create","title":"旧","fields":[],"args":{"title":"旧","schedule":{"start":{"day":TODAY,"period":"morning"}},"remind_minutes":15},"before":{}}],"status":"pending","settled_item_ids":[],"created_at":m.created_at})).unwrap();
    assistant_repo::insert_draft(&c, &d).unwrap();
    commit(&c, &d);
    let t = created(&c).pop().unwrap();
    assert_eq!(t.schedule, Schedule::due_on(TODAY));
    assert_eq!(t.reminders, [15]);
}
#[test]
fn j8_queries_and_brief() {
    let _today = fixed_now(TODAY, 600);
    let c = db();
    let mut ended = event();
    ended["reminders"] = json!([0]);
    run(&c, "todo.create", ended.clone());
    ended["schedule"]["start"]["time"] = json!("08:00");
    run(&c, "todo.create", ended);
    let mut r = refs(&c);
    let list = query(&c, &mut r, "todo.list", json!({"kind":"event"}));
    assert_eq!(list["total"], 1);
    assert_eq!(query(&c, &mut r, "todo.list", json!({}))["total"], 0);
    let code = &list["rows"][0]["code"];
    for v in [
        list["rows"][0].clone(),
        query(&c, &mut r, "todo.show", json!({"target":code})),
        query(&c, &mut r, "todo.search", json!({"q":"评审会"}))["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["code"] == *code)
            .unwrap()
            .clone(),
        query(&c, &mut r, "day.agenda", json!({"day":TODAY}))["rows"][1].clone(),
    ] {
        assert_eq!(v["kind"], "event");
        assert_eq!(v["event_state"], "upcoming");
        assert_eq!(v["color"], "#4C97D8");
        assert_eq!(v["reminders"], json!([0]));
        assert_eq!(v["remind_times"], json!(["2026-12-28T15:00"]));
        assert!(v.get("remind_minutes").is_none() && v.get("remind_at").is_none());
    }
    let brief = json!(todo_brief(&c).unwrap());
    assert!(brief["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["kind"] == "event" && v["event_state"] == "upcoming"));
    let done = query(&c, &mut r, "stats.completed", json!({"day":TODAY}));
    assert_eq!(done["rows"][0]["kind"], "event");
    assert_eq!(done["rows"][0]["event_state"], "ended");
    assert_eq!(done["rows"][0]["reminders"], json!([0]));
    assert_eq!(
        query(&c, &mut r, "stats.summary", json!({}))["event_count"],
        1
    );
    let capabilities = query(&c, &mut r, "capabilities.list", json!({})).to_string();
    for s in ["新建日程", "设多个提醒", "把待办改成日程"] {
        assert!(capabilities.contains(s));
    }
}
#[test]
fn j9_panel_urls() {
    let c = db();
    for ty in ["todo", "event"] {
        let mut args =
            json!({"type":ty,"reminders":[15,0],"schedule":{"start":{"day":TODAY,"time":"15:00"}}});
        if ty == "event" {
            args["color"] = json!("青玉");
        }
        let result = run(&c, "open.new", args);
        let url = result["url"].as_str().unwrap();
        assert!(url.starts_with(&format!("aiolist://new/{ty}?")));
        let pairs = url::Url::parse(url)
            .unwrap()
            .query_pairs()
            .into_owned()
            .collect::<std::collections::HashMap<_, _>>();
        assert_eq!(pairs["remind"], "0,15");
        if ty == "event" {
            assert_eq!(pairs["color"], "#087F5B");
            assert_eq!(pairs["end"], "2026-12-28T16:00");
        } else {
            assert_eq!(pairs["due"], "2026-12-28T15:00");
        }
    }
    assert!(created(&c).is_empty());
}

#[test]
fn j3_reverse_conversion_and_stale_fields() {
    let _today = fixed_day(TODAY);
    for patch in [
        json!({"kind":"todo"}),
        json!({"schedule":{"start":{"day":TODAY,"time":"16:00"}}}),
        json!({"reminders":[0,30]}),
        json!({"color":"玫红"}),
    ] {
        let c = db();
        let id = run(&c, "todo.create", event())["id"].clone();
        let stale = update(&c, json!({"title":"改名"}));
        let mut args = patch;
        args["target"] = id.clone();
        run(&c, "todo.update", args);
        assert!(
            matches!(confirm(&c,&stale.draft_id,&ids(&stale)), Err(CoreError::Conflict(s)) if s.contains("重新提议"))
        );
    }
    let c = db();
    let id = run(&c, "todo.create", event())["id"].clone();
    let d = update(&c, json!({"kind":"todo"}));
    assert_eq!(field(&d, "schedule").value["end"]["time"], "16:00");
    assert_eq!(field(&d, "schedule").label, "时间");
    let a = commit(&c, &d);
    let get = || todo::get_todo(&c, id.as_str().unwrap()).unwrap();
    assert_eq!(get().kind, TodoKind::Todo);
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert_eq!(get().kind, TodoKind::Event);
}

#[test]
fn j2_child_and_inactive_reminders() {
    let _today = fixed_day(TODAY);
    let c = db();
    timed(&c);
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"子","parent":"t1","reminders":[0]}),
        ),
    );
    assert_eq!(field(&d, "reminders").text, "准时");
    commit(&c, &d);
    let c = db();
    run(
        &c,
        "todo.create",
        json!({"title":"报告","schedule":{"end":{"day":TODAY,"time":"15:00"}},"reminders":[0]}),
    );
    reject(
        &c,
        "todo.update",
        json!({"target":"t1","schedule":null,"reminders":[5]}),
        "到期",
    );
    let d = update(&c, json!({"schedule":null}));
    assert!(field(&d, "reminders").text.contains("填了到期时间才会提醒"));
    commit(&c, &d);
    let t = todo::undated(&c).unwrap().pop().unwrap();
    assert_eq!(t.todo.reminders, [0]);
    assert!(t.remind_times.is_empty());
}

#[test]
fn j9_panel_reminder_types_are_separate() {
    let c = db();
    for args in [
        json!({"type":"todo","schedule":Schedule::due_on(TODAY),"reminders":[{"days_before":1,"time":"09:00"}]}),
        json!({"type":"special_day","reminders":[1]}),
        json!({"type":"event","children":["子"]}),
        json!({"type":"todo","color":"玫红"}),
        json!({"type":"event","remind_minutes":15}),
        json!({"type":"todo","schedule":{"start":{"day":TODAY,"period":"morning"}}}),
    ] {
        assert!(!valid(&c, one("open.new", args)));
    }
    let url = run(&c, "open.new", json!({"type":"event"}));
    assert_eq!(url["url"], "aiolist://new/event");
}

#[test]
fn j6b_stale_complete_and_reopen() {
    let _today = fixed_day(TODAY);
    for complete in [true, false] {
        let c = db();
        let id = timed(&c);
        let r = refs(&c);
        if !complete {
            todo::set_done(&c, &id, true, None, Actor::User).unwrap();
        }
        let name = if complete {
            "todo.complete"
        } else {
            "todo.reopen"
        };
        let d = save(&c, &r, one(name, json!({"target":"t1"})));
        todo::edit(
            &c,
            &id,
            &EditTodo {
                reminders: Some(Some(vec![15])),
                ..Default::default()
            },
            None,
            Actor::User,
        )
        .unwrap();
        assert!(
            matches!(confirm(&c,&d.draft_id,&ids(&d)), Err(CoreError::Conflict(s)) if s.contains("重新提议"))
        );
    }
}

#[test]
fn r025_b1_omitted_reminders_stay_off_card_and_undo() {
    for args in [
        json!({"title":"报告","schedule":Schedule::due_on(TODAY)}),
        event(),
        json!({"title":"无日期","remind_alarm":true}),
    ] {
        let c = db();
        let d = propose(&c, None, one("todo.create", args));
        let item = &d.payload.items()[0];
        for key in ["reminders", "remind_alarm"] {
            assert!(item.args.get(key).is_none());
            assert!(!item.fields.iter().any(|f| f.key == key));
        }
        assert!(!item.url.as_ref().unwrap().contains("remind="));
        let a = commit(&c, &d);
        let t = created(&c).pop().unwrap();
        assert!(t.reminders.is_empty());
        assert!(!t.remind_alarm);
        assert!(undo(&c, &a).unwrap().kept.is_empty());
        assert!(todo::show(&c, &t.id).is_err());
    }
}

#[test]
fn r025_b2_explicit_reminders_match_card() {
    for (minutes, label) in [(0, "准时"), (15, "提前 15 分钟")] {
        let c = db();
        let mut args = event();
        args["reminders"] = json!([minutes]);
        let d = propose(&c, None, one("todo.create", args));
        assert_eq!(field(&d, "reminders").text, label);
        commit(&c, &d);
        assert_eq!(created(&c)[0].reminders, [minutes]);
    }
}

#[test]
fn r025_b3_explicit_silence_overrides_alarm() {
    for (value, alarm) in [(json!([]), false), (json!([]), true), (Value::Null, true)] {
        let c = db();
        let mut args = event();
        args["reminders"] = value;
        if alarm {
            args["remind_alarm"] = json!(true);
        }
        let d = propose(&c, None, one("todo.create", args));
        assert_eq!(field(&d, "reminders").text, "不提醒");
        assert_eq!(d.payload.items()[0].args["reminders"], json!([]));
        commit(&c, &d);
        let t = created(&c).pop().unwrap();
        assert!(t.reminders.is_empty());
        assert!(!t.remind_alarm);
    }
}

#[test]
fn r025_b4_clear_and_undo_reminders_and_alarm() {
    let _today = fixed_day(TODAY);
    for clear in [json!([]), Value::Null] {
        for alarm in [false, true] {
            let c = db();
            let t = run(
                &c,
                "todo.create",
                json!({"title":"报告","schedule":{"end":{"day":TODAY,"time":"15:00"}},"reminders":[0],"remind_alarm":alarm}),
            );
            let get = || todo::get_todo(&c, t["id"].as_str().unwrap()).unwrap();
            let d = update(&c, json!({"reminders":clear}));
            let f = field(&d, "reminders");
            assert_eq!(f.before_text.as_deref(), Some("准时"));
            assert_eq!(f.text, "不提醒");
            if alarm {
                assert_eq!(field(&d, "remind_alarm").text, "关闭闹钟提醒");
            }
            let a = commit(&c, &d);
            assert!(get().reminders.is_empty());
            assert!(!get().remind_alarm);
            assert!(undo(&c, &a).unwrap().kept.is_empty());
            assert_eq!(get().reminders, [0]);
            assert_eq!(get().remind_alarm, alarm);
        }
    }
}

#[test]
fn r025_b5_alarm_only_shows_on_time_and_alarm() {
    let c = db();
    let mut args = event();
    args["remind_alarm"] = json!(true);
    let d = propose(&c, None, one("todo.create", args));
    assert_eq!(field(&d, "reminders").text, "准时");
    assert!(field(&d, "remind_alarm").text.starts_with("15:00 闹钟提醒"));
    assert_eq!(d.payload.items()[0].args["reminders"], json!([0]));
    commit(&c, &d);
    let t = created(&c).pop().unwrap();
    assert_eq!(t.reminders, [0]);
    assert!(t.remind_alarm);
}

#[test]
fn r025_b6_confirm_protocol_19_card_keeps_on_time() {
    let c = db();
    let m = start_turn(&c, None, "旧", AssistantSource::Typed).unwrap();
    let reply = save_reply(&c, &m.message_id, "确认", None, vec![], None).unwrap();
    let d: AssistantDraft = serde_json::from_value(json!({
        "draft_id":"old19","session_id":m.session_id,"message_id":reply.message_id,
        "kind":"items","template":"single","status":"pending","created_at":m.created_at,
        "settled_item_ids":[],"items":[{
            "item_id":"i","object":"待办","verb":"新建","action":"todo.create","title":"报告",
            "fields":[{"key":"reminders","label":"提醒","type":"choice","value":[0],"text":"准时","before":null}],
            "args":{"kind":"todo","title":"报告","schedule":{"end":{"day":TODAY,"time":"15:00"}},"reminders":[0]},
            "before":{}
        }]
    })).unwrap();
    assistant_repo::insert_draft(&c, &d).unwrap();
    commit(&c, &d);
    assert_eq!(created(&c)[0].reminders, [0]);
}
