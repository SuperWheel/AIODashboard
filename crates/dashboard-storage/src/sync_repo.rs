use std::collections::BTreeMap;

use dashboard_domain::{Hlc, SyncOp};
use rusqlite::{params, Connection, Result};

use crate::timeutil::{read_time, write_time};

pub fn append(c: &Connection, op: &SyncOp, origin: &str) -> Result<bool> {
    let n=c.execute("INSERT INTO sync_ops (op_id,device_id,hlc,entity_type,entity_id,patch,origin,server_seq,created_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(op_id) DO NOTHING",
        params![op.op_id,op.device_id,op.hlc.0,op.entity_type,op.entity_id,op.patch.to_string(),origin,op.server_seq,write_time(op.created_at)])?;
    Ok(n == 1)
}

pub fn list(c: &Connection) -> Result<Vec<SyncOp>> {
    let mut stmt=c.prepare("SELECT op_id,device_id,hlc,entity_type,entity_id,patch,server_seq,created_at FROM sync_ops ORDER BY rowid")?;
    let rows = stmt.query_map([], read_op)?;
    rows.collect()
}

pub(crate) fn read_op(r: &rusqlite::Row<'_>) -> Result<SyncOp> {
    let patch = serde_json::from_str(&r.get::<_, String>(5)?).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(SyncOp {
        op_id: r.get(0)?,
        device_id: r.get(1)?,
        hlc: Hlc(r.get(2)?),
        entity_type: r.get(3)?,
        entity_id: r.get(4)?,
        patch,
        server_seq: r.get(6)?,
        created_at: read_time(r, 7)?,
    })
}

/// 被较早版本跳过，或在日期、提醒之前到达的闹钟值仍可按获胜时钟找回。
pub fn alarm_at(c: &Connection, id: &str, hlc: &Hlc) -> Result<bool> {
    c.query_row("SELECT EXISTS(SELECT 1 FROM sync_ops WHERE entity_id=? AND hlc=? AND entity_type='todo'
        AND json_type(CASE WHEN json_valid(patch) THEN patch ELSE '{}' END,'$.remind_alarm')='true')",
        params![id,hlc.0], |r| r.get(0))
}

pub fn max_hlc(c: &Connection) -> Result<Option<Hlc>> {
    c.query_row("SELECT MAX(hlc) FROM sync_ops", [], |r| {
        Ok(r.get::<_, Option<String>>(0)?.map(Hlc))
    })
}

pub fn clocks(c: &Connection, id: &str) -> Result<BTreeMap<String, Hlc>> {
    let mut stmt = c.prepare("SELECT field,hlc FROM sync_field_clock WHERE entity_id=?1")?;
    let rows = stmt.query_map([id], |r| Ok((r.get(0)?, Hlc(r.get(1)?))))?;
    rows.collect()
}

pub fn set_clock(c: &Connection, id: &str, field: &str, hlc: &Hlc) -> Result<()> {
    c.execute(
        "INSERT INTO sync_field_clock(entity_id,field,hlc) VALUES (?1,?2,?3)
        ON CONFLICT(entity_id,field) DO UPDATE SET hlc=excluded.hlc",
        params![id, field, hlc.0],
    )?;
    Ok(())
}

pub fn pending_count(c: &Connection) -> Result<i64> {
    c.query_row(
        "SELECT COUNT(*) FROM sync_ops WHERE origin='local' AND server_seq IS NULL",
        [],
        |r| r.get(0),
    )
}

pub fn pending(c: &Connection, limit: usize) -> Result<Vec<SyncOp>> {
    let mut stmt = c.prepare(
        "SELECT op_id,device_id,hlc,entity_type,entity_id,patch,server_seq,created_at
        FROM sync_ops WHERE origin='local' AND server_seq IS NULL ORDER BY rowid LIMIT ?1",
    )?;
    let rows = stmt.query_map([limit], read_op)?;
    rows.collect()
}

pub fn confirm(c: &Connection, op_id: &str, seq: i64) -> Result<()> {
    c.execute("UPDATE sync_ops SET server_seq=?1 WHERE op_id=?2 AND origin='local' AND server_seq IS NULL",params![seq,op_id])?;
    Ok(())
}

pub fn reset_sequences(c: &Connection) -> Result<()> {
    c.execute(
        "UPDATE sync_ops SET server_seq=NULL WHERE server_seq IS NOT NULL",
        [],
    )?;
    Ok(())
}

pub fn field_clocks(c: &Connection, id: &str, fields: &[&str]) -> Result<BTreeMap<String, Hlc>> {
    let mut stmt=c.prepare("SELECT field,hlc FROM sync_field_clock WHERE entity_id=?1 AND field IN (SELECT value FROM json_each(?2))")?;
    let rows = stmt.query_map(params![id, serde_json::json!(fields).to_string()], |r| {
        Ok((r.get(0)?, Hlc(r.get(1)?)))
    })?;
    rows.collect()
}
