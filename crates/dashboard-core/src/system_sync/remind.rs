use super::{Alerts, Content, Skip, SystemEntry, SystemReminder, Time};
use crate::{schedule, special_day, CoreError, CoreResult};
use dashboard_domain::SpecialDayReminder;

const NINE: i64 = 9 * 60;

pub fn special_alerts(values: &[SpecialDayReminder]) -> CoreResult<Alerts> {
    let values = special_day::reminders(values.to_vec())?;
    let mut minutes = Vec::new();
    for v in values {
        let at = schedule::clock_minute(&v.time)
            .ok_or_else(|| CoreError::Validation("特殊日提醒时间无效".into()))?;
        minutes.push(v.days_before * 1440 + NINE - i64::from(at));
    }
    minutes.sort_unstable();
    Ok(Alerts {
        minutes,
        alarm: false,
    })
}

fn valid(time: Time, v: i64) -> bool {
    if matches!(time, Time::Special { .. }) {
        (NINE - 1439..=30 * 1440 + NINE).contains(&v)
    } else {
        (0..=schedule::REMIND_MAX).contains(&v)
    }
}

fn offset(all_day: bool, v: i64) -> i64 {
    let n = if all_day { v - NINE } else { v };
    // 安卓把 -1 当作日历默认值。
    if n == -1 {
        0
    } else {
        n
    }
}

pub(super) fn encode(c: &Content) -> Result<Vec<i64>, Skip> {
    let mut minutes = Vec::new();
    for &v in &c.reminders.minutes {
        if !valid(c.time, v) {
            return Err(Skip::InvalidReminders);
        }
        minutes.push(offset(c.time.all_day(), v));
    }
    minutes.sort_unstable();
    minutes.dedup();
    if minutes.len() > 5 {
        return Err(Skip::InvalidReminders);
    }
    Ok(minutes)
}

pub(super) fn alert_minutes(r: &SystemReminder, time: Time, all_day: bool) -> Option<i64> {
    r.minutes
        .checked_add(if all_day { NINE } else { 0 })
        .filter(|&v| r.alert && r.minutes != -1 && valid(time, v))
}

pub(super) fn decode(
    entry: &SystemEntry,
    base: &Content,
    time: Time,
    ids: &[String],
) -> CoreResult<(Alerts, Vec<SystemReminder>)> {
    let mut minutes = vec![];
    let mut other = vec![];
    for r in &entry.reminders {
        if !r.alert || !ids.contains(&r.id) {
            other.push(r.clone());
            continue;
        }
        // 同一个 0 可能由 539 和 540 两个提前量合并而来。
        if entry.all_day && r.minutes == 0 && base.time.all_day() {
            let before = minutes.len();
            minutes.extend(
                base.reminders
                    .minutes
                    .iter()
                    .filter(|&&v| matches!(v, 539 | 540)),
            );
            if before != minutes.len() {
                continue;
            }
        }
        let v = alert_minutes(r, time, entry.all_day)
            .ok_or_else(|| CoreError::Validation("系统提醒超出可表达范围".into()))?;
        minutes.push(v);
    }
    minutes.sort_unstable();
    minutes.dedup();
    if minutes.len() > 5 {
        return Err(CoreError::Validation("系统提醒超过五个".into()));
    }
    let alarm = !matches!(time, Time::Special { .. })
        && !minutes.is_empty()
        && entry.alarm.unwrap_or(base.reminders.alarm);
    Ok((Alerts { minutes, alarm }, other))
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReminderDelta {
    pub add: Vec<i64>,
    pub remove: Vec<String>,
}

pub fn reminder_delta(
    current: &[SystemReminder],
    managed_ids: &[String],
    target: &[i64],
) -> ReminderDelta {
    let mut missing = target
        .iter()
        .copied()
        .collect::<std::collections::BTreeSet<_>>();
    let ours = |r: &SystemReminder| r.alert && managed_ids.contains(&r.id);
    // 用户已有同一分钟的提醒时，优先保留用户那一条。
    for r in current.iter().filter(|r| !ours(r)) {
        missing.remove(&r.minutes);
    }
    let mut remove = Vec::new();
    for r in current.iter().filter(|r| ours(r)) {
        if !missing.remove(&r.minutes) {
            remove.push(r.id.clone());
        }
    }
    ReminderDelta {
        add: missing.into_iter().collect(),
        remove,
    }
}
