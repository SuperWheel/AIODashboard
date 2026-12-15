//! 待办用例。每次本地写入在同一事务内完成实体、字段时钟、变更日志和审计，提交后刷新快照。
use chrono::Utc;
use dashboard_domain::{
    id_prefix, new_id, Actor, AttachmentKind, AttachmentMeta, Recurrence, Todo, TodoAttachment,
    TodoStatus,
};
use dashboard_storage::{attachment_repo, task_repo::TaskQuery, todo_repo, with_tx};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

use crate::{
    blob_store,
    context_service::local_today,
    snapshot,
    sync_merge::{local_change, ATTACHMENT, TODO},
    task_service,
    todo_view::{self, validate_day, DayAgenda, DayCounts, TodoView},
    CoreError, CoreResult,
};

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateTodoInput {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    #[serde(alias = "day")]
    pub planned_day: Option<String>,
    #[serde(default)]
    pub links: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct TodoDetail {
    #[serde(flatten)]
    pub view: TodoView,
    pub attachments: Vec<TodoAttachment>,
}

#[derive(Debug, Serialize)]
pub struct ImportReport {
    pub dry_run: bool,
    pub task_ids: Vec<String>,
    pub todos: Vec<Todo>,
}

fn write<T>(conn: &Connection, f: impl FnOnce(&Connection) -> CoreResult<T>) -> CoreResult<T> {
    let before = conn.total_changes();
    let result = with_tx(conn, f)?;
    if conn.total_changes() != before {
        snapshot::refresh(conn);
    }
    Ok(result)
}

fn unique(ids: Vec<String>, kind: &str, input: &str) -> CoreResult<String> {
    match ids.as_slice() {
        [] => Err(CoreError::NotFound(format!("{kind} {input}"))),
        [id] => Ok(id.clone()),
        _ => Err(CoreError::Validation(format!(
            "ID 后缀 {input} 不唯一，请输入更长的后缀"
        ))),
    }
}

fn lookup(conn: &Connection, input: &str) -> CoreResult<Todo> {
    if let Some(t) = todo_repo::get(conn, input)? {
        return Ok(t);
    }
    let id = unique(todo_repo::suffix_ids(conn, input)?, TODO, input)?;
    todo_repo::get(conn, &id)?.ok_or(CoreError::NotFound(id))
}

pub fn get_todo(conn: &Connection, id: &str) -> CoreResult<Todo> {
    let t = lookup(conn, id)?;
    if t.deleted_at.is_some() {
        return Err(CoreError::NotFound(format!("todo {id}")));
    }
    Ok(t)
}

pub fn show(conn: &Connection, id: &str) -> CoreResult<TodoDetail> {
    let t = get_todo(conn, id)?;
    Ok(TodoDetail {
        attachments: attachment_repo::list(conn, &t.id)?,
        view: todo_view::project(t, &local_today())?,
    })
}

pub(crate) fn agenda_on(conn: &Connection, day: &str, today: &str) -> CoreResult<DayAgenda> {
    let rows = todo_repo::candidates(conn, day, day, Some(day), (day == today).then_some(today))?;
    todo_view::day_agenda(&rows, day, today)
}

pub fn day_agenda(conn: &Connection, day: &str) -> CoreResult<DayAgenda> {
    agenda_on(conn, day, &local_today())
}

pub fn month_summary(conn: &Connection, month: &str) -> CoreResult<Vec<DayCounts>> {
    let today = local_today();
    let (start, end) = todo_view::month_bounds(month)?;
    let rows = todo_repo::candidates(
        conn,
        &start,
        &end,
        None,
        today.starts_with(month).then_some(&today),
    )?;
    todo_view::month_summary(&rows, month, &today)
}

pub fn list_range(
    conn: &Connection,
    from: Option<&str>,
    to: Option<&str>,
) -> CoreResult<Vec<TodoView>> {
    let (from, to) = (from.unwrap_or("0001-01-01"), to.unwrap_or("9999-12-31"));
    validate_day(from)?;
    validate_day(to)?;
    if from > to {
        return Err(CoreError::Validation("起始日不能晚于截止日".into()));
    }
    let today = local_today();
    let mut rows = todo_repo::candidates(conn, from, to, None, None)?
        .into_iter()
        .map(|t| todo_view::project(t, &today))
        .collect::<CoreResult<Vec<_>>>()?;
    todo_view::by_day(&mut rows);
    Ok(rows)
}

fn change(tx: &Connection, id: &str, patch: Value, actor: Actor, action: &str) -> CoreResult<Todo> {
    local_change(tx, TODO, id, patch, actor, action)?
        .todo
        .ok_or_else(|| CoreError::NotFound(id.into()))
}

fn insert(tx: &Connection, input: &CreateTodoInput, today: &str, actor: Actor) -> CoreResult<Todo> {
    let patch = json!({
        "title":input.title.trim(),"notes":input.notes,"planned_day":input.planned_day.as_deref().unwrap_or(today),
        "completion":{"status":"open","completed_at":null,"completed_day":null},
        "sort_order":0.0,"deleted":false
    });
    let t = change(
        tx,
        &new_id(id_prefix::TODO),
        patch,
        actor.clone(),
        "todo.create",
    )?;
    for link in &input.links {
        add_attachment(tx, link_meta(&t.id, link, None), actor.clone())?;
    }
    Ok(t)
}

pub fn create_todo(conn: &Connection, input: &CreateTodoInput, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| insert(tx, input, &local_today(), actor))
}

pub fn create_batch(
    conn: &Connection,
    inputs: &[CreateTodoInput],
    actor: Actor,
) -> CoreResult<Vec<Todo>> {
    let today = local_today();
    write(conn, |tx| {
        inputs
            .iter()
            .map(|i| insert(tx, i, &today, actor.clone()))
            .collect()
    })
}

pub fn edit_todo(
    conn: &Connection,
    id: &str,
    title: Option<&str>,
    notes: Option<&str>,
    sort_order: Option<f64>,
    actor: Actor,
) -> CoreResult<Todo> {
    if title.is_none() && notes.is_none() && sort_order.is_none() {
        return Err(CoreError::Validation("请提供标题、备注或排序值".into()));
    }
    write(conn, |tx| {
        let t = get_todo(tx, id)?;
        let mut patch = json!({});
        if let Some(title) = title.map(str::trim).filter(|s| *s != t.title) {
            patch["title"] = json!(title);
        }
        if let Some(notes) = notes.filter(|s| *s != t.notes) {
            patch["notes"] = json!(notes);
        }
        if let Some(order) = sort_order.filter(|n| *n != t.sort_order) {
            patch["sort_order"] = json!(order);
        }
        if patch == json!({}) {
            return Ok(t);
        }
        change(tx, &t.id, patch, actor, "todo.edit")
    })
}

pub fn set_done(conn: &Connection, id: &str, done: bool, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = get_todo(tx, id)?;
        if (t.status == TodoStatus::Done) == done {
            return Ok(t);
        }
        let (action, completion) = if done {
            (
                "todo.done",
                json!({"status":"done","completed_at":Utc::now(),"completed_day":local_today()}),
            )
        } else {
            (
                "todo.reopen",
                json!({"status":"open","completed_at":null,"completed_day":null}),
            )
        };
        change(tx, &t.id, json!({"completion":completion}), actor, action)
    })
}

pub fn move_todo(conn: &Connection, id: &str, day: &str, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = get_todo(tx, id)?;
        if t.planned_day == day {
            return Ok(t);
        }
        change(tx, &t.id, json!({"planned_day":day}), actor, "todo.move")
    })
}

pub fn set_deleted(conn: &Connection, id: &str, deleted: bool, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = lookup(tx, id)?;
        if t.deleted_at.is_some() == deleted {
            return Ok(t);
        }
        change(
            tx,
            &t.id,
            json!({"deleted":deleted}),
            actor,
            if deleted {
                "todo.delete"
            } else {
                "todo.restore"
            },
        )
    })
}

fn add_attachment(
    tx: &Connection,
    meta: AttachmentMeta,
    actor: Actor,
) -> CoreResult<TodoAttachment> {
    let id = new_id(id_prefix::ATTACHMENT);
    let patch = json!({"meta":meta,"sort_order":0.0,"deleted":false});
    local_change(tx, ATTACHMENT, &id, patch, actor, "todo.attach")?
        .attachment
        .ok_or(CoreError::NotFound(id))
}

fn link_meta(id: &str, url: &str, title: Option<&str>) -> AttachmentMeta {
    AttachmentMeta {
        todo_id: id.into(),
        kind: AttachmentKind::Link,
        url: Some(url.trim().into()),
        title: title.map(String::from),
        blob_sha256: None,
        mime: None,
        size_bytes: None,
        width: None,
        height: None,
    }
}

pub fn attach_link(
    conn: &Connection,
    id: &str,
    url: &str,
    title: Option<&str>,
    actor: Actor,
) -> CoreResult<TodoAttachment> {
    write(conn, |tx| {
        add_attachment(tx, link_meta(&get_todo(tx, id)?.id, url, title), actor)
    })
}

pub fn attach_image(
    conn: &Connection,
    id: &str,
    dir: &Path,
    file: &Path,
    actor: Actor,
) -> CoreResult<TodoAttachment> {
    let todo_id = get_todo(conn, id)?.id;
    let image = blob_store::put(dir, file)?;
    write(conn, |tx| {
        let t = get_todo(tx, &todo_id)?;
        let meta = AttachmentMeta {
            todo_id: t.id,
            kind: AttachmentKind::Image,
            url: None,
            title: None,
            blob_sha256: Some(image.sha256),
            mime: Some(image.mime.into()),
            size_bytes: Some(image.size_bytes),
            width: Some(image.width),
            height: Some(image.height),
        };
        add_attachment(tx, meta, actor)
    })
}

fn attachment(tx: &Connection, id: &str) -> CoreResult<TodoAttachment> {
    if let Some(a) = attachment_repo::get(tx, id)? {
        return Ok(a);
    }
    let full = unique(attachment_repo::suffix_ids(tx, id)?, ATTACHMENT, id)?;
    attachment_repo::get(tx, &full)?.ok_or(CoreError::NotFound(full))
}

pub fn reorder_attachment(
    conn: &Connection,
    id: &str,
    order: f64,
    actor: Actor,
) -> CoreResult<TodoAttachment> {
    write(conn, |tx| {
        let a = attachment(tx, id)?;
        if a.deleted_at.is_some() {
            return Err(CoreError::NotFound(a.id));
        }
        if a.sort_order == order {
            return Ok(a);
        }
        local_change(
            tx,
            ATTACHMENT,
            &a.id,
            json!({"sort_order":order}),
            actor,
            "todo.attachment.reorder",
        )?
        .attachment
        .ok_or(CoreError::NotFound(a.id))
    })
}

pub fn detach(conn: &Connection, id: &str, actor: Actor) -> CoreResult<TodoAttachment> {
    write(conn, |tx| {
        let a = attachment(tx, id)?;
        if a.deleted_at.is_some() {
            return Ok(a);
        }
        local_change(
            tx,
            ATTACHMENT,
            &a.id,
            json!({"deleted":true}),
            actor,
            "todo.detach",
        )?
        .attachment
        .ok_or(CoreError::NotFound(a.id))
    })
}

pub fn import_once_tasks(
    conn: &Connection,
    dry_run: bool,
    actor: Actor,
) -> CoreResult<ImportReport> {
    write(conn, |tx| {
        let today = local_today();
        let mut report = ImportReport {
            dry_run,
            task_ids: vec![],
            todos: vec![],
        };
        let tasks = task_service::list_tasks(
            tx,
            &TaskQuery {
                active_only: true,
                limit: i64::MAX,
                ..Default::default()
            },
        )?;
        for task in tasks
            .into_iter()
            .filter(|t| t.recurrence == Recurrence::Once)
        {
            if !dry_run {
                let input = CreateTodoInput {
                    title: task.title.clone(),
                    ..Default::default()
                };
                report
                    .todos
                    .push(insert(tx, &input, &today, actor.clone())?);
                task_service::archive_active(tx, &task, &today, actor.clone())?;
            }
            report.task_ids.push(task.id);
        }
        Ok(report)
    })
}
