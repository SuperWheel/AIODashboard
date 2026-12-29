use rusqlite::Connection;

pub fn v10() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(include_str!("v10.sql")).unwrap();
    c
}

pub fn observe_snapshots(c: &Connection) {
    c.execute_batch("CREATE TEMP TABLE refreshes(n INTEGER);
 CREATE TEMP TRIGGER new_snapshot AFTER INSERT ON widget_snapshots BEGIN INSERT INTO refreshes VALUES(1); END;
 CREATE TEMP TRIGGER changed_snapshot AFTER UPDATE ON widget_snapshots BEGIN INSERT INTO refreshes VALUES(1); END;").unwrap();
}

pub fn refreshes(c: &Connection) -> usize {
    c.query_row("SELECT COUNT(*) FROM refreshes", [], |r| r.get(0))
        .unwrap()
}

pub fn block_assistant_write(c: &Connection, audit: bool) {
    let trigger = if audit {
        "CREATE TEMP TRIGGER reject_write BEFORE INSERT ON activity_log
        BEGIN SELECT RAISE(ABORT,'拒绝留痕'); END;"
    } else {
        "CREATE TEMP TRIGGER reject_write BEFORE INSERT ON todos WHEN NEW.title='第二条'
        BEGIN SELECT RAISE(ABORT,'拒绝第二条'); END;"
    };
    c.execute_batch(trigger).unwrap();
}

pub fn unblock_assistant_write(c: &Connection) {
    c.execute_batch("DROP TRIGGER reject_write").unwrap();
}

pub fn assistant_counts(c: &Connection) -> [usize; 4] {
    [
        "assistant_sessions",
        "assistant_messages",
        "assistant_drafts",
        "assistant_commits",
    ]
    .map(|table| {
        c.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    })
}

pub fn reject_calendar_queue(c: &Connection) {
    c.execute_batch(
        "CREATE TEMP TRIGGER reject_queue BEFORE INSERT ON system_sync_queue
        BEGIN SELECT RAISE(ABORT,'拒绝登记'); END;",
    )
    .unwrap();
}
