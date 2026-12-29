use crate::timeutil::write_time;
use dashboard_domain::TodoOccurrence;
use rusqlite::{params, Connection, OptionalExtension, Result, Row};
use std::collections::BTreeMap;

fn read(r: &Row) -> Result<Option<TodoOccurrence>> {
    let at: String = r.get(0)?;
    let schedule: String = r.get(2)?;
    let (Ok(completed_at), Ok(schedule)) = (
        at.parse(),
        serde_json::from_str::<dashboard_domain::LegacySchedule>(&schedule),
    ) else {
        return Ok(None);
    };
    Ok(Some(TodoOccurrence {
        completed_at,
        completed_day: r.get(1)?,
        schedule: schedule.into(),
    }))
}

pub fn completed_days(c: &Connection, id: &str) -> Result<Vec<String>> {
    let mut q =
        c.prepare_cached("SELECT day FROM todo_occurrences WHERE todo_id=?1 ORDER BY day")?;
    let rows = q.query_map([id], |r| r.get(0))?;
    rows.collect()
}

pub fn get(c: &Connection, id: &str, day: &str) -> Result<Option<TodoOccurrence>> {
    c.prepare_cached("SELECT completed_at,completed_day,schedule FROM todo_occurrences WHERE todo_id=?1 AND day=?2")?
        .query_row([id,day],read).optional().map(Option::flatten)
}

pub fn save(c: &Connection, id: &str, day: &str, v: &TodoOccurrence) -> Result<()> {
    c.prepare_cached("INSERT INTO todo_occurrences(todo_id,day,completed_at,completed_day,schedule)
        VALUES(?1,?2,?3,?4,?5) ON CONFLICT(todo_id,day) DO UPDATE SET
        completed_at=excluded.completed_at,completed_day=excluded.completed_day,schedule=excluded.schedule")?
        .execute(params![id,day,write_time(v.completed_at),v.completed_day,serde_json::json!(v.schedule).to_string()])?;
    Ok(())
}

pub fn delete(c: &Connection, id: &str, day: &str) -> Result<()> {
    c.execute(
        "DELETE FROM todo_occurrences WHERE todo_id=?1 AND day=?2",
        [id, day],
    )?;
    Ok(())
}

pub type Records = Vec<(String, String, TodoOccurrence)>;

fn query(c: &Connection, condition: &str, from: &str, to: &str) -> Result<Records> {
    let mut stmt=c.prepare(&format!("SELECT completed_at,completed_day,schedule,todo_id,day FROM todo_occurrences WHERE {condition}"))?;
    let mut rows = stmt.query([from, to])?;
    let mut records = vec![];
    while let Some(r) = rows.next()? {
        if let Some(v) = read(r)? {
            records.push((r.get(3)?, r.get(4)?, v));
        }
    }
    Ok(records)
}

pub fn completed_between(c: &Connection, from: &str, to: &str) -> Result<Records> {
    let condition = format!(
        "completed_day BETWEEN ?1 AND ?2 AND NOT EXISTS (
            SELECT 1 FROM todos t WHERE t.id=todo_occurrences.todo_id AND {})",
        crate::todo_repo::EFFECTIVE_EVENT_SQL
    );
    query(c, &condition, from, to)
}

/// 子任务可能早于记录键（父任务首日），跨天和改期前的安排按快照取。
pub fn between(c: &Connection, from: &str, to: &str) -> Result<Records> {
    query(
        c,
        "day BETWEEN ?1 AND ?2 OR completed_day BETWEEN ?1 AND ?2
        OR (json_valid(schedule) AND
            (json_extract(schedule,'$.start.day')<=?2 AND json_extract(schedule,'$.end.day')>=?1
             OR json_extract(schedule,'$.start.day') BETWEEN ?1 AND ?2
             OR json_extract(schedule,'$.end.day') BETWEEN ?1 AND ?2))",
        from,
        to,
    )
}

pub fn counts_through(c: &Connection, to: &str) -> Result<BTreeMap<String, usize>> {
    let mut stmt=c.prepare(&format!("SELECT o.completed_day,COUNT(*) FROM todo_occurrences o
        JOIN todos t ON o.todo_id=t.id
        WHERE o.completed_day<=?1 AND t.deleted_at IS NULL AND t.title!='' AND NOT {}
        AND NOT EXISTS (SELECT 1 FROM todos p WHERE p.id=t.parent_id AND p.parent_id IS NULL AND (p.deleted_at IS NOT NULL OR p.title=''))
        GROUP BY o.completed_day",crate::todo_repo::EFFECTIVE_EVENT_SQL))?;
    let rows = stmt.query_map([to], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}
