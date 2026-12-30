//! 023 写入和同步。只通过公开输入和变更记录构造数据。
use super::*;
use crate::kind_tests::migration;
use dashboard_domain::TodoKind::{Event, Todo as Task};
use dashboard_storage::occurrence_repo;
use serde_json::from_value;

#[path = "../../dashboard-storage/tests/support/split.rs"]
mod fixture;

const NEXT: &str = "2026-12-30";
fn interval() -> Value {
    json!({"start":{"day":DEC29,"time":"15:00"},"end":{"day":DEC29,"time":"16:00"}})
}
fn add(c: &Connection, v: Value) -> Todo {
    let t = create(c, &from_value(v).unwrap(), Actor::Cli).unwrap();
    assert_eq!(get_todo(c, &t.id).unwrap(), t);
    t
}
fn update(c: &Connection, id: &str, v: Value) -> CoreResult<Todo> {
    let t = edit(c, id, &from_value(v).unwrap(), None, Actor::Cli)?;
    assert_eq!(get_todo(c, id).unwrap(), t);
    Ok(t)
}
fn last(c: &Connection) -> Value {
    sync_repo::list(c).unwrap().pop().unwrap().patch
}

#[test]
fn r025_a1_children_without_reminders() {
    let c = db();
    let parent = add(
        &c,
        json!({"title":"项目","schedule":Schedule::due_on(DEC29),
        "reminders":[0],"children":[{"title":"随建"}]}),
    );
    assert!(show(&c, &parent.id).unwrap().view.children[0]
        .todo
        .reminders
        .is_empty());
    let child = add(
        &c,
        json!({"title":"另建","parent_id":parent.id,"schedule":Schedule::due_on(DEC29)}),
    );
    assert!(child.reminders.is_empty());
}

#[test]
fn r025_a2_alarm_default_requires_date_and_omitted_reminders() {
    let c = db();
    for schedule in [json!(Schedule::due_on(DEC29)), interval()] {
        let t = add(
            &c,
            json!({"title":"闹钟","schedule":schedule,"remind_alarm":true}),
        );
        assert_eq!(t.reminders, [0]);
        assert!(t.remind_alarm);
        for r in [json!([]), Value::Null] {
            let t = add(
                &c,
                json!({"title":"静音","schedule":schedule,"remind_alarm":true,"reminders":r}),
            );
            assert!(t.reminders.is_empty());
            assert!(!t.remind_alarm);
        }
    }
    let t = add(&c, json!({"title":"无日期","remind_alarm":true}));
    assert!(t.reminders.is_empty());
    assert!(!t.remind_alarm);
}

#[test]
fn d1_due_defaults_and_audit() {
    let c = db();
    fixtures::observe_snapshots(&c);
    for (i, s) in [
        Schedule::due_on(DEC29),
        from_value(json!({"end":{"day":DEC29,"time":"15:00"}})).unwrap(),
        Schedule::default(),
    ]
    .into_iter()
    .enumerate()
    {
        let t = add(&c, json!({"title":"任务","schedule":s}));
        assert_eq!(t.kind, Task);
        assert_eq!(t.schedule, s);
        assert!(t.reminders.is_empty());
        assert_eq!(list_activity(&c, 10, None).unwrap().len(), i + 1);
        assert_eq!(fixtures::refreshes(&c), i + 1);
    }
    for r in [json!(null), json!([])] {
        let t = add(
            &c,
            json!({"title":"静音","schedule":Schedule::on(DEC29),"reminders":r}),
        );
        assert!(t.reminders.is_empty());
    }
}

#[test]
fn d2_event_batch_fills_end_color_and_details() {
    let c = db();
    let tag = crate::tag_service::create(&c, "工作", "#112233", Actor::Cli).unwrap();
    let batch:Vec<CreateTodoInput>=from_value(json!([
        {"title":"会议","kind":"event","schedule":interval(),"location":"楼","tagId":tag.id,"color":"#abcdef","reminders":[15,0,15]},
        {"title":"全天","kind":"event","schedule":{"start":{"day":DEC29},"all_day":true}},
        {"title":"夜班","kind":"event","schedule":{"start":{"day":DEC29,"time":"23:30"}}}
    ])).unwrap();
    let rows = create_batch(&c, &batch, Actor::Cli).unwrap();
    for t in &rows {
        assert_eq!(t.kind, Event);
        assert_eq!(get_todo(&c, &t.id).unwrap(), *t);
    }
    assert_eq!(rows[0].location, "楼");
    assert_eq!(rows[0].tag_id.as_ref(), Some(&tag.id));
    assert_eq!(rows[0].color.as_deref(), Some("#ABCDEF"));
    assert_eq!(rows[0].reminders, [0, 15]);
    assert_eq!(rows[1].color.as_deref(), Some("#4C97D8"));
    assert!(rows[1].reminders.is_empty());
    assert_eq!(
        todo_repo::get(&c, &rows[1].id).unwrap().unwrap().color,
        None
    );
    assert_eq!(json!(rows[1].schedule.end)["day"], DEC29);
    assert_eq!(
        json!(rows[2].schedule.end),
        json!({"day":NEXT,"time":"00:30"})
    );
    for bad in [
        json!({"title":"无起点","kind":"event"}),
        json!({"title":"待办","kind":"todo","schedule":interval()}),
        json!({"title":"待办","color":"#123456"}),
        json!({"title":"超限","reminders":[0,1,2,3,4,5]}),
    ] {
        let before = sync_repo::list(&c).unwrap();
        assert!(create_batch(&c, &[input("回滚"), from_value(bad).unwrap()], Actor::Cli).is_err());
        assert_eq!(sync_repo::list(&c).unwrap(), before);
    }
}

#[test]
fn d3_inference_with_and_without_children() {
    let c = db();
    for s in [
        Schedule::on(DEC29),
        Schedule::due_on(DEC29),
        Schedule::default(),
    ] {
        let t = add(&c, json!({"title":"任务","schedule":s}));
        assert_eq!(t.kind, Task);
        assert!(t.schedule.start.is_none());
        assert_eq!(t.schedule.end.is_some(), s != Schedule::default());
    }
    assert_eq!(
        add(&c, json!({"title":"会议","schedule":interval()})).kind,
        Event
    );
    let t = add(
        &c,
        json!({"title":"项目","schedule":interval(),"children":[{"title":"步骤"}]}),
    );
    assert_eq!(t.kind, Task);
    assert!(t.schedule.start.is_none());
    assert_eq!(json!(t.schedule.end), interval()["end"]);
    assert!(show(&c, &t.id).unwrap().view.children[0]
        .todo
        .reminders
        .is_empty());
}

#[test]
fn d4_event_completion_is_read_only() {
    let c = db();
    let t = add(&c, json!({"title":"会议","schedule":interval()}));
    let before = c.total_changes();
    for done in [true, false] {
        assert!(
            matches!(set_done(&c,&t.id,done,None,Actor::Cli),Err(CoreError::Validation(s)) if s=="日程到点自动结束，不用打勾")
        );
    }
    assert_eq!(c.total_changes(), before);
    assert_eq!(get_todo(&c, &t.id).unwrap(), t);
}

#[test]
fn d5_mixed_completion_rejected_at_proposal() {
    let _clock = context_service::fixed_now(DEC29, 600);
    let c = db();
    let t = add(&c, json!({"title":"任务","schedule":Schedule::on(DEC29)}));
    let e = add(&c, json!({"title":"例会","schedule":interval()}));
    let refs = actions::new_refs(&assistant_service::todo_brief(&c).unwrap());
    let complete =
        |id: &str| json!({"action":"todo.complete","args":{"target":refs.code(id).unwrap()}});
    let before = c.total_changes();
    let result = assistant_service::propose(
        &c,
        &refs,
        json!({"actions":[complete(&t.id),complete(&e.id)]}),
    );
    assert!(
        matches!(result,Err(CoreError::Validation(s)) if s.contains("例会") && s.contains("日程"))
    );
    assert_eq!(c.total_changes(), before);
}

#[test]
fn d6_independent_edits_and_clears() {
    let c = db();
    let id = add(
        &c,
        json!({"title":"任务","schedule":Schedule::on(DEC29),"reminders":[0]}),
    )
    .id;
    let t = update(
        &c,
        &id,
        json!({"schedule":{"end":{"day":DEC29,"time":"08:00"}}}),
    )
    .unwrap();
    assert_eq!(json!(t.schedule.end)["time"], "08:00");
    assert_eq!(t.reminders, [0]);
    assert_eq!(
        update(&c, &id, json!({"schedule":null})).unwrap().reminders,
        [0]
    );
    assert!(show(&c, &id).unwrap().view.remind_times.is_empty());
    update(&c, &id, json!({"reminders":[1440,0,0]})).unwrap();
    assert_eq!(last(&c), json!({"reminders":[0,1440]}));
    assert!(update(&c, &id, json!({"reminders":null}))
        .unwrap()
        .reminders
        .is_empty());
    assert!(update(&c, &id, json!({"color":"#abcdef"})).is_err());
    let e = add(&c, json!({"title":"会议","schedule":interval()}));
    update(&c, &e.id, json!({"color":"#123abc"})).unwrap();
    assert_eq!(last(&c), json!({"color":"#123ABC"}));
    assert!(update(&c, &e.id, json!({"schedule":null})).is_err());
}

#[test]
fn d7_conversion_preserves_completion_records_and_color() {
    let _clock = context_service::fixed_now(DEC29, 600);
    let c = db();
    let id = add(
        &c,
        json!({"title":"任务","schedule":Schedule::on(DEC29),"reminders":[0]}),
    )
    .id;
    let done = set_done(&c, &id, true, None, Actor::Cli).unwrap().todo;
    let e = update(&c, &id, json!({"kind":"event"})).unwrap();
    assert_eq!(e.status, TodoStatus::Open);
    assert_eq!(
        last(&c),
        json!({"kind":"event","schedule":e.schedule,"color":"#4C97D8"})
    );
    update(&c, &id, json!({"color":"#123456"})).unwrap();
    let t = update(&c, &id, json!({"kind":"todo"})).unwrap();
    assert_eq!(t.completed_at, done.completed_at);
    assert_eq!(t.color, None);
    assert_eq!(last(&c), json!({"kind":"todo","schedule":t.schedule}));
    let e = update(&c, &id, json!({"kind":"event","schedule":interval()})).unwrap();
    assert_eq!(e.color.as_deref(), Some("#123456"));
    assert_eq!(e.reminders, [0]);
    let past = add(
        &c,
        json!({"title":"昨天","kind":"event","schedule":{"start":{"day":"2026-12-28"},"all_day":true}}),
    );
    update(&c, &past.id, json!({"kind":"todo"})).unwrap();
    assert!(show(&c, &past.id).unwrap().view.is_overdue);
    let id = add(
        &c,
        json!({"title":"重复","repeat":"daily","schedule":Schedule::on("2026-12-26")}),
    )
    .id;
    for d in ["2026-12-26", "2026-12-27", "2026-12-28"] {
        set_done(&c, &id, true, Some(d), Actor::Cli).unwrap();
    }
    let records = || occurrence_repo::between(&c, "2026-12-26", DEC29).unwrap();
    let old = records();
    assert_eq!(old.len(), 3);
    for k in ["event", "todo"] {
        update(&c, &id, json!({"kind":k})).unwrap();
        assert_eq!(records(), old);
    }
}

#[test]
fn d8_only_deleted_children_allow_conversion() {
    let c = db();
    let t = add(
        &c,
        json!({"title":"父","schedule":Schedule::on(DEC29),"children":[{"title":"子"}]}),
    );
    let kid = &show(&c, &t.id).unwrap().view.children[0].todo.id;
    for id in [&t.id, kid] {
        assert!(update(&c, id, json!({"kind":"event","schedule":interval()})).is_err());
    }
    let undated = add(&c, json!({"title":"无日期","children":[{"title":"子"}]}));
    assert!(update(&c, &undated.id, json!({"kind":"event"}))
        .unwrap_err()
        .to_string()
        .contains("先处理子任务"));
    set_deleted(&c, kid, true, Actor::Cli).unwrap();
    assert_eq!(
        update(&c, &t.id, json!({"kind":"event"})).unwrap().kind,
        Event
    );
}

#[test]
fn d9_events_cannot_be_parents_or_children() {
    let c = db();
    let t = add(&c, json!({"title":"任务"}));
    let e = add(&c, json!({"title":"会议","schedule":interval()}));
    for (a, b) in [(&e, &t), (&t, &e)] {
        assert!(set_parent(&c, &a.id, Some(&b.id), Actor::Cli).is_err());
    }
    for v in [
        json!({"title":"子","parentId":e.id}),
        json!({"title":"日程","kind":"event","schedule":interval(),"parentId":t.id}),
        json!({"title":"日程","kind":"event","schedule":interval(),"children":[{"title":"子"}]}),
    ] {
        assert!(create(&c, &from_value(v).unwrap(), Actor::Cli).is_err());
    }
}

#[test]
fn d10_move_due_and_repeat_event() {
    let _clock = context_service::fixed_now(DEC29, 600);
    let c = db();
    let t = add(
        &c,
        json!({"title":"任务","schedule":{"start":{"day":DEC29,"time":"09:00"}}}),
    );
    let moved = move_todo(&c, &t.id, Some(NEXT), Actor::Cli).unwrap();
    assert_eq!(
        json!(moved.schedule.end),
        json!({"day":NEXT,"time":"09:00"})
    );
    for repeat in ["none", "weekly"] {
        let e = add(
            &c,
            json!({"title":"夜班","kind":"event","schedule":{"start":{"day":DEC29,"time":"23:30"}},"repeat":repeat}),
        );
        assert!(move_todo(&c, &e.id, None, Actor::Cli).is_err());
        let moved = move_todo(&c, &e.id, Some(NEXT), Actor::Cli).unwrap();
        assert_eq!(json!(moved.schedule.start)["day"], NEXT);
        assert_eq!(moved, get_todo(&c, &e.id).unwrap());
        assert!(day_agenda(&c, DEC29).unwrap().planned.is_empty());
        assert_eq!(
            json!(moved.schedule.end),
            json!({"day":"2026-12-31","time":"00:30"})
        );
    }
}

#[test]
fn d11_repeat_events_restart_without_records() {
    let _clock = context_service::fixed_now(DEC29, 1000);
    for repeat in ["daily", "weekly", "monthly", "yearly"] {
        let c = db();
        let e = add(
            &c,
            json!({"title":"会议","schedule":interval(),"repeat":repeat}),
        );
        assert_eq!(e.kind, Event);
        assert!(set_done(&c, &e.id, true, Some(DEC29), Actor::Cli).is_err());
        let s = &e.schedule;
        assert_ne!(json!(s.start)["day"], DEC29);
        let mut clock = json!(s);
        clock["start"]["time"] = json!("14:00");
        update(&c, &e.id, json!({"schedule":clock})).unwrap();
        assert_eq!(day_agenda(&c, DEC29).unwrap().planned.len(), 1);
        update(&c, &e.id, json!({"repeatInterval":2})).unwrap();
        assert!(day_agenda(&c, DEC29).unwrap().planned.is_empty());
        assert!(occurrence_repo::between(&c, DEC29, "2030-01-01")
            .unwrap()
            .is_empty());
        for op in sync_repo::list(&c).unwrap() {
            assert!(op
                .patch
                .as_object()
                .unwrap()
                .keys()
                .all(|k| !k.starts_with("occurrence:") && k != "completion"));
        }
    }
}

#[test]
fn d12_delete_restore_and_batch() {
    let c = db();
    let e = add(&c, json!({"title":"会议","schedule":interval()}));
    for deleted in [true, false] {
        let t = set_deleted(&c, &e.id, deleted, Actor::Cli).unwrap();
        assert_eq!(t.deleted_at.is_some(), deleted);
        assert_eq!(t.kind, Event);
    }
    for deleted in [true, false] {
        let v = set_deleted_many(&c, std::slice::from_ref(&e.id), deleted, Actor::Cli).unwrap();
        assert_eq!(v[0].deleted_at.is_some(), deleted);
        assert_eq!(v[0].kind, Event);
    }
}

#[test]
fn d13_legacy_schedule_pinned_only_when_edited() {
    let c = migrated_entries();
    for key in ["M2", "M5"] {
        // 迁移矩阵使用简写编号，复制为同步协议接受的实体 ID。
        let mut old = todo_repo::get(&c, key).unwrap().unwrap();
        old.id = format!("tdo_{key}");
        todo_repo::save(&c, &old).unwrap();
        let id = &old.id;
        update(&c, id, json!({"title":"新标题"})).unwrap();
        assert_eq!(last(&c), json!({"title":"新标题"}));
        assert_eq!(
            todo_repo::get(&c, id).unwrap().unwrap().schedule,
            old.schedule
        );
        update(&c, id, json!({"schedule":Schedule::on(DEC29)})).unwrap();
        assert_eq!(
            last(&c),
            json!({"kind":"todo","schedule":Schedule::due_on(DEC29)})
        );
    }
}

#[test]
fn h1_local_create_fields() {
    let c = db();
    for (schedule, color) in [
        (json!({}), None),
        (interval(), None),
        (interval(), Some("#123ABC")),
    ] {
        let mut v = json!({"title":"创建","schedule":schedule});
        if let Some(hex) = color {
            v["color"] = json!(hex);
        }
        let t = add(&c, v);
        let p = last(&c);
        assert_eq!(p["kind"], json!(t.kind));
        assert_eq!(p["reminders"], json!(t.reminders));
        assert_eq!(p.get("color").cloned(), color.map(|v| json!(v)));
        assert!(p.get("remind_minutes").is_none());
    }
}

fn send(a: &Connection, b: &Connection) {
    let ops = sync_repo::list(a).unwrap();
    apply_remote_ops(b, &ops).unwrap();
    assert_eq!(apply_remote_ops(b, &ops).unwrap(), 0);
}

#[test]
fn h2_concurrent_conversion_and_edits() {
    for field in ["title", "child", "done", "schedule", "reminders"] {
        let (a, b) = (db(), db());
        let id = add(
            &a,
            json!({"title":"原始","schedule":{"end":{"day":DEC29,"time":"15:00"}}}),
        )
        .id;
        send(&a, &b);
        if field == "reminders" {
            update(&a, &id, json!({"reminders":[0,15]})).unwrap();
        } else {
            update(&a, &id, json!({"kind":"event"})).unwrap();
        }
        match field {
            "title" => {
                update(&b, &id, json!({"title":"新标题"})).unwrap();
            }
            "child" => {
                add(&b, json!({"title":"子","parentId":id}));
            }
            "done" => {
                set_done(&b, &id, true, None, Actor::Cli).unwrap();
            }
            "schedule" => {
                update(
                    &b,
                    &id,
                    json!({"schedule":{"end":{"day":DEC29,"time":"17:00"}}}),
                )
                .unwrap();
            }
            _ => {
                update(&b, &id, json!({"reminders":[1440]})).unwrap();
            }
        }
        let b_wins = sync_repo::list(&b).unwrap().last().unwrap().hlc
            > sync_repo::list(&a).unwrap().last().unwrap().hlc;
        send(&a, &b);
        send(&b, &a);
        let t = get_todo(&a, &id).unwrap();
        assert_eq!(t, get_todo(&b, &id).unwrap());
        match field {
            "title" => {
                assert_eq!(t.kind, Event);
                assert_eq!(t.title, "新标题");
            }
            "child" => {
                assert_eq!(t.kind, Task);
                assert_eq!(json!(t.schedule.end), interval()["end"]);
                let child = &show(&a, &id).unwrap().view.children[0].todo.id;
                set_deleted(&a, child, true, Actor::Cli).unwrap();
                send(&a, &b);
                assert_eq!(get_todo(&b, &id).unwrap().kind, Event);
            }
            "done" => {
                assert_eq!(t.status, TodoStatus::Open);
                assert_eq!(
                    update(&a, &id, json!({"kind":"todo"})).unwrap().status,
                    TodoStatus::Done
                );
            }
            "schedule" => assert_eq!(t.kind, if b_wins { Task } else { Event }),
            _ => assert_eq!(t.reminders, if b_wins { vec![1440] } else { vec![0, 15] }),
        }
    }
}

#[test]
fn h3_all_orders_and_lww() {
    let ops = [
        op(1, json!({"kind":"todo","color":"#123456"})),
        op(2, json!({"schedule":interval()})),
        op(3, json!({"reminders":[0,15],"color":"#abcdef"})),
        op(4, json!({"remind_minutes":30})),
    ];
    let mut cases = 0;
    let mut expected = None;
    for a in 0..4 {
        for b in 0..4 {
            for c in 0..4 {
                if a == b || a == c || b == c {
                    continue;
                }
                let mut state = MergeState::default();
                for i in [a, b, c, 6 - a - b - c] {
                    state = merge(&state, &ops[i]).unwrap();
                    assert_eq!(state, merge(&state, &ops[i]).unwrap());
                }
                assert_eq!(&state, expected.get_or_insert_with(|| state.clone()));
                let t = state.todo.as_ref().unwrap();
                assert_eq!(t.kind, Task);
                assert_eq!(t.reminders, [0, 15]);
                assert_eq!(t.color.as_deref(), Some("#ABCDEF"));
                cases += 1;
            }
        }
    }
    assert_eq!(cases, 24);
}

#[test]
fn h4_inference_until_first_explicit_kind() {
    let c = db();
    let id = "tdo_a";
    for (n, s, k) in [
        (1, json!(Schedule::on(DEC29)), Task),
        (2, interval(), Event),
        (3, json!(Schedule::on(DEC29)), Task),
    ] {
        apply_remote_ops(&c, &[op(n, json!({"title":"旧","schedule":s}))]).unwrap();
        assert_eq!(get_todo(&c, id).unwrap().kind, k);
        assert!(!sync_repo::clocks(&c, id).unwrap().contains_key("kind"));
    }
    update(&c, id, json!({"schedule":Schedule::due_on(NEXT)})).unwrap();
    apply_remote_ops(&c, &[op(4_000_000_000_000, json!({"schedule":interval()}))]).unwrap();
    assert_eq!(todo_repo::get(&c, id).unwrap().unwrap().kind, Task);
    assert_eq!(
        json!(get_todo(&c, id).unwrap().schedule.end),
        interval()["end"]
    );
    apply_remote_ops(
        &c,
        &[
            op(4_000_000_000_001, json!({"kind":"event","color":"#00aa00"})),
            op(
                4_000_000_000_002,
                json!({"schedule":Schedule::due_on(NEXT)}),
            ),
        ],
    )
    .unwrap();
    assert_eq!(get_todo(&c, id).unwrap().kind, Task);
    apply_remote_ops(&c, &[op(4_000_000_000_003, json!({"schedule":interval()}))]).unwrap();
    assert_eq!(get_todo(&c, id).unwrap().color.as_deref(), Some("#00AA00"));
}

#[test]
fn h5_legacy_reminder_until_explicit_array() {
    let c = db();
    for (n, p, r) in [
        (1, json!({"title":"旧","remind_minutes":15}), vec![15]),
        (2, json!({"remind_minutes":0}), vec![0]),
        (3, json!({"reminders":[]}), vec![]),
        (4, json!({"remind_minutes":60}), vec![]),
        (5, json!({"reminders":[0,527040]}), vec![0, 527040]),
        (6, json!({"remind_minutes":null}), vec![0, 527040]),
    ] {
        apply_remote_ops(&c, &[op(n, p)]).unwrap();
        assert_eq!(todo_repo::get(&c, "tdo_a").unwrap().unwrap().reminders, r);
        assert_eq!(get_todo(&c, "tdo_a").unwrap().reminders, r);
    }
}

#[test]
fn h6_invalid_fields_do_not_advance_clocks() {
    let c = db();
    for (i, r) in [
        json!([2, 1]),
        json!([1, 1]),
        json!([-1]),
        json!([527041]),
        json!([0, 1, 2, 3, 4, 5]),
        json!([0.5]),
        json!(null),
        json!(1),
    ]
    .into_iter()
    .enumerate()
    {
        let bad = op(
            i as i64 + 2,
            json!({"title":i.to_string(),"kind":"bad","color":"red","reminders":r}),
        );
        apply_remote_ops(&c, std::slice::from_ref(&bad)).unwrap();
        assert_eq!(last(&c), bad.patch);
        assert_eq!(get_todo(&c, "tdo_a").unwrap().title, i.to_string());
        assert_eq!(sync_repo::clocks(&c, "tdo_a").unwrap().len(), 1);
    }
    apply_remote_ops(
        &c,
        &[op(
            1,
            json!({"kind":"event","schedule":interval(),"reminders":[0,30],"color":"#123456"}),
        )],
    )
    .unwrap();
    let t = get_todo(&c, "tdo_a").unwrap();
    assert_eq!(t.kind, Event);
    assert_eq!(t.color.as_deref(), Some("#123456"));
    assert_eq!(t.reminders, [0, 30]);
}

#[test]
fn h7_legacy_period_is_raw_only() {
    let c = db();
    apply_remote_ops(&c,&[op(1,json!({"title":"旧","schedule":{"start":{"day":DEC29,"period":"morning"}},"remind_minutes":30}))]).unwrap();
    let t = get_todo(&c, "tdo_a").unwrap();
    assert_eq!(t.kind, Task);
    assert_eq!(t.schedule, Schedule::due_on(DEC29));
    assert_eq!(t.reminders, [30]);
    assert!(todo_repo::get(&c, "tdo_a")
        .unwrap()
        .unwrap()
        .schedule
        .start
        .as_ref()
        .unwrap()
        .period
        .is_some());
}

#[test]
fn h8_exchange_between_memory_databases() {
    let (a, b) = (db(), db());
    let e = add(
        &a,
        json!({"title":"会议","schedule":interval(),"color":"#123ABC","reminders":[60,0]}),
    );
    let t = add(&b, json!({"title":"待办","reminders":[30]}));
    send(&a, &b);
    send(&b, &a);
    assert_eq!(get_todo(&b, &e.id).unwrap(), e);
    assert_eq!(get_todo(&a, &t.id).unwrap(), t);
    let changed = update(&a, &e.id, json!({"kind":"todo"})).unwrap();
    send(&a, &b);
    assert_eq!(get_todo(&b, &e.id).unwrap(), changed);
}

#[test]
fn h9_legacy_event_completion_and_occurrence_are_hidden() {
    let c = db();
    let done = json!({"status":"done","completed_day":DEC29,"completed_at":"2026-12-29T01:00:00Z"});
    let record =
        json!({"completed_day":DEC29,"completed_at":done["completed_at"],"schedule":interval()});
    apply_remote_ops(
        &c,
        &[
            op(
                1,
                json!({"title":"会议","kind":"event","schedule":interval()}),
            ),
            op(2, json!({"completion":done,"occurrence:2026-12-29":record})),
        ],
    )
    .unwrap();
    assert_eq!(
        todo_repo::get(&c, "tdo_a").unwrap().unwrap().status,
        TodoStatus::Done
    );
    assert!(occurrence_repo::get(&c, "tdo_a", DEC29).unwrap().is_some());
    assert_eq!(get_todo(&c, "tdo_a").unwrap().status, TodoStatus::Open);
    assert_eq!(
        update(&c, "tdo_a", json!({"kind":"todo"})).unwrap().status,
        TodoStatus::Done
    );
}

#[test]
fn a6_v18_upgrade_matches_remote_replay() {
    let old = db();
    migration::as_v18(&old).unwrap();
    let ops = [
        json!({"title":"会议","schedule":interval(),"kind":"event","color":"#abcdef","reminders":[0,60],"remind_minutes":30}),
        json!({"title":"旧","schedule":{"start":{"day":DEC29,"period":"morning"}},"remind_minutes":15}),
        json!({"title":"起止都有","schedule":interval(),"remind_minutes":null}),
        json!({"title":"指定待办","schedule":interval(),"kind":"todo","reminders":[60,15],"remind_minutes":0}),
    ].into_iter().enumerate().map(|(i,patch)|SyncOp{entity_id:format!("tdo_{i}"),..op(i as i64+1,patch)}).collect::<Vec<_>>();
    fixture::materialize_v18(&old, &ops).unwrap();
    dashboard_storage::migrate(&old).unwrap();
    let fresh = db();
    apply_remote_ops(&fresh, &sync_repo::list(&old).unwrap()).unwrap();
    assert_eq!(sync_repo::list(&fresh).unwrap(), ops);
    for op in &ops {
        let id = &op.entity_id;
        assert_eq!(
            todo_repo::legacy(&old, id).unwrap(),
            todo_repo::legacy(&fresh, id).unwrap()
        );
        assert_eq!(
            todo_repo::get(&old, id).unwrap(),
            todo_repo::get(&fresh, id).unwrap()
        );
        assert_eq!(
            sync_repo::clocks(&old, id).unwrap(),
            sync_repo::clocks(&fresh, id).unwrap()
        );
        assert_eq!(
            json!(show(&old, id).unwrap()),
            json!(show(&fresh, id).unwrap())
        );
    }
}

#[test]
fn alarm_normalize_convert_sync_and_undo() {
    let (a, b) = (db(), db());
    for v in [
        json!({"title":"无日期","remind_alarm":true,"reminders":[0]}),
        json!({"title":"静音","remind_alarm":true,"schedule":interval(),"reminders":[]}),
    ] {
        assert!(!add(&a, v).remind_alarm);
    }
    let t = add(
        &a,
        json!({"title":"闹钟","schedule":interval(),"remind_alarm":true}),
    );
    assert!(t.remind_alarm);
    assert_eq!(last(&a)["remind_alarm"], true);
    assert!(
        update(&a, &t.id, json!({"kind":"todo"}))
            .unwrap()
            .remind_alarm
    );
    send(&a, &b);
    assert!(get_todo(&b, &t.id).unwrap().remind_alarm);
    let edit: EditTodo = from_value(json!({"reminders":[]})).unwrap();
    let actor = Author {
        actor: Actor::Ai,
        draft_id: Some("draft"),
    };
    let (changed, undo) = dashboard_storage::with_tx(&a, |tx| {
        edit_from_card(tx, &t.id, &edit, None, json!({}), actor.clone())
    })
    .unwrap();
    assert!(!changed.remind_alarm);
    assert_eq!(last(&a)["remind_alarm"], false);
    assert_eq!(
        dashboard_storage::with_tx(&a, |tx| restore_edit(tx, &undo, actor)).unwrap(),
        None
    );
    assert!(get_todo(&a, &t.id).unwrap().remind_alarm);
    assert!(
        !update(&a, &t.id, json!({"schedule":null}))
            .unwrap()
            .remind_alarm
    );
    send(&a, &b);
    assert!(!get_todo(&b, &t.id).unwrap().remind_alarm);
}

#[test]
fn queue_failure_cannot_rollback_todo() {
    let c = db();
    dashboard_storage::settings_repo::set(&c, "connector.calendar.export", "{}").unwrap();
    fixtures::reject_calendar_queue(&c);
    let t = add(&c, json!({"title":"保留","schedule":interval()}));
    assert_eq!(last(&c)["title"], t.title);
    assert!(
        dashboard_storage::system_link_repo::due(&c, Utc::now(), true)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn alarm_remote_replay_out_of_order() {
    for order in [[1, 2, 3], [3, 1, 2], [2, 3, 1]] {
        let c = db();
        let ops = [
            op(
                1,
                json!({"title":"远端","schedule":interval(),"reminders":[0],"remind_alarm":false}),
            ),
            op(2, json!({"remind_alarm":true})),
            op(3, json!({"remind_alarm":"invalid"})),
        ];
        for n in order {
            apply_remote_ops(&c, &ops[n - 1..n]).unwrap();
        }
        assert!(get_todo(&c, "tdo_a").unwrap().remind_alarm);
        assert_eq!(
            sync_repo::clocks(&c, "tdo_a").unwrap()["remind_alarm"],
            ops[1].hlc
        );
    }
}
