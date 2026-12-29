use super::*;
use crate::context_service::fixed_day;
use dashboard_domain::{TodoRepeat, TodoStatus};
use dashboard_storage::occurrence_repo;

const TODAY: &str = "2026-12-28";

fn weekly(c: &Connection) -> String {
    todo::create(
        c,
        &CreateTodoInput {
            title: "组会".into(),
            schedule: Schedule::on("2025-12-29"),
            repeat: TodoRepeat::Weekly,
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap()
    .id
}

fn raw(c: &Connection, id: &str) -> Todo {
    todo_repo::get(c, id).unwrap().unwrap().0
}

fn update(c: &Connection, args: Value) -> AssistantDraft {
    propose(c, None, one("todo.update", args))
}

fn complete(c: &Connection) -> AssistantDraft {
    propose(c, None, one("todo.complete", json!({"target":"t1"})))
}

fn stale(c: &Connection, d: &AssistantDraft) {
    assert!(
        matches!(confirm(c,&d.draft_id,&ids(d)),Err(CoreError::Conflict(s)) if s.contains("重新提议"))
    );
}

#[test]
fn i3_create_repeat_card_and_undo() {
    let _today = fixed_day(TODAY);
    for later in [false, true] {
        let c = db();
        let d = propose(
            &c,
            None,
            one(
                "todo.create",
                json!({"title":"组会","schedule":Schedule::on(TODAY),"repeat":"weekly","tag":"学习"}),
            ),
        );
        let item = &d.payload.items()[0];
        let f = &item.fields[2];
        assert_eq!(
            json!(f),
            json!({"key":"repeat","label":"重复","type":"choice","value":"weekly","text":"每周","before":null,"before_text":null})
        );
        assert!(item.url.as_ref().unwrap().contains("repeat=weekly"));
        let a = commit(&c, &d);
        let t = created(&c).pop().unwrap();
        assert_eq!(t.repeat, TodoRepeat::Weekly);
        assert!(t.tag_id.is_some());
        if later {
            rename(&c, &t.id, "用户修改");
        }
        assert_eq!(undo(&c, &a).unwrap().kept.len(), usize::from(later));
        assert_eq!(raw(&c, &t.id).deleted_at.is_some(), !later);
    }
}

#[test]
fn i3_validate_merged_repeat_and_time() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = weekly(&c);
    for args in [
        json!({"title":"会","repeat":"weekly"}),
        json!({"title":"会","repeat":"daily","schedule":{"start":{"day":TODAY},"end":{"day":"2026-12-29"},"all_day":true}}),
    ] {
        assert!(!valid(&c, one("todo.create", args)));
    }
    for args in [
        json!({"target":"t1","repeat":"weekly"}),
        json!({"target":"t1","schedule":null}),
        json!({"target":"t1","repeat":"daily","schedule":{"start":{"day":TODAY},"end":{"day":"2026-12-29"},"all_day":true}}),
    ] {
        assert!(!valid(&c, one("todo.update", args)));
    }
    let d = update(&c, json!({"target":"t1","repeat":"none","schedule":null}));
    let a = commit(&c, &d);
    assert_eq!(raw(&c, &id).schedule, Schedule::default());
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert_eq!(raw(&c, &id).schedule, Schedule::due_on("2025-12-29"));
    assert_eq!(raw(&c, &id).repeat, TodoRepeat::Weekly);
    let k = add(&c, "子", -1, Some(&id));
    let r = refs(&c);
    assert!(!valid(
        &c,
        one(
            "todo.update",
            json!({"target":r.code(&k.id),"repeat":"daily"})
        )
    ));
}

#[test]
fn i3_repeat_only_tag_anchor_and_clocks() {
    let _today = fixed_day(TODAY);
    for later in [false, true] {
        let c = db();
        let id = weekly(&c);
        let d = update(&c, json!({"target":"t1","repeat":"monthly"}));
        let item = &d.payload.items()[0];
        let f = &item.fields[0];
        assert_eq!(f.key, "repeat");
        assert_eq!(f.text, "每月");
        assert_eq!(f.before, "weekly");
        assert_eq!(f.before_text.as_deref(), Some("每周"));
        assert_eq!(item.before["occurrence"], TODAY);
        assert_eq!(item.args["repeat"], "monthly");
        assert_eq!(item.before["repeat"], "weekly");
        let a = commit(&c, &d);
        assert_eq!(list_sessions(&c, 1).unwrap()[0].tags[0].label, "已修改");
        assert_eq!(raw(&c, &id).schedule, Schedule::due_on(TODAY));
        if later {
            todo::move_todo(&c, &id, Some("2026-12-30"), Actor::User).unwrap();
        }
        assert_eq!(undo(&c, &a).unwrap().kept.len(), usize::from(later));
        let t = raw(&c, &id);
        assert_eq!(
            t.repeat,
            if later {
                TodoRepeat::Monthly
            } else {
                TodoRepeat::Weekly
            }
        );
        assert_eq!(
            t.schedule,
            Schedule::due_on(if later { "2026-12-30" } else { "2025-12-29" })
        );
    }
}

#[test]
fn i3_clock_edit_stale_and_undo() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = weekly(&c);
    let d = update(
        &c,
        json!({"target":"t1","schedule":{"start":{"day":TODAY,"time":"10:00"}}}),
    );
    let a = commit(&c, &d);
    assert_eq!(json!(raw(&c, &id).schedule)["end"]["day"], "2025-12-29");
    assert_eq!(
        json!(todo::get_todo(&c, &id).unwrap().schedule)["end"]["time"],
        "10:00"
    );
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert_eq!(raw(&c, &id).schedule, Schedule::due_on("2025-12-29"));
    {
        let _next = fixed_day("2027-01-04");
        stale(&c, &d);
    }
    todo::set_done(&c, &id, true, None, Actor::User).unwrap();
    stale(&c, &d);
}

#[test]
fn i3_child_transfer_undo_is_atomic() {
    let _today = fixed_day(TODAY);
    for later in [false, true] {
        let c = db();
        let p = add(&c, "父", 0, None);
        let k = add(&c, "子", -1, Some(&p.id));
        todo::set_done(&c, &k.id, true, None, Actor::User).unwrap();
        let d = update(&c, json!({"target":"t1","repeat":"daily"}));
        let a = commit(&c, &d);
        assert_eq!(raw(&c, &k.id).status, TodoStatus::Open);
        assert!(occurrence_repo::get(&c, &k.id, TODAY).unwrap().is_some());
        if later {
            todo::set_done(&c, &k.id, false, None, Actor::User).unwrap();
        }
        let u = undo(&c, &a).unwrap();
        assert_eq!(u.kept.len(), usize::from(later));
        assert_eq!(
            raw(&c, &p.id).repeat,
            if later {
                TodoRepeat::Daily
            } else {
                TodoRepeat::None
            }
        );
        assert_eq!(
            raw(&c, &k.id).status,
            if later {
                TodoStatus::Open
            } else {
                TodoStatus::Done
            }
        );
        assert!(occurrence_repo::get(&c, &k.id, TODAY).unwrap().is_none());
    }
}

#[test]
fn i3_legacy_completion_undo() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = weekly(&c);
    todo::write(&c, |tx| {
        sync_merge::local_change(
            tx,
            sync_merge::TODO,
            &id,
            todo::completion(Some((
                "2026-12-21T01:00:00Z".parse().unwrap(),
                "2026-12-21",
            ))),
            Actor::User,
            "todo.done",
        )
    })
    .unwrap();
    let d = update(&c, json!({"target":"t1","repeat":"daily"}));
    let a = commit(&c, &d);
    assert!(occurrence_repo::get(&c, &id, "2026-12-21")
        .unwrap()
        .is_some());
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert_eq!(raw(&c, &id).status, TodoStatus::Done);
    assert!(occurrence_repo::get(&c, &id, "2026-12-21")
        .unwrap()
        .is_none());
}

#[test]
fn i4_due_date_next_and_undo() {
    let _today = fixed_day(TODAY);
    for later in [false, true] {
        let c = db();
        let id = weekly(&c);
        let d = complete(&c);
        let item = &d.payload.items()[0];
        assert!(item
            .fields
            .iter()
            .any(|f| f.label == "日期" && f.text == TODAY));
        let a = commit(&c, &d);
        assert_eq!(raw(&c, &id).status, TodoStatus::Open);
        assert!(occurrence_repo::get(&c, &id, TODAY).unwrap().is_some());
        let err = validate_draft(
            &c,
            &todo_brief(&c).unwrap(),
            one("todo.complete", json!({"target":"t1"})),
        )
        .unwrap_err()
        .to_string();
        assert!(
            err.contains("已完成") && err.contains("2027-01-04"),
            "{err}"
        );
        if later {
            for done in [false, true] {
                todo::set_done(&c, &id, done, None, Actor::User).unwrap();
            }
        }
        let _next = fixed_day("2027-01-04");
        assert_eq!(undo(&c, &a).unwrap().kept.len(), usize::from(later));
        assert_eq!(
            occurrence_repo::get(&c, &id, TODAY).unwrap().is_some(),
            later
        );
    }
}

#[test]
fn i4_changed_occurrence_and_children() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = weekly(&c);
    let d = complete(&c);
    {
        let _next = fixed_day("2027-01-04");
        stale(&c, &d);
    }
    let k = add(&c, "子", -1, Some(&id));
    stale(&c, &d);
    todo::set_done(&c, &k.id, true, None, Actor::User).unwrap();
    let a = commit(&c, &d);
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert!(occurrence_repo::get(&c, &k.id, TODAY).unwrap().is_some());
    todo::set_done(&c, &id, true, None, Actor::User).unwrap();
    stale(&c, &d);
}

#[test]
fn i5_i6_navigation_and_tools() {
    let _today = fixed_day(TODAY);
    let c = db();
    let tools = actions::tool_specs();
    assert_eq!(
        tools.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
        ["query", "propose"]
    );
    for repeat in ["none", "daily", "weekly", "monthly", "yearly"] {
        let link = actions::run(
            &c,
            "open.new",
            json!({"type":"todo","repeat":repeat}),
            Actor::User,
        )
        .unwrap();
        assert_eq!(
            link["url"],
            if repeat == "none" {
                "aiolist://new/todo".into()
            } else {
                format!("aiolist://new/todo?repeat={repeat}")
            }
        );
        for (name, args) in [
            ("open.new", json!({"type":"special_day","repeat":repeat})),
            (
                "special_day.create",
                json!({"kind":"birthday","name":"生日","day":TODAY,"repeat":repeat}),
            ),
        ] {
            assert_eq!(
                valid(&c, one(name, args)),
                matches!(repeat, "yearly" | "none")
            );
        }
    }
}

#[test]
fn i3_child_clock_undo_rechecks_parent() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = weekly(&c);
    let parent_time = |time: &str| {
        actions::run(
            &c,
            "todo.update",
            json!({"target":id,"schedule":{"start":{"day":TODAY,"time":time}}}),
            Actor::User,
        )
        .unwrap();
    };
    parent_time("10:00");
    let child = todo::create(
        &c,
        &CreateTodoInput {
            title: "准备".into(),
            parent_id: Some(id.clone()),
            schedule: serde_json::from_value(json!({"start":{"time":"09:00"}})).unwrap(),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    let d = update(
        &c,
        json!({"target":refs(&c).code(&child.id),"schedule":{"start":{"time":"08:00"}}}),
    );
    let a = commit(&c, &d);
    parent_time("08:30");
    assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
    assert_eq!(json!(raw(&c, &child.id).schedule)["end"]["time"], "08:00");
}

#[test]
fn i4_daily_midnight_and_plain_card_cannot_write_series() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = add(&c, "打卡", 0, None).id;
    let plain = complete(&c);
    actions::run(
        &c,
        "todo.update",
        json!({"target":id,"repeat":"daily"}),
        Actor::User,
    )
    .unwrap();
    stale(&c, &plain);
    let d = complete(&c);
    let _tomorrow = fixed_day("2026-12-29");
    stale(&c, &d);
    assert_eq!(raw(&c, &id).status, TodoStatus::Open);
    for day in [TODAY, "2026-12-29"] {
        assert!(occurrence_repo::get(&c, &id, day).unwrap().is_none());
    }
}

#[test]
fn f3_custom_cards_confirm_undo_and_stale() {
    let _today = fixed_day(TODAY);
    let c = db();
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"早会","schedule":Schedule::on("2026-12-27"),"repeat":"weekly","repeat_weekdays":[5,4,3,2,1]}),
        ),
    );
    let item = &d.payload.items()[0];
    assert_eq!(item.fields[1].value, json!(Schedule::due_on(TODAY)));
    assert_eq!(item.fields[2].text, "工作日");
    let a = commit(&c, &d);
    let id = created(&c).pop().unwrap().id;
    assert_eq!(raw(&c, &id).repeat_weekdays, [1, 2, 3, 4, 5]);
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert!(raw(&c, &id).deleted_at.is_some());
    let id = weekly(&c);
    let d = update(
        &c,
        json!({"target":"t1","repeat_interval":2,"repeat_weekdays":[7,3]}),
    );
    let item = &d.payload.items()[0];
    assert_eq!(item.fields[0].value, json!(Schedule::due_on("2026-12-30")));
    assert_eq!(item.fields[1].text, "每 2 周 · 周三、周日");
    commit(&c, &d);
    let t = raw(&c, &id);
    assert_eq!(t.schedule, Schedule::due_on("2026-12-30"));
    assert_eq!(t.repeat_weekdays, [3, 7]);
    assert_eq!(t.repeat_interval, 2);
    let brief = todo_brief(&c).unwrap();
    let out = actions::query(&c, &mut refs(&c), "todo.list", json!({})).unwrap();
    let list: Value = serde_json::from_str(&out.for_model).unwrap();
    for v in [json!(brief.items[0]), list["rows"][0].clone()] {
        assert_eq!(v["repeat"], "weekly");
        assert_eq!(v["repeat_interval"], 2);
        assert_eq!(v["repeat_weekdays"], json!([3, 7]));
    }
    let change = update(&c, json!({"target":"t1","repeat":"weekly"}));
    let a = commit(&c, &change);
    assert_eq!(raw(&c, &id).repeat_interval, 1);
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert_eq!(raw(&c, &id).repeat_weekdays, [3, 7]);
    assert_eq!(raw(&c, &id).repeat_interval, 2);
    for action in ["todo.update", "todo.complete"] {
        let draft = if action == "todo.update" {
            update(&c, json!({"target":"t1","repeat_interval":4}))
        } else {
            complete(&c)
        };
        let input = EditTodo {
            repeat_interval: Some(raw(&c, &id).repeat_interval + 1),
            ..Default::default()
        };
        todo::edit(&c, &id, &input, None, Actor::User).unwrap();
        stale(&c, &draft);
    }
}

#[test]
fn f4_custom_link_and_invalid_action_args() {
    let c = db();
    let open = |args| actions::run(&c, "open.new", args, Actor::User);
    let url = open(
        json!({"type":"todo","repeat":"weekly","repeat_interval":2,"repeat_weekdays":[7,3,7]}),
    )
    .unwrap();
    assert_eq!(
        url["url"],
        "aiolist://new/todo?repeat=weekly&repeat_interval=2&repeat_weekdays=3,7"
    );
    assert_eq!(
        open(json!({"type":"todo","repeat":"weekly","repeat_interval":1,"repeat_weekdays":[]}))
            .unwrap()["url"],
        "aiolist://new/todo?repeat=weekly"
    );
    for bad in [
        json!({"repeat_interval":100}),
        json!({"repeat_interval":0}),
        json!({"repeat_interval":1.5}),
        json!({"repeat_weekdays":[8]}),
        json!({"repeat_weekdays":"1,2"}),
        json!({"repeat_weekdays":null}),
    ] {
        let mut args = bad;
        args["repeat"] = json!("weekly");
        args["type"] = json!("todo");
        assert!(open(args.clone()).is_err());
        args.as_object_mut().unwrap().remove("type");
        args["title"] = json!("无效");
        args["schedule"] = json!(Schedule::on(TODAY));
        assert!(!valid(&c, one("todo.create", args)));
    }
    assert!(open(json!({"type":"special_day","repeat_interval":1})).is_err());
}

#[test]
fn f3_keep_completion_if_rule_changed_after_confirmation() {
    let _today = fixed_day(TODAY);
    let c = db();
    let id = weekly(&c);
    let a = commit(&c, &complete(&c));
    let input = EditTodo {
        repeat_weekdays: Some(vec![1, 3]),
        ..Default::default()
    };
    todo::edit(&c, &id, &input, None, Actor::User).unwrap();
    assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
    assert!(occurrence_repo::get(&c, &id, TODAY).unwrap().is_some());
}
