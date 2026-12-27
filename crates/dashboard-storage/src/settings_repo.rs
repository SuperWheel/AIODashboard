use rusqlite::{params, Connection, OptionalExtension, Result};

pub fn get(c: &Connection, key: &str) -> Result<Option<String>> {
    c.query_row("SELECT value FROM app_settings WHERE key=?1", [key], |r| {
        r.get(0)
    })
    .optional()
}

pub fn set(c: &Connection, key: &str, value: &str) -> Result<()> {
    c.execute(
        "INSERT INTO app_settings(key,value,updated_at) VALUES (?1,?2,?3)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        params![key, value, crate::timeutil::write_time(chrono::Utc::now())],
    )?;
    Ok(())
}

pub fn updated_at(c: &Connection, key: &str) -> Result<Option<chrono::DateTime<chrono::Utc>>> {
    c.query_row(
        "SELECT updated_at FROM app_settings WHERE key=?1",
        [key],
        |r| crate::timeutil::read_time(r, 0),
    )
    .optional()
}
