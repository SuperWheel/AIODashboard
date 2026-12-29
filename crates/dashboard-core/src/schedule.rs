//! 本地日期与钟面时间，不做时区换算。
use crate::{logical_day, CoreError, CoreResult};
use dashboard_domain::{DayPeriod, Schedule, ScheduleEnd, ScheduleStart, Todo, TodoStatus};
use dashboard_storage::todo_repo::{LegacyFields, LegacyTime};

pub(crate) fn validate_day(day: &str) -> CoreResult<()> {
    let d = logical_day::parse_day(day)?;
    if day.len() != 10 || day.starts_with("0000") || logical_day::fmt_day(d) != day {
        return Err(CoreError::Validation(format!(
            "无效逻辑日 {day}，应为 YYYY-MM-DD"
        )));
    }
    Ok(())
}

pub(crate) fn clock_minute(text: &str) -> Option<u32> {
    let (h, m) = text.split_once(':')?;
    let two_digits = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_digit());
    if !two_digits(h) || !two_digits(m) {
        return None;
    }
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

fn invalid() -> CoreError {
    CoreError::Validation("无效的时间安排，请检查日期、时刻、时段和全天设置".into())
}

pub fn validate(s: &Schedule, allow_follow: bool) -> CoreResult<()> {
    let (start, end) = (s.start.as_ref(), s.end.as_ref());
    for day in [
        start.and_then(|p| p.day.as_deref()),
        end.and_then(|p| p.day.as_deref()),
    ]
    .into_iter()
    .flatten()
    {
        validate_day(day)?;
    }
    for time in [
        start.and_then(|p| p.time.as_deref()),
        end.and_then(|p| p.time.as_deref()),
    ]
    .into_iter()
    .flatten()
    {
        if clock_minute(time).is_none() {
            return Err(CoreError::Validation(format!(
                "无效时间 {time}，应为 HH:MM"
            )));
        }
    }
    let valid = match (start, end) {
        (None, None) => !s.all_day,
        (Some(a), None) => {
            let clock = a.time.is_some() || a.period.is_some();
            !(a.time.is_some() && a.period.is_some())
                && (!s.all_day || !clock)
                && (a.day.is_some() || allow_follow && clock)
        }
        (None, Some(b)) => !s.all_day && (b.day.is_some() || allow_follow && b.time.is_some()),
        (Some(a), Some(b)) if a.period.is_none() && a.day.is_some() == b.day.is_some() => {
            if s.all_day {
                a.time.is_none() && b.time.is_none() && a.day.is_some() && a.day <= b.day
            } else {
                (a.day.is_some() || allow_follow)
                    && a.time.is_some()
                    && b.time.is_some()
                    && (&a.day, &a.time) < (&b.day, &b.time)
            }
        }
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err(invalid())
    }
}

pub fn from_legacy(old: &LegacyFields) -> Schedule {
    let mut s = Schedule::default();
    let day = old.day.clone();
    match &old.time {
        Some(LegacyTime::Before(t)) => {
            s.end = Some(ScheduleEnd {
                day,
                time: Some(t.clone()),
            })
        }
        Some(LegacyTime::At(t)) => {
            s.start = Some(ScheduleStart {
                day,
                time: Some(t.clone()),
                period: None,
            })
        }
        Some(LegacyTime::Period(p)) => {
            s.start = Some(ScheduleStart {
                day,
                time: None,
                period: Some(*p),
            })
        }
        None => {
            if let Some(day) = day {
                s = Schedule::on(&day)
            }
        }
    }
    s
}

pub fn dates(s: &Schedule) -> Option<(&str, &str)> {
    let a = s.start.as_ref().and_then(|p| p.day.as_deref());
    let b = s.end.as_ref().and_then(|p| p.day.as_deref());
    Some((a.or(b)?, b.or(a)?))
}

pub fn placement(t: &Todo) -> Option<(&str, &str)> {
    dates(&t.schedule).or_else(|| {
        let d = t.completed_day.as_deref()?;
        (t.status == TodoStatus::Done).then_some((d, d))
    })
}

fn start_minute(a: &ScheduleStart) -> Option<u32> {
    match a.period {
        Some(DayPeriod::Morning) => Some(720),
        Some(DayPeriod::Afternoon) => Some(1080),
        Some(DayPeriod::Evening) => Some(1440),
        None => clock_minute(a.time.as_deref()?),
    }
}

fn latest(s: &Schedule) -> Option<u32> {
    if let Some(b) = &s.end {
        clock_minute(b.time.as_deref()?)
    } else {
        start_minute(s.start.as_ref()?)
    }
}

pub(crate) fn sort_minute(s: &Schedule, day: Option<&str>) -> u32 {
    if let (Some((a, b)), Some(d)) = (dates(s), day) {
        if a < d && d < b {
            return u32::MAX;
        }
        if a < b && d == b {
            return latest(s).unwrap_or(u32::MAX);
        }
    }
    s.start
        .as_ref()
        .and_then(start_minute)
        .or_else(|| latest(s))
        .unwrap_or(u32::MAX)
}

fn later(child: &Schedule, parent: &Schedule) -> bool {
    let (Some((_, c)), Some((_, p))) = (dates(child), dates(parent)) else {
        return false;
    };
    c > p || c == p && matches!((latest(child),latest(parent)),(Some(x),Some(y)) if x>y)
}

fn fill_days(s: &Schedule, first: &str, last: &str) -> Schedule {
    let mut result = s.clone();
    if let Some(a) = &mut result.start {
        a.day = Some(first.into());
    }
    if let Some(b) = &mut result.end {
        b.day = Some(last.into());
    }
    result
}

pub(crate) fn check_child(s: &Schedule, parent: &Schedule) -> CoreResult<()> {
    if *s == Schedule::default() {
        return Ok(());
    }
    let resolved = if dates(s).is_none() {
        let (a, b) = dates(parent)
            .ok_or_else(|| CoreError::Validation("父任务没有日期，子任务不能只写时间".into()))?;
        fill_days(s, a, b)
    } else {
        s.clone()
    };
    if later(&resolved, parent) {
        return Err(CoreError::Validation("子任务不能晚于父任务".into()));
    }
    Ok(())
}

/// 只从自己的日期取同日钟点，避免父子之间循环推导。
pub(crate) fn borrow<'a>(
    parent: &Schedule,
    children: impl Iterator<Item = &'a Todo>,
) -> Option<Schedule> {
    if parent.all_day || latest(parent).is_some() || parent.start.is_some() == parent.end.is_some()
    {
        return None;
    }
    let (day, _) = dates(parent)?;
    let child = children
        .filter(|c| c.deleted_at.is_none())
        .filter(|c| dates(&c.schedule).is_none_or(|(a, b)| a == day && b == day))
        .filter_map(|c| Some((latest(&c.schedule)?, c)))
        .max_by_key(|(minute, c)| (*minute, &c.id))?
        .1;
    let s = fill_days(&child.schedule, day, day);
    if parent.start.is_some() {
        return Some(s);
    }
    let time = s
        .end
        .and_then(|v| v.time)
        .or_else(|| s.start.and_then(|v| v.time))?;
    Some(Schedule {
        end: Some(ScheduleEnd {
            day: Some(day.into()),
            time: Some(time),
        }),
        ..Default::default()
    })
}

/// 返回生效值、是否取自父任务、是否被截短。截短只影响展示。
pub(crate) fn child_effective(
    s: &Schedule,
    parent: &Schedule,
    effective: &Schedule,
) -> (Schedule, bool, bool) {
    if *s == Schedule::default() {
        return (effective.clone(), true, false);
    }
    let own = dates(s);
    let resolved = match (own, dates(parent)) {
        (None, Some((a, b))) => fill_days(s, a, b),
        (None, None) => return (Schedule::default(), true, false),
        _ => s.clone(),
    };
    if later(&resolved, parent) {
        return (effective.clone(), true, true);
    }
    // 保留同日、没有自己钟点的子任务跟随父任务时间的规则。
    if !s.all_day && latest(s).is_none() && latest(effective).is_some() && own == dates(parent) {
        return (effective.clone(), true, false);
    }
    (resolved, own.is_none(), false)
}

pub(crate) fn promoted(child: &Schedule, parent: &Schedule) -> Schedule {
    let Some((first, last)) = dates(parent) else {
        return Schedule::default();
    };
    if child == &Schedule::default() {
        return Schedule::on(first);
    }
    if dates(child).is_none() || later(child, parent) {
        let s = fill_days(child, first, last);
        // 跨天的钟点压进同一天后可能首尾颠倒，此时只留日期。
        return if validate(&s, false).is_ok() {
            s
        } else {
            Schedule::on(first)
        };
    }
    child.clone()
}

/// 父任务改期带动子任务的天数。改前改后填了同一头就比那一头，
/// 这样补上或去掉另一头不会挪动子任务。
pub(crate) fn shift_days(before: &Schedule, after: &Schedule) -> CoreResult<i64> {
    let (Some((a, b)), Some((x, y))) = (dates(before), dates(after)) else {
        return Ok(0);
    };
    let starts = before.start.is_some() && after.start.is_some();
    let ends = before.end.is_some() && after.end.is_some();
    let (first, last) = (
        logical_day::days_between(a, x)?,
        logical_day::days_between(b, y)?,
    );
    Ok(match (starts, ends) {
        (true, true) if first != last => 0,
        (false, true) => last,
        _ => first,
    })
}

pub(crate) fn shifted(s: &Schedule, delta: i64) -> CoreResult<Schedule> {
    let Some((a, b)) = dates(s) else {
        return Ok(s.clone());
    };
    Ok(fill_days(
        s,
        &logical_day::add_days(a, delta)?,
        &logical_day::add_days(b, delta)?,
    ))
}

pub(crate) fn moved(s: &Schedule, day: Option<&str>, child: bool) -> CoreResult<Schedule> {
    if let Some(day) = day {
        validate_day(day)?;
        if let Some((first, _)) = dates(s) {
            return shifted(s, logical_day::days_between(first, day)?);
        }
        if *s == Schedule::default() {
            return Ok(Schedule::on(day));
        }
        return Ok(fill_days(s, day, day));
    }
    if !child || latest(s).is_none() {
        return Ok(Schedule::default());
    }
    let mut result = s.clone();
    if let Some(a) = &mut result.start {
        a.day = None;
    }
    if let Some(b) = &mut result.end {
        b.day = None;
    }
    // 跨天的钟点离开日期后可能首尾颠倒，此时一并清除。
    if validate(&result, true).is_err() {
        return Ok(Schedule::default());
    }
    Ok(result)
}

/// 最多提前 366 天。只挡住明显填错的数，不限定档位。
pub(crate) const REMIND_MAX: i64 = 366 * 1440;

pub fn remind_at(t: &Todo, effective: &Schedule) -> Option<String> {
    if t.status == TodoStatus::Done || t.deleted_at.is_some() || effective.all_day {
        return None;
    }
    let (day, time) = if let Some(a) = &effective.start {
        (&a.day, &a.time)
    } else {
        let b = effective.end.as_ref()?;
        (&b.day, &b.time)
    };
    let offset = chrono::Duration::try_minutes(t.remind_minutes?)?;
    let minute = clock_minute(time.as_deref()?)?;
    let base =
        logical_day::parse_day(day.as_deref()?)
            .ok()?
            .and_hms_opt(minute / 60, minute % 60, 0)?;
    Some(
        base.checked_sub_signed(offset)?
            .format("%Y-%m-%dT%H:%M")
            .to_string(),
    )
}

pub fn schedule_text(s: &Schedule, overdue: bool) -> String {
    let point = |day: Option<&str>, clock: Option<&str>| {
        let mut text = day.unwrap_or_default().to_owned();
        if let Some(clock) = clock.filter(|_| !overdue) {
            if !text.is_empty() {
                text.push(' ');
            }
            text.push_str(clock);
        }
        text
    };
    let start = s.start.as_ref().map(|a| {
        let period = a.period.map(|p| match p {
            DayPeriod::Morning => "上午",
            DayPeriod::Afternoon => "下午",
            DayPeriod::Evening => "晚上",
        });
        point(a.day.as_deref(), a.time.as_deref().or(period))
    });
    let end = s
        .end
        .as_ref()
        .map(|b| point(b.day.as_deref(), b.time.as_deref()));
    let mut text = match (start, end) {
        (None, None) => "没有日期".into(),
        (Some(a), None) => a,
        (None, Some(b)) => format!("{b} 前"),
        (Some(a), Some(b)) => format!("{a} 至 {b}"),
    };
    if s.all_day {
        text.push_str(" 全天");
    }
    text
}
