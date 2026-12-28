use rusqlite::Connection;

/// 从空的测试库退掉 V15，以便用同一批操作对照升级和回放。
pub fn as_v14(c: &Connection) {
    c.execute_batch(
        "DROP TABLE todo_occurrences;
        ALTER TABLE todos DROP COLUMN repeat;
        PRAGMA user_version=14;",
    )
    .unwrap();
}
