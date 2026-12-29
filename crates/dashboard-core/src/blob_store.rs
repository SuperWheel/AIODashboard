//! 本机图片按内容寻址。只读图片头获取格式和尺寸，不展开像素。
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use crate::{CoreError, CoreResult};
use dashboard_domain::AttachmentKind;
use dashboard_storage::{attachment_repo, with_snapshot};
use imagesize::ImageType;
use rusqlite::Connection;
use sha2::{Digest, Sha256};

pub const MAX_BYTES: u64 = 10 * 1024 * 1024;
pub const MIME_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

#[derive(Debug)]
pub struct ImageInfo {
    pub sha256: String,
    pub mime: &'static str,
    pub size_bytes: u64,
    pub width: u32,
    pub height: u32,
}

fn invalid() -> CoreError {
    CoreError::Validation("图片应为有效的 PNG、JPEG、GIF 或 WebP".into())
}
fn unavailable(e: io::Error) -> CoreError {
    CoreError::Unavailable(format!("读写图片失败: {e}"))
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn inspect(bytes: &[u8]) -> CoreResult<ImageInfo> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err(CoreError::Validation("单张图片不能超过 10 MB".into()));
    }
    let mime = match imagesize::image_type(bytes).map_err(|_| invalid())? {
        ImageType::Png if bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") => "image/png",
        ImageType::Jpeg if bytes.starts_with(b"\xff\xd8\xff") => "image/jpeg",
        ImageType::Gif if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") => {
            "image/gif"
        }
        ImageType::Webp if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => {
            "image/webp"
        }
        _ => return Err(invalid()),
    };
    let size = imagesize::blob_size(bytes).map_err(|_| invalid())?;
    if size.width == 0 || size.height == 0 {
        return Err(invalid());
    }
    Ok(ImageInfo {
        sha256: digest(bytes),
        mime,
        size_bytes: bytes.len() as u64,
        width: u32::try_from(size.width).map_err(|_| invalid())?,
        height: u32::try_from(size.height).map_err(|_| invalid())?,
    })
}

pub fn valid_hash(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn path(dir: &Path, hash: &str) -> CoreResult<PathBuf> {
    if !valid_hash(hash) {
        return Err(CoreError::Validation("无效的 SHA-256".into()));
    }
    Ok(dir.join("blobs").join(&hash[..2]).join(hash))
}

/// 只看文件在不在，不读内容。断电可能留下空文件，也算不在。
pub(crate) fn present(dir: &Path, hash: &str) -> bool {
    path(dir, hash)
        .and_then(|file| fs::metadata(file).map_err(unavailable))
        .is_ok_and(|m| m.is_file() && m.len() > 0)
}

fn load(file: &Path) -> CoreResult<Vec<u8>> {
    let mut bytes = Vec::new();
    fs::File::open(file)
        .and_then(|f| f.take(MAX_BYTES + 1).read_to_end(&mut bytes))
        .map_err(unavailable)?;
    Ok(bytes)
}

pub fn read(dir: &Path, hash: &str) -> CoreResult<Vec<u8>> {
    let bytes = load(&path(dir, hash)?)?;
    if bytes.len() as u64 > MAX_BYTES || digest(&bytes) != hash {
        return Err(CoreError::Unavailable("图片大小或哈希校验失败".into()));
    }
    Ok(bytes)
}

/// 先确认附件和所属待办可见，再校验图片内容，最后独占创建目标文件。
pub fn export_image(
    conn: &Connection,
    dir: &Path,
    id: &str,
    out: &Path,
) -> CoreResult<(usize, String)> {
    let hash = with_snapshot(conn, |tx| {
        let missing = || CoreError::NotFound(format!("attachment {id}"));
        let attachment = match attachment_repo::get(tx, id)? {
            Some(a) => a,
            None => match attachment_repo::suffix_ids(tx, id)?.as_slice() {
                [] => return Err(missing()),
                [full] => attachment_repo::get(tx, full)?.ok_or_else(missing)?,
                _ => {
                    return Err(CoreError::Validation(format!(
                        "ID 后缀 {id} 不唯一，请输入更长的后缀"
                    )))
                }
            },
        };
        if attachment.deleted_at.is_some() {
            return Err(missing());
        }
        crate::todo_service::get_todo(tx, &attachment.meta.todo_id)?;
        if attachment.meta.kind != AttachmentKind::Image {
            return Err(CoreError::Validation("该附件不是图片".into()));
        }
        attachment.meta.blob_sha256.ok_or_else(missing)
    })?;
    let bytes = read(dir, &hash)?;
    let mut file = fs::File::create_new(out).map_err(|e| match e.kind() {
        io::ErrorKind::AlreadyExists => CoreError::Conflict("目标文件已存在".into()),
        _ => unavailable(e),
    })?;
    file.write_all(&bytes).map_err(unavailable)?;
    Ok((bytes.len(), hash))
}

pub fn put(dir: &Path, file: &Path) -> CoreResult<ImageInfo> {
    put_bytes(dir, &load(file)?)
}

pub(crate) fn put_bytes(dir: &Path, bytes: &[u8]) -> CoreResult<ImageInfo> {
    store(dir, bytes, None)
}

/// 校验通过后再原子落盘，远端文件不能写到请求哈希以外的位置。
pub fn put_verified(dir: &Path, hash: &str, bytes: &[u8]) -> CoreResult<ImageInfo> {
    store(dir, bytes, Some(hash))
}

fn store(dir: &Path, bytes: &[u8], expected: Option<&str>) -> CoreResult<ImageInfo> {
    let info = inspect(bytes)?;
    if expected.is_some_and(|hash| hash != info.sha256) {
        return Err(CoreError::Validation("图片哈希不符".into()));
    }
    let dest = path(dir, &info.sha256)?;
    if !dest.exists() || read(dir, &info.sha256).is_err() {
        let parent = dest.parent().ok_or_else(invalid)?;
        fs::create_dir_all(parent).map_err(unavailable)?;
        let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(unavailable)?;
        tmp.write_all(bytes).map_err(unavailable)?;
        tmp.persist(dest).map_err(|e| unavailable(e.error))?;
    }
    Ok(info)
}

pub(crate) fn remove(dir: &Path, hash: &str) -> CoreResult<()> {
    match fs::remove_file(path(dir, hash)?) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(unavailable(e)),
        _ => Ok(()),
    }
}

/// 只扫描本存储创建的分桶，跳过符号链接。崩溃时可能留下 tempfile 的 .tmp 文件。
pub(crate) fn sweep(dir: &Path, keep: impl Fn(&str) -> CoreResult<bool>) -> CoreResult<()> {
    let root = dir.join("blobs");
    if !root.exists() || root.is_symlink() {
        return Ok(());
    }
    for bucket in fs::read_dir(root).map_err(unavailable)? {
        let bucket = bucket.map_err(unavailable)?;
        let prefix = bucket.file_name().to_string_lossy().into_owned();
        if prefix.len() != 2
            || !prefix.bytes().all(|c| c.is_ascii_hexdigit())
            || !bucket.file_type().map_err(unavailable)?.is_dir()
        {
            continue;
        }
        for file in fs::read_dir(bucket.path()).map_err(unavailable)? {
            let file = file.map_err(unavailable)?;
            if !file.file_type().map_err(unavailable)?.is_file() {
                continue;
            }
            let name = file.file_name().to_string_lossy().into_owned();
            if name.starts_with(".tmp")
                || (valid_hash(&name) && name.starts_with(&prefix) && !keep(&name)?)
            {
                fs::remove_file(file.path()).map_err(unavailable)?;
            }
        }
    }
    Ok(())
}
