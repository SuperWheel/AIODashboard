use rusqlite::Connection;

pub fn reject_reply(c: &Connection) {
    // FAIL 保留本语句已插入的行，只有事务回滚才能撤销。
    c.execute_batch(
        "CREATE TRIGGER reject_reply AFTER INSERT ON assistant_messages WHEN NEW.role='assistant'
         BEGIN SELECT RAISE(FAIL,'模拟回复写入失败'); END;",
    )
    .unwrap();
}

pub fn allow_reply(c: &Connection) {
    c.execute_batch("DROP TRIGGER reject_reply").unwrap();
}

pub fn replace_process(c: &Connection, message_id: &str, raw: &str) {
    assert_eq!(
        c.execute(
            "UPDATE assistant_messages SET process=?1 WHERE id=?2",
            [raw, message_id],
        )
        .unwrap(),
        1
    );
}
