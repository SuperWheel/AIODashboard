//! 只读投影。调用方传入同一逻辑日，查询不会改写计划日期。
//!
//! 父子关系与先后约束也在这里判定：合并只保证逐字段收敛，跨行可能出现两级、
//! 互为父子或子任务晚于父任务，读取时用同一套规则得到确定的结果。
use std::cmp::Ordering;
use std::collections::BTreeMap;

use crate::{logical_day, CoreError, CoreResult};
use dashboard_domain::{DayPeriod, Todo, TodoStatus, TodoTime};
use serde::Serialize;

/// 一条顶层待办及其子任务，附带附件数量。子任务自己的 `children` 恒为空。
#[derive(Debug, Clone)]
pub struct TodoNode {
    pub todo: Todo,
    pub link_count: usize,
    pub image_count: usize,
    pub children: Vec<TodoNode>,
}

impl From<Todo> for TodoNode {
    fn from(todo: Todo) -> Self {
        Self {
            todo,
            link_count: 0,
            image_count: 0,
            children: vec![],
        }
    }
}

/// `todo.planned_day` 与 `todo.time` 是生效值，见 [`child_schedule`] 与 [`project`]。
#[derive(Debug, Clone, Serialize)]
pub struct TodoView {
    #[serde(flatten)]
    pub todo: Todo,
    pub time_inherited: bool,
    pub is_overdue: bool,
    pub overdue_days: i64,
    pub carried_forward: bool,
    pub children: Vec<TodoView>,
    pub child_done_count: usize,
    pub child_total_count: usize,
    pub link_count: usize,
    pub image_count: usize,
}

#[derive(Debug, Serialize, Default)]
pub struct DayAgenda {
    pub day: String,
    pub planned: Vec<TodoView>,
    pub carried: Vec<TodoView>,
    pub completed_earlier: Vec<TodoView>,
    /// 父任务还没到日子，但有子任务落在当天。算当天的一件事，
    /// 当天到期的子任务都做完即算完成。
    pub child_due: Vec<TodoView>,
    pub done_count: usize,
    pub total_count: usize,
}

#[derive(Debug, Serialize, Default)]
pub struct DayCounts {
    pub day: String,
    pub planned_count: usize,
    pub open_count: usize,
    pub done_count: usize,
    pub carried_count: usize,
}

#[derive(Debug, Serialize)]
pub struct DayDone {
    pub day: String,
    pub done_count: usize,
}

#[derive(Debug, Serialize)]
pub struct TodoHeatmap {
    pub from: String,
    pub to: String,
    pub days: Vec<DayDone>,
    pub total_done: usize,
    pub streak_days: usize,
}

pub(crate) fn validate_day(day: &str) -> CoreResult<()> {
    let d = logical_day::parse_day(day)?;
    if day.len() != 10 || day.starts_with("0000") || logical_day::fmt_day(d) != day {
        return Err(CoreError::Validation(format!(
            "无效逻辑日 {day}，应为 YYYY-MM-DD"
        )));
    }
    Ok(())
}

fn clock_minute(text: &str) -> Option<u32> {
    let (h, m) = text.split_once(':')?;
    let two_digits = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_digit());
    if !two_digits(h) || !two_digits(m) {
        return None;
    }
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

pub(crate) fn validate_time(time: &TodoTime) -> CoreResult<()> {
    match time {
        TodoTime::At(v) | TodoTime::Before(v) if clock_minute(v).is_none() => Err(
            CoreError::Validation(format!("无效时间 {v}，应为 24 小时制 HH:MM")),
        ),
        _ => Ok(()),
    }
}

/// 当天的第几分钟结束，用于排序和比较先后。时段取其结束时刻。
fn end_minute(time: &TodoTime) -> u32 {
    match time {
        // 写入前都经过 validate_time，读不出时按当天结束处理。
        TodoTime::At(v) | TodoTime::Before(v) => clock_minute(v).unwrap_or(24 * 60),
        TodoTime::Period(DayPeriod::Morning) => 12 * 60,
        TodoTime::Period(DayPeriod::Afternoon) => 18 * 60,
        TodoTime::Period(DayPeriod::Evening) => 24 * 60,
    }
}

/// `parent_id` 只在父任务存在且自己没有父任务时生效，否则该条按顶层展示。
pub fn is_child_of(todo: &Todo, parent: &Todo) -> bool {
    todo.parent_id.as_deref() == Some(parent.id.as_str()) && parent.parent_id.is_none()
}

/// 子任务的生效日期与时间，以及时间是否来自父任务。不会晚于父任务。
pub fn child_schedule(child: &Todo, parent: &Todo) -> (String, Option<TodoTime>, bool) {
    if !child.day_inherited && child.planned_day < parent.planned_day {
        return (child.planned_day.clone(), child.time.clone(), false);
    }
    let own_time = child.time.as_ref().filter(|time| {
        (child.day_inherited || child.planned_day == parent.planned_day)
            && parent
                .time
                .as_ref()
                .is_none_or(|limit| end_minute(time) <= end_minute(limit))
    });
    let time = own_time.or(parent.time.as_ref()).cloned();
    let inherited = own_time.is_none() && time.is_some();
    (parent.planned_day.clone(), time, inherited)
}

/// 本地写入时的硬约束：子任务不得晚于父任务。
pub(crate) fn check_not_later(child: &Todo, parent: &Todo) -> CoreResult<()> {
    let (day, time, _) = child_schedule(child, parent);
    let day_ok = child.day_inherited || child.planned_day == day;
    if day_ok && (child.time.is_none() || child.time == time) {
        return Ok(());
    }
    Err(CoreError::Validation(format!(
        "子任务不能晚于父任务（{}）",
        parent.planned_day
    )))
}

/// 父任务自己没写时间时，取当天子任务里最晚的一个。
fn with_latest_child_time(parent: &Todo, children: &[TodoNode]) -> (Todo, bool) {
    let mut parent = parent.clone();
    if parent.time.is_some() {
        return (parent, false);
    }
    parent.time = children
        .iter()
        .filter(|c| c.todo.deleted_at.is_none())
        .map(|c| child_schedule(&c.todo, &parent))
        .filter(|(day, _, _)| *day == parent.planned_day)
        .filter_map(|(_, time, _)| time)
        .max_by_key(end_minute);
    let inherited = parent.time.is_some();
    (parent, inherited)
}

pub fn overdue_days(t: &Todo, today: &str) -> CoreResult<i64> {
    if t.status == TodoStatus::Open && t.planned_day.as_str() < today {
        logical_day::days_between(&t.planned_day, today)
    } else {
        Ok(0)
    }
}

fn view(node: &TodoNode, today: &str) -> CoreResult<TodoView> {
    let days = overdue_days(&node.todo, today)?;
    Ok(TodoView {
        todo: node.todo.clone(),
        time_inherited: false,
        is_overdue: days > 0,
        overdue_days: days,
        carried_forward: false,
        children: vec![],
        child_done_count: 0,
        child_total_count: 0,
        link_count: node.link_count,
        image_count: node.image_count,
    })
}

/// 只有自己的日期已过才算逾期；跟随或被截到父任务日期的，由父任务体现。
fn project_child(node: &TodoNode, parent: &Todo, today: &str) -> CoreResult<TodoView> {
    let (day, time, inherited) = child_schedule(&node.todo, parent);
    let own_day = !node.todo.day_inherited && node.todo.planned_day == day;
    let mut v = view(node, today)?;
    v.todo.planned_day = day;
    v.todo.time = time;
    v.time_inherited = inherited;
    if !own_day {
        v.is_overdue = false;
        v.overdue_days = 0;
    }
    Ok(v)
}

pub fn project(node: &TodoNode, today: &str) -> CoreResult<TodoView> {
    let mut v = view(node, today)?;
    (v.todo, v.time_inherited) = with_latest_child_time(&node.todo, &node.children);
    v.children = node
        .children
        .iter()
        .filter(|c| c.todo.deleted_at.is_none())
        .map(|c| project_child(c, &v.todo, today))
        .collect::<CoreResult<_>>()?;
    v.children.sort_by(child_order);
    v.child_total_count = v.children.len();
    v.child_done_count = v.children.iter().filter(|c| is_done(c)).count();
    Ok(v)
}

fn is_done(v: &TodoView) -> bool {
    v.todo.status == TodoStatus::Done
}

/// 未完成在前 → 手动排序 → 时间先后（没有时间的在最后）→ 创建先后。
fn order(a: &TodoView, b: &TodoView) -> Ordering {
    let end = |v: &TodoView| v.todo.time.as_ref().map_or(u32::MAX, end_minute);
    is_done(a)
        .cmp(&is_done(b))
        .then_with(|| a.todo.sort_order.total_cmp(&b.todo.sort_order))
        .then_with(|| end(a).cmp(&end(b)))
        .then(a.todo.created_at.cmp(&b.todo.created_at))
        .then_with(|| a.todo.id.cmp(&b.todo.id))
}

/// 同一父任务下的子任务可以在不同日期，时间先后要先比日期。
fn child_order(a: &TodoView, b: &TodoView) -> Ordering {
    is_done(a)
        .cmp(&is_done(b))
        .then_with(|| a.todo.sort_order.total_cmp(&b.todo.sort_order))
        .then_with(|| a.todo.planned_day.cmp(&b.todo.planned_day))
        .then_with(|| order(a, b))
}

pub(crate) fn by_day(rows: &mut [TodoView]) {
    rows.sort_by(|a, b| {
        a.todo
            .planned_day
            .cmp(&b.todo.planned_day)
            .then_with(|| order(a, b))
    });
}

/// 父任务还没到日子时，有自己日期的子任务是否让它出现在当天：定在当天，或更早到期
/// 而在当天补完；今天还包括更早且仍未完成的。`Some(true)` 表示这些子任务都已完成。
fn child_due_done(v: &TodoView, day: &str, today: &str) -> Option<bool> {
    let due: Vec<_> = v
        .children
        .iter()
        .filter(|c| {
            let planned = c.todo.planned_day.as_str();
            let caught_up = planned < day && c.todo.completed_day.as_deref() == Some(day);
            !c.todo.day_inherited && (planned == day || caught_up || (day == today && c.is_overdue))
        })
        .collect();
    (!due.is_empty()).then(|| due.into_iter().all(is_done))
}

pub fn day_agenda(rows: &[TodoNode], day: &str, today: &str) -> CoreResult<DayAgenda> {
    validate_day(day)?;
    let mut result = DayAgenda {
        day: day.into(),
        ..Default::default()
    };
    for node in rows.iter().filter(|n| n.todo.deleted_at.is_none()) {
        let t = &node.todo;
        let planned = t.planned_day.as_str();
        if planned == day {
            let mut v = project(node, today)?;
            v.carried_forward = day < today && v.is_overdue;
            result.planned.push(v);
        } else if planned > day {
            let v = project(node, today)?;
            if let Some(done) = child_due_done(&v, day, today) {
                result.done_count += usize::from(done);
                result.child_due.push(v);
            }
        } else if day == today && t.status == TodoStatus::Open {
            result.carried.push(project(node, today)?);
        } else if day <= today && t.completed_day.as_deref() == Some(day) {
            result.completed_earlier.push(project(node, today)?);
        }
    }
    result.planned.sort_by(order);
    result.completed_earlier.sort_by(order);
    by_day(&mut result.carried);
    by_day(&mut result.child_due);
    result.done_count +=
        result.planned.iter().filter(|v| is_done(v)).count() + result.completed_earlier.len();
    result.total_count = result.planned.len()
        + result.carried.len()
        + result.completed_earlier.len()
        + result.child_due.len();
    Ok(result)
}

pub(crate) fn month_bounds(month: &str) -> CoreResult<(String, String)> {
    let first = format!("{month}-01");
    validate_day(&first)?;
    logical_day::month_range(&first)
}

pub fn month_summary(rows: &[TodoNode], month: &str, today: &str) -> CoreResult<Vec<DayCounts>> {
    let (from, to) = month_bounds(month)?;
    let mut days: Vec<_> = logical_day::days_inclusive(&from, &to)?
        .into_iter()
        .map(|day| DayCounts {
            day,
            ..Default::default()
        })
        .collect();
    let today_index = days.iter().position(|d| d.day == today);
    for t in rows
        .iter()
        .map(|n| &n.todo)
        .filter(|t| t.deleted_at.is_none())
    {
        if let Ok(i) = days.binary_search_by(|d| d.day.cmp(&t.planned_day)) {
            let d = &mut days[i];
            d.planned_count += 1;
            match t.status {
                TodoStatus::Done => d.done_count += 1,
                TodoStatus::Open => d.open_count += 1,
            }
        }
        if let Some(i) = today_index {
            if overdue_days(t, today)? > 0 {
                days[i].carried_count += 1;
            }
        }
    }
    Ok(days)
}

/// 窗口从 `weeks - 1` 周前的周一到今天。`done` 是按完成日汇总的数量，可以早于窗口，
/// 供连续天数向前追溯。今天还没有完成时，连续天数从昨天算起。
pub fn heatmap(done: &BTreeMap<String, usize>, weeks: u32, today: &str) -> CoreResult<TodoHeatmap> {
    if !(1..=53).contains(&weeks) {
        return Err(CoreError::Validation("周数须在 1–53 之间".into()));
    }
    let (monday, _) = logical_day::week_range(today)?;
    let from = logical_day::add_days(&monday, -7 * (i64::from(weeks) - 1))?;
    let count = |day: &str| done.get(day).copied().unwrap_or(0);
    let days: Vec<_> = logical_day::days_inclusive(&from, today)?
        .into_iter()
        .map(|day| DayDone {
            done_count: count(&day),
            day,
        })
        .collect();
    let mut cursor = today.to_owned();
    if count(&cursor) == 0 {
        cursor = logical_day::add_days(&cursor, -1)?;
    }
    let mut streak_days = 0;
    while count(&cursor) > 0 {
        streak_days += 1;
        cursor = logical_day::add_days(&cursor, -1)?;
    }
    Ok(TodoHeatmap {
        from,
        to: today.into(),
        total_done: days.iter().map(|d| d.done_count).sum(),
        days,
        streak_days,
    })
}
