use crate::{
    logical_day::{fmt_day, parse_day},
    schedule::{clock_minute, validate_day},
    CoreError, CoreResult,
};
use chrono::{Datelike, Days, Months, NaiveDate, NaiveDateTime, NaiveTime};
use dashboard_domain::{SpecialDay, SpecialDayKind, SpecialDayReminder, SpecialDayRepeat};
use serde::Serialize;
use std::cmp::Reverse;

pub(crate) const DEFAULT_COLOR: &str = "#C08424";
pub(crate) const HOME_LIMIT: usize = 5;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SpecialDayOccurrence {
    pub day: String,
    pub days_until: i64,
    pub years: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SpecialDayView {
    #[serde(flatten)]
    pub special_day: SpecialDay,
    pub source: &'static str,
    pub source_readonly: bool,
    pub occurrence: SpecialDayOccurrence,
    pub elapsed_days: Option<i64>,
    pub is_past: bool,
    pub home_position: Option<usize>,
    pub next_remind_at: Option<String>,
}

pub(crate) fn name(value: &str) -> CoreResult<String> {
    let value = value.trim();
    if !(1..=50).contains(&value.chars().count()) {
        return Err(CoreError::Validation("特殊日名称须为 1–50 字符".into()));
    }
    Ok(value.into())
}

pub(crate) fn notes(value: String) -> CoreResult<String> {
    if value.chars().count() > 2000 {
        return Err(CoreError::Validation("特殊日备注不能超过 2000 字符".into()));
    }
    Ok(value)
}

pub(crate) fn color(value: &str) -> CoreResult<String> {
    if value.len() != 7
        || !value.starts_with('#')
        || !value.bytes().skip(1).all(|b| b.is_ascii_hexdigit())
    {
        return Err(CoreError::Validation("特殊日颜色须为 #RRGGBB".into()));
    }
    Ok(value.to_ascii_uppercase())
}

pub(crate) fn reminders(
    mut values: Vec<SpecialDayReminder>,
) -> CoreResult<Vec<SpecialDayReminder>> {
    if values.len() > 5 {
        return Err(CoreError::Validation("特殊日最多设置 5 个提醒".into()));
    }
    for v in &values {
        if !(0..=30).contains(&v.days_before) || clock_minute(&v.time).is_none() {
            return Err(CoreError::Validation(
                "提醒须提前 0–30 天，时间须为 HH:MM".into(),
            ));
        }
    }
    values
        .sort_by(|a, b| (Reverse(a.days_before), &a.time).cmp(&(Reverse(b.days_before), &b.time)));
    if values.windows(2).any(|w| w[0] == w[1]) {
        return Err(CoreError::Validation("特殊日提醒不能重复".into()));
    }
    Ok(values)
}

// 每次从起始日推算，避免平年取月末后丢失闰日。
pub(crate) fn anniversary(start: NaiveDate, year: i32) -> Option<NaiveDate> {
    let years = u32::try_from(year - start.year()).ok()?;
    start.checked_add_months(Months::new(years * 12))
}

fn next(start: NaiveDate, yearly: bool, today: NaiveDate) -> CoreResult<NaiveDate> {
    if !yearly || start >= today {
        return Ok(start);
    }
    anniversary(start, today.year())
        .filter(|d| *d >= today)
        .or_else(|| anniversary(start, today.year() + 1))
        .ok_or_else(|| CoreError::Validation("特殊日日期超出范围".into()))
}

fn occurrence(
    d: &SpecialDay,
    start: NaiveDate,
    date: NaiveDate,
    today: NaiveDate,
) -> SpecialDayOccurrence {
    SpecialDayOccurrence {
        day: fmt_day(date),
        days_until: (date - today).num_days(),
        years: (d.kind != SpecialDayKind::Countdown).then_some(date.year() - start.year()),
    }
}

fn next_reminder(
    d: &SpecialDay,
    start: NaiveDate,
    date: NaiveDate,
    now: NaiveDateTime,
) -> Option<String> {
    let after = |on: NaiveDate| {
        d.reminders
            .iter()
            .filter_map(|r| {
                let minute = clock_minute(&r.time)?;
                on.checked_sub_days(Days::new(u64::try_from(r.days_before).ok()?))?
                    .and_hms_opt(minute / 60, minute % 60, 0)
            })
            .filter(|t| *t > now)
            .min()
    };
    let time = after(date).or_else(|| {
        if d.repeat == SpecialDayRepeat::Yearly && !d.reminders.is_empty() {
            after(anniversary(start, date.year() + 1)?)
        } else {
            None
        }
    })?;
    Some(time.format("%Y-%m-%dT%H:%M").to_string())
}

fn home_indices(rows: &[SpecialDayView]) -> Vec<usize> {
    let mut picked: Vec<_> = rows
        .iter()
        .enumerate()
        .filter_map(|(i, v)| {
            v.special_day
                .home_rank
                .map(|rank| (rank, &v.special_day.id, i))
        })
        .collect();
    if picked.is_empty() {
        return rows
            .iter()
            .enumerate()
            .filter(|(_, v)| !v.is_past)
            .take(3)
            .map(|(i, _)| i)
            .collect();
    }
    picked.sort_unstable();
    picked
        .into_iter()
        .take(HOME_LIMIT)
        .map(|(_, _, i)| i)
        .collect()
}

pub(crate) fn project(
    rows: Vec<SpecialDay>,
    today: &str,
    time: NaiveTime,
) -> CoreResult<Vec<SpecialDayView>> {
    let today = parse_day(today)?;
    let mut views = Vec::new();
    for d in rows {
        if d.deleted_at.is_some() || d.name.trim().is_empty() || validate_day(&d.day).is_err() {
            continue;
        }
        let start = parse_day(&d.day)?;
        let date = next(start, d.repeat == SpecialDayRepeat::Yearly, today)?;
        views.push(SpecialDayView {
            source: "aiolist",
            source_readonly: false,
            occurrence: occurrence(&d, start, date, today),
            elapsed_days: (start <= today).then_some((today - start).num_days()),
            is_past: date < today,
            home_position: None,
            next_remind_at: next_reminder(&d, start, date, today.and_time(time)),
            special_day: d,
        });
    }
    // 次序为 0 表示从没手动排过，接在排过的后面，彼此按离今天远近，已过的最后。
    views.sort_by(|a, b| {
        let manual = |v: &SpecialDayView| {
            let n = v.special_day.sort_order;
            if n > 0. {
                n
            } else {
                f64::INFINITY
            }
        };
        let near = |v: &SpecialDayView| (v.is_past, v.occurrence.days_until.abs());
        manual(a)
            .total_cmp(&manual(b))
            .then_with(|| near(a).cmp(&near(b)))
            .then_with(|| a.special_day.created_at.cmp(&b.special_day.created_at))
            .then_with(|| a.special_day.id.cmp(&b.special_day.id))
    });
    for (position, index) in home_indices(&views).into_iter().enumerate() {
        views[index].home_position = Some(position + 1);
    }
    Ok(views)
}

pub(crate) fn occurring_on(
    rows: &[SpecialDayView],
    day: &str,
    today: &str,
) -> CoreResult<Vec<SpecialDayView>> {
    validate_day(day)?;
    let date = parse_day(day)?;
    let today = parse_day(today)?;
    let mut result = Vec::new();
    for v in rows {
        let d = &v.special_day;
        let start = parse_day(&d.day)?;
        if date == start
            || (d.repeat == SpecialDayRepeat::Yearly
                && anniversary(start, date.year()) == Some(date))
        {
            let mut item = v.clone();
            item.occurrence = occurrence(d, start, date, today);
            result.push(item);
        }
    }
    Ok(result)
}
