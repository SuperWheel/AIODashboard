use super::*;
use crate::{
    connectors,
    logical_day::parse_day,
    special_day_service as service,
    system_sync::days::{birthday_book, classify, date_of, fixed_id, normalized},
};
use chrono::Datelike;
use dashboard_domain::{SpecialDay, SpecialDayRepeat, TodoRepeat};
use dashboard_storage::special_day_repo as repo;
use serde_json::{json, Value};

const DAYS: &str = "connector.calendar.days";
pub(super) fn days_enabled(c: &Connection) -> CoreResult<bool> {
    Ok(settings_repo::get(c, DAYS)?.as_deref() == Some("true"))
}
pub fn sync_enabled(c: &Connection) -> CoreResult<bool> {
    Ok(enabled(c)? || days_enabled(c)?)
}
pub(super) fn imported_day(l: &Record) -> bool {
    l.origin == "system" && l.key.kind == "special_day"
}
pub(crate) fn day_source(c: &Connection, id: &str) -> CoreResult<Option<bool>> {
    let key = Key {
        kind: "special_day".into(),
        id: id.into(),
    };
    db::by_item(c, &key)?
        .filter(imported_day)
        .map(|l| base(&l).map(|b| b.readonly))
        .transpose()
}

#[derive(Serialize)]
struct FoundDay {
    key: String,
    calendar: SystemCalendar,
    event: SystemEntry,
    kind: SpecialDayKind,
    day: NaiveDate,
    id: String,
    existing: Option<SpecialDay>,
}

pub(super) struct DayPreview {
    rows: Vec<FoundDay>,
}
impl DayPreview {
    pub(super) fn items(&self) -> Vec<Value> {
        self.rows
            .iter()
            .map(|r| {
                json!({
                    "key":r.key,"name":r.event.title.trim(),"kind":r.kind,"day":r.day,
                    "calendar_name":r.calendar.name,"readonly":!r.calendar.writable,
                    "matches":r.existing.as_ref().map(|d|&d.name)
                })
            })
            .collect()
    }
}

fn signature(name: &str, date: NaiveDate) -> (String, u32, u32) {
    (normalized(name), date.month(), date.day())
}

impl<T: TimeZone> Engine<'_, T> {
    fn scan_days(&self, manual: bool) -> CoreResult<DayPreview> {
        let calendars = self.calendars(true)?;
        let mut books = connectors::selected_calendars(self.db, &calendars)?;
        for c in calendars {
            if c.visible && birthday_book(&c) && !books.iter().any(|v| v.id == c.id) {
                books.push(c);
            }
        }
        books.sort_by(|a, b| a.id.cmp(&b.id));
        let existing = repo::list(self.db, false)?;
        let mut by_name = BTreeMap::new();
        for d in existing {
            let Ok(day) = parse_day(&d.day) else {
                continue;
            };
            by_name.entry(signature(&d.name, day)).or_insert(d);
        }
        let mut seen = BTreeSet::new();
        let mut ids = BTreeSet::new();
        let mut rows = vec![];
        for calendar in books {
            let cal_key = calendar_key(&calendar)?;
            let mut events = self
                .phone
                .days(&calendar.id, birthday_book(&calendar))
                .map_err(read_failure)?;
            events.sort_by(|a, b| a.event_id.cmp(&b.event_id));
            for event in events {
                if event.calendar_id != calendar.id || event.event_id.is_empty() {
                    return Err(unavailable());
                }
                let Some(kind) = classify(&event, &calendar) else {
                    continue;
                };
                if db::by_event(self.db, &calendar.id, &event.event_id)?.is_some()
                    || db::day_skipped(self.db, &cal_key, &event.event_id)?
                {
                    continue;
                }
                let day = date_of(&event).ok_or_else(invalid)?;
                let sig = signature(&event.title, day);
                let fixed = fixed_id(&cal_key, &event.title, day);
                let existing = repo::get(self.db, &fixed)?.or_else(|| by_name.get(&sig).cloned());
                if existing.as_ref().is_some_and(|d| {
                    d.deleted_at.is_some() && !manual || d.name.is_empty() || d.day.is_empty()
                }) {
                    continue;
                }
                let id = existing.as_ref().map_or(fixed, |d| d.id.clone());
                let key = Key {
                    kind: "special_day".into(),
                    id: id.clone(),
                };
                if db::by_item(self.db, &key)?.is_some()
                    || !seen.insert(sig)
                    || !ids.insert(id.clone())
                {
                    continue;
                }
                rows.push(FoundDay {
                    key: format!("{}:{}", calendar.id, event.event_id),
                    calendar: calendar.clone(),
                    event,
                    kind,
                    day,
                    id,
                    existing,
                });
            }
        }
        Ok(DayPreview { rows })
    }
    pub(super) fn preview_days(&self) -> CoreResult<DayPreview> {
        let _round = self.lock()?;
        self.scan_days(true)
    }
    fn link_day(&self, tx: &Connection, r: FoundDay) -> CoreResult<()> {
        let key = Key {
            kind: "special_day".into(),
            id: r.id,
        };
        if repo::get(tx, &key.id)? != r.existing
            || db::by_item(tx, &key)?.is_some()
            || db::by_event(tx, &r.calendar.id, &r.event.event_id)?.is_some()
        {
            return Err(CoreError::Conflict("preview_changed".into()));
        }
        if let Some(existing) = r.existing {
            if existing.deleted_at.is_some() {
                self.items.restore(tx, &key)?;
            }
        } else {
            let input = service::CreateSpecialDayInput {
                kind: r.kind,
                name: r.event.title.trim().into(),
                day: r.day.to_string(),
                repeat: Some(SpecialDayRepeat::Yearly),
                notes: String::new(),
                color: None,
                reminders: vec![],
            };
            service::insert_with_id(tx, &key.id, &input, Actor::System.into())?;
        }
        let source = self.items.get(tx, &key)?.ok_or_else(invalid)?.content;
        let mut logical = source.clone();
        let Time::Special { kind, .. } = source.time else {
            return Err(invalid());
        };
        logical.time = Time::Special { kind, day: r.day };
        logical.repeat = Some(Series {
            spec: TodoRepeat::Yearly.into(),
            anchor: r.day,
        });
        logical.reminders = Alerts {
            minutes: vec![],
            alarm: false,
        };
        let mut b = Base::new(&source, &logical, &r.event, self.zone);
        b.readonly = !r.calendar.writable;
        let mut link = self.new_link(&r.calendar, &key, "system")?;
        link.event_id = Some(r.event.event_id);
        link.state = "linked".into();
        link.baseline = Some(encode(&b)?);
        link.note = if b.readonly {
            Some("calendar_readonly".into())
        } else if r
            .event
            .location
            .as_ref()
            .is_some_and(|s| s.contains(['\n', '\r']))
        {
            Some("multiline_location".into())
        } else {
            None
        };
        db::insert(tx, &link)?;
        // 新建或恢复可能在同一事务登记了写出任务。此后只按原日程关联比对。
        db::discard_job(tx, &key)?;
        self.log("calendar.day_import", &key);
        Ok(())
    }
    pub(super) fn confirm_days(&self, preview: DayPreview, skip: &[String]) -> CoreResult<()> {
        let _round = self.lock()?;
        let current = self.scan_days(true)?;
        if hash(&current.rows)? != hash(&preview.rows)?
            || skip
                .iter()
                .any(|k| !current.rows.iter().any(|r| &r.key == k))
        {
            return Err(CoreError::Conflict("preview_changed".into()));
        }
        with_tx(self.db, |tx| -> CoreResult<()> {
            for r in current.rows {
                if skip.contains(&r.key) {
                    db::skip_day(tx, &calendar_key(&r.calendar)?, &r.event.event_id, self.now)?;
                    audited(tx, self.now, Actor::User, "calendar.day_skip", None);
                } else {
                    self.link_day(tx, r)?;
                }
            }
            settings_repo::set(tx, DAYS, "true")?;
            audited(tx, self.now, Actor::User, "calendar.days_enable", None);
            Ok(())
        })
    }
    pub(super) fn auto_days(&self) -> CoreResult<()> {
        let preview = self.scan_days(false)?;
        if preview.rows.is_empty() {
            return Ok(());
        }
        with_tx(self.db, |tx| -> CoreResult<()> {
            for r in preview.rows {
                self.link_day(tx, r)?;
            }
            Ok(())
        })
    }
    pub(super) fn disable_days(&self, mode: &str) -> CoreResult<()> {
        if !matches!(mode, "keep" | "remove") {
            return Err(invalid());
        }
        let _round = self.lock()?;
        if mode == "keep" && !days_enabled(self.db)? {
            return Ok(());
        }
        with_tx(self.db, |tx| -> CoreResult<()> {
            let mut excluded = self.excluded()?;
            for l in db::all(tx)?.into_iter().filter(imported_day) {
                self.unlink(&l)?;
                if mode == "remove" {
                    self.items.trash(tx, &l.key)?;
                } else {
                    excluded.insert(l.key);
                }
            }
            settings_repo::set(tx, EXCLUDED, &encode(&excluded)?)?;
            settings_repo::set(tx, DAYS, "false")?;
            audited(tx, self.now, Actor::User, "calendar.days_disable", None);
            Ok(())
        })
    }
    pub(super) fn skip_original(&self, l: &Record) -> CoreResult<()> {
        if imported_day(l) {
            db::skip_day(
                self.db,
                &l.calendar_key,
                l.event_id.as_deref().ok_or_else(invalid)?,
                self.now,
            )?;
            self.log("calendar.day_skip", &l.key);
        }
        self.unlink(l)
    }
}
