use crate::timeutil::{read_time, read_time_opt, write_time};
use dashboard_domain::{
    DayPeriod, Schedule, ScheduleEnd, ScheduleStart, Todo, TodoKind, TodoKindField, TodoRepeat,
    TodoStatus,
};
use rusqlite::{params, Connection, OptionalExtension, Result, Row};

const COLS: &str = "id,title,notes,parent_id,status,completed_at,completed_day,sort_order,
    created_at,updated_at,deleted_at,start_day,start_time,start_period,end_day,end_time,all_day,
    location,tag_id,repeat,repeat_interval,repeat_weekdays,kind,color,reminders,remind_alarm";

/// 外层表须为 todos t。只判断生效类型，是否显示已删除条目由调用方决定。
pub const EFFECTIVE_EVENT_SQL: &str = "(t.kind='event' AND t.parent_id IS NULL
    AND t.start_day IS NOT NULL AND t.end_day IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM todos child WHERE child.parent_id=t.id AND child.deleted_at IS NULL))";

/// 数据库中的起点行，不能直接作为列表中某一次返回。
#[derive(Debug, Clone, PartialEq)]
pub struct TodoRow(pub Todo);

impl std::ops::Deref for TodoRow {
    type Target = Todo;
    fn deref(&self) -> &Todo {
        &self.0
    }
}

impl std::ops::DerefMut for TodoRow {
    fn deref_mut(&mut self) -> &mut Todo {
        &mut self.0
    }
}

fn period(v: &str) -> Result<DayPeriod> {
    match v {
        "morning" => Ok(DayPeriod::Morning),
        "afternoon" => Ok(DayPeriod::Afternoon),
        "evening" => Ok(DayPeriod::Evening),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn period_str(p: DayPeriod) -> &'static str {
    match p {
        DayPeriod::Morning => "morning",
        DayPeriod::Afternoon => "afternoon",
        DayPeriod::Evening => "evening",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum LegacyTime {
    At(String),
    Before(String),
    Period(DayPeriod),
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct LegacyFields {
    pub day: Option<String>,
    pub time: Option<LegacyTime>,
    pub remind_minutes: Option<i64>,
}

pub fn legacy(c: &Connection, id: &str) -> Result<Option<LegacyFields>> {
    c.query_row(
        "SELECT planned_day,day_inherited,time_kind,time_value,remind_minutes FROM todos WHERE id=?1",
        [id],
        |r| {
            let day = if r.get::<_, bool>(1)? {
                None
            } else {
                Some(r.get(0)?)
            };
            let time = match (
                r.get::<_, Option<String>>(2)?.as_deref(),
                r.get::<_, Option<String>>(3)?,
            ) {
                (None, None) => None,
                (Some("at"), Some(v)) => Some(LegacyTime::At(v)),
                (Some("before"), Some(v)) => Some(LegacyTime::Before(v)),
                (Some("period"), Some(v)) => Some(LegacyTime::Period(period(&v)?)),
                _ => return Err(rusqlite::Error::InvalidQuery),
            };
            Ok(LegacyFields { day, time, remind_minutes:r.get(4)? })
        },
    )
    .optional()
}

pub fn save_legacy(c: &Connection, t: &TodoRow, old: &LegacyFields) -> Result<()> {
    let (kind, value) = match &old.time {
        None => (None, None),
        Some(LegacyTime::At(v)) => (Some("at"), Some(v.as_str())),
        Some(LegacyTime::Before(v)) => (Some("before"), Some(v.as_str())),
        Some(LegacyTime::Period(p)) => (Some("period"), Some(period_str(*p))),
    };
    let day = old
        .day
        .clone()
        .unwrap_or_else(|| t.created_at.date_naive().to_string());
    c.execute(
        "UPDATE todos SET planned_day=?2,day_inherited=?3,time_kind=?4,time_value=?5,remind_minutes=?6 WHERE id=?1",
        params![t.id, day, old.day.is_none(), kind, value,old.remind_minutes],
    )?;
    Ok(())
}

pub(super) fn map(r: &Row) -> Result<TodoRow> {
    let start = ScheduleStart {
        day: r.get(11)?,
        time: r.get(12)?,
        period: r
            .get::<_, Option<String>>(13)?
            .as_deref()
            .map(period)
            .transpose()?,
    };
    let end = ScheduleEnd {
        day: r.get(14)?,
        time: r.get(15)?,
    };
    Ok(TodoRow(Todo {
        id: r.get(0)?,
        title: r.get(1)?,
        notes: r.get(2)?,
        parent_id: r.get(3)?,
        status: match r.get::<_, String>(4)?.as_str() {
            "open" => TodoStatus::Open,
            "done" => TodoStatus::Done,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        completed_at: read_time_opt(r, 5)?,
        completed_day: r.get(6)?,
        sort_order: r.get(7)?,
        created_at: read_time(r, 8)?,
        updated_at: read_time(r, 9)?,
        deleted_at: read_time_opt(r, 10)?,
        schedule: Schedule {
            start: (start != ScheduleStart::default()).then_some(start),
            end: (end != ScheduleEnd::default()).then_some(end),
            all_day: r.get(16)?,
        },
        location: r.get(17)?,
        tag_id: r.get(18)?,
        repeat_interval: r.get(20)?,
        repeat_weekdays: weekdays(r.get(21)?),
        kind: match r.get::<_, String>(22)?.as_str() {
            "todo" => TodoKind::Todo,
            "event" => TodoKind::Event,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        color: r.get(23)?,
        remind_alarm: r.get(25)?,
        reminders: serde_json::from_str(&r.get::<_, String>(24)?).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(24, rusqlite::types::Type::Text, Box::new(e))
        })?,
        repeat: match r.get::<_, String>(19)?.as_str() {
            "none" => TodoRepeat::None,
            "daily" => TodoRepeat::Daily,
            "weekly" => TodoRepeat::Weekly,
            "monthly" => TodoRepeat::Monthly,
            "yearly" => TodoRepeat::Yearly,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
    }))
}

fn repeat_name(repeat: TodoRepeat) -> &'static str {
    match repeat {
        TodoRepeat::None => "none",
        TodoRepeat::Daily => "daily",
        TodoRepeat::Weekly => "weekly",
        TodoRepeat::Monthly => "monthly",
        TodoRepeat::Yearly => "yearly",
    }
}

fn weekdays(mask: u8) -> Vec<u8> {
    (1..=7).filter(|d| mask & (1 << (d - 1)) != 0).collect()
}

fn weekday_mask(days: &[u8]) -> Result<u8> {
    days.iter().try_fold(0, |mask, d| {
        if !(1..=7).contains(d) {
            return Err(rusqlite::Error::InvalidQuery);
        }
        Ok(mask | (1 << (d - 1)))
    })
}

pub(super) fn backfill_repeat(c: &Connection) -> Result<()> {
    let mut query = c.prepare(
        "SELECT o.entity_id,o.hlc,o.patch FROM sync_ops o
        JOIN todos t ON t.id=o.entity_id
        LEFT JOIN sync_field_clock f ON f.entity_id=o.entity_id AND f.field='repeat'
        WHERE o.entity_type='todo' AND (f.hlc IS NULL OR o.hlc>f.hlc)
          AND CASE WHEN json_valid(o.patch) THEN json_type(o.patch,'$.repeat') IS NOT NULL END
        ORDER BY o.entity_id,o.hlc DESC",
    )?;
    let mut rows = query.query([])?;
    let mut saved = None;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if saved.as_ref() == Some(&id) {
            continue;
        }
        let Ok(patch) = serde_json::from_str::<serde_json::Value>(&row.get::<_, String>(2)?) else {
            continue;
        };
        let Some(spec) = dashboard_domain::RepeatSpec::from_sync(&patch["repeat"]) else {
            continue;
        };
        c.execute(
            "UPDATE todos SET repeat=?2,repeat_interval=?3,repeat_weekdays=?4 WHERE id=?1",
            params![
                id,
                repeat_name(spec.repeat),
                spec.interval,
                weekday_mask(&spec.weekdays)?
            ],
        )?;
        crate::sync_repo::set_clock(c, &id, "repeat", &dashboard_domain::Hlc(row.get(1)?))?;
        saved = Some(id);
    }
    Ok(())
}

fn kind_name(kind: TodoKind) -> &'static str {
    match kind {
        TodoKind::Todo => "todo",
        TodoKind::Event => "event",
    }
}

fn reminders_json(minutes: &[i64]) -> Result<String> {
    serde_json::to_string(minutes).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
}

pub(super) fn backfill_kind_fields(c: &Connection) -> Result<()> {
    let mut query = c.prepare(
        "SELECT o.entity_id,o.hlc,e.key,o.patch FROM sync_ops o
         JOIN todos t ON t.id=o.entity_id
         JOIN json_each(CASE WHEN json_valid(o.patch) THEN o.patch ELSE '{}' END) e
         LEFT JOIN sync_field_clock f ON f.entity_id=o.entity_id AND f.field=e.key
         WHERE o.entity_type='todo' AND e.key IN ('kind','color','reminders')
           AND (f.hlc IS NULL OR o.hlc>f.hlc)
         ORDER BY o.entity_id,e.key,o.hlc DESC",
    )?;
    let mut rows = query.query([])?;
    // 每条记录的三个字段分别取最新合法值。只更新新列，避免重写旧时间和完成记录。
    let mut saved = None;
    while let Some(row) = rows.next()? {
        let key = (row.get::<_, String>(0)?, row.get::<_, String>(2)?);
        if saved.as_ref() == Some(&key) {
            continue;
        }
        let Ok(patch) = serde_json::from_str::<serde_json::Value>(&row.get::<_, String>(3)?) else {
            continue;
        };
        let (id, field) = &key;
        let Some(value) = patch
            .get(field)
            .and_then(|v| TodoKindField::from_sync(field, v))
        else {
            continue;
        };
        match value {
            TodoKindField::Kind(k) => c.execute(
                "UPDATE todos SET kind=?2 WHERE id=?1",
                params![id, kind_name(k)],
            )?,
            TodoKindField::Color(color) => {
                c.execute("UPDATE todos SET color=?2 WHERE id=?1", params![id, color])?
            }
            TodoKindField::Reminders(minutes) => c.execute(
                "UPDATE todos SET reminders=?2 WHERE id=?1",
                params![id, reminders_json(&minutes)?],
            )?,
        };
        crate::sync_repo::set_clock(c, id, field, &dashboard_domain::Hlc(row.get(1)?))?;
        saved = Some(key);
    }
    Ok(())
}

// V19 跳过的字段仍在日志里。非法值不参与排序，也不推进字段时钟。
pub(super) fn backfill_alarm(c: &Connection) -> Result<()> {
    let mut q=c.prepare("SELECT o.entity_id, o.hlc, json_extract(o.patch,'$.remind_alarm')
        FROM sync_ops o JOIN todos t ON t.id=o.entity_id
        LEFT JOIN sync_field_clock f ON f.entity_id=o.entity_id AND f.field='remind_alarm'
        WHERE o.entity_type='todo' AND (f.hlc IS NULL OR o.hlc>f.hlc)
          AND json_type(CASE WHEN json_valid(o.patch) THEN o.patch ELSE '{}' END,'$.remind_alarm') IN ('true','false')
        ORDER BY o.entity_id,o.hlc DESC")?;
    let mut rows = q.query([])?;
    let mut saved = None;
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        if saved.as_ref() == Some(&id) {
            continue;
        }
        let alarm: bool = r.get(2)?;
        c.execute("UPDATE todos SET remind_alarm=?2 AND (end_day IS NOT NULL OR start_day IS NOT NULL) AND json_array_length(reminders)>0 WHERE id=?1",params![id,alarm])?;
        crate::sync_repo::set_clock(c, &id, "remind_alarm", &dashboard_domain::Hlc(r.get(1)?))?;
        saved = Some(id);
    }
    Ok(())
}

/// 仅取有提醒的行，家庭投影负责补齐父子、完成记录和有效日期。
pub fn reminder_rows(c: &Connection) -> Result<Vec<TodoRow>> {
    let mut q = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE deleted_at IS NULL AND title<>'' AND reminders<>'[]'"
    ))?;
    let rows = q.query_map([], map)?;
    rows.collect()
}

pub fn export_roots(c: &Connection) -> Result<Vec<String>> {
    let mut q=c.prepare("SELECT id FROM todos WHERE parent_id IS NULL AND deleted_at IS NULL AND title!='' ORDER BY id")?;
    let rows = q.query_map([], |r| r.get(0))?;
    rows.collect()
}

pub fn save(c: &Connection, t: &TodoRow) -> Result<()> {
    let status = match t.status {
        TodoStatus::Open => "open",
        TodoStatus::Done => "done",
    };
    let s = t.schedule.start.as_ref();
    let e = t.schedule.end.as_ref();
    let sql=format!("INSERT INTO todos ({COLS},planned_day,day_inherited)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,1)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,notes=excluded.notes,parent_id=excluded.parent_id,
        status=excluded.status,completed_at=excluded.completed_at,completed_day=excluded.completed_day,
        sort_order=excluded.sort_order,created_at=excluded.created_at,updated_at=excluded.updated_at,
        deleted_at=excluded.deleted_at,start_day=excluded.start_day,start_time=excluded.start_time,
        start_period=excluded.start_period,end_day=excluded.end_day,end_time=excluded.end_time,
        all_day=excluded.all_day,location=excluded.location,tag_id=excluded.tag_id,repeat=excluded.repeat,
        repeat_interval=excluded.repeat_interval,repeat_weekdays=excluded.repeat_weekdays,
        kind=excluded.kind,color=excluded.color,reminders=excluded.reminders,remind_alarm=excluded.remind_alarm");
    c.execute(
        &sql,
        params![
            t.id,
            t.title,
            t.notes,
            t.parent_id,
            status,
            t.completed_at.map(write_time),
            t.completed_day,
            t.sort_order,
            write_time(t.created_at),
            write_time(t.updated_at),
            t.deleted_at.map(write_time),
            s.and_then(|v| v.day.as_ref()),
            s.and_then(|v| v.time.as_ref()),
            s.and_then(|v| v.period).map(period_str),
            e.and_then(|v| v.day.as_ref()),
            e.and_then(|v| v.time.as_ref()),
            t.schedule.all_day,
            t.location,
            t.tag_id,
            repeat_name(t.repeat),
            t.repeat_interval,
            weekday_mask(&t.repeat_weekdays)?,
            kind_name(t.kind),
            t.color,
            reminders_json(&t.reminders)?,
            t.remind_alarm,
            t.created_at.date_naive().to_string(),
        ],
    )?;
    Ok(())
}

pub fn undated(c: &Connection) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE deleted_at IS NULL AND status='open'
         AND start_day IS NULL AND end_day IS NULL"
    ))?;
    let rows = stmt.query_map([], map)?;
    rows.collect()
}

pub fn get(c: &Connection, id: &str) -> Result<Option<TodoRow>> {
    c.query_row(&format!("SELECT {COLS} FROM todos WHERE id=?1"), [id], map)
        .optional()
}

pub fn suffix_ids(c: &Connection, suffix: &str) -> Result<Vec<String>> {
    let mut stmt = c.prepare("SELECT id FROM todos WHERE substr(id,-length(?1))=?1 LIMIT 2")?;
    let rows = stmt.query_map([suffix], |r| r.get(0))?;
    rows.collect()
}

/// 按起止日范围、完成日范围和可选的未完成截止日取并集，分组由 core 决定。
pub fn candidates(
    c: &Connection,
    from: &str,
    to: &str,
    open_before: Option<&str>,
) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE deleted_at IS NULL AND
        (repeat!='none' OR (COALESCE(start_day,end_day)<=?2 AND COALESCE(end_day,start_day)>=?1)
          OR completed_day BETWEEN ?1 AND ?2 OR (status='open' AND COALESCE(end_day,start_day)<?3))"
    ))?;
    let rows = stmt.query_map(params![from, to, open_before], map)?;
    rows.collect()
}

/// 直接挂在该待办下的未删除条目，顺序由 core 决定。
pub fn children(c: &Connection, parent_id: &str) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE parent_id=?1 AND deleted_at IS NULL"
    ))?;
    let rows = stmt.query_map([parent_id], map)?;
    rows.collect()
}

/// 普通完成可直接聚合；可能与某一次重复的旧版完成由 core 按规则核对。
pub fn legacy_completions_through(c: &Connection, to: &str) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos t WHERE deleted_at IS NULL AND title!=''
        AND NOT {EFFECTIVE_EVENT_SQL} AND status='done' AND completed_day<=?1 AND (repeat!='none' OR parent_id IN
          (SELECT id FROM todos WHERE parent_id IS NULL AND repeat!='none'))"
    ))?;
    let rows = stmt.query_map([to], map)?;
    rows.collect()
}

/// 只按完成日拉取，计划日期不限制完成记录。
pub fn completed_between(c: &Connection, from: &str, to: &str) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos t WHERE deleted_at IS NULL AND status='done'
         AND NOT {EFFECTIVE_EVENT_SQL} AND completed_day BETWEEN ?1 AND ?2"
    ))?;
    let rows = stmt.query_map([from, to], map)?;
    rows.collect()
}

pub fn open_roots(c: &Connection) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE deleted_at IS NULL AND parent_id IS NULL
         AND (repeat!='none' OR status='open' OR kind='event')"
    ))?;
    let rows = stmt.query_map([], map)?;
    rows.collect()
}

pub fn open_through(c: &Connection, to: &str) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos t WHERE deleted_at IS NULL AND NOT {EFFECTIVE_EVENT_SQL}
         AND (repeat!='none' OR (status='open' AND COALESCE(start_day,end_day)<=?1))"
    ))?;
    let rows = stmt.query_map([to], map)?;
    rows.collect()
}

/// 只取生效的日程。重复日程的结束日期由 core 展开。
pub fn events_between(c: &Connection, from: &str, to: &str) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos t WHERE deleted_at IS NULL AND title!='' AND {EFFECTIVE_EVENT_SQL}
         AND (repeat!='none' OR end_day BETWEEN ?1 AND ?2)"
    ))?;
    let rows = stmt.query_map([from, to], map)?;
    rows.collect()
}

pub fn ordinary_counts_through(
    c: &Connection,
    to: &str,
) -> Result<std::collections::BTreeMap<String, usize>> {
    let mut stmt=c.prepare(&format!("SELECT t.completed_day,COUNT(*) FROM todos t WHERE t.deleted_at IS NULL
         AND t.status='done' AND t.completed_day<=?1 AND t.title!='' AND t.repeat='none' AND NOT {EFFECTIVE_EVENT_SQL}
         AND NOT EXISTS (SELECT 1 FROM todos p WHERE p.id=t.parent_id AND p.parent_id IS NULL
         AND (p.deleted_at IS NOT NULL OR p.title='' OR p.repeat!='none')) GROUP BY t.completed_day"))?;
    let rows = stmt.query_map([to], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

pub fn uses_tag(c: &Connection, id: &str) -> Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM todos WHERE tag_id=?1 AND deleted_at IS NULL)",
        [id],
        |row| row.get(0),
    )
}

pub fn search(c: &Connection, query: &str) -> Result<Vec<TodoRow>> {
    // SQLite 的 LIKE 只折叠 ASCII 大小写，其余有大小写的字母由调用方复核。
    let mut escaped = String::new();
    for ch in query.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            ch if !ch.is_ascii() && (ch.is_lowercase() || ch.is_uppercase()) => escaped.push('_'),
            _ => escaped.push(ch),
        }
    }
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE deleted_at IS NULL AND
        (title LIKE ?1 ESCAPE '\\' OR notes LIKE ?1 ESCAPE '\\' OR location LIKE ?1 ESCAPE '\\')"
    ))?;
    let rows = stmt.query_map([format!("%{escaped}%")], map)?;
    rows.collect()
}

// 用一个绑定参数传整批编号，避免触及 SQLite 的变量个数上限。
fn id_list(ids: &[&str]) -> Result<String> {
    serde_json::to_string(ids).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
}

pub fn by_ids(c: &Connection, ids: &[&str]) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE id IN (SELECT value FROM json_each(?1))"
    ))?;
    let rows = stmt.query_map([id_list(ids)?], map)?;
    rows.collect()
}

pub fn children_many(c: &Connection, ids: &[&str]) -> Result<Vec<TodoRow>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE deleted_at IS NULL AND parent_id IN (SELECT value FROM json_each(?1))"
    ))?;
    let rows = stmt.query_map([id_list(ids)?], map)?;
    rows.collect()
}

pub fn attachment_counts(
    c: &Connection,
    ids: &[&str],
) -> Result<std::collections::HashMap<String, (usize, usize)>> {
    let mut stmt = c.prepare(
        "SELECT todo_id,SUM(kind='link'),SUM(kind='image') FROM todo_attachments
         WHERE deleted_at IS NULL AND todo_id IN (SELECT value FROM json_each(?1)) GROUP BY todo_id"
    )?;
    let rows = stmt.query_map([id_list(ids)?], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
    rows.collect()
}
