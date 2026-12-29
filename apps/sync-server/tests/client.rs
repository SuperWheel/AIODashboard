mod common;

use common::Server;
use dashboard_core::{blob_store, sync_service::*, todo_service::*, CoreError};
use dashboard_domain::{Actor, Schedule, TodoStatus};
use dashboard_storage::{open_in_dir, sync_repo};
use tempfile::tempdir;

#[test]
fn two_clients_merge_offline_edits_and_resume_after_outage() {
    let mut server = Server::new();
    let left = tempdir().unwrap();
    let right = tempdir().unwrap();
    let a = open_in_dir(left.path()).unwrap();
    let b = open_in_dir(right.path()).unwrap();
    for db in [&a, &b] {
        config_set(db, &server.base, "fixture-a", Actor::Cli).unwrap();
    }
    let sync_a = || run_once(&a, left.path()).unwrap();
    let sync_b = || run_once(&b, right.path()).unwrap();
    let todo = create(
        &a,
        &CreateTodoInput {
            title: "first".into(),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    let id = &todo.id;
    assert_eq!(status(&a).unwrap().pending_count, 1);
    assert_eq!(sync_a().pending_count, 0);
    assert_eq!(sync_b().cursor, 1);
    assert_eq!(get_todo(&b, id).unwrap(), todo);
    edit(
        &a,
        id,
        &EditTodo {
            title: Some("title".into()),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    edit(
        &b,
        id,
        &EditTodo {
            notes: Some(Some("note".into())),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    sync_a();
    sync_b();
    sync_a();
    let merged = get_todo(&a, id).unwrap();
    assert_eq!(merged, get_todo(&b, id).unwrap());
    assert_eq!(merged.title, "title");
    assert_eq!(merged.notes, "note");
    set_done(&a, id, true, None, Actor::User).unwrap();
    move_todo(&b, id, Some("2027-01-02"), Actor::User).unwrap();
    sync_b();
    sync_a();
    sync_b();
    let done = get_todo(&a, id).unwrap();
    assert_eq!(done, get_todo(&b, id).unwrap());
    assert_eq!(done.status, TodoStatus::Done);
    assert_eq!(done.schedule, Schedule::on("2027-01-02"));

    server.stop();
    let edited = edit(
        &a,
        id,
        &EditTodo {
            notes: Some(Some("offline".into())),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    let before = sync_repo::list(&a).unwrap();
    assert!(matches!(
        run_once(&a, left.path()),
        Err(CoreError::Unavailable(_))
    ));
    assert_eq!(get_todo(&a, id).unwrap(), edited);
    assert_eq!(before, sync_repo::list(&a).unwrap());
    let failed = status(&a).unwrap();
    assert_eq!((failed.cursor, failed.pending_count), (5, 1));
    assert!(failed.last_error.is_some());
    server.restart();
    let resumed = sync_a();
    assert!(resumed.last_error.is_none());
    assert!(resumed.last_success_at.is_some());
    assert_eq!(sync_b().cursor, 6);
    assert_eq!(get_todo(&b, id).unwrap(), edited);
    sync_a();
    sync_b();
    assert_eq!(sync_repo::list(&a).unwrap().len(), 6);
    assert_eq!(sync_repo::list(&b).unwrap().len(), 6);
}

#[test]
fn missing_image_retries_after_ack_without_replaying_ops() {
    let s = Server::new();
    let left = tempdir().unwrap();
    let right = tempdir().unwrap();
    let a = open_in_dir(left.path()).unwrap();
    let b = open_in_dir(right.path()).unwrap();
    for db in [&a, &b] {
        config_set(db, &s.base, "fixture-a", Actor::Cli).unwrap();
    }
    let todo = create(
        &a,
        &CreateTodoInput {
            title: "image".into(),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    let gif =
        b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
    let path = left.path().join("fixture.gif");
    std::fs::write(&path, gif).unwrap();
    let attachment = attach_image(&a, &todo.id, left.path(), &path, None, Actor::User).unwrap();
    let hash = attachment.meta.blob_sha256.as_ref().unwrap();
    let local = left.path().join("blobs").join(&hash[..2]).join(hash);
    std::fs::rename(&local, left.path().join("hold")).unwrap();
    for (db, dir) in [(&a, &left), (&b, &right)] {
        assert!(matches!(
            run_once(db, dir.path()),
            Err(CoreError::Unavailable(_))
        ));
        let failed = status(db).unwrap();
        assert_eq!((failed.pending_count, failed.cursor), (0, 2));
        assert!(failed.last_success_at.is_none());
    }
    std::fs::rename(left.path().join("hold"), &local).unwrap();
    run_once(&a, left.path()).unwrap();
    run_once(&b, right.path()).unwrap();
    assert_eq!(blob_store::read(right.path(), hash).unwrap(), gif);
    assert_eq!(show(&b, &todo.id).unwrap().attachments, vec![attachment]);
    run_once(&b, right.path()).unwrap();
    assert_eq!(sync_repo::list(&b).unwrap().len(), 2);
}

#[test]
fn protocol_mismatch_writes_nothing_and_health_is_anonymous() {
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let dir = tempdir().unwrap();
    let c = open_in_dir(dir.path()).unwrap();
    config_set(
        &c,
        &format!("http://{}", listener.local_addr().unwrap()),
        "fixture-a",
        Actor::Cli,
    )
    .unwrap();
    create(
        &c,
        &CreateTodoInput {
            title: "pending".into(),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    let before = c.total_changes();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        for line in BufReader::new(&stream).lines() {
            let line = line.unwrap();
            if line.is_empty() {
                break;
            }
            assert!(!line.to_lowercase().starts_with("authorization:"));
        }
        let body = r#"{"version":"future","protocol":"sync.protocol/v2"}"#;
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
    });
    let err = run_once(&c, dir.path()).unwrap_err();
    assert!(matches!(err, CoreError::Unavailable(_)));
    assert!(err.to_string().contains("协议不兼容"));
    assert_eq!(before, c.total_changes());
    server.join().unwrap();
}

#[test]
fn validates_urls_masks_tokens_and_resets_space_progress() {
    let dir = tempdir().unwrap();
    let c = open_in_dir(dir.path()).unwrap();
    for url in [
        "http://example.com",
        "http://localhost.example.com",
        "http://127.1",
        "ftp://localhost",
        "https://user:pass@example.com",
        "https://example.com/?token=x",
        "https://example.com/#fragment",
    ] {
        assert!(config_set(&c, url, "fixture-a", Actor::Cli).is_err());
    }
    assert!(!config_get(&c).unwrap().token_set);
    for url in [
        "https://sync.example.com",
        "http://localhost:8787",
        "http://[::1]:8787",
    ] {
        config_set(&c, url, "fixture-a", Actor::Cli).unwrap();
        assert_eq!(config_get(&c).unwrap().url.as_deref(), Some(url));
    }
    let s = Server::new();
    config_set(&c, &s.base, "fixture-a", Actor::Cli).unwrap();
    create(
        &c,
        &CreateTodoInput {
            title: "local".into(),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    run_once(&c, dir.path()).unwrap();
    config_set(&c, &s.base, "fixture-a", Actor::Cli).unwrap();
    assert_eq!(status(&c).unwrap().cursor, 1);
    config_set(&c, &s.base, "fixture-b", Actor::Cli).unwrap();
    assert_eq!(status(&c).unwrap().cursor, 0);
    assert_eq!(status(&c).unwrap().pending_count, 1);
    let log = dashboard_core::list_activity(&c, 50, None).unwrap();
    assert!(
        !serde_json::to_string(&(config_get(&c).unwrap(), status(&c).unwrap(), log))
            .unwrap()
            .contains("fixture-")
    );
}

#[test]
fn multiple_upload_batches_and_pages_advance_past_unknown_entities() {
    let s = Server::new();
    let a_dir = tempdir().unwrap();
    let b_dir = tempdir().unwrap();
    let a = open_in_dir(a_dir.path()).unwrap();
    let b = open_in_dir(b_dir.path()).unwrap();
    for db in [&a, &b] {
        config_set(db, &s.base, "fixture-a", Actor::Cli).unwrap();
    }
    let inputs: Vec<_> = (0..68)
        .map(|n| CreateTodoInput {
            title: format!("item {n}"),
            ..Default::default()
        })
        .collect();
    let todos = create_batch(&a, &inputs, Actor::Cli).unwrap();
    let mut future = sync_repo::list(&a).unwrap().remove(0);
    future.op_id = "future".into();
    future.entity_type = "future".into();
    let bytes =
        serde_json::to_vec(&dashboard_protocol::sync::UploadRequest { ops: vec![future] }).unwrap();
    ureq::post(&format!("{}/v1/ops", s.base))
        .set("Authorization", "Bearer fixture-a")
        .send_bytes(&bytes)
        .unwrap();
    assert_eq!(run_once(&a, a_dir.path()).unwrap().cursor, 69);
    assert!(sync_repo::list(&a)
        .unwrap()
        .iter()
        .all(|op| op.server_seq.is_some()));
    assert_eq!(run_once(&b, b_dir.path()).unwrap().cursor, 69);
    for t in todos {
        assert_eq!(get_todo(&b, &t.id).unwrap(), t);
    }
    assert_eq!(sync_repo::list(&b).unwrap().len(), 68);
    let before = dashboard_core::list_activity(&b, 100, None).unwrap().len();
    run_once(&b, b_dir.path()).unwrap();
    assert_eq!(
        dashboard_core::list_activity(&b, 100, None).unwrap().len(),
        before
    );
}

const PLAN_DAY: &str = "2030-04-18";

fn planned(title: &str) -> CreateTodoInput {
    CreateTodoInput {
        title: title.into(),
        schedule: Schedule::on(PLAN_DAY),
        ..Default::default()
    }
}

fn child(title: &str, parent_id: &str) -> CreateTodoInput {
    CreateTodoInput {
        title: title.into(),
        parent_id: Some(parent_id.into()),
        ..Default::default()
    }
}

// 每个用例各用两库一服。A、B 离线改完再同步，最后 A 拉取 B 上传的变更。
macro_rules! two_clients {
    ($a:ident, $b:ident, $sync_agenda:ident) => {
        let server = Server::new();
        let left = tempdir().unwrap();
        let right = tempdir().unwrap();
        let $a = open_in_dir(left.path()).unwrap();
        let $b = open_in_dir(right.path()).unwrap();
        for db in [&$a, &$b] {
            config_set(db, &server.base, "fixture-a", Actor::Cli).unwrap();
        }
        let $sync_agenda = |day: &str| {
            run_once(&$a, left.path()).unwrap();
            let b_status = run_once(&$b, right.path()).unwrap();
            let a_status = run_once(&$a, left.path()).unwrap();
            assert_eq!((a_status.pending_count, b_status.pending_count), (0, 0));
            assert_eq!(a_status.cursor, b_status.cursor);
            let a_day = day_agenda(&$a, day).unwrap();
            let b_day = day_agenda(&$b, day).unwrap();
            assert_eq!(
                serde_json::to_value(&a_day).unwrap(),
                serde_json::to_value(&b_day).unwrap()
            );
            a_day
        };
    };
}

#[test]
fn timed_and_inherited_children_sync_full_agenda() {
    two_clients!(a, b, sync_agenda);
    let mut input = planned("parent");
    input.schedule = schedule(None, Some("17:00"));
    let parent = create(&a, &input, Actor::User).unwrap();
    let mut timed = child("timed", &parent.id);
    timed.schedule = schedule(Some("09:30"), None);
    let timed = create(&a, &timed, Actor::User).unwrap();
    let follower = create(&a, &child("follow", &parent.id), Actor::User).unwrap();

    let day = sync_agenda(PLAN_DAY);
    assert_eq!((day.done_count, day.total_count), (0, 1));
    assert_eq!(day.planned.len(), 1);
    let root = &day.planned[0];
    assert_eq!(root.todo.id, parent.id);
    assert_eq!(root.todo.schedule, input.schedule);
    assert_eq!((root.child_done_count, root.child_total_count), (0, 2));
    assert_eq!(root.children.len(), 2);
    let own = root
        .children
        .iter()
        .find(|c| c.todo.id == timed.id)
        .unwrap();
    assert_eq!(own.todo.schedule, schedule(Some("09:30"), None));
    assert_eq!(own.effective, own.todo.schedule);
    assert_eq!(own.effective_from, "self");
    let follow = root
        .children
        .iter()
        .find(|c| c.todo.id == follower.id)
        .unwrap();
    assert_eq!(follow.todo.schedule, Schedule::default());
    assert_eq!(follow.effective_from, "parent");
    assert_eq!(follow.effective, input.schedule);
}

#[test]
fn concurrent_parent_completion_keeps_new_child_open() {
    two_clients!(a, b, sync_agenda);
    let parent = create(&a, &planned("parent"), Actor::User).unwrap();
    let existing = create(&a, &child("existing", &parent.id), Actor::User).unwrap();
    sync_agenda(PLAN_DAY);

    set_done(&a, &parent.id, true, None, Actor::User).unwrap();
    let added = create(&b, &child("new", &parent.id), Actor::User).unwrap();
    let day = sync_agenda(PLAN_DAY);
    assert_eq!((day.done_count, day.total_count), (1, 1));
    let root = &day.planned[0];
    assert_eq!(root.todo.id, parent.id);
    assert_eq!(root.todo.status, TodoStatus::Done);
    assert!(root.todo.completed_at.is_some());
    assert_eq!((root.child_done_count, root.child_total_count), (1, 2));
    assert_eq!(root.children.len(), 2);
    let open = &root.children[0].todo;
    assert_eq!(open.id, added.id);
    assert_eq!(open.status, TodoStatus::Open);
    let done = &root.children[1].todo;
    assert_eq!(done.id, existing.id);
    assert_eq!(done.status, TodoStatus::Done);
    assert_eq!(done.completed_at, root.todo.completed_at);
}

#[test]
fn concurrent_parent_and_child_moves_clamp_only_the_displayed_day() {
    two_clients!(a, b, sync_agenda);
    let parent = create(&a, &planned("parent"), Actor::User).unwrap();
    // 初始跟随父任务，A 提前父任务时不会同时写子任务的日期。
    let sub = create(&a, &child("follow", &parent.id), Actor::User).unwrap();
    sync_agenda(PLAN_DAY);

    let earlier = "2030-04-15";
    move_todo(&a, &parent.id, Some(earlier), Actor::User).unwrap();
    move_todo(&b, &sub.id, Some(PLAN_DAY), Actor::User).unwrap();
    let day = sync_agenda(earlier);
    let root = &day.planned[0];
    assert_eq!(root.todo.id, parent.id);
    assert_eq!(root.todo.schedule, Schedule::on(earlier));
    assert_eq!(root.children.len(), 1);
    let displayed = &root.children[0].todo;
    assert_eq!(displayed.id, sub.id);
    assert_eq!(displayed.schedule, Schedule::on(PLAN_DAY));
    assert_eq!(root.children[0].effective, Schedule::on(earlier));
    for db in [&a, &b] {
        assert_eq!(
            get_todo(db, &sub.id).unwrap().schedule,
            Schedule::on(PLAN_DAY)
        );
    }
}

#[test]
fn concurrent_mutual_parent_links_show_both_at_top_level() {
    two_clients!(a, b, sync_agenda);
    let x = create(&a, &planned("X"), Actor::User).unwrap();
    let y = create(&a, &planned("Y"), Actor::User).unwrap();
    sync_agenda(PLAN_DAY);

    set_parent(&a, &x.id, Some(&y.id), Actor::User).unwrap();
    set_parent(&b, &y.id, Some(&x.id), Actor::User).unwrap();
    let day = sync_agenda(PLAN_DAY);
    assert_eq!(day.total_count, 2);
    assert_eq!(day.planned.len(), 2);
    for (id, parent) in [(&x.id, &y.id), (&y.id, &x.id)] {
        let root = day.planned.iter().find(|v| &v.todo.id == id).unwrap();
        assert!(root.children.is_empty());
        assert_eq!(root.todo.parent_id.as_ref(), Some(parent));
    }
}

#[test]
fn parent_restore_reveals_child_renamed_during_deletion() {
    two_clients!(a, b, sync_agenda);
    let parent = create(&a, &planned("parent"), Actor::User).unwrap();
    let sub = create(&a, &child("old", &parent.id), Actor::User).unwrap();
    sync_agenda(PLAN_DAY);

    set_deleted(&a, &parent.id, true, Actor::User).unwrap();
    edit(
        &b,
        &sub.id,
        &EditTodo {
            title: Some("renamed".into()),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    let hidden = sync_agenda(PLAN_DAY);
    assert_eq!(hidden.total_count, 0);
    assert!(hidden.planned.is_empty() && hidden.carried.is_empty());
    assert!(hidden.completed_earlier.is_empty() && hidden.child_due.is_empty());
    for db in [&a, &b] {
        for id in [&parent.id, &sub.id] {
            assert!(matches!(get_todo(db, id), Err(CoreError::NotFound(_))));
        }
    }

    set_deleted(&a, &parent.id, false, Actor::User).unwrap();
    let restored = sync_agenda(PLAN_DAY);
    assert_eq!(restored.planned.len(), 1);
    let root = &restored.planned[0];
    assert_eq!(root.todo.id, parent.id);
    assert_eq!(root.children.len(), 1);
    assert_eq!(root.children[0].todo.id, sub.id);
    assert_eq!(root.children[0].todo.title, "renamed");
}

#[test]
fn concurrent_title_and_time_edits_preserve_both_fields() {
    two_clients!(a, b, sync_agenda);
    let mut input = planned("original");
    input.schedule = schedule(Some("08:00"), None);
    let todo = create(&a, &input, Actor::User).unwrap();
    sync_agenda(PLAN_DAY);

    edit(
        &a,
        &todo.id,
        &EditTodo {
            title: Some("renamed".into()),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    let time = schedule(None, Some("11:30"));
    edit(
        &b,
        &todo.id,
        &EditTodo {
            schedule: Some(Some(time.clone())),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    let day = sync_agenda(PLAN_DAY);
    assert_eq!(day.planned.len(), 1);
    let merged = &day.planned[0].todo;
    assert_eq!(merged.id, todo.id);
    assert_eq!(merged.title, "renamed");
    assert_eq!(merged.schedule, time);
}

fn schedule(start: Option<&str>, end: Option<&str>) -> Schedule {
    let point = |time: &str| serde_json::json!({"day":PLAN_DAY,"time":time});
    serde_json::from_value(serde_json::json!({"start":start.map(point),"end":end.map(point)}))
        .unwrap()
}

#[test]
fn h7_tagged_interval_and_concurrent_completion_converge() {
    use dashboard_core::tag_service;
    two_clients!(a, b, sync_agenda);
    let tag = tag_service::create(&a, "工作", "#00AAff", Actor::Cli).unwrap();
    let mut input = planned("meeting");
    input.schedule = schedule(Some("11:00"), Some("12:00"));
    input.tag_id = Some(tag.id.clone());
    let t = create(&a, &input, Actor::Cli).unwrap();
    sync_agenda(PLAN_DAY);
    assert_eq!(tag_service::list(&b).unwrap(), [tag]);
    assert_eq!(show(&b, &t.id).unwrap().view.todo, t);
    let later = schedule(Some("14:00"), Some("15:00"));
    edit(
        &b,
        &t.id,
        &EditTodo {
            schedule: Some(Some(later.clone())),
            ..Default::default()
        },
        None,
        Actor::Cli,
    )
    .unwrap();
    set_done(&a, &t.id, true, None, Actor::Cli).unwrap();
    let day = sync_agenda(PLAN_DAY);
    assert_eq!((day.done_count, day.total_count), (1, 1));
    let result = &day.planned[0].todo;
    assert_eq!(result.schedule, later);
    assert_eq!(result.tag_id, t.tag_id);
    assert_eq!(result.status, TodoStatus::Done);
}

#[test]
fn t12_special_days_sync_across_two_clients() {
    use dashboard_core::special_day_service as days;
    use serde_json::{from_value, json};
    two_clients!(a, b, sync_agenda);
    let params = from_value(json!({"kind":"birthday","name":"生日","day":PLAN_DAY,
        "reminders":[{"days_before":1,"time":"09:00"}]}))
    .unwrap();
    let d = days::create(&a, &params, Actor::User).unwrap();
    let agenda = sync_agenda(PLAN_DAY);
    assert_eq!(agenda.special_days[0].special_day, d);
    assert_eq!((agenda.done_count, agenda.total_count), (0, 0));
    let ids = [d.id];
    days::edit(
        &a,
        &ids[0],
        &from_value(json!({"name":"新名"})).unwrap(),
        Actor::User,
    )
    .unwrap();
    days::edit(
        &b,
        &ids[0],
        &from_value(json!({"notes":"备注"})).unwrap(),
        Actor::User,
    )
    .unwrap();
    days::set_home(&b, &ids, Actor::User).unwrap();
    sync_agenda(PLAN_DAY);
    let cards = days::home(&a).unwrap();
    assert_eq!(cards, days::home(&b).unwrap());
    assert_eq!(cards[0].special_day.name, "新名");
    assert_eq!(cards[0].special_day.notes, "备注");
    assert!(cards[0].special_day.home_rank.is_some());
    days::set_deleted(&a, &ids, true, Actor::User).unwrap();
    assert!(sync_agenda(PLAN_DAY).special_days.is_empty());
    days::set_deleted(&b, &ids, false, Actor::User).unwrap();
    assert_eq!(sync_agenda(PLAN_DAY).special_days.len(), 1);
}

#[test]
fn h6_repeat_completion_and_time_sync() {
    two_clients!(a, b, sync_agenda);
    let d = "2099-12-28";
    let mut input = planned("例会");
    input.repeat = dashboard_domain::TodoRepeat::Weekly;
    input.schedule = Schedule::on(d);
    let id = create(&a, &input, Actor::User).unwrap().id;
    sync_agenda(d);
    set_done(&b, &id, true, Some(d), Actor::User).unwrap();
    let mut s = Schedule::on(d);
    s.start.as_mut().unwrap().time = Some("10:00".into());
    edit(
        &a,
        &id,
        &EditTodo {
            schedule: Some(Some(s)),
            ..Default::default()
        },
        Some(d),
        Actor::User,
    )
    .unwrap();
    let day = sync_agenda(d);
    assert_eq!(day.done_count, 1);
    assert_eq!(day.planned[0].todo.schedule, Schedule::on(d));
    let next = sync_agenda("2100-01-04");
    assert_eq!(
        next.planned[0]
            .todo
            .schedule
            .start
            .as_ref()
            .unwrap()
            .time
            .as_deref(),
        Some("10:00")
    );
}

#[test]
fn e3_custom_repeat_two_clients() {
    two_clients!(a, b, sync_agenda);
    let mut input = planned("隔周课");
    input.schedule = Schedule::on("2099-01-04");
    input.repeat = dashboard_domain::TodoRepeat::Weekly;
    input.repeat_interval = 2;
    input.repeat_weekdays = vec![3, 7];
    let id = create(&a, &input, Actor::User).unwrap().id;
    assert_eq!(
        sync_agenda("2099-01-04").planned[0].todo.repeat_weekdays,
        [3, 7]
    );
    assert!(sync_agenda("2099-01-07").planned.is_empty());
    assert_eq!(
        set_done(&b, &id, true, None, Actor::User)
            .unwrap()
            .next_day
            .as_deref(),
        Some("2099-01-14")
    );
    assert_eq!(sync_agenda("2099-01-04").done_count, 1);
    edit(
        &b,
        &id,
        &EditTodo {
            repeat_interval: Some(1),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    assert_eq!(sync_agenda("2099-01-14").planned[0].todo.repeat_interval, 1);
}
