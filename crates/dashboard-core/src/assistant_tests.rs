use crate::{
    assistant_draft::dates_from,
    assistant_service::*,
    context_service::local_today,
    fixtures, list_activity,
    logical_day::add_days,
    sync_merge,
    todo_service::{self as todo, CreateTodoInput, EditTodo},
    CoreError,
};
use dashboard_domain::{Actor, AssistantDraft, AssistantSource, Schedule, Todo};
use dashboard_storage::{sync_repo, todo_repo};
use rusqlite::Connection;
use serde_json::{json, Value};

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn day(offset: i64) -> String {
    add_days(&local_today(), offset).unwrap()
}

fn new(title: &str) -> Value {
    json!({"op":"create","title":title,"schedule":{}})
}

fn items(rows: Vec<Value>) -> Value {
    json!({"kind":"items","items":rows})
}

fn change(target: &str) -> Value {
    json!({"op":"update","target":target,"title":"新标题"})
}

fn valid(c: &Connection, data: Value) -> bool {
    validate_draft(c, &todo_brief(c).unwrap(), data).is_ok()
}

fn propose(c: &Connection, session: Option<&str>, data: Value) -> AssistantDraft {
    let turn = start_turn(c, session, "梳理一下", AssistantSource::Typed).unwrap();
    let draft = validate_draft(c, &todo_brief(c).unwrap(), data).unwrap();
    save_reply(c, &turn.message_id, "请确认", Some(draft))
        .unwrap()
        .draft
        .unwrap()
}

fn draft(c: &Connection, rows: Vec<Value>) -> AssistantDraft {
    propose(c, None, items(rows))
}

fn ids(d: &AssistantDraft) -> Vec<String> {
    d.payload
        .items()
        .iter()
        .map(|i| i.item_id.clone())
        .collect()
}

fn commit(c: &Connection, d: &AssistantDraft) -> String {
    confirm(c, &d.draft_id, &ids(d)).unwrap().commit_id
}

fn add(c: &Connection, title: &str, offset: i64, parent: Option<&str>) -> Todo {
    todo::create(
        c,
        &CreateTodoInput {
            title: title.into(),
            schedule: Schedule::on(&day(offset)),
            parent_id: parent.map(String::from),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap()
}

fn rename(c: &Connection, id: &str, title: &str) {
    todo::edit(
        c,
        id,
        &EditTodo {
            title: Some(title.into()),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
}

fn created(c: &Connection) -> Vec<Todo> {
    sync_repo::list(c)
        .unwrap()
        .into_iter()
        .filter(|op| op.patch.get("completion").is_some() && op.patch.get("title").is_some())
        .map(|op| todo_repo::get(c, &op.entity_id).unwrap().unwrap())
        .collect()
}

fn counts(c: &Connection) -> (usize, usize, usize) {
    (
        todo_repo::search(c, "").unwrap().len(),
        list_activity(c, 1000, None).unwrap().len(),
        sync_repo::list(c).unwrap().len(),
    )
}

#[test]
fn a1_title_and_strict_fields() {
    let c = db();
    for title in ["", "   ", &"字".repeat(501)] {
        assert!(!valid(&c, items(vec![new(title)])));
    }
    assert!(valid(&c, items(vec![new(&"字".repeat(500))])));
    for key in ["notes", "links", "parent_id", "target_id"] {
        let mut row = new("一");
        row[key] = json!("多余");
        assert!(!valid(&c, items(vec![row])));
    }
}

#[test]
fn a2_bad_dates() {
    let c = db();
    for day in ["2026-02-30", "2026-1-01", "明天"] {
        assert!(!valid(
            &c,
            items(vec![
                json!({"op":"create","title":"一","schedule":{"start":{"day":day}}})
            ])
        ));
    }
}

#[test]
fn a3_schedule_roundtrip() {
    let c = db();
    let start = "2026-12-27";
    let schedules = [
        json!({}),
        json!({"start":{"day":start}}),
        json!({"start":{"day":start,"time":"09:00"}}),
        json!({"start":{"day":start,"period":"morning"}}),
        json!({"end":{"day":start,"time":"10:00"}}),
        json!({"start":{"day":start,"time":"14:00"},"end":{"day":start,"time":"15:00"}}),
        json!({"start":{"day":start},"end":{"day":"2026-12-29"},"all_day":true}),
    ];
    let row = |s: &Value| json!({"op":"create","title":"开会","schedule":s});
    for bad in [
        json!({"start":{"day":start,"period":"morning","time":"09:00"}}),
        json!({"extra":0}),
        json!({"start":[start,null,null]}),
        json!([null, null, false]),
    ] {
        assert!(!valid(&c, items(vec![row(&bad)])));
    }
    let d = draft(&c, schedules.iter().map(row).collect());
    commit(&c, &d);
    let todos = created(&c);
    assert_eq!(todos.len(), schedules.len());
    for (t, s) in todos.iter().zip(schedules) {
        assert_eq!(t.schedule, serde_json::from_value::<Schedule>(s).unwrap());
    }
    // 没提到时间时，模型常常直接省略 schedule。
    for row in [
        json!({"op":"create","title":"买牛奶"}),
        json!({"op":"create","title":"买牛奶","schedule":null}),
    ] {
        let d = validate_draft(&c, &todo_brief(&c).unwrap(), items(vec![row])).unwrap();
        assert_eq!(d.payload().items()[0].schedule, Schedule::default());
    }
    let tags = list_sessions(&c, 10).unwrap().remove(0).tags;
    assert_eq!(
        tags.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(),
        ["待办 5", "日程 2"]
    );
}

#[test]
fn a4_item_count() {
    let c = db();
    for n in [0, 1, 30, 31] {
        assert_eq!(valid(&c, items(vec![new("一"); n])), (1..=30).contains(&n));
    }
}

#[test]
fn a5_only_given_targets_once_and_changed() {
    let c = db();
    let t = add(&c, "原", 0, None);
    for target in ["t2", &t.id] {
        assert!(!valid(&c, items(vec![new("一"), change(target)])));
    }
    assert!(!valid(&c, items(vec![change("t1"); 2])));
    assert!(!valid(
        &c,
        items(vec![json!({"op":"update","target":"t1","title":"原"})])
    ));
    assert!(valid(
        &c,
        items(vec![json!({"op":"update","target":"t1","schedule":null})])
    ));
}

#[test]
fn a6_only_five_pages() {
    let c = db();
    for page in ["overview", "todo", "calendar", "stats", "settings", "other"] {
        assert_eq!(
            valid(&c, json!({"kind":"navigate","page":page})),
            page != "other"
        );
    }
    assert!(!valid(
        &c,
        json!({"kind":"navigate","page":"todo","items":[]})
    ));
}

fn move_to(target: &str, offset: i64) -> Value {
    json!({"op":"update","target":target,"schedule":Schedule::on(&day(offset))})
}

#[test]
fn a7_no_cascade_or_late_child() {
    let c = db();
    let p = add(&c, "父", 1, None);
    add(&c, "子", 0, Some(&p.id));
    for target in ["t1", "t2"] {
        let err = validate_draft(
            &c,
            &todo_brief(&c).unwrap(),
            items(vec![move_to(target, 2)]),
        )
        .unwrap_err();
        assert!(err.to_string().contains("子任务"), "{err}");
    }
    assert!(valid(&c, items(vec![change("t2")])));
}

#[test]
fn b1_no_business_changes_before_confirmation() {
    let c = db();
    fixtures::observe_snapshots(&c);
    let before = c.total_changes();
    assert!(valid(&c, items(vec![new("一")])));
    assert_eq!(before, c.total_changes());
    draft(&c, vec![new("一")]);
    assert_eq!(counts(&c), (0, 0, 0));
    assert_eq!(fixtures::refreshes(&c), 0);
    assert_eq!(fixtures::assistant_counts(&c), [1, 2, 1, 0]);
}

#[test]
fn b2_only_selected() {
    let c = db();
    let d = draft(&c, vec![new("甲"), new("乙"), new("丙")]);
    let mut selected = ids(&d);
    selected.remove(1);
    confirm(&c, &d.draft_id, &selected).unwrap();
    assert_eq!(
        created(&c)
            .iter()
            .map(|t| t.title.as_str())
            .collect::<Vec<_>>(),
        ["甲", "丙"]
    );
}

#[test]
fn b3_atomic_and_strict_audit() {
    let c = db();
    let d = draft(&c, vec![new("第一条"), new("第二条")]);
    fixtures::observe_snapshots(&c);
    for audit in [false, true] {
        fixtures::block_assistant_write(&c, audit);
        assert!(matches!(
            confirm(&c, &d.draft_id, &ids(&d)),
            Err(CoreError::Storage(_))
        ));
        assert_eq!(counts(&c), (0, 0, 0));
        assert_eq!(fixtures::assistant_counts(&c), [1, 2, 1, 0]);
        assert_eq!(fixtures::refreshes(&c), 0);
        fixtures::unblock_assistant_write(&c);
    }
    let id = commit(&c, &d);
    fixtures::block_assistant_write(&c, true);
    assert!(undo(&c, &id).is_err());
    assert_eq!(counts(&c), (2, 2, 2));
    assert_eq!(fixtures::refreshes(&c), 1);
    add(&c, "普通入口", 0, None);
    fixtures::unblock_assistant_write(&c);
    undo(&c, &id).unwrap();
}

#[test]
fn b4_double_confirm_writes_once() {
    let c = db();
    let d = draft(&c, vec![new("甲"), new("乙")]);
    let mut selected = ids(&d);
    let result = confirm(&c, &d.draft_id, &selected).unwrap();
    selected.reverse();
    assert_eq!(confirm(&c, &d.draft_id, &selected).unwrap(), result);
    assert!(matches!(
        confirm(&c, &d.draft_id, &selected[..1]),
        Err(CoreError::Conflict(_))
    ));
    assert_eq!(counts(&c), (2, 2, 2));
}

#[test]
fn b4_two_connections_confirm_once() {
    let dir = tempfile::tempdir().unwrap();
    let c = dashboard_storage::open_in_dir(dir.path()).unwrap();
    let other = dashboard_storage::open_in_dir(dir.path()).unwrap();
    let d = draft(&c, vec![new("唯一")]);
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        let run = |c: Connection| {
            barrier.wait();
            commit(&c, &d)
        };
        let a = scope.spawn(move || run(other));
        assert_eq!(run(c), a.join().unwrap());
    });
    let c = dashboard_storage::open_in_dir(dir.path()).unwrap();
    assert_eq!(counts(&c), (1, 1, 1));
    assert_eq!(fixtures::assistant_counts(&c), [1, 2, 1, 1]);
}

#[test]
fn b5_only_local_payload() {
    let c = db();
    let d = draft(&c, vec![new("原文")]);
    let mut client = json!(d);
    client["items"][0]["title"] = json!("篡改");
    confirm(
        &c,
        client["draft_id"].as_str().unwrap(),
        &[client["items"][0]["item_id"].as_str().unwrap().into()],
    )
    .unwrap();
    assert_eq!(created(&c)[0].title, "原文");
}

#[test]
fn b6_only_same_kind_superseded() {
    let c = db();
    let old = draft(&c, vec![new("甲")]);
    let nav = propose(
        &c,
        Some(&old.session_id),
        json!({"kind":"navigate","page":"stats"}),
    );
    let newest = propose(&c, Some(&old.session_id), items(vec![new("乙")]));
    assert!(confirm(&c, &old.draft_id, &ids(&old)).is_err());
    commit(&c, &nav);
    commit(&c, &newest);
}

#[test]
fn b7_recheck_edited_deleted_completed_and_new_child() {
    for case in 0..4 {
        let c = db();
        let p = add(&c, "父", 0, None);
        let d = draft(
            &c,
            vec![
                new("不能写"),
                if case == 3 {
                    move_to("t1", 2)
                } else {
                    change("t1")
                },
            ],
        );
        match case {
            0 => rename(&c, &p.id, "变了"),
            1 => {
                todo::set_deleted(&c, &p.id, true, Actor::User).unwrap();
            }
            2 => {
                todo::set_done(&c, &p.id, true, Actor::User).unwrap();
            }
            _ => {
                add(&c, "子", 0, Some(&p.id));
            }
        }
        let before = counts(&c);
        let err = confirm(&c, &d.draft_id, &ids(&d)).unwrap_err();
        assert!(err.to_string().contains("重新"), "{err}");
        assert_eq!(counts(&c), before);
    }
}

#[test]
fn b8_invalid_selection() {
    let c = db();
    let d = draft(&c, vec![new("一")]);
    for bad in [vec![], vec!["未知".into()], vec![ids(&d)[0].clone(); 2]] {
        assert!(confirm(&c, &d.draft_id, &bad).is_err());
    }
    assert_eq!(counts(&c), (0, 0, 0));
}

#[test]
fn b9_audit_sync_and_single_snapshot() {
    let c = db();
    add(&c, "一", 0, None);
    let d = draft(&c, vec![new("二"), change("t1")]);
    fixtures::observe_snapshots(&c);
    let id = commit(&c, &d);
    assert_eq!(fixtures::refreshes(&c), 1);
    assert_eq!(counts(&c), (2, 3, 3));
    undo(&c, &id).unwrap();
    assert_eq!(fixtures::refreshes(&c), 2);
    let logs = list_activity(&c, 10, Some(Actor::Ai)).unwrap();
    assert_eq!(logs.len(), 4);
    assert!(logs.iter().all(|l| l.detail["draft_id"] == d.draft_id));
    let ops = sync_repo::list(&c).unwrap();
    assert_eq!(ops.len(), 5);
    assert!(!json!(ops).to_string().contains(&d.draft_id));
}

#[test]
fn b10_navigation_commit_only() {
    let c = db();
    let d = propose(&c, None, json!({"kind":"navigate","page":"stats"}));
    assert!(confirm(&c, &d.draft_id, &["多余".into()]).is_err());
    commit(&c, &d);
    assert_eq!(counts(&c), (0, 0, 0));
    assert_eq!(list_sessions(&c, 1).unwrap()[0].tags[0].label, "打开了统计");
}

#[test]
fn c1_restore_changes_and_soft_delete() {
    let c = db();
    let t = add(&c, "原", 0, None);
    let d = draft(
        &c,
        vec![
            new("新增"),
            json!({"op":"update","target":"t1","title":"改","schedule":null}),
        ],
    );
    let id = commit(&c, &d);
    assert_eq!(created(&c)[0].schedule, Schedule::default());
    assert!(undo(&c, &id).unwrap().kept.is_empty());
    let rows = created(&c);
    assert_eq!(rows[0].title, t.title);
    assert_eq!(rows[0].schedule, t.schedule);
    assert!(rows[1].deleted_at.is_some());
}

#[test]
fn c2_per_field_local_reverted_and_remote() {
    for case in 0..3 {
        let c = db();
        let t = add(&c, "原", 0, None);
        let d = draft(
            &c,
            vec![json!({"op":"update","target":"t1","title":"改","schedule":null})],
        );
        let id = commit(&c, &d);
        let expected = match case {
            0 => {
                rename(&c, &t.id, "手改");
                "手改"
            }
            1 => {
                rename(&c, &t.id, "手改");
                rename(&c, &t.id, "改");
                "改"
            }
            _ => {
                let mut op = sync_repo::list(&c).unwrap().pop().unwrap();
                op.op_id = "op_remote".into();
                op.device_id = "dev_other".into();
                op.hlc = sync_merge::next_hlc(0, Some(&op.hlc), &op.device_id).unwrap();
                op.patch = json!({"title":"远端"});
                assert_eq!(sync_merge::apply_remote_ops(&c, &[op]).unwrap(), 1);
                "远端"
            }
        };
        assert_eq!(undo(&c, &id).unwrap().kept.len(), 1);
        let current = todo::get_todo(&c, &t.id).unwrap();
        assert_eq!(current.title, expected);
        assert_eq!(current.schedule, t.schedule);
        assert!(confirm(&c, &d.draft_id, &ids(&d)).is_err());
    }
}

#[test]
fn c3_attachment_or_child_prevents_delete() {
    let c = db();
    let d = draft(&c, vec![new("附件"), new("子任务")]);
    let id = commit(&c, &d);
    let rows = created(&c);
    todo::attach_link(&c, &rows[0].id, "https://example.org", None, Actor::User).unwrap();
    add(&c, "子", 0, Some(&rows[1].id));
    assert_eq!(undo(&c, &id).unwrap().kept.len(), 2);
    for t in rows {
        assert!(todo::get_todo(&c, &t.id).is_ok());
    }
    assert!(confirm(&c, &d.draft_id, &ids(&d)).is_err());
    assert!(list_sessions(&c, 1).unwrap()[0].tags.is_empty());
}

#[test]
fn c4_kept_reasons_and_missing_targets() {
    let c = db();
    let t = add(&c, "旧", 0, None);
    let d = draft(&c, vec![change("t1"), new("新增"), new("已删")]);
    let id = commit(&c, &d);
    let rows = created(&c);
    todo::set_deleted(&c, &t.id, true, Actor::User).unwrap();
    rename(&c, &rows[1].id, "改过");
    todo::set_deleted(&c, &rows[2].id, true, Actor::User).unwrap();
    let result = undo(&c, &id).unwrap();
    assert_eq!(result.kept.len(), 2);
    for item in &result.kept {
        assert!(
            !item.title.is_empty()
                && !item.reason.is_empty()
                && ids(&d)[..2].contains(&item.item_id)
        );
    }
    assert_eq!(undo(&c, &id).unwrap(), result);
}

#[test]
fn c4_cannot_restore_parent_or_child_time() {
    for parent in [true, false] {
        let c = db();
        let p = add(&c, "父", 1, None);
        let (target, row) = if parent {
            (p.clone(), move_to("t1", 2))
        } else {
            (add(&c, "子", 0, Some(&p.id)), move_to("t1", -1))
        };
        let d = draft(&c, vec![row]);
        let id = commit(&c, &d);
        if parent {
            add(&c, "新增子", 0, Some(&p.id));
        } else {
            todo::set_parent(
                &c,
                &target.id,
                Some(&add(&c, "新父", -1, None).id),
                Actor::User,
            )
            .unwrap();
        }
        let before = todo::get_todo(&c, &target.id).unwrap();
        assert_eq!(undo(&c, &id).unwrap().kept.len(), 1);
        assert_eq!(todo::get_todo(&c, &target.id).unwrap(), before);
    }
}

#[test]
fn c5_repeat_undo_reselect_and_settle() {
    let c = db();
    let d = draft(&c, vec![new("保留"), new("还原"), new("其他")]);
    let selected = ids(&d);
    let id = confirm(&c, &d.draft_id, &selected[..2]).unwrap().commit_id;
    rename(&c, &created(&c)[0].id, "手改");
    let first = undo(&c, &id).unwrap();
    let n = c.total_changes();
    assert_eq!(undo(&c, &id).unwrap(), first);
    assert_eq!(n, c.total_changes());
    let session = load_session(&c, &d.session_id).unwrap();
    assert_eq!(
        session.messages[1].draft.as_ref().unwrap().settled_item_ids,
        selected[..1]
    );
    assert!(confirm(&c, &d.draft_id, &selected).is_err());
    let next = confirm(&c, &d.draft_id, &selected[1..]).unwrap();
    assert_ne!(next.commit_id, id);
    assert_eq!(counts(&c).0, 3);
    assert_eq!(undo(&c, &id).unwrap(), first);
    assert_eq!(counts(&c).0, 3);
    undo(&c, &next.commit_id).unwrap();
    assert!(confirm(&c, &d.draft_id, &selected[..1]).is_err());
}

#[test]
fn c5_undo_old_draft_does_not_revive_it() {
    let c = db();
    let d = draft(&c, vec![new("旧")]);
    let id = commit(&c, &d);
    let next = propose(&c, Some(&d.session_id), items(vec![new("新")]));
    undo(&c, &id).unwrap();
    assert!(confirm(&c, &d.draft_id, &ids(&d)).is_err());
    commit(&c, &next);
}

#[test]
fn d1_calendar_boundaries() {
    let rows = dates_from("2026-12-27").unwrap();
    assert_eq!(rows.len(), 15);
    assert_eq!(rows[0].weekday, "星期日");
    assert_eq!(rows[1].weekday, "星期一");
    assert_eq!(rows[5].day, "2027-01-01");
    assert_eq!(rows[14].day, "2027-01-10");
    assert_eq!(date_table().unwrap()[0].day, local_today());
}

#[test]
fn d2_only_in_range_open_and_redacted() {
    let c = db();
    add(&c, "太早", -8, None);
    let p = add(&c, "边界", -7, None);
    todo::create(
        &c,
        &CreateTodoInput {
            title: "继承".into(),
            parent_id: Some(p.id.clone()),
            notes: "隐藏".into(),
            links: vec!["https://example.org".into()],
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    add(&c, "末尾", 14, None);
    add(&c, "太晚", 15, None);
    todo::create(
        &c,
        &CreateTodoInput {
            title: "无日期".into(),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    todo::set_done(&c, &add(&c, "完成", 0, None).id, true, Actor::User).unwrap();
    todo::set_deleted(&c, &add(&c, "删除", 0, None).id, true, Actor::User).unwrap();
    let brief = todo_brief(&c).unwrap();
    let data = json!(brief.items);
    assert_eq!(data.as_array().unwrap().len(), 3);
    for (i, title) in ["边界", "继承", "末尾"].iter().enumerate() {
        assert_eq!(
            data[i],
            json!({"code":format!("t{}",i+1),"title":title,"effective":Schedule::on(&day(if i==2{14}else{-7}))})
        );
    }
    for secret in ["tdo_", "隐藏", "example.org", "att_"] {
        assert!(!json!(brief).to_string().contains(secret));
    }
    todo::create_batch(
        &c,
        &(0..52)
            .map(|i| CreateTodoInput {
                title: i.to_string(),
                schedule: Schedule::on(&day(0)),
                ..Default::default()
            })
            .collect::<Vec<_>>(),
        Actor::User,
    )
    .unwrap();
    assert_eq!(todo_brief(&c).unwrap().items.len(), 50);
}

#[test]
fn d3_local_toggle() {
    let c = db();
    add(&c, "原", 0, None);
    let brief = todo_brief(&c).unwrap();
    assert!(include_todos(&c).unwrap());
    set_include_todos(&c, false).unwrap();
    assert!(!include_todos(&c).unwrap());
    assert!(todo_brief(&c).unwrap().items.is_empty());
    assert!(!valid(&c, items(vec![change("t1")])));
    assert!(validate_draft(&c, &brief, items(vec![change("t1")])).is_err());
    assert!(valid(&c, items(vec![new("新")])));
    assert_eq!(counts(&c), (1, 2, 1));
}

#[test]
fn d4_brief_equality() {
    let c = db();
    let t = add(&c, "一", 0, None);
    let before = todo_brief(&c).unwrap();
    assert_eq!(before, todo_brief(&c).unwrap());
    assert_ne!(before, brief_on(&c, &day(1)).unwrap());
    todo::move_todo(&c, &t.id, Some(&day(1)), Actor::User).unwrap();
    let moved = todo_brief(&c).unwrap();
    assert_ne!(before, moved);
    todo::set_done(&c, &t.id, true, Actor::User).unwrap();
    assert_ne!(moved, todo_brief(&c).unwrap());
    todo::set_done(&c, &t.id, false, Actor::User).unwrap();
    todo::set_deleted(&c, &t.id, true, Actor::User).unwrap();
    assert_ne!(moved, todo_brief(&c).unwrap());
    let empty = todo_brief(&c).unwrap();
    set_include_todos(&c, false).unwrap();
    assert_ne!(empty, todo_brief(&c).unwrap());
}

#[test]
fn d5_revision_filters_and_remaps() {
    let c = db();
    let t = add(&c, "旧", 1, None);
    let d = draft(&c, vec![new("取消"), change("t1"), new("新建")]);
    add(&c, "更早", 0, None);
    let revise =
        || prepare_revision(&c, &d.draft_id, &ids(&d)[1..], &todo_brief(&c).unwrap()).unwrap();
    let r = revise();
    assert_eq!(r.draft["items"][0], change("t2"));
    for secret in ["取消", "tdo_", "adi_", "adr_"] {
        assert!(!json!(r).to_string().contains(secret));
    }
    todo::set_done(&c, &t.id, true, Actor::User).unwrap();
    let r = revise();
    assert_eq!(
        r.draft["items"],
        json!([{"op":"create","title":"新建","schedule":Schedule::default()}])
    );
    assert_eq!(r.omitted.len(), 1);
    assert!(!r.omitted[0].is_empty());
}

#[test]
fn e1_session_history_tags_order() {
    let dir = tempfile::tempdir().unwrap();
    let c = dashboard_storage::open_in_dir(dir.path()).unwrap();
    let turn = start_turn(
        &c,
        None,
        &format!("  第一\n  句 {}", "字".repeat(40)),
        AssistantSource::Voice,
    )
    .unwrap();
    save_reply(&c, &turn.message_id, "好", None).unwrap();
    assert!(save_reply(&c, &turn.message_id, "重复", None).is_err());
    drop(c);
    let c = dashboard_storage::open_in_dir(dir.path()).unwrap();
    let other = draft(&c, vec![new("另一份")]);
    let d = propose(
        &c,
        Some(&turn.session_id),
        items(vec![new("甲"), new("乙")]),
    );
    commit(&c, &d);
    propose(&c, Some(&turn.session_id), items(vec![new("丙")]));
    let summaries = list_sessions(&c, 2).unwrap();
    assert_eq!(summaries[1].session_id, other.session_id);
    let s = &summaries[0];
    assert_eq!(s.title.chars().count(), 30);
    assert!(s.title.starts_with("第一 句 "));
    assert_eq!(
        json!(s.tags),
        json!([{"tone":"result","label":"待办 2"},{"tone":"status","label":"等你确认"}])
    );
    let messages = load_session(&c, &s.session_id).unwrap().messages;
    assert_eq!(messages.len(), 6);
    assert!(messages[3].commit.is_some());
    let history = recent_messages(&c, &s.session_id, 2).unwrap();
    assert_eq!(
        json!(history),
        json!([{"role":"user","text":"梳理一下"},{"role":"assistant","text":"请确认"}])
    );
}

#[test]
fn e2_delete_and_clear_all_rows() {
    let c = db();
    c.pragma_update(None, "foreign_keys", false).unwrap();
    let a = draft(&c, vec![new("保留")]);
    commit(&c, &a);
    let b = draft(&c, vec![new("未确认")]);
    delete_session(&c, &a.session_id).unwrap();
    assert!(load_session(&c, &a.session_id).is_err());
    assert_eq!(fixtures::assistant_counts(&c), [1, 2, 1, 0]);
    clear_sessions(&c).unwrap();
    assert!(load_session(&c, &b.session_id).is_err());
    assert_eq!(fixtures::assistant_counts(&c), [0; 4]);
    assert_eq!(counts(&c), (1, 3, 1));
    assert_eq!(created(&c)[0].title, "保留");
}

#[test]
fn e3_local_only() {
    let c = db();
    let d = draft(&c, vec![new("秘密")]);
    propose(
        &c,
        Some(&d.session_id),
        json!({"kind":"navigate","page":"overview"}),
    );
    delete_session(&c, &d.session_id).unwrap();
    assert!(sync_repo::list(&c).unwrap().is_empty());
    let log = list_activity(&c, 10, None).unwrap();
    assert_eq!(log.len(), 1);
    assert_eq!(log[0].object_id.as_ref(), Some(&d.session_id));
    assert!(!json!(log).to_string().contains("秘密"));
}

#[test]
fn c5_hidden_child_is_not_a_deleted_creation() {
    let c = db();
    let p = add(&c, "父", 0, None);
    let d = draft(&c, vec![new("后来移入")]);
    let id = commit(&c, &d);
    let t = &created(&c)[1];
    todo::set_parent(&c, &t.id, Some(&p.id), Actor::User).unwrap();
    todo::set_deleted(&c, &p.id, true, Actor::User).unwrap();
    assert_eq!(undo(&c, &id).unwrap().kept.len(), 1);
    assert!(confirm(&c, &d.draft_id, &ids(&d)).is_err());
    todo::set_deleted(&c, &p.id, false, Actor::User).unwrap();
    assert_eq!(todo::get_todo(&c, &t.id).unwrap().title, "后来移入");
}

#[test]
fn b7_check_effective_time_and_preserve_unrelated_fields() {
    let c = db();
    let p = add(&c, "父", 1, None);
    let child = todo::create(
        &c,
        &CreateTodoInput {
            title: "子".into(),
            parent_id: Some(p.id.clone()),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    let d = draft(&c, vec![move_to("t2", 0)]);
    todo::move_todo(&c, &p.id, Some(&day(2)), Actor::User).unwrap();
    assert!(matches!(
        confirm(&c, &d.draft_id, &ids(&d)),
        Err(CoreError::Conflict(_))
    ));
    let d = draft(&c, vec![move_to("t2", 0)]);
    rename(&c, &child.id, "手动改名");
    let id = commit(&c, &d);
    let t = todo::get_todo(&c, &child.id).unwrap();
    assert_eq!(t.title, "手动改名");
    assert_eq!(t.schedule, Schedule::on(&day(0)));
    assert_eq!(list_sessions(&c, 1).unwrap()[0].tags[0].label, "已改期");
    assert!(undo(&c, &id).unwrap().kept.is_empty());
    assert_eq!(todo::get_todo(&c, &child.id).unwrap().title, "手动改名");
}
