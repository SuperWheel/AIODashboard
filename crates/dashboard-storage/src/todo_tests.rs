use super::*;

#[test]
fn upgrade_v8_keeps_data_and_creates_todo_indexes() -> rusqlite::Result<()> {
    let c = Connection::open_in_memory()?;
    for schema in [
        SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8,
    ] {
        c.execute_batch(schema)?;
    }
    c.execute_batch("INSERT INTO tasks (id,title,created_at,updated_at) VALUES ('existing','原任务','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')")?;
    migrate(&c)?;
    migrate(&c)?;
    assert_eq!(
        c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?,
        9
    );
    assert_eq!(task_repo::get(&c, "existing")?.unwrap().title, "原任务");
    for (table, indexes) in [
        (
            "todos",
            &["planned_day", "status,planned_day", "completed_day"][..],
        ),
        ("todo_attachments", &["todo_id"]),
        (
            "sync_ops",
            &["server_seq", "origin,server_seq", "entity_id"],
        ),
        ("sync_field_clock", &["entity_id,field"]),
        ("app_settings", &["key"]),
    ] {
        let mut stmt=c.prepare("SELECT (SELECT group_concat(name) FROM pragma_index_info(i.name)) FROM pragma_index_list(?1) i")?;
        let actual = stmt
            .query_map([table], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for expected in indexes {
            assert!(
                actual.iter().any(|s| s == expected),
                "{table} {expected:?} {actual:?}"
            );
        }
    }
    Ok(())
}

#[test]
fn explicit_directory_and_version_ceiling() -> rusqlite::Result<()> {
    let dir = std::env::temp_dir().join(dashboard_domain::new_id("todo-db"));
    let c = open_in_dir(&dir)?;
    assert!(dir.join("dashboard.db").is_file());
    let device = settings_repo::get(&c, "device_id")?.unwrap();
    assert!(device.starts_with("dev_"));
    drop(c);
    let c = open_in_dir(&dir)?;
    assert_eq!(settings_repo::get(&c, "device_id")?, Some(device));
    c.pragma_update(None, "user_version", 10)?;
    assert!(migrate(&c).is_err());
    drop(c);
    let msg = open_in_dir(&dir).unwrap_err().to_string();
    assert!(msg.contains("10") && msg.contains('9'), "{msg}");
    std::fs::remove_dir_all(dir).unwrap();
    Ok(())
}

#[test]
fn transaction_rolls_back_row_and_log() -> rusqlite::Result<()> {
    let c = Connection::open_in_memory()?;
    migrate(&c)?;
    let result: rusqlite::Result<()> = with_tx(&c, |tx| {
        tx.execute_batch("INSERT INTO todos (id,title,notes,planned_day,status,sort_order,created_at,updated_at)
         VALUES ('tdo_a','test','','2026-12-01','open',0,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z');
         INSERT INTO sync_ops (op_id,device_id,hlc,entity_type,entity_id,patch,origin,created_at)
         VALUES ('op_a','dev_a','0000000000000:00000:dev_a','todo','tdo_a','{}','local','2026-12-01T00:00:00Z')")?;
        Err(rusqlite::Error::InvalidQuery)
    });
    assert!(matches!(result, Err(rusqlite::Error::InvalidQuery)));
    assert!(todo_repo::get(&c, "tdo_a")?.is_none());
    assert!(sync_repo::list(&c)?.is_empty());
    Ok(())
}
