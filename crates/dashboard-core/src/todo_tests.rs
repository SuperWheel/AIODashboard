use super::*;
use crate::{context_service::local_today, sync_merge::*, todo_service::*, todo_view};
use dashboard_domain::{Hlc, Schedule, SyncOp, Todo, TodoStatus};
use dashboard_storage::{attachment_repo, sync_repo, todo_repo};
use serde_json::{json, Value};

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn input(title: &str) -> CreateTodoInput {
    CreateTodoInput {
        title: title.into(),
        ..Default::default()
    }
}

#[test]
fn creation_defaults_validation_and_atomic_batch() {
    let c = db();
    for title in ["   ", &"字".repeat(501)] {
        assert!(create(&c, &input(title), Actor::Cli).is_err());
    }
    for day in [
        "2026-02-29",
        "2026-5-04",
        "2026-13-01",
        "0000-01-01",
        "+10000-01-01",
    ] {
        let mut bad = input("bad");
        bad.schedule = Schedule::on(day);
        assert!(create(&c, &bad, Actor::Cli).is_err(), "{day}");
    }
    let mut invalid = input("second");
    invalid.links = vec!["https://valid.example".into(), "file:///bad".into()];
    assert!(create_batch(&c, &[input("first"), invalid], Actor::Cli).is_err());
    assert!(sync_repo::list(&c).unwrap().is_empty());
    assert!(list_activity(&c, 10, None).unwrap().is_empty());
    assert!(day_agenda(&c, &local_today()).unwrap().planned.is_empty());
    let t = create(&c, &input(&"字".repeat(500)), Actor::User).unwrap();
    assert!(t.id.starts_with("tdo_"));
    assert_eq!(t.schedule, Schedule::default());
    assert_eq!(t.status, TodoStatus::Open);
    assert!(
        t.notes.is_empty()
            && t.completed_at.is_none()
            && t.completed_day.is_none()
            && t.deleted_at.is_none()
    );
}

/// 纯函数测试用：每条都是没有子任务的顶层待办。
fn nodes(rows: &[Todo]) -> Vec<todo_view::TodoNode> {
    rows.iter().cloned().map(Into::into).collect()
}

fn item(id: &str, planned: &str, done: Option<&str>, order: f64) -> Todo {
    let time = DateTime::UNIX_EPOCH;
    Todo {
        repeat: Default::default(),
        repeat_interval: 1,
        repeat_weekdays: vec![],
        id: id.into(),
        title: id.into(),
        notes: String::new(),
        schedule: Schedule::on(planned),
        location: String::new(),
        remind_minutes: None,
        kind: Default::default(),
        color: None,
        reminders: vec![],
        tag_id: None,
        parent_id: None,
        status: if done.is_some() {
            TodoStatus::Done
        } else {
            TodoStatus::Open
        },
        completed_day: done.map(String::from),
        completed_at: done.map(|_| time),
        sort_order: order,
        created_at: time,
        updated_at: time,
        deleted_at: None,
    }
}

#[test]
fn agenda_and_overdue_use_logical_days() {
    let today = "2024-03-01";
    let yesterday = "2024-02-29";
    let tomorrow = "2024-03-02";
    let mut later = item("later", today, None, 1.);
    later.created_at += chrono::Duration::seconds(1);
    let rows = vec![
        item("y", yesterday, None, 0.),
        item("old", "2024-01-31", None, 10.),
        item("d", yesterday, Some(today), 0.),
        item("next", tomorrow, None, 0.),
        item("done", today, Some(today), 0.),
        item("b", today, None, 2.),
        later,
        item("z", today, None, 1.),
    ];
    for (t, days) in rows.iter().zip([1, 30, 0, 0, 0, 0, 0, 0]) {
        assert_eq!(todo_view::overdue_days(t, today).unwrap(), days);
    }
    let now = todo_view::day_agenda(&nodes(&rows), today, today).unwrap();
    assert_eq!(
        now.planned
            .iter()
            .map(|v| v.todo.id.as_str())
            .collect::<Vec<_>>(),
        ["z", "later", "b", "done"]
    );
    assert_eq!(now.carried.len(), 2);
    assert_eq!(now.carried[0].overdue_days, 30);
    assert!(now.carried[1].is_overdue);
    assert_eq!(now.completed_earlier.len(), 1);
    assert_eq!(now.completed_earlier[0].todo.id, "d");
    let past = todo_view::day_agenda(&nodes(&rows), yesterday, today).unwrap();
    assert!(past.carried.is_empty() && past.completed_earlier.is_empty());
    assert_eq!(past.planned.len(), 2);
    assert!(past.planned[0].carried_forward);
    assert_eq!(past.planned[1].todo, now.completed_earlier[0].todo);
    assert!(!past.planned[1].carried_forward);
    let future = todo_view::day_agenda(&nodes(&rows), tomorrow, today).unwrap();
    assert_eq!(future.planned.len(), 1);
    assert!(future.carried.is_empty() && future.completed_earlier.is_empty());
}

#[test]
fn month_counts_by_plan_day_and_excludes_deleted() {
    let today = "2024-03-01";
    let empty = todo_view::month_summary(&[], "2024-02", today).unwrap();
    assert_eq!(empty.len(), 29);
    assert!(empty.iter().all(|d| d.planned_count == 0));
    let mut deleted = item("x", "2024-02-28", None, 0.);
    deleted.deleted_at = Some(Utc::now());
    let rows = [
        item("a", "2024-02-29", None, 0.),
        item("b", today, Some(today), 1.),
        item("c", today, None, 0.),
        deleted,
    ];
    let month = todo_view::month_summary(&nodes(&rows), "2024-03", today).unwrap();
    let d = &month[0];
    assert_eq!(
        (d.planned_count, d.open_count, d.done_count, d.carried_count),
        (2, 1, 1, 1)
    );
    assert!(month[1..].iter().all(|d| d.carried_count == 0));
    let feb = todo_view::month_summary(&nodes(&rows), "2024-02", today).unwrap();
    assert_eq!(feb[27].planned_count, 0);
    assert_eq!(feb[28].open_count, 1);
    assert!(todo_view::month_summary(&nodes(&rows), "2024-13", today).is_err());
}

#[test]
fn mutations_have_minimal_patches_and_activity() {
    let c = db();
    let t = create(&c, &input("a"), Actor::Cli).unwrap();
    let id = &t.id;
    edit(
        &c,
        id,
        &EditTodo {
            title: Some("b".into()),
            notes: Some(Some("notes".into())),
            sort_order: Some(9.),
            ..Default::default()
        },
        None,
        Actor::Cli,
    )
    .unwrap();
    let d = set_done(&c, id, true, None, Actor::Cli).unwrap().todo;
    assert_eq!(d.completed_day, Some(local_today()));
    assert_eq!(d, set_done(&c, id, true, None, Actor::Cli).unwrap().todo);
    let r = set_done(&c, id, false, None, Actor::Cli).unwrap().todo;
    assert_eq!(r, set_done(&c, id, false, None, Actor::Cli).unwrap().todo);
    assert!(r.completed_at.is_none() && r.completed_day.is_none());
    move_todo(&c, id, Some("2001-01-01"), Actor::Cli).unwrap();
    assert_eq!(day_agenda(&c, &local_today()).unwrap().carried.len(), 1);
    set_deleted(&c, id, true, Actor::Cli).unwrap();
    assert!(day_agenda(&c, &local_today()).unwrap().carried.is_empty());
    assert!(todo_repo::get(&c, id)
        .unwrap()
        .unwrap()
        .deleted_at
        .is_some());
    assert!(set_deleted(&c, id, false, Actor::Cli)
        .unwrap()
        .deleted_at
        .is_none());
    let ops = sync_repo::list(&c).unwrap();
    let open = json!({"status":"open","completed_at":null,"completed_day":null});
    let expected = [
        json!({"title":"a","notes":"","schedule":t.schedule,"location":"","remind_minutes":null,"tag_id":null,"completion":open,"sort_order":t.sort_order,"deleted":false}),
        json!({"title":"b","notes":"notes","sort_order":9.}),
        json!({"completion":{"status":"done","completed_day":local_today(),"completed_at":d.completed_at}}),
        json!({"completion":open}),
        json!({"schedule":Schedule::on("2001-01-01")}),
        json!({"deleted":true}),
        json!({"deleted":false}),
    ];
    assert_eq!(ops.len(), expected.len());
    assert!(ops
        .windows(2)
        .all(|p| p[0].hlc < p[1].hlc && p[0].device_id == p[1].device_id));
    for (op, patch) in ops.iter().zip(expected) {
        assert_eq!(op.patch, patch);
        assert_eq!(op.entity_id, t.id);
    }
    let logs = list_activity(&c, 100, Some(Actor::Cli)).unwrap();
    assert_eq!(logs.len(), ops.len());
    for action in [
        "todo.create",
        "todo.edit",
        "todo.done",
        "todo.reopen",
        "todo.move",
        "todo.delete",
        "todo.restore",
    ] {
        assert!(logs.iter().any(|l| l.action == action));
    }
}

#[test]
fn hlc_ticks_on_rollback_and_observed_clock() {
    let a = next_hlc(50, None, "dev_a").unwrap();
    assert_eq!(a.0, "0000000000050:00000:dev_a");
    let b = next_hlc(50, Some(&a), "dev_a").unwrap();
    let c = next_hlc(2, Some(&b), "dev_a").unwrap();
    let remote = Hlc("0000000000100:99999:dev_z".into());
    let d = next_hlc(2, Some(&remote), "dev_a").unwrap();
    assert!(a < b && b < c && c < remote && remote < d);
    assert_eq!(d.0, "0000000000101:00000:dev_a");
}

fn op(n: i64, patch: Value) -> SyncOp {
    let device_id = format!("dev_{}", n % 2);
    SyncOp {
        op_id: format!("op_{n}"),
        hlc: Hlc(format!("{n:013}:00000:{device_id}")),
        device_id,
        entity_type: "todo".into(),
        entity_id: "tdo_a".into(),
        patch,
        created_at: DateTime::from_timestamp_millis(n).unwrap(),
        server_seq: Some(n),
    }
}

#[test]
fn merge_all_permutations_are_equal_and_idempotent() {
    let mut ops = [
        op(
            1,
            json!({"title":"old","notes":"","planned_day":"2025-01-01","completion":{"status":"open","completed_at":null,"completed_day":null},"sort_order":0,"deleted":false}),
        ),
        op(2, json!({"title":"new"})),
        op(3, json!({"notes":"another device"})),
        op(
            4,
            json!({"completion":{"status":"done","completed_day":"2026-01-02","completed_at":"2026-01-02T00:00:00Z"}}),
        ),
        op(5, json!({"planned_day":"2026-01-01"})),
        op(6, json!({"deleted":true})),
    ];
    fn fold(ops: &[SyncOp]) -> MergeState {
        let mut state = MergeState::default();
        for op in ops {
            state = merge(&state, op).unwrap();
            assert_eq!(merge(&state, op).unwrap(), state);
        }
        state
    }
    fn permute(ops: &mut [SyncOp], i: usize, want: &MergeState) -> usize {
        if i == ops.len() {
            assert_eq!(&fold(ops), want);
            return 1;
        }
        let mut count = 0;
        for j in i..ops.len() {
            ops.swap(i, j);
            count += permute(ops, i + 1, want);
            ops.swap(i, j);
        }
        count
    }
    let expected = fold(&ops);
    let t = expected.todo.as_ref().unwrap();
    assert_eq!(t.title, "new");
    assert_eq!(t.notes, "another device");
    assert_eq!(t.schedule, Schedule::on("2026-01-01"));
    assert_eq!(t.status, TodoStatus::Done);
    assert_eq!(t.completed_day.as_deref(), Some("2026-01-02"));
    assert_eq!(t.deleted_at, Some(ops[5].created_at));
    assert_eq!(permute(&mut ops, 0, &expected), 720);
}

#[test]
fn remote_batch_replay_observes_clock() {
    let c = db();
    let future = Utc::now().timestamp_millis() + 90_000_000;
    let ops = [
        op(future, json!({"notes":"new"})),
        op(1, json!({"notes":"old","title":"remote"})),
    ];
    apply_remote_ops(&c, &ops).unwrap();
    apply_remote_ops(&c, &ops).unwrap();
    let t = todo_repo::get(&c, "tdo_a").unwrap().unwrap();
    assert_eq!(t.notes, "new");
    assert_eq!(t.title, "remote");
    assert_eq!(t.status, TodoStatus::Open);
    assert_eq!(sync_repo::list(&c).unwrap().len(), 2);
    let log = list_activity(&c, 10, Some(Actor::System)).unwrap();
    assert_eq!(log.len(), 1);
    assert_eq!(log[0].action, "sync.apply");
    edit(
        &c,
        "tdo_a",
        &EditTodo {
            notes: Some(Some("local".into())),
            ..Default::default()
        },
        None,
        Actor::User,
    )
    .unwrap();
    let logs = sync_repo::list(&c).unwrap();
    assert_eq!(logs.len(), 3);
    assert!(logs[2].hlc > ops[0].hlc);
    apply_remote_ops(&c, &[op(5, json!({"notes":"stale"}))]).unwrap();
    assert_eq!(todo_repo::get(&c, "tdo_a").unwrap().unwrap().notes, "local");
}

#[test]
fn image_bytes_reject_invalid_and_oversized_without_writes() {
    let c = db();
    let dir = tempfile::tempdir().unwrap();
    let t = create(&c, &input("a"), Actor::Cli).unwrap();
    let attach = |bytes: &[u8]| attach_image_bytes(&c, &t.id, dir.path(), bytes, None, Actor::Cli);
    assert!(matches!(
        attach(b"not an image"),
        Err(CoreError::Validation(_))
    ));
    let oversized = vec![0; blob_store::MAX_BYTES as usize + 1];
    assert!(matches!(
        attach(&oversized),
        Err(CoreError::Validation(msg)) if msg == "单张图片不能超过 10 MB"
    ));
    assert!(attachment_repo::list(&c, &t.id).unwrap().is_empty());
    assert_eq!(dir.path().read_dir().unwrap().count(), 0);
    assert_eq!(list_activity(&c, 10, None).unwrap().len(), 1);
}

#[test]
fn attachments_validate_deduplicate_and_replay_out_of_order() {
    let c = db();
    let dir = tempfile::tempdir().unwrap();
    let t = create(&c, &input("a"), Actor::Cli).unwrap();
    for url in [
        "javascript:alert(0)",
        "file:///bad",
        "ftp://host",
        "https://",
        "missing",
    ] {
        assert!(attach_link(&c, &t.id, url, None, Actor::Cli).is_err());
    }
    let a = attach_link(&c, &t.id, "http://example.com", Some("link"), Actor::Cli).unwrap();
    assert!(a.id.starts_with("att_"));
    attach_link(&c, &t.id, "https://example.com", None, Actor::Cli).unwrap();
    let gif=b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";
    let mut bytes = gif.to_vec();
    bytes.resize(10 * 1024 * 1024, 0);
    assert!(blob_store::inspect(&bytes).is_ok());
    bytes.push(0);
    assert!(blob_store::inspect(&bytes).is_err());
    assert!(blob_store::inspect(b"GIF").is_err());
    assert!(blob_store::inspect(b"not an image").is_err());
    let first = attach_image_bytes(&c, &t.id, dir.path(), gif, Some("gif"), Actor::Cli).unwrap();
    assert_eq!(first.meta.title.as_deref(), Some("gif"));
    let hash = first.meta.blob_sha256.as_ref().unwrap();
    assert_eq!(blob_store::read(dir.path(), hash).unwrap(), gif);
    let file = dir.path().join("test.gif");
    std::fs::write(&file, gif).unwrap();
    let second = attach_image(&c, &t.id, dir.path(), &file, None, Actor::Cli).unwrap();
    assert_eq!(first.meta.blob_sha256, second.meta.blob_sha256);
    let view = show(&c, &t.id).unwrap().view;
    assert_eq!((view.link_count, view.image_count), (2, 2));
    assert_eq!(first.meta.mime.as_deref(), Some("image/gif"));
    assert_eq!((first.meta.width, first.meta.height), (Some(1), Some(1)));
    assert!(blob_store::read(dir.path(), "../../").is_err());
    assert_eq!(
        dir.path()
            .join("blobs")
            .join(&hash[..2])
            .read_dir()
            .unwrap()
            .count(),
        1
    );
    detach(&c, &a.id, Actor::Cli).unwrap();
    assert_eq!(attachment_repo::list(&c, &t.id).unwrap().len(), 3);
    let mut ops = sync_repo::list(&c).unwrap();
    assert_eq!(ops.len(), 6);
    assert_eq!(list_activity(&c, 10, None).unwrap().len(), 6);
    assert_eq!(
        ops[1].patch,
        json!({"meta":a.meta,"sort_order":a.sort_order,"deleted":false})
    );
    assert_eq!(ops[3].patch["meta"], json!(first.meta));
    assert_eq!(ops[5].patch, json!({"deleted":true}));
    let peer = db();
    ops.reverse();
    apply_remote_ops(&peer, &ops).unwrap();
    assert_eq!(
        attachment_repo::get(&peer, &a.id).unwrap(),
        attachment_repo::get(&c, &a.id).unwrap()
    );
    assert!(attachment_repo::get(&peer, &a.id)
        .unwrap()
        .unwrap()
        .deleted_at
        .is_some());
    assert_eq!(
        attachment_repo::list(&peer, &t.id).unwrap(),
        attachment_repo::list(&c, &t.id).unwrap()
    );
}

#[test]
fn suffix_collision_is_rejected_and_wildcards_are_literal() {
    let c = db();
    for id in ["tdo_a9999", "tdo_b9999"] {
        todo_repo::save(&c, &todo_repo::TodoRow(item(id, "2026-12-15", None, 0.))).unwrap();
    }
    assert!(matches!(
        set_done(&c, "9999", true, None, Actor::Cli),
        Err(CoreError::Validation(_))
    ));
    assert!(matches!(get_todo(&c, "%9999"), Err(CoreError::NotFound(_))));
    assert_eq!(get_todo(&c, "a9999").unwrap().id, "tdo_a9999");
    assert!(sync_repo::list(&c).unwrap().is_empty());
}

#[test]
fn image_headers_identify_formats_and_dimensions() {
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x02\0\0\0\x03\x08\x02\0\0\0";
    let jpeg = b"\xff\xd8\xff\xc0\x00\x0b\x08\x00\x03\x00\x02\x01\x01\x11\x00\xff\xd9";
    let webp = b"RIFF\x16\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\x01\0\0\x02\0\0";
    for (bytes, mime) in [
        (&png[..], "image/png"),
        (&jpeg[..], "image/jpeg"),
        (&webp[..], "image/webp"),
    ] {
        let image = blob_store::inspect(bytes).unwrap();
        assert_eq!((image.mime, image.width, image.height), (mime, 2, 3));
    }
    assert!(blob_store::inspect(b"BM\0\0\0\0\0\0\0\0\0\0").is_err());
}

#[test]
fn attachment_order_is_a_separate_patch() {
    let c = db();
    let t = create(&c, &input("a"), Actor::Cli).unwrap();
    attach_link(&c, &t.id, "https://one.example", None, Actor::Cli).unwrap();
    let a = attach_link(&c, &t.id, "https://two.example", None, Actor::Cli).unwrap();
    reorder_attachment(&c, &a.id, -1., Actor::Cli).unwrap();
    assert_eq!(show(&c, &t.id).unwrap().attachments[0].id, a.id);
    let ops = sync_repo::list(&c).unwrap();
    assert_eq!(ops[3].patch, json!({"sort_order":-1.}));
    assert_eq!(list_activity(&c, 10, None).unwrap().len(), 4);
}

#[test]
fn remote_bad_fields_do_not_advance_clocks_or_block_replay() {
    let mut ops = [
        op(1, json!({"planned_day":"2026-01-01","title":"first"})),
        op(
            2,
            json!({"planned_day":"bad","notes":"ok","future":42,"title":" "}),
        ),
        op(3, json!({"title":"last","completion":{"status":"done"}})),
        op(4, json!({"deleted":true})),
        op(5, json!({"deleted":true})),
        op(
            6,
            json!({"meta":{"todo_id":"tdo_a","kind":"link","url":"file:///bad"},"sort_order":1}),
        ),
        op(7, json!({"title":"bad"})),
    ];
    ops[3].entity_type = "future".into();
    ops[4].entity_id = "att_a".into();
    ops[5].entity_type = "todo_attachment".into();
    ops[5].entity_id = "att_a".into();
    ops[6].hlc = Hlc("malformed".into());
    let mut results = vec![];
    for _ in 0..2 {
        let c = db();
        assert_eq!(apply_remote_ops(&c, &ops).unwrap(), 4);
        let logs = list_activity(&c, 10, None).unwrap();
        assert_eq!(apply_remote_ops(&c, &ops).unwrap(), 0);
        let t = get_todo(&c, "tdo_a").unwrap();
        assert_eq!(t.title, "last");
        assert_eq!(t.notes, "ok");
        assert_eq!(t.schedule, Schedule::on("2026-01-01"));
        let clocks = sync_repo::clocks(&c, "tdo_a").unwrap();
        assert_eq!(clocks.len(), 3);
        assert_eq!(clocks["planned_day"], op(1, json!({})).hlc);
        let a = attachment_repo::get(&c, "att_a").unwrap().unwrap();
        assert!(a.meta.url.is_none());
        assert_eq!(a.sort_order, 1.);
        assert_eq!(sync_repo::clocks(&c, "att_a").unwrap().len(), 1);
        assert_eq!(sync_repo::list(&c).unwrap().len(), 4);
        assert_eq!(logs[0].detail["skipped_ops"], 3);
        assert_eq!(logs[0].detail["skipped_fields"], 5);
        assert!(move_todo(&c, "tdo_a", Some("bad"), Actor::Cli).is_err());
        results.push((t, clocks, a));
        ops.reverse();
    }
    assert_eq!(results[0], results[1]);
}
