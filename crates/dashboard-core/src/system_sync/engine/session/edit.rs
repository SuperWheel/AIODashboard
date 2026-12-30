use super::*;
use dashboard_domain::{Schedule, ScheduleEnd, ScheduleStart, TodoRepeat};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventForm {
    pub title: String,
    pub location: String,
    pub all_day: bool,
    pub start_day: NaiveDate,
    pub start_time: Option<String>,
    pub end_day: NaiveDate,
    pub end_time: Option<String>,
    pub reminders: Vec<i64>,
    pub repeat: TodoRepeat,
    pub repeat_interval: u8,
    pub repeat_weekdays: Vec<u8>,
}

#[derive(Clone)]
pub(super) struct Editor {
    pub form: EventForm,
    pub rule_locked: bool,
    pub remind_locked: bool,
    first: NaiveDate,
}

impl Editor {
    pub(super) fn from_entry<T: TimeZone>(
        tz: &T,
        event: &SystemEntry,
        begin: i64,
    ) -> CoreResult<Self> {
        let mut instance = event.clone();
        let span = event
            .finish()
            .and_then(|end| end.checked_sub(event.begin))
            .ok_or_else(invalid)?;
        instance.begin = begin;
        instance.end = Some(begin.checked_add(span).ok_or_else(invalid)?);
        instance.duration = None;
        let first = DateTime::from_timestamp_millis(event.begin).ok_or_else(invalid)?;
        let first = if event.all_day {
            first.date_naive()
        } else {
            first.with_timezone(tz).date_naive()
        };
        let time = entry::decode_time(
            &instance,
            Time::AllDay {
                start: first,
                end: first,
            },
            |_| Some(tz.clone()),
            false,
        )?;
        let rule = parse_rrule(event, first, None);
        let rule_locked = rule.is_err() && event.original_id.is_none();
        let spec = rule
            .ok()
            .flatten()
            .map(|r| r.spec)
            .unwrap_or_else(|| TodoRepeat::None.into());
        let (start_day, start_time, end_day, end_time) = match time {
            Time::AllDay { start, end } => (start, None, end, None),
            Time::Timed { start, end } => {
                // 与日历列表一致：恰好在零点结束的那天不占格。
                let last = if end.time() == NaiveTime::MIN {
                    end.date().pred_opt().ok_or_else(invalid)?
                } else {
                    end.date()
                };
                (
                    start.date(),
                    Some(start.format("%H:%M").to_string()),
                    last,
                    Some(end.format("%H:%M").to_string()),
                )
            }
            _ => return Err(invalid()),
        };
        let mut reminders = vec![];
        let mut remind_locked = false;
        for r in event.reminders.iter().filter(|r| r.alert) {
            if let Some(minutes) = remind::alert_minutes(r, time, event.all_day) {
                reminders.push(minutes);
            } else {
                remind_locked = true;
            }
        }
        remind_locked |= reminders.len() > 5;
        reminders.sort_unstable();
        reminders.dedup();
        Ok(Self {
            form: EventForm {
                title: event.title.clone(),
                location: event.location.clone().unwrap_or_default(),
                all_day: event.all_day,
                start_day,
                start_time,
                end_day,
                end_time,
                reminders,
                repeat: spec.repeat,
                repeat_interval: spec.interval,
                repeat_weekdays: spec.weekdays,
            },
            rule_locked,
            remind_locked,
            first,
        })
    }
}

impl EventForm {
    pub(crate) fn schedule(&self) -> CoreResult<Schedule> {
        let end = if self.end_time.as_deref() == Some("00:00") {
            self.end_day.succ_opt().ok_or_else(invalid)?
        } else {
            self.end_day
        };
        Ok(Schedule {
            all_day: self.all_day,
            start: Some(ScheduleStart {
                day: Some(self.start_day.to_string()),
                time: self.start_time.clone(),
                period: None,
            }),
            end: Some(ScheduleEnd {
                day: Some(end.to_string()),
                time: self.end_time.clone(),
            }),
        })
    }

    pub(crate) fn set_schedule(&mut self, schedule: Schedule) -> CoreResult<()> {
        let start = schedule.start.ok_or_else(invalid)?;
        let end = schedule.end.ok_or_else(invalid)?;
        let day = |d: Option<String>| {
            d.and_then(|d| d.parse::<NaiveDate>().ok())
                .ok_or_else(invalid)
        };
        self.all_day = schedule.all_day;
        self.start_day = day(start.day)?;
        self.start_time = start.time;
        self.end_day = day(end.day)?;
        self.end_time = end.time;
        if self.end_time.as_deref() == Some("00:00") {
            self.end_day = self.end_day.pred_opt().ok_or_else(invalid)?;
        }
        Ok(())
    }

    fn diff(&self, other: &Self) -> Vec<Field> {
        let mut fields = vec![];
        if self.title != other.title {
            fields.push(Field::Title);
        }
        if self.location != other.location {
            fields.push(Field::Location);
        }
        if self.all_day != other.all_day
            || self.start_day != other.start_day
            || self.end_day != other.end_day
            || self.start_time != other.start_time
            || self.end_time != other.end_time
        {
            fields.push(Field::Time);
        }
        if self.repeat != other.repeat
            || self.repeat_interval != other.repeat_interval
            || self.repeat_weekdays != other.repeat_weekdays
        {
            fields.push(Field::Repeat);
        }
        if self.reminders != other.reminders {
            fields.push(Field::Reminders);
        }
        fields
    }

    fn move_days(&mut self, by: Duration) -> CoreResult<()> {
        self.start_day = self.start_day.checked_add_signed(by).ok_or_else(invalid)?;
        self.end_day = self.end_day.checked_add_signed(by).ok_or_else(invalid)?;
        Ok(())
    }

    /// 规则里写着周几或几号时，日期挪了规则也要跟着挪，否则起点会落在规则之外。
    fn keep_rule_on_start(
        &mut self,
        before: &Self,
        event: &SystemEntry,
        shift: Duration,
        fields: &mut Vec<Field>,
    ) -> CoreResult<()> {
        if self.repeat == TodoRepeat::None {
            return Ok(());
        }
        let moved = (self.start_day - before.start_day).num_days();
        let fixed = event
            .rrule
            .as_deref()
            .is_some_and(|r| r.to_ascii_uppercase().contains(";BY"));
        if !fields.contains(&Field::Repeat) {
            if moved == 0 || !fixed {
                return Ok(());
            }
            for d in &mut self.repeat_weekdays {
                *d = ((i64::from(*d) - 1 + moved).rem_euclid(7) + 1) as u8;
            }
            self.repeat_weekdays.sort_unstable();
            fields.push(Field::Repeat);
        }
        // 起点要落在规则里，按系列的第一次算，不是打开的那一次。
        let mut first = self.clone();
        first.move_days(shift)?;
        let spec = RepeatSpec {
            repeat: self.repeat,
            interval: self.repeat_interval,
            weekdays: self.repeat_weekdays.clone(),
        };
        let (spec, schedule) = crate::repeat::normalize(spec, first.schedule()?, false)?;
        let start = first.start_day;
        first.set_schedule(schedule)?;
        self.repeat_weekdays = spec.weekdays;
        if first.start_day != start {
            self.move_days(first.start_day - start)?;
            if !fields.contains(&Field::Time) {
                fields.push(Field::Time);
            }
        }
        Ok(())
    }

    fn content(&self, shift: Duration, fields: &[Field]) -> CoreResult<Content> {
        if self.title.trim().is_empty()
            || self.title.chars().count() > 500
            || !(1..=99).contains(&self.repeat_interval)
            || self.repeat_weekdays.iter().any(|d| !(1..=7).contains(d))
            || (fields.contains(&Field::Reminders) && self.reminders.len() > 5)
        {
            return Err(invalid());
        }
        let schedule = self.schedule()?;
        crate::schedule::validate(&schedule, false)?;
        let start = self
            .start_day
            .checked_add_signed(shift)
            .ok_or_else(invalid)?;
        let end = self.end_day.checked_add_signed(shift).ok_or_else(invalid)?;
        let time = if self.all_day {
            Time::AllDay { start, end }
        } else {
            let clock = |s: &Option<String>| {
                s.as_deref()
                    .and_then(|s| s.parse::<NaiveTime>().ok())
                    .ok_or_else(invalid)
            };
            let until = clock(&self.end_time)?;
            let end = if until == NaiveTime::MIN {
                end.succ_opt().ok_or_else(invalid)?
            } else {
                end
            };
            Time::Timed {
                start: start.and_time(clock(&self.start_time)?),
                end: end.and_time(until),
            }
        };
        // 未改规则时由 entry_update 原样保留，避免重编码复杂规则。
        let repeat =
            (fields.contains(&Field::Repeat) && self.repeat != TodoRepeat::None).then(|| Series {
                anchor: start,
                spec: RepeatSpec {
                    repeat: self.repeat,
                    interval: self.repeat_interval,
                    weekdays: self.repeat_weekdays.clone(),
                },
            });
        Ok(Content {
            title: self.title.clone(),
            location: self.location.clone(),
            time,
            repeat,
            reminders: Alerts {
                minutes: if fields.contains(&Field::Reminders) {
                    self.reminders.clone()
                } else {
                    vec![]
                },
                alarm: false,
            },
        })
    }
}

fn authorized(
    cal: &SystemCalendar,
    event: &SystemEntry,
    guests_confirmed: bool,
) -> CoreResult<Guard> {
    let action =
        ConfirmedEdit::by_user(&seen_guard(cal, event)?, guests_confirmed).ok_or_else(stale)?;
    let g = action.shown().clone();
    if event.marker.is_some() || !allowed(action, &g, (cal, event)) {
        return Err(stale());
    }
    Ok(g)
}

fn blocked(reason: &str) -> Value {
    json!({"saved":false,"reason":reason})
}

pub(super) fn save<T: TimeZone>(
    e: &Engine<T>,
    seen: &Seen,
    scope: &str,
    form: EventForm,
    guests_confirmed: bool,
) -> CoreResult<Value> {
    if seen.cal.dingtalk {
        return Ok(blocked("calendar_dingtalk"));
    }
    let permissions = e.phone.permissions()?;
    if permissions.access != Access::Granted {
        return Ok(blocked("calendar_permission"));
    }
    let cal = verify(e, seen)?;
    if cal.dingtalk {
        return Ok(blocked("calendar_dingtalk"));
    }
    let event = &seen.event;
    let repeating = event.rrule.is_some() || event.rdate.is_some();
    let once = match scope {
        "series" => false,
        "once" => repeating,
        _ => return Err(invalid()),
    };
    if repeating {
        e.verify_instance(event, seen.begin).map_err(|_| stale())?;
    }
    let before = &seen.editor;
    let mut form = form;
    let mut fields = form.diff(&before.form);
    if fields.is_empty() {
        return Ok(json!({"saved":true,"changed":[]}));
    }
    if !cal.writable || event.marker.is_some() {
        return Ok(blocked("calendar_readonly"));
    }
    if event.has_guests && !guests_confirmed {
        return Ok(blocked("calendar_guests"));
    }
    if (once || event.original_id.is_some()) && fields.contains(&Field::Repeat) {
        return Err(invalid());
    }
    if !once
        && before.rule_locked
        && (fields.contains(&Field::Time) || fields.contains(&Field::Repeat))
    {
        return Err(CoreError::Validation("rule_locked".into()));
    }
    let reminders = fields.contains(&Field::Reminders);
    if before.remind_locked && reminders {
        return Err(CoreError::Validation("remind_locked".into()));
    }
    let shift = if once {
        Duration::zero()
    } else {
        before.first - before.form.start_day
    };
    if !once {
        form.keep_rule_on_start(&before.form, event, shift, &mut fields)?;
    }
    let content = form.content(shift, &fields)?;
    let mut plan = e.plan(&content)?;
    // 规则也要重写时，周几是按手机时区算的，时区跟着用手机的。
    let keeps_rule = repeating && !once && !fields.contains(&Field::Repeat);
    if keeps_rule && !event.all_day && !form.all_day {
        plan.entry.timezone.clone_from(&event.timezone);
    }
    let merged = Merge {
        to_system: fields,
        to_aio: vec![],
        new_base: content,
        notes: vec![],
        conflicts: vec![],
    };
    if !write_granted(e.phone)? {
        return Ok(blocked("calendar_permission"));
    }
    let _round = e.lock()?;
    // 等待系统授权期间，用户或同步任务可能已经修改了日程。
    let cal = verify(e, seen)?;
    if cal.dingtalk {
        return Ok(blocked("calendar_dingtalk"));
    }
    if !cal.writable {
        return Ok(blocked("calendar_readonly"));
    }
    let mut guard = authorized(&cal, event, guests_confirmed)?;
    let mut current = event.clone();
    if once {
        let id = e.phone.occurrence(&guard, seen.begin)?;
        current = e.one(&cal, &id)?;
        let exception = current.original_id.as_ref() == Some(&event.event_id)
            && current.original_begin == Some(seen.begin);
        // 没有同步编号时，手机会把这一次拆成独立日程，此时还没应用用户的修改。
        let standalone = current.original_id.is_none()
            && current.original_begin.is_none()
            && current.marker.is_none()
            && current.begin == seen.begin
            && current.title == event.title;
        if (!exception && !standalone) || current.rrule.is_some() || current.rdate.is_some() {
            return Err(stale());
        }
        if current.has_guests && !guests_confirmed {
            return Ok(blocked("calendar_guests"));
        }
        if reminders && Editor::from_entry(&e.tz, &current, current.begin)?.remind_locked {
            return Err(CoreError::Validation("remind_locked".into()));
        }
        guard = authorized(&cal, &current, guests_confirmed)?;
    }
    let id = current.event_id.clone();
    let original_reminders = reminders.then(|| current.reminders.clone());
    // 系统条目与提醒分两步写，第一步成功后即留痕，后续读回失败也不漏记。
    let audit = || audited(e.db, e.now, Actor::User, "calendar.edit_original", None);
    let update = entry_update(&current, &plan, &merged).map_err(|_| invalid())?;
    if let Some(w) = &update {
        changed(e.phone.update(&guard, w)?)?;
        audit();
        current = e.one(&cal, &id)?;
    }
    if let Some(original_reminders) = original_reminders {
        if current.reminders != original_reminders {
            return Err(stale());
        }
        let alerts: Vec<_> = original_reminders.into_iter().filter(|r| r.alert).collect();
        let ids: Vec<_> = alerts.iter().map(|r| r.id.clone()).collect();
        let delta = reminder_delta(&alerts, &ids, &plan.minutes);
        if !delta.remove.is_empty() || !delta.add.is_empty() {
            let guard = authorized(&cal, &current, guests_confirmed)?;
            changed(e.phone.set_reminders(&guard, &delta.add, &delta.remove)?)?;
            if update.is_none() {
                audit();
            }
            current = e.one(&cal, &id)?;
        }
    }
    let mut actual = Editor::from_entry(&e.tz, &current, current.begin)?.form;
    actual.move_days(-shift)?;
    let changed: Vec<_> = form
        .diff(&actual)
        .into_iter()
        .filter(|f| !once || *f != Field::Repeat)
        .map(|f| match f {
            Field::Title => "title",
            Field::Location => "location",
            Field::Time => "time",
            Field::Repeat => "repeat",
            Field::Reminders => "reminders",
        })
        .collect();
    Ok(json!({"saved":true,"changed":changed}))
}
