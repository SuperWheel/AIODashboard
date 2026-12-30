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
        MAX_VERSION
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
        let mut stmt=c.prepare("SELECT (SELECT group_concat(coalesce(name,'expr')) FROM pragma_index_info(i.name)) FROM pragma_index_list(?1) i")?;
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
    c.pragma_update(None, "user_version", MAX_VERSION + 1)?;
    assert!(migrate(&c).is_err());
    drop(c);
    let msg = open_in_dir(&dir).unwrap_err().to_string();
    assert!(msg.contains("22") && msg.contains("21"), "{msg}");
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
    assert_eq!(
        (
            t.schedule.start.as_ref().unwrap().day.as_deref().unwrap(),
            t.sort_order
        ),
        ("2026-12-01", 1.5)
    );
    assert_eq!(t.completed_day.as_deref(), Some("2026-12-02"));
    assert!(t.schedule.start.as_ref().unwrap().time.is_none() && t.parent_id.is_none());
    assert_eq!(
        settings_repo::get(&c, "device_id")?.as_deref(),
        Some("dev_old")
    );
    assert_eq!(sync_repo::clocks(&c, "tdo_a")?.len(), 1);
    let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    assert_eq!(version, MAX_VERSION);
    Ok(())
}

#[test]
fn time_parent_and_day_mode_round_trip() -> rusqlite::Result<()> {
    use dashboard_domain::{DayPeriod, Schedule, ScheduleEnd, ScheduleStart};
    let c = Connection::open_in_memory()?;
    migrate(&c)?;
    c.execute_batch("INSERT INTO todos (id,title,notes,planned_day,status,sort_order,created_at,updated_at)
         VALUES ('tdo_a','test','','2026-12-01','open',0,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')")?;
    let mut t = todo_repo::get(&c, "tdo_a")?.unwrap();
    t.parent_id = Some("tdo_p".into());
    for schedule in [
        Schedule {
            start: Some(ScheduleStart {
                time: Some("20:00".into()),
                ..Default::default()
            }),
            ..Default::default()
        },
        Schedule {
            end: Some(ScheduleEnd {
                time: Some("15:00".into()),
                day: None,
            }),
            ..Default::default()
        },
        Schedule::default(),
    ]
    .into_iter()
    .chain(
        [DayPeriod::Morning, DayPeriod::Afternoon, DayPeriod::Evening].map(|period| Schedule {
            start: Some(ScheduleStart {
                period: Some(period),
                ..Default::default()
            }),
            ..Default::default()
        }),
    ) {
        t.schedule = schedule;
        todo_repo::save(&c, &t)?;
        assert_eq!(todo_repo::get(&c, "tdo_a")?.as_ref(), Some(&t));
    }
    assert_eq!(todo_repo::children(&c, "tdo_p")?, [t]);
    Ok(())
}

fn v10() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(include_str!("../tests/support/v10.sql"))
        .unwrap();
    c
}

#[test]
fn a2_preserve_all_old_columns_and_logs() -> rusqlite::Result<()> {
    let c = v10();
    let rows = || -> rusqlite::Result<Vec<Vec<rusqlite::types::Value>>> {
        let mut result = vec![];
        for table in [
            "todos",
            "todo_attachments",
            "sync_ops",
            "sync_field_clock",
            "app_settings",
        ] {
            let mut stmt = c.prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))?;
            let n = if table == "todos" {
                15
            } else {
                stmt.column_count()
            };
            for row in stmt.query_map([], |r| {
                (0..n)
                    .map(|i| r.get(i))
                    .collect::<rusqlite::Result<Vec<_>>>()
            })? {
                result.push(row?);
            }
        }
        Ok(result)
    };
    let baseline = rows()?;
    migrate(&c)?;
    assert_eq!(rows()?, baseline);
    let before = c.total_changes();
    migrate(&c)?;
    assert_eq!(before, c.total_changes());
    assert_eq!(rows()?, baseline);
    Ok(())
}

#[test]
fn a3_v11_rollback_and_retry() -> rusqlite::Result<()> {
    let c = v10();
    c.execute_batch("CREATE TABLE tags(id TEXT)")?;
    assert!(migrate(&c).is_err());
    assert_eq!(checked_version(&c)?, 10);
    assert!(c.prepare("SELECT start_day FROM todos").is_err());
    c.execute_batch("DROP TABLE tags")?;
    migrate(&c)?;
    migrate(&c)?;
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    Ok(())
}

fn old_todo(c: &Connection) -> rusqlite::Result<Option<todo_repo::TodoRow>> {
    c.query_row("SELECT id,title,notes,parent_id,status,completed_at,completed_day,sort_order,created_at,updated_at,deleted_at,start_day,start_time,start_period,end_day,end_time,all_day,location,tag_id,'none',1,0,'todo',NULL,'[]',0 FROM todos WHERE id='tdo_old'",[],todo_repo::map).map(Some)
}

#[test]
fn assistant_upgrade_v12_preserves_rows() -> rusqlite::Result<()> {
    let c = Connection::open_in_memory()?;
    for schema in [
        SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8,
        SCHEMA_V9, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12,
    ] {
        c.execute_batch(schema)?;
    }
    c.execute_batch("PRAGMA user_version=12;
    INSERT INTO special_days VALUES('spd_old','birthday','生日','备注','2000-01-01','#123456','yearly','[]',1,NULL,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z',NULL);
    INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at)
    VALUES('tdo_old','原待办','备注','','open',1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')")?;
    settings_repo::set(&c, "device_id", "dev_old")?;
    let old = special_day_repo::list(&c, true)?;
    let todo = old_todo(&c)?;
    migrate(&c)?;
    migrate(&c)?;
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    assert_eq!(special_day_repo::list(&c, true)?, old);
    assert_eq!(todo_repo::get(&c, "tdo_old")?, todo);
    assert_eq!(
        settings_repo::get(&c, "device_id")?.as_deref(),
        Some("dev_old")
    );
    let partial: i64 = c.query_row("SELECT count(*) FROM pragma_index_list('assistant_commits') WHERE [unique]=1 AND partial=1", [], |r| r.get(0))?;
    assert_eq!(partial, 1);
    Ok(())
}

#[test]
fn g13_upgrade_keeps_history() -> rusqlite::Result<()> {
    let c = Connection::open_in_memory()?;
    for schema in [
        SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8,
        SCHEMA_V9, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12, SCHEMA_V13,
    ] {
        c.execute_batch(schema)?;
    }
    c.execute_batch("PRAGMA user_version=13;
 INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at) VALUES('tdo_old','原待办','','','open',1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');
 INSERT INTO assistant_sessions VALUES('s','旧',NULL,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');
 INSERT INTO assistant_messages VALUES('m','s','assistant',NULL,'消息','2026-01-01T00:00:00Z');
 INSERT INTO assistant_drafts VALUES('d','s','m','navigate','{}','committed','[]','2026-01-01T00:00:00Z');
 INSERT INTO assistant_commits VALUES('a','d','[]','[]','','2026-01-01T00:00:00Z',NULL,NULL);")?;
    let old = old_todo(&c)?;
    migrate(&c)?;
    migrate(&c)?;
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    assert_eq!(todo_repo::get(&c, "tdo_old")?, old);
    assert_eq!(assistant_repo::session(&c, "s")?.unwrap().title, "旧");
    let m = assistant_repo::messages(&c, "s", None)?;
    assert_eq!(m[0].text, "消息");
    assert!(m[0].results.is_empty());
    assert!(assistant_repo::draft(&c, "d")?.is_none());
    assert!(assistant_repo::commit(&c, "a")?.is_none());
    Ok(())
}

fn v14() -> rusqlite::Result<Connection> {
    let c = Connection::open_in_memory()?;
    for schema in [
        SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8,
        SCHEMA_V9, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12, SCHEMA_V13, SCHEMA_V14,
    ] {
        c.execute_batch(schema)?;
    }
    c.execute_batch(
        "PRAGMA user_version=14;
        INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at)
        VALUES ('tdo_a','旧待办','备注','','open',1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z'),
               ('tdo_b','另一条','','','open',2,'2026-01-02T00:00:00Z','2026-01-02T00:00:00Z')",
    )?;
    Ok(c)
}

#[test]
fn repeat_a1_a2_upgrade_and_rollback() -> rusqlite::Result<()> {
    let c = v14()?;
    c.execute_batch(
        "CREATE TEMP TABLE old AS SELECT * FROM todos;
        CREATE TABLE todo_occurrences(id TEXT)",
    )?;
    assert!(migrate(&c).is_err());
    assert_eq!(checked_version(&c)?, 14);
    assert!(c.prepare("SELECT repeat FROM todos").is_err());
    c.execute_batch("DROP TABLE todo_occurrences")?;
    migrate(&c)?;
    let n = c.total_changes();
    migrate(&c)?;
    assert_eq!(n, c.total_changes());
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    assert_eq!(
        c.query_row(
            "SELECT count(*) FROM (SELECT *, 'none',1,0,'todo',NULL,'[]',0 FROM old EXCEPT SELECT * FROM todos)",
            [],
            |r| r.get::<_, usize>(0)
        )?,
        0
    );
    assert_eq!(todo_repo::search(&c, "")?.len(), 2);
    assert!(sync_repo::list(&c)?.is_empty());
    Ok(())
}

#[test]
fn repeat_a3_latest_valid_fields() -> rusqlite::Result<()> {
    let c = v14()?;
    let done = serde_json::json!({"completed_at":"2026-02-28T00:00:00Z","completed_day":"2026-02-28","schedule":{"start":{"day":"2026-02-28"}}});
    for (n, patch) in [
        (
            2,
            serde_json::json!({"repeat":"weekly","occurrence:2026-02-21":null,"occurrence:2026-02-28":done}),
        ),
        (
            1,
            serde_json::json!({"repeat":"daily","occurrence:2026-02-21":done}),
        ),
        (
            3,
            serde_json::json!({"repeat":"bad","occurrence:2026-02-30":done,"occurrence:2026-02-28":{"schedule":{}}}),
        ),
    ] {
        c.execute("INSERT INTO sync_ops VALUES(?1,'dev',?1,'todo','tdo_a',?2,'remote',NULL,'2026-01-01T00:00:00Z')", [format!("{n:013}:00000:dev"),patch.to_string()])?;
    }
    let log = sync_repo::list(&c)?;
    migrate(&c)?;
    assert_eq!(sync_repo::list(&c)?, log);
    assert_eq!(
        todo_repo::get(&c, "tdo_a")?.unwrap().repeat,
        dashboard_domain::TodoRepeat::Weekly
    );
    assert_eq!(sync_repo::clocks(&c, "tdo_a")?.len(), 3);
    assert!(occurrence_repo::get(&c, "tdo_a", "2026-02-21")?.is_none());
    assert_eq!(
        serde_json::json!(occurrence_repo::get(&c, "tdo_a", "2026-02-28")?),
        serde_json::json!(dashboard_domain::TodoOccurrence {
            schedule: dashboard_domain::Schedule::on("2026-02-28"),
            completed_day: "2026-02-28".into(),
            completed_at: "2026-02-28T00:00:00Z".parse().unwrap()
        })
    );
    Ok(())
}

#[test]
fn s1_v15_preserves_sessions_and_messages() -> rusqlite::Result<()> {
    fn rows(c: &Connection) -> rusqlite::Result<Vec<Vec<rusqlite::types::Value>>> {
        let mut all = Vec::new();
        for sql in [
            "SELECT * FROM assistant_sessions ORDER BY rowid",
            "SELECT id,session_id,role,source,text,created_at,results FROM assistant_messages ORDER BY rowid",
        ] {
            let mut stmt = c.prepare(sql)?;
            let n = stmt.column_count();
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                all.push((0..n).map(|i| row.get(i)).collect::<rusqlite::Result<_>>()?);
            }
        }
        Ok(all)
    }
    let old = v14()?;
    old.execute_batch(SCHEMA_V15)?;
    old.execute_batch(
        "PRAGMA user_version=15;
        INSERT INTO assistant_sessions VALUES('s','旧','e','2026-01-01T00:00:00Z','2026-01-01T00:01:00Z');
        INSERT INTO assistant_messages VALUES
        ('u','s','user','voice','问','2026-01-01T00:00:00Z','[]'),
        ('a','s','assistant',NULL,'答','2026-01-01T00:01:00Z','[{\"result_id\":\"r\",\"action\":\"todo.search\",\"title\":\"搜索\",\"rows\":[],\"more\":0}]');",
    )?;
    let before = rows(&old)?;
    let path = std::env::temp_dir().join(dashboard_domain::new_id("v15"));
    old.execute("VACUUM INTO ?1", [path.to_str().unwrap()])?;
    for _ in 0..2 {
        let c = open(&path)?;
        assert_eq!(checked_version(&c)?, MAX_VERSION);
        assert_eq!(rows(&c)?, before);
        assert_eq!(
            c.query_row("SELECT count(process) FROM assistant_messages", [], |r| {
                r.get::<_, usize>(0)
            })?,
            0
        );
        let messages = assistant_repo::messages(&c, "s", None)?;
        assert_eq!(messages[1].results[0].title, "搜索");
        assert!(messages
            .iter()
            .all(|m| serde_json::json!(m).get("process").is_none()));
    }
    std::fs::remove_file(path).unwrap();
    Ok(())
}

#[test]
fn d9_v17_preserves_v16_rows_and_process() -> rusqlite::Result<()> {
    let c = v14()?;
    c.execute_batch(SCHEMA_V15)?;
    c.execute_batch(SCHEMA_V16)?;
    c.execute_batch("PRAGMA user_version=16;
      INSERT INTO assistant_sessions VALUES('s','旧','e','2026-01-01T00:00:00Z','2026-01-01T00:01:00Z');
      INSERT INTO assistant_messages VALUES('m','s','assistant',NULL,'答','2026-01-01T00:00:00Z','[]','{}');")?;
    let rows = || -> rusqlite::Result<Vec<Vec<rusqlite::types::Value>>> {
        let mut result = vec![];
        for table in ["assistant_sessions", "assistant_messages"] {
            let mut stmt = c.prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))?;
            let n = stmt.column_count();
            for row in stmt.query_map([], |r| {
                (0..n).map(|i| r.get(i)).collect::<rusqlite::Result<_>>()
            })? {
                result.push(row?)
            }
        }
        Ok(result)
    };
    let before = rows()?;
    migrate(&c)?;
    migrate(&c)?;
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    assert_eq!(rows()?, before);
    Ok(())
}

#[test]
fn a1_v18_defaults_preserve_every_column() -> rusqlite::Result<()> {
    let c = v14()?;
    for schema in [SCHEMA_V15, SCHEMA_V16, SCHEMA_V17] {
        c.execute_batch(schema)?;
    }
    for rule in ["none", "daily", "weekly", "monthly", "yearly"] {
        c.execute("INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at,repeat)
          VALUES (?1,'旧标题','备注','2026-12-01','open',2,'2026-01-02T00:00:00Z','2026-01-03T00:00:00Z',?1)",[rule])?;
    }
    c.execute_batch("PRAGMA user_version=17; CREATE TEMP TABLE old AS SELECT * FROM todos")?;
    migrate(&c)?;
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    assert_eq!(
        c.query_row(
            "SELECT count(*) FROM (SELECT *,1,0,'todo',NULL,'[]',0 FROM old EXCEPT SELECT * FROM todos)",
            [],
            |r| r.get::<_, usize>(0)
        )?,
        0
    );
    let mut row = todo_repo::get(&c, "weekly")?.unwrap();
    row.repeat_interval = 2;
    row.repeat_weekdays = vec![3, 7];
    todo_repo::save(&c, &row)?;
    assert_eq!(todo_repo::get(&c, "weekly")?, Some(row));
    assert_eq!(
        c.query_row(
            "SELECT repeat_weekdays FROM todos WHERE id='weekly'",
            [],
            |r| r.get::<_, u8>(0)
        )?,
        68
    );
    Ok(())
}
#[path = "../tests/support/kind.rs"]
mod kind_fixture;

fn v18() -> rusqlite::Result<Connection> {
    let c = Connection::open_in_memory()?;
    for schema in [
        SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8,
        SCHEMA_V9, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12, SCHEMA_V13, SCHEMA_V14, SCHEMA_V15,
        SCHEMA_V16, SCHEMA_V17, SCHEMA_V18,
    ] {
        c.execute_batch(schema)?;
    }
    c.pragma_update(None, "user_version", 18)?;
    Ok(c)
}

fn unchanged(c: &Connection, old: &str, table: &str) -> rusqlite::Result<()> {
    let columns = c
        .prepare(&format!("SELECT * FROM {old}"))?
        .column_names()
        .join(",");
    for (a, b) in [(old, table), (table, old)] {
        let sql = format!(
            "SELECT count(*) FROM (SELECT {columns} FROM {a} EXCEPT SELECT {columns} FROM {b})"
        );
        assert_eq!(
            c.query_row(&sql, [], |r| r.get::<_, usize>(0))?,
            0,
            "{a} 对 {b}"
        );
    }
    Ok(())
}

#[test]
fn kind_a1_v18_preserves_m1_to_m21() -> rusqlite::Result<()> {
    let c = v18()?;
    kind_fixture::seed_v18(&c)?;
    c.execute_batch(
        "CREATE TEMP TABLE old AS SELECT * FROM todos;
        CREATE TEMP TABLE old_records AS SELECT * FROM todo_occurrences;",
    )?;
    migrate(&c)?;
    unchanged(&c, "old", "todos")?;
    unchanged(&c, "old_records", "todo_occurrences")?;
    for n in 1..=21 {
        let id = format!("M{n}");
        let actual = c.query_row(
            "SELECT kind,color,reminders FROM todos WHERE id=?1",
            [&id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )?;
        let kind = if matches!(n, 8..=12 | 18 | 20) {
            "event"
        } else {
            "todo"
        };
        let reminders = match n {
            15 => "[15]",
            16 => "[0]",
            _ => "[]",
        };
        assert_eq!(actual, (kind.into(), None, reminders.into()), "{id}");
    }
    Ok(())
}

#[test]
fn kind_a2_no_log_changes() -> rusqlite::Result<()> {
    let c = v18()?;
    kind_fixture::seed_v18(&c)?;
    c.execute_batch("INSERT INTO activity_log VALUES('a','2026-12-01T00:00:00Z','cli','create','todo','M8','{}');
      INSERT INTO sync_ops VALUES('op','dev','0000000000001:00000:dev','todo','M8','{\"title\":\"旧条目8\"}','local',NULL,'2026-12-01T00:00:00Z');
      INSERT INTO sync_field_clock VALUES('M8','title','0000000000001:00000:dev')")?;
    let tables = ["sync_ops", "sync_field_clock", "activity_log"];
    for t in tables {
        c.execute_batch(&format!("CREATE TEMP TABLE old_{t} AS SELECT * FROM {t}"))?;
    }
    migrate(&c)?;
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    for t in tables {
        unchanged(&c, &format!("old_{t}"), t)?;
    }
    Ok(())
}

fn skipped(c: &Connection, id: &str, n: u32, patch: serde_json::Value) -> rusqlite::Result<()> {
    c.execute("INSERT INTO sync_ops VALUES(?1,'dev',?1,'todo',?2,?3,'remote',NULL,'2026-12-01T00:00:00Z')",
     [format!("{n:013}:00000:dev"),id.into(),patch.to_string()])?;
    Ok(())
}

#[test]
fn kind_a3_atomic_retry_and_ceiling() -> rusqlite::Result<()> {
    let c = v18()?;
    kind_fixture::seed_v18(&c)?;
    skipped(&c, "M8", 1, serde_json::json!({"kind":"todo"}))?;
    c.execute_batch(
        "CREATE TEMP TRIGGER reject_clock BEFORE INSERT ON sync_field_clock
      BEGIN SELECT RAISE(ABORT,'拒绝补读'); END;",
    )?;
    assert!(migrate(&c).is_err());
    assert_eq!(checked_version(&c)?, 18);
    for col in ["kind", "color", "reminders"] {
        assert!(c.prepare(&format!("SELECT {col} FROM todos")).is_err());
    }
    c.execute_batch("DROP TRIGGER reject_clock")?;
    migrate(&c)?;
    assert_eq!(checked_version(&c)?, MAX_VERSION);
    let changes = c.total_changes();
    migrate(&c)?;
    assert_eq!(changes, c.total_changes());
    c.pragma_update(None, "user_version", MAX_VERSION + 1)?;
    assert!(migrate(&c).is_err());
    Ok(())
}

#[test]
fn kind_a4_latest_valid_per_field() -> rusqlite::Result<()> {
    use serde_json::json;
    let c = v18()?;
    kind_fixture::seed_v18(&c)?;
    for (n, p) in [
        (
            3,
            json!({"kind":"event","color":"#AEDC12","reminders":[0,15,527040]}),
        ),
        (1, json!({"kind":"todo","color":"#000000","reminders":[1]})),
        (4, json!({"kind":"note","color":"blue","reminders":[-1]})),
        (5, json!({"reminders":[1,2,3,4,5,6]})),
        (6, json!({"reminders":[15,0]})),
        (7, json!({"reminders":[1,1]})),
        (8, json!({"reminders":[527041]})),
        (9, json!({"reminders":[1.5]})),
        (10, json!({"reminders":null})),
    ] {
        skipped(&c, "M1", n, p)?;
    }
    skipped(
        &c,
        "M2",
        11,
        json!({"color":"#FFFFFF","reminders":[5],"kind":"event"}),
    )?;
    skipped(&c, "M2", 12, json!({"color":null,"reminders":[]}))?;
    c.execute_batch("INSERT INTO sync_field_clock VALUES('M2','kind','0000000000013:00000:dev')")?;
    let log = sync_repo::list(&c)?;
    migrate(&c)?;
    assert_eq!(sync_repo::list(&c)?, log);
    let clocks = sync_repo::clocks(&c, "M1")?;
    for key in ["kind", "color", "reminders"] {
        assert_eq!(clocks[key].0, "0000000000003:00000:dev");
    }
    let clocks = sync_repo::clocks(&c, "M2")?;
    assert_eq!(clocks["kind"].0, "0000000000013:00000:dev");
    for key in ["color", "reminders"] {
        assert_eq!(clocks[key].0, "0000000000012:00000:dev");
    }
    let fields = |id: &str| {
        c.query_row(
            "SELECT kind,color,reminders FROM todos WHERE id=?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
    };
    assert_eq!(
        fields("M1")?,
        (
            "event".into(),
            Some("#AEDC12".into()),
            "[0,15,527040]".into()
        )
    );
    assert_eq!(fields("M2")?, ("todo".into(), None, "[]".into()));
    Ok(())
}

#[test]
fn kind_a5_explicit_todo_wins_over_dates() -> rusqlite::Result<()> {
    let c = v18()?;
    kind_fixture::seed_v18(&c)?;
    skipped(&c, "M8", 1, serde_json::json!({"kind":"todo"}))?;
    migrate(&c)?;
    assert_eq!(
        c.query_row("SELECT kind FROM todos WHERE id='M8'", [], |r| r
            .get::<_, String>(0))?,
        "todo"
    );
    assert!(sync_repo::clocks(&c, "M8")?.contains_key("kind"));
    Ok(())
}

#[test]
fn kind_a7_defaults_and_check() -> rusqlite::Result<()> {
    let c = v18()?;
    migrate(&c)?;
    c.execute_batch(
        "INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at)
      VALUES('a','标题','','','open',1,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')",
    )?;
    assert!(c.query_row(
        "SELECT kind='todo' AND color IS NULL AND reminders='[]' FROM todos",
        [],
        |r| r.get::<_, bool>(0)
    )?);
    assert_eq!(
        c.execute("UPDATE todos SET kind='note'", [])
            .unwrap_err()
            .sqlite_error_code(),
        Some(rusqlite::ErrorCode::ConstraintViolation)
    );
    Ok(())
}

// 只回放 023 的三个存储字段。在线合并由切片 3 接入。
#[test]
fn kind_a6_upgrade_matches_field_replay() -> rusqlite::Result<()> {
    use dashboard_domain::TodoKindField;
    use serde_json::json;
    let old = v18()?;
    let fresh = Connection::open_in_memory()?;
    migrate(&fresh)?;
    for c in [&old, &fresh] {
        c.execute_batch(
            "INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at)
           VALUES('a','标题','','','open',1,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z'),
           ('b','标题二','','','open',2,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')",
        )?;
    }
    skipped(
        &old,
        "a",
        3,
        json!({"kind":"event","color":"#123ABC","reminders":[0,60]}),
    )?;
    skipped(
        &old,
        "a",
        2,
        json!({"kind":"todo","color":null,"reminders":[1]}),
    )?;
    skipped(&old, "b", 4, json!({"kind":"todo","reminders":[30]}))?;
    skipped(&old, "b", 5, json!({"color":"#FFFFFF","reminders":[30,30]}))?;
    migrate(&old)?;
    for op in sync_repo::list(&old)? {
        sync_repo::append(&fresh, &op, "remote")?;
        let id = &op.entity_id;
        let mut row = todo_repo::get(&fresh, id)?.unwrap();
        let clocks = sync_repo::clocks(&fresh, id)?;
        for (field, v) in op.patch.as_object().unwrap() {
            if clocks.get(field).is_some_and(|h| h >= &op.hlc) {
                continue;
            }
            let Some(value) = TodoKindField::from_sync(field, v) else {
                continue;
            };
            match value {
                TodoKindField::Kind(k) => row.kind = k,
                TodoKindField::Color(c) => row.color = c,
                TodoKindField::Reminders(r) => row.reminders = r,
            }
            sync_repo::set_clock(&fresh, id, field, &op.hlc)?;
        }
        todo_repo::save(&fresh, &row)?;
    }
    for id in ["a", "b"] {
        let row = todo_repo::get(&old, id)?.unwrap();
        assert_eq!(todo_repo::get(&fresh, id)?.as_ref(), Some(&row));
        assert_eq!(sync_repo::clocks(&old, id)?, sync_repo::clocks(&fresh, id)?);
        let mut copy = row.clone();
        copy.id = format!("{id}_copy");
        todo_repo::save(&fresh, &copy)?;
        assert_eq!(todo_repo::get(&fresh, &copy.id)?.as_ref(), Some(&copy));
    }
    Ok(())
}

#[test]
fn kind_a8_sql_events() -> rusqlite::Result<()> {
    let c = Connection::open_in_memory()?;
    migrate(&c)?;
    kind_fixture::as_v18(&c)?;
    kind_fixture::seed_v18(&c)?;
    kind_fixture::add_deleted_child_case(&c)?;
    migrate(&c)?;
    assert_eq!(
        kind_fixture::sql_events(&c, todo_repo::EFFECTIVE_EVENT_SQL)?,
        ["M8", "M9", "M10", "M11", "M18", "M20", "M22"]
    );
    Ok(())
}

#[test]
fn t21_v19_preserves_rows_and_recovers_latest_valid_alarm() -> rusqlite::Result<()> {
    let c = v18()?;
    kind_fixture::seed_v18(&c)?;
    c.execute_batch(SCHEMA_V19)?;
    c.execute_batch("PRAGMA user_version=19; UPDATE todos SET reminders='[0]' WHERE id='M8'; CREATE TEMP TABLE original AS SELECT * FROM todos")?;
    for (n, id, value) in [
        (1, "M8", serde_json::json!(false)),
        (2, "M8", serde_json::json!(true)),
        (3, "M8", serde_json::json!(1)),
        (4, "M15", serde_json::json!(true)),
        (5, "M7", serde_json::json!(true)),
    ] {
        skipped(&c, id, n, serde_json::json!({"remind_alarm":value}))?;
    }
    migrate(&c)?;
    migrate(&c)?;
    unchanged(&c, "original", "todos")?;
    assert_eq!(checked_version(&c)?, 21);
    assert_eq!(
        sync_repo::clocks(&c, "M8")?["remind_alarm"].0,
        "0000000000002:00000:dev"
    );
    for id in ["M8", "M15", "M7", "M9"] {
        assert_eq!(todo_repo::get(&c, id)?.unwrap().remind_alarm, id == "M8");
    }
    system_link_repo::clear(&c)?;
    Ok(())
}

#[test]
fn t34_upgrade_v20_preserves_data_and_clears_skips() -> rusqlite::Result<()> {
    let c = v18()?;
    kind_fixture::seed_v18(&c)?;
    c.execute_batch(SCHEMA_V19)?;
    c.execute_batch(system_link_repo::SCHEMA_V20_TODOS)?;
    c.execute_batch(system_link_repo::SCHEMA_V20)?;
    c.execute_batch("PRAGMA user_version=20; CREATE TEMP TABLE original AS SELECT * FROM todos")?;
    let key = system_link_repo::Key::todo("M8");
    system_link_repo::enqueue(&c, &key)?;
    migrate(&c)?;
    migrate(&c)?;
    unchanged(&c, "original", "todos")?;
    assert_eq!(checked_version(&c)?, 21);
    assert!(system_link_repo::queued(&c, &key)?);
    system_link_repo::skip_day(&c, "a", "7", chrono::Utc::now())?;
    assert!(system_link_repo::day_skipped(&c, "a", "7")?);
    assert!(!system_link_repo::day_skipped(&c, "b", "7")?);
    system_link_repo::clear(&c)?;
    assert!(!system_link_repo::day_skipped(&c, "a", "7")?);
    Ok(())
}
