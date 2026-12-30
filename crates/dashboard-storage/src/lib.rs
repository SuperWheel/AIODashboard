//! dashboard-storage
//!
//! Infrastructure 层：SQLite（WAL 模式）+ Repository 实现。
//! 所有 SQL 只允许出现在本 crate 内。

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use rusqlite::Connection;

pub mod activity_repo;
pub mod assistant_attachment_repo;
pub mod assistant_repo;
pub mod attachment_repo;
pub mod completion_repo;
pub mod inbox_repo;
pub mod library_repo;
pub mod note_repo;
pub mod occurrence_repo;
pub mod period_repo;
pub mod plugin_repo;
pub mod project_repo;
pub mod settings_repo;
pub mod special_day_repo;
pub mod sync_repo;
#[cfg(feature = "sync-server")]
pub mod sync_server;
pub mod system_link_repo;
pub mod tag_repo;
pub mod task_repo;
mod timeutil;
pub mod todo_repo;

static DEFAULT_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

/// 由宿主在第一次访问数据库前设置。重复初始化时仅接受同一路径。
pub fn set_default_data_dir(dir: PathBuf) -> std::io::Result<()> {
    if let Err(dir) = DEFAULT_DATA_DIR.set(dir) {
        if DEFAULT_DATA_DIR.get() != Some(&dir) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "应用数据目录已设置",
            ));
        }
    }
    Ok(())
}

pub fn default_db_path() -> PathBuf {
    resolve_db_path(
        std::env::var("DASHBOARD_DB_PATH").ok().as_deref(),
        DEFAULT_DATA_DIR.get().map(PathBuf::as_path),
        std::env::var("HOME").ok().as_deref(),
    )
}

fn resolve_db_path(db_path: Option<&str>, data_dir: Option<&Path>, home: Option<&str>) -> PathBuf {
    if let Some(path) = db_path.filter(|p| !p.is_empty()) {
        return PathBuf::from(path);
    }
    if let Some(dir) = data_dir {
        return dir.join("dashboard.db");
    }
    PathBuf::from(home.unwrap_or(".")).join("Library/Application Support/AIODashboard/dashboard.db")
}

/// 调用方指定应用数据目录。数据库与 blobs 目录共享这一根目录。
pub fn open_in_dir(dir: &Path) -> rusqlite::Result<Connection> {
    open(&dir.join("dashboard.db"))
}

pub fn default_data_dir() -> PathBuf {
    default_db_path()
        .parent()
        .unwrap_or(Path::new("."))
        .to_owned()
}

/// 先获取写锁再读现有状态，避免多个客户端同时从同一个旧时钟生成变更。
pub fn with_tx<T, E: From<rusqlite::Error>>(
    conn: &Connection,
    f: impl FnOnce(&Connection) -> Result<T, E>,
) -> Result<T, E> {
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    let result = f(&tx)?;
    tx.commit()?;
    Ok(result)
}

/// 让多条查询看到同一时刻的数据。已在事务中时直接复用。
pub fn with_snapshot<T, E: From<rusqlite::Error>>(
    conn: &Connection,
    f: impl FnOnce(&Connection) -> Result<T, E>,
) -> Result<T, E> {
    if !conn.is_autocommit() {
        return f(conn);
    }
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Deferred)?;
    let result = f(&tx)?;
    tx.commit()?;
    Ok(result)
}

const MAX_VERSION: i64 = 21;

fn checked_version(conn: &Connection) -> rusqlite::Result<i64> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version > MAX_VERSION {
        return Err(rusqlite::Error::ToSqlConversionFailure(
            format!("数据库版本 {version} 高于程序支持的上限 {MAX_VERSION}，请升级程序").into(),
        ));
    }
    Ok(version)
}

/// 打开数据库并启用 WAL，保证 GUI / CLI / 后台任务并发读写。
pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    if let Some(parent) = path.parent() {
        // 目录创建失败时让 Connection::open 自然报错
        let _ = std::fs::create_dir_all(parent);
    }
    let conn = Connection::open(path)?;
    checked_version(&conn)?;
    let _: String = conn.query_row("PRAGMA journal_mode=WAL;", [], |r| r.get(0))?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.busy_timeout(std::time::Duration::from_millis(5000))?;
    migrate(&conn)?;
    Ok(conn)
}

/// 打开默认路径的数据库。
pub fn open_default() -> rusqlite::Result<Connection> {
    open(&default_db_path())
}

/// 对已打开的连接执行迁移（公开给内存库 / 测试场景使用）。
pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let version = checked_version(conn)?;
    if version < 1 {
        conn.execute_batch(SCHEMA_V1)?;
        conn.pragma_update(None, "user_version", 1)?;
    }
    if version < 2 {
        conn.execute_batch(SCHEMA_V2)?;
        conn.pragma_update(None, "user_version", 2)?;
    }
    if version < 3 {
        conn.execute_batch(SCHEMA_V3)?;
        conn.pragma_update(None, "user_version", 3)?;
    }
    if version < 4 {
        // V4：目标区间增循环规则列。加列与版本号写入同一事务，
        // 堵住"建表成功但版本号未落盘、崩溃后重跑"的窗口（004 design 决策 8）。
        conn.execute_batch(SCHEMA_V4)?;
    }
    if version < 5 {
        // V5：任务增星级与手动排序列（006）。同样加列与版本号同事务。
        conn.execute_batch(SCHEMA_V5)?;
    }
    if version < 6 {
        // V6：V5 迁移把存量任务 sort_order 全置 0，导致落位中点塌缩、
        // 拖拽看似无效。按星级档内 created_at 顺序补齐为 1024 步进。
        conn.execute_batch(SCHEMA_V6)?;
    }
    if version < 7 {
        let has_registry: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='plugin_registry')",
            [],
            |r| r.get(0),
        )?;
        if has_registry {
            conn.execute_batch(SCHEMA_V7)?;
        } else {
            conn.execute_batch("BEGIN; CREATE TABLE IF NOT EXISTS plugin_registry (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)), installed_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'local', sha256 TEXT, installed_version TEXT, previous_version TEXT); PRAGMA user_version = 7; COMMIT;")?;
        }
    }
    if version < 8 {
        conn.execute_batch(SCHEMA_V8)?;
    }
    if version < 9 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 9 {
                tx.execute_batch(SCHEMA_V9)?;
                settings_repo::set(
                    tx,
                    "device_id",
                    &dashboard_domain::new_id(dashboard_domain::id_prefix::DEVICE),
                )?;
                tx.pragma_update(None, "user_version", 9)?;
            }
            Ok(())
        })?;
    }
    if version < 10 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 10 {
                tx.execute_batch(SCHEMA_V10)?;
                tx.pragma_update(None, "user_version", 10)?;
            }
            Ok(())
        })?;
    }
    if version < 11 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 11 {
                tx.execute_batch(SCHEMA_V11)?;
                tx.pragma_update(None, "user_version", 11)?;
            }
            Ok(())
        })?;
    }
    if version < 12 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 12 {
                tx.execute_batch(SCHEMA_V12)?;
                tx.pragma_update(None, "user_version", 12)?;
            }
            Ok(())
        })?;
    }
    if version < 13 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 13 {
                tx.execute_batch(SCHEMA_V13)?;
                tx.pragma_update(None, "user_version", 13)?;
            }
            Ok(())
        })?;
    }
    if version < 14 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 14 {
                tx.execute_batch(SCHEMA_V14)?;
                tx.pragma_update(None, "user_version", 14)?;
            }
            Ok(())
        })?;
    }
    if version < 15 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 15 {
                tx.execute_batch(SCHEMA_V15)?;
                tx.pragma_update(None, "user_version", 15)?;
            }
            Ok(())
        })?;
    }
    if version < 16 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 16 {
                tx.execute_batch(SCHEMA_V16)?;
                tx.pragma_update(None, "user_version", 16)?;
            }
            Ok(())
        })?;
    }
    if version < 17 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 17 {
                tx.execute_batch(SCHEMA_V17)?;
                tx.pragma_update(None, "user_version", 17)?;
            }
            Ok(())
        })?;
    }
    if version < 18 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 18 {
                tx.execute_batch(SCHEMA_V18)?;
                todo_repo::backfill_repeat(tx)?;
                tx.pragma_update(None, "user_version", 18)?;
            }
            Ok(())
        })?;
    }
    if version < 19 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 19 {
                tx.execute_batch(SCHEMA_V19)?;
                todo_repo::backfill_kind_fields(tx)?;
                tx.pragma_update(None, "user_version", 19)?;
            }
            Ok(())
        })?;
    }
    if version < 20 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 20 {
                tx.execute_batch(system_link_repo::SCHEMA_V20_TODOS)?;
                tx.execute_batch(system_link_repo::SCHEMA_V20)?;
                todo_repo::backfill_alarm(tx)?;
                tx.pragma_update(None, "user_version", 20)?;
            }
            Ok(())
        })?;
    }
    if version < 21 {
        with_tx(conn, |tx| -> rusqlite::Result<()> {
            if checked_version(tx)? < 21 {
                tx.execute_batch(system_link_repo::SCHEMA_V21)?;
                tx.pragma_update(None, "user_version", 21)?;
            }
            Ok(())
        })?;
    }
    Ok(())
}

const SCHEMA_V19: &str = r#"
ALTER TABLE todos ADD COLUMN kind TEXT NOT NULL DEFAULT 'todo' CHECK(kind IN ('todo','event'));
ALTER TABLE todos ADD COLUMN color TEXT;                       -- NULL = 没存过；日程读成湖蓝
ALTER TABLE todos ADD COLUMN reminders TEXT NOT NULL DEFAULT '[]';   -- JSON 数组

UPDATE todos SET kind = 'event'
 WHERE parent_id IS NULL AND start_day IS NOT NULL AND end_day IS NOT NULL;

UPDATE todos SET reminders = json_array(remind_minutes)
 WHERE remind_minutes IS NOT NULL;
"#;

const SCHEMA_V18: &str = r#"
ALTER TABLE todos ADD COLUMN repeat_interval INTEGER NOT NULL DEFAULT 1
  CHECK(repeat_interval BETWEEN 1 AND 99);
ALTER TABLE todos ADD COLUMN repeat_weekdays INTEGER NOT NULL DEFAULT 0
  CHECK(repeat_weekdays BETWEEN 0 AND 127);
"#;

const SCHEMA_V17: &str = r#"
CREATE TABLE assistant_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT REFERENCES assistant_messages(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('image','text')),
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT,
  content TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_assistant_attachments_message ON assistant_attachments(message_id, position);
CREATE INDEX idx_assistant_attachments_hash ON assistant_attachments(sha256) WHERE sha256 IS NOT NULL;
"#;

const SCHEMA_V16: &str = "ALTER TABLE assistant_messages ADD COLUMN process TEXT;";

const SCHEMA_V15: &str = r#"
ALTER TABLE todos ADD COLUMN repeat TEXT NOT NULL DEFAULT 'none'
  CHECK(repeat IN ('none','daily','weekly','monthly','yearly'));

-- 只存已完成的；取消完成删行，时间戳留在 sync_field_clock。记录可先于待办到达，不设外键。
CREATE TABLE todo_occurrences (
  todo_id TEXT NOT NULL, day TEXT NOT NULL,
  completed_at TEXT NOT NULL, completed_day TEXT NOT NULL, schedule TEXT NOT NULL,
  PRIMARY KEY(todo_id, day)
);
CREATE INDEX idx_occurrences_completed ON todo_occurrences(completed_day);

-- 补读旧版本跳过的字段：先定每个字段的最新时间戳，再按它取值
INSERT INTO sync_field_clock(entity_id, field, hlc)
SELECT o.entity_id, e.key, MAX(o.hlc) FROM sync_ops o, json_each(o.patch) e
WHERE o.entity_type='todo' AND (
  (e.key='repeat' AND e.value IN ('none','daily','weekly','monthly','yearly'))
  OR (e.key GLOB 'occurrence:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
      AND date(substr(e.key,12)) = substr(e.key,12)
      AND (e.type='null' OR (e.type='object'
        AND json_type(e.value,'$.completed_at')='text'
        AND json_type(e.value,'$.completed_day')='text'
        AND json_type(e.value,'$.schedule')='object'))))
GROUP BY o.entity_id, e.key;

UPDATE todos SET repeat = (
  SELECT json_extract(o.patch,'$.repeat') FROM sync_ops o
  JOIN sync_field_clock c ON c.entity_id=o.entity_id AND c.field='repeat' AND c.hlc=o.hlc
  WHERE o.entity_id=todos.id)
WHERE id IN (SELECT entity_id FROM sync_field_clock WHERE field='repeat');

INSERT INTO todo_occurrences(todo_id, day, completed_at, completed_day, schedule)
SELECT o.entity_id, substr(e.key,12), json_extract(e.value,'$.completed_at'),
       json_extract(e.value,'$.completed_day'), json_extract(e.value,'$.schedule')
FROM sync_ops o, json_each(o.patch) e
JOIN sync_field_clock c ON c.entity_id=o.entity_id AND c.field=e.key AND c.hlc=o.hlc
WHERE e.key GLOB 'occurrence:*' AND e.type='object';
"#;

const SCHEMA_V14: &str = r#"
DROP TABLE assistant_commits;
DROP TABLE assistant_drafts;
ALTER TABLE assistant_messages ADD COLUMN results TEXT NOT NULL DEFAULT '[]';
CREATE TABLE assistant_drafts (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES assistant_sessions(id),
    message_id TEXT NOT NULL UNIQUE REFERENCES assistant_messages(id),
    kind TEXT NOT NULL CHECK(kind IN ('items','link','blocked')), payload TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','superseded','committed')),
    settled_item_ids TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_drafts ON assistant_drafts(session_id,kind,status);
CREATE TABLE assistant_commits (
    id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES assistant_drafts(id),
    item_ids TEXT NOT NULL, undo TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL,
    undone_at TEXT, undo_result TEXT
);
CREATE INDEX idx_assistant_commits ON assistant_commits(draft_id);
CREATE UNIQUE INDEX idx_assistant_active ON assistant_commits(draft_id) WHERE undone_at IS NULL;
"#;

const SCHEMA_V13: &str = r#"
CREATE TABLE assistant_sessions (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, engine_session_id TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_updated ON assistant_sessions(updated_at DESC, id DESC);
CREATE TABLE assistant_messages (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES assistant_sessions(id),
    role TEXT NOT NULL CHECK(role IN ('user','assistant')),
    source TEXT CHECK(source IN ('typed','voice')), text TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_messages ON assistant_messages(session_id);
CREATE TABLE assistant_drafts (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES assistant_sessions(id),
    message_id TEXT NOT NULL UNIQUE REFERENCES assistant_messages(id),
    kind TEXT NOT NULL CHECK(kind IN ('items','navigate')), payload TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','superseded','committed')),
    settled_item_ids TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_drafts ON assistant_drafts(session_id,kind,status);
CREATE TABLE assistant_commits (
    id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES assistant_drafts(id),
    item_ids TEXT NOT NULL, undo TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL,
    undone_at TEXT, undo_result TEXT
);
CREATE INDEX idx_assistant_commits ON assistant_commits(draft_id);
CREATE UNIQUE INDEX idx_assistant_active ON assistant_commits(draft_id) WHERE undone_at IS NULL;
"#;

const SCHEMA_V12: &str = r#"
CREATE TABLE special_days (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('birthday','anniversary','countdown')),
  name TEXT NOT NULL, notes TEXT NOT NULL, day TEXT NOT NULL, color TEXT NOT NULL,
  repeat TEXT NOT NULL CHECK(repeat IN ('yearly','none')),
  reminders TEXT NOT NULL,
  sort_order REAL NOT NULL, home_rank INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
"#;

const SCHEMA_V11: &str = r#"
ALTER TABLE todos ADD COLUMN start_day TEXT;
ALTER TABLE todos ADD COLUMN start_time TEXT;
ALTER TABLE todos ADD COLUMN start_period TEXT CHECK(start_period IN ('morning','afternoon','evening'));
ALTER TABLE todos ADD COLUMN end_day TEXT;
ALTER TABLE todos ADD COLUMN end_time TEXT;
ALTER TABLE todos ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0,1));
ALTER TABLE todos ADD COLUMN location TEXT NOT NULL DEFAULT '';
ALTER TABLE todos ADD COLUMN remind_minutes INTEGER;
ALTER TABLE todos ADD COLUMN tag_id TEXT;

UPDATE todos SET
  start_day    = CASE WHEN day_inherited=0 AND time_kind IS NOT 'before' THEN planned_day END,
  start_time   = CASE WHEN time_kind='at' THEN time_value END,
  start_period = CASE WHEN time_kind='period' THEN time_value END,
  end_day      = CASE WHEN day_inherited=0 AND time_kind='before' THEN planned_day END,
  end_time     = CASE WHEN time_kind='before' THEN time_value END;

CREATE INDEX idx_todos_first_day ON todos(COALESCE(start_day,end_day));
CREATE INDEX idx_todos_last_day ON todos(COALESCE(end_day,start_day));

CREATE TABLE tags (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort_order REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
"#;

/// V10 只加列：待办的时间、父任务，以及「日期跟随父任务」标记。
/// 父任务可以晚到，不设外键。
const SCHEMA_V10: &str = r#"
ALTER TABLE todos ADD COLUMN time_kind TEXT CHECK(time_kind IN ('at','before','period'));
ALTER TABLE todos ADD COLUMN time_value TEXT;
ALTER TABLE todos ADD COLUMN parent_id TEXT;
ALTER TABLE todos ADD COLUMN day_inherited INTEGER NOT NULL DEFAULT 0 CHECK(day_inherited IN (0,1));
CREATE INDEX idx_todos_parent ON todos(parent_id);
"#;

const SCHEMA_V9: &str = r#"
CREATE TABLE todos (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL,
    planned_day TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','done')),
    completed_at TEXT, completed_day TEXT, sort_order REAL NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX idx_todos_day ON todos(planned_day);
CREATE INDEX idx_todos_status_day ON todos(status,planned_day);
CREATE INDEX idx_todos_completed ON todos(completed_day);

-- 附件与待办可以乱序到达，不级联删除。
CREATE TABLE todo_attachments (
    id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('link','image')),
    url TEXT, title TEXT, blob_sha256 TEXT, mime TEXT, size_bytes INTEGER, width INTEGER, height INTEGER,
    sort_order REAL NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX idx_attachments_todo ON todo_attachments(todo_id);

CREATE TABLE sync_ops (
    op_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, hlc TEXT NOT NULL,
    entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, patch TEXT NOT NULL,
    origin TEXT NOT NULL CHECK(origin IN ('local','remote')), server_seq INTEGER, created_at TEXT NOT NULL
);
CREATE INDEX idx_ops_seq ON sync_ops(server_seq);
CREATE INDEX idx_ops_origin_seq ON sync_ops(origin,server_seq);
CREATE INDEX idx_ops_entity ON sync_ops(entity_id);
CREATE INDEX idx_ops_hlc ON sync_ops(hlc);
CREATE TABLE sync_field_clock (
    entity_id TEXT NOT NULL, field TEXT NOT NULL, hlc TEXT NOT NULL,
    PRIMARY KEY(entity_id,field)
);
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
"#;

const SCHEMA_V8: &str = r#"
BEGIN;
ALTER TABLE plugin_registry ADD COLUMN content_sha256 TEXT;
ALTER TABLE plugin_registry ADD COLUMN approved_sha256 TEXT;
ALTER TABLE plugin_registry ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plugin_registry ADD COLUMN install_operation TEXT;
UPDATE plugin_registry SET enabled = 0;
PRAGMA user_version = 8;
COMMIT;
"#;

/// V4 仅加列：`task_target_periods.recurrence`（JSON；NULL = daily，见 domain::Recurrence）。
const SCHEMA_V4: &str = r#"
BEGIN;
ALTER TABLE task_target_periods ADD COLUMN recurrence TEXT;
PRAGMA user_version = 4;
COMMIT;
"#;

/// V6 数据回填：存量任务 sort_order 全 0 → 档内按 created_at（id 决胜）重排为
/// 1024 步进。只重排启用中任务不够——归档任务也一并编号，避免恢复后撞值。
const SCHEMA_V6: &str = r#"
BEGIN;
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (
    PARTITION BY priority ORDER BY created_at ASC, id ASC
  ) AS rn
  FROM tasks
)
UPDATE tasks SET sort_order = (
  SELECT rn * 1024.0 FROM ranked WHERE ranked.id = tasks.id
);
PRAGMA user_version = 6;
COMMIT;
"#;

/// V5 仅加列：`tasks.priority`（0=未评级，1–5）与 `tasks.sort_order`（分数索引）。
const SCHEMA_V5: &str = r#"
BEGIN;
ALTER TABLE tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN sort_order REAL NOT NULL DEFAULT 0;
PRAGMA user_version = 5;
COMMIT;
"#;

/// V7：插件安装来源、版本和完整性元数据。
const SCHEMA_V7: &str = r#"
BEGIN;
ALTER TABLE plugin_registry ADD COLUMN source TEXT NOT NULL DEFAULT 'local';
ALTER TABLE plugin_registry ADD COLUMN sha256 TEXT;
ALTER TABLE plugin_registry ADD COLUMN installed_version TEXT;
ALTER TABLE plugin_registry ADD COLUMN previous_version TEXT;
PRAGMA user_version = 7;
COMMIT;
"#;

const SCHEMA_V1: &str = r#"
BEGIN;

CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    id           TEXT PRIMARY KEY,
    title        TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
    due_at       TEXT,
    project_id   TEXT REFERENCES projects(id) ON DELETE SET NULL,
    completed_at TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status  ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_due     ON tasks(due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);

CREATE TABLE IF NOT EXISTS notes (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL DEFAULT '',
    body       TEXT NOT NULL DEFAULT '',
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inbox_items (
    id         TEXT PRIMARY KEY,
    content    TEXT NOT NULL,
    source     TEXT NOT NULL DEFAULT 'user',
    status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','processed')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_log (
    id          TEXT PRIMARY KEY,
    ts          TEXT NOT NULL,
    actor       TEXT NOT NULL CHECK (actor IN ('user','cli','ai','automation','system')),
    action      TEXT NOT NULL,
    object_type TEXT NOT NULL,
    object_id   TEXT,
    detail      TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS widget_snapshots (
    kind         TEXT PRIMARY KEY,
    generated_at TEXT NOT NULL,
    payload      TEXT NOT NULL
);

COMMIT;
"#;

/// V2（plugin-system/v1）：插件注册表与插件命名空间 KV；
/// 同时重建 activity_log 放开 actor CHECK（允许 `plugin:<id>`，旧数据原样保留）。
const SCHEMA_V2: &str = r#"
BEGIN;

CREATE TABLE IF NOT EXISTS plugin_registry (
    id           TEXT PRIMARY KEY,
    enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    installed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plugin_kv (
    plugin_id  TEXT NOT NULL,
    key        TEXT NOT NULL,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (plugin_id, key)
);
CREATE INDEX IF NOT EXISTS idx_plugin_kv_plugin ON plugin_kv(plugin_id);

CREATE TABLE IF NOT EXISTS activity_log_v2 (
    id          TEXT PRIMARY KEY,
    ts          TEXT NOT NULL,
    actor       TEXT NOT NULL CHECK (actor IN ('user','cli','ai','automation','system') OR actor LIKE 'plugin:%'),
    action      TEXT NOT NULL,
    object_type TEXT NOT NULL,
    object_id   TEXT,
    detail      TEXT NOT NULL DEFAULT '{}'
);
INSERT INTO activity_log_v2 (id, ts, actor, action, object_type, object_id, detail)
    SELECT id, ts, actor, action, object_type, object_id, detail FROM activity_log;
DROP TABLE activity_log;
ALTER TABLE activity_log_v2 RENAME TO activity_log;

COMMIT;
"#;

/// V3（task-checkin-cards）：任务从 todo 改为长期打卡对象。
/// - tasks 表重建：status todo/doing→active、done→archived；删除 due_at/completed_at；
///   新增 icon/color_hex/unit/card_style。旧 due_at/completed_at 数据不回填打卡账本，
///   避免污染迁移日热力图。
/// - 新增打卡账本、目标区间、活动区间、重要日、归属区间五张表。
/// - 为每个存量任务补默认目标区间（target=1）与活动区间（起点=创建日本地日期）。
const SCHEMA_V3: &str = r#"
BEGIN;

CREATE TABLE IF NOT EXISTS tasks_v3 (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
    icon        TEXT NOT NULL DEFAULT '',
    color_hex   TEXT NOT NULL DEFAULT '#4A90E2',
    unit        TEXT NOT NULL DEFAULT '',
    card_style  TEXT NOT NULL DEFAULT 'day' CHECK (card_style IN ('day','week','month','year')),
    project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
INSERT INTO tasks_v3 (id, title, status, icon, color_hex, unit, card_style, project_id, created_at, updated_at)
    SELECT id, title,
           CASE WHEN status = 'done' THEN 'archived' ELSE 'active' END,
           '', '#4A90E2', '', 'day', project_id, created_at, updated_at
    FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_v3 RENAME TO tasks;
CREATE INDEX IF NOT EXISTS idx_tasks_status  ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);

CREATE TABLE IF NOT EXISTS completion_records (
    id                     TEXT PRIMARY KEY,
    task_id                TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    operation_id           TEXT NOT NULL UNIQUE,
    value                  INTEGER NOT NULL,
    kind                   TEXT NOT NULL CHECK (kind IN ('add','decrement','undo')),
    compensates_record_id  TEXT REFERENCES completion_records(id),
    logical_day            TEXT NOT NULL,
    source                 TEXT NOT NULL DEFAULT 'user',
    created_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_completion_task_day ON completion_records(task_id, logical_day);

CREATE TABLE IF NOT EXISTS task_target_periods (
    id         TEXT PRIMARY KEY,
    task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    target     INTEGER NOT NULL CHECK (target BETWEEN 1 AND 999),
    start_day  TEXT NOT NULL,
    end_day    TEXT
);
CREATE INDEX IF NOT EXISTS idx_target_periods_task ON task_target_periods(task_id);

CREATE TABLE IF NOT EXISTS task_activity_periods (
    id         TEXT PRIMARY KEY,
    task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    start_day  TEXT NOT NULL,
    end_day    TEXT
);
CREATE INDEX IF NOT EXISTS idx_activity_periods_task ON task_activity_periods(task_id);

CREATE TABLE IF NOT EXISTS date_libraries (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    note        TEXT NOT NULL DEFAULT '',
    icon        TEXT NOT NULL DEFAULT '',
    color_hex   TEXT NOT NULL DEFAULT '#4A90E2',
    kind        TEXT NOT NULL CHECK (kind IN ('anniversary','countdown')),
    anchor_day  TEXT NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_libraries_status ON date_libraries(status);

CREATE TABLE IF NOT EXISTS task_library_membership_periods (
    id          TEXT PRIMARY KEY,
    task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    library_id  TEXT NOT NULL REFERENCES date_libraries(id) ON DELETE CASCADE,
    start_day   TEXT NOT NULL,
    end_day     TEXT
);
CREATE INDEX IF NOT EXISTS idx_membership_task   ON task_library_membership_periods(task_id);
CREATE INDEX IF NOT EXISTS idx_membership_library ON task_library_membership_periods(library_id);

-- 存量任务：补默认目标区间与开放活动区间（起点=创建日的本地日期）
INSERT INTO task_target_periods (id, task_id, target, start_day, end_day)
    SELECT 'tgp_' || lower(hex(randomblob(16))), id, 1, date(created_at, 'localtime'), NULL
    FROM tasks;
INSERT INTO task_activity_periods (id, task_id, start_day, end_day)
    SELECT 'tvp_' || lower(hex(randomblob(16))), id, date(created_at, 'localtime'),
           CASE WHEN status = 'archived' THEN date(updated_at, 'localtime') ELSE NULL END
    FROM tasks;

COMMIT;
"#;

#[cfg(test)]
mod tests {
    use super::{resolve_db_path, Path};

    #[test]
    fn db_override_wins_over_app_dir_and_home() {
        assert_eq!(
            resolve_db_path(
                Some("/tmp/other.db"),
                Some(Path::new("/private")),
                Some("/home")
            ),
            Path::new("/tmp/other.db")
        );
    }

    #[test]
    fn app_dir_works_with_or_without_home() {
        for home in [Some("/home"), None] {
            assert_eq!(
                resolve_db_path(Some(""), Some(Path::new("/private")), home),
                Path::new("/private/dashboard.db")
            );
        }
    }

    #[test]
    fn desktop_keeps_legacy_paths() {
        let relative = "Library/Application Support/AIODashboard/dashboard.db";
        assert_eq!(
            resolve_db_path(None, None, Some("/home")),
            Path::new("/home").join(relative)
        );
        assert_eq!(
            resolve_db_path(None, None, None),
            Path::new(".").join(relative)
        );
    }

    #[test]
    fn migration_v6_backfills_sort_order_per_band() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        // 手工搭 V4 形态的 tasks 表（无 priority/sort_order 两列）
        conn.execute_batch(
            "CREATE TABLE tasks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                icon TEXT NOT NULL DEFAULT '',
                color_hex TEXT NOT NULL DEFAULT '#4A90E2',
                unit TEXT NOT NULL DEFAULT '',
                card_style TEXT NOT NULL DEFAULT 'day',
                project_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO tasks VALUES
                ('tsk_a','A','active','','#4A90E2','','day',NULL,'2026-08-01T00:00:00Z','2026-08-01T00:00:00Z'),
                ('tsk_b','B','active','','#4A90E2','','day',NULL,'2026-08-02T00:00:00Z','2026-08-02T00:00:00Z'),
                ('tsk_c','C','active','','#4A90E2','','day',NULL,'2026-08-03T00:00:00Z','2026-08-03T00:00:00Z');
            PRAGMA user_version = 4;",
        )
        .unwrap();
        crate::migrate(&conn).unwrap();
        let v: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, super::MAX_VERSION);
        // 回填后：同档内按 created_at 递增、1024 步进、互不相同
        let mut stmt = conn
            .prepare("SELECT id, sort_order FROM tasks ORDER BY sort_order ASC")
            .unwrap();
        let rows: Vec<(String, f64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(
            rows,
            vec![
                ("tsk_a".to_string(), 1024.0),
                ("tsk_b".to_string(), 2048.0),
                ("tsk_c".to_string(), 3072.0),
            ]
        );
    }
}

#[cfg(test)]
mod todo_tests;
