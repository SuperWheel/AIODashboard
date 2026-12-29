//! 助手的本机会话与提交。草稿正文只在创建时写入。
use crate::timeutil::{read_time, read_time_opt, write_time};
use chrono::{DateTime, Utc};
use dashboard_domain::{
    AssistantCommit, AssistantDraft, AssistantMessage, AssistantSession, AssistantSource,
    CommitResult, DraftStatus, MessageRole, Process, UndoResult,
};
use rusqlite::{params, Connection, Error, OptionalExtension, Result, Row};
use serde::{de::DeserializeOwned, Serialize};

fn encode(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|e| Error::ToSqlConversionFailure(Box::new(e)))
}

fn decode<T: DeserializeOwned>(r: &Row, i: usize) -> Result<T> {
    serde_json::from_str(&r.get::<_, String>(i)?)
        .map_err(|e| Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e)))
}

const SESSION: &str = "id,title,engine_session_id,created_at,updated_at";

fn map_session(r: &Row) -> Result<AssistantSession> {
    Ok(AssistantSession {
        session_id: r.get(0)?,
        title: r.get(1)?,
        engine_session_id: r.get(2)?,
        created_at: read_time(r, 3)?,
        updated_at: read_time(r, 4)?,
    })
}

pub fn session(c: &Connection, id: &str) -> Result<Option<AssistantSession>> {
    c.query_row(
        &format!("SELECT {SESSION} FROM assistant_sessions WHERE id=?1"),
        [id],
        map_session,
    )
    .optional()
}

pub fn sessions(c: &Connection, limit: usize) -> Result<Vec<AssistantSession>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {SESSION} FROM assistant_sessions ORDER BY updated_at DESC,id DESC LIMIT ?1"
    ))?;
    let rows = stmt.query_map([limit], map_session)?;
    rows.collect()
}

pub fn session_ids(c: &Connection) -> Result<Vec<String>> {
    let mut stmt = c.prepare("SELECT id FROM assistant_sessions")?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    rows.collect()
}

pub fn insert_session(c: &Connection, s: &AssistantSession) -> Result<()> {
    c.execute(
        &format!("INSERT INTO assistant_sessions ({SESSION}) VALUES (?1,?2,?3,?4,?5)"),
        params![
            s.session_id,
            s.title,
            s.engine_session_id,
            write_time(s.created_at),
            write_time(s.updated_at)
        ],
    )?;
    Ok(())
}

pub fn touch(c: &Connection, id: &str, now: DateTime<Utc>) -> Result<()> {
    c.execute(
        "UPDATE assistant_sessions SET updated_at=?2 WHERE id=?1",
        params![id, write_time(now)],
    )?;
    Ok(())
}

pub fn delete_session(c: &Connection, id: &str) -> Result<()> {
    c.execute(
        "DELETE FROM assistant_commits WHERE draft_id IN
        (SELECT id FROM assistant_drafts WHERE session_id=?1)",
        [id],
    )?;
    c.execute("DELETE FROM assistant_drafts WHERE session_id=?1", [id])?;
    c.execute("DELETE FROM assistant_messages WHERE session_id=?1", [id])?;
    c.execute("DELETE FROM assistant_sessions WHERE id=?1", [id])?;
    Ok(())
}

const MESSAGE: &str = "id,session_id,role,source,text,created_at,results,process";

pub fn insert_message(c: &Connection, m: &AssistantMessage) -> Result<()> {
    let role = match m.role {
        MessageRole::User => "user",
        MessageRole::Assistant => "assistant",
    };
    let source = m.source.map(|s| match s {
        AssistantSource::Typed => "typed",
        AssistantSource::Voice => "voice",
    });
    c.execute(
        &format!("INSERT INTO assistant_messages ({MESSAGE}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)"),
        params![
            m.message_id,
            m.session_id,
            role,
            source,
            m.text,
            write_time(m.created_at),
            encode(&m.results)?,
            m.process.as_ref().map(encode).transpose()?
        ],
    )?;
    Ok(())
}

/// 先解除绑定，避免删除用户消息时级联删除输入框仍在使用的附件。
pub fn retract_user_message(c: &Connection, id: &str) -> Result<()> {
    c.execute(
        "UPDATE assistant_attachments SET message_id=NULL,position=0 WHERE message_id=?1",
        [id],
    )?;
    c.execute(
        "DELETE FROM assistant_messages WHERE id=?1 AND role='user'",
        [id],
    )?;
    Ok(())
}

pub fn set_user_process(c: &Connection, message_id: &str, process: &Process) -> Result<()> {
    c.execute(
        "UPDATE assistant_messages SET process=?2 WHERE id=?1 AND role='user'",
        params![message_id, encode(process)?],
    )?;
    Ok(())
}

pub fn latest_user_session(c: &Connection, message_id: &str) -> Result<Option<String>> {
    c.query_row(
        "SELECT session_id FROM assistant_messages m WHERE id=?1 AND role='user'
         AND NOT EXISTS(SELECT 1 FROM assistant_messages
                        WHERE session_id=m.session_id AND rowid>m.rowid)",
        [message_id],
        |r| r.get(0),
    )
    .optional()
}

pub fn messages(c: &Connection, id: &str, limit: Option<usize>) -> Result<Vec<AssistantMessage>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {MESSAGE} FROM assistant_messages
        WHERE session_id=?1 ORDER BY rowid DESC LIMIT COALESCE(?2,-1)"
    ))?;
    let rows = stmt.query_map(params![id, limit], |r| {
        let role = match r.get::<_, String>(2)?.as_str() {
            "user" => MessageRole::User,
            "assistant" => MessageRole::Assistant,
            _ => return Err(Error::InvalidQuery),
        };
        let source = match r.get::<_, Option<String>>(3)?.as_deref() {
            Some("typed") => Some(AssistantSource::Typed),
            Some("voice") => Some(AssistantSource::Voice),
            None => None,
            _ => return Err(Error::InvalidQuery),
        };
        Ok(AssistantMessage {
            attachments: if role == MessageRole::User {
                crate::assistant_attachment_repo::list(c, &r.get::<_, String>(0)?)?
            } else {
                vec![]
            },
            message_id: r.get(0)?,
            session_id: r.get(1)?,
            role,
            source,
            text: r.get(4)?,
            created_at: read_time(r, 5)?,
            results: decode(r, 6)?,
            process: Process::decode(r.get_ref(7)?.as_str().ok()),
            draft: None,
            commit: None,
        })
    })?;
    let mut messages = rows.collect::<Result<Vec<_>>>()?;
    messages.reverse();
    Ok(messages)
}

const DRAFT: &str =
    "d.id,d.session_id,d.message_id,d.payload,d.status,d.settled_item_ids,d.created_at";

fn map_draft(r: &Row) -> Result<AssistantDraft> {
    let status = match r.get::<_, String>(4)?.as_str() {
        "pending" => DraftStatus::Pending,
        "superseded" => DraftStatus::Superseded,
        "committed" => DraftStatus::Committed,
        _ => return Err(Error::InvalidQuery),
    };
    Ok(AssistantDraft {
        draft_id: r.get(0)?,
        session_id: r.get(1)?,
        message_id: r.get(2)?,
        payload: decode(r, 3)?,
        status,
        settled_item_ids: decode(r, 5)?,
        created_at: read_time(r, 6)?,
    })
}

pub fn draft(c: &Connection, id: &str) -> Result<Option<AssistantDraft>> {
    c.query_row(
        &format!("SELECT {DRAFT} FROM assistant_drafts d WHERE d.id=?1"),
        [id],
        map_draft,
    )
    .optional()
}

pub fn cards(c: &Connection, id: &str) -> Result<Vec<(AssistantDraft, Option<CommitResult>)>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {DRAFT},a.id,a.item_ids,a.message FROM assistant_drafts d
        LEFT JOIN assistant_commits a ON a.draft_id=d.id AND a.undone_at IS NULL
        WHERE d.session_id=?1 AND d.status<>'superseded' ORDER BY d.rowid"
    ))?;
    let rows = stmt.query_map([id], |r| {
        let result = match r.get(7)? {
            Some(commit_id) => Some(CommitResult {
                commit_id,
                item_ids: decode(r, 8)?,
                message: r.get(9)?,
            }),
            None => None,
        };
        Ok((map_draft(r)?, result))
    })?;
    rows.collect()
}

pub fn supersede_pending(c: &Connection, id: &str, kind: &str) -> Result<()> {
    c.execute(
        "UPDATE assistant_drafts SET status='superseded'
         WHERE session_id=?1 AND kind=?2 AND status='pending'",
        [id, kind],
    )?;
    Ok(())
}

pub fn insert_draft(c: &Connection, d: &AssistantDraft) -> Result<()> {
    // 只有本机存储包含执行参数和改前值。
    let mut payload = serde_json::json!(d.payload);
    if let Some(rows) = payload["items"].as_array_mut() {
        for (row, item) in rows.iter_mut().zip(d.payload.items()) {
            row["args"] = item.args.clone();
            row["before"] = item.before.clone();
        }
    }
    c.execute(
        "INSERT INTO assistant_drafts
         (id,session_id,message_id,kind,payload,status,settled_item_ids,created_at)
         VALUES (?1,?2,?3,?4,?5,'pending','[]',?6)",
        params![
            d.draft_id,
            d.session_id,
            d.message_id,
            d.payload.kind(),
            encode(&payload)?,
            write_time(d.created_at)
        ],
    )?;
    Ok(())
}

pub fn is_latest(c: &Connection, d: &AssistantDraft) -> Result<bool> {
    c.query_row(
        "SELECT id=?1 FROM assistant_drafts
         WHERE session_id=?2 AND kind=?3 ORDER BY rowid DESC LIMIT 1",
        params![d.draft_id, d.session_id, d.payload.kind()],
        |r| r.get(0),
    )
}

pub fn update_status(c: &Connection, d: &AssistantDraft) -> Result<()> {
    let status = match d.status {
        DraftStatus::Pending => "pending",
        DraftStatus::Committed => "committed",
        DraftStatus::Superseded => "superseded",
    };
    c.execute(
        "UPDATE assistant_drafts SET status=?2,settled_item_ids=?3 WHERE id=?1",
        params![d.draft_id, status, encode(&d.settled_item_ids)?],
    )?;
    Ok(())
}

pub struct CardBatch {
    pub draft: AssistantDraft,
    pub item_ids: Vec<String>,
    pub undone: bool,
}

/// 按最后一次确认或撤销时间倒序。被新卡片替换的草稿仍有操作历史。
pub fn recent_batches(c: &Connection, session: &str, limit: usize) -> Result<Vec<CardBatch>> {
    let mut stmt = c.prepare(&format!(
        "SELECT {DRAFT},a.item_ids,a.undone_at IS NOT NULL
         FROM assistant_drafts d JOIN assistant_commits a ON a.draft_id=d.id
         WHERE d.session_id=?1 ORDER BY COALESCE(a.undone_at,a.created_at) DESC,a.rowid DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![session, limit], |r| {
        Ok(CardBatch {
            draft: map_draft(r)?,
            item_ids: decode(r, 7)?,
            undone: r.get(8)?,
        })
    })?;
    rows.collect()
}

pub fn undone_item_ids(c: &Connection, draft_id: &str) -> Result<Vec<String>> {
    let mut stmt = c.prepare(
        "SELECT item_ids FROM assistant_commits WHERE draft_id=?1 AND undone_at IS NOT NULL",
    )?;
    let mut ids = vec![];
    for row in stmt.query_map([draft_id], |r| decode::<Vec<String>>(r, 0))? {
        ids.extend(row?);
    }
    Ok(ids)
}

pub fn active_commit(c: &Connection, id: &str) -> Result<Option<CommitResult>> {
    c.query_row(
        "SELECT id,item_ids,message FROM assistant_commits WHERE draft_id=?1 AND undone_at IS NULL",
        [id],
        |r| {
            Ok(CommitResult {
                commit_id: r.get(0)?,
                item_ids: decode(r, 1)?,
                message: r.get(2)?,
            })
        },
    )
    .optional()
}

pub fn commit(c: &Connection, id: &str) -> Result<Option<AssistantCommit>> {
    c.query_row(
        "SELECT id,item_ids,message,draft_id,undo,created_at,undone_at,undo_result
         FROM assistant_commits WHERE id=?1",
        [id],
        |r| {
            let undone_at = read_time_opt(r, 6)?;
            Ok(AssistantCommit {
                result: CommitResult {
                    commit_id: r.get(0)?,
                    item_ids: decode(r, 1)?,
                    message: r.get(2)?,
                },
                draft_id: r.get(3)?,
                undo: decode(r, 4)?,
                created_at: read_time(r, 5)?,
                undone_at,
                undo_result: undone_at.map(|_| decode(r, 7)).transpose()?,
            })
        },
    )
    .optional()
}

pub fn insert_commit(c: &Connection, a: &AssistantCommit) -> Result<()> {
    c.execute(
        "INSERT INTO assistant_commits(id,draft_id,item_ids,undo,message,created_at)
        VALUES (?1,?2,?3,?4,?5,?6)",
        params![
            a.result.commit_id,
            a.draft_id,
            encode(&a.result.item_ids)?,
            encode(&a.undo)?,
            a.result.message,
            write_time(a.created_at)
        ],
    )?;
    Ok(())
}

pub fn mark_undone(
    c: &Connection,
    id: &str,
    now: DateTime<Utc>,
    result: &UndoResult,
) -> Result<()> {
    c.execute(
        "UPDATE assistant_commits SET undone_at=?2,undo_result=?3
         WHERE id=?1 AND undone_at IS NULL",
        params![id, write_time(now), encode(result)?],
    )?;
    Ok(())
}
