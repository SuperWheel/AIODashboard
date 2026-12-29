use rusqlite::{types::Value, Connection};

pub fn v11(c: &Connection) {
    c.execute_batch(include_str!("v11.sql")).unwrap();
}

pub fn version(c: &Connection) -> i64 {
    c.pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap()
}

pub fn old_rows(c: &Connection) -> Vec<Vec<Value>> {
    let mut rows = Vec::new();
    for table in [
        "todos",
        "tags",
        "todo_attachments",
        "sync_ops",
        "sync_field_clock",
        "app_settings",
    ] {
        let mut stmt = c
            .prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))
            .unwrap();
        let n = stmt.column_count()
            - [
                "repeat",
                "repeat_interval",
                "repeat_weekdays",
                "kind",
                "color",
                "reminders",
                "remind_alarm",
            ]
            .iter()
            .filter(|name| table == "todos" && stmt.column_names().contains(name))
            .count();
        let data = stmt
            .query_map([], |r| {
                (0..n)
                    .map(|i| r.get(i))
                    .collect::<rusqlite::Result<Vec<_>>>()
            })
            .unwrap();
        rows.extend(data.map(Result::unwrap));
    }
    rows
}
