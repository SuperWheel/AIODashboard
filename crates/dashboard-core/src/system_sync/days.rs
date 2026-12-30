use super::{parse_rrule, SystemCalendar, SystemEntry};
use chrono::{DateTime, Datelike, NaiveDate, NaiveTime};
use dashboard_domain::{SpecialDayKind, TodoRepeat};
use sha2::{Digest, Sha256};

pub(super) fn birthday_book(c: &SystemCalendar) -> bool {
    c.birthday
        || [&c.name, &c.account_type, &c.account_name]
            .iter()
            .any(|s| s.contains("生日") || s.to_ascii_lowercase().contains("birthday"))
        || c.account_name
            .eq_ignore_ascii_case("#contacts@group.v.calendar.google.com")
}

pub(super) fn date_of(e: &SystemEntry) -> Option<NaiveDate> {
    let start = DateTime::from_timestamp_millis(e.begin)?;
    (start.time() == NaiveTime::MIN && e.finish()?.checked_sub(e.begin)? == 86_400_000)
        .then_some(start.date_naive())
}

// 系统的普通年度规则遇到闰日时，特殊日沿用本机二月末的换算。
pub(super) fn annual_entry(e: &SystemEntry) -> std::borrow::Cow<'_, SystemEntry> {
    use std::borrow::Cow;
    if !date_of(e).is_some_and(|d| d.month() == 2 && d.day() == 29) {
        return Cow::Borrowed(e);
    }
    let Some(rule) = &e.rrule else {
        return Cow::Borrowed(e);
    };
    let raw = rule.trim().to_ascii_uppercase();
    let raw = raw.strip_prefix("RRULE:").unwrap_or(&raw);
    let mut parts = raw
        .split(';')
        .filter(|s| !matches!(*s, "BYMONTH=2" | "BYMONTHDAY=29"))
        .collect::<Vec<_>>();
    if raw.contains("BYMONTHDAY=-1")
        || !parts.contains(&"FREQ=YEARLY")
        || raw.matches("BYMONTH=").count() > 1
        || raw.matches("BYMONTHDAY=").count() > 1
    {
        return Cow::Borrowed(e);
    }
    parts.push("BYMONTH=2;BYMONTHDAY=-1");
    let mut adjusted = e.clone();
    adjusted.rrule = Some(parts.join(";"));
    Cow::Owned(adjusted)
}

pub(super) fn classify(e: &SystemEntry, c: &SystemCalendar) -> Option<SpecialDayKind> {
    if e.marker.is_some()
        || e.cancelled
        || e.deleted
        || e.has_guests
        || e.original_id.is_some()
        || e.original_begin.is_some()
        || !e.all_day
    {
        return None;
    }
    let day = date_of(e)?;
    if [&c.name, &c.account_name, &c.account_type].iter().any(|s| {
        s.contains("节假日")
            || s.contains("节日")
            || s.contains("节气")
            || s.to_ascii_lowercase().contains("holiday")
    }) {
        return None;
    }
    let title = e.title.trim();
    if !(1..=50).contains(&title.chars().count()) {
        return None;
    }
    let repeat = parse_rrule(&annual_entry(e), day, None).ok()?;
    if repeat
        .as_ref()
        .is_some_and(|r| r.spec.repeat != TodoRepeat::Yearly || r.spec.interval != 1)
    {
        return None;
    }
    if birthday_book(c) {
        return Some(SpecialDayKind::Birthday);
    }
    repeat?;
    Some(
        if title.contains("生日") || title.to_ascii_lowercase().contains("birthday") {
            SpecialDayKind::Birthday
        } else {
            SpecialDayKind::Anniversary
        },
    )
}

pub(super) fn normalized(name: &str) -> String {
    name.to_lowercase()
        .replace("的生日", "")
        .replace("生日", "")
        .replace("birthday", "")
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub(super) fn fixed_id(calendar_key: &str, name: &str, day: NaiveDate) -> String {
    let hash = Sha256::digest(format!(
        "{calendar_key}:{}:{:02}{:02}",
        normalized(name),
        day.month(),
        day.day()
    ));
    let mut bytes = [0; 16];
    bytes.copy_from_slice(&hash[..16]);
    format!("spd_{}", uuid::Uuid::from_bytes(bytes))
}

pub(super) fn preserve_year(old: NaiveDate, day: NaiveDate) -> Option<NaiveDate> {
    (0..=8).find_map(|n| day.with_year(old.year() - n))
}
