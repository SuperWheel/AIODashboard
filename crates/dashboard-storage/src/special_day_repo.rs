use crate::timeutil::{read_time, read_time_opt, write_time};
use dashboard_domain::{SpecialDay, SpecialDayKind, SpecialDayRepeat};
use rusqlite::{params, Connection, Error, OptionalExtension, Result, Row};

const COLS: &str = "id,kind,name,notes,day,color,repeat,reminders,sort_order,home_rank,created_at,updated_at,deleted_at";

fn map(r: &Row) -> Result<SpecialDay> {
    let kind = match r.get::<_, String>(1)?.as_str() {
        "birthday" => SpecialDayKind::Birthday,
        "anniversary" => SpecialDayKind::Anniversary,
        "countdown" => SpecialDayKind::Countdown,
        _ => return Err(Error::InvalidQuery),
    };
    let repeat = match r.get::<_, String>(6)?.as_str() {
        "yearly" => SpecialDayRepeat::Yearly,
        "none" => SpecialDayRepeat::None,
        _ => return Err(Error::InvalidQuery),
    };
    Ok(SpecialDay {
        id: r.get(0)?,
        kind,
        name: r.get(2)?,
        notes: r.get(3)?,
        day: r.get(4)?,
        color: r.get(5)?,
        repeat,
        reminders: serde_json::from_str(&r.get::<_, String>(7)?).map_err(|e| {
            Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(e))
        })?,
        sort_order: r.get(8)?,
        home_rank: r.get(9)?,
        created_at: read_time(r, 10)?,
        updated_at: read_time(r, 11)?,
        deleted_at: read_time_opt(r, 12)?,
    })
}

// 回放必须读到尚未收齐字段的行。
pub fn get(c: &Connection, id: &str) -> Result<Option<SpecialDay>> {
    c.query_row(
        &format!("SELECT {COLS} FROM special_days WHERE id=?1"),
        [id],
        map,
    )
    .optional()
}

pub fn list(c: &Connection, include_deleted: bool) -> Result<Vec<SpecialDay>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {COLS} FROM special_days
        WHERE name<>'' AND day<>'' AND (?1 OR deleted_at IS NULL)
        ORDER BY sort_order,created_at,id"
    ))?;
    let rows = stmt.query_map([include_deleted], map)?;
    rows.collect()
}

pub fn save(c: &Connection, d: &SpecialDay) -> Result<()> {
    let kind = match d.kind {
        SpecialDayKind::Birthday => "birthday",
        SpecialDayKind::Anniversary => "anniversary",
        SpecialDayKind::Countdown => "countdown",
    };
    let repeat = match d.repeat {
        SpecialDayRepeat::Yearly => "yearly",
        SpecialDayRepeat::None => "none",
    };
    let reminders = serde_json::to_string(&d.reminders)
        .map_err(|e| Error::ToSqlConversionFailure(Box::new(e)))?;
    c.execute(
        &format!(
            "INSERT INTO special_days ({COLS})
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
        ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,name=excluded.name,notes=excluded.notes,
        day=excluded.day,color=excluded.color,repeat=excluded.repeat,reminders=excluded.reminders,
        sort_order=excluded.sort_order,home_rank=excluded.home_rank,created_at=excluded.created_at,
        updated_at=excluded.updated_at,deleted_at=excluded.deleted_at"
        ),
        params![
            d.id,
            kind,
            d.name,
            d.notes,
            d.day,
            d.color,
            repeat,
            reminders,
            d.sort_order,
            d.home_rank,
            write_time(d.created_at),
            write_time(d.updated_at),
            d.deleted_at.map(write_time)
        ],
    )?;
    Ok(())
}
