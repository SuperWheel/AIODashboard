use crate::timeutil::{read_time, read_time_opt, write_time};
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Result, Row};

pub const SCHEMA_V20_TODOS: &str =
    "ALTER TABLE todos ADD COLUMN remind_alarm INTEGER NOT NULL DEFAULT 0 CHECK(remind_alarm IN (0,1));";
pub const SCHEMA_V20: &str = r#"
CREATE TABLE system_calendar_links (
  id            TEXT PRIMARY KEY,                       -- scl_…
  entity_type   TEXT NOT NULL CHECK(entity_type IN ('todo','special_day')),
  entity_id     TEXT NOT NULL,
  origin        TEXT NOT NULL CHECK(origin IN ('aiolist','system')),  -- 谁先有的；system 的要用户在本机确认后才删
  calendar_id   INTEGER NOT NULL,
  calendar_key  TEXT NOT NULL,                          -- 账号类型 + 账号名 + 日历名的散列，核对用
  event_id      INTEGER,                                -- creating 时为空
  baseline      TEXT,                                   -- 上次一致的内容，JSON
  recent        TEXT,                                   -- 最近写过的 10 个值和时间，JSON
  state         TEXT NOT NULL CHECK(state IN
                ('creating','linked','suspect_missing','needs_check','delete_pending','archived')),
  note          TEXT CHECK(note IN (
                'unsupported_rule','february_gap','long_title','multiline_location','calendar_guests',
                'calendar_readonly','identity','alarm_unavailable','occurrence_removed','duplicate',
                'rule_mismatch','reminder_unavailable')),
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_scl_item  ON system_calendar_links(entity_type, entity_id);
CREATE UNIQUE INDEX idx_scl_event ON system_calendar_links(calendar_id, event_id) WHERE event_id IS NOT NULL;

CREATE TABLE system_sync_queue (
  entity_type  TEXT NOT NULL CHECK(entity_type IN ('todo','special_day')),
  entity_id    TEXT NOT NULL,
  received_at  TEXT, -- 远端变更在本机收到的时间；本机修改为 NULL
  generation   INTEGER NOT NULL DEFAULT 1,
  attempts     INTEGER NOT NULL DEFAULT 0,
  next_try_at  TEXT,
  last_error   TEXT CHECK(last_error IN (
               'calendar_permission','calendar_unavailable','calendar_guests',
               'calendar_readonly','identity','invalid','storage')),
  PRIMARY KEY(entity_type, entity_id)
);

CREATE TABLE system_sync_conflicts (
  id           TEXT PRIMARY KEY,
  link_id      TEXT NOT NULL,
  field        TEXT NOT NULL CHECK(field IN ('title','time','location','repeat','remind')),
  system_value TEXT NOT NULL,                           -- 30 天后清掉
  created_at   TEXT NOT NULL
);
"#;

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    pub kind: String,
    pub id: String,
}
impl Key {
    pub fn todo(id: impl Into<String>) -> Self {
        Self {
            kind: "todo".into(),
            id: id.into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub id: String,
    pub key: Key,
    pub origin: String,
    pub calendar_id: String,
    pub calendar_key: String,
    pub event_id: Option<String>,
    pub baseline: Option<String>,
    pub recent: Option<String>,
    pub state: String,
    pub note: Option<String>,
    pub updated_at: DateTime<Utc>,
}

const SELECT: &str = "SELECT id,entity_type,entity_id,origin,CAST(calendar_id AS TEXT),calendar_key,CAST(event_id AS TEXT),baseline,recent,state,note,updated_at FROM system_calendar_links";

fn record(r: &Row<'_>) -> Result<Record> {
    Ok(Record {
        id: r.get(0)?,
        key: Key {
            kind: r.get(1)?,
            id: r.get(2)?,
        },
        origin: r.get(3)?,
        calendar_id: r.get(4)?,
        calendar_key: r.get(5)?,
        event_id: r.get(6)?,
        baseline: r.get(7)?,
        recent: r.get(8)?,
        state: r.get(9)?,
        note: r.get(10)?,
        updated_at: read_time(r, 11)?,
    })
}

pub fn insert(c: &Connection, l: &Record) -> Result<()> {
    c.execute(
        "INSERT INTO system_calendar_links(id,entity_type,entity_id,origin,calendar_id,
         calendar_key,event_id,baseline,recent,state,note,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        params![
            l.id,
            l.key.kind,
            l.key.id,
            l.origin,
            l.calendar_id,
            l.calendar_key,
            l.event_id,
            l.baseline,
            l.recent,
            l.state,
            l.note,
            write_time(l.updated_at)
        ],
    )?;
    Ok(())
}

pub fn by_item(c: &Connection, k: &Key) -> Result<Option<Record>> {
    c.query_row(
        &format!("{SELECT} WHERE entity_type=? AND entity_id=?"),
        [&k.kind, &k.id],
        record,
    )
    .optional()
}
pub fn by_event(c: &Connection, calendar: &str, event: &str) -> Result<Option<Record>> {
    c.query_row(
        &format!("{SELECT} WHERE calendar_id=? AND event_id=?"),
        [calendar, event],
        record,
    )
    .optional()
}
pub fn by_id(c: &Connection, id: &str) -> Result<Option<Record>> {
    c.query_row(&format!("{SELECT} WHERE id=?"), [id], record)
        .optional()
}
pub fn links(c: &Connection, calendar: &str) -> Result<Vec<Record>> {
    let mut s = c.prepare(&format!("{SELECT} WHERE calendar_id=? ORDER BY id"))?;
    let rows = s.query_map([calendar], record)?;
    rows.collect()
}
pub fn all(c: &Connection) -> Result<Vec<Record>> {
    let mut s = c.prepare(&format!("{SELECT} ORDER BY calendar_id,id"))?;
    let rows = s.query_map([], record)?;
    rows.collect()
}
pub fn set_state(
    c: &Connection,
    id: &str,
    state: &str,
    note: Option<&str>,
    now: DateTime<Utc>,
) -> Result<()> {
    c.execute(
        "UPDATE system_calendar_links SET state=?,note=?,updated_at=? WHERE id=?",
        params![state, note, write_time(now), id],
    )?;
    Ok(())
}
pub fn save(c: &Connection, l: &Record) -> Result<()> {
    c.execute(
        "UPDATE system_calendar_links SET event_id=?,baseline=?,recent=?,state=?,note=?,updated_at=?
         WHERE id=?",
        params![l.event_id,l.baseline,l.recent,l.state,l.note,write_time(l.updated_at),l.id],
    )?;
    Ok(())
}
pub fn unlink(c: &Connection, id: &str) -> Result<()> {
    c.execute("DELETE FROM system_calendar_links WHERE id=?", [id])?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Job {
    pub key: Key,
    pub generation: i64,
    pub attempts: u32,
    pub next_try_at: Option<DateTime<Utc>>,
    pub last_error: Option<String>,
}

pub fn enqueue(c: &Connection, k: &Key) -> Result<()> {
    enqueue_change(c, k, None)
}

pub fn queued(c: &Connection, k: &Key) -> Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM system_sync_queue WHERE entity_type=? AND entity_id=?)",
        [&k.kind, &k.id],
        |r| r.get(0),
    )
}

pub fn received_at(c: &Connection, k: &Key) -> Result<Option<DateTime<Utc>>> {
    c.query_row(
        "SELECT received_at FROM system_sync_queue WHERE entity_type=? AND entity_id=?",
        [&k.kind, &k.id],
        |r| read_time_opt(r, 0),
    )
    .optional()
    .map(Option::flatten)
}

pub fn enqueue_change(c: &Connection, k: &Key, received_at: Option<DateTime<Utc>>) -> Result<()> {
    c.execute(
        "INSERT INTO system_sync_queue(entity_type,entity_id,received_at) VALUES(?,?,?)
         ON CONFLICT(entity_type,entity_id) DO UPDATE SET
         generation=generation+1,attempts=0,next_try_at=NULL,last_error=NULL,received_at=excluded.received_at",
        params![k.kind,k.id,received_at.map(write_time)],
    )?;
    Ok(())
}

/// 比对补登记不能重置已有失败的次数和重试时间。
pub fn ensure_queued(c: &Connection, k: &Key) -> Result<bool> {
    let added = c.execute(
        "INSERT INTO system_sync_queue(entity_type,entity_id) VALUES(?,?)
         ON CONFLICT(entity_type,entity_id) DO NOTHING",
        [&k.kind, &k.id],
    )?;
    Ok(added > 0)
}

pub fn jobs(c: &Connection) -> Result<Vec<Job>> {
    query_jobs(c, None, true)
}
pub fn due(c: &Connection, now: DateTime<Utc>, foreground: bool) -> Result<Vec<Job>> {
    query_jobs(c, Some(now), foreground)
}
fn query_jobs(c: &Connection, now: Option<DateTime<Utc>>, foreground: bool) -> Result<Vec<Job>> {
    let mut s = c.prepare(
        "SELECT entity_type,entity_id,generation,attempts,next_try_at,last_error
         FROM system_sync_queue WHERE ?1 IS NULL OR next_try_at<=?1 OR (next_try_at IS NULL AND (attempts=0 OR ?2)) ORDER BY rowid",
    )?;
    let rows = s.query_map(params![now.map(write_time), foreground], |r| {
        Ok(Job {
            key: Key {
                kind: r.get(0)?,
                id: r.get(1)?,
            },
            generation: r.get(2)?,
            attempts: r.get(3)?,
            next_try_at: read_time_opt(r, 4)?,
            last_error: r.get(5)?,
        })
    })?;
    rows.collect()
}
pub fn failure(c: &Connection, q: &Job, next: Option<DateTime<Utc>>, code: &str) -> Result<bool> {
    Ok(c.execute(
        "UPDATE system_sync_queue SET attempts=attempts+1,next_try_at=?,last_error=?
         WHERE entity_type=? AND entity_id=? AND generation=?",
        params![
            next.map(write_time),
            code,
            q.key.kind,
            q.key.id,
            q.generation
        ],
    )? == 1)
}
pub fn finish(c: &Connection, q: &Job) -> Result<bool> {
    Ok(c.execute(
        "DELETE
         FROM system_sync_queue WHERE entity_type=? AND entity_id=? AND generation=?",
        params![q.key.kind, q.key.id, q.generation],
    )? == 1)
}
pub fn discard_job(c: &Connection, k: &Key) -> Result<()> {
    c.execute(
        "DELETE FROM system_sync_queue WHERE entity_type=? AND entity_id=?",
        [&k.kind, &k.id],
    )?;
    Ok(())
}
pub fn clear_queue(c: &Connection) -> Result<()> {
    c.execute("DELETE FROM system_sync_queue", [])?;
    Ok(())
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SavedConflict {
    pub id: String,
    pub link_id: String,
    pub field: String,
    pub system_value: String,
    pub created_at: DateTime<Utc>,
}
pub fn store_conflict(c: &Connection, v: &SavedConflict) -> Result<()> {
    c.execute(
        "INSERT INTO system_sync_conflicts(id,link_id,field,system_value,created_at) VALUES(?,?,?,?,?)",
        params![v.id,v.link_id,v.field,v.system_value,write_time(v.created_at)],
    )?;
    Ok(())
}
fn read_conflict(r: &Row<'_>) -> Result<SavedConflict> {
    Ok(SavedConflict {
        id: r.get(0)?,
        link_id: r.get(1)?,
        field: r.get(2)?,
        system_value: r.get(3)?,
        created_at: read_time(r, 4)?,
    })
}
pub fn conflicts(c: &Connection) -> Result<Vec<SavedConflict>> {
    let mut s = c.prepare(
        "SELECT id,link_id,field,system_value,created_at
         FROM system_sync_conflicts ORDER BY created_at DESC,id",
    )?;
    let rows = s.query_map([], read_conflict)?;
    rows.collect()
}
pub fn conflict(c: &Connection, id: &str) -> Result<Option<SavedConflict>> {
    c.query_row(
        "SELECT id,link_id,field,system_value,created_at FROM system_sync_conflicts WHERE id=?",
        [id],
        read_conflict,
    )
    .optional()
}
pub fn resolve(c: &Connection, id: &str) -> Result<()> {
    c.execute("DELETE FROM system_sync_conflicts WHERE id=?", [id])?;
    Ok(())
}
pub fn prune(c: &Connection, before: DateTime<Utc>) -> Result<usize> {
    c.execute(
        "DELETE FROM system_sync_conflicts WHERE created_at<?",
        [write_time(before)],
    )
}
pub const SCHEMA_V21: &str = r#"
CREATE TABLE system_day_skips (
    calendar_key TEXT NOT NULL,
    event_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY(calendar_key,event_id)
);
"#;

pub fn day_skipped(c: &Connection, calendar: &str, event: &str) -> Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM system_day_skips WHERE calendar_key=? AND event_id=?)",
        [calendar, event],
        |r| r.get(0),
    )
}

pub fn skip_day(c: &Connection, calendar: &str, event: &str, now: DateTime<Utc>) -> Result<()> {
    c.execute("INSERT INTO system_day_skips(calendar_key,event_id,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING",params![calendar,event,write_time(now)])?;
    Ok(())
}

pub fn clear(c: &Connection) -> Result<()> {
    c.execute_batch("DELETE FROM system_day_skips; DELETE FROM system_sync_conflicts; DELETE FROM system_calendar_links; DELETE FROM system_sync_queue;
        DELETE FROM app_settings WHERE key GLOB 'connector.calendar.*';")
}
#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    #[test]
    fn t21_isolated_schema_and_clear() -> Result<()> {
        let c = Connection::open_in_memory()?;
        crate::migrate(&c)?;
        crate::settings_repo::set(&c, "before", "keep")?;
        crate::settings_repo::set(&c, "connector.calendar.export", "test")?;
        crate::settings_repo::set(&c, "connector.calendar.show", "true")?;
        let now = Utc::now();
        let key = Key::todo("t");
        let mut l = Record {
            id: "scl_x".into(),
            key: key.clone(),
            origin: "aiolist".into(),
            calendar_id: "5".into(),
            calendar_key: "hash".into(),
            event_id: None,
            baseline: None,
            recent: None,
            state: "creating".into(),
            note: None,
            updated_at: now,
        };
        insert(&c, &l)?;
        assert_eq!(by_item(&c, &key)?, Some(l.clone()));
        assert!(insert(&c, &l).is_err());
        l.event_id = Some("9007199254740993".into());
        l.baseline = Some("{}".into());
        save(&c, &l)?;
        assert_eq!(by_event(&c, "5", "9007199254740993")?, Some(l.clone()));
        assert!(set_state(&c, &l.id, "linked", Some("私人地点"), now).is_err());
        set_state(&c, &l.id, "linked", None, now)?;
        assert_eq!(links(&c, "5")?[0].state, "linked");
        enqueue(&c, &key)?;
        let row = SavedConflict {
            id: "x".into(),
            link_id: l.id,
            field: "title".into(),
            system_value: "test".into(),
            created_at: now,
        };
        store_conflict(&c, &row)?;
        assert_eq!(conflict(&c, "x")?, Some(row));
        assert_eq!(prune(&c, now)?, 0);
        assert_eq!(prune(&c, now + Duration::seconds(1))?, 1);
        store_conflict(
            &c,
            &SavedConflict {
                id: "y".into(),
                link_id: "test".into(),
                field: "time".into(),
                system_value: "test".into(),
                created_at: now,
            },
        )?;
        clear(&c)?;
        assert!(crate::settings_repo::get(&c, "connector.calendar.export")?.is_none());
        assert!(crate::settings_repo::get(&c, "connector.calendar.show")?.is_none());
        assert!(
            links(&c, "5")?.is_empty()
                && due(&c, now, true)?.is_empty()
                && conflicts(&c)?.is_empty()
        );
        assert_eq!(
            crate::settings_repo::get(&c, "before")?.as_deref(),
            Some("keep")
        );
        Ok(())
    }

    #[test]
    fn t17_t20_generation_and_retry() -> Result<()> {
        let c = Connection::open_in_memory()?;
        c.execute_batch(SCHEMA_V20)?;
        let now = Utc::now();
        let k = Key::todo("item");
        for _ in 0..10 {
            enqueue(&c, &k)?;
        }
        let q = &due(&c, now, false)?[0];
        assert_eq!(q.generation, 10);
        assert!(failure(&c, q, None, "私人标题").is_err());
        failure(
            &c,
            q,
            Some(now + Duration::minutes(1)),
            "calendar_permission",
        )?;
        assert!(due(&c, now, true)?.is_empty());
        let retry = &due(&c, now + Duration::minutes(1), false)?[0];
        assert_eq!(retry.attempts, 1);
        failure(&c, retry, None, "calendar_unavailable")?;
        assert!(due(&c, now, false)?.is_empty());
        assert_eq!(due(&c, now, true)?.len(), 1);
        enqueue(&c, &k)?;
        assert!(!finish(&c, q)?);
        assert!(!failure(&c, q, None, "calendar_permission")?);
        let next = &due(&c, now, false)?[0];
        assert_eq!(next.attempts, 0);
        assert!(finish(&c, next)?);
        Ok(())
    }
}
