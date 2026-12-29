//! 消息元数据与附件内容分开读取，列表和 CLI 不加载文件正文。
use crate::timeutil::write_time;
use chrono::{DateTime, Utc};
use dashboard_domain::{AssistantAttachment as Attachment, AssistantAttachmentKind};
use rusqlite::{params, Connection, Error, OptionalExtension, Result, Row};

pub struct Entry {
    pub meta: Attachment,
    pub message_id: Option<String>,
    pub hash: Option<String>,
    pub content: Option<String>,
}
const META: &str = "id,kind,name,mime,size_bytes,width,height";
fn meta(row: &Row) -> Result<Attachment> {
    Ok(Attachment {
        attachment_id: row.get(0)?,
        kind: match row.get::<_, String>(1)?.as_str() {
            "image" => AssistantAttachmentKind::Image,
            "text" => AssistantAttachmentKind::Text,
            _ => return Err(Error::InvalidQuery),
        },
        name: row.get(2)?,
        mime: row.get(3)?,
        size_bytes: row.get(4)?,
        width: row.get(5)?,
        height: row.get(6)?,
        missing: false,
    })
}
pub fn insert(
    c: &Connection,
    a: &Attachment,
    hash: Option<&str>,
    content: Option<&str>,
    now: DateTime<Utc>,
) -> Result<()> {
    let kind = match a.kind {
        AssistantAttachmentKind::Image => "image",
        AssistantAttachmentKind::Text => "text",
    };
    c.execute(
        &format!(
            "INSERT INTO assistant_attachments ({META},sha256,content,created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?)"
        ),
        params![
            a.attachment_id,
            kind,
            a.name,
            a.mime,
            a.size_bytes,
            a.width,
            a.height,
            hash,
            content,
            write_time(now)
        ],
    )?;
    Ok(())
}
pub fn list(c: &Connection, message: &str) -> Result<Vec<Attachment>> {
    let mut stmt = c.prepare_cached(&format!(
        "SELECT {META} FROM assistant_attachments WHERE message_id=? ORDER BY position"
    ))?;
    let rows = stmt.query_map([message], meta)?;
    rows.collect()
}
pub fn get(c: &Connection, id: &str) -> Result<Option<Entry>> {
    c.query_row(
        &format!("SELECT {META},message_id,sha256,content FROM assistant_attachments WHERE id=?"),
        [id],
        |r| {
            Ok(Entry {
                meta: meta(r)?,
                message_id: r.get(7)?,
                hash: r.get(8)?,
                content: r.get(9)?,
            })
        },
    )
    .optional()
}
pub fn bind(c: &Connection, id: &str, message: &str, position: usize) -> Result<bool> {
    let changed = c.execute(
        "UPDATE assistant_attachments SET message_id=?,position=? WHERE id=? AND message_id IS NULL",
        params![message, position, id],
    )?;
    Ok(changed == 1)
}
pub fn remove_pending(c: &Connection, id: Option<&str>) -> Result<usize> {
    c.execute(
        "DELETE FROM assistant_attachments WHERE message_id IS NULL AND (?1 IS NULL OR id=?1)",
        [id],
    )
}
pub fn referenced(c: &Connection, hash: &str) -> Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM assistant_attachments WHERE sha256=?)",
        [hash],
        |r| r.get(0),
    )
}
pub fn session_hashes(c: &Connection, id: &str) -> Result<Vec<String>> {
    let mut stmt = c.prepare(
        "SELECT DISTINCT a.sha256 FROM assistant_attachments a
         JOIN assistant_messages m ON m.id=a.message_id
         WHERE m.session_id=? AND a.sha256 IS NOT NULL",
    )?;
    let rows = stmt.query_map([id], |r| r.get(0))?;
    rows.collect()
}
