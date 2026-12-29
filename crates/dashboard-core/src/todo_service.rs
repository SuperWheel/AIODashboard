//! 待办用例。每次本地写入在同一事务内完成实体、字段时钟、变更日志和审计，提交后刷新快照。
mod repeat_write;
use chrono::{DateTime, Utc};
use dashboard_domain::{
    id_prefix, new_id, Actor, AttachmentKind, AttachmentMeta, Recurrence, RepeatSpec, Schedule,
    Todo, TodoAttachment, TodoKind, TodoOccurrence, TodoRepeat, TodoStatus,
};
use dashboard_storage::{
    attachment_repo, occurrence_repo, tag_repo, task_repo::TaskQuery, todo_repo,
    todo_repo::TodoRow, with_snapshot, with_tx,
};
pub(crate) use repeat_write::{
    check_due, complete_once, reopen_before, reopen_undo, restore_edit, undo_occurrence,
};
use repeat_write::{present, Series};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use crate::{
    blob_store,
    context_service::{local_now, LocalNow},
    kind,
    logical_day::{self, parse_day},
    repeat::{self, Family, Records, Rule, Window},
    schedule::{self, validate_day},
    snapshot,
    sync_merge::{local_change, Author, ATTACHMENT, TODO},
    tag_service, task_service,
    todo_view::{self, DayAgenda, DayCounts, TodoHeatmap, TodoNode, TodoView},
    CoreError, CoreResult,
};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateChildInput {
    pub title: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateTodoInput {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub schedule: Schedule,
    #[serde(default)]
    pub repeat: TodoRepeat,
    #[serde(default = "default_interval", alias = "repeatInterval")]
    pub repeat_interval: u8,
    #[serde(default, alias = "repeatWeekdays")]
    pub repeat_weekdays: Vec<u8>,
    #[serde(default)]
    pub location: String,
    pub kind: Option<TodoKind>,
    pub color: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub reminders: Option<Option<Vec<i64>>>,
    #[serde(default, alias = "remindAlarm")]
    pub remind_alarm: bool,
    #[serde(alias = "tagId")]
    pub tag_id: Option<String>,
    #[serde(default)]
    pub links: Vec<String>,
    #[serde(alias = "parentId")]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub children: Vec<CreateChildInput>,
}

fn default_interval() -> u8 {
    1
}

impl Default for CreateTodoInput {
    fn default() -> Self {
        Self {
            title: String::new(),
            notes: String::new(),
            schedule: Schedule::default(),
            repeat: TodoRepeat::None,
            repeat_interval: default_interval(),
            repeat_weekdays: vec![],
            location: String::new(),
            kind: None,
            color: None,
            reminders: None,
            remind_alarm: false,
            tag_id: None,
            links: vec![],
            parent_id: None,
            children: vec![],
        }
    }
}

// 缺键走 default，显式 null 才清除。
fn nullable<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(d).map(Some)
}

fn required_value<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Debug, Default, Deserialize, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct EditTodo {
    #[serde(deserialize_with = "required_value")]
    pub repeat: Option<TodoRepeat>,
    #[serde(alias = "repeatInterval", deserialize_with = "required_value")]
    pub repeat_interval: Option<u8>,
    #[serde(alias = "repeatWeekdays", deserialize_with = "required_value")]
    pub repeat_weekdays: Option<Vec<u8>>,
    pub title: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub notes: Option<Option<String>>,
    #[serde(alias = "sortOrder")]
    pub sort_order: Option<f64>,
    #[serde(deserialize_with = "nullable")]
    pub schedule: Option<Option<Schedule>>,
    #[serde(deserialize_with = "nullable")]
    pub location: Option<Option<String>>,
    #[serde(deserialize_with = "required_value")]
    pub kind: Option<TodoKind>,
    pub color: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub reminders: Option<Option<Vec<i64>>>,
    #[serde(alias = "remindAlarm", deserialize_with = "required_value")]
    pub remind_alarm: Option<bool>,
    #[serde(alias = "tagId", deserialize_with = "nullable")]
    pub tag_id: Option<Option<String>>,
}

impl EditTodo {
    pub(crate) fn edits_repeat(&self) -> bool {
        self.repeat.is_some() || self.repeat_interval.is_some() || self.repeat_weekdays.is_some()
    }

    pub(crate) fn repeat_spec(&self, current: &RepeatSpec) -> CoreResult<RepeatSpec> {
        let mut rule = if let Some(kind) = self.repeat {
            RepeatSpec::from(kind)
        } else {
            if current.repeat == TodoRepeat::None && self.edits_repeat() {
                return Err(CoreError::Validation("请先设置重复规则".into()));
            }
            current.clone()
        };
        if let Some(interval) = self.repeat_interval {
            rule.interval = interval;
        }
        if let Some(days) = &self.repeat_weekdays {
            rule.weekdays.clone_from(days);
        }
        Ok(rule)
    }
}

#[derive(Debug, Serialize)]
pub struct TodoSetDone {
    #[serde(flatten)]
    pub todo: Todo,
    pub occurrence_day: Option<String>,
    pub next_day: Option<String>,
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

pub(crate) fn write<T>(
    conn: &Connection,
    f: impl FnOnce(&Connection) -> CoreResult<T>,
) -> CoreResult<T> {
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

fn lookup(conn: &Connection, input: &str) -> CoreResult<TodoRow> {
    if let Some(t) = todo_repo::get(conn, input)? {
        return Ok(t);
    }
    let id = unique(todo_repo::suffix_ids(conn, input)?, TODO, input)?;
    todo_repo::get(conn, &id)?.ok_or(CoreError::NotFound(id))
}

/// 生效的父任务，可能已删除。规则见 [`todo_view::is_child_of`]。
pub(crate) fn parent_of(conn: &Connection, t: &Todo) -> CoreResult<Option<Todo>> {
    parent_row(conn, t)?
        .map(|row| present(conn, row))
        .transpose()
}

fn parent_row(conn: &Connection, t: &Todo) -> CoreResult<Option<TodoRow>> {
    let Some(id) = &t.parent_id else {
        return Ok(None);
    };
    Ok(todo_repo::get(conn, id)?.filter(|p| todo_view::is_child_of(t, p)))
}

/// 未删除的生效子任务。
fn children_of(conn: &Connection, parent: &TodoRow) -> CoreResult<Vec<TodoRow>> {
    if parent.parent_id.is_some() {
        return Ok(vec![]);
    }
    Ok(todo_repo::children(conn, &parent.id)?)
}

fn visible(conn: &Connection, id: &str) -> CoreResult<TodoRow> {
    let t = lookup(conn, id)?;
    let hidden =
        t.deleted_at.is_some() || parent_row(conn, &t)?.is_some_and(|p| p.deleted_at.is_some());
    if hidden {
        return Err(CoreError::NotFound(format!("todo {id}")));
    }
    Ok(t)
}

fn display_tag(conn: &Connection, mut t: Todo) -> CoreResult<Todo> {
    if let Some(id) = &t.tag_id {
        if tag_repo::get(conn, id)?.is_none_or(|tag| tag.deleted_at.is_some()) {
            t.tag_id = None;
        }
    }
    Ok(t)
}

pub fn get_todo(conn: &Connection, id: &str) -> CoreResult<Todo> {
    with_snapshot(conn, |conn| Ok(current_view(conn, id)?.todo))
}

fn current_view(conn: &Connection, input: &str) -> CoreResult<TodoView> {
    let row = lookup(conn, input)?;
    let missing = || CoreError::NotFound(format!("todo {input}"));
    let id = row.id.clone();
    let now = local_now();
    let nodes = top_level(conn, vec![row], Window::Current, &now)?;
    let root = nodes.first().ok_or_else(missing)?;
    let view = todo_view::project(root, &now)?;
    if view.todo.id == id {
        return Ok(view);
    }
    view.children
        .into_iter()
        .find(|v| v.todo.id == id)
        .ok_or_else(missing)
}

pub(crate) fn write_view(conn: &Connection, id: &str) -> CoreResult<TodoView> {
    with_snapshot(conn, |tx| current_view(tx, id))
}

fn load_records(
    conn: &Connection,
    window: Window<'_>,
    rows: &mut Vec<TodoRow>,
) -> CoreResult<Records> {
    let values = match window {
        Window::Current => return Ok(Records::new()),
        Window::Calendar(a, b) | Window::Range(a, b, _) => occurrence_repo::between(conn, a, b)?,
        Window::Stats(a, b) => occurrence_repo::completed_between(conn, a, b)?,
    };
    let mut records = Records::new();
    for (id, d, v) in values {
        if valid_record(&v) && validate_day(&d).is_ok() {
            records.entry(id).or_default().insert(parse_day(&d)?, v);
        }
    }
    let known: HashSet<_> = rows.iter().map(|r| r.id.as_str()).collect();
    let missing: Vec<_> = records
        .keys()
        .map(String::as_str)
        .filter(|id| !known.contains(id))
        .collect();
    if !missing.is_empty() {
        rows.extend(todo_repo::by_ids(conn, &missing)?);
    }
    Ok(records)
}

fn valid_record(v: &TodoOccurrence) -> bool {
    validate_day(&v.completed_day).is_ok() && schedule::validate(&v.schedule, true).is_ok()
}

fn ensure_record(
    conn: &Connection,
    records: &mut Records,
    id: &str,
    day: chrono::NaiveDate,
) -> CoreResult<bool> {
    if records.get(id).is_some_and(|m| m.contains_key(&day)) {
        return Ok(true);
    }
    if let Some(v) = occurrence_repo::get(conn, id, &day.to_string())?.filter(valid_record) {
        records.entry(id.into()).or_default().insert(day, v);
        return Ok(true);
    }
    Ok(false)
}

fn expand_family(
    conn: &Connection,
    family: Family,
    window: Window<'_>,
    today: chrono::NaiveDate,
    now: &LocalNow,
    records: &mut Records,
) -> CoreResult<Vec<TodoNode>> {
    if kind::effective_kind(&family.root, !family.children.is_empty()) == TodoKind::Event {
        return family.events(window, now, today);
    }
    let current = if let Some(rule) = Rule::of(&family.root) {
        for row in family.rows() {
            if let Some((day, v)) = repeat::legacy(row, rule)? {
                if !ensure_record(conn, records, &row.id, day)? {
                    records.entry(row.id.clone()).or_default().insert(day, v);
                }
            }
        }
        rule.current(today, |day| {
            ensure_record(conn, records, &family.root.id, day)
        })?
    } else {
        None
    };
    let days = family.days(window, current, records)?;
    // 补齐同一次的父子记录，完成日或计划日可能在窗口外。
    if !family.children.is_empty() {
        for &day in &days {
            for row in family.rows() {
                ensure_record(conn, records, &row.id, day)?;
            }
        }
    }
    family.expand(window, current, days, records)
}

/// 同组子任务共同决定生效时间，命中任意一条都要补齐整组。
pub(crate) fn family_nodes(
    conn: &Connection,
    mut rows: Vec<TodoRow>,
    window: Window<'_>,
    now: impl Into<LocalNow>,
) -> CoreResult<Vec<TodoNode>> {
    let now = now.into();
    let mut records = load_records(conn, window, &mut rows)?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let parent_ids: HashSet<_> = rows.iter().filter_map(|t| t.parent_id.as_deref()).collect();
    let parents: HashMap<_, _> =
        todo_repo::by_ids(conn, &parent_ids.into_iter().collect::<Vec<_>>())?
            .into_iter()
            .map(|p| (p.id.clone(), p))
            .collect();
    let mut roots = HashMap::new();
    for t in rows {
        if t.deleted_at.is_some() || t.title.is_empty() {
            continue;
        }
        let parent = t
            .parent_id
            .as_ref()
            .and_then(|id| parents.get(id))
            .filter(|p| todo_view::is_child_of(&t, p));
        let root = parent.cloned().unwrap_or(t);
        if root.deleted_at.is_none() && !root.title.is_empty() {
            roots.entry(root.id.clone()).or_insert(Family {
                root,
                children: vec![],
            });
        }
    }
    let ids = roots
        .values()
        .filter(|r| r.root.parent_id.is_none())
        .map(|r| r.root.id.as_str())
        .collect::<Vec<_>>();
    for child in todo_repo::children_many(conn, &ids)? {
        if let Some(p) = child.parent_id.as_ref().and_then(|id| roots.get_mut(id)) {
            if child.title.is_empty() {
                // 未收齐的子任务也算未删除，须与 EFFECTIVE_EVENT_SQL 一致。
                p.root.kind = TodoKind::Todo;
                continue;
            }
            p.children.push(child);
        }
    }
    let ids = roots
        .values()
        .flat_map(Family::rows)
        .map(|r| r.id.as_str())
        .collect::<Vec<_>>();
    let counts = todo_repo::attachment_counts(conn, &ids)?;
    let today = parse_day(&now.day)?;
    let mut nodes = vec![];
    for family in roots.into_values() {
        nodes.extend(expand_family(
            conn,
            family,
            window,
            today,
            &now,
            &mut records,
        )?);
    }
    let attach = |v: &mut TodoNode| {
        if let Some(&pair) = counts.get(&v.todo.id) {
            (v.link_count, v.image_count) = pair;
        }
    };
    for root in &mut nodes {
        attach(root);
        root.children.iter_mut().for_each(attach);
    }
    Ok(nodes)
}

fn top_level(
    conn: &Connection,
    rows: Vec<TodoRow>,
    window: Window<'_>,
    now: &LocalNow,
) -> CoreResult<Vec<TodoNode>> {
    let active: HashSet<_> = tag_repo::list(conn)?.into_iter().map(|t| t.id).collect();
    let mut nodes = family_nodes(conn, rows, window, now)?;
    for root in &mut nodes {
        for t in
            std::iter::once(&mut root.todo).chain(root.children.iter_mut().map(|v| &mut v.todo))
        {
            t.retain_tag(&active);
        }
    }
    Ok(nodes)
}

pub fn show(conn: &Connection, id: &str) -> CoreResult<TodoDetail> {
    with_snapshot(conn, |conn| {
        let view = current_view(conn, id)?;
        let attachments = attachment_repo::list(conn, &view.todo.id)?;
        Ok(TodoDetail { view, attachments })
    })
}

fn load_range(
    conn: &Connection,
    from: &str,
    to: &str,
    now: &LocalNow,
) -> CoreResult<Vec<TodoNode>> {
    with_snapshot(conn, |conn| {
        let today = now.day.as_str();
        let before = (from <= today && today <= to).then_some(today);
        top_level(
            conn,
            todo_repo::candidates(conn, from, to, before)?,
            Window::Calendar(from, to),
            now,
        )
    })
}

pub(crate) fn agenda_on(
    conn: &Connection,
    day: &str,
    now: impl Into<LocalNow>,
) -> CoreResult<DayAgenda> {
    let now = now.into();
    with_snapshot(conn, |conn| {
        let mut agenda = todo_view::day_agenda(&load_range(conn, day, day, &now)?, day, &now)?;
        let rows = crate::special_day_service::list_on(conn, &now.day)?;
        agenda.special_days = crate::special_day::occurring_on(&rows, day, &now.day)?;
        Ok(agenda)
    })
}

/// 月历连着前后两个月一起读，补齐整周后最多一百多天。
fn check_calendar_range(from: &str, to: &str) -> CoreResult<()> {
    validate_day(from)?;
    validate_day(to)?;
    if !(0..124).contains(&logical_day::days_between(from, to)?) {
        return Err(CoreError::Validation("日历范围须为 1–124 天".into()));
    }
    Ok(())
}

pub(crate) fn calendar_rows(
    conn: &Connection,
    from: &str,
    to: &str,
    now: impl Into<LocalNow>,
) -> CoreResult<(Vec<TodoNode>, Vec<crate::special_day::SpecialDayView>)> {
    let now = now.into();
    with_snapshot(conn, |conn| {
        Ok((
            load_range(conn, from, to, &now)?,
            crate::special_day_service::list_on(conn, &now.day)?,
        ))
    })
}

pub fn calendar(conn: &Connection, from: &str, to: &str) -> CoreResult<Vec<DayAgenda>> {
    check_calendar_range(from, to)?;
    let now = local_now();
    let (nodes, rows) = calendar_rows(conn, from, to, &now)?;
    logical_day::days_inclusive(from, to)?
        .iter()
        .map(|d| {
            let mut agenda = todo_view::day_agenda(&nodes, d, &now)?;
            agenda.special_days = crate::special_day::occurring_on(&rows, d, &now.day)?;
            Ok(agenda)
        })
        .collect()
}

fn undated_roots(conn: &Connection) -> CoreResult<Vec<TodoRow>> {
    let mut roots = Vec::new();
    for t in todo_repo::undated(conn)? {
        if !t.title.is_empty()
            && schedule::placement(&t).is_none()
            && parent_of(conn, &t)?.is_none()
        {
            roots.push(t);
        }
    }
    Ok(roots)
}

pub(crate) fn undated_count(conn: &Connection) -> CoreResult<usize> {
    with_snapshot(conn, |conn| Ok(undated_roots(conn)?.len()))
}

pub fn undated(conn: &Connection) -> CoreResult<Vec<TodoView>> {
    let now = local_now();
    let mut rows = with_snapshot(conn, |conn| {
        top_level(conn, undated_roots(conn)?, Window::Current, &now)?
            .iter()
            .map(|n| todo_view::project(n, &now))
            .collect::<CoreResult<Vec<_>>>()
    })?;
    todo_view::by_day(&mut rows);
    Ok(rows)
}

/// 完成热力图。顶层待办与子任务都计数，父任务已删除的不计。
pub fn heatmap(conn: &Connection, weeks: u32) -> CoreResult<TodoHeatmap> {
    heatmap_on(conn, weeks, local_now())
}
pub(crate) fn heatmap_on(
    conn: &Connection,
    weeks: u32,
    now: impl Into<LocalNow>,
) -> CoreResult<TodoHeatmap> {
    let now = now.into();
    with_snapshot(conn, |conn| {
        let todos = completion_counts(conn, &now.day)?;
        let mut map = todo_view::heatmap(&todos, weeks, &now)?;
        // 连续天数已经按待办算好，日程只需展开到可见窗口。
        let mut events = HashMap::new();
        for node in ended_events(conn, &map.from, &map.to, &now)? {
            if let Some((_, end)) = schedule::dates(&node.todo.schedule) {
                *events.entry(end.to_owned()).or_insert(0) += 1;
            }
        }
        for cell in &mut map.days {
            cell.event_count = events.get(&cell.day).copied().unwrap_or(0);
            cell.done_count += cell.event_count;
            map.total_done += cell.event_count;
        }
        Ok(map)
    })
}

/// 与统计共用。按日历窗口展开以覆盖窗口前开始的跨天日程，只保留结束日在窗口内的各次。
pub(crate) fn ended_events(
    conn: &Connection,
    from: &str,
    to: &str,
    now: &LocalNow,
) -> CoreResult<Vec<TodoNode>> {
    let to = to.min(&now.day);
    let today = parse_day(&now.day)?;
    let mut ended = vec![];
    for root in todo_repo::events_between(conn, from, to)? {
        let family = Family {
            root,
            children: vec![],
        };
        for node in family.events(Window::Calendar(from, to), now, today)? {
            let t = &node.todo;
            if schedule::dates(&t.schedule).is_some_and(|(_, end)| from <= end && end <= to)
                && kind::event_state(t.kind, &t.schedule, now) == Some(kind::EventState::Ended)
            {
                ended.push(node);
            }
        }
    }
    Ok(ended)
}

/// 待办完成记录，包括窗口之前的历史，用于向前追溯连续天数。
pub(crate) fn completion_counts(
    conn: &Connection,
    to: &str,
) -> CoreResult<BTreeMap<String, usize>> {
    let mut done = occurrence_repo::counts_through(conn, to)?;
    for (day, count) in todo_repo::ordinary_counts_through(conn, to)? {
        *done.entry(day).or_default() += count;
    }
    for row in todo_repo::legacy_completions_through(conn, to)? {
        let parent = match &row.parent_id {
            Some(id) => todo_repo::get(conn, id)?.filter(|p| todo_view::is_child_of(&row, p)),
            None => None,
        };
        if parent
            .as_ref()
            .is_some_and(|p| p.deleted_at.is_some() || p.title.is_empty())
        {
            continue;
        }
        if let Some(rule) = Rule::of(parent.as_ref().unwrap_or(&row)) {
            if let Some((day, _)) = repeat::legacy(&row, rule)? {
                if occurrence_repo::get(conn, &row.id, &day.to_string())?
                    .filter(valid_record)
                    .is_some()
                {
                    continue;
                }
            }
        }
        if let Some(d) = row.0.completed_day {
            *done.entry(d).or_default() += 1;
        }
    }
    Ok(done)
}

pub fn day_agenda(conn: &Connection, day: &str) -> CoreResult<DayAgenda> {
    agenda_on(conn, day, local_now())
}

pub fn month_summary(conn: &Connection, month: &str) -> CoreResult<Vec<DayCounts>> {
    month_summary_on(conn, month, local_now())
}

pub(crate) fn month_summary_on(
    conn: &Connection,
    month: &str,
    now: impl Into<LocalNow>,
) -> CoreResult<Vec<DayCounts>> {
    let now = now.into();
    let (start, end) = todo_view::month_bounds(month)?;
    range_summary_on(conn, &start, &end, &now)
}

pub fn range_summary(conn: &Connection, from: &str, to: &str) -> CoreResult<Vec<DayCounts>> {
    range_summary_on(conn, from, to, local_now())
}

pub(crate) fn range_summary_on(
    conn: &Connection,
    from: &str,
    to: &str,
    now: impl Into<LocalNow>,
) -> CoreResult<Vec<DayCounts>> {
    let now = now.into();
    check_calendar_range(from, to)?;
    let (nodes, rows) = calendar_rows(conn, from, to, &now)?;
    let mut days = todo_view::range_summary(&nodes, from, to, &now)?;
    for d in &mut days {
        d.special_days = crate::special_day::occurring_on(&rows, &d.day, &now.day)?;
    }
    Ok(days)
}

pub fn list_range(
    conn: &Connection,
    from: Option<&str>,
    to: Option<&str>,
) -> CoreResult<Vec<TodoView>> {
    let kind = (from.is_none() && to.is_none()).then_some(TodoKind::Todo);
    list_range_kind(conn, from, to, kind)
}

pub fn overdue(conn: &Connection) -> CoreResult<Vec<TodoView>> {
    let now = local_now();
    let agenda = agenda_on(conn, &now.day, &now)?;
    let mut rows = agenda.carried;
    rows.extend(agenda.planned.into_iter().filter(|v| v.is_overdue));
    Ok(rows)
}

pub fn list_range_kind(
    conn: &Connection,
    from: Option<&str>,
    to: Option<&str>,
    kind: Option<TodoKind>,
) -> CoreResult<Vec<TodoView>> {
    let (from, to) = (from.unwrap_or("0001-01-01"), to.unwrap_or("9999-12-31"));
    validate_day(from)?;
    validate_day(to)?;
    if from > to {
        return Err(CoreError::Validation("起始日不能晚于截止日".into()));
    }
    let now = local_now();
    let nodes = with_snapshot(conn, |conn| {
        top_level(
            conn,
            todo_repo::candidates(conn, from, to, None)?,
            Window::Range(from, to, kind),
            &now,
        )
    })?;
    let mut rows = nodes
        .iter()
        .filter(|n| kind.is_none_or(|k| k == n.todo.kind))
        .filter(|n| schedule::placement(&n.todo).is_some_and(|(a, b)| a <= to && b >= from))
        .map(|n| todo_view::project(n, &now))
        .collect::<CoreResult<Vec<_>>>()?;
    todo_view::by_day(&mut rows);
    Ok(rows)
}

fn change<'a>(
    tx: &Connection,
    id: &str,
    mut patch: Value,
    actor: impl Into<Author<'a>>,
    action: &str,
) -> CoreResult<TodoRow> {
    // 旧的助手操作可能只带时间。所有本地改期都要同时固定类型。
    if patch.get("schedule").is_some() && patch.get("kind").is_none() {
        patch["kind"] = json!(effective_kind(tx, &lookup(tx, id)?)?);
    }
    local_change(tx, TODO, id, patch, actor, action)?
        .todo
        .ok_or_else(|| CoreError::NotFound(id.into()))
}

fn effective_kind(tx: &Connection, row: &TodoRow) -> CoreResult<TodoKind> {
    let children = row.kind == TodoKind::Event && !children_of(tx, row)?.is_empty();
    Ok(kind::effective_kind(row, children))
}

pub(crate) fn check_completion(kind: TodoKind) -> CoreResult<()> {
    if kind == TodoKind::Event {
        return Err(CoreError::Validation("日程到点自动结束，不用打勾".into()));
    }
    Ok(())
}

/// 可以挂子任务的父任务：未删除，且自己不是子任务。
fn valid_parent(tx: &Connection, id: &str) -> CoreResult<TodoRow> {
    let p = visible(tx, id)?;
    if p.parent_id.is_some() {
        return Err(CoreError::Validation(
            "只支持一级子任务，不能放到子任务下面".into(),
        ));
    }
    if effective_kind(tx, &p)? == TodoKind::Event {
        return Err(CoreError::Validation("日程不能添加子任务".into()));
    }
    Ok(p)
}

pub(crate) fn completion(at: Option<(DateTime<Utc>, &str)>) -> Value {
    let status = if at.is_some() { "done" } else { "open" };
    json!({"completion":{"status":status,"completed_at":at.map(|v| v.0),"completed_day":at.map(|v| v.1)}})
}

fn reopen<'a>(tx: &Connection, id: &str, actor: impl Into<Author<'a>>) -> CoreResult<TodoRow> {
    change(tx, id, completion(None), actor, "todo.reopen")
}

fn check_limit(tx: &Connection, t: &TodoRow) -> CoreResult<()> {
    let parent = parent_row(tx, t)?;
    schedule::validate(&t.schedule, parent.is_some())?;
    if let Some(p) = parent {
        schedule::check_child(
            &kind::effective_schedule(TodoKind::Todo, &t.schedule),
            &kind::effective_schedule(TodoKind::Todo, &p.schedule),
        )?;
    }
    Ok(())
}

/// 新增、移入、重开或恢复了未完成的子任务时，已完成的父任务改回未完成。
fn reopen_done_parent<'a>(
    tx: &Connection,
    child: &TodoRow,
    actor: impl Into<Author<'a>>,
) -> CoreResult<()> {
    if child.status == TodoStatus::Open {
        if let Some(p) =
            parent_row(tx, child)?.filter(|p| p.status == TodoStatus::Done && Rule::of(p).is_none())
        {
            reopen(tx, &p.id, actor)?;
        }
    }
    Ok(())
}

pub(crate) fn insert(
    tx: &Connection,
    input: &CreateTodoInput,
    actor: Author<'_>,
) -> CoreResult<Todo> {
    let parent = input
        .parent_id
        .as_deref()
        .map(|id| valid_parent(tx, id))
        .transpose()?;
    if let Some(id) = &input.tag_id {
        tag_service::require_active(tx, id)?;
    }
    let has_children = !input.children.is_empty();
    let inferred = kind::infer_kind(&input.schedule, parent.is_some());
    let mut schedule = input.schedule.clone();
    // 兼容旧批量输入：带子任务的有效区间按结束时间建立待办（023 D3）。
    let kind = if input.kind.is_none() && has_children && inferred == TodoKind::Event {
        schedule::validate(&schedule, false)?;
        schedule = kind::effective_schedule(TodoKind::Todo, &schedule);
        TodoKind::Todo
    } else {
        input.kind.unwrap_or(inferred)
    };
    let schedule = kind::validate_schedule(kind, schedule, parent.is_some(), has_children)?;
    let (rule, schedule) = repeat::normalize(
        RepeatSpec {
            repeat: input.repeat,
            interval: input.repeat_interval,
            weekdays: input.repeat_weekdays.clone(),
        },
        schedule,
        parent.is_some(),
    )?;
    let reminders = kind::create_reminders(&schedule, false, input.reminders.clone())?;
    let mut patch = json!({
        "title": input.title.trim(),
        "notes": input.notes,
        "schedule": schedule,
        "location": input.location,
        "kind":kind,
        "reminders":reminders,
        "remind_alarm":input.remind_alarm && !reminders.is_empty() && schedule::dates(&schedule).is_some(),
        "tag_id": input.tag_id,
        "sort_order": 0.0,
        "deleted": false
    });
    if kind == TodoKind::Todo {
        patch["completion"] = completion(None)["completion"].take();
    }
    if let Some(color) = &input.color {
        patch["color"] = json!(kind::normalize_color(kind, color)?);
    }
    if input.repeat != TodoRepeat::None {
        patch["repeat"] = rule.sync_value();
    }
    if let Some(p) = parent {
        if let Some(series) = Series::of(tx, &p)? {
            patch["schedule"] = json!(series.anchor(tx, &schedule)?);
        }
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
    for child in &input.children {
        let draft = CreateTodoInput {
            title: child.title.clone(),
            parent_id: Some(t.id.clone()),
            reminders: Some(None),
            ..Default::default()
        };
        insert(tx, &draft, actor.clone())?;
    }
    present(tx, t)
}

pub fn create(conn: &Connection, input: &CreateTodoInput, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| insert(tx, input, actor.into()))
}

pub fn create_batch(
    conn: &Connection,
    inputs: &[CreateTodoInput],
    actor: Actor,
) -> CoreResult<Vec<Todo>> {
    write(conn, |tx| {
        inputs
            .iter()
            .map(|i| insert(tx, i, actor.clone().into()))
            .collect()
    })
}

pub fn set_parent(
    conn: &Connection,
    id: &str,
    parent_id: Option<&str>,
    actor: Actor,
) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = visible(tx, id)?;
        let before = t.parent_id.clone();
        let next = reparent(tx, t, parent_id, actor.clone())?;
        if next.parent_id != before {
            check_limit(tx, &next)?;
            reopen_done_parent(tx, &next, actor)?;
        }
        present(tx, next)
    })
}

pub fn edit(
    conn: &Connection,
    id: &str,
    input: &EditTodo,
    occurrence: Option<&str>,
    actor: Actor,
) -> CoreResult<Todo> {
    write(conn, |tx| edit_tx(tx, id, input, occurrence, actor))
}

pub(crate) fn edit_tx(
    tx: &Connection,
    id: &str,
    input: &EditTodo,
    occurrence: Option<&str>,
    actor: Actor,
) -> CoreResult<Todo> {
    if input == &EditTodo::default() {
        return Err(CoreError::Validation("请提供要修改的字段".into()));
    }
    let t = visible(tx, id)?;
    let mut patch = json!({});
    if let Some(title) = input
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| *s != t.title)
    {
        patch["title"] = json!(title);
    }
    if let Some(notes) = &input.notes {
        let value = notes.as_deref().unwrap_or_default();
        if value != t.notes {
            patch["notes"] = json!(value);
        }
    }
    if let Some(order) = input.sort_order.filter(|n| *n != t.sort_order) {
        patch["sort_order"] = json!(order);
    }
    if let Some(location) = &input.location {
        let value = location.as_deref().unwrap_or_default();
        if value.contains(['\r', '\n']) || value.trim() != t.location {
            patch["location"] = json!(value);
        }
    }
    if let Some(tag) = &input.tag_id {
        if let Some(id) = tag {
            tag_service::require_active(tx, id)?;
        }
        if *tag != t.tag_id {
            patch["tag_id"] = json!(tag);
        }
    }
    Ok(repeat_write::edit(tx, t, input, occurrence, patch, actor.into(), "todo.edit")?.0)
}

pub(crate) fn edit_from_card(
    tx: &Connection,
    id: &str,
    input: &EditTodo,
    occurrence: Option<&str>,
    patch: Value,
    author: Author<'_>,
) -> CoreResult<(Todo, Vec<dashboard_domain::TodoUndo>)> {
    repeat_write::edit(
        tx,
        visible(tx, id)?,
        input,
        occurrence,
        patch,
        author,
        "todo.edit",
    )
}

pub(crate) fn save_edit(
    tx: &Connection,
    t: Todo,
    patch: Value,
    actor: Author<'_>,
    action: &str,
) -> CoreResult<Todo> {
    let row = visible(tx, &t.id)?;
    if patch.get("completion").is_some() {
        check_completion(effective_kind(tx, &row)?)?;
    }
    save_fields(tx, row, patch, actor, action)
}

fn save_fields(
    tx: &Connection,
    t: TodoRow,
    patch: Value,
    actor: Author<'_>,
    action: &str,
) -> CoreResult<Todo> {
    if patch == json!({}) {
        return present(tx, t);
    }
    let reschedule = patch.get("schedule").is_some();
    let next = change(tx, &t.id, patch, actor.clone(), action)?;
    if reschedule {
        check_limit(tx, &next)?;
        let delta = schedule::shift_days(
            &kind::effective_schedule(TodoKind::Todo, &t.schedule),
            &next.schedule,
        )?;
        if delta != 0 {
            for child in children_of(tx, &t)?
                .into_iter()
                .filter(|c| schedule::dates(&c.schedule).is_some())
            {
                let shifted = schedule::shifted(
                    &kind::effective_schedule(TodoKind::Todo, &child.schedule),
                    delta,
                )?;
                change(
                    tx,
                    &child.id,
                    json!({"schedule":shifted,"kind":"todo"}),
                    actor.clone(),
                    "todo.move",
                )?;
            }
        }
    }
    present(tx, next)
}

fn reparent(
    tx: &Connection,
    t: TodoRow,
    parent: Option<&str>,
    actor: Actor,
) -> CoreResult<TodoRow> {
    let parent = parent.map(|id| valid_parent(tx, id)).transpose()?;
    let mut patch = json!({"parent_id":parent.as_ref().map(|p| &p.id)});
    match &parent {
        Some(p) if p.id == t.id => {
            return Err(CoreError::Validation("不能把待办放到自己下面".into()));
        }
        Some(_) if effective_kind(tx, &t)? == TodoKind::Event => {
            return Err(CoreError::Validation("日程不能成为子任务".into()))
        }
        Some(_) if Rule::of(&t).is_some() => {
            return Err(CoreError::Validation("重复待办不能放到别的待办下面".into()))
        }
        Some(_) if !children_of(tx, &t)?.is_empty() => {
            return Err(CoreError::Validation(
                "它自己有子任务，不能再放到别的待办下面".into(),
            ));
        }
        Some(_) => {}
        // 提成顶层后没有父任务可跟随，把当时的日期写成自己的。
        None => {
            if let Some(old) = parent_row(tx, &t)? {
                let promoted = schedule::promoted(
                    &kind::effective_schedule(TodoKind::Todo, &t.schedule),
                    &kind::effective_schedule(TodoKind::Todo, &old.schedule),
                );
                if promoted != t.schedule {
                    patch["schedule"] = json!(promoted);
                }
            } else if schedule::dates(&t.schedule).is_none() && t.schedule != Schedule::default() {
                patch["schedule"] = json!(Schedule::default());
            }
        }
    }
    if t.parent_id.as_ref() == parent.as_ref().map(|p| &p.id) {
        return Ok(t);
    }
    repeat_write::reparent(tx, &t, parent.as_ref(), &mut patch)?;
    if patch.get("schedule").is_some() {
        patch["kind"] = json!(TodoKind::Todo);
    }
    change(tx, &t.id, patch, actor, "todo.set_parent")
}

/// 完成父任务连带未完成的子任务，它们的 `completed_at` 与父任务相同；
/// 取消完成时据此只退回这一批。
pub fn set_done(
    conn: &Connection,
    id: &str,
    done: bool,
    occurrence: Option<&str>,
    actor: Actor,
) -> CoreResult<TodoSetDone> {
    write(conn, |tx| {
        set_done_tx(tx, id, done, occurrence, actor.into())
    })
}

pub(crate) fn set_done_tx(
    tx: &Connection,
    id: &str,
    done: bool,
    occurrence: Option<&str>,
    actor: Author<'_>,
) -> CoreResult<TodoSetDone> {
    let t = visible(tx, id)?;
    check_completion(effective_kind(tx, &t)?)?;
    if let Some(series) = Series::of(tx, &t)? {
        return repeat_write::set_done(tx, &t, series, done, occurrence, actor);
    }
    if occurrence.is_some() {
        return Err(CoreError::Validation("不重复的待办不能指定哪一次".into()));
    }
    let plain = |row| {
        Ok(TodoSetDone {
            todo: present(tx, row)?,
            occurrence_day: None,
            next_day: None,
        })
    };
    if (t.status == TodoStatus::Done) == done {
        return plain(t);
    }
    let children = children_of(tx, &t)?;
    let next = if done {
        let today = local_now().day;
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
    plain(next)
}

pub fn move_todo(conn: &Connection, id: &str, day: Option<&str>, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        let t = visible(tx, id)?;
        let current = present(tx, t.clone())?;
        let s = schedule::moved(&current.schedule, day, parent_row(tx, &t)?.is_some())?;
        let edit = EditTodo {
            schedule: Some(Some(s)),
            ..Default::default()
        };
        Ok(repeat_write::edit(tx, t, &edit, None, json!({}), actor.into(), "todo.move")?.0)
    })
}

/// 删除父任务只写父任务一条变更，子任务的可见性由父任务推出。
pub fn set_deleted(conn: &Connection, id: &str, deleted: bool, actor: Actor) -> CoreResult<Todo> {
    write(conn, |tx| {
        delete_row(tx, lookup(tx, id)?, deleted, actor.into())
    })
}

pub(crate) fn delete_one(
    tx: &Connection,
    t: Todo,
    deleted: bool,
    actor: Author<'_>,
) -> CoreResult<Todo> {
    delete_row(tx, lookup(tx, &t.id)?, deleted, actor)
}

fn delete_row(tx: &Connection, t: TodoRow, deleted: bool, actor: Author<'_>) -> CoreResult<Todo> {
    if parent_row(tx, &t)?.is_some_and(|p| p.deleted_at.is_some()) {
        return Err(if deleted {
            CoreError::NotFound(format!("todo {}", t.id))
        } else {
            CoreError::Conflict("父任务已删除，请先恢复父任务".into())
        });
    }
    if t.deleted_at.is_some() == deleted {
        return present(tx, t);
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
    present(tx, next)
}

pub fn set_deleted_many(
    conn: &Connection,
    ids: &[String],
    deleted: bool,
    actor: Actor,
) -> CoreResult<Vec<Todo>> {
    if !(1..=500).contains(&ids.len()) {
        return Err(CoreError::Validation("请提供 1–500 个待办编号".into()));
    }
    write(conn, |tx| {
        // 先把后缀解析成完整编号，父子选择的先后顺序不影响结果。
        let mut seen = HashSet::new();
        let mut selected = Vec::new();
        for id in ids {
            let t = lookup(tx, id)?;
            if seen.insert(t.id.clone()) {
                selected.push(t);
            }
        }
        let roots: HashSet<_> = selected
            .iter()
            .filter(|t| t.parent_id.is_none())
            .map(|t| t.id.clone())
            .collect();
        selected
            .into_iter()
            .filter(|t| t.parent_id.as_ref().is_none_or(|p| !roots.contains(p)))
            .map(|t| delete_row(tx, t, deleted, actor.clone().into()))
            .collect()
    })
}

pub(crate) fn add_attachment<'a>(
    tx: &Connection,
    meta: AttachmentMeta,
    actor: impl Into<Author<'a>>,
) -> CoreResult<TodoAttachment> {
    let id = new_id(id_prefix::ATTACHMENT);
    let patch = json!({"meta":meta,"sort_order":0.0,"deleted":false});
    local_change(tx, ATTACHMENT, &id, patch, actor, "todo.attach")?
        .attachment
        .ok_or(CoreError::NotFound(id))
}

pub(crate) fn link_meta(id: &str, url: &str, title: Option<&str>) -> AttachmentMeta {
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
    attach_image_with(conn, id, title, actor, || blob_store::put(dir, file))
}

pub fn attach_image_bytes(
    conn: &Connection,
    id: &str,
    dir: &Path,
    bytes: &[u8],
    title: Option<&str>,
    actor: Actor,
) -> CoreResult<TodoAttachment> {
    attach_image_with(conn, id, title, actor, || blob_store::put_bytes(dir, bytes))
}

fn attach_image_with(
    conn: &Connection,
    id: &str,
    title: Option<&str>,
    actor: Actor,
    store: impl FnOnce() -> CoreResult<blob_store::ImageInfo>,
) -> CoreResult<TodoAttachment> {
    let todo_id = get_todo(conn, id)?.id;
    let image = store()?;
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
    write(conn, |tx| detach_tx(tx, id, actor.into()))
}
pub(crate) fn detach_tx(
    tx: &Connection,
    id: &str,
    actor: Author<'_>,
) -> CoreResult<TodoAttachment> {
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
}

pub fn import_once_tasks(
    conn: &Connection,
    dry_run: bool,
    actor: Actor,
) -> CoreResult<ImportReport> {
    write(conn, |tx| {
        let today = local_now().day;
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
                    schedule: Schedule::due_on(&today),
                    ..Default::default()
                };
                report.todos.push(insert(tx, &input, actor.clone().into())?);
                task_service::archive_active(tx, &task, &today, actor.clone())?;
            }
            report.task_ids.push(task.id);
        }
        Ok(report)
    })
}

pub fn search(conn: &Connection, query: &str, limit: Option<usize>) -> CoreResult<Vec<TodoView>> {
    search_on(conn, query, limit, local_now())
}

pub(crate) fn search_on(
    conn: &Connection,
    query: &str,
    limit: Option<usize>,
    now: impl Into<LocalNow>,
) -> CoreResult<Vec<TodoView>> {
    let now = now.into();
    let query = query.trim().to_lowercase();
    let limit = limit.unwrap_or(50);
    if query.is_empty() {
        return Err(CoreError::Validation("搜索文字不能为空".into()));
    }
    if !(1..=200).contains(&limit) {
        return Err(CoreError::Validation("搜索条数须为 1–200".into()));
    }
    Ok(search_all(conn, &query, &now)?
        .into_iter()
        .take(limit)
        .collect())
}

pub(crate) fn search_all(
    conn: &Connection,
    query: &str,
    now: impl Into<LocalNow>,
) -> CoreResult<Vec<TodoView>> {
    let now = now.into();
    let (nodes, hits) = with_snapshot(conn, |conn| -> CoreResult<_> {
        let mut rows = todo_repo::search(conn, query)?;
        rows.retain(|t| {
            [&t.title, &t.notes, &t.location]
                .iter()
                .any(|field| field.to_lowercase().contains(query))
        });
        let hits: HashSet<_> = rows.iter().map(|t| t.id.clone()).collect();
        Ok((top_level(conn, rows, Window::Current, &now)?, hits))
    })?;
    let mut results = vec![];
    for node in nodes {
        let root = todo_view::project(&node, &now)?;
        for v in std::iter::once(&root)
            .chain(&root.children)
            .filter(|v| hits.contains(&v.todo.id))
        {
            let today = now.day.as_str();
            let distance = match schedule::dates(&v.effective) {
                Some((a, b)) => logical_day::days_between(today, today.clamp(a, b))?.abs(),
                None => i64::MAX,
            };
            results.push((
                !v.todo.title.to_lowercase().contains(query),
                distance,
                v.clone(),
            ));
        }
    }
    results.sort_by(|a, b| (a.0, a.1, &a.2.todo.id).cmp(&(b.0, b.1, &b.2.todo.id)));
    Ok(results.into_iter().map(|(_, _, v)| v).collect())
}
