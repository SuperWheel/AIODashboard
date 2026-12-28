use crate::{
    sync_merge::{local_change, Author, TAG},
    todo_service::write,
    CoreError, CoreResult,
};
use dashboard_domain::{id_prefix, new_id, Actor, Tag};
use dashboard_storage::tag_repo;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditTag {
    pub name: Option<String>,
    pub color: Option<String>,
    #[serde(alias = "sortOrder")]
    pub sort_order: Option<f64>,
}

pub fn list(c: &Connection) -> CoreResult<Vec<Tag>> {
    Ok(tag_repo::list(c)?)
}

/// 标签命令按完整编号或唯一后缀查找，含已删除的标签。
pub fn resolve_id(c: &Connection, input: &str) -> CoreResult<String> {
    if let Some(tag) = tag_repo::get(c, input)? {
        return Ok(tag.id);
    }
    match tag_repo::suffix_ids(c, input)?.as_slice() {
        [] => Err(CoreError::NotFound(format!("tag {input}"))),
        [id] => Ok(id.clone()),
        _ => Err(CoreError::Validation(format!(
            "ID 后缀 {input} 不唯一，请输入更长的后缀"
        ))),
    }
}

/// 绑定待办时优先匹配名称，离线合并后可能重名。
pub fn resolve_active(c: &Connection, input: &str) -> CoreResult<String> {
    let mut matches = list(c)?.into_iter().filter(|tag| tag.name == input);
    if let Some(tag) = matches.next() {
        if matches.next().is_some() {
            return Err(CoreError::Validation("标签重名，请使用 ID".into()));
        }
        return Ok(tag.id);
    }
    let id = resolve_id(c, input)?;
    require_active(c, &id)?;
    Ok(id)
}

fn get(c: &Connection, id: &str) -> CoreResult<Tag> {
    tag_repo::get(c, id)?.ok_or_else(|| CoreError::NotFound(format!("tag {id}")))
}

pub(crate) fn require_active(c: &Connection, id: &str) -> CoreResult<()> {
    if get(c, id)?.deleted_at.is_some() {
        return Err(CoreError::NotFound(format!("tag {id}")));
    }
    Ok(())
}

fn unique(c: &Connection, id: &str, name: &str) -> CoreResult<()> {
    if list(c)?.iter().any(|t| t.id != id && t.name == name) {
        return Err(CoreError::Conflict("标签名已存在".into()));
    }
    Ok(())
}

pub(crate) fn change<'a>(
    c: &Connection,
    id: &str,
    patch: Value,
    actor: impl Into<Author<'a>>,
    action: &str,
) -> CoreResult<Tag> {
    local_change(c, TAG, id, patch, actor, action)?
        .tag
        .ok_or_else(|| CoreError::NotFound(id.into()))
}

pub fn create(c: &Connection, name: &str, color: &str, actor: Actor) -> CoreResult<Tag> {
    write(c, |tx| insert(tx, name, color, actor.into()))
}

pub(crate) fn insert(
    tx: &Connection,
    name: &str,
    color: &str,
    author: Author<'_>,
) -> CoreResult<Tag> {
    let id = new_id(id_prefix::TAG);
    unique(tx, &id, name.trim())?;
    change(
        tx,
        &id,
        json!({"name":name.trim(),"color":color,"sort_order":0.0,"deleted":false}),
        author,
        "tag.create",
    )
}

pub fn edit(c: &Connection, id: &str, input: &EditTag, actor: Actor) -> CoreResult<Tag> {
    write(c, |tx| {
        let t = get(tx, id)?;
        if t.deleted_at.is_some() {
            return Err(CoreError::NotFound(id.into()));
        }
        let mut patch = json!({});
        if let Some(name) = input
            .name
            .as_deref()
            .map(str::trim)
            .filter(|n| *n != t.name)
        {
            unique(tx, id, name)?;
            patch["name"] = json!(name);
        }
        if let Some(color) = input.color.as_ref().filter(|v| **v != t.color) {
            patch["color"] = json!(color);
        }
        if let Some(order) = input.sort_order.filter(|n| *n != t.sort_order) {
            patch["sort_order"] = json!(order);
        }
        if patch == json!({}) {
            return Ok(t);
        }
        change(tx, id, patch, actor, "tag.edit")
    })
}

pub fn set_deleted(c: &Connection, id: &str, deleted: bool, actor: Actor) -> CoreResult<Tag> {
    write(c, |tx| {
        let t = get(tx, id)?;
        if t.deleted_at.is_some() == deleted {
            return Ok(t);
        }
        if !deleted {
            unique(tx, id, &t.name)?;
        }
        change(
            tx,
            id,
            json!({"deleted":deleted}),
            actor,
            if deleted { "tag.delete" } else { "tag.restore" },
        )
    })
}
