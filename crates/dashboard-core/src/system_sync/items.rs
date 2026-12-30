//! 系统日历与本机业务实体间的转换。写操作复用 Engine 的事务，不调用平台接口。
use super::*;
use crate::{
    kind, logical_day::parse_day, repeat, special_day_service as days, todo_service as todos,
    CoreError, CoreResult,
};
use dashboard_domain::{
    Actor, Schedule, ScheduleEnd, ScheduleStart, SpecialDayReminder, SpecialDayRepeat, TodoKind,
    TodoRepeat, TodoStatus,
};
use dashboard_storage::{occurrence_repo, special_day_repo, system_link_repo as db, todo_repo};
use rusqlite::Connection;

pub struct LocalItems;

fn invalid() -> CoreError {
    CoreError::Validation("calendar_invalid".into())
}

fn time_of(s: &Schedule, kind: TodoKind) -> CoreResult<Time> {
    let end = s.end.as_ref();
    let day = end
        .and_then(|e| e.day.as_deref())
        .map(parse_day)
        .transpose()?;
    let clock = end
        .and_then(|e| e.time.as_deref())
        .map(|t| t.parse::<NaiveTime>().map_err(|_| invalid()))
        .transpose()?;
    if kind == TodoKind::Todo {
        return Ok(Time::Todo { day, clock });
    }
    let a = s.start.as_ref().ok_or_else(invalid)?;
    let start = parse_day(a.day.as_deref().ok_or_else(invalid)?)?;
    let end = day.ok_or_else(invalid)?;
    if s.all_day || a.time.is_none() && clock.is_none() {
        return Ok(Time::AllDay { start, end });
    }
    Ok(Time::Timed {
        start: start.and_time(
            a.time
                .as_deref()
                .ok_or_else(invalid)?
                .parse()
                .map_err(|_| invalid())?,
        ),
        end: end.and_time(clock.ok_or_else(invalid)?),
    })
}

fn schedule(time: Time) -> CoreResult<Schedule> {
    let fmt = |t: NaiveTime| t.format("%H:%M").to_string();
    let (start, end, clock, all_day) = match time {
        Time::Todo { day, clock } => (None, day, clock, false),
        Time::Timed { start, end } => (
            Some((start.date(), Some(start.time()))),
            Some(end.date()),
            Some(end.time()),
            false,
        ),
        Time::AllDay { start, end } => (Some((start, None)), Some(end), None, true),
        Time::Special { .. } => return Err(invalid()),
    };
    Ok(Schedule {
        start: start.map(|(day, time)| ScheduleStart {
            day: Some(day.to_string()),
            time: time.map(fmt),
            period: None,
        }),
        end: end.map(|day| ScheduleEnd {
            day: Some(day.to_string()),
            time: clock.map(fmt),
        }),
        all_day,
    })
}

fn special_reminders(alerts: &Alerts) -> Vec<SpecialDayReminder> {
    alerts
        .minutes
        .iter()
        .map(|m| {
            let offset = 9 * 60 - m;
            let minute = offset.rem_euclid(1440);
            SpecialDayReminder {
                days_before: -offset.div_euclid(1440),
                time: format!("{:02}:{:02}", minute / 60, minute % 60),
            }
        })
        .collect()
}

fn set_deleted(c: &Connection, key: &Key, deleted: bool) -> CoreResult<()> {
    match key.kind.as_str() {
        "todo" => {
            let t = todo_repo::get(c, &key.id)?.ok_or_else(invalid)?;
            todos::delete_one(c, t.0, deleted, Actor::System.into())?;
        }
        "special_day" => {
            let d = special_day_repo::get(c, &key.id)?.ok_or_else(invalid)?;
            if d.deleted_at.is_some() != deleted {
                days::change(
                    c,
                    &d.id,
                    serde_json::json!({"deleted":deleted}),
                    Actor::System,
                    if deleted {
                        "special_day.delete"
                    } else {
                        "special_day.restore"
                    },
                )?;
            }
        }
        _ => return Err(invalid()),
    }
    Ok(())
}

impl Items for LocalItems {
    fn candidates(&self, c: &Connection) -> CoreResult<Vec<Key>> {
        let mut keys = Vec::new();
        for id in todo_repo::export_roots(c)? {
            if let Some(row) = todo_repo::get(c, &id)?.filter(|r| r.kind == TodoKind::Event) {
                let has_children = !todo_repo::children(c, &id)?.is_empty();
                if kind::effective(row.0, has_children).kind == TodoKind::Event {
                    keys.push(Key::todo(id));
                }
            }
        }
        keys.extend(special_day_repo::list(c, false)?.into_iter().map(|d| Key {
            kind: "special_day".into(),
            id: d.id,
        }));
        Ok(keys)
    }
    fn get(&self, c: &Connection, key: &Key) -> CoreResult<Option<Item>> {
        let change = db::received_at(c, key)?
            .map_or(Change::Local, |received_at| Change::Remote { received_at });
        match key.kind.as_str() {
            "todo" => {
                let Some(row) = todo_repo::get(c, &key.id)?.filter(|t| !t.title.is_empty()) else {
                    return Ok(None);
                };
                let has_children =
                    row.kind == TodoKind::Event && !todo_repo::children(c, &key.id)?.is_empty();
                let t = kind::effective(row.0.clone(), has_children);
                let time = time_of(&t.schedule, t.kind)?;
                let mut completed = vec![];
                let rule = repeat::Rule::of(&row);
                if let Some(r) = rule.filter(|_| t.kind == TodoKind::Todo) {
                    completed = occurrence_repo::completed_days(c, &t.id)?
                        .into_iter()
                        .filter_map(|d| parse_day(&d).ok())
                        .collect();
                    if let Some((day, _)) = repeat::legacy(&row, r)? {
                        completed.push(day);
                    }
                    completed.sort_unstable();
                    completed.dedup();
                }
                Ok(Some(Item {
                    content: Content {
                        title: t.title,
                        time,
                        location: t.location,
                        repeat: rule.map(|r| Series {
                            spec: r.spec(),
                            anchor: r.start,
                        }),
                        reminders: Alerts {
                            minutes: t.reminders,
                            alarm: t.remind_alarm,
                        },
                    },
                    done: rule.is_none() && t.status == TodoStatus::Done,
                    deleted: t.deleted_at.is_some(),
                    child: t.parent_id.is_some(),
                    completed,
                    change,
                }))
            }
            "special_day" => {
                let Some(d) = special_day_repo::get(c, &key.id)?
                    .filter(|d| !d.day.is_empty() && !d.name.is_empty())
                else {
                    return Ok(None);
                };
                let day = parse_day(&d.day)?;
                Ok(Some(Item {
                    content: Content {
                        title: d.name,
                        time: Time::Special { kind: d.kind, day },
                        location: String::new(),
                        repeat: (d.repeat == SpecialDayRepeat::Yearly).then(|| Series {
                            spec: TodoRepeat::Yearly.into(),
                            anchor: day,
                        }),
                        reminders: special_alerts(&d.reminders)?,
                    },
                    done: false,
                    deleted: d.deleted_at.is_some(),
                    child: false,
                    completed: vec![],
                    change,
                }))
            }
            _ => Err(invalid()),
        }
    }
    fn apply(
        &self,
        c: &Connection,
        key: &Key,
        source: &Content,
        fields: &[Field],
    ) -> CoreResult<()> {
        let has = |f| fields.contains(&f);
        let name = has(Field::Title).then(|| source.title.clone());
        match key.kind.as_str() {
            "todo" => {
                let rule = source
                    .repeat
                    .as_ref()
                    .map(|r| r.spec.clone())
                    .unwrap_or_else(|| TodoRepeat::None.into());
                let mut edit = todos::EditTodo {
                    title: name,
                    location: has(Field::Location).then(|| Some(source.location.clone())),
                    reminders: has(Field::Reminders)
                        .then(|| Some(source.reminders.minutes.clone())),
                    remind_alarm: has(Field::Reminders).then_some(source.reminders.alarm),
                    ..Default::default()
                };
                if has(Field::Time) {
                    edit.schedule = Some(Some(schedule(source.time)?));
                }
                if has(Field::Repeat) {
                    edit.repeat = Some(rule.repeat);
                    if rule.repeat != TodoRepeat::None {
                        edit.repeat_interval = Some(rule.interval);
                        edit.repeat_weekdays = Some(rule.weekdays);
                    }
                }
                let anchor = todo_repo::get(c, &key.id)?
                    .and_then(|t| repeat::Rule::of(&t))
                    .map(|r| r.start.to_string());
                todos::edit_tx(c, &key.id, &edit, anchor.as_deref(), Actor::System)?;
            }
            "special_day" => {
                let Time::Special { day, .. } = source.time else {
                    return Err(invalid());
                };
                let day = if has(Field::Time) && source.repeat.is_some() {
                    let d = special_day_repo::get(c, &key.id)?.ok_or_else(invalid)?;
                    super::days::preserve_year(parse_day(&d.day)?, day).ok_or_else(invalid)?
                } else {
                    day
                };
                let edit = days::EditSpecialDay {
                    name,
                    day: has(Field::Time).then(|| day.to_string()),
                    repeat: has(Field::Repeat).then_some(if source.repeat.is_some() {
                        SpecialDayRepeat::Yearly
                    } else {
                        SpecialDayRepeat::None
                    }),
                    reminders: has(Field::Reminders).then(|| special_reminders(&source.reminders)),
                    ..Default::default()
                };
                days::apply_calendar_edit(c, &key.id, &edit)?;
            }
            _ => return Err(invalid()),
        }
        Ok(())
    }
    fn trash(&self, c: &Connection, key: &Key) -> CoreResult<()> {
        set_deleted(c, key, true)
    }
    fn restore(&self, c: &Connection, key: &Key) -> CoreResult<()> {
        set_deleted(c, key, false)
    }
    fn create(&self, c: &Connection, content: &Content) -> CoreResult<Key> {
        let spec = content
            .repeat
            .as_ref()
            .map(|r| r.spec.clone())
            .unwrap_or_else(|| TodoRepeat::None.into());
        let input = todos::CreateTodoInput {
            title: content.title.clone(),
            location: content.location.clone(),
            schedule: schedule(content.time)?,
            kind: Some(if matches!(content.time, Time::Todo { .. }) {
                TodoKind::Todo
            } else {
                TodoKind::Event
            }),
            repeat: spec.repeat,
            repeat_interval: spec.interval,
            repeat_weekdays: spec.weekdays,
            reminders: Some(Some(content.reminders.minutes.clone())),
            remind_alarm: content.reminders.alarm,
            ..Default::default()
        };
        Ok(Key::todo(
            todos::insert(c, &input, Actor::System.into())?.id,
        ))
    }
}
