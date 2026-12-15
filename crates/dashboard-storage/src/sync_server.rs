//! 独立同步库。版本、序列和空间都不复用客户端的迁移或状态。
use crate::{sync_repo::read_op, timeutil::write_time, with_tx};
use chrono::Utc;
use dashboard_domain::SyncOp;
use rusqlite::{params, Connection, OptionalExtension, Result};
use std::path::Path;

const SCHEMA_V1: &str = r#"
CREATE TABLE spaces(
    id INTEGER PRIMARY KEY, token_sha256 BLOB NOT NULL UNIQUE, created_at TEXT NOT NULL
);
CREATE TABLE ops(
    space_id INTEGER NOT NULL REFERENCES spaces(id), seq INTEGER NOT NULL,
    op_id TEXT NOT NULL, device_id TEXT NOT NULL, hlc TEXT NOT NULL,
    entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, patch TEXT NOT NULL,
    created_at TEXT NOT NULL, received_at TEXT NOT NULL,
    PRIMARY KEY(space_id, seq), UNIQUE(space_id, op_id)
);
CREATE TABLE blobs(
    space_id INTEGER NOT NULL REFERENCES spaces(id), sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL, mime TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(space_id, sha256)
);
PRAGMA user_version=1;
"#;

pub struct Store(Connection);
impl Store {
    pub fn open(dir: &Path) -> Result<Self> {
        let c = Connection::open(dir.join("sync.db"))?;
        c.pragma_update(None, "foreign_keys", "ON")?;
        with_tx(&c, |tx| -> Result<()> {
            match tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? {
                0 => tx.execute_batch(SCHEMA_V1),
                1 => Ok(()),
                _ => Err(rusqlite::Error::InvalidQuery),
            }
        })?;
        let _: String = c.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))?;
        Ok(Self(c))
    }

    pub fn space(&self, hash: &[u8; 32]) -> Result<i64> {
        self.0.execute("INSERT INTO spaces(token_sha256,created_at) VALUES(?1,?2) ON CONFLICT(token_sha256) DO NOTHING",
            params![hash,write_time(Utc::now())])?;
        self.0
            .query_row("SELECT id FROM spaces WHERE token_sha256=?1", [hash], |r| {
                r.get(0)
            })
    }
    pub fn upload(&self, space: i64, ops: &[SyncOp]) -> Result<Vec<i64>> {
        with_tx(&self.0, |tx| {
            let now = write_time(Utc::now());
            let mut insert=tx.prepare("INSERT INTO ops(space_id,seq,op_id,device_id,hlc,entity_type,entity_id,patch,created_at,received_at)
                VALUES(?1,(SELECT COALESCE(MAX(seq),0)+1 FROM ops WHERE space_id=?1),?2,?3,?4,?5,?6,?7,?8,?9)
                ON CONFLICT(space_id,op_id) DO NOTHING")?;
            let mut seq = tx.prepare("SELECT seq FROM ops WHERE space_id=?1 AND op_id=?2")?;
            ops.iter()
                .map(|op| {
                    insert.execute(params![
                        space,
                        op.op_id,
                        op.device_id,
                        op.hlc.0,
                        op.entity_type,
                        op.entity_id,
                        op.patch.to_string(),
                        write_time(op.created_at),
                        now
                    ])?;
                    seq.query_row(params![space, op.op_id], |r| r.get(0))
                })
                .collect()
        })
    }
    pub fn pull(&self, space: i64, after: i64, limit: usize) -> Result<Vec<SyncOp>> {
        let mut stmt = self.0.prepare(
            "SELECT op_id,device_id,hlc,entity_type,entity_id,patch,seq,created_at
            FROM ops WHERE space_id=?1 AND seq>?2 ORDER BY seq LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![space, after, limit], read_op)?;
        rows.collect()
    }
    pub fn save_blob(&self, space: i64, hash: &str, size: u64, mime: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO blobs(space_id,sha256,size_bytes,mime,created_at) VALUES(?1,?2,?3,?4,?5)
            ON CONFLICT(space_id,sha256) DO NOTHING",
            params![space, hash, size, mime, write_time(Utc::now())],
        )?;
        Ok(())
    }
    pub fn blob(&self, space: i64, hash: &str) -> Result<Option<(u64, String)>> {
        self.0
            .query_row(
                "SELECT size_bytes,mime FROM blobs WHERE space_id=?1 AND sha256=?2",
                params![space, hash],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
    }
}
