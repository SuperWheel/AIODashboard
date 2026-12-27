use crate::timeutil::{read_time, read_time_opt, write_time};
use dashboard_domain::Tag;
use rusqlite::{params, Connection, OptionalExtension, Result, Row};

const COLS: &str = "id,name,color,sort_order,created_at,updated_at,deleted_at";

fn map(r: &Row) -> Result<Tag> {
    Ok(Tag {
        id: r.get(0)?,
        name: r.get(1)?,
        color: r.get(2)?,
        sort_order: r.get(3)?,
        created_at: read_time(r, 4)?,
        updated_at: read_time(r, 5)?,
        deleted_at: read_time_opt(r, 6)?,
    })
}

pub fn get(c: &Connection, id: &str) -> Result<Option<Tag>> {
    c.query_row(&format!("SELECT {COLS} FROM tags WHERE id=?1"), [id], map)
        .optional()
}

/// 恢复标签也需要匹配已删除的编号。
pub fn suffix_ids(c: &Connection, suffix: &str) -> Result<Vec<String>> {
    let mut stmt = c.prepare("SELECT id FROM tags WHERE substr(id,-length(?1))=?1 LIMIT 2")?;
    let rows = stmt.query_map([suffix], |r| r.get(0))?;
    rows.collect()
}

pub fn list(c: &Connection) -> Result<Vec<Tag>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM tags WHERE deleted_at IS NULL ORDER BY sort_order,created_at,id"
    ))?;
    let rows = stmt.query_map([], map)?;
    rows.collect()
}

pub fn save(c: &Connection, t: &Tag) -> Result<()> {
    let sql=format!("INSERT INTO tags ({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,color=excluded.color,sort_order=excluded.sort_order,
        created_at=excluded.created_at,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at");
    c.execute(
        &sql,
        params![
            t.id,
            t.name,
            t.color,
            t.sort_order,
            write_time(t.created_at),
            write_time(t.updated_at),
            t.deleted_at.map(write_time),
        ],
    )?;
    Ok(())
}
