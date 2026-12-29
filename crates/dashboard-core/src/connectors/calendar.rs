use super::{selection, ConnectorState, RawInstance, SystemBridge, SystemEvent};
use crate::system_sync::{self, Items, LocalItems};
use crate::{logical_day::parse_day, schedule::validate_day, CoreError, CoreResult};
use chrono::{DateTime, Local, NaiveDate, NaiveTime, Offset, TimeZone, Utc};
use rusqlite::Connection;
use serde::Serialize;

#[derive(Serialize)]
pub struct CalendarRange {
    pub state: ConnectorState,
    pub events: Vec<SystemEvent>,
}

impl CalendarRange {
    fn empty(state: ConnectorState) -> Self {
        Self {
            state,
            events: vec![],
        }
    }
}

pub(super) fn convert<T: TimeZone>(
    raw: &RawInstance,
    name: &str,
    now: &DateTime<T>,
) -> Option<SystemEvent> {
    let local = |ms| {
        let utc = DateTime::<Utc>::from_timestamp_millis(ms)?;
        if raw.all_day {
            // 系统用 UTC 零点编码全天日期，按手机时区平移会在西半球少一天。
            Some(utc.naive_utc())
        } else {
            let offset = now
                .timezone()
                .offset_from_utc_datetime(&utc.naive_utc())
                .fix();
            utc.naive_utc().checked_add_offset(offset)
        }
    };
    let start = local(raw.begin)?;
    let end = local(raw.end)?;
    let start_day = start.date();
    let end_day = if raw.all_day || (raw.end > raw.begin && end.time() == NaiveTime::MIN) {
        end.date().pred_opt().unwrap_or(start_day).max(start_day)
    } else {
        end.date().max(start_day)
    };
    let (upcoming, ended) = if raw.all_day {
        (now.date_naive() < start_day, now.date_naive() > end_day)
    } else {
        (
            now.timestamp_millis() < raw.begin,
            now.timestamp_millis() >= raw.end,
        )
    };
    Some(SystemEvent {
        key: format!("{}:{}", raw.event_id, raw.begin),
        calendar_name: name.into(),
        calendar_id: raw.calendar_id.clone(),
        event_id: raw.event_id.clone(),
        title: raw.title.clone(),
        location: raw.location.clone(),
        color: raw.color.clone(),
        all_day: raw.all_day,
        start_day: start_day.to_string(),
        end_day: end_day.to_string(),
        start_time: (!raw.all_day).then(|| start.format("%H:%M").to_string()),
        end_time: (!raw.all_day).then(|| end.format("%H:%M").to_string()),
        begin: raw.begin,
        end: raw.end,
        state: if upcoming {
            "upcoming"
        } else if ended {
            "ended"
        } else {
            "now"
        },
    })
}

fn padded_bounds(from: &str, to: &str, limit: i64) -> CoreResult<(i64, i64)> {
    validate_day(from)?;
    validate_day(to)?;
    let start = parse_day(from)?;
    let end = parse_day(to)?;
    if !(0..limit).contains(&(end - start).num_days()) {
        return Err(CoreError::Validation(format!(
            "请按先后顺序选择日期，最多 {limit} 天"
        )));
    }
    let midnight = |date: NaiveDate| {
        let t = date.and_time(NaiveTime::MIN);
        // 有些时区在零点跳时；多取的那一天仍会按转换后的日期再筛选。
        Local
            .from_local_datetime(&t)
            .earliest()
            .map(|d| d.timestamp_millis())
            .unwrap_or_else(|| t.and_utc().timestamp_millis())
    };
    let invalid = || CoreError::Validation("日历日期超出范围".into());
    Ok((
        midnight(start.pred_opt().ok_or_else(invalid)?),
        midnight(
            end.succ_opt()
                .and_then(|d| d.succ_opt())
                .ok_or_else(invalid)?,
        ),
    ))
}

pub(crate) fn query(
    c: &Connection,
    bridge: Option<&dyn SystemBridge>,
    from: &str,
    to: &str,
    assistant: bool,
) -> CoreResult<CalendarRange> {
    let choice = selection(c, bridge, assistant)?;
    let (start, end) = padded_bounds(from, to, if assistant { 31 } else { 62 })?;
    let (ConnectorState::On, Some(phone)) = (choice.state, bridge) else {
        return Ok(CalendarRange::empty(choice.state));
    };
    if choice.verified.is_empty() {
        return Ok(CalendarRange::empty(ConnectorState::On));
    }
    let Ok(instances) = phone.instances(start, end, &choice.settings.calendars) else {
        return Ok(CalendarRange::empty(ConnectorState::Error));
    };
    let now = Local::now();
    let mut events = vec![];
    let mut hidden = std::collections::BTreeSet::new();
    for cal in &choice.verified {
        let marks = phone.markers(&cal.id).unwrap_or_default();
        let identity =
            system_sync::calendar_identity(&cal.account_type, &cal.account_name, &cal.name)?;
        for l in dashboard_storage::system_link_repo::links(c, &cal.id)? {
            if l.calendar_key != identity {
                continue;
            }
            // 无标记的唯一匹配是只读关联，多个匹配只折叠显示。编号被复用时不能仅凭编号隐藏。
            if l.state == "needs_check" {
                let Ok(Some(i)) = LocalItems.get(c, &l.key) else {
                    continue;
                };
                if i.deleted || i.child {
                    continue;
                }
                let today = crate::context_service::local_today_range(now.to_utc())
                    .0
                    .with_timezone(&Local)
                    .date_naive();
                let Ok(next) = system_sync::next_start(&i.content, today, &i.completed) else {
                    continue;
                };
                let Ok(plan) = system_sync::to_write(&next, "local", &Local) else {
                    continue;
                };
                let w = &plan.entry;
                let matches: Vec<_> = instances
                    .iter()
                    .filter(|r| {
                        r.calendar_id == cal.id
                            && r.title == w.title
                            && r.begin == w.begin
                            && Some(r.end) == w.finish()
                            && !marks.iter().any(|(id, _)| id == &r.event_id)
                    })
                    .collect();
                if let Some(id) = l.event_id.as_ref() {
                    if matches.iter().any(|r| &r.event_id == id) {
                        hidden.insert((cal.id.clone(), id.clone()));
                    }
                } else if l.note.as_deref() == Some("duplicate") && matches.len() > 1 {
                    hidden.extend(
                        matches
                            .into_iter()
                            .map(|r| (cal.id.clone(), r.event_id.clone())),
                    );
                }
            }
            if let Some(id) = l.event_id.filter(|_| l.state != "needs_check") {
                hidden.insert((cal.id.clone(), id));
            }
        }
        for (id, marker) in marks {
            let Some((link, item)) = marker
                .strip_prefix("aiolist://system/")
                .and_then(|s| s.split_once("?item="))
            else {
                continue;
            };
            if link.is_empty() {
                continue;
            }
            let present = if item.starts_with("spd_") {
                dashboard_storage::special_day_repo::get(c, item)?
                    .is_some_and(|d| d.deleted_at.is_none() && !d.name.is_empty())
            } else {
                dashboard_storage::todo_repo::get(c, item)?
                    .is_some_and(|t| t.deleted_at.is_none() && !t.title.is_empty())
            };
            if present {
                hidden.insert((cal.id.clone(), id));
            }
        }
    }
    for row in instances {
        if hidden.contains(&(row.calendar_id.clone(), row.event_id.clone())) {
            continue;
        }
        let Some(cal) = choice.verified.iter().find(|cal| cal.id == row.calendar_id) else {
            continue;
        };
        let Some(event) = convert(&row, &cal.name, &now) else {
            return Ok(CalendarRange::empty(ConnectorState::Error));
        };
        if event.start_day.as_str() <= to && event.end_day.as_str() >= from {
            events.push(event);
        }
    }
    events.sort_by(|a, b| (a.begin, &a.key).cmp(&(b.begin, &b.key)));
    Ok(CalendarRange {
        state: ConnectorState::On,
        events,
    })
}

pub fn range(
    c: &Connection,
    bridge: Option<&dyn SystemBridge>,
    from: &str,
    to: &str,
) -> CoreResult<CalendarRange> {
    query(c, bridge, from, to, false)
}

#[derive(Serialize)]
pub struct AssistantAgenda {
    pub state: ConnectorState,
    pub events: Vec<AssistantEvent>,
    pub truncated: bool,
}

// 单独列出允许发给模型的字段，避免前端扩展详情时把新字段一起发出去。
#[derive(Serialize)]
pub struct AssistantEvent {
    pub title: String,
    pub location: Option<String>,
    pub all_day: bool,
    pub start_day: String,
    pub end_day: String,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
}

pub fn agenda_for_assistant(
    c: &Connection,
    bridge: Option<&dyn SystemBridge>,
    day: &str,
    to: Option<&str>,
) -> CoreResult<AssistantAgenda> {
    let CalendarRange { state, events } = query(c, bridge, day, to.unwrap_or(day), true)?;
    let truncated = events.len() > 200;
    let events = events
        .into_iter()
        .take(200)
        .map(|e| AssistantEvent {
            title: e.title,
            location: e.location,
            all_day: e.all_day,
            start_day: e.start_day,
            end_day: e.end_day,
            start_time: e.start_time,
            end_time: e.end_time,
        })
        .collect();
    Ok(AssistantAgenda {
        state,
        events,
        truncated,
    })
}
