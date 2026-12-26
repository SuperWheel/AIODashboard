use dashboard_domain::{AttachmentKind, AttachmentMeta, TodoAttachment};
use rusqlite::{params, Connection, OptionalExtension, Result, Row};

use crate::timeutil::{read_time, read_time_opt, write_time};

const COLS:&str="id,todo_id,kind,url,title,blob_sha256,mime,size_bytes,width,height,sort_order,created_at,deleted_at";

fn map(r: &Row) -> Result<TodoAttachment> {
    Ok(TodoAttachment {
        id: r.get(0)?,
        meta: AttachmentMeta {
            todo_id: r.get(1)?,
            kind: match r.get::<_, String>(2)?.as_str() {
                "link" => AttachmentKind::Link,
                "image" => AttachmentKind::Image,
                _ => return Err(rusqlite::Error::InvalidQuery),
            },
            url: r.get(3)?,
            title: r.get(4)?,
            blob_sha256: r.get(5)?,
            mime: r.get(6)?,
            size_bytes: r.get(7)?,
            width: r.get(8)?,
            height: r.get(9)?,
        },
        sort_order: r.get(10)?,
        created_at: read_time(r, 11)?,
        deleted_at: read_time_opt(r, 12)?,
    })
}

pub fn save(c: &Connection, a: &TodoAttachment) -> Result<()> {
    let m = &a.meta;
    let kind = match m.kind {
        AttachmentKind::Link => "link",
        AttachmentKind::Image => "image",
    };
    c.execute(&format!("INSERT INTO todo_attachments ({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
        ON CONFLICT(id) DO UPDATE SET todo_id=excluded.todo_id,kind=excluded.kind,url=excluded.url,title=excluded.title,
        blob_sha256=excluded.blob_sha256,mime=excluded.mime,size_bytes=excluded.size_bytes,width=excluded.width,
        height=excluded.height,sort_order=excluded.sort_order,created_at=excluded.created_at,deleted_at=excluded.deleted_at"),
        params![a.id,m.todo_id,kind,m.url,m.title,m.blob_sha256,m.mime,m.size_bytes,m.width,m.height,a.sort_order,write_time(a.created_at),a.deleted_at.map(write_time)])?;
    Ok(())
}

pub fn get(c: &Connection, id: &str) -> Result<Option<TodoAttachment>> {
    c.query_row(
        &format!("SELECT {COLS} FROM todo_attachments WHERE id=?1"),
        [id],
        map,
    )
    .optional()
}

pub fn suffix_ids(c: &Connection, suffix: &str) -> Result<Vec<String>> {
    let mut stmt =
        c.prepare("SELECT id FROM todo_attachments WHERE substr(id,-length(?1))=?1 LIMIT 2")?;
    let rows = stmt.query_map([suffix], |r| r.get(0))?;
    rows.collect()
}

pub fn list(c: &Connection, todo_id: &str) -> Result<Vec<TodoAttachment>> {
    let mut stmt=c.prepare(&format!("SELECT {COLS} FROM todo_attachments WHERE todo_id=?1 AND deleted_at IS NULL ORDER BY sort_order,created_at,id"))?;
    let rows = stmt.query_map([todo_id], map)?;
    rows.collect()
}

pub fn image_hashes(c: &Connection) -> Result<Vec<String>> {
    let mut stmt = c.prepare(
        "SELECT DISTINCT blob_sha256 FROM todo_attachments
        WHERE kind='image' AND blob_sha256 IS NOT NULL AND deleted_at IS NULL ORDER BY blob_sha256",
    )?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    rows.collect()
}

/// 未移除的链接数与图片数。
pub fn counts(c: &Connection, todo_id: &str) -> Result<(usize, usize)> {
    c.query_row(
        "SELECT COALESCE(SUM(kind='link'),0), COALESCE(SUM(kind='image'),0)
        FROM todo_attachments WHERE todo_id=?1 AND deleted_at IS NULL",
        [todo_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
}
