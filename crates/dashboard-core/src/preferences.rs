//! 本机界面偏好。调用方在同一事务内校验、写入和记录审计。
use crate::{sync_merge::Author, todo_service, CoreError, CoreResult};
use chrono::{DateTime, Utc};
use dashboard_domain::Actor;
use dashboard_storage::{activity_repo, settings_repo, with_snapshot};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::BTreeMap;

const KEYS: [&str; 7] = [
    "theme",
    "accent",
    "week_start",
    "late_reminder",
    "hold_to_talk",
    "assistant_host",
    "reminder_show_title",
];

pub(crate) fn options(key: &str) -> Value {
    match key {
        "theme" => json!(["light", "dark", "system"]),
        "accent" => json!(["green", "blue", "amber", "graphite"]),
        "week_start" => json!([0, 6]),
        "late_reminder" | "hold_to_talk" => json!([true, false]),
        "assistant_host" => json!(["server", "device"]),
        "reminder_show_title" => json!([false, true]),
        _ => Value::Null,
    }
}

pub(crate) fn validate(patch: &Value, assistant: bool) -> CoreResult<()> {
    let map = patch
        .as_object()
        .ok_or_else(|| CoreError::Validation("设置请传键值对象".into()))?;
    if map.is_empty() && assistant {
        return Err(CoreError::Validation("请至少指定一项设置".into()));
    }
    for (k, v) in map {
        let choices = options(k);
        if (assistant && k == "assistant_host") || choices.is_null() {
            return Err(CoreError::Validation(format!("不支持设置 {k}")));
        }
        if !choices.as_array().is_some_and(|a| a.contains(v)) {
            return Err(CoreError::Validation(format!("{k} 请从 {choices} 中选择")));
        }
    }
    Ok(())
}
pub fn get(c: &Connection) -> CoreResult<Value> {
    with_snapshot(c, |tx| {
        let mut out = json!({});
        for k in KEYS {
            if let Some(raw) = settings_repo::get(tx, &format!("pref.{k}"))? {
                // 不认识的取值当作没存过，不影响其他设置
                if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                    if options(k).as_array().is_some_and(|a| a.contains(&v)) {
                        out[k] = v;
                    }
                }
            }
        }
        Ok(out)
    })
}

/// 全部设置的当前取值，没存过的给默认值。
pub fn current(c: &Connection) -> CoreResult<Value> {
    let mut out = json!({});
    for k in KEYS {
        out[k] = options(k)[0].clone();
    }
    if let (Some(all), Value::Object(stored)) = (out.as_object_mut(), get(c)?) {
        all.extend(stored);
    }
    Ok(out)
}

pub(crate) fn effective(c: &Connection, patch: &Value) -> CoreResult<Value> {
    let stored = get(c)?;
    let mut before = json!({});
    for k in KEYS.into_iter().filter(|k| patch.get(*k).is_some()) {
        before[k] = stored
            .get(k)
            .cloned()
            .unwrap_or_else(|| options(k)[0].clone());
    }
    Ok(before)
}

pub(crate) fn apply(
    tx: &Connection,
    patch: &Value,
    author: Author<'_>,
) -> CoreResult<BTreeMap<String, DateTime<Utc>>> {
    validate(patch, author.draft_id.is_some())?;
    let mut stamps = BTreeMap::new();
    for k in KEYS.into_iter().filter(|k| patch.get(*k).is_some()) {
        let key = format!("pref.{k}");
        settings_repo::set(tx, &key, &patch[k].to_string())?;
        let at = settings_repo::updated_at(tx, &key)?
            .ok_or_else(|| CoreError::Conflict("设置未写入".into()))?;
        stamps.insert(k.to_owned(), at);
    }
    if !stamps.is_empty() {
        let mut detail = json!({"keys":stamps.keys().collect::<Vec<_>>()});
        if let Some(id) = author.draft_id {
            detail["draft_id"] = json!(id);
        }
        activity_repo::record(
            tx,
            Utc::now(),
            author.actor,
            "settings.update",
            "setting",
            None,
            &detail,
        )?;
    }
    Ok(stamps)
}

pub fn set(c: &Connection, patch: Value, actor: Actor) -> CoreResult<Value> {
    todo_service::write(c, |tx| {
        apply(tx, &patch, actor.into())?;
        get(tx)
    })
}
