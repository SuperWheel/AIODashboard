//! 本地写入与远端回放共用字段合并规则。只有事务边界接触数据库。
use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use dashboard_domain::{
    new_id, Actor, AttachmentKind, AttachmentMeta, Hlc, Schedule, SpecialDay, SpecialDayKind,
    SpecialDayRepeat, SyncOp, Tag, Todo, TodoAttachment, TodoKindField, TodoOccurrence, TodoStatus,
};
use dashboard_storage::{
    attachment_repo, occurrence_repo, settings_repo, special_day_repo, sync_repo, tag_repo,
    todo_repo, with_tx,
};
use rusqlite::Connection;
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};

use crate::{
    blob_store, log_activity,
    schedule::{self, validate_day},
    snapshot, special_day, CoreError, CoreResult,
};

pub(crate) const SPECIAL_DAY: &str = "special_day";
pub(crate) const TAG: &str = "tag";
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
    pub todo: Option<todo_repo::TodoRow>,
    /// 日期和提醒可能比闹钟字段晚到。只在内存合并时保留，物化到 todos 时仍为 false。
    pub pending_alarm: bool,
    pub occurrences: BTreeMap<String, TodoOccurrence>,
    pub tag: Option<Tag>,
    pub special_day: Option<SpecialDay>,
    pub legacy: todo_repo::LegacyFields,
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

pub(crate) fn validate_link(value: &str) -> CoreResult<()> {
    if !url::Url::parse(value).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.has_host())
    {
        return Err(CoreError::Validation(
            "链接仅支持 http/https 且须包含主机名".into(),
        ));
    }
    Ok(())
}

fn validate_meta(m: &AttachmentMeta) -> CoreResult<()> {
    if !m.todo_id.starts_with("tdo_") {
        return Err(invalid_field("todo_id"));
    }
    match m.kind {
        AttachmentKind::Link => {
            validate_link(m.url.as_deref().unwrap_or_default())?;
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

fn special_day_field(
    d: &mut SpecialDay,
    key: &str,
    v: &Value,
    ts: DateTime<Utc>,
) -> CoreResult<()> {
    match key {
        "kind" if v.is_string() => d.kind = decode(v)?,
        "name" => d.name = special_day::name(v.as_str().ok_or_else(|| invalid_field(key))?)?,
        "notes" => d.notes = special_day::notes(decode(v)?)?,
        "day" => {
            let day = decode::<String>(v)?;
            validate_day(&day)?;
            d.day = day;
        }
        "color" => d.color = special_day::color(v.as_str().ok_or_else(|| invalid_field(key))?)?,
        "repeat" if v.is_string() => d.repeat = decode(v)?,
        "reminders" if v.as_array().is_some_and(|a| a.iter().all(Value::is_object)) => {
            d.reminders = special_day::reminders(decode(v)?)?
        }
        "sort_order" => d.sort_order = decode(v)?,
        "home_rank" => d.home_rank = decode(v)?,
        "deleted" => d.deleted_at = decode::<bool>(v)?.then_some(ts),
        _ => return Err(invalid_field(key)),
    }
    Ok(())
}

fn tag_field(t: &mut Tag, key: &str, v: &Value, ts: DateTime<Utc>) -> CoreResult<()> {
    match key {
        "name" => {
            let name = decode::<String>(v)?.trim().to_owned();
            if !(1..=20).contains(&name.chars().count()) {
                return Err(CoreError::Validation("标签名须为 1–20 字符".into()));
            }
            t.name = name;
        }
        "color" => {
            let color = decode::<String>(v)?;
            if color.len() != 7
                || !color.starts_with('#')
                || !color.bytes().skip(1).all(|v| v.is_ascii_hexdigit())
            {
                return Err(CoreError::Validation("标签颜色须为 #RRGGBB".into()));
            }
            t.color = color;
        }
        "sort_order" => t.sort_order = decode(v)?,
        "deleted" => t.deleted_at = decode::<bool>(v)?.then_some(ts),
        _ => return Err(invalid_field(key)),
    }
    Ok(())
}

fn legacy_field(old: &mut todo_repo::LegacyFields, key: &str, v: &Value) -> CoreResult<()> {
    if key == "remind_minutes" {
        let minutes: Option<i64> = decode(v)?;
        if minutes.is_some_and(|n| !(0..=schedule::REMIND_MAX).contains(&n)) {
            return Err(invalid_field(key));
        }
        old.remind_minutes = minutes;
        return Ok(());
    }
    let mut candidate = old.clone();
    match key {
        "planned_day" => candidate.day = decode(v)?,
        "time" => candidate.time = decode(v)?,
        _ => return Err(invalid_field(key)),
    }
    schedule::validate(&schedule::from_legacy(&candidate), true)?;
    *old = candidate;
    Ok(())
}

pub(crate) fn todo_title(value: &str) -> CoreResult<String> {
    let title = value.trim();
    if !(1..=500).contains(&title.chars().count()) {
        return Err(CoreError::Validation("待办标题须为 1–500 字符".into()));
    }
    Ok(title.into())
}

pub(crate) fn decode_schedule(v: &Value) -> CoreResult<Schedule> {
    // serde 也能按字段顺序解数组，协议只接受对象。
    if !v.is_object()
        || ["start", "end"]
            .iter()
            .any(|key| v.get(key).is_some_and(|p| !p.is_null() && !p.is_object()))
    {
        return Err(invalid_field("schedule"));
    }
    decode::<dashboard_domain::LegacySchedule>(v).map(Into::into)
}

fn occurrence_field(
    records: &mut BTreeMap<String, TodoOccurrence>,
    day: &str,
    v: &Value,
) -> CoreResult<()> {
    validate_day(day)?;
    if v.is_null() {
        records.remove(day);
    } else {
        let schedule = decode_schedule(&v["schedule"])?;
        schedule::validate(&schedule, true)?;
        let completed_day: String = decode(&v["completed_day"])?;
        validate_day(&completed_day)?;
        let completed_at = decode(&v["completed_at"])?;
        records.insert(
            day.into(),
            TodoOccurrence {
                completed_at,
                completed_day,
                schedule,
            },
        );
    }
    Ok(())
}

fn todo_field(t: &mut Todo, key: &str, v: &Value, ts: DateTime<Utc>) -> CoreResult<()> {
    match key {
        "repeat" => t.set_repeat(
            dashboard_domain::RepeatSpec::from_sync(v).ok_or_else(|| invalid_field("repeat"))?,
        ),
        "title" => t.title = todo_title(&decode::<String>(v)?)?,
        "notes" => t.notes = decode(v)?,
        "schedule" => {
            let s = decode_schedule(v)?;
            schedule::validate(&s, true)?;
            t.schedule = s;
        }
        "location" => {
            let location = decode::<String>(v)?;
            if location.contains(['\n', '\r']) || location.trim().chars().count() > 200 {
                return Err(CoreError::Validation("地点限单行 200 字符".into()));
            }
            t.location = location.trim().into();
        }
        "remind_alarm" => t.remind_alarm = v.as_bool().ok_or_else(|| invalid_field(key))?,
        "kind" | "color" | "reminders" => {
            match TodoKindField::from_sync(key, v).ok_or_else(|| invalid_field(key))? {
                TodoKindField::Kind(kind) => t.kind = kind,
                TodoKindField::Color(color) => t.color = color,
                TodoKindField::Reminders(reminders) => t.reminders = reminders,
            }
        }
        "tag_id" => {
            let id: Option<String> = decode(v)?;
            if id.as_ref().is_some_and(|id| !id.starts_with("tag_")) {
                return Err(invalid_field(key));
            }
            t.tag_id = id;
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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Owner {
    pub device: String,
    pub link: String,
    pub takeover: bool,
}
pub(crate) fn owner(op: &SyncOp, field: &str) -> CoreResult<Owner> {
    let o: Owner = decode(&op.patch[field])?;
    if !(op.entity_type == TODO && op.entity_id.starts_with("tdo_")
        || op.entity_type == SPECIAL_DAY && op.entity_id.starts_with("spd_"))
        || !field
            .strip_prefix("calendar_owner:")
            .is_some_and(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        || o.device != op.device_id
        || !o.link.starts_with("scl_")
        || o.link.len() > 128
        || o.link.len() <= 4
        || !o
            .link
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(invalid_field("calendar_owner"));
    }
    Ok(o)
}

/// 未知实体允许先收到改期或删除。时间边界取操作时间的最小/最大值，
/// 不依赖回放机器的时区和到达顺序。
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
    // 登记先到不能创建空白待办，也不改变已有条目的业务时间或触发写回。
    if fields.keys().all(|k| k.starts_with("calendar_owner:")) {
        for field in fields.keys() {
            match owner(op, field) {
                Err(e) => match skipped.as_deref_mut() {
                    Some(n) => *n += 1,
                    None => return Err(e),
                },
                Ok(_) if next.clocks.get(field).is_none_or(|old| old < &op.hlc) => {
                    next.clocks.insert(field.clone(), op.hlc.clone());
                }
                Ok(_) => {}
            }
        }
        return Ok(next);
    }
    if let Some(t) = &mut next.todo {
        t.remind_alarm |= next.pending_alarm;
    }
    let id = &op.entity_id;
    let ts = op.created_at;
    if next.special_day.is_some() && op.entity_type != SPECIAL_DAY {
        return Err(invalid_field("entity_type"));
    }
    match op.entity_type.as_str() {
        SPECIAL_DAY
            if id.starts_with("spd_")
                && next.todo.is_none()
                && next.attachment.is_none()
                && next.tag.is_none() =>
        {
            let d = next.special_day.get_or_insert_with(|| SpecialDay {
                id: id.clone(),
                kind: SpecialDayKind::Birthday,
                name: String::new(),
                notes: String::new(),
                day: String::new(),
                color: special_day::DEFAULT_COLOR.into(),
                repeat: SpecialDayRepeat::Yearly,
                reminders: Vec::new(),
                sort_order: 0.,
                home_rank: None,
                created_at: ts,
                updated_at: ts,
                deleted_at: None,
            });
            if &d.id != id {
                return Err(invalid_field("entity_id"));
            }
            d.created_at = d.created_at.min(ts);
            d.updated_at = d.updated_at.max(ts);
        }
        TODO if id.starts_with("tdo_") && next.attachment.is_none() && next.tag.is_none() => {
            let t = next.todo.get_or_insert_with(|| {
                todo_repo::TodoRow(Todo {
                    repeat: Default::default(),
                    repeat_interval: 1,
                    repeat_weekdays: vec![],
                    id: id.clone(),
                    title: String::new(),
                    notes: String::new(),
                    schedule: Schedule::default(),
                    location: String::new(),
                    kind: Default::default(),
                    color: None,
                    reminders: vec![],
                    remind_alarm: false,
                    tag_id: None,
                    parent_id: None,
                    status: TodoStatus::Open,
                    completed_at: None,
                    completed_day: None,
                    sort_order: 0.,
                    created_at: ts,
                    updated_at: ts,
                    deleted_at: None,
                })
            });
            if &t.id != id {
                return Err(invalid_field("entity_id"));
            }
            t.created_at = t.created_at.min(ts);
            t.updated_at = t.updated_at.max(ts);
        }
        TAG if id.starts_with("tag_") && next.todo.is_none() && next.attachment.is_none() => {
            let t = next.tag.get_or_insert_with(|| Tag {
                id: id.clone(),
                name: String::new(),
                color: String::new(),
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
        }
        ATTACHMENT if id.starts_with("att_") && next.todo.is_none() && next.tag.is_none() => {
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
        let mut scratch;
        let target = if stale {
            scratch = next.clone();
            &mut scratch
        } else {
            &mut next
        };
        let result = if field.starts_with("calendar_owner:") {
            owner(op, field).map(|_| ())
        } else {
            match (
                &mut target.todo,
                &mut target.attachment,
                &mut target.tag,
                &mut target.special_day,
            ) {
                (Some(_), _, _, _)
                    if matches!(field.as_str(), "planned_day" | "time" | "remind_minutes") =>
                {
                    legacy_field(&mut target.legacy, field, value)
                }
                (Some(t), _, _, _) => match field.strip_prefix("occurrence:") {
                    Some(day) => occurrence_field(&mut target.occurrences, day, value),
                    None => todo_field(t, field, value, ts),
                },
                (_, Some(a), _, _) => attachment_field(a, field, value, ts),
                (_, _, _, Some(d)) => special_day_field(d, field, value, ts),
                (_, _, Some(t), _) => tag_field(t, field, value, ts),
                _ => return Err(invalid_field("entity_type")),
            }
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
    if let Some(t) = &mut next.todo {
        if !next.clocks.contains_key("schedule")
            && (fields.contains_key("planned_day") || fields.contains_key("time"))
        {
            t.schedule = schedule::from_legacy(&next.legacy);
        }
        if !next.clocks.contains_key("kind") {
            t.kind = crate::kind::infer_kind(&t.schedule, t.parent_id.is_some());
        }
        if !next.clocks.contains_key("reminders") && fields.contains_key("remind_minutes") {
            t.reminders = next.legacy.remind_minutes.into_iter().collect();
        }
        next.pending_alarm =
            t.remind_alarm && (t.reminders.is_empty() || schedule::dates(&t.schedule).is_none());
        if next.pending_alarm {
            t.remind_alarm = false;
        }
    }
    Ok(next)
}

fn apply(tx: &Connection, op: &SyncOp, skipped: Option<&mut usize>) -> CoreResult<MergeState> {
    let id = &op.entity_id;
    let mut fields: Vec<_> = op
        .patch
        .as_object()
        .into_iter()
        .flat_map(|p| p.keys().map(String::as_str))
        .collect();
    if fields.contains(&"planned_day") || fields.contains(&"time") {
        fields.push("schedule");
    }
    // 即使本次只改标题，也要区分历史推断和已经写实的类型。
    if op.entity_type == TODO {
        fields.push("kind");
        if skipped.is_some()
            && fields.iter().any(|k| {
                matches!(
                    *k,
                    "schedule" | "reminders" | "remind_minutes" | "planned_day" | "time"
                )
            })
        {
            fields.push("remind_alarm");
        }
        if fields.contains(&"remind_minutes") {
            fields.push("reminders");
        }
    }
    let mut current = MergeState {
        clocks: sync_repo::field_clocks(tx, id, &fields)?,
        ..Default::default()
    };
    match op.entity_type.as_str() {
        TODO => {
            current.todo = todo_repo::get(tx, id)?;
            if let Some(clock) = current
                .clocks
                .get("remind_alarm")
                .filter(|clock| *clock > &op.hlc)
            {
                if current.todo.as_ref().is_some_and(|t| {
                    t.reminders.is_empty() || schedule::dates(&t.schedule).is_none()
                }) {
                    current.pending_alarm = sync_repo::alarm_at(tx, id, clock)?;
                }
            }
            if ["planned_day", "time", "remind_minutes"]
                .iter()
                .any(|field| op.patch.get(*field).is_some())
            {
                current.legacy = todo_repo::legacy(tx, id)?.unwrap_or_default();
            }
        }
        SPECIAL_DAY => current.special_day = special_day_repo::get(tx, id)?,
        TAG => current.tag = tag_repo::get(tx, id)?,
        ATTACHMENT => current.attachment = attachment_repo::get(tx, id)?,
        _ => return Err(invalid_field("entity_type")),
    }
    let remote = skipped.is_some();
    let next = merge_fields(&current, op, skipped)?;
    let registration = op
        .patch
        .as_object()
        .is_some_and(|p| p.keys().all(|f| f.starts_with("calendar_owner:")));
    if let Some(t) = next.todo.as_ref().filter(|_| !registration) {
        todo_repo::save(tx, t)?;
        if next.legacy != current.legacy {
            todo_repo::save_legacy(tx, t, &next.legacy)?;
        }
    }
    if let Some(d) = next.special_day.as_ref().filter(|_| !registration) {
        special_day_repo::save(tx, d)?;
    }
    if let Some(tag) = &next.tag {
        tag_repo::save(tx, tag)?;
    }
    if let Some(a) = &next.attachment {
        attachment_repo::save(tx, a)?;
    }
    for (field, hlc) in &next.clocks {
        if current.clocks.get(field) != Some(hlc) {
            if let Some(day) = field.strip_prefix("occurrence:") {
                if let Some(v) = next.occurrences.get(day) {
                    occurrence_repo::save(tx, id, day, v)?;
                } else {
                    occurrence_repo::delete(tx, id, day)?;
                }
            }
            sync_repo::set_clock(tx, id, field, hlc)?;
        }
    }
    // 在同一事务里只登记发生实际变更的顶层条目。队列不可用不能阻断业务写入。
    let relevant = next.clocks.iter().any(|(field, hlc)| {
        current.clocks.get(field) != Some(hlc)
            && (field.starts_with("occurrence:")
                || matches!(
                    field.as_str(),
                    "title"
                        | "schedule"
                        | "location"
                        | "repeat"
                        | "reminders"
                        | "remind_alarm"
                        | "kind"
                        | "completion"
                        | "deleted"
                        | "parent_id"
                        | "name"
                        | "day"
                        | "planned_day"
                        | "time"
                        | "remind_minutes"
                ))
    });
    if relevant {
        let key = crate::system_sync::Key {
            kind: op.entity_type.clone(),
            id: id.clone(),
        };
        let eligible = next.special_day.is_some()
            || next.todo.as_ref().is_some_and(|t| {
                let old = current.todo.as_ref();
                if t.parent_id.is_some() && !old.is_some_and(|v| v.parent_id.is_none()) {
                    return false;
                }
                let event = |v: &todo_repo::TodoRow| {
                    crate::kind::effective_kind(v, false) == dashboard_domain::TodoKind::Event
                };
                (event(t) || old.is_some_and(event))
                    && todo_repo::children(tx, id).is_ok_and(|v| v.is_empty())
                    || dashboard_storage::system_link_repo::by_item(tx, &key)
                        .is_ok_and(|l| l.is_some())
            });
        if eligible {
            let _ = crate::system_sync::register_change(tx, &key, Utc::now(), remote);
        }
    }
    Ok(next)
}

#[derive(Clone)]
pub(crate) struct Author<'a> {
    pub actor: Actor,
    pub draft_id: Option<&'a str>,
}

impl From<Actor> for Author<'_> {
    fn from(actor: Actor) -> Self {
        Self {
            actor,
            draft_id: None,
        }
    }
}

/// 仅从写事务内部调用。时钟上限由已提交及本事务内的日志共同确定。
pub(crate) fn local_change<'a>(
    tx: &Connection,
    entity_type: &str,
    id: &str,
    patch: Value,
    author: impl Into<Author<'a>>,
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
    let Author { actor, draft_id } = author.into();
    let mut detail = json!({"op_id":op.op_id});
    if let Some(draft_id) = draft_id {
        detail["draft_id"] = json!(draft_id);
        dashboard_storage::activity_repo::record(
            tx,
            now,
            actor,
            action,
            entity_type,
            Some(id),
            &detail,
        )?;
    } else {
        log_activity(tx, now, actor, action, entity_type, Some(id), &detail);
    }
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
                SPECIAL_DAY => op.entity_id.starts_with("spd_"),
                TAG => op.entity_id.starts_with("tag_"),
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
