use super::*;
use crate::{connectors::Access, log_activity, CoreError, CoreResult};
use chrono::{DateTime, Duration, TimeZone, Utc};
use dashboard_domain::{new_id, Actor};
use dashboard_storage::{
    settings_repo,
    system_link_repo::{self as db, Job, Record},
    with_tx,
};
pub use db::Key;
use rusqlite::Connection;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Mutex, MutexGuard},
};

mod execute;
mod original;
mod reconcile;
mod reminders;
mod setup;
pub use original::*;
pub use reconcile::*;
pub use setup::*;

#[derive(Clone, Serialize, PartialEq, Eq)]
pub struct Item {
    pub content: Content,
    pub done: bool,
    pub deleted: bool,
    pub completed: Vec<NaiveDate>,
    pub child: bool,
    pub change: Change,
}

/// 写操作复用调用方事务，提交后由接入层刷新快照。
pub trait Items {
    fn candidates(&self, c: &Connection) -> CoreResult<Vec<Key>>;
    fn get(&self, c: &Connection, key: &Key) -> CoreResult<Option<Item>>;
    fn apply(
        &self,
        c: &Connection,
        key: &Key,
        source: &Content,
        fields: &[Field],
    ) -> CoreResult<()>;
    fn trash(&self, c: &Connection, key: &Key) -> CoreResult<()>;
    fn restore(&self, c: &Connection, key: &Key) -> CoreResult<()>;
    fn create(&self, c: &Connection, content: &Content) -> CoreResult<Key>;
}

pub struct Engine<'a, T: TimeZone> {
    pub db: &'a Connection,
    pub items: &'a dyn Items,
    pub phone: &'a dyn SystemCalendarWriter,
    pub now: DateTime<Utc>,
    pub zone: &'a str,
    pub tz: T,
    pub resolve: fn(&str) -> Option<T>,
}

const APPROVED: &str = "connector.calendar.claims";
const TARGET: &str = "connector.calendar.export";
const EXCLUDED: &str = "connector.calendar.excluded";
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Serialize, Deserialize)]
struct Child {
    id: String,
    managed: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize)]
struct PendingAlerts {
    event_id: String,
    before: Vec<String>,
    add: Vec<i64>,
    remove: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Base {
    pending: Option<PendingAlerts>,
    // 本机保存的是系列锚点，系统保存的是首次未完成的那次。
    source: Content,
    logical: Content,
    actual: SystemEntry,
    managed: Vec<String>,
    done: bool,
    completed: Vec<NaiveDate>,
    exceptions: BTreeMap<i64, Child>,
    zone: String,
    readonly: bool,
}
impl Base {
    fn new(source: &Content, logical: &Content, e: &SystemEntry, zone: &str) -> Self {
        Self {
            pending: None,
            source: source.clone(),
            logical: logical.clone(),
            actual: e.clone(),
            managed: vec![],
            done: false,
            completed: vec![],
            exceptions: BTreeMap::new(),
            zone: zone.into(),
            readonly: false,
        }
    }
}
fn invalid() -> CoreError {
    CoreError::Validation("calendar_invalid".into())
}
fn identity() -> CoreError {
    CoreError::Conflict("identity".into())
}
fn unavailable() -> CoreError {
    CoreError::Unavailable("calendar_unavailable".into())
}
fn encode(v: &impl Serialize) -> CoreResult<String> {
    serde_json::to_string(v).map_err(|_| invalid())
}
fn decode<T: DeserializeOwned>(s: &str) -> CoreResult<T> {
    serde_json::from_str(s).map_err(|_| invalid())
}
fn hash(v: &impl Serialize) -> CoreResult<String> {
    Ok(format!("{:x}", Sha256::digest(encode(v)?.as_bytes())))
}
fn calendar_key(c: &SystemCalendar) -> CoreResult<String> {
    hash(&(&c.account_type, &c.account_name, &c.name))
}
fn belongs(l: &Record, target: &SystemCalendar) -> CoreResult<bool> {
    Ok(l.origin == "system"
        || (l.calendar_id == target.id && l.calendar_key == calendar_key(target)?))
}
fn base(l: &Record) -> CoreResult<Base> {
    decode(l.baseline.as_deref().ok_or_else(invalid)?)
}
fn guard(c: &SystemCalendar, id: &str, proof: Proof) -> Guard {
    Guard {
        event_id: id.into(),
        calendar_id: c.id.clone(),
        account_type: c.account_type.clone(),
        account_name: c.account_name.clone(),
        calendar_name: c.name.clone(),
        proof,
    }
}
fn marker(l: &Record) -> String {
    format!("aiolist://system/{}?item={}", l.id, l.key.id)
}
fn changed(n: usize) -> CoreResult<()> {
    if n == 0 {
        Err(identity())
    } else {
        Ok(())
    }
}
fn note_code(note: &Note) -> &'static str {
    match note {
        Note::UnsupportedRule => "unsupported_rule",
        Note::MultilineLocation => "multiline_location",
        Note::LongTitle => "long_title",
        Note::FebruaryGap => "february_gap",
    }
}
fn code(e: &CoreError) -> &'static str {
    match e {
        CoreError::PermissionDenied(s) if s == "calendar_readonly" => "calendar_readonly",
        CoreError::PermissionDenied(_) => "calendar_permission",
        CoreError::Storage(_) => "storage",
        CoreError::Conflict(s) if s == "calendar_guests" => "calendar_guests",
        CoreError::Conflict(_) => "identity",
        CoreError::Validation(_) => "invalid",
        _ => "calendar_unavailable",
    }
}
fn audited(
    c: &Connection,
    now: DateTime<Utc>,
    actor: Actor,
    action: &'static str,
    key: Option<&Key>,
) {
    log_activity(
        c,
        now,
        actor,
        action,
        key.map_or("system_calendar", |k| &k.kind),
        key.map(|k| k.id.as_str()),
        &serde_json::json!({}),
    )
}

pub fn enabled(c: &Connection) -> CoreResult<bool> {
    Ok(settings_repo::get(c, TARGET)?.is_some_and(|s| s != "null"))
}

pub fn register(c: &Connection, key: &Key, now: DateTime<Utc>) -> CoreResult<()> {
    if enabled(c)? {
        db::enqueue(c, key)?;
        audited(c, now, Actor::System, "calendar.enqueue", Some(key));
    }
    Ok(())
}

impl<T: TimeZone> Engine<'_, T> {
    fn lock(&self) -> CoreResult<MutexGuard<'static, ()>> {
        if !self.db.is_autocommit() {
            return Err(invalid());
        }
        Ok(LOCK.lock().unwrap_or_else(|e| e.into_inner()))
    }
    fn target(&self) -> CoreResult<Option<SystemCalendar>> {
        decode(&settings_repo::get(self.db, TARGET)?.unwrap_or_else(|| "null".into()))
    }
    fn excluded(&self) -> CoreResult<BTreeSet<Key>> {
        decode(&settings_repo::get(self.db, EXCLUDED)?.unwrap_or_else(|| "[]".into()))
    }
    fn log(&self, action: &'static str, key: &Key) {
        audited(self.db, self.now, Actor::System, action, Some(key))
    }
    fn calendars(&self, write: bool) -> CoreResult<Vec<SystemCalendar>> {
        let p = self.phone.permissions()?;
        if p.access != Access::Granted || write && p.write != Access::Granted {
            return Err(CoreError::PermissionDenied("calendar_permission".into()));
        }
        self.phone.calendars()
    }
    fn calendar(&self, l: &Record, write: bool) -> CoreResult<SystemCalendar> {
        for c in self.calendars(write)? {
            if c.id == l.calendar_id && calendar_key(&c)? == l.calendar_key {
                return Ok(c);
            }
        }
        Err(unavailable())
    }
    fn read(
        &self,
        c: &SystemCalendar,
        ids: &[String],
        allow_empty: bool,
    ) -> CoreResult<Vec<SystemEntry>> {
        let batch = self.phone.entries(c, ids)?;
        if !batch.calendar || (!allow_empty && batch.live_count == 0) {
            return Err(unavailable());
        }
        let mut seen = BTreeSet::new();
        if batch.entries.iter().any(|e| {
            e.calendar_id != c.id || !ids.contains(&e.event_id) || !seen.insert(&e.event_id)
        }) {
            return Err(identity());
        }
        Ok(batch.entries)
    }
    fn one(&self, c: &SystemCalendar, id: &str) -> CoreResult<SystemEntry> {
        self.read(c, &[id.into()], false)?
            .pop()
            .filter(|e| !e.deleted && !e.cancelled)
            .ok_or_else(identity)
    }
    fn new_link(&self, c: &SystemCalendar, k: &Key, origin: &str) -> CoreResult<Record> {
        Ok(Record {
            id: new_id("scl"),
            key: k.clone(),
            calendar_id: c.id.clone(),
            calendar_key: calendar_key(c)?,
            origin: origin.into(),
            state: "creating".into(),
            event_id: None,
            baseline: None,
            recent: None,
            note: None,
            updated_at: self.now,
        })
    }
    fn state(&self, l: &Record, state: &str, note: Option<&str>) -> CoreResult<()> {
        if l.state != state || l.note.as_deref() != note {
            db::set_state(self.db, &l.id, state, note, self.now)?;
            self.log("calendar.state", &l.key);
        }
        Ok(())
    }
    fn unlink(&self, l: &Record) -> CoreResult<()> {
        db::unlink(self.db, &l.id)?;
        self.log("calendar.unlink", &l.key);
        Ok(())
    }
    fn persist(&self, l: &mut Record, b: &Base) -> CoreResult<()> {
        l.baseline = Some(encode(b)?);
        l.updated_at = self.now;
        db::save(self.db, l)?;
        self.log("calendar.baseline", &l.key);
        Ok(())
    }
    fn today(&self) -> NaiveDate {
        crate::context_service::local_today_range(self.now)
            .0
            .with_timezone(&chrono::Local)
            .date_naive()
    }
    fn prepare(&self, i: &Item) -> Result<Content, Skip> {
        let mut days = i.completed.clone();
        if let (true, Time::Todo { day: Some(day), .. }) = (i.done, i.content.time) {
            days.push(day);
        }
        next_start(&i.content, self.today(), &days)
    }
    fn plan(&self, c: &Content) -> CoreResult<WritePlan> {
        to_write(c, self.zone, &self.tz).map_err(|_| invalid())
    }
}
