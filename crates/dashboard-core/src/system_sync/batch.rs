use super::{next_start, to_write, Content, EntryWrite, Skip, SystemCalendar, SystemEntry, Time};
use chrono::{NaiveDate, TimeZone};

pub fn default_calendar<'a>(
    calendars: &'a [SystemCalendar],
    fixed: Option<&SystemCalendar>,
) -> Option<&'a SystemCalendar> {
    let mut choices = calendars.iter().filter(|c| {
        c.writable
            && !c.dingtalk
            && match fixed {
                Some(f) => {
                    !f.dingtalk
                        && f.id == c.id
                        && f.account_type == c.account_type
                        && f.account_name == c.account_name
                        && f.name == c.name
                }
                None => c.visible && c.primary,
            }
    });
    let choice = choices.next()?;
    choices.next().is_none().then_some(choice)
}

#[derive(Debug, Clone)]
pub struct Candidate {
    pub content: Content,
    pub done: bool,
    pub child: bool,
    pub completed: Vec<NaiveDate>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct FirstBatch {
    pub write: Vec<usize>,
    pub with_reminders: usize,
    pub skipped: Vec<(usize, Skip)>,
}

fn similar(a: &str, b: &str) -> bool {
    let key = |s: &str| {
        s.to_lowercase()
            .replace("的生日", "")
            .replace("生日", "")
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect::<String>()
    };
    let (x, y) = (key(a), key(b));
    a == b || (!x.is_empty() && !y.is_empty() && (x.contains(&y) || y.contains(&x)))
}

fn duplicate<T: TimeZone>(w: &EntryWrite, special: bool, e: &SystemEntry, tz: &T) -> bool {
    if e.deleted || e.cancelled {
        return false;
    }
    if special {
        let Some(begin) = chrono::DateTime::from_timestamp_millis(e.begin) else {
            return false;
        };
        let day = if e.all_day {
            begin.date_naive()
        } else {
            begin.with_timezone(tz).date_naive()
        };
        return day
            .and_time(chrono::NaiveTime::MIN)
            .and_utc()
            .timestamp_millis()
            == w.begin
            && similar(&w.title, &e.title);
    }
    let end = w.finish();
    w.title == e.title
        && w.begin == e.begin
        && w.all_day == e.all_day
        && end.is_some()
        && end == e.finish()
}

// existing 由调用方限定为目标日历中相应日期的条目，重复的包含系统展开的实例。
pub fn first_batch<T: TimeZone>(
    items: &[Candidate],
    existing: &[SystemEntry],
    today: NaiveDate,
    zone: &str,
    tz: &T,
) -> FirstBatch {
    let check = |item: &Candidate| {
        let c = &item.content;
        if matches!(c.time, Time::Todo { .. }) {
            if item.child {
                return Err(Skip::Child);
            }
            if item.done && c.repeat.is_none() {
                return Err(Skip::Done);
            }
        }
        let mut completed = item.completed.clone();
        if let Time::Todo { day: Some(day), .. } = c.time {
            if item.done {
                completed.push(day)
            }
        }
        let c = next_start(c, today, &completed)?;
        if c.time.start().is_some_and(|d| d < today)
            && !(matches!(c.time, Time::Special { .. }) && c.repeat.is_some())
        {
            return Err(Skip::Past);
        }
        let p = to_write(&c, zone, tz)?;
        if existing
            .iter()
            .any(|e| duplicate(&p.entry, matches!(c.time, Time::Special { .. }), e, tz))
        {
            return Err(Skip::Duplicate);
        }
        Ok(!p.minutes.is_empty())
    };
    let mut plan = FirstBatch::default();
    for (i, item) in items.iter().enumerate() {
        match check(item) {
            Ok(remind) => {
                plan.write.push(i);
                plan.with_reminders += usize::from(remind)
            }
            Err(reason) => plan.skipped.push((i, reason)),
        }
    }
    plan
}
