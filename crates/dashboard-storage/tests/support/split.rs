use rusqlite::{Connection, Result};

// V18 只识别时间和单个提醒。变更中跳过的字段由 V19 从日志补读。
pub fn materialize_v18(c: &Connection, ops: &[dashboard_domain::SyncOp]) -> Result<()> {
    for op in ops {
        dashboard_storage::sync_repo::append(c, op, "remote")?;
        let p = &op.patch;
        let at = op.created_at.to_rfc3339();
        c.execute(
            "INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at,
            start_day,start_time,start_period,end_day,end_time,remind_minutes,day_inherited)
            VALUES(?1,?2,'',substr(?3,1,10),'open',0,?3,?3,?4,?5,?6,?7,?8,?9,1)",
            rusqlite::params![
                op.entity_id,
                p["title"].as_str(),
                at,
                p["schedule"]["start"]["day"].as_str(),
                p["schedule"]["start"]["time"].as_str(),
                p["schedule"]["start"]["period"].as_str(),
                p["schedule"]["end"]["day"].as_str(),
                p["schedule"]["end"]["time"].as_str(),
                p["remind_minutes"].as_i64()
            ],
        )?;
        for key in ["title", "schedule", "remind_minutes"] {
            dashboard_storage::sync_repo::set_clock(c, &op.entity_id, key, &op.hlc)?;
        }
    }
    Ok(())
}
