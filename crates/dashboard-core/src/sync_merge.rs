//! 本地写入与远端回放共用字段合并规则。只有事务边界接触数据库。
use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use dashboard_domain::{
    new_id, Actor, AttachmentKind, AttachmentMeta, Hlc, SyncOp, Todo, TodoAttachment, TodoStatus,
    TodoTime,
};
use dashboard_storage::{attachment_repo, settings_repo, sync_repo, todo_repo, with_tx};
use rusqlite::Connection;
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};

use crate::{
    blob_store, log_activity, snapshot,
    todo_view::{validate_day, validate_time},
    CoreError, CoreResult,
};

pub(crate) const TODO: &str = "todo";
pub(crate) const ATTACHMENT: &str = "todo_attachment";

fn invalid_hlc() -> CoreError {
    CoreError::Validation("无效的混合逻辑时钟".into())
}

fn parts(hlc: &Hlc) -> CoreResult<(i64, u32, &str)> {
    let mut fields = hlc.0.split(':');
    let (Some(ms), Some(count), Some(device), None) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return Err(invalid_hlc());
    };
    if ms.len() != 13
        || count.len() != 5
        || !ms.bytes().chain(count.bytes()).all(|b| b.is_ascii_digit())
        || device.is_empty()
    {
        return Err(invalid_hlc());
    }
    Ok((
        ms.parse().map_err(|_| invalid_hlc())?,
        count.parse().map_err(|_| invalid_hlc())?,
        device,
    ))
}

pub fn next_hlc(now: i64, seen: Option<&Hlc>, device: &str) -> CoreResult<Hlc> {
    let (ms, count) = match seen.map(parts).transpose()? {
        Some((last, 99999, _)) if last >= now => (last + 1, 0),
        Some((last, n, _)) if last >= now => (last, n + 1),
        _ => (now, 0),
    };
    if !(0..=9_999_999_999_999).contains(&ms) {
        return Err(invalid_hlc());
    }
    Ok(Hlc(format!("{ms:013}:{count:05}:{device}")))
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct MergeState {
    pub todo: Option<Todo>,
    pub attachment: Option<TodoAttachment>,
    pub clocks: BTreeMap<String, Hlc>,
}

#[derive(Deserialize)]
struct Completion {
    status: TodoStatus,
    completed_at: Option<DateTime<Utc>>,
    completed_day: Option<String>,
}

fn decode<T: DeserializeOwned>(v: &Value) -> CoreResult<T> {
    serde_json::from_value(v.clone())
        .map_err(|e| CoreError::Validation(format!("无效变更字段: {e}")))
}

fn invalid_field(field: &str) -> CoreError {
    CoreError::Validation(format!("无效变更字段 {field}"))
}

fn validate_meta(m: &AttachmentMeta) -> CoreResult<()> {
    if !m.todo_id.starts_with("tdo_") {
        return Err(invalid_field("todo_id"));
    }
    match m.kind {
        AttachmentKind::Link => {
            let url = m.url.as_deref().and_then(|s| url::Url::parse(s).ok());
            if !url.is_some_and(|u| matches!(u.scheme(), "http" | "https") && u.has_host()) {
                return Err(CoreError::Validation(
                    "链接仅支持 http/https 且须包含主机名".into(),
                ));
            }
            if m.blob_sha256.is_some()
                || m.mime.is_some()
                || m.size_bytes.is_some()
                || m.width.is_some()
                || m.height.is_some()
            {
                return Err(invalid_field("meta"));
            }
        }
        AttachmentKind::Image => {
            if m.url.is_some()
                || !m.blob_sha256.as_deref().is_some_and(blob_store::valid_hash)
                || !m
                    .mime
                    .as_deref()
                    .is_some_and(|mime| blob_store::MIME_TYPES.contains(&mime))
                || !matches!(m.size_bytes, Some(1..=blob_store::MAX_BYTES))
                || m.width.unwrap_or_default() == 0
                || m.height.unwrap_or_default() == 0
            {
                return Err(invalid_field("meta"));
            }
        }
    }
    Ok(())
}

/// 没有自己的日期时的占位。只取决于操作时间，不依赖回放机器的时区和到达顺序。
fn placeholder_day(t: &Todo) -> String {
    t.created_at.date_naive().to_string()
}

fn todo_field(t: &mut Todo, key: &str, v: &Value, ts: DateTime<Utc>) -> CoreResult<()> {
    match key {
        "title" => {
            let title = decode::<String>(v)?.trim().to_owned();
            if !(1..=500).contains(&title.chars().count()) {
                return Err(CoreError::Validation("待办标题须为 1–500 字符".into()));
            }
            t.title = title;
        }
        "notes" => t.notes = decode(v)?,
        "planned_day" => match decode::<Option<String>>(v)? {
            Some(day) => {
                validate_day(&day)?;
                t.planned_day = day;
                t.day_inherited = false;
            }
            None => {
                t.day_inherited = true;
                t.planned_day = placeholder_day(t);
            }
        },
        "time" => {
            let time: Option<TodoTime> = decode(v)?;
            if let Some(time) = &time {
                validate_time(time)?;
            }
            t.time = time;
        }
        "parent_id" => {
            let parent: Option<String> = decode(v)?;
            if parent
                .as_ref()
                .is_some_and(|p| !p.starts_with("tdo_") || *p == t.id)
            {
                return Err(invalid_field(key));
            }
            t.parent_id = parent;
        }
        "completion" => {
            let c: Completion = decode(v)?;
            match (c.status, c.completed_at, c.completed_day.as_deref()) {
                (TodoStatus::Open, None, None) => {}
                (TodoStatus::Done, Some(_), Some(day)) => validate_day(day)?,
                _ => return Err(invalid_field(key)),
            }
            t.status = c.status;
            t.completed_at = c.completed_at;
            t.completed_day = c.completed_day;
        }
        "sort_order" => t.sort_order = decode(v)?,
        "deleted" => t.deleted_at = decode::<bool>(v)?.then_some(ts),
        _ => return Err(invalid_field(key)),
    }
    Ok(())
}

fn attachment_field(
    a: &mut TodoAttachment,
    key: &str,
    v: &Value,
    ts: DateTime<Utc>,
) -> CoreResult<()> {
    match key {
        "meta" => {
            let meta = decode(v)?;
            validate_meta(&meta)?;
            a.meta = meta;
        }
        "sort_order" => a.sort_order = decode(v)?,
        "deleted" => a.deleted_at = decode::<bool>(v)?.then_some(ts),
        _ => return Err(invalid_field(key)),
    }
    Ok(())
}

/// 未知实体允许先收到改期或删除。时间边界取操作时间的最小/最大值，
/// 缺少计划日时暂用最早操作的 UTC 日期，不依赖回放机器的时区和到达顺序。
pub fn merge(state: &MergeState, op: &SyncOp) -> CoreResult<MergeState> {
    merge_fields(state, op, Some(&mut 0))
}

// 远端提供跳过计数器；本地不提供，任何非法字段都使事务失败。
fn merge_fields(
    state: &MergeState,
    op: &SyncOp,
    mut skipped: Option<&mut usize>,
) -> CoreResult<MergeState> {
    if parts(&op.hlc)?.2 != op.device_id {
        return Err(invalid_hlc());
    }
    let fields = op
        .patch
        .as_object()
        .filter(|p| !p.is_empty())
        .ok_or_else(|| invalid_field("patch"))?;
    let mut next = state.clone();
    let id = &op.entity_id;
    let ts = op.created_at;
    match op.entity_type.as_str() {
        TODO if id.starts_with("tdo_") && next.attachment.is_none() => {
            let t = next.todo.get_or_insert_with(|| Todo {
                id: id.clone(),
                title: String::new(),
                notes: String::new(),
                planned_day: String::new(),
                day_inherited: false,
                time: None,
                parent_id: None,
                status: TodoStatus::Open,
                completed_at: None,
                completed_day: None,
                sort_order: 0.,
                created_at: ts,
                updated_at: ts,
                deleted_at: None,
            });
            if &t.id != id {
                return Err(invalid_field("entity_id"));
            }
            t.created_at = t.created_at.min(ts);
            t.updated_at = t.updated_at.max(ts);
            if t.day_inherited || !next.clocks.contains_key("planned_day") {
                t.planned_day = placeholder_day(t);
            }
        }
        ATTACHMENT if id.starts_with("att_") && next.todo.is_none() => {
            let a = next.attachment.get_or_insert_with(|| TodoAttachment {
                id: id.clone(),
                meta: AttachmentMeta {
                    todo_id: String::new(),
                    kind: AttachmentKind::Link,
                    url: None,
                    title: None,
                    blob_sha256: None,
                    mime: None,
                    size_bytes: None,
                    width: None,
                    height: None,
                },
                sort_order: 0.,
                created_at: ts,
                deleted_at: None,
            });
            if &a.id != id {
                return Err(invalid_field("entity_id"));
            }
            a.created_at = a.created_at.min(ts);
        }
        _ => return Err(invalid_field("entity_type/entity_id")),
    }
    for (field, value) in fields {
        // 即使已有更新的值，也校验旧字段以便乱序时统计口径一致。
        let stale = next.clocks.get(field).is_some_and(|old| old >= &op.hlc);
        let result = match (&mut next.todo, &mut next.attachment) {
            (Some(t), _) if stale => todo_field(&mut t.clone(), field, value, ts),
            (Some(t), _) => todo_field(t, field, value, ts),
            (_, Some(a)) if stale => attachment_field(&mut a.clone(), field, value, ts),
            (_, Some(a)) => attachment_field(a, field, value, ts),
            _ => return Err(invalid_field("entity_type")),
        };
        match result {
            Err(e) => match skipped.as_deref_mut() {
                Some(n) => *n += 1,
                None => return Err(e),
            },
            Ok(()) if !stale => {
                next.clocks.insert(field.clone(), op.hlc.clone());
            }
            Ok(()) => {}
        }
    }
    Ok(next)
}

fn apply(tx: &Connection, op: &SyncOp, skipped: Option<&mut usize>) -> CoreResult<MergeState> {
    let id = &op.entity_id;
    let mut current = MergeState {
        clocks: sync_repo::clocks(tx, id)?,
        ..Default::default()
    };
    match op.entity_type.as_str() {
        TODO => current.todo = todo_repo::get(tx, id)?,
        ATTACHMENT => current.attachment = attachment_repo::get(tx, id)?,
        _ => return Err(invalid_field("entity_type")),
    }
    let next = merge_fields(&current, op, skipped)?;
    if let Some(t) = &next.todo {
        todo_repo::save(tx, t)?;
    }
    if let Some(a) = &next.attachment {
        attachment_repo::save(tx, a)?;
    }
    for (field, hlc) in &next.clocks {
        if current.clocks.get(field) != Some(hlc) {
            sync_repo::set_clock(tx, id, field, hlc)?;
        }
    }
    Ok(next)
}

/// 仅从待办事务内部调用。时钟上限由已提交及本事务内的日志共同确定。
pub(crate) fn local_change(
    tx: &Connection,
    entity_type: &str,
    id: &str,
    patch: Value,
    actor: Actor,
    action: &str,
) -> CoreResult<MergeState> {
    let device_id = settings_repo::get(tx, "device_id")?
        .ok_or_else(|| CoreError::Unavailable("缺少本机设备号".into()))?;
    let now = Utc::now();
    let hlc = next_hlc(
        now.timestamp_millis(),
        sync_repo::max_hlc(tx)?.as_ref(),
        &device_id,
    )?;
    let op = SyncOp {
        op_id: new_id("op"),
        device_id,
        hlc,
        entity_type: entity_type.into(),
        entity_id: id.into(),
        patch,
        created_at: now,
        server_seq: None,
    };
    let next = apply(tx, &op, None)?;
    if !sync_repo::append(tx, &op, "local")? {
        return Err(CoreError::Conflict("重复操作号".into()));
    }
    log_activity(
        tx,
        now,
        actor,
        action,
        entity_type,
        Some(id),
        &json!({"op_id":op.op_id}),
    );
    Ok(next)
}

pub fn apply_remote_ops(conn: &Connection, ops: &[SyncOp]) -> CoreResult<usize> {
    apply_remote_page(conn, ops, |_| Ok(()))
}

/// 传输层在同一事务内校验配置并提交本页游标，任何错误都会回滚整页。
pub(crate) fn apply_remote_page(
    conn: &Connection,
    ops: &[SyncOp],
    checkpoint: impl FnOnce(&Connection) -> CoreResult<()>,
) -> CoreResult<usize> {
    let (count, skipped_ops) = with_tx(conn, |tx| -> CoreResult<_> {
        checkpoint(tx)?;
        let now = Utc::now();
        let mut count = 0;
        let mut ahead = 0;
        let mut skipped_ops = 0;
        let mut skipped_fields = 0;
        for op in ops {
            // 坏时钟不能写入日志，否则 max_hlc 会阻断后续本机写入。
            let known = match op.entity_type.as_str() {
                TODO => op.entity_id.starts_with("tdo_"),
                ATTACHMENT => op.entity_id.starts_with("att_"),
                _ => false,
            };
            let Ok((ms, _, device)) = parts(&op.hlc) else {
                skipped_ops += 1;
                continue;
            };
            if !known
                || device != op.device_id
                || !op.patch.as_object().is_some_and(|v| !v.is_empty())
            {
                skipped_ops += 1;
                continue;
            }
            if !sync_repo::append(tx, op, "remote")? {
                continue;
            }
            if ms > now.timestamp_millis() + 86_400_000 {
                ahead += 1;
            }
            apply(tx, op, Some(&mut skipped_fields))?;
            count += 1;
        }
        if count + skipped_ops > 0 {
            log_activity(
                tx,
                now,
                Actor::System,
                "sync.apply",
                "sync",
                None,
                &json!({"count":count,"clock_warnings":ahead,"skipped_fields":skipped_fields,"skipped_ops":skipped_ops}),
            );
        }
        Ok((count, skipped_ops))
    })?;
    if count + skipped_ops > 0 {
        snapshot::refresh(conn);
    }
    Ok(count)
}
