use super::{parse_rrule, remind, Content, Field, Merge, Note, Skip, Time};
use crate::{CoreError, CoreResult};
use chrono::{DateTime, Duration, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc};
use dashboard_domain::TodoRepeat;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemEntry {
    pub event_id: String,
    pub calendar_id: String,
    pub title: String,
    pub location: Option<String>,
    pub begin: i64,
    pub end: Option<i64>,
    pub duration: Option<String>,
    pub all_day: bool,
    pub timezone: String,
    pub rrule: Option<String>,
    pub rdate: Option<String>,
    pub exdate: Option<String>,
    pub exrule: Option<String>,
    pub cancelled: bool,
    pub deleted: bool,
    pub marker: Option<String>,
    pub has_guests: bool,
    pub original_id: Option<String>,
    pub original_begin: Option<i64>,
    pub reminders: Vec<SystemReminder>,
    pub alarm: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemReminder {
    pub id: String,
    pub minutes: i64,
    pub alert: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EntryWrite {
    pub title: String,
    pub location: Option<String>,
    pub begin: i64,
    pub end: Option<i64>,
    pub duration: Option<String>,
    pub all_day: bool,
    pub timezone: String,
    pub rrule: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WritePlan {
    pub entry: EntryWrite,
    pub minutes: Vec<i64>,
    pub alarm: bool,
    pub notes: Vec<Note>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadBack {
    pub content: Content,
    pub notes: Vec<Note>,
    pub other_reminders: Vec<SystemReminder>,
}
impl From<Content> for ReadBack {
    fn from(content: Content) -> Self {
        Self {
            content,
            notes: vec![],
            other_reminders: vec![],
        }
    }
}

pub fn needs_rezone(e: &SystemEntry, zone: &str, now: DateTime<Utc>) -> bool {
    !e.all_day
        && e.timezone != zone
        && e.begin > now.timestamp_millis()
        && !e.cancelled
        && !e.deleted
}

fn midnight(d: NaiveDate) -> i64 {
    d.and_time(NaiveTime::MIN).and_utc().timestamp_millis()
}
fn title(c: &Content) -> String {
    let named = c.title.contains("生日") || c.title.to_lowercase().contains("birthday");
    if c.time.birthday() && !named {
        format!("{}的生日", c.title)
    } else {
        c.title.clone()
    }
}

pub fn to_write<T: TimeZone>(c: &Content, zone: &str, tz: &T) -> Result<WritePlan, Skip> {
    let first = c.time.start().ok_or(Skip::Undated)?;
    let instant = |d: NaiveDateTime| {
        tz.from_local_datetime(&d)
            .earliest()
            .map(|t| t.timestamp_millis())
            .ok_or(Skip::InvalidTime)
    };
    let all_day = c.time.all_day();
    let (begin, end) = match c.time {
        Time::Todo {
            clock: Some(clock), ..
        } => {
            let start = instant(first.and_time(clock))?;
            (start, start + 1800000)
        }
        Time::Timed { start, end } => (instant(start)?, instant(end)?),
        _ => {
            let last = if let Time::AllDay { end, .. } = c.time {
                end
            } else {
                first
            };
            (
                midnight(first),
                midnight(last.succ_opt().ok_or(Skip::InvalidTime)?),
            )
        }
    };
    if begin >= end || (!all_day && zone.trim().is_empty()) {
        return Err(Skip::InvalidTime);
    }
    let special = matches!(c.time, Time::Special { .. });
    let mut notes = vec![];
    let rrule = c
        .repeat
        .as_ref()
        .map(|s| s.encode(c.time, &mut notes))
        .transpose()?;
    let duration = rrule
        .as_ref()
        .map(|_| encode_duration(end - begin, all_day))
        .transpose()?;
    let minutes = remind::encode(c)?;
    let alarm = c.reminders.alarm && !special && !minutes.is_empty();
    Ok(WritePlan {
        entry: EntryWrite {
            title: title(c),
            location: (!special && !c.location.is_empty()).then(|| c.location.clone()),
            begin,
            end: rrule.is_none().then_some(end),
            duration,
            all_day,
            timezone: if all_day { "UTC".into() } else { zone.into() },
            rrule,
        },
        minutes,
        alarm,
        notes,
    })
}

fn encode_duration(ms: i64, all_day: bool) -> Result<String, Skip> {
    let unit = if all_day { 86400000 } else { 1000 };
    if ms <= 0 || ms % unit != 0 {
        return Err(Skip::InvalidTime);
    }
    let n = ms / unit;
    Ok(if all_day {
        format!("P{n}D")
    } else {
        format!("PT{n}S")
    })
}

pub fn entry_update(
    current: &SystemEntry,
    plan: &WritePlan,
    merged: &Merge,
) -> Result<Option<EntryWrite>, Skip> {
    let selected = |field| merged.to_system.contains(&field);
    let unlocked = !merged.notes.contains(&Note::UnsupportedRule);
    let time = unlocked && selected(Field::Time);
    let repeat = unlocked && selected(Field::Repeat);
    let title = selected(Field::Title) && !merged.notes.contains(&Note::LongTitle);
    let location = selected(Field::Location) && !merged.notes.contains(&Note::MultilineLocation);
    if !time && !repeat && !title && !location {
        return Ok(None);
    }
    let p = &plan.entry;
    let mut w = EntryWrite {
        title: if title { &p.title } else { &current.title }.clone(),
        location: if location {
            &p.location
        } else {
            &current.location
        }
        .clone(),
        begin: current.begin,
        end: current.end,
        duration: current.duration.clone(),
        all_day: current.all_day,
        timezone: current.timezone.clone(),
        rrule: if repeat { &p.rrule } else { &current.rrule }.clone(),
    };
    if !time && !repeat {
        return Ok(Some(w));
    }
    if time {
        w.begin = p.begin;
        w.all_day = p.all_day;
        w.timezone.clone_from(&p.timezone);
    }
    // 待办只拥有到期时间，用户在系统里延长的时段要随新起点一起平移。
    let preserve = !time
        || (matches!(merged.new_base.time, Time::Todo { .. }) && current.all_day == p.all_day);
    let (begin, end, duration) = if preserve {
        (current.begin, current.end, &current.duration)
    } else {
        (p.begin, p.end, &p.duration)
    };
    let span = match (end, duration.as_deref()) {
        (Some(t), None) => t.checked_sub(begin).filter(|v| *v > 0),
        (None, Some(raw)) => duration_ms(raw),
        _ => None,
    }
    .ok_or(Skip::InvalidTime)?;
    if w.rrule.as_deref().is_some_and(|r| !r.is_empty()) {
        w.end = None;
        w.duration = Some(match duration {
            Some(raw) => raw.clone(),
            None => encode_duration(span, w.all_day)?,
        });
    } else {
        w.duration = None;
        w.end = Some(w.begin.checked_add(span).ok_or(Skip::InvalidTime)?);
    }
    Ok(Some(w))
}

// 云端可能把秒数改成等长的时、分、秒组合。
pub(super) fn duration_ms(raw: &str) -> Option<i64> {
    let mut value = raw.strip_prefix('P')?;
    if let Some(raw_seconds) = value
        .strip_suffix('S')
        .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
    {
        return raw_seconds
            .parse::<i64>()
            .ok()
            .filter(|&n| n > 0)?
            .checked_mul(1000);
    }
    let mut seconds = 0i64;
    for (unit, factor) in [
        ('W', 604800),
        ('D', 86400),
        ('T', 0),
        ('H', 3600),
        ('M', 60),
        ('S', 1),
    ] {
        if unit == 'T' {
            if value.is_empty() {
                break;
            }
            value = value.strip_prefix('T')?;
            if value.is_empty() {
                return None;
            }
        } else if let Some((n, rest)) = value.split_once(unit) {
            if n.is_empty() || !n.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            seconds = seconds.checked_add(n.parse::<i64>().ok()?.checked_mul(factor)?)?;
            value = rest;
        }
    }
    if seconds <= 0 || !value.is_empty() {
        return None;
    }
    seconds.checked_mul(1000)
}
fn finish(begin: i64, end: Option<i64>, duration: Option<&str>) -> Option<i64> {
    match (end, duration) {
        (Some(t), None) if t > begin => Some(t),
        (None, Some(raw)) => begin.checked_add(duration_ms(raw)?),
        _ => None,
    }
}
impl SystemEntry {
    pub(super) fn finish(&self) -> Option<i64> {
        finish(self.begin, self.end, self.duration.as_deref())
    }
}

impl EntryWrite {
    pub(crate) fn finish(&self) -> Option<i64> {
        finish(self.begin, self.end, self.duration.as_deref())
    }
}

fn invalid() -> CoreError {
    CoreError::Validation("系统日程的时间或时区无效".into())
}

pub(super) fn decode_time<T: TimeZone>(
    e: &SystemEntry,
    base: Time,
    resolve: impl FnOnce(&str) -> Option<T>,
    use_iana: bool,
) -> CoreResult<Time> {
    let a = DateTime::from_timestamp_millis(e.begin).ok_or_else(invalid)?;
    let b = DateTime::from_timestamp_millis(e.finish().ok_or_else(invalid)?).ok_or_else(invalid)?;
    if e.all_day {
        if a.time() != NaiveTime::MIN || b.time() != NaiveTime::MIN {
            return Err(invalid());
        }
        let start = a.date_naive();
        let end = b.date_naive().pred_opt().ok_or_else(invalid)?;
        return Ok(match base {
            Time::Todo { .. } => Time::Todo {
                day: Some(start),
                clock: None,
            },
            Time::Special { kind, .. } => Time::Special { kind, day: start },
            _ => Time::AllDay { start, end },
        });
    }
    let (start, end) = if let Some(tz) = resolve(&e.timezone) {
        (
            a.with_timezone(&tz).naive_local(),
            b.with_timezone(&tz).naive_local(),
        )
    } else if use_iana {
        // 账号中的日程可能来自另一个时区，起止点也可能跨越夏令时。
        let zone = jiff::tz::TimeZone::get(&e.timezone).map_err(|_| invalid())?;
        let local = |dt: DateTime<Utc>| {
            let ts =
                jiff::Timestamp::from_millisecond(dt.timestamp_millis()).map_err(|_| invalid())?;
            dt.naive_utc()
                .checked_add_signed(Duration::seconds(zone.to_offset(ts).seconds().into()))
                .ok_or_else(invalid)
        };
        (local(a)?, local(b)?)
    } else {
        return Err(invalid());
    };
    match base {
        Time::Todo { .. } => Ok(Time::Todo {
            day: Some(start.date()),
            clock: Some(start.time()),
        }),
        Time::Special { .. } => Err(invalid()),
        _ if start < end => Ok(Time::Timed { start, end }),
        _ => Err(invalid()),
    }
}

pub fn from_entry<T: TimeZone>(
    e: &SystemEntry,
    base: &Content,
    managed_ids: &[String],
    resolve: impl FnOnce(&str) -> Option<T>,
) -> CoreResult<ReadBack> {
    read_entry(e, base, managed_ids, resolve, false)
}

pub(super) fn read_entry<T: TimeZone>(
    e: &SystemEntry,
    base: &Content,
    managed_ids: &[String],
    resolve: impl FnOnce(&str) -> Option<T>,
    use_iana: bool,
) -> CoreResult<ReadBack> {
    let time = decode_time(e, base.time, resolve, use_iana)?;
    let mut notes = vec![];
    let repeat = match parse_rrule(e, time.start().ok_or_else(invalid)?, base.repeat.as_ref()) {
        Ok(v)
            if !matches!(time, Time::Special { .. })
                || v.as_ref().is_none_or(|s| {
                    s.spec.repeat == TodoRepeat::Yearly && s.spec.interval == 1
                }) =>
        {
            v
        }
        _ => {
            notes.push(Note::UnsupportedRule);
            base.repeat.clone()
        }
    };
    let name = if time.birthday() && e.title == title(base) {
        &base.title
    } else if time.birthday() {
        e.title.strip_suffix("的生日").unwrap_or(&e.title)
    } else {
        &e.title
    };
    if e.title.chars().count() > 500 {
        notes.push(Note::LongTitle)
    }
    let location = e.location.as_deref().unwrap_or_default();
    if location.contains(['\n', '\r']) {
        notes.push(Note::MultilineLocation)
    }
    let (reminders, other_reminders) = remind::decode(e, base, time, managed_ids)?;
    Ok(ReadBack {
        content: Content {
            title: name.chars().take(500).collect(),
            time,
            repeat,
            reminders,
            location: location
                .split(['\n', '\r'])
                .next()
                .unwrap_or_default()
                .to_owned(),
        },
        notes,
        other_reminders,
    })
}

pub fn next_start(c: &Content, today: NaiveDate, completed: &[NaiveDate]) -> Result<Content, Skip> {
    let Some(series) = &c.repeat else {
        return Ok(c.clone());
    };
    let rule = series.rule()?;
    let mut next = rule.due(today);
    if let Time::Special { kind, .. } = c.time {
        let mut result = c.clone();
        result.time = Time::Special { kind, day: next };
        series.rule_at(result.time)?;
        return Ok(result);
    }
    while next < today || completed.contains(&next) {
        next = rule.after(next).ok_or(Skip::InvalidTime)?;
    }
    let mut result = c.clone();
    let delta = Duration::days((next - c.time.start().ok_or(Skip::Undated)?).num_days());
    result.time = match c.time {
        Time::Todo { clock, .. } => Time::Todo {
            day: Some(next),
            clock,
        },
        Time::Timed { start, end } => Time::Timed {
            start: start.checked_add_signed(delta).ok_or(Skip::InvalidTime)?,
            end: end.checked_add_signed(delta).ok_or(Skip::InvalidTime)?,
        },
        Time::AllDay { end, .. } => Time::AllDay {
            start: next,
            end: end.checked_add_signed(delta).ok_or(Skip::InvalidTime)?,
        },
        Time::Special { kind, .. } => Time::Special { kind, day: next },
    };
    Ok(result)
}
