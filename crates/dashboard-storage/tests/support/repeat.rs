use rusqlite::Connection;

/// 将测试库还原到 V14，以便用同一批操作对照升级和回放。
pub fn as_v14(c: &Connection) {
    as_v17(c);
    c.execute_batch(
        "DROP TABLE assistant_attachments;
        ALTER TABLE assistant_messages DROP COLUMN process;
        DROP TABLE todo_occurrences;
        ALTER TABLE todos DROP COLUMN repeat;
        PRAGMA user_version=14;",
    )
    .unwrap();
}

pub fn as_v17(c: &Connection) {
    c.execute_batch(
        "DROP TABLE system_day_skips;
        DROP TABLE system_sync_queue;
        DROP TABLE system_sync_conflicts;
        DROP TABLE system_calendar_links;
        ALTER TABLE todos DROP COLUMN remind_alarm;
        ALTER TABLE todos DROP COLUMN kind;
        ALTER TABLE todos DROP COLUMN color;
        ALTER TABLE todos DROP COLUMN reminders;
        ALTER TABLE todos DROP COLUMN repeat_interval;
        ALTER TABLE todos DROP COLUMN repeat_weekdays;
        PRAGMA user_version=17;",
    )
    .unwrap();
}
