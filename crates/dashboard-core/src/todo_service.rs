//! 待办用例。每次本地写入在同一事务内完成实体、字段时钟、变更日志和审计，提交后刷新快照。
use chrono::{DateTime, Utc};
use dashboard_domain::{
    id_prefix, new_id, Actor, AttachmentKind, AttachmentMeta, Recurrence, Todo, TodoAttachment,
    TodoStatus, TodoTime,
};
use dashboard_storage::{attachment_repo, task_repo::TaskQuery, todo_repo, with_snapshot, with_tx};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use crate::{
    blob_store,
    context_service::local_today,
    logical_day, snapshot,
    sync_merge::{local_change, ATTACHMENT, TODO},
    task_service,
    todo_view::{self, validate_day, DayAgenda, DayCounts, TodoHeatmap, TodoNode, TodoView},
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
    pub time: Option<TodoTime>,
    /// 父任务 ID 或唯一后缀。子任务不给计划日时跟随父任务。
    pub parent_id: Option<String>,
}

/// 外层 `None` 表示不改；`time`、`parent_id` 的内层 `None` 表示清除。
#[derive(Debug, Default)]
pub struct EditTodo {
    pub title: Option<String>,
    pub notes: Option<String>,
    pub sort_order: Option<f64>,
    pub time: Option<Option<TodoTime>>,
    pub parent_id: Option<Option<String>>,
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

/// 生效的父任务，可能已删除。规则见 [`todo_view::is_child_of`]。
fn parent_of(conn: &Connection, t: &Todo) -> CoreResult<Option<Todo>> {
    let Some(id) = &t.parent_id else {
        return Ok(None);
    };
    Ok(todo_repo::get(conn, id)?.filter(|p| todo_view::is_child_of(t, p)))
}

/// 未删除的生效子任务。
fn children_of(conn: &Connection, parent: &Todo) -> CoreResult<Vec<Todo>> {
    if parent.parent_id.is_some() {
        return Ok(vec![]);
    }
    Ok(todo_repo::children(conn, &parent.id)?)
}

pub fn get_todo(conn: &Connection, id: &str) -> CoreResult<Todo> {
    let t = lookup(conn, id)?;
    let hidden =
        t.deleted_at.is_some() || parent_of(conn, &t)?.is_some_and(|p| p.deleted_at.is_some());
    if hidden {
        return Err(CoreError::NotFound(format!("todo {id}")));
    }
    Ok(t)
}

/// 写操作的返回值：跟随父任务的子任务填入父任务的日期，不暴露占位值。
fn with_effective_day(conn: &Connection, mut t: Todo) -> CoreResult<Todo> {
    if let Some(p) = parent_of(conn, &t)? {
        t.planned_day = todo_view::child_schedule(&t, &p).0;
    }
    Ok(t)
}

fn leaf(conn: &Connection, todo: Todo) -> CoreResult<TodoNode> {
    let (link_count, image_count) = attachment_repo::counts(conn, &todo.id)?;
    Ok(TodoNode {
        link_count,
        image_count,
        ..todo.into()
    })
}

fn node(conn: &Connection, todo: Todo) -> CoreResult<TodoNode> {
    let children = children_of(conn, &todo)?
        .into_iter()
        .map(|c| leaf(conn, c))
        .collect::<CoreResult<_>>()?;
    Ok(TodoNode {
        children,
        ..leaf(conn, todo)?
    })
}

/// 把命中的行归并为顶层待办。命中子任务时取其父任务，日期筛选由调用方再做一次。
fn top_level(conn: &Connection, rows: Vec<Todo>) -> CoreResult<Vec<TodoNode>> {
    let mut seen = HashSet::new();
    let mut nodes = vec![];
    for t in rows {
        let root = parent_of(conn, &t)?.unwrap_or(t);
        if root.deleted_at.is_none() && seen.insert(root.id.clone()) {
            nodes.push(node(conn, root)?);
        }
    }
    Ok(nodes)
}

pub fn show(conn: &Connection, id: &str) -> CoreResult<TodoDetail> {
    with_snapshot(conn, |conn| {
        let t = get_todo(conn, id)?;
        let attachments = attachment_repo::list(conn, &t.id)?;
        let id = t.id.clone();
        // 子任务的生效时间可能取决于同级，所以从父任务整组投影。
        let root = parent_of(conn, &t)?.unwrap_or(t);
        let mut view = todo_view::project(&node(conn, root)?, &local_today())?;
        if view.todo.id != id {
            view = view
                .children
                .into_iter()
                .find(|c| c.todo.id == id)
                .ok_or(CoreError::NotFound(id))?;
        }
        Ok(TodoDetail { view, attachments })
    })
}

pub(crate) fn agenda_on(conn: &Connection, day: &str, today: &str) -> CoreResult<DayAgenda> {
    let nodes = with_snapshot(conn, |conn| {
        let rows =
            todo_repo::candidates(conn, day, day, Some(day), (day == today).then_some(today))?;
        top_level(conn, rows)
    })?;
    todo_view::day_agenda(&nodes, day, today)
}

/// 完成热力图。顶层待办与子任务都计数，父任务已删除的不计。
pub fn heatmap(conn: &Connection, weeks: u32) -> CoreResult<TodoHeatmap> {
    let today = local_today();
    let mut done = BTreeMap::new();
    with_snapshot(conn, |conn| -> CoreResult<()> {
        for t in todo_repo::completed_through(conn, &today)? {
            if parent_of(conn, &t)?.is_some_and(|p| p.deleted_at.is_some()) {
                continue;
            }
            if let Some(day) = t.completed_day {
                *done.entry(day).or_insert(0) += 1;
            }
        }
        Ok(())
    })?;
    todo_view::heatmap(&done, weeks, &today)
}

pub fn day_agenda(conn: &Connection, day: &str) -> CoreResult<DayAgenda> {
    agenda_on(conn, day, &local_today())
}

pub fn month_summary(conn: &Connection, month: &str) -> CoreResult<Vec<DayCounts>> {
    let today = local_today();
    let (start, end) = todo_view::month_bounds(month)?;
    let nodes = with_snapshot(conn, |conn| {
        let open_before = today.starts_with(month).then_some(today.as_str());
        let rows = todo_repo::candidates(conn, &start, &end, None, open_before)?;
        top_level(conn, rows)
    })?;
    todo_view::month_summary(&nodes, month, &today)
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
    let nodes = with_snapshot(conn, |conn| {
        top_level(conn, todo_repo::candidates(conn, from, to, None, None)?)
    })?;
    let mut rows = nodes
        .iter()
        .filter(|n| (from..=to).contains(&n.todo.planned_day.as_str()))
        .map(|n| todo_view::project(n, &today))
        .collect::<CoreResult<Vec<_>>>()?;
    todo_view::by_day(&mut rows);
    Ok(rows)
}

fn change(tx: &Connection, id: &str, patch: Value, actor: Actor, action: &str) -> CoreResult<Todo> {
    local_change(tx, TODO, id, patch, actor, action)?
        .todo
        .ok_or_else(|| CoreError::NotFound(id.into()))
}

/// 可以挂子任务的父任务：未删除，且自己不是子任务。
fn valid_parent(tx: &Connection, id: &str) -> CoreResult<Todo> {
    let p = get_todo(tx, id)?;
    if p.parent_id.is_some() {
        return Err(CoreError::Validation(
            "只支持一级子任务，不能放到子任务下面".into(),
        ));
    }
    Ok(p)
}

fn completion(at: Option<(DateTime<Utc>, &str)>) -> Value {
    let status = if at.is_some() { "done" } else { "open" };
    json!({"completion":{"status":status,"completed_at":at.map(|v| v.0),"completed_day":at.map(|v| v.1)}})
}

fn reopen(tx: &Connection, id: &str, actor: Actor) -> CoreResult<Todo> {
    change(tx, id, completion(None), actor, "todo.reopen")
}

/// 改动日期、时间或归属之后调用，不满足时整个事务回滚。
fn check_limit(tx: &Connection, child: &Todo) -> CoreResult<()> {
    match parent_of(tx, child)? {
        Some(p) => todo_view::check_not_later(child, &p),
        None => Ok(()),
    }
}

/// 新增、移入、重开或恢复了未完成的子任务时，已完成的父任务改回未完成。
fn reopen_done_parent(tx: &Connection, child: &Todo, actor: Actor) -> CoreResult<()> {
    if child.status == TodoStatus::Open {
        if let Some(p) = parent_of(tx, child)?.filter(|p| p.status == TodoStatus::Done) {
            reopen(tx, &p.id, actor)?;
        }
    }
    Ok(())
}

fn insert(tx: &Connection, input: &CreateTodoInput, today: &str, actor: Actor) -> CoreResult<Todo> {
    let parent = input
        .parent_id
        .as_deref()
        .map(|id| valid_parent(tx, id))
        .transpose()?;
    // 顶层缺省今天；子任务缺省为空，即跟随父任务。
    let day = input
        .planned_day
        .as_deref()
        .or(parent.is_none().then_some(today));
    let mut patch = json!({
        "title":input.title.trim(),"notes":input.notes,"planned_day":day,
        "completion":{"status":"open","completed_at":null,"completed_day":null},
        "sort_order":0.0,"deleted":false
    });
    if let Some(time) = &input.time {
        patch["time"] = json!(time);
    }
    if let Some(p) = &parent {
        patch["parent_id"] = json!(p.id);
    }
    let t = change(
        tx,
        &new_id(id_prefix::TODO),
        patch,
        actor.clone(),
        "todo.create",
    )?;
    check_limit(tx, &t)?;
    reopen_done_parent(tx, &t, actor.clone())?;
    for link in &input.links {
        add_attachment(tx, link_meta(&t.id, link, None), actor.clone())?;
    }
    with_effective_day(tx, t)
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
    let input = EditTodo {
        title: title.map(String::from),
        notes: notes.map(String::from),
        sort_order,
        ..Default::default()
    };
    edit(conn, id, &input, actor)
}

pub fn set_time(
    conn: &Connection,
    id: &str,
    time: Option<TodoTime>,
    actor: Actor,
) -> CoreResult<Todo> {
    let input = EditTodo {
        time: Some(time),
        ..Default::default()
    };
    edit(conn, id, &input, actor)
}

/// 传 `None` 提成顶层。
pub fn set_parent(
    conn: &Connection,
    id: &str,
    parent_id: Option<&str>,
    actor: Actor,
) -> CoreResult<Todo> {
    let input = EditTodo {
        parent_id: Some(parent_id.map(String::from)),
        ..Default::default()
    };
    edit(conn, id, &input, actor)
}

pub fn edit(conn: &Connection, id: &str, input: &EditTodo, actor: Actor) -> CoreResult<Todo> {
    if input.title.is_none()
        && input.notes.is_none()
        && input.sort_order.is_none()
        && input.time.is_none()
        && input.parent_id.is_none()
    {
        return Err(CoreError::Validation(
            "请提供标题、备注、时间、父任务或排序值".into(),
        ));
    }
    write(conn, |tx| {
        let mut t = get_todo(tx, id)?;
        let mut patch = json!({});
        if let Some(title) = input
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| *s != t.title)
        {
            patch["title"] = json!(title);
        }
        if let Some(notes) = input.notes.as_ref().filter(|s| **s != t.notes) {
            patch["notes"] = json!(notes);
        }
        if let Some(order) = input.sort_order.filter(|n| *n != t.sort_order) {
            patch["sort_order"] = json!(order);
        }
        if let Some(time) = input.time.as_ref().filter(|v| **v != t.time) {
            patch["time"] = json!(time);
        }
        let mut limited = patch.get("time").is_some();
        if patch != json!({}) {
            t = change(tx, &t.id, patch, actor.clone(), "todo.edit")?;
        }
        if let Some(parent) = &input.parent_id {
            let before = t.parent_id.clone();
            t = reparent(tx, t, parent.as_deref(), actor.clone())?;
            if t.parent_id != before {
                limited = true;
                reopen_done_parent(tx, &t, actor)?;
            }
        }
        if limited {
            check_limit(tx, &t)?;
        }
        with_effective_day(tx, t)
    })
}

fn reparent(tx: &Connection, t: Todo, parent: Option<&str>, actor: Actor) -> CoreResult<Todo> {
    let parent = parent.map(|id| valid_parent(tx, id)).transpose()?;
    let mut patch = json!({"parent_id":parent.as_ref().map(|p| &p.id)});
    match &parent {
        Some(p) if p.id == t.id => {
            return Err(CoreError::Validation("不能把待办放到自己下面".into()));
        }
        Some(_) if !children_of(tx, &t)?.is_empty() => {
            return Err(CoreError::Validation(
                "它自己有子任务，不能再放到别的待办下面".into(),
            ));
        }
        Some(_) => {}
        // 提成顶层后没有父任务可跟随，把当时的日期写成自己的。
        None => {
            let day = with_effective_day(tx, t.clone())?.planned_day;
            if t.day_inherited || day != t.planned_day {
                patch["planned_day"] = json!(day);
            }
        }
    }
    if t.parent_id.as_ref() == parent.as_ref().map(|p| &p.id) {
        return Ok(t);
    }
    change(tx, &t.id, patch, actor, "todo.set_parent")
}

/// 完成父任务连带未完成的子任务，它们的 `completed_at` 与父任务相同；
/// 取消完成时据此只退回这一批。
pub fn set_done(conn: &Connection, id: &str, done: bool, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = get_todo(tx, id)?;
        if (t.status == TodoStatus::Done) == done {
            return with_effective_day(tx, t);
        }
        let children = children_of(tx, &t)?;
        let next = if done {
            let today = local_today();
            let patch = completion(Some((Utc::now(), &today)));
            for c in children.iter().filter(|c| c.status == TodoStatus::Open) {
                change(tx, &c.id, patch.clone(), actor.clone(), "todo.done")?;
            }
            change(tx, &t.id, patch, actor.clone(), "todo.done")?
        } else {
            for c in children
                .iter()
                .filter(|c| c.status == TodoStatus::Done && c.completed_at == t.completed_at)
            {
                reopen(tx, &c.id, actor.clone())?;
            }
            reopen(tx, &t.id, actor.clone())?
        };
        reopen_done_parent(tx, &next, actor)?;
        with_effective_day(tx, next)
    })
}

/// 改期。父任务改期时，有自己日期的子任务移动相同天数。
pub fn move_todo(conn: &Connection, id: &str, day: &str, actor: Actor) -> CoreResult<Todo> {
    validate_day(day)?;
    write(conn, |tx| {
        let t = get_todo(tx, id)?;
        if t.planned_day == day && !t.day_inherited {
            return with_effective_day(tx, t);
        }
        let shift = logical_day::days_between(&t.planned_day, day)?;
        let children = children_of(tx, &t)?;
        let next = change(
            tx,
            &t.id,
            json!({"planned_day":day}),
            actor.clone(),
            "todo.move",
        )?;
        for c in children.iter().filter(|c| !c.day_inherited) {
            let day = logical_day::add_days(&c.planned_day, shift)?;
            change(
                tx,
                &c.id,
                json!({"planned_day":day}),
                actor.clone(),
                "todo.move",
            )?;
        }
        check_limit(tx, &next)?;
        with_effective_day(tx, next)
    })
}

/// 清除子任务自己的日期，恢复为跟随父任务。
pub fn follow_parent_day(conn: &Connection, id: &str, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = get_todo(tx, id)?;
        if parent_of(tx, &t)?.is_none() {
            return Err(CoreError::Validation(
                "只有子任务可以跟随父任务的日期".into(),
            ));
        }
        if t.day_inherited {
            return with_effective_day(tx, t);
        }
        let next = change(
            tx,
            &t.id,
            json!({"planned_day":null}),
            actor.clone(),
            "todo.move",
        )?;
        check_limit(tx, &next)?;
        with_effective_day(tx, next)
    })
}

/// 删除父任务只写父任务一条变更，子任务的可见性由父任务推出。
pub fn set_deleted(conn: &Connection, id: &str, deleted: bool, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = lookup(tx, id)?;
        if parent_of(tx, &t)?.is_some_and(|p| p.deleted_at.is_some()) {
            return Err(if deleted {
                CoreError::NotFound(format!("todo {id}"))
            } else {
                CoreError::Conflict("父任务已删除，请先恢复父任务".into())
            });
        }
        if t.deleted_at.is_some() == deleted {
            return with_effective_day(tx, t);
        }
        let action = if deleted {
            "todo.delete"
        } else {
            "todo.restore"
        };
        let next = change(tx, &t.id, json!({"deleted":deleted}), actor.clone(), action)?;
        if !deleted {
            reopen_done_parent(tx, &next, actor)?;
        }
        with_effective_day(tx, next)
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
    title: Option<&str>,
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
            title: title.map(String::from),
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
        get_todo(tx, &a.meta.todo_id)?;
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
        get_todo(tx, &a.meta.todo_id)?;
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
