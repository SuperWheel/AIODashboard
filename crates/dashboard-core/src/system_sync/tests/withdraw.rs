use super::*;
use crate::{reminder_plan, sync_merge, todo_service as todos};
use dashboard_domain::{Actor, TodoKind};
use dashboard_storage::sync_repo;
use serde_json::{json, Value};

fn todo(c: &Connection, title: &str) -> Key {
    Key::todo(
        todos::create(
            c,
            &todos::CreateTodoInput {
                title: title.into(),
                schedule: Schedule::due_on("2027-01-02"),
                // 模拟旧版写出过的准时提醒，不能依赖新建待办的默认值。
                reminders: Some(Some(vec![0])),
                ..Default::default()
            },
            Actor::User,
        )
        .unwrap()
        .id,
    )
}
fn convert(c: &Connection, k: &Key, kind: TodoKind) {
    todos::edit(
        c,
        &k.id,
        &todos::EditTodo {
            kind: Some(kind),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
}

#[test]
fn t10_t11_t12_todos_stay_local_and_kind_changes_sync() {
    let (a, p) = (Local::new(0), Phone::new());
    let c = &a.db;
    let e = real(c, &p);
    let k = todo(c, "待办");
    let preview = e.preview(None).unwrap();
    assert!(preview.write.is_empty() && preview.skipped.is_empty());
    e.confirm(preview, &[]).unwrap();
    let other = todo(c, "要完成");
    todos::move_todo(c, &other.id, Some("2027-01-03"), Actor::User).unwrap();
    todos::set_done(c, &other.id, true, None, Actor::User).unwrap();
    let b = Local::new(0);
    todo(&b.db, "其他设备");
    sync_merge::apply_remote_ops(c, &sync_repo::list(&b.db).unwrap()).unwrap();
    assert!(db::jobs(c).unwrap().is_empty());
    db::enqueue(c, &k).unwrap();
    run(&e);
    assert_eq!(p.writes(), 0);
    convert(c, &k, TodoKind::Event);
    run(&e);
    assert_eq!(p.state().events.len(), 1);
    convert(c, &k, TodoKind::Todo);
    db::clear_queue(c).unwrap();
    let enqueues = || {
        crate::list_activity(c, 100, None)
            .unwrap()
            .iter()
            .filter(|a| a.action == "calendar.enqueue")
            .count()
    };
    let before = enqueues();
    e.compare().unwrap();
    assert!(db::queued(c, &k).unwrap());
    e.compare().unwrap();
    assert_eq!(enqueues(), before + 1);
    run(&e);
    assert_eq!(p.state().deletes, 1);
    assert!(a.links().is_empty());
}

// 用 V20 的基准模拟升级，避免经过新版写出入口。
fn legacy(a: &Local, p: &Phone) -> (Key, String) {
    let c = &a.db;
    let k = todo(c, "原待办");
    let content = LocalItems.get(c, &k).unwrap().unwrap().content;
    let mut event = saved(write(&content));
    let link = dashboard_domain::new_id("scl");
    event.marker = Some(format!("aiolist://system/{link}?item={}", k.id));
    let id = p.state().push(event);
    let actual = p.event(&id);
    let baseline = json!({"source":content,"logical":content,"actual":actual,"managed":["0"],"done":false,"completed":[],"exceptions":{},"zone":"Asia/Shanghai","readonly":false});
    db::insert(
        c,
        &db::Record {
            id: link,
            key: k.clone(),
            origin: "aiolist".into(),
            calendar_id: "5".into(),
            calendar_key: calendar_identity("local", "a", "日历").unwrap(),
            event_id: Some(id.clone()),
            baseline: Some(baseline.to_string()),
            recent: None,
            state: "linked".into(),
            note: None,
            updated_at: now(),
        },
    )
    .unwrap();
    (k, id)
}
fn token(v: &Value) -> String {
    v["token"].as_str().unwrap().into()
}

#[test]
fn t13_legacy_is_frozen_even_when_completed_and_never_trashes_todo() {
    let (a, p) = (Local::new(0), Phone::new());
    let e = real(&a.db, &p);
    let (k, id) = legacy(&a, &p);
    let (other, _) = legacy(&a, &p);
    enable(&e);
    let original = p.event(&id);
    todos::set_done(&a.db, &k.id, true, None, Actor::User).unwrap();
    run(&e);
    assert_eq!(p.event(&id), original);
    p.state().row(&id).title = "手机".into();
    for _ in 0..10 {
        e.compare().unwrap();
        run(&e);
    }
    assert_eq!(p.writes(), 0);
    assert_eq!(todos::get_todo(&a.db, &k.id).unwrap().title, "原待办");
    p.state().events.remove(&id);
    e.compare().unwrap();
    assert!(db::by_item(&a.db, &k).unwrap().is_none());
    assert!(!LocalItems.get(&a.db, &k).unwrap().unwrap().deleted);
    convert(&a.db, &other, TodoKind::Event);
    run(&e);
    assert_eq!(p.state().updates, 1);
    assert_eq!(
        Session::default().perform(&e, Request::Status).unwrap()["withdraw"],
        0
    );
}
#[test]
fn t14_t16_withdraw_off_includes_lost_links_and_returns_reminders() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let c = &a.db;
    let e = real(c, &p);
    let (k, _) = legacy(&a, &p);
    let (lost, _) = legacy(&a, &p);
    db::unlink(c, &db::by_item(c, &lost).unwrap().unwrap().id).unwrap();
    let witness = p.state().put(&sample());
    let original = p.event(&witness);
    let count = || {
        reminder_plan::current_plan_with_calendar(c, e.now.naive_utc(), &p)
            .unwrap()
            .items
            .len()
    };
    assert_eq!(s.perform(&e, Request::Status).unwrap()["withdraw"], 1);
    assert_eq!(p.state().calls, 0);
    assert!(verified_reminders(c, &p).unwrap().contains(&k));
    let n = count();
    p.state().view_only = true;
    p.state().grants = true;
    let list = s.perform(&e, Request::WithdrawPreview).unwrap();
    assert_eq!(p.state().asked, 1);
    assert_eq!(list["items"].as_array().unwrap().len(), 2);
    assert_eq!(p.writes(), 0);
    let result = s.perform(&e, Request::Withdraw(token(&list))).unwrap();
    assert_eq!(result["removed"], 2);
    assert_eq!(result["failed"], 0);
    assert_eq!(result["status"]["withdraw"], 0);
    assert_eq!(p.event(&witness), original);
    assert_eq!(p.state().deletes, 2);
    assert!(s.perform(&e, Request::Withdraw(token(&list))).is_err());
    assert_eq!(count(), n + 1);
    assert!(!verified_reminders(c, &p).unwrap().contains(&k));
    for key in [k, lost] {
        assert!(!LocalItems.get(c, &key).unwrap().unwrap().deleted);
    }
}
#[test]
fn t15_rechecks_each_marker_guests_and_writability() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = real(&a.db, &p);
    for _ in 0..4 {
        legacy(&a, &p);
    }
    let list = s.perform(&e, Request::WithdrawPreview).unwrap();
    p.state().row("1").marker = None;
    p.state().row("2").has_guests = true;
    let result = s.perform(&e, Request::Withdraw(token(&list))).unwrap();
    assert_eq!(result["removed"], 2);
    assert_eq!(result["failed"], 2);
    let kept = s.perform(&e, Request::WithdrawPreview).unwrap();
    assert!(kept["token"].is_null());
    for reason in ["identity", "calendar_guests"] {
        assert!(kept["kept"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["reason"] == reason));
    }
    legacy(&a, &p);
    let list = s.perform(&e, Request::WithdrawPreview).unwrap();
    p.state().cal.writable = false;
    assert_eq!(
        s.perform(&e, Request::Withdraw(token(&list))).unwrap()["failed"],
        1
    );
    assert!(s.perform(&e, Request::WithdrawPreview).unwrap()["kept"]
        .to_string()
        .contains("calendar_readonly"));
    assert_eq!(p.state().deletes, 2);
}
#[test]
fn legacy_clear_and_local_deletion_still_remove_written() {
    let (a, p) = (Local::new(0), Phone::new());
    let e = real(&a.db, &p);
    let (k, _) = legacy(&a, &p);
    legacy(&a, &p);
    enable(&e);
    run(&e);
    assert_eq!(p.writes(), 0);
    todos::set_deleted(&a.db, &k.id, true, Actor::User).unwrap();
    run(&e);
    assert_eq!(p.state().deletes, 1);
    e.disable(Close::Clear).unwrap();
    assert_eq!(p.state().deletes, 2);
}
#[test]
fn t36_assistant_blocks_todo_export() {
    use crate::{actions, assistant_service as svc};
    use std::sync::Arc;
    let export = crate::connectors::registry()
        .into_iter()
        .flat_map(|r| r.tools)
        .find(|t| t.name == "system_calendar.export")
        .unwrap();
    assert_eq!(export.title, "把日程或特殊日写进系统日历");
    let (a, p) = (Local::new(0), Arc::new(Phone::new()));
    let c = &a.db;
    todos::create(
        c,
        &todos::CreateTodoInput {
            title: "待办".into(),
            schedule: Schedule::due_on(&crate::context_service::local_today()),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    actions::calendar::TEST_PHONE.with_borrow_mut(|v| *v = Some(p.clone()));
    let refs = actions::new_refs(&svc::todo_brief(c).unwrap());
    for enabled in [false, true] {
        if enabled {
            enable(&real(c, &p));
        }
        let args =
            json!({"actions":[{"action":"system_calendar.export","args":{"targets":["t1"]}}]});
        let svc::Proposal::Card(d) = svc::propose(c, &refs, args).unwrap().proposal else {
            panic!()
        };
        assert_eq!(
            json!(d.payload())["reason"],
            "待办不写进系统日历，只有日程和特殊日会写。"
        );
    }
    actions::calendar::TEST_PHONE.with_borrow_mut(|v| *v = None);
}

#[test]
fn t41_dingtalk_withdraw_and_disable_never_remove() {
    for mode in ["keep", "clear"] {
        let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
        let e = real(&a.db, &p);
        enable(&e);
        let (_, id) = legacy(&a, &p);
        let (lost, _) = legacy(&a, &p);
        db::unlink(&a.db, &db::by_item(&a.db, &lost).unwrap().unwrap().id).unwrap();
        let old = s.perform(&e, Request::WithdrawPreview).unwrap();
        if mode == "clear" {
            p.state().cal.name = "工作钉钉".into();
        } else {
            p.state().cal.dingtalk = true;
        }
        let v = s.perform(&e, Request::WithdrawPreview).unwrap();
        let kept = v["kept"].as_array().unwrap();
        assert_eq!(kept.len(), 2);
        assert!(kept.iter().all(|row| row["reason"] == "calendar_dingtalk"));
        assert!(v["token"].is_null());
        assert_eq!(
            s.perform(&e, Request::Withdraw(token(&old))).unwrap()["removed"],
            0
        );
        assert_eq!(
            s.perform(&e, Request::Disable(mode.into())).unwrap()["state"],
            "off"
        );
        assert_eq!(p.state().deletes, 0);
        assert_eq!(p.writes(), 0);
        assert!(p.state().events.contains_key(&id));
    }
}
