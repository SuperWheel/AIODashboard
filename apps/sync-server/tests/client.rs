mod common;

use common::Server;
use dashboard_core::{blob_store, sync_service::*, todo_service::*, CoreError};
use dashboard_domain::{Actor, TodoStatus};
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
    let todo = create_todo(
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
    edit_todo(&a, id, Some("title"), None, None, Actor::User).unwrap();
    edit_todo(&b, id, None, Some("note"), None, Actor::User).unwrap();
    sync_a();
    sync_b();
    sync_a();
    let merged = get_todo(&a, id).unwrap();
    assert_eq!(merged, get_todo(&b, id).unwrap());
    assert_eq!(merged.title, "title");
    assert_eq!(merged.notes, "note");
    set_done(&a, id, true, Actor::User).unwrap();
    move_todo(&b, id, "2027-01-02", Actor::User).unwrap();
    sync_b();
    sync_a();
    sync_b();
    let done = get_todo(&a, id).unwrap();
    assert_eq!(done, get_todo(&b, id).unwrap());
    assert_eq!(done.status, TodoStatus::Done);
    assert_eq!(done.planned_day, "2027-01-02");

    server.stop();
    let edited = edit_todo(&a, id, None, Some("offline"), None, Actor::User).unwrap();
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
    let todo = create_todo(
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
    create_todo(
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
    create_todo(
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
