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

mod owners;
pub(crate) use owners::coordinated;
mod session;
pub use session::*;
mod days;
pub(crate) use days::day_source;
pub use days::sync_enabled;
use days::{days_enabled, imported_day};
mod withdraw;
use withdraw::legacy;
mod execute;
mod original;
mod reconcile;
mod reminders;
mod setup;
pub use original::*;
pub use reconcile::*;
pub use reminders::verified_reminders;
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
    calendar_identity(&c.account_type, &c.account_name, &c.name)
}
pub(crate) fn calendar_identity(
    account_type: &str,
    account_name: &str,
    name: &str,
) -> CoreResult<String> {
    hash(&(account_type, account_name, name))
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
        guests_confirmed: false,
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
fn ended(b: &Base) -> Option<DateTime<Utc>> {
    if b.actual.rrule.is_some() {
        return None;
    }
    b.actual.finish().and_then(DateTime::from_timestamp_millis)
}
fn expired(b: &Base, now: DateTime<Utc>) -> bool {
    ended(b).is_some_and(|end| now - end > Duration::days(30))
}

fn read_failure(e: CoreError) -> CoreError {
    match e {
        CoreError::PermissionDenied(_) => e,
        _ => unavailable(),
    }
}

// Android 会把单条写入异常和查询异常都映射为 calendar_unavailable。
// 写入失败只影响当前条目；下一条仍需先重新核对权限与日历。
fn write_failure(e: CoreError) -> CoreError {
    match e {
        CoreError::Unavailable(_) => CoreError::Unavailable("calendar_write_failed".into()),
        _ => e,
    }
}

fn stops_batch(err: &CoreError) -> bool {
    matches!(err, CoreError::Unavailable(s) if s == "calendar_unavailable")
        || matches!(err, CoreError::PermissionDenied(s) if !matches!(s.as_str(), "calendar_readonly" | "calendar_dingtalk" | "calendar_guests"))
}

fn matches_link(l: &Record, b: &Base, e: &SystemEntry) -> bool {
    l.event_id.as_ref() == Some(&e.event_id)
        && e.event_id == b.actual.event_id
        && l.calendar_id == e.calendar_id
        && e.original_id.is_none()
        && e.marker == b.actual.marker
        && (l.origin == "system" || e.marker.is_some())
}

fn code(e: &CoreError) -> &'static str {
    match e {
        CoreError::PermissionDenied(s)
            if matches!(s.as_str(), "calendar_readonly" | "calendar_dingtalk") =>
        {
            "calendar_readonly"
        }

        CoreError::Storage(_) => "storage",
        CoreError::Conflict(s) | CoreError::PermissionDenied(s) if s == "calendar_guests" => {
            "calendar_guests"
        }
        CoreError::PermissionDenied(_) => "calendar_permission",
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

#[derive(Debug, PartialEq, Eq)]
pub enum JobOutcome {
    Finished,
    Pending(Creation),
    Failed(&'static str),
}

/// 清空本机日历关联、队列、冲突和连接器设置。不访问系统日历。
pub fn clear_local(c: &Connection) -> CoreResult<()> {
    if !c.is_autocommit() {
        return Err(invalid());
    }
    {
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        with_tx(c, |tx| -> CoreResult<()> {
            db::clear(tx)?;
            audited(tx, Utc::now(), Actor::User, "calendar.clear_local", None);
            Ok(())
        })?;
    }
    crate::snapshot::refresh(c);
    Ok(())
}

fn saved_target(c: &Connection) -> CoreResult<Option<SystemCalendar>> {
    let target: Option<SystemCalendar> =
        decode(&settings_repo::get(c, TARGET)?.unwrap_or_else(|| "null".into()))?;
    Ok(target.map(SystemCalendar::normalized))
}

fn dingtalk_target(calendars: &[SystemCalendar], fixed: Option<&SystemCalendar>) -> bool {
    match fixed {
        Some(t) => t.dingtalk || calendars.iter().any(|c| c.id == t.id && c.dingtalk),
        None => calendars
            .iter()
            .any(|c| c.visible && c.primary && c.dingtalk),
    }
}

pub(crate) fn export_targets_dingtalk(
    c: &Connection,
    phone: &dyn SystemCalendarWriter,
) -> CoreResult<bool> {
    let Some(target) = saved_target(c)? else {
        return Ok(false);
    };
    Ok(dingtalk_target(
        &crate::connectors::read_calendars(phone)?,
        Some(&target),
    ))
}

pub fn enabled(c: &Connection) -> CoreResult<bool> {
    Ok(settings_repo::get(c, TARGET)?.is_some_and(|s| s != "null"))
}

pub fn register(c: &Connection, key: &Key, now: DateTime<Utc>) -> CoreResult<()> {
    register_change(c, key, now, false)
}

pub(crate) fn register_change(
    c: &Connection,
    key: &Key,
    now: DateTime<Utc>,
    remote: bool,
) -> CoreResult<()> {
    if enabled(c)? {
        db::enqueue_change(c, key, remote.then_some(now))?;
        audited(c, now, Actor::System, "calendar.enqueue", Some(key));
    }
    Ok(())
}

// 每轮只刷新一次，即使最后一条失败，也要发布前面已经提交的变化。
struct Round<'a> {
    db: &'a Connection,
    before: u64,
    guard: Option<MutexGuard<'static, ()>>,
}
impl Drop for Round<'_> {
    fn drop(&mut self) {
        drop(self.guard.take());
        if self.db.is_autocommit() && self.db.total_changes() != self.before {
            crate::snapshot::refresh(self.db);
        }
    }
}

impl<T: TimeZone> Engine<'_, T> {
    fn lock(&self) -> CoreResult<Round<'_>> {
        if !self.db.is_autocommit() {
            return Err(invalid());
        }
        Ok(Round {
            db: self.db,
            before: self.db.total_changes(),
            guard: Some(LOCK.lock().unwrap_or_else(|e| e.into_inner())),
        })
    }
    fn target(&self) -> CoreResult<Option<SystemCalendar>> {
        saved_target(self.db)
    }
    fn excluded(&self) -> CoreResult<BTreeSet<Key>> {
        decode(&settings_repo::get(self.db, EXCLUDED)?.unwrap_or_else(|| "[]".into()))
    }
    fn log(&self, action: &'static str, key: &Key) {
        audited(self.db, self.now, Actor::System, action, Some(key))
    }
    fn require_write(&self) -> CoreResult<()> {
        if self.phone.permissions().map_err(read_failure)?.write != Access::Granted {
            return Err(CoreError::PermissionDenied("calendar_permission".into()));
        }
        Ok(())
    }
    fn calendars(&self, write: bool) -> CoreResult<Vec<SystemCalendar>> {
        let p = self.phone.permissions().map_err(read_failure)?;
        if p.access != Access::Granted || write && p.write != Access::Granted {
            return Err(CoreError::PermissionDenied("calendar_permission".into()));
        }
        crate::connectors::read_calendars(self.phone).map_err(read_failure)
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
        let batch = self.phone.entries(c, ids).map_err(read_failure)?;
        if !batch.calendar || (!allow_empty && batch.live_count == 0) {
            return Err(unavailable());
        }
        let mut seen = BTreeSet::new();
        if batch.entries.iter().any(|e| {
            e.calendar_id != c.id || !ids.contains(&e.event_id) || !seen.insert(&e.event_id)
        }) {
            return Err(unavailable());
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

pub(crate) fn export_selected(c: &Connection, k: &Key) -> CoreResult<()> {
    crate::todo_service::write(c, |tx| {
        if !enabled(tx)? {
            return Err(invalid());
        }
        let mut excluded: BTreeSet<Key> =
            decode(&settings_repo::get(tx, EXCLUDED)?.unwrap_or_else(|| "[]".into()))?;
        if excluded.remove(k) {
            settings_repo::set(tx, EXCLUDED, &encode(&excluded)?)?;
        }
        register(tx, k, Utc::now())
    })
}
