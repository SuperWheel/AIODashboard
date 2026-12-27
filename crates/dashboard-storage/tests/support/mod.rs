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
