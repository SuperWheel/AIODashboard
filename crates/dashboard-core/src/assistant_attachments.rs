//! 助手私有附件。暂存与绑定分开，发出后不可重绑；从不进入待办的同步队列。
use crate::{
    assistant_provider::{ErrorCode::*, ProviderResult},
    blob_store, todo_service, CoreError, CoreResult,
};
use chrono::Utc;
use dashboard_domain::{
    id_prefix, new_id, Actor, AssistantAttachment as Attachment,
    AssistantAttachmentKind::{Image, Text},
};
use dashboard_storage::{activity_repo, assistant_attachment_repo as repo, with_tx};
use rusqlite::Connection;
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

pub const MAX_IMAGES: usize = 4;
pub const MAX_FILES: usize = 4;
pub const SESSION_IMAGES: usize = 8;
const MAX_CHARS: usize = 20_000;

fn root(c: &Connection) -> CoreResult<PathBuf> {
    c.path()
        .and_then(|p| Path::new(p).parent())
        .map(|p| p.join("assistant"))
        .ok_or_else(|| CoreError::Unavailable("没有本地附件目录".into()))
}
fn record(tx: &Connection, action: &str, id: Option<&str>) -> CoreResult<()> {
    activity_repo::record(
        tx,
        Utc::now(),
        Actor::User,
        action,
        "assistant_attachment",
        id,
        &serde_json::json!({}),
    )?;
    Ok(())
}
fn name(raw: &str) -> ProviderResult<String> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 1024 || s.contains(['/', '\\']) || s.chars().any(char::is_control)
    {
        return Err(AttachmentInvalid);
    }
    Ok(s.into())
}

// inspect 只检查图片头。再逐段检查画布 JPEG 的帧、扫描数据和结束标记，拒绝 APP1（EXIF/XMP）。
fn jpeg_segments(bytes: &[u8]) -> bool {
    let mut i = 2;
    let (mut frame, mut quant, mut huffman, mut scan) = (false, false, false, false);
    while bytes.get(i) == Some(&255) {
        while bytes.get(i) == Some(&255) {
            i += 1
        }
        let Some(&marker) = bytes.get(i) else {
            return false;
        };
        i += 1;
        if marker == 0xd9 {
            return scan && i == bytes.len();
        }
        let Some(&[hi, lo]) = bytes.get(i..i + 2) else {
            return false;
        };
        let len = u16::from_be_bytes([hi, lo]) as usize;
        if len < 2 || i + len > bytes.len() {
            return false;
        }
        let data = &bytes[i + 2..i + len];
        i += len;
        match marker {
            0xe1 | 0xd8 | 0 | 0xd0..=0xd7 => return false,
            0xc0..=0xc2 => {
                if frame || data.len() < 9 || data.len() != 6 + 3 * data[5] as usize {
                    return false;
                }
                frame = true;
            }
            0xdb => quant = data.len() >= 65,
            0xc4 => huffman = data.len() >= 18,
            0xda => {
                if !frame
                    || !quant
                    || !huffman
                    || data.len() < 6
                    || data.len() != 4 + 2 * data[0] as usize
                {
                    return false;
                }
                scan = true;
                let start = i;
                while i < bytes.len() {
                    if bytes[i] != 255 {
                        i += 1
                    } else if matches!(bytes.get(i + 1), Some(0 | 0xd0..=0xd7)) {
                        i += 2
                    } else {
                        break;
                    }
                }
                if i == start {
                    return false;
                }
            }
            _ => {}
        }
    }
    false
}

pub fn add_image(c: &Connection, bytes: &[u8], raw: &str) -> ProviderResult<Attachment> {
    if bytes.len() > 768 * 1024 {
        return Err(AttachmentTooLarge);
    }
    let info = blob_store::inspect(bytes).map_err(|_| AttachmentInvalid)?;
    if info.mime != "image/jpeg" {
        return Err(AttachmentInvalid);
    }
    if info.width.max(info.height) > 2048 {
        return Err(AttachmentTooLarge);
    }
    if !jpeg_segments(bytes) {
        return Err(AttachmentInvalid);
    }
    let a = Attachment {
        attachment_id: new_id(id_prefix::ASSISTANT_ATTACHMENT),
        kind: Image,
        name: if raw.trim().is_empty() {
            "图片".into()
        } else {
            name(raw)?
        },
        mime: info.mime.into(),
        size_bytes: info.size_bytes,
        width: Some(info.width),
        height: Some(info.height),
        missing: false,
    };
    todo_service::write(c, |tx| {
        blob_store::put_verified(&root(tx)?, &info.sha256, bytes)?;
        repo::insert(tx, &a, Some(&info.sha256), None, Utc::now())?;
        record(tx, "assistant.attachment.add", Some(&a.attachment_id))
    })?;
    Ok(a)
}

pub fn add_text(c: &Connection, text: &str, raw: &str) -> ProviderResult<Attachment> {
    let name = name(raw)?;
    let mime = match name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("txt") => "text/plain",
        Some("md") => "text/markdown",
        Some("csv") => "text/csv",
        Some("json") => "application/json",
        Some("ics") => "text/calendar",
        _ => return Err(AttachmentInvalid),
    };
    if text.len() > 256 * 1024 {
        return Err(AttachmentTooLarge);
    }
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if text.chars().count() > MAX_CHARS {
        return Err(AttachmentTooLarge);
    }
    if text.trim().is_empty()
        || text
            .chars()
            .any(|c| c == '\u{fffd}' || (c.is_control() && !matches!(c, '\t' | '\r' | '\n')))
        || ["GIF87a", "GIF89a", "%PDF-"]
            .iter()
            .any(|prefix| text.starts_with(prefix))
        || (text.starts_with("RIFF") && text.get(8..12) == Some("WEBP"))
    {
        return Err(AttachmentInvalid);
    }
    let a = Attachment {
        attachment_id: new_id(id_prefix::ASSISTANT_ATTACHMENT),
        kind: Text,
        name,
        mime: mime.into(),
        size_bytes: text.len() as u64,
        width: None,
        height: None,
        missing: false,
    };
    todo_service::write(c, |tx| {
        repo::insert(tx, &a, None, Some(text), Utc::now())?;
        record(tx, "assistant.attachment.add", Some(&a.attachment_id))
    })?;
    Ok(a)
}
fn entry(c: &Connection, id: &str) -> ProviderResult<repo::Entry> {
    repo::get(c, id)
        .map_err(CoreError::from)?
        .ok_or(AttachmentInvalid)
}
fn image(c: &Connection, row: &repo::Entry) -> ProviderResult<Vec<u8>> {
    blob_store::read(&root(c)?, row.hash.as_deref().ok_or(AttachmentInvalid)?)
        .map_err(|_| AttachmentInvalid)
}
pub fn read(c: &Connection, id: &str) -> ProviderResult<Vec<u8>> {
    image(c, &entry(c, id)?)
}

pub fn remove(c: &Connection, id: &str) -> ProviderResult<()> {
    let row = entry(c, id)?;
    if row.message_id.is_some() {
        return Err(AttachmentInvalid);
    }
    todo_service::write(c, |tx| {
        if repo::remove_pending(tx, Some(id))? != 1 {
            return Err(CoreError::Conflict("附件已经发送".into()));
        }
        record(tx, "assistant.attachment.remove", Some(id))
    })?;
    prune(c, row.hash)?;
    Ok(())
}

// 先提交引用的删除，再拿写锁复查，避免与新暂存的同内容图片竞争。
pub(crate) fn prune(c: &Connection, hashes: impl IntoIterator<Item = String>) -> CoreResult<()> {
    let mut hashes = hashes.into_iter().peekable();
    if hashes.peek().is_none() {
        return Ok(());
    }
    with_tx(c, |tx| {
        for hash in hashes {
            if !repo::referenced(tx, &hash)? {
                blob_store::remove(&root(tx)?, &hash)?
            }
        }
        Ok(())
    })
}
pub fn cleanup(c: &Connection) -> CoreResult<()> {
    todo_service::write(c, |tx| {
        if repo::remove_pending(tx, None)? > 0 {
            record(tx, "assistant.attachment.cleanup", None)?
        }
        Ok(())
    })?;
    with_tx(c, |tx| {
        blob_store::sweep(&root(tx)?, |hash| Ok(repo::referenced(tx, hash)?))
    })
}

#[derive(Default)]
pub struct Batch {
    pub(crate) meta: Vec<Attachment>,
    pub images: Vec<Vec<u8>>,
    pub files: Vec<(String, String)>,
    bound: bool,
}
impl Batch {
    pub fn image_count(&self) -> usize {
        self.images.len()
    }
    pub(crate) fn bind(&self, tx: &Connection, msg: &str) -> CoreResult<()> {
        for (position, a) in self.meta.iter().enumerate() {
            if self.bound || !repo::bind(tx, &a.attachment_id, msg, position)? {
                return Err(CoreError::Validation("附件已使用或被移除".into()));
            }
        }
        if !self.meta.is_empty() {
            record(tx, "assistant.attachment.bind", Some(msg))?
        }
        Ok(())
    }
}
pub fn prepare(
    c: &Connection,
    ids: &[String],
    can_see: Option<bool>,
    consented: bool,
) -> ProviderResult<Batch> {
    if ids.len() > MAX_IMAGES + MAX_FILES {
        return Err(AttachmentTooMany);
    }
    let mut seen = HashSet::new();
    let mut batch = Batch::default();
    let mut chars = 0;
    for id in ids {
        if !seen.insert(id) {
            return Err(AttachmentInvalid);
        }
        let row = entry(c, id)?;
        batch.bound |= row.message_id.is_some();
        match row.meta.kind {
            Image => {
                if batch.images.len() >= MAX_IMAGES {
                    return Err(AttachmentTooMany);
                }
                batch.images.push(image(c, &row)?);
            }
            Text => {
                if batch.files.len() >= MAX_FILES {
                    return Err(AttachmentTooMany);
                }
                let content = row.content.ok_or(AttachmentInvalid)?;
                chars += content.chars().count();
                batch.files.push((row.meta.name.clone(), content));
            }
        }
        batch.meta.push(row.meta)
    }
    if chars > MAX_CHARS {
        return Err(AttachmentTooLarge);
    }
    if !ids.is_empty() && !consented {
        return Err(AttachmentsNeedConsent);
    }
    if !batch.images.is_empty() && can_see == Some(false) {
        return Err(ModelCannotSeeImages);
    }
    Ok(batch)
}

/// 在选中的历史轮次（含用户主动停止的输入）中分别恢复最近一批图片和文件。
pub fn restore(
    c: &Connection,
    history: &mut [crate::assistant_service::HistoryMessage],
    can_see: bool,
    consented: bool,
) -> CoreResult<Batch> {
    let mut batch = Batch::default();
    let mut images_seen = false;
    let mut files_seen = false;
    for m in history.iter_mut().rev() {
        let count = m.attachments.iter().filter(|a| a.kind == Image).count();
        if count > 0 {
            let note = if can_see {
                ""
            } else {
                "，当前模型看不了"
            };
            m.text.push_str(&format!("[图片 {count} 张{note}]"));
            if !images_seen && can_see && consented {
                for a in m.attachments.iter().filter(|a| a.kind == Image) {
                    if let Ok(data) = read(c, &a.attachment_id) {
                        batch.images.push(data)
                    } else {
                        m.text.push_str("[图片不在了]")
                    }
                }
            }
            images_seen = true;
        }
        if !consented {
            continue;
        }
        let mut has_files = false;
        for a in m.attachments.iter().filter(|a| a.kind == Text) {
            has_files = true;
            m.text.push_str(&format!("[文件：{}]", a.name));
            if !files_seen {
                if let Some(content) = repo::get(c, &a.attachment_id)?.and_then(|r| r.content) {
                    batch.files.push((a.name.clone(), content))
                }
            }
        }
        files_seen |= has_files;
    }
    Ok(batch)
}
