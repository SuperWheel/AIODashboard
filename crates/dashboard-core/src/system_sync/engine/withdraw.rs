use super::*;
use serde_json::{json, Value};

pub(super) fn legacy(l: &Record) -> bool {
    l.origin == "aiolist"
        && l.key.kind == "todo"
        && base(l).is_ok_and(|b| matches!(b.source.time, Time::Todo { .. }))
}

pub(super) struct Withdrawal {
    key: Key,
    link: Option<Record>,
    calendar_key: String,
    event: SystemEntry,
}

impl Withdrawal {
    fn blocked(&self, cal: &SystemCalendar) -> CoreResult<Option<&'static str>> {
        let e = &self.event;
        let identity_ok = cal.id == e.calendar_id
            && self.calendar_key == calendar_key(cal)?
            && e.original_id.is_none()
            && e.original_begin.is_none()
            && e.marker.as_deref().and_then(queue::item) == Some(self.key.id.as_str())
            && self
                .link
                .as_ref()
                .is_none_or(|l| base(l).is_ok_and(|b| matches_link(l, &b, e)));
        Ok(if cal.dingtalk {
            Some("calendar_dingtalk")
        } else if !identity_ok {
            Some("identity")
        } else if e.has_guests {
            Some("calendar_guests")
        } else if !cal.writable {
            Some("calendar_readonly")
        } else {
            None
        })
    }
}

impl<T: TimeZone> Engine<'_, T> {
    pub(super) fn request_calendar(&self) -> CoreResult<Access> {
        let mut p = self.phone.permissions().map_err(read_failure)?;
        if p.access != Access::Granted || p.write != Access::Granted {
            p = self.phone.request_access(true).map_err(read_failure)?;
        }
        Ok(if p.access == Access::Granted {
            p.write
        } else {
            p.access
        })
    }
    fn withdraw_access(&self) -> CoreResult<()> {
        if self.request_calendar()? != Access::Granted {
            return Err(CoreError::PermissionDenied("calendar_permission".into()));
        }
        Ok(())
    }
    pub(super) fn withdraw_preview(&self) -> CoreResult<(Value, Vec<Withdrawal>)> {
        self.withdraw_access()?;
        let _round = self.lock()?;
        let calendars = self.calendars(true)?;
        let mut rows = vec![];
        let mut items = vec![];
        let mut kept = vec![];
        let mut add = |row: Withdrawal, cal: Option<&SystemCalendar>| -> CoreResult<()> {
            let Some(cal) = cal else {
                kept.push(json!({"title":row.event.title,"reason":"identity"}));
                return Ok(());
            };
            if let Some(reason) = row.blocked(cal)? {
                kept.push(json!({"title":row.event.title,"reason":reason}));
            } else {
                let b = DateTime::from_timestamp_millis(row.event.begin).ok_or_else(invalid)?;
                let start = if row.event.all_day {
                    b.naive_utc()
                } else {
                    b.with_timezone(&self.tz).naive_local()
                };
                items.push(json!({
                    "id":row.key.id, "title":row.event.title, "calendar_name":cal.name,
                    "day":start.date(), "time":(!row.event.all_day).then(||start.format("%H:%M").to_string()),
                    "repeat":row.event.rrule.is_some()
                }));
                rows.push(row);
            }
            Ok(())
        };
        for l in db::all(self.db)?.into_iter().filter(legacy) {
            if self
                .items
                .get(self.db, &l.key)?
                .is_some_and(|i| !matches!(i.content.time, Time::Todo { .. }))
            {
                continue;
            }
            let mut event = base(&l)?.actual;
            let cal = calendars.iter().find(|c| {
                c.id == l.calendar_id
                    && (c.dingtalk || calendar_key(c).is_ok_and(|key| key == l.calendar_key))
            });
            if let (Some(cal), Some(id)) = (cal.filter(|c| !c.dingtalk), &l.event_id) {
                let Some(current) = self
                    .read(cal, std::slice::from_ref(id), true)?
                    .pop()
                    .filter(|e| !e.deleted && !e.cancelled)
                else {
                    continue;
                };
                event = current;
            }
            add(
                Withdrawal {
                    key: l.key.clone(),
                    calendar_key: l.calendar_key.clone(),
                    event,
                    link: Some(l),
                },
                cal,
            )?;
        }
        for cal in calendars.iter().filter(|c| c.writable || c.dingtalk) {
            for event in self.phone.marked(&cal.id).map_err(read_failure)? {
                if event.deleted
                    || event.cancelled
                    || event.original_id.is_some()
                    || db::by_event(self.db, &cal.id, &event.event_id)?.is_some()
                {
                    continue;
                }
                let Some(id) = event.marker.as_deref().and_then(queue::item) else {
                    continue;
                };
                let key = Key::todo(id);
                if db::by_item(self.db, &key)?.is_none()
                    && self
                        .items
                        .get(self.db, &key)?
                        .is_some_and(|i| !i.deleted && matches!(i.content.time, Time::Todo { .. }))
                {
                    add(
                        Withdrawal {
                            key,
                            calendar_key: calendar_key(cal)?,
                            event,
                            link: None,
                        },
                        Some(cal),
                    )?;
                }
            }
        }
        Ok((json!({"token":null,"items":items,"kept":kept}), rows))
    }

    fn withdraw_one(&self, mut row: Withdrawal) -> CoreResult<()> {
        let cal = self
            .calendars(true)?
            .into_iter()
            .find(|c| c.id == row.event.calendar_id)
            .ok_or_else(identity)?;
        let fresh = self.one(&cal, &row.event.event_id)?;
        if fresh.marker != row.event.marker
            || db::by_item(self.db, &row.key)? != row.link
            || db::by_event(self.db, &cal.id, &fresh.event_id)? != row.link
            || self.items.get(self.db, &row.key)?.is_none_or(|i| {
                !matches!(i.content.time, Time::Todo { .. }) || i.deleted && row.link.is_none()
            })
        {
            return Err(identity());
        }
        row.event = fresh;
        if row.blocked(&cal)?.is_some() {
            return Err(identity());
        }
        if let Some(link) = &row.link {
            self.clear_exceptions(&cal, &base(link)?, &row.key)?;
        }
        self.delete_marked(
            &cal,
            &row.event.event_id,
            row.event.marker.as_deref().ok_or_else(identity)?,
            &row.key,
        )?;
        if let Some(link) = row.link {
            self.unlink(&link)?;
        }
        audited(
            self.db,
            self.now,
            Actor::User,
            "calendar.withdraw",
            Some(&row.key),
        );
        Ok(())
    }
    pub(super) fn withdraw(&self, rows: Vec<Withdrawal>) -> CoreResult<(usize, usize)> {
        self.withdraw_access()?;
        let _round = self.lock()?;
        let count = rows.len();
        let removed = rows
            .into_iter()
            .map(|r| self.withdraw_one(r))
            .filter(Result::is_ok)
            .count();
        Ok((removed, count - removed))
    }
}
