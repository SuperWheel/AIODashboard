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
        10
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
    c.pragma_update(None, "user_version", 11)?;
    assert!(migrate(&c).is_err());
    drop(c);
    let msg = open_in_dir(&dir).unwrap_err().to_string();
    assert!(msg.contains("11") && msg.contains("10"), "{msg}");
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

#[test]
fn upgrade_v9_adds_columns_without_touching_rows() -> rusqlite::Result<()> {
    let c = Connection::open_in_memory()?;
    for schema in [
        SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8,
        SCHEMA_V9,
    ] {
        c.execute_batch(schema)?;
    }
    c.pragma_update(None, "user_version", 9)?;
    c.execute_batch("INSERT INTO todos (id,title,notes,planned_day,status,completed_at,completed_day,sort_order,created_at,updated_at)
        VALUES ('tdo_a','旧待办','备注','2026-12-01','done','2026-12-02T01:02:03.004Z','2026-12-02',1.5,'2026-12-01T00:00:00Z','2026-12-02T01:02:03.004Z');
        INSERT INTO app_settings (key,value,updated_at) VALUES ('device_id','dev_old','2026-12-01T00:00:00Z');
        INSERT INTO sync_field_clock (entity_id,field,hlc) VALUES ('tdo_a','title','0000000000001:00000:dev_old');")?;
    migrate(&c)?;
    migrate(&c)?;
    let t = todo_repo::get(&c, "tdo_a")?.unwrap();
    assert_eq!((t.title.as_str(), t.notes.as_str()), ("旧待办", "备注"));
    assert_eq!((t.planned_day.as_str(), t.sort_order), ("2026-12-01", 1.5));
    assert_eq!(t.completed_day.as_deref(), Some("2026-12-02"));
    assert!(t.time.is_none() && t.parent_id.is_none() && !t.day_inherited);
    assert_eq!(
        settings_repo::get(&c, "device_id")?.as_deref(),
        Some("dev_old")
    );
    assert_eq!(sync_repo::clocks(&c, "tdo_a")?.len(), 1);
    let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    assert_eq!(version, 10);
    Ok(())
}

#[test]
fn time_parent_and_day_mode_round_trip() -> rusqlite::Result<()> {
    use dashboard_domain::{DayPeriod, TodoTime};
    let c = Connection::open_in_memory()?;
    migrate(&c)?;
    c.execute_batch("INSERT INTO todos (id,title,notes,planned_day,status,sort_order,created_at,updated_at)
         VALUES ('tdo_a','test','','2026-12-01','open',0,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')")?;
    let mut t = todo_repo::get(&c, "tdo_a")?.unwrap();
    t.parent_id = Some("tdo_p".into());
    t.day_inherited = true;
    for time in [
        Some(TodoTime::At("20:00".into())),
        Some(TodoTime::Before("15:00".into())),
        Some(TodoTime::Period(DayPeriod::Morning)),
        Some(TodoTime::Period(DayPeriod::Afternoon)),
        Some(TodoTime::Period(DayPeriod::Evening)),
        None,
    ] {
        t.time = time;
        todo_repo::save(&c, &t)?;
        assert_eq!(todo_repo::get(&c, "tdo_a")?.as_ref(), Some(&t));
    }
    assert_eq!(todo_repo::children(&c, "tdo_p")?, [t]);
    Ok(())
}
