//! 只读投影。调用方传入同一逻辑日，查询不会改写计划日期。
use crate::{logical_day, CoreError, CoreResult};
use dashboard_domain::{Todo, TodoStatus};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct TodoView {
    #[serde(flatten)]
    pub todo: Todo,
    pub is_overdue: bool,
    pub overdue_days: i64,
    pub carried_forward: bool,
}

#[derive(Debug, Serialize, Default)]
pub struct DayAgenda {
    pub day: String,
    pub planned: Vec<TodoView>,
    pub carried: Vec<TodoView>,
    pub completed_earlier: Vec<TodoView>,
}

#[derive(Debug, Serialize, Default)]
pub struct DayCounts {
    pub day: String,
    pub planned_count: usize,
    pub open_count: usize,
    pub done_count: usize,
    pub carried_count: usize,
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

pub fn overdue_days(t: &Todo, today: &str) -> CoreResult<i64> {
    if t.status == TodoStatus::Open && t.planned_day.as_str() < today {
        logical_day::days_between(&t.planned_day, today)
    } else {
        Ok(0)
    }
}

pub fn project(todo: Todo, today: &str) -> CoreResult<TodoView> {
    let days = overdue_days(&todo, today)?;
    Ok(TodoView {
        todo,
        is_overdue: days > 0,
        overdue_days: days,
        carried_forward: false,
    })
}

fn order(a: &TodoView, b: &TodoView) -> std::cmp::Ordering {
    let (a, b) = (&a.todo, &b.todo);
    (a.status == TodoStatus::Done)
        .cmp(&(b.status == TodoStatus::Done))
        .then_with(|| a.sort_order.total_cmp(&b.sort_order))
        .then(a.created_at.cmp(&b.created_at))
        .then(a.id.cmp(&b.id))
}

pub(crate) fn by_day(rows: &mut [TodoView]) {
    rows.sort_by(|a, b| {
        a.todo
            .planned_day
            .cmp(&b.todo.planned_day)
            .then_with(|| order(a, b))
    });
}

pub fn day_agenda(rows: &[Todo], day: &str, today: &str) -> CoreResult<DayAgenda> {
    validate_day(day)?;
    let mut result = DayAgenda {
        day: day.into(),
        ..Default::default()
    };
    for t in rows.iter().filter(|t| t.deleted_at.is_none()) {
        let planned = t.planned_day.as_str();
        if planned == day {
            let mut v = project(t.clone(), today)?;
            v.carried_forward = day < today && v.is_overdue;
            result.planned.push(v);
        } else if planned < day && day == today && t.status == TodoStatus::Open {
            result.carried.push(project(t.clone(), today)?);
        } else if planned < day && day <= today && t.completed_day.as_deref() == Some(day) {
            result.completed_earlier.push(project(t.clone(), today)?);
        }
    }
    result.planned.sort_by(order);
    result.completed_earlier.sort_by(order);
    by_day(&mut result.carried);
    Ok(result)
}

pub(crate) fn month_bounds(month: &str) -> CoreResult<(String, String)> {
    let first = format!("{month}-01");
    validate_day(&first)?;
    logical_day::month_range(&first)
}

pub fn month_summary(rows: &[Todo], month: &str, today: &str) -> CoreResult<Vec<DayCounts>> {
    let (from, to) = month_bounds(month)?;
    let mut days: Vec<_> = logical_day::days_inclusive(&from, &to)?
        .into_iter()
        .map(|day| DayCounts {
            day,
            ..Default::default()
        })
        .collect();
    let today_index = days.iter().position(|d| d.day == today);
    for t in rows.iter().filter(|t| t.deleted_at.is_none()) {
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
