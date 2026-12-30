use crate::{
    actions,
    assistant_draft::dates_from,
    assistant_service,
    assistant_service::*,
    context_service::local_today,
    fixtures, list_activity,
    logical_day::add_days,
    preferences, special_day_service as days, sync_merge,
    todo_service::{self as todo, CreateTodoInput, EditTodo},
    CoreError,
};
use dashboard_domain::{Actor, AssistantDraft, AssistantSource, Schedule, Todo};
use dashboard_storage::{settings_repo, sync_repo, todo_repo};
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
    let actions: Vec<_> = rows
        .into_iter()
        .map(|mut args| {
            let op = args.as_object_mut().unwrap().remove("op").unwrap();
            action(&format!("todo.{}", op.as_str().unwrap()), args)
        })
        .collect();
    json!({"actions":actions})
}

fn change(target: &str) -> Value {
    json!({"op":"update","target":target,"title":"新标题"})
}

fn action(name: &str, args: Value) -> Value {
    json!({"action":name,"args":args})
}
fn one(name: &str, args: Value) -> Value {
    json!({"actions":[action(name,args)]})
}
fn refs(c: &Connection) -> actions::Refs {
    actions::new_refs(&todo_brief(c).unwrap())
}
fn validate_draft(
    c: &Connection,
    brief: &crate::assistant_draft::TodoBrief,
    data: Value,
) -> crate::CoreResult<ValidatedDraft> {
    match assistant_service::propose(c, &actions::new_refs(brief), data)?.proposal {
        Proposal::Card(d) => Ok(d),
        _ => panic!("应返回卡片"),
    }
}

fn valid(c: &Connection, data: Value) -> bool {
    validate_draft(c, &todo_brief(c).unwrap(), data).is_ok()
}

fn propose(c: &Connection, session: Option<&str>, data: Value) -> AssistantDraft {
    let turn = start_turn(c, session, "梳理一下", AssistantSource::Typed).unwrap();
    let draft = validate_draft(c, &todo_brief(c).unwrap(), data).unwrap();
    save_reply(c, &turn.message_id, "请确认", Some(draft), vec![], None)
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
        None,
        Actor::User,
    )
    .unwrap();
}

fn created(c: &Connection) -> Vec<Todo> {
    sync_repo::list(c)
        .unwrap()
        .into_iter()
        .filter(|op| {
            op.entity_type == "todo"
                && op.patch.get("deleted") == Some(&Value::Bool(false))
                && op.patch.get("title").is_some()
        })
        .map(|op| todo_repo::get(c, &op.entity_id).unwrap().unwrap().0)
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
fn retry_requires_the_same_unanswered_message() {
    let c = db();
    let original = start_turn(&c, None, "原话", AssistantSource::Voice).unwrap();
    let id = &original.session_id;
    let retry = |text| {
        start_or_retry_turn(
            &c,
            Some(id),
            text,
            AssistantSource::Typed,
            Some(&original.message_id),
        )
        .unwrap()
    };
    assert_eq!(retry("原话").message_id, original.message_id);
    let next = retry("换个问题");
    assert_ne!(next.message_id, original.message_id);
    assert_ne!(retry("原话").message_id, original.message_id);
    assert_eq!(load_session(&c, id).unwrap().messages.len(), 3);
    assert!(save_reply(&c, &original.message_id, "迟到的回答", None, vec![], None).is_err());
}

#[test]
fn a1_title_and_strict_fields() {
    let c = db();
    for title in ["", "   ", &"字".repeat(501)] {
        assert!(!valid(&c, items(vec![new(title)])));
    }
    assert!(valid(&c, items(vec![new(&"字".repeat(500))])));
    for key in ["note", "links", "parent_id", "target_id"] {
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
        assert_eq!(
            t.schedule,
            crate::kind::effective_schedule(t.kind, &serde_json::from_value(s).unwrap())
        );
    }
    // 没提到时间时，模型常常直接省略 schedule。
    for row in [
        json!({"op":"create","title":"买牛奶"}),
        json!({"op":"create","title":"买牛奶","schedule":null}),
    ] {
        let d = validate_draft(&c, &todo_brief(&c).unwrap(), items(vec![row])).unwrap();
        assert_eq!(
            d.payload().items()[0].args["schedule"],
            json!(Schedule::default())
        );
    }
    let tags = list_sessions(&c, 10).unwrap().remove(0).tags;
    assert_eq!(
        tags.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(),
        ["待办 4", "日程 2"]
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
            valid(&c, one("open.page", json!({"page":page}))),
            page != "other"
        );
    }
    assert!(!valid(
        &c,
        one("open.page", json!({"page":"todo","items":[]}))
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
        one("open.page", json!({"page":"stats"})),
    );
    let newest = propose(&c, Some(&old.session_id), items(vec![new("乙")]));
    assert!(confirm(&c, &old.draft_id, &ids(&old)).is_err());
    assert_eq!(
        load_session(&c, &old.session_id).unwrap().messages[3]
            .draft
            .as_ref()
            .unwrap()
            .draft_id,
        nav.draft_id
    );
    assert!(confirm(&c, &nav.draft_id, &[]).is_err());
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
                todo::set_done(&c, &p.id, true, None, Actor::User).unwrap();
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
    let d = propose(&c, None, one("open.page", json!({"page":"stats"})));
    assert!(confirm(&c, &d.draft_id, &["多余".into()]).is_err());
    assert!(confirm(&c, &d.draft_id, &[]).is_err());
    assert_eq!(fixtures::assistant_counts(&c), [1, 2, 1, 0]);
    assert_eq!(counts(&c), (0, 0, 0));
    assert_eq!(json!(d)["label"], "统计");
    assert!(list_sessions(&c, 1).unwrap()[0].tags.is_empty());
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
        assert_eq!(current.schedule, Schedule::due_on(&day(0)));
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
fn undone_items_leave_the_next_revision() {
    let c = db();
    let d = draft(&c, vec![new("去西站"), new("读书")]);
    let selected = ids(&d);
    let batch = confirm(&c, &d.draft_id, &selected[..1]).unwrap();
    undo(&c, &batch.commit_id).unwrap();
    start_turn(
        &c,
        Some(&d.session_id),
        "每个工作日早上 9 点开早会",
        AssistantSource::Typed,
    )
    .unwrap();
    let outcomes = recent_card_outcomes(&c, &d.session_id).unwrap();
    assert_eq!(outcomes, [["第1项 新建待办：用户已撤销「去西站」"]]);
    let revision = prepare_revision(&c, &d.draft_id, &selected, &refs(&c)).unwrap();
    let actions = revision.draft["actions"].as_array().unwrap();
    assert_eq!(actions.len(), 1);
    assert_eq!(actions[0]["args"]["title"], "读书");
    assert!(!json!(revision).to_string().contains("去西站"));
}

#[test]
fn card_outcomes_distinguish_kept_reconfirmed_and_other_sessions() {
    let c = db();
    let d = draft(&c, vec![new("保留"), new("还原")]);
    let batch = commit(&c, &d);
    rename(&c, &created(&c)[0].id, "手改");
    undo(&c, &batch).unwrap();
    confirm(&c, &d.draft_id, &ids(&d)[1..]).unwrap();
    commit(&c, &draft(&c, vec![new("另一会话")]));
    assert_eq!(
        recent_card_outcomes(&c, &d.session_id).unwrap(),
        [
            ["第2项 新建待办：用户已确认「还原」"],
            ["第1项 新建待办：撤销时保留「保留」"],
        ]
    );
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
fn explicit_date_birthday_outside_table() {
    let c = db();
    let birthday = day(74);
    assert!(date_table().unwrap().iter().all(|r| r.day < birthday));
    let d = propose(
        &c,
        None,
        one(
            "special_day.create",
            json!({"kind":"birthday","name":"妈妈","day":birthday,"repeat":"yearly"}),
        ),
    );
    commit(&c, &d);
    let rows = days::list(&c).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].special_day.day, birthday);
    assert_eq!(json!(rows[0].special_day.repeat), "yearly");
}

#[test]
fn explicit_date_deadline_outside_table() {
    let c = db();
    let due = day(82);
    assert!(date_table().unwrap().iter().all(|r| r.day < due));
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"交报告","schedule":{"end":{"day":due}}}),
        ),
    );
    commit(&c, &d);
    let rows = created(&c);
    assert_eq!(rows.len(), 1);
    let schedule = &rows[0].schedule;
    assert!(schedule.start.is_none());
    let end = schedule.end.as_ref().unwrap();
    assert_eq!(end.day.as_ref(), Some(&due));
    assert!(end.time.is_none());
}

#[test]
fn explicit_date_invalid_or_malformed_is_rejected() {
    let c = db();
    let brief = todo_brief(&c).unwrap();
    for day in ["2027-02-30", "2027-3-12", "03/12"] {
        for data in [
            one(
                "special_day.create",
                json!({"kind":"birthday","name":"妈妈","day":day}),
            ),
            one(
                "todo.create",
                json!({"title":"交报告","schedule":{"end":{"day":day}}}),
            ),
        ] {
            let Err(CoreError::Validation(reason)) = validate_draft(&c, &brief, data) else {
                panic!("应拒绝日期 {day}");
            };
            assert!(reason.contains(day) && reason.contains("YYYY-MM-DD"));
        }
    }
}

#[test]
fn explicit_date_deadline_tool_instructions() {
    let propose = actions::tool_specs()
        .into_iter()
        .find(|t| t.name == "propose")
        .unwrap();
    assert!(propose
        .description
        .contains("「某天前」只填 schedule.end.day"));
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
    todo::set_done(&c, &add(&c, "完成", 0, None).id, true, None, Actor::User).unwrap();
    todo::set_deleted(&c, &add(&c, "删除", 0, None).id, true, Actor::User).unwrap();
    let brief = todo_brief(&c).unwrap();
    let data = json!(brief.items);
    assert_eq!(data.as_array().unwrap().len(), 3);
    for (i, title) in ["边界", "继承", "末尾"].iter().enumerate() {
        assert_eq!(
            data[i],
            json!({"code":format!("t{}",i+1),"title":title,"kind":"todo","event_state":null,"repeat":"none","repeat_interval":1,"repeat_weekdays":[],"effective":Schedule::due_on(&day(if i==2{14}else{-7}))})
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
    todo::set_done(&c, &t.id, true, None, Actor::User).unwrap();
    assert_ne!(moved, todo_brief(&c).unwrap());
    todo::set_done(&c, &t.id, false, None, Actor::User).unwrap();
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
    let revise = || prepare_revision(&c, &d.draft_id, &ids(&d)[1..], &refs(&c)).unwrap();
    let r = revise();
    assert_eq!(
        r.draft["actions"][0],
        items(vec![change("t2")])["actions"][0]
    );
    for secret in ["取消", "tdo_", "adi_", "adr_"] {
        assert!(!json!(r).to_string().contains(secret));
    }
    todo::set_done(&c, &t.id, true, None, Actor::User).unwrap();
    let r = revise();
    assert_eq!(
        r.draft["actions"],
        json!([action(
            "todo.create",
            json!({"title":"新建","kind":"todo","schedule":Schedule::default()})
        )])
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
    save_reply(&c, &turn.message_id, "好", None, vec![], None).unwrap();
    assert!(save_reply(&c, &turn.message_id, "重复", None, vec![], None).is_err());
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
        one("open.page", json!({"page":"overview"})),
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
    assert_eq!(t.schedule, Schedule::due_on(&day(0)));
    assert_eq!(list_sessions(&c, 1).unwrap()[0].tags[0].label, "已改期");
    assert!(undo(&c, &id).unwrap().kept.is_empty());
    assert_eq!(todo::get_todo(&c, &child.id).unwrap().title, "手动改名");
}

#[test]
fn g1_catalog_and_tools() {
    let list = actions::catalog();
    assert_eq!(list.len(), 33);
    let tools = actions::tool_specs();
    assert_eq!(
        tools.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
        ["query", "propose"]
    );
    let alt = actions::action_tool_specs();
    assert_eq!(alt.len(), 34);
    assert!(alt.iter().any(|t| t.name == "say"));
    let mut seen = std::collections::HashSet::new();
    for a in list {
        assert!(seen.insert(a.name.clone()));
        assert!(!a.label.trim().is_empty() && !a.label.chars().any(|c| c.is_ascii_alphabetic()));
        assert!(tools.iter().any(|t| t.description.contains(&a.name)));
        assert_eq!(a.parameters["type"], "object");
        assert!(a.parameters["properties"].is_object());
        assert_eq!(
            alt.iter()
                .find(|t| t.name == a.name.replace('.', "_"))
                .unwrap()
                .parameters,
            a.parameters
        );
    }
}

#[test]
fn g2_same_execution_and_fresh_before() {
    let c = db();
    let t = actions::run(
        &c,
        "todo.create",
        json!({"title":" 原 ","schedule":Schedule::on(&day(0))}),
        Actor::Cli,
    )
    .unwrap();
    let id = t["id"].as_str().unwrap();
    let r = refs(&c);
    actions::run(
        &c,
        "todo.update",
        json!({"target":&id[4..],"title":"当前"}),
        Actor::Cli,
    )
    .unwrap();
    let p = assistant_service::propose(&c, &r, items(vec![change("t1")])).unwrap();
    let Proposal::Card(d) = p.proposal else {
        panic!()
    };
    assert_eq!(d.payload().items()[0].fields[0].before, "当前");
    assert!(actions::run(&c, "todo.update", json!({"target":id}), Actor::Cli).is_err());
}

#[test]
fn g3_complete_and_clock() {
    for later in [false, true] {
        let c = db();
        let t = add(&c, "父", 0, None);
        let input = one("todo.complete", json!({"target":"t1"}));
        let r = refs(&c);
        let d = propose(&c, None, input.clone());
        let a = commit(&c, &d);
        assert_eq!(json!(created(&c)[0].status), "done");
        assert_eq!(list_sessions(&c, 1).unwrap()[0].tags[0].label, "已完成 1");
        assert!(assistant_service::propose(&c, &r, input.clone()).is_err());
        if later {
            for done in [false, true] {
                todo::set_done(&c, &t.id, done, None, Actor::User).unwrap();
            }
        }
        assert_eq!(undo(&c, &a).unwrap().kept.len(), usize::from(later));
        assert_eq!(
            json!(created(&c)[0].status),
            if later { "done" } else { "open" }
        );
        if !later {
            add(&c, "子", 0, Some(&t.id));
            assert!(assistant_service::propose(&c, &r, input).is_err());
            assert!(confirm(&c, &d.draft_id, &ids(&d)).is_err());
        }
    }
}

fn special(kind: &str) -> Value {
    action(
        "special_day.create",
        json!({"kind":kind,"name":"纪念","day":day(1)}),
    )
}
#[test]
fn g4_special_defaults_and_undo() {
    let c = db();
    assert!(!valid(
        &c,
        one(
            "special_day.create",
            json!({"kind":"birthday","name":"错","day":"2026-02-29"})
        )
    ));
    let d = propose(
        &c,
        None,
        json!({"actions":[special("birthday"),special("anniversary"),special("countdown")]}),
    );
    let a = commit(&c, &d);
    let rows = days::list(&c).unwrap();
    assert_eq!(rows.len(), 3);
    for v in &rows {
        let t = &v.special_day;
        assert_eq!(
            json!(t.repeat),
            if json!(t.kind) == "countdown" {
                "none"
            } else {
                "yearly"
            }
        );
    }
    days::edit(
        &c,
        &rows[0].special_day.id,
        &days::EditSpecialDay {
            name: Some("修改".into()),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
    assert_eq!(days::list(&c).unwrap()[0].special_day.name, "修改");
}

#[test]
fn g5_settings_undo_per_key() {
    let c = db();
    for bad in [
        json!({"assistant_host":"device"}),
        json!({"hold_to_talk":"false"}),
        json!({"theme":"bad"}),
        json!({}),
    ] {
        assert!(!valid(&c, one("settings.update", bad)));
    }
    let patch = json!({"theme":"dark","accent":"amber","week_start":6,"late_reminder":false});
    let d = propose(&c, None, one("settings.update", patch.clone()));
    let a = commit(&c, &d);
    assert_eq!(preferences::get(&c).unwrap(), patch);
    for v in ["light", "dark"] {
        preferences::set(&c, json!({"theme":v}), Actor::User).unwrap();
    }
    assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
    assert_eq!(
        preferences::get(&c).unwrap(),
        json!({"theme":"dark","accent":"green","week_start":0,"late_reminder":true})
    );
    // 没有变化的不出卡片，只留真正要改的
    assert!(!valid(&c, one("settings.update", json!({"theme":"dark"}))));
    let d = propose(
        &c,
        None,
        one("settings.update", json!({"theme":"dark","accent":"blue"})),
    );
    assert_eq!(d.payload.items()[0].fields.len(), 1);
}

#[test]
fn g6_mixed_atomic_and_partial() {
    let c = db();
    let d = propose(
        &c,
        None,
        json!({"actions":[action("todo.create",json!({"title":"甲"})),special("birthday"),action("settings.update",json!({"theme":"dark"}))]}),
    );
    preferences::set(&c, json!({"theme":"system"}), Actor::User).unwrap();
    fixtures::observe_snapshots(&c);
    assert!(confirm(&c, &d.draft_id, &ids(&d)).is_err());
    assert_eq!(counts(&c), (0, 1, 0));
    assert!(days::list(&c).unwrap().is_empty());
    assert_eq!(fixtures::refreshes(&c), 0);
    let a = confirm(&c, &d.draft_id, &ids(&d)[..2]).unwrap();
    assert_eq!(fixtures::refreshes(&c), 1);
    assert_eq!(preferences::get(&c).unwrap()["theme"], "system");
    assert!(undo(&c, &a.commit_id).unwrap().kept.is_empty());
    preferences::set(&c, json!({"theme":"light"}), Actor::User).unwrap();
    let before = fixtures::refreshes(&c);
    let a = commit(&c, &d);
    assert_eq!(fixtures::refreshes(&c), before + 1);
    assert_eq!(
        json!(list_sessions(&c, 1).unwrap()[0].tags),
        json!([{"tone":"result","label":"待办 1"},{"tone":"result","label":"特殊日 1"},{"tone":"status","label":"改了设置"}])
    );
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    let logs = list_activity(&c, 20, Some(Actor::Ai)).unwrap();
    assert_eq!(logs.len(), 10);
    assert!(logs.iter().all(|l| l.detail["draft_id"] == d.draft_id));
    assert!(!json!(sync_repo::list(&c).unwrap())
        .to_string()
        .contains(&d.draft_id));
}

#[test]
fn g7_queries_and_results() {
    let c = db();
    let t = add(&c, "近", 0, None);
    for _ in 0..22 {
        add(&c, "很远", 25, None);
    }
    actions::run(
        &c,
        "special_day.create",
        special("birthday")["args"].clone(),
        Actor::Cli,
    )
    .unwrap();
    let mut r = refs(&c);
    let before = c.total_changes();
    for (name, bad) in [
        ("todo.search", json!({"q":""})),
        ("special_day.upcoming", json!({"bad":true})),
        ("stats.summary", json!({"scope":"bad"})),
        ("day.agenda", json!({"day":"错"})),
    ] {
        assert!(actions::query(&c, &mut r, name, bad).is_err());
    }
    let s = actions::query(&c, &mut r, "todo.search", json!({"q":"远"})).unwrap();
    assert_eq!((s.card.rows.len(), s.card.more), (20, 2));
    let model: Value = serde_json::from_str(&s.for_model).unwrap();
    assert_eq!(model["more"], 2);
    assert_eq!(model["rows"].as_array().unwrap().len(), 20);
    assert!(
        s.for_model.contains("s1") && s.for_model.contains('2') && !s.for_model.contains("tdo_")
    );
    for name in ["todo.update", "todo.complete"] {
        let mut args = json!({"target":"s1"});
        if name == "todo.update" {
            args["title"] = json!("改");
        }
        assert!(assistant_service::propose(&c, &r, one(name, args)).is_ok());
    }
    let a = actions::query(&c, &mut r, "day.agenda", json!({"day":day(0)})).unwrap();
    assert!(a.for_model.contains("t1") && !a.for_model.contains(&t.id));
    assert_eq!(a.card.rows[0].title, "近");
    let u = actions::query(&c, &mut r, "special_day.upcoming", json!({})).unwrap();
    assert_eq!(u.card.rows[0].title, "纪念");
    assert!(!u.for_model.contains("spd_"));
    let stats = actions::query(&c, &mut r, "stats.summary", json!({})).unwrap();
    assert_eq!(
        json!(stats.card.headline),
        json!({"value":"0","unit":"件已完成"})
    );
    assert!(stats.card.rows[..3].iter().all(|r| r.url.is_none()));
    assert_eq!(stats.card.rows[0].title, "按时");
    assert_eq!(stats.card.rows[0].text.as_deref(), Some("0 件"));
    assert_eq!(c.total_changes(), before);
    let m = start_turn(&c, None, "查", AssistantSource::Typed).unwrap();
    let reply = save_reply(&c, &m.message_id, "", None, vec![stats.card, s.card], None).unwrap();
    assert_eq!(
        json!(load_session(&c, &m.session_id).unwrap().messages[1].results),
        json!(reply.results)
    );
}

#[test]
fn g8_private_results() {
    let c = db();
    add(&c, "秘密", 0, None);
    actions::run(
        &c,
        "special_day.create",
        special("birthday")["args"].clone(),
        Actor::Cli,
    )
    .unwrap();
    let mut r = refs(&c);
    set_include_todos(&c, false).unwrap();
    for (name, args, title) in [
        ("todo.search", json!({"q":"秘密"}), "秘密"),
        ("day.agenda", json!({"day":day(0)}), "秘密"),
        ("special_day.upcoming", json!({}), "纪念"),
    ] {
        let q = actions::query(&c, &mut r, name, args).unwrap();
        assert!(!q.for_model.contains(title));
        assert_eq!(q.card.rows[0].title, title);
    }
}

#[test]
fn g9_routes() {
    let c = db();
    let t = add(&c, "体检", 0, None);
    let link = |name, args| {
        json!(
            validate_draft(&c, &todo_brief(&c).unwrap(), one(name, args))
                .unwrap()
                .payload()
        )
    };
    let l = link("open.page", json!({"page":"todo","target":"t1"}));
    assert_eq!(l["label"], "体检");
    assert_eq!(l["url"], format!("aiolist://todo/{}", t.id));
    for (a, url) in [
        (json!({"page":"settings","section":"sync"}), "settings/sync"),
        (
            json!({"page":"calendar","day":"2026-12-31"}),
            "calendar?day=2026-12-31",
        ),
        (
            json!({"page":"todo","q":"体检&"}),
            "todo?q=%E4%BD%93%E6%A3%80%26",
        ),
    ] {
        assert_eq!(link("open.page", a)["url"], format!("aiolist://{url}"));
    }
    assert_eq!(
        link(
            "open.new",
            json!({"type":"todo","title":"甲","schedule":{"start":{"day":"2026-12-31"}}})
        )["url"],
        "aiolist://new/todo?title=%E7%94%B2&due=2026-12-31"
    );
    assert_eq!(
        link(
            "open.new",
            json!({"type":"special_day","kind":"birthday","repeat":"yearly"})
        )["url"],
        "aiolist://new/special-day?kind=birthday&repeat=yearly"
    );
    for bad in [
        json!({"page":"stats","url":"x"}),
        json!({"page":"settings","section":"../"}),
        json!({"page":"calendar","scope":"week"}),
        json!({"page":"todo","target":t.id}),
    ] {
        assert!(!valid(&c, one("open.page", bad)));
    }
    assert!(!valid(
        &c,
        one("open.new", json!({"type":"todo","day":"bad"}))
    ));
}

#[test]
fn g10_blocked() {
    let c = db();
    for (name, path) in [
        ("model_key.manage", "settings/model"),
        ("sync_account.manage", "settings/sync"),
        ("data.clear", "todo"),
    ] {
        let before = c.total_changes();
        assert!(actions::run(&c, name, json!({}), Actor::Cli).is_err());
        assert_eq!(before, c.total_changes());
        assert!(!valid(&c, one(name, json!({"url":"x"}))));
        let d = propose(
            &c,
            None,
            json!({"actions":[action(name,json!({}))],"direct":true}),
        );
        let j = json!(d);
        assert_eq!(j["kind"], "blocked");
        assert_eq!(j["template"], "blocked");
        assert!(j["title"].is_string() && j["reason"].is_string());
        assert_eq!(j["url"], format!("aiolist://{path}"));
        assert!(confirm(&c, &d.draft_id, &[]).is_err());
        assert!(list_sessions(&c, 1).unwrap()[0].tags.is_empty());
    }
    assert_eq!(counts(&c), (0, 0, 0));
}

#[test]
fn g11_navigation() {
    let c = db();
    let go = action("open.page", json!({"page":"stats","scope":"month"}));
    assert!(!valid(&c, json!({"actions":[go,special("birthday")]})));
    let d = propose(&c, None, json!({"actions":[go]}));
    let j = json!(d);
    assert_eq!(j["label"], "统计 · 本月");
    assert!(j.get("detail").is_some());
    let p = assistant_service::propose(
        &c,
        &refs(&c),
        json!({"actions":[go],"say":"好","direct":true}),
    )
    .unwrap();
    assert_eq!(p.say.as_deref(), Some("好"));
    assert!(matches!(p.proposal,Proposal::Navigate{url,..} if url=="aiolist://stats?scope=month"));
}

#[test]
fn g12_fields() {
    let c = db();
    let t = add(&c, "原", 0, None);
    let d = propose(
        &c,
        None,
        json!({"actions":[
            action("todo.create",json!({"title":"甲","kind":"event","reminders":[0],"schedule":{"start":{"day":"2026-12-31"},"all_day":true}})),
            action("todo.update",json!({"target":"t1","title":"改","schedule":null})),
            special("birthday"),
            action("settings.update",json!({"accent":"blue"}))
        ]}),
    );
    let j = json!(d);
    assert_eq!(j["template"], "list");
    let i = &j["items"];
    assert_eq!(
        i[0]["url"],
        "aiolist://new/event?title=%E7%94%B2&start=2026-12-31&end=2026-12-31&all_day=1&color=%234C97D8&remind=0"
    );
    assert_eq!(i[0]["fields"][0]["before"], Value::Null);
    assert_eq!(i[1]["url"], format!("aiolist://todo/{}", t.id));
    assert_eq!(i[1]["fields"][0]["before"], "原");
    assert_eq!(i[1]["fields"][1]["before"], json!(t.schedule));
    assert_eq!(i[1]["fields"][1]["value"], json!(Schedule::default()));
    assert_eq!(i[2]["tag"], "生日");
    assert!(i[2]["url"].as_str().unwrap().contains("repeat=yearly"));
    assert!(i[2]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .any(|f| f["type"] == "color" && f["value"] == "#C08424" && f["text"] == "暖金"));
    let f = &i[3]["fields"][0];
    assert_eq!(f["type"], "color");
    assert_eq!(f["value"], "#2F7FD8");
    assert_eq!(f["before"], "#059669");
    assert_eq!(f["text"], "湖蓝");
    assert_eq!(i[3]["url"], "aiolist://settings/appearance");
    for item in i.as_array().unwrap() {
        assert_eq!(item.as_object().unwrap().len(), 9);
        assert!(item.get("args").is_none() && item.get("before").is_none());
    }
}

#[test]
fn g15_prefs() {
    let c = db();
    assert_eq!(preferences::get(&c).unwrap(), json!({}));
    for bad in [
        json!({"week_start":1}),
        json!({"theme":"dark","x":0}),
        json!({"hold_to_talk":"true"}),
        json!({"assistant_host":"bad"}),
        json!({"late_reminder":0}),
    ] {
        assert!(preferences::set(&c, bad, Actor::User).is_err());
    }
    let p = json!({"hold_to_talk":false,"assistant_host":"device"});
    assert_eq!(preferences::set(&c, p.clone(), Actor::User).unwrap(), p);
    assert_eq!(preferences::get(&c).unwrap(), p);
    settings_repo::set(&c, "pref.theme", "\"sepia\"").unwrap();
    assert_eq!(preferences::get(&c).unwrap(), p);
    assert!(sync_repo::list(&c).unwrap().is_empty());
}

#[test]
fn g6_audit_failure_rolls_back_special_and_settings() {
    for a in [
        special("birthday"),
        action("settings.update", json!({"theme":"dark"})),
    ] {
        let c = db();
        let d = propose(&c, None, json!({"actions":[a]}));
        fixtures::observe_snapshots(&c);
        fixtures::block_assistant_write(&c, true);
        assert!(matches!(
            confirm(&c, &d.draft_id, &ids(&d)),
            Err(CoreError::Storage(_))
        ));
        assert!(preferences::get(&c)
            .unwrap()
            .as_object()
            .unwrap()
            .is_empty());
        assert!(days::list(&c).unwrap().is_empty());
        assert_eq!(counts(&c), (0, 0, 0));
        assert_eq!(fixtures::refreshes(&c), 0);
        fixtures::unblock_assistant_write(&c);
        let id = commit(&c, &d);
        fixtures::block_assistant_write(&c, true);
        assert!(matches!(undo(&c, &id), Err(CoreError::Storage(_))));
        assert_eq!(fixtures::refreshes(&c), 1);
        fixtures::unblock_assistant_write(&c);
        assert!(undo(&c, &id).unwrap().kept.is_empty());
        assert_eq!(fixtures::refreshes(&c), 2);
    }
}

#[test]
fn g9_invalid_reference_errors_hide_ids() {
    let c = db();
    let t = add(&c, "体检", 0, None);
    let r = refs(&c);
    todo::set_deleted(&c, &t.id, true, Actor::User).unwrap();
    for page in ["todo", "days"] {
        let err = assistant_service::propose(
            &c,
            &r,
            one("open.page", json!({"page":page,"target":"t1"})),
        )
        .unwrap_err();
        assert!(!err.to_string().contains(&t.id));
    }
}

#[test]
fn g12_revision_roundtrip_with_query_code() {
    let c = db();
    let t = add(&c, "出发", 30, None);
    let mut r = refs(&c);
    let q = actions::query(&c, &mut r, "todo.search", json!({"q":"出发"})).unwrap();
    assert!(q.for_model.contains("s1"));
    let p = assistant_service::propose(
        &c,
        &r,
        json!({"actions":[
            action("todo.complete",json!({"target":"s1"})),
            special("countdown"),action("settings.update",json!({"accent":"graphite"}))
        ]}),
    )
    .unwrap();
    let Proposal::Card(card) = p.proposal else {
        panic!()
    };
    let turn = start_turn(&c, None, "完成", AssistantSource::Typed).unwrap();
    let d = save_reply(&c, &turn.message_id, "", Some(card), vec![], None)
        .unwrap()
        .draft
        .unwrap();
    let i = &d.payload.items()[0];
    assert_eq!(i.url, Some(format!("aiolist://todo/{}", t.id)));
    assert!(i.tag.is_none());
    let rev = prepare_revision(&c, &d.draft_id, &ids(&d), &r).unwrap();
    assert_eq!(rev.draft["actions"][0]["args"]["target"], "s1");
    assert_eq!(rev.draft["actions"][2]["args"]["accent"], "graphite");
    assert!(!rev.draft.to_string().contains(&t.id));
    assert!(assistant_service::propose(&c, &r, rev.draft).is_ok());
}

#[test]
fn s2_save_reply_limits_process_and_reads_legacy_messages() {
    let c = db();
    let user = start_turn(&c, None, "测试", AssistantSource::Typed).unwrap();
    let old = json!(user);
    assert!(old.get("process").is_none());
    let parsed: dashboard_domain::AssistantMessage = serde_json::from_value(old).unwrap();
    assert!(parsed.process.is_none());
    let process = serde_json::from_value(json!({
        "version": 9, "status":"completed", "elapsed_ms":5,
        "steps":[{"step_id":"s1","kind":"thinking","status":"running","elapsed_ms":3,"text":"想".repeat(8001)}]
    })).unwrap();
    let reply = save_reply(&c, &user.message_id, "回答", None, vec![], Some(process)).unwrap();
    let saved = reply.process.unwrap();
    assert_eq!(saved.version, 1);
    assert_eq!(saved.steps[0].text.as_ref().unwrap().chars().count(), 8000);
    assert!(saved.steps[0].truncated);
    assert_eq!(saved.steps[0].status, dashboard_domain::StepStatus::Done);
    let read = load_session(&c, &user.session_id).unwrap();
    assert_eq!(read.messages[1].process.as_ref(), Some(&saved));
}

#[path = "assistant_repeat_tests.rs"]
mod repeat;

#[path = "assistant_detail_tests.rs"]
mod detail;

#[test]
fn v19_fields_survive_v17_edit_replay_confirm_and_undo() {
    use dashboard_domain::TodoKind;
    let _today = crate::context_service::fixed_day("2026-12-29");
    let c = db();
    let id = add(&c, "原题", 0, None).id;
    // 模拟 V19 补读完成后的原始行。
    let mut row = todo_repo::get(&c, &id).unwrap().unwrap();
    row.kind = TodoKind::Event;
    row.color = Some("#123ABC".into());
    row.reminders = vec![0, 15, 1440];
    row.schedule = serde_json::from_value(json!({
        "start":{"day":day(0),"time":"10:00"}, "end":{"day":day(0),"time":"11:00"}
    }))
    .unwrap();
    todo_repo::save(&c, &row).unwrap();
    let fields = ["kind", "color", "reminders"];
    let clock = sync_repo::max_hlc(&c).unwrap().unwrap();
    for field in fields {
        sync_repo::set_clock(&c, &id, field, &clock).unwrap();
    }
    let check = || {
        let current = todo_repo::get(&c, &id).unwrap().unwrap();
        let clocks = sync_repo::field_clocks(&c, &id, &fields).unwrap();
        assert_eq!(current.kind, row.kind);
        assert_eq!(current.color, row.color);
        assert_eq!(current.reminders, row.reminders);
        for field in fields {
            assert_eq!(clocks[field], clock);
        }
        current
    };
    rename(&c, &id, "本地编辑");
    assert_eq!(check().title, "本地编辑");
    let mut op = sync_repo::list(&c).unwrap().pop().unwrap();
    op.op_id = "op_other".into();
    op.device_id = "dev_other".into();
    op.hlc = sync_merge::next_hlc(0, Some(&op.hlc), &op.device_id).unwrap();
    op.patch = json!({"notes":"远端备注"});
    assert_eq!(sync_merge::apply_remote_ops(&c, &[op]).unwrap(), 1);
    assert_eq!(check().notes, "远端备注");

    let d = propose(
        &c,
        None,
        one(
            "todo.update",
            json!({
                "target":"t1","location":"教室","notes":"助手备注"
            }),
        ),
    );
    let commit_id = commit(&c, &d);
    let edited = check();
    assert_eq!(edited.notes, "助手备注");
    assert_eq!(edited.schedule, row.schedule);
    assert!(undo(&c, &commit_id).unwrap().kept.is_empty());
    let restored = check();
    assert_eq!(restored.notes, "远端备注");
    assert_eq!(restored.schedule, row.schedule);
    for op in sync_repo::list(&c).unwrap().into_iter().skip(1) {
        assert!(fields.iter().all(|key| op.patch.get(key).is_none()));
    }

    // 只设一个提醒，不得把原来的多个提醒截断后再还原。
    let moved = json!({"start":{"day":day(1),"time":"10:00"},"end":{"day":day(1),"time":"11:00"}});
    let d = propose(
        &c,
        None,
        one(
            "todo.update",
            json!({"target":"t1","schedule":moved,"reminders":[30]}),
        ),
    );
    let commit_id = commit(&c, &d);
    let edited = todo::get_todo(&c, &id).unwrap();
    assert_eq!(edited.reminders, [30]);
    assert_eq!(
        edited.schedule,
        serde_json::from_value::<Schedule>(moved).unwrap()
    );
    assert!(undo(&c, &commit_id).unwrap().kept.is_empty());
    let restored = todo::get_todo(&c, &id).unwrap();
    assert_eq!(restored.schedule, row.schedule);
    assert_eq!(restored.reminders, row.reminders);
    assert_eq!(restored.color, row.color);
    for op in sync_repo::list(&c).unwrap() {
        if op.patch.get("schedule").is_some() {
            assert!(op.patch.get("kind").is_some());
        }
    }
}

#[test]
fn t44_alarm_card_create_update_undo_and_reminder_title() {
    let c = db();
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"提醒","schedule":{"end":{"day":day(0),"time":"15:00"}},"reminders":[0,30],"remind_alarm":true}),
        ),
    );
    let text = &d.payload.items()[0]
        .fields
        .iter()
        .find(|v| v.key == "remind_alarm")
        .unwrap()
        .text;
    assert!(
        !text.contains("14:30 闹钟提醒")
            && text.contains("15:00 闹钟提醒")
            && !text.contains("系统日历")
            && !text.contains("响铃")
    );
    // 待办由 AIOlist 自己响，日程才要靠系统日历。
    let event = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"日程","kind":"event","schedule":{"start":{"day":day(0),"time":"15:00"}},"reminders":[0],"remind_alarm":true}),
        ),
    );
    assert!(event.payload.items()[0]
        .fields
        .iter()
        .any(|v| v.key == "remind_alarm"
            && v.text
                .contains("连接系统日历后才按闹钟方式提醒，现在只弹通知")));
    commit(&c, &d);
    assert!(created(&c)[0].remind_alarm);
    let d = propose(
        &c,
        None,
        one("todo.update", json!({"target":"t1","remind_alarm":false})),
    );
    let id = commit(&c, &d);
    assert!(!created(&c)[0].remind_alarm);
    assert!(undo(&c, &id).unwrap().kept.is_empty());
    assert!(created(&c)[0].remind_alarm);
    preferences::set(&c, json!({"reminder_show_title":false}), Actor::User).unwrap();
    let prior = preferences::get(&c).unwrap()["reminder_show_title"]
        .as_bool()
        .unwrap();
    let d = propose(
        &c,
        None,
        one("settings.update", json!({"reminder_show_title":!prior})),
    );
    let id = commit(&c, &d);
    assert_ne!(
        preferences::get(&c).unwrap()["reminder_show_title"]
            .as_bool()
            .unwrap(),
        prior
    );
    undo(&c, &id).unwrap();
    assert_eq!(
        preferences::get(&c).unwrap()["reminder_show_title"]
            .as_bool()
            .unwrap(),
        prior
    );
}
