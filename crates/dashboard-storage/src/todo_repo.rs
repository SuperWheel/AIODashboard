use dashboard_domain::{Todo, TodoStatus};
use rusqlite::{params, Connection, OptionalExtension, Result, Row};

use crate::timeutil::{read_time, read_time_opt, write_time};

const COLS:&str="id,title,notes,planned_day,status,completed_at,completed_day,sort_order,created_at,updated_at,deleted_at";

fn map(r: &Row) -> Result<Todo> {
    Ok(Todo {
        id: r.get(0)?,
        title: r.get(1)?,
        notes: r.get(2)?,
        planned_day: r.get(3)?,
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
    })
}

pub fn save(c: &Connection, t: &Todo) -> Result<()> {
    let status = match t.status {
        TodoStatus::Open => "open",
        TodoStatus::Done => "done",
    };
    c.execute(&format!("INSERT INTO todos ({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, notes=excluded.notes, planned_day=excluded.planned_day,
        status=excluded.status,completed_at=excluded.completed_at,completed_day=excluded.completed_day,
        sort_order=excluded.sort_order,created_at=excluded.created_at,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at"),
        params![t.id,t.title,t.notes,t.planned_day,status,t.completed_at.map(write_time),t.completed_day,t.sort_order,write_time(t.created_at),write_time(t.updated_at),t.deleted_at.map(write_time)])?;
    Ok(())
}

pub fn get(c: &Connection, id: &str) -> Result<Option<Todo>> {
    c.query_row(&format!("SELECT {COLS} FROM todos WHERE id=?1"), [id], map)
        .optional()
}

pub fn suffix_ids(c: &Connection, suffix: &str) -> Result<Vec<String>> {
    let mut stmt = c.prepare("SELECT id FROM todos WHERE substr(id,-length(?1))=?1 LIMIT 2")?;
    let rows = stmt.query_map([suffix], |r| r.get(0))?;
    rows.collect()
}

/// 按计划日范围、完成日范围和可选的未完成截止日取并集，分组由 core 决定。
pub fn candidates(
    c: &Connection,
    from: &str,
    to: &str,
    completed: Option<&str>,
    open_before: Option<&str>,
) -> Result<Vec<Todo>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM todos WHERE deleted_at IS NULL AND
        (planned_day BETWEEN ?1 AND ?2 OR completed_day=?3 OR (status='open' AND planned_day<?4))"
    ))?;
    let rows = stmt.query_map(params![from, to, completed, open_before], map)?;
    rows.collect()
}
