//! 023 的本地时间规则。读取时换算副本，写入时单独校验，不回写历史字段。
use crate::{
    context_service::LocalNow, logical_day, schedule, todo_view::OccurrenceState, CoreError,
    CoreResult,
};
use dashboard_domain::{
    Schedule, ScheduleEnd, ScheduleStart, Todo, TodoKind, TodoKindField, TodoStatus,
};
use serde::Serialize;

pub const DEFAULT_EVENT_COLOR: &str = "#4C97D8";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EventState {
    Upcoming,
    Ongoing,
    Ended,
}

/// 旧库、旧变更无类型时的形状推断，和 V19 迁移一致。
pub fn infer_kind(s: &Schedule, has_parent: bool) -> TodoKind {
    if !has_parent
        && s.start.as_ref().is_some_and(|v| v.day.is_some())
        && s.end.as_ref().is_some_and(|v| v.day.is_some())
    {
        TodoKind::Event
    } else {
        TodoKind::Todo
    }
}

/// has_children 只计算未删除的子任务，与 todo_repo::EFFECTIVE_EVENT_SQL 一致。
pub fn effective_kind(t: &Todo, has_children: bool) -> TodoKind {
    if t.kind == TodoKind::Event && !has_children {
        infer_kind(&t.schedule, t.parent_id.is_some())
    } else {
        TodoKind::Todo
    }
}

pub fn effective_schedule(kind: TodoKind, s: &Schedule) -> Schedule {
    if kind == TodoKind::Event {
        return s.clone();
    }
    let end = s.end.clone().or_else(|| {
        let a = s.start.as_ref()?;
        (a.day.is_some() || a.time.is_some()).then(|| ScheduleEnd {
            day: a.day.clone(),
            time: a.time.clone(),
        })
    });
    Schedule {
        end,
        ..Default::default()
    }
}

pub fn effective_color(kind: TodoKind, color: Option<&str>) -> Option<&str> {
    (kind == TodoKind::Event).then_some(color.unwrap_or(DEFAULT_EVENT_COLOR))
}

/// 只对读取副本使用。保留原始行供编辑、同步和换回待办时使用。
pub fn effective(mut t: Todo, has_children: bool) -> Todo {
    t.kind = effective_kind(&t, has_children);
    t.schedule = effective_schedule(t.kind, &t.schedule);
    t.color = effective_color(t.kind, t.color.as_deref()).map(str::to_owned);
    if t.kind == TodoKind::Event {
        t.status = TodoStatus::Open;
        t.completed_at = None;
        t.completed_day = None;
    }
    t
}

fn event_end(a: &ScheduleStart, all_day: bool) -> CoreResult<ScheduleEnd> {
    let day = a
        .day
        .as_deref()
        .ok_or_else(|| CoreError::Validation("日程要填开始日期".into()))?;
    if all_day {
        return Ok(ScheduleEnd {
            day: Some(day.into()),
            time: None,
        });
    }
    let start = a
        .time
        .as_deref()
        .and_then(schedule::clock_minute)
        .ok_or_else(|| CoreError::Validation("日程要填开始钟点，或选择全天".into()))?;
    let end = start + 60;
    Ok(ScheduleEnd {
        day: Some(logical_day::add_days(day, i64::from(end / 1440))?),
        time: Some(format!("{:02}:{:02}", end / 60 % 24, end % 60)),
    })
}

fn check_event_links(has_parent: bool, has_children: bool) -> CoreResult<()> {
    if has_parent {
        return Err(CoreError::Validation("子任务不能改成日程".into()));
    }
    if has_children {
        return Err(CoreError::Validation("先处理子任务，才能改成日程".into()));
    }
    Ok(())
}

/// 仅用于新写入。已有起止时沿用 schedule 对日期、钟点及先后关系的校验。
pub fn validate_schedule(
    kind: TodoKind,
    mut s: Schedule,
    has_parent: bool,
    has_children: bool,
) -> CoreResult<Schedule> {
    if s.start.as_ref().is_some_and(|v| v.period.is_some()) {
        return Err(CoreError::Validation("时段已经去掉，请填写具体钟点".into()));
    }
    match kind {
        TodoKind::Todo => {
            if s.all_day {
                return Err(CoreError::Validation("待办不能设为全天".into()));
            }
            if s.start.is_some() && s.end.is_some() {
                return Err(CoreError::Validation("起止都有的是日程".into()));
            }
            if let Some(a) = s.start.take() {
                s.end = Some(ScheduleEnd {
                    day: a.day,
                    time: a.time,
                });
            }
        }
        TodoKind::Event => {
            check_event_links(has_parent, has_children)?;
            let a = s
                .start
                .as_ref()
                .ok_or_else(|| CoreError::Validation("日程要填开始时间".into()))?;
            if s.end.is_none() {
                s.end = Some(event_end(a, s.all_day)?);
            }
        }
    }
    schedule::validate(&s, has_parent)?;
    Ok(s)
}

/// 换类型且没有另给时间时，按原来的生效时间换算。
pub fn convert_schedule(
    to: TodoKind,
    current: &Schedule,
    has_parent: bool,
    has_children: bool,
) -> CoreResult<Schedule> {
    let s = match to {
        TodoKind::Todo => effective_schedule(to, current),
        TodoKind::Event => {
            check_event_links(has_parent, has_children)?;
            let due = current
                .end
                .as_ref()
                .filter(|e| e.day.is_some())
                .ok_or_else(|| CoreError::Validation("改成日程要先填时间".into()))?;
            Schedule {
                start: Some(ScheduleStart {
                    day: due.day.clone(),
                    time: due.time.clone(),
                    period: None,
                }),
                end: None,
                all_day: due.time.is_none(),
            }
        }
    };
    validate_schedule(to, s, has_parent, has_children)
}

pub fn event_state(kind: TodoKind, s: &Schedule, now: &LocalNow) -> Option<EventState> {
    if kind != TodoKind::Event {
        return None;
    }
    let (a, b) = (s.start.as_ref()?, s.end.as_ref()?);
    let (first, last) = (a.day.as_deref()?, b.day.as_deref()?);
    let (start, end) = if s.all_day {
        (0, 1440)
    } else {
        (
            schedule::clock_minute(a.time.as_deref()?)?,
            schedule::clock_minute(b.time.as_deref()?)?,
        )
    };
    let current = (now.day.as_str(), now.minute);
    Some(if current < (first, start) {
        EventState::Upcoming
    } else if current < (last, end) {
        EventState::Ongoing
    } else {
        EventState::Ended
    })
}

/// 使用已处理跟随与截短的时间。是否逾期和跨过的自然日数分别返回。
pub fn overdue(
    t: &Todo,
    s: &Schedule,
    occurrence: Option<OccurrenceState>,
    clamped: bool,
    now: &LocalNow,
) -> CoreResult<(bool, i64)> {
    if t.kind != TodoKind::Todo
        || t.status == TodoStatus::Done
        || clamped
        || occurrence.is_some_and(|state| state != OccurrenceState::Current)
    {
        return Ok((false, 0));
    }
    let Some(ScheduleEnd {
        day: Some(day),
        time,
    }) = &s.end
    else {
        return Ok((false, 0));
    };
    if day < &now.day {
        return Ok((true, logical_day::days_between(day, &now.day)?));
    }
    let late = day == &now.day
        && time
            .as_deref()
            .and_then(schedule::clock_minute)
            .is_some_and(|m| now.minute > m);
    Ok((late, 0))
}

pub fn normalize_color(kind: TodoKind, color: &str) -> CoreResult<String> {
    if kind != TodoKind::Event {
        return Err(CoreError::Validation("只有日程可以设置颜色".into()));
    }
    TodoKindField::parse_color(color)
        .ok_or_else(|| CoreError::Validation("日程颜色须为 #RRGGBB".into()))
}

pub fn normalize_reminders(mut minutes: Vec<i64>) -> CoreResult<Vec<i64>> {
    if minutes
        .iter()
        .any(|m| !(0..=TodoKindField::MAX_MINUTES).contains(m))
    {
        return Err(CoreError::Validation("提醒须提前 0–527040 分钟".into()));
    }
    minutes.sort_unstable();
    minutes.dedup();
    if minutes.len() > TodoKindField::MAX_REMINDERS {
        return Err(CoreError::Validation("最多设置 5 个提醒".into()));
    }
    Ok(minutes)
}

/// None 为缺省，Some(None) 为显式 null。inline_child 指随父任务一同创建。
pub fn create_reminders(
    s: &Schedule,
    inline_child: bool,
    given: Option<Option<Vec<i64>>>,
) -> CoreResult<Vec<i64>> {
    match given {
        Some(values) => normalize_reminders(values.unwrap_or_default()),
        None if !inline_child && schedule::dates(s).is_some() => Ok(vec![0]),
        None => Ok(vec![]),
    }
}

pub(crate) fn reminder_base(kind: TodoKind, s: &Schedule) -> Option<chrono::NaiveDateTime> {
    let (day, time) = match kind {
        TodoKind::Todo => {
            let end = s.end.as_ref()?;
            (&end.day, &end.time)
        }
        TodoKind::Event => {
            let start = s.start.as_ref()?;
            (&start.day, &start.time)
        }
    };
    let minute = match time.as_deref() {
        Some(text) if !s.all_day => schedule::clock_minute(text)?,
        _ => 9 * 60,
    };
    logical_day::parse_day(day.as_deref()?)
        .ok()?
        .and_hms_opt(minute / 60, minute % 60, 0)
}

/// ADDED-9 按 reminders 的下标返回，展示时反向遍历即为时间升序。
pub fn remind_times(
    t: &Todo,
    s: &Schedule,
    occurrence: Option<OccurrenceState>,
    now: &LocalNow,
) -> Vec<String> {
    if t.reminders.is_empty()
        || t.deleted_at.is_some()
        || (t.kind == TodoKind::Todo && t.status == TodoStatus::Done)
        || matches!(
            occurrence,
            Some(OccurrenceState::Done | OccurrenceState::Missed)
        )
        || event_state(t.kind, s, now) == Some(EventState::Ended)
    {
        return vec![];
    }
    let Some(base) = reminder_base(t.kind, s) else {
        return vec![];
    };
    t.reminders
        .iter()
        .filter_map(|&offset| {
            let at = base.checked_sub_signed(chrono::Duration::try_minutes(offset)?)?;
            Some(at.format("%Y-%m-%dT%H:%M").to_string())
        })
        .collect()
}
