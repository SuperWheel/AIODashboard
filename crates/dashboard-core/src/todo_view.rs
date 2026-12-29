//! 只读投影。调用方传入同一逻辑日，查询不会改写计划日期。
//!
//! 父子关系与先后约束也在这里判定：合并只保证逐字段收敛，跨行可能出现两级、
//! 互为父子或子任务晚于父任务，读取时用同一套规则得到确定的结果。
use std::cmp::Ordering;
use std::collections::BTreeMap;

use crate::{
    context_service::LocalNow,
    kind::{self, EventState},
    logical_day,
    schedule::{self, placement, validate_day},
    CoreError, CoreResult,
};
use dashboard_domain::{Schedule, Todo, TodoKind, TodoStatus};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OccurrenceState {
    Done,
    Current,
    Missed,
    Upcoming,
}

#[derive(Debug, Clone, Serialize)]
pub struct Occurrence {
    pub day: String,
    pub state: OccurrenceState,
}

impl TodoNode {
    fn frozen(&self) -> bool {
        self.occurrence
            .as_ref()
            .is_some_and(|o| o.state == OccurrenceState::Done)
            && schedule::dates(&self.todo.schedule).is_some()
    }

    pub(crate) fn current(&self) -> bool {
        self.occurrence
            .as_ref()
            .is_none_or(|o| o.state == OccurrenceState::Current)
    }
}

/// 只能由读取投影构造，防止将存储层的原始时间直接加入清单。
#[derive(Debug, Clone)]
pub struct EffectiveTodo(Todo);

impl std::ops::Deref for EffectiveTodo {
    type Target = Todo;
    fn deref(&self) -> &Todo {
        &self.0
    }
}

impl EffectiveTodo {
    pub(crate) fn retain_tag(&mut self, active: &std::collections::HashSet<String>) {
        self.0.tag_id = self.0.tag_id.take().filter(|id| active.contains(id));
    }
}

/// 一条顶层待办及其子任务，附带附件数量。子任务自己的 `children` 恒为空。
#[derive(Debug, Clone)]
pub struct TodoNode {
    pub todo: EffectiveTodo,
    pub occurrence: Option<Occurrence>,
    pub link_count: usize,
    pub image_count: usize,
    pub children: Vec<TodoNode>,
}

impl TodoNode {
    pub(crate) fn new(todo: Todo, has_children: bool) -> Self {
        Self {
            todo: EffectiveTodo(kind::effective(todo, has_children)),
            occurrence: None,
            link_count: 0,
            image_count: 0,
            children: vec![],
        }
    }
}

/// 自身的时间已经按类型换算，effective 另外包含父任务跟随和截短。
#[derive(Debug, Clone, Serialize)]
pub struct TodoView {
    #[serde(flatten)]
    pub todo: Todo,
    pub occurrence: Option<Occurrence>,
    pub effective: Schedule,
    pub effective_from: &'static str,
    pub remind_times: Vec<String>,
    pub event_state: Option<EventState>,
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
    pub special_days: Vec<crate::special_day::SpecialDayView>,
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
    pub event_count: usize,
    pub ended_event_count: usize,
    pub done_count: usize,
    pub carried_count: usize,
    pub total_count: usize,
    pub level: u8,
    pub has_open: bool,
    pub special_days: Vec<crate::special_day::SpecialDayView>,
}

#[derive(Debug, Serialize)]
pub struct DayDone {
    pub day: String,
    pub done_count: usize,
    pub event_count: usize,
}

#[derive(Debug, Serialize)]
pub struct TodoHeatmap {
    pub from: String,
    pub to: String,
    pub days: Vec<DayDone>,
    pub total_done: usize,
    pub streak_days: usize,
}

/// `parent_id` 只在父任务存在且自己没有父任务时生效，否则该条按顶层展示。
pub fn is_child_of(todo: &Todo, parent: &Todo) -> bool {
    todo.parent_id.as_deref() == Some(parent.id.as_str()) && parent.parent_id.is_none()
}

pub fn overdue_days(t: &Todo, now: impl Into<LocalNow>) -> CoreResult<i64> {
    let schedule = kind::effective_schedule(t.kind, &t.schedule);
    Ok(kind::overdue(t, &schedule, None, false, &now.into())?.1)
}

fn view(
    node: &TodoNode,
    now: &LocalNow,
    effective: Schedule,
    source: &'static str,
    clamped: bool,
) -> CoreResult<TodoView> {
    let state = node.occurrence.as_ref().map(|o| o.state);
    let (is_overdue, days) = kind::overdue(&node.todo, &effective, state, clamped, now)?;
    Ok(TodoView {
        todo: node.todo.0.clone(),
        occurrence: node.occurrence.clone(),
        remind_times: kind::remind_times(&node.todo, &effective, state, now),
        event_state: kind::event_state(node.todo.kind, &effective, now),
        effective,
        effective_from: source,
        is_overdue,
        overdue_days: days,
        carried_forward: false,
        children: vec![],
        child_done_count: 0,
        child_total_count: 0,
        link_count: node.link_count,
        image_count: node.image_count,
    })
}

pub fn project(node: &TodoNode, now: impl Into<LocalNow>) -> CoreResult<TodoView> {
    let now = now.into();
    let own = &node.todo.schedule;
    let effective = if schedule::dates(own).is_some() {
        own.clone()
    } else {
        Schedule::default()
    };
    let mut v = view(node, &now, effective, "self", false)?;
    v.children = node
        .children
        .iter()
        .filter(|c| c.todo.deleted_at.is_none())
        .map(|c| {
            let (s, inherited, clamped) = if c.frozen() {
                (c.todo.schedule.clone(), false, false)
            } else {
                schedule::child_effective(&c.todo.schedule, own, &v.effective)
            };
            view(
                c,
                &now,
                s,
                if inherited { "parent" } else { "self" },
                clamped,
            )
        })
        .collect::<CoreResult<_>>()?;
    v.children.sort_by(child_order);
    v.child_total_count = v.children.len();
    v.child_done_count = v.children.iter().filter(|c| is_done(c)).count();
    Ok(v)
}

fn is_done(v: &TodoView) -> bool {
    v.todo.status == TodoStatus::Done
}

pub(crate) fn finished(v: &TodoView) -> bool {
    is_done(v) || v.event_state == Some(EventState::Ended)
}

/// 未完成在前 → 手动排序 → 时间先后（没有时间的在最后）→ 创建先后。
pub(crate) fn order(a: &TodoView, b: &TodoView, day: Option<&str>) -> Ordering {
    if a.todo.kind == TodoKind::Event || b.todo.kind == TodoKind::Event {
        let start = |v: &TodoView| {
            if v.todo.kind != TodoKind::Event {
                return u32::MAX;
            }
            let Some(first) = &v.effective.start else {
                return 0;
            };
            if v.effective.all_day || day.is_some_and(|d| first.day.as_deref() != Some(d)) {
                return 0;
            }
            1 + first
                .time
                .as_deref()
                .and_then(schedule::clock_minute)
                .unwrap_or(0)
        };
        return start(a)
            .cmp(&start(b))
            .then(a.todo.created_at.cmp(&b.todo.created_at))
            .then(a.todo.id.cmp(&b.todo.id));
    }
    let end = |v: &TodoView| schedule::sort_minute(&v.effective, day);
    is_done(a)
        .cmp(&is_done(b))
        .then_with(|| a.todo.sort_order.total_cmp(&b.todo.sort_order))
        .then_with(|| end(a).cmp(&end(b)))
        .then(a.todo.created_at.cmp(&b.todo.created_at))
        .then_with(|| a.todo.id.cmp(&b.todo.id))
        .then_with(|| {
            a.occurrence
                .as_ref()
                .map(|o| &o.day)
                .cmp(&b.occurrence.as_ref().map(|o| &o.day))
        })
}

/// 同一父任务下的子任务可以在不同日期，时间先后要先比日期。
fn child_order(a: &TodoView, b: &TodoView) -> Ordering {
    is_done(a)
        .cmp(&is_done(b))
        .then_with(|| a.todo.sort_order.total_cmp(&b.todo.sort_order))
        .then_with(|| {
            schedule::dates(&a.effective)
                .map(|v| v.0)
                .cmp(&schedule::dates(&b.effective).map(|v| v.0))
        })
        .then_with(|| order(a, b, None))
}

pub(crate) fn by_day(rows: &mut [TodoView]) {
    rows.sort_by(|a, b| {
        placement(&a.todo)
            .map(|v| v.0)
            .cmp(&placement(&b.todo).map(|v| v.0))
            .then_with(|| order(a, b, None))
    });
}

fn child_due_done(v: &TodoView, day: &str, now: &LocalNow) -> Option<bool> {
    let mut due = v
        .children
        .iter()
        .filter(|c| {
            schedule::dates(&c.todo.schedule).is_some_and(|(first, last)| {
                first <= day && day <= last
                    || last < day && c.todo.completed_day.as_deref() == Some(day)
                    || day == now.day && c.is_overdue
            })
        })
        .peekable();
    due.peek()?;
    Some(due.all(is_done))
}

/// 只按投影后的顶层待办筛选。子任务保留原有标签和顺序，不单独匹配或移出父任务。
pub fn retain_tag(items: &mut Vec<TodoView>, tag_id: &str) {
    items.retain(|v| v.todo.tag_id.as_deref() == Some(tag_id));
}

pub fn retain_kind(items: &mut Vec<TodoView>, kind: TodoKind) {
    items.retain(|v| v.todo.kind == kind);
}

impl DayAgenda {
    pub fn retain_tag(&mut self, tag_id: &str, now: &LocalNow) {
        self.filter_groups(|items| retain_tag(items, tag_id), now);
    }

    pub fn retain_kind(&mut self, kind: TodoKind, now: &LocalNow) {
        self.filter_groups(|items| retain_kind(items, kind), now);
    }

    fn filter_groups(&mut self, filter: impl Fn(&mut Vec<TodoView>), now: &LocalNow) {
        filter(&mut self.planned);
        filter(&mut self.carried);
        filter(&mut self.completed_earlier);
        filter(&mut self.child_due);
        let done = self
            .child_due
            .iter()
            .filter(|v| child_due_done(v, &self.day, now) == Some(true))
            .count();
        self.update_counts(done);
    }

    fn update_counts(&mut self, due_done: usize) {
        self.done_count = due_done
            + self.planned.iter().filter(|v| finished(v)).count()
            + self.completed_earlier.len();
        self.total_count = self.planned.len()
            + self.carried.len()
            + self.completed_earlier.len()
            + self.child_due.len();
    }
}

pub fn day_agenda(rows: &[TodoNode], day: &str, now: impl Into<LocalNow>) -> CoreResult<DayAgenda> {
    let now = now.into();
    let today = now.day.as_str();
    validate_day(day)?;
    let mut result = DayAgenda {
        day: day.into(),
        ..Default::default()
    };
    let mut due_done = 0;
    for node in rows.iter().filter(|n| n.todo.deleted_at.is_none()) {
        let t = &node.todo;
        let range = placement(t);
        if range.is_some_and(|(first, last)| first <= day && day <= last) {
            let mut v = project(node, &now)?;
            v.carried_forward = day < today && v.overdue_days > 0;
            result.planned.push(v);
        } else if schedule::dates(&t.schedule).is_none_or(|(first, _)| first > day) {
            if node.children.is_empty() {
                continue;
            }
            let v = project(node, &now)?;
            if let Some(done) = child_due_done(&v, day, &now) {
                due_done += usize::from(done);
                result.child_due.push(v);
            }
        } else if day == today && t.status == TodoStatus::Open && node.current() {
            let v = project(node, &now)?;
            if v.overdue_days > 0 {
                result.carried.push(v);
            }
        } else if t.completed_day.as_deref() == Some(day) {
            result.completed_earlier.push(project(node, &now)?);
        }
    }
    result.planned.sort_by(|a, b| order(a, b, Some(day)));
    result
        .completed_earlier
        .sort_by(|a, b| order(a, b, Some(day)));
    by_day(&mut result.carried);
    by_day(&mut result.child_due);
    result.update_counts(due_done);
    Ok(result)
}

pub(crate) fn month_bounds(month: &str) -> CoreResult<(String, String)> {
    let first = format!("{month}-01");
    validate_day(&first)?;
    logical_day::month_range(&first)
}

pub fn month_summary(
    rows: &[TodoNode],
    month: &str,
    now: impl Into<LocalNow>,
) -> CoreResult<Vec<DayCounts>> {
    let (from, to) = month_bounds(month)?;
    range_summary(rows, &from, &to, &now.into())
}

pub(crate) fn range_summary(
    rows: &[TodoNode],
    from: &str,
    to: &str,
    now: &LocalNow,
) -> CoreResult<Vec<DayCounts>> {
    logical_day::days_inclusive(from, to)?
        .into_iter()
        .map(|day| {
            let agenda = day_agenda(rows, &day, now)?;
            // 计划内完成数含已结束的日程。补做和提前到期的子任务另计入当天总数。
            let planned_count = agenda.planned.len();
            let done_count = agenda.planned.iter().filter(|v| finished(v)).count();
            let event_count = agenda
                .planned
                .iter()
                .filter(|v| v.todo.kind == TodoKind::Event)
                .count();
            let ended_event_count = agenda
                .planned
                .iter()
                .filter(|v| v.event_state == Some(EventState::Ended))
                .count();
            let unfinished_events = event_count - ended_event_count;
            Ok(DayCounts {
                event_count,
                ended_event_count,
                day,
                planned_count,
                done_count,
                open_count: planned_count - done_count - unfinished_events,
                carried_count: agenda.carried.len(),
                total_count: agenda.total_count,
                level: crate::stats::level(agenda.total_count),
                has_open: agenda.total_count > agenda.done_count + unfinished_events,
                special_days: vec![],
            })
        })
        .collect()
}

/// 窗口从 `weeks - 1` 周前的周一到今天。`done` 是按完成日汇总的数量，可以早于窗口，
/// 供连续天数向前追溯。今天还没有完成时，连续天数从昨天算起。
pub fn heatmap(
    done: &BTreeMap<String, usize>,
    weeks: u32,
    now: impl Into<LocalNow>,
) -> CoreResult<TodoHeatmap> {
    let now = now.into();
    let today = now.day.as_str();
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
            event_count: 0,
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
