use rusqlite::{Connection, Result};

/// 023 ADDED-13。M13、M14 是 M12 的两个子任务，M18 和 M19 都有旧完成快照。
pub fn seed_v18(c: &Connection) -> Result<()> {
    c.execute_batch(
        "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<21)
         INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at)
         SELECT 'M'||i,'旧条目'||i,'备注','','open',i,'2026-12-01T00:00:00Z','2026-12-02T00:00:00Z' FROM n;
         UPDATE todos SET start_day='2026-12-30' WHERE id IN ('M2','M5','M6');
         UPDATE todos SET start_day='2026-12-28',start_time='20:00' WHERE id='M3';
         UPDATE todos SET start_day='2026-12-29',start_time='09:00' WHERE id='M4';
         UPDATE todos SET start_period='morning' WHERE id='M5';
         UPDATE todos SET all_day=1 WHERE id='M6';
         UPDATE todos SET end_day='2026-12-31',end_time='15:00' WHERE id='M7';
         UPDATE todos SET start_day='2026-12-30',end_day='2026-12-30',start_time='15:00',end_time='16:00'
           WHERE id IN ('M8','M9','M10','M12','M14','M18','M20');
         UPDATE todos SET start_day='2026-12-28',end_day='2026-12-28' WHERE id='M9';
         UPDATE todos SET start_day='2026-12-27',end_day='2026-12-27' WHERE id='M10';
         UPDATE todos SET status='done',completed_at='2026-12-28T10:00:00Z',completed_day='2026-12-28'
           WHERE id IN ('M10','M21');
         UPDATE todos SET start_day='2026-12-28',end_day='2026-12-30',all_day=1 WHERE id='M11';
         UPDATE todos SET parent_id='M12' WHERE id IN ('M13','M14');
         UPDATE todos SET start_time='10:00' WHERE id='M13';
         UPDATE todos SET remind_minutes=15 WHERE id='M15';
         UPDATE todos SET remind_minutes=0 WHERE id='M16';
         UPDATE todos SET repeat='weekly',start_day='2026-12-02',end_day='2026-12-02' WHERE id='M18';
         UPDATE todos SET repeat='daily',start_day='2026-12-28',start_time='08:00' WHERE id='M19';
         UPDATE todos SET deleted_at='2026-12-28T01:00:00Z' WHERE id='M20';
         WITH d(day) AS (VALUES('2026-12-02'),('2026-12-09'),('2026-12-16'))
         INSERT INTO todo_occurrences
         SELECT 'M18',day,day||'T08:00:00Z',day,json_object('start',json_object('day',day,'time','15:00'),
           'end',json_object('day',day,'time','16:00')) FROM d;
         INSERT INTO todo_occurrences VALUES('M19','2026-12-28','2026-12-28T01:00:00Z','2026-12-28',
           json_object('start',json_object('day','2026-12-28','time','08:00')));",
    )
}

pub fn add_deleted_child_case(c: &Connection) -> Result<()> {
    c.execute_batch("INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at,start_day,end_day,all_day)
      VALUES('M22','只有已删除的子任务','','','open',22,'2026-12-01T00:00:00Z','2026-12-02T00:00:00Z','2026-12-28','2026-12-29',1);
      INSERT INTO todos(id,title,notes,planned_day,status,sort_order,created_at,updated_at,parent_id,deleted_at)
      VALUES('deleted','已删除的子任务','','','open',0,'2026-12-01T00:00:00Z','2026-12-02T00:00:00Z','M22','2026-12-02T00:00:00Z')")
}

pub fn sql_events(c: &Connection, predicate: &str) -> Result<Vec<String>> {
    let mut stmt = c.prepare(&format!(
        "SELECT t.id FROM todos t WHERE {predicate} ORDER BY t.sort_order"
    ))?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    rows.collect()
}

pub fn as_v18(c: &Connection) -> Result<()> {
    c.execute_batch(
        "DROP TABLE system_day_skips;
        DROP TABLE system_sync_queue;
        DROP TABLE system_sync_conflicts;
        DROP TABLE system_calendar_links;
        ALTER TABLE todos DROP COLUMN remind_alarm;
        ALTER TABLE todos DROP COLUMN kind;
        ALTER TABLE todos DROP COLUMN color;
        ALTER TABLE todos DROP COLUMN reminders;
        PRAGMA user_version=18;",
    )
}
