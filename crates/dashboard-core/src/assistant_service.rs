//! 助手本机会话。只有确认与撤销可以写入待办。
use crate::{
    assistant_draft::{self as rules, DateRow, Revision, TodoBrief},
    context_service::local_today,
    logical_day,
    sync_merge::Author,
    todo_service::{self as todo, CreateTodoInput},
    todo_view::{self, TodoView},
    CoreError, CoreResult,
};
use chrono::Utc;
use dashboard_domain::{
    id_prefix, new_id, Actor, AssistantCommit, AssistantDraft, AssistantMessage, AssistantSession,
    AssistantSource, CommitResult, DraftBefore, DraftItem, DraftOp, DraftPayload, DraftStatus,
    KeptItem, MessageRole, SessionSummary, StoredSession, TodoStatus, UndoItem, UndoResult,
};
use dashboard_storage::{
    activity_repo, assistant_repo as repo, settings_repo, sync_repo, todo_repo, with_snapshot,
    with_tx,
};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;

const INCLUDE_TODOS: &str = "assistant.include_todos";

pub fn include_todos(c: &Connection) -> CoreResult<bool> {
    Ok(settings_repo::get(c, INCLUDE_TODOS)?.is_none_or(|v| v == "true"))
}

pub fn set_include_todos(c: &Connection, enabled: bool) -> CoreResult<()> {
    todo::write(c, |tx| {
        if enabled != include_todos(tx)? {
            settings_repo::set(tx, INCLUDE_TODOS, &enabled.to_string())?;
            activity_repo::record(
                tx,
                Utc::now(),
                Actor::User,
                "assistant.include_todos",
                "setting",
                Some(INCLUDE_TODOS),
                &json!({"enabled":enabled}),
            )?;
        }
        Ok(())
    })
}

pub fn date_table() -> CoreResult<Vec<DateRow>> {
    rules::dates_from(&local_today())
}

pub fn todo_brief(c: &Connection) -> CoreResult<TodoBrief> {
    brief_on(c, &local_today())
}

pub(crate) fn brief_on(c: &Connection, today: &str) -> CoreResult<TodoBrief> {
    with_snapshot(c, |tx| {
        let enabled = include_todos(tx)?;
        let mut brief = TodoBrief {
            today: today.into(),
            enabled,
            items: vec![],
        };
        if enabled {
            let from = logical_day::add_days(today, -7)?;
            let to = logical_day::add_days(today, 14)?;
            let mut rows = Vec::new();
            let candidates = todo_repo::candidates(tx, &from, &to, None)?;
            for node in todo::family_nodes(tx, candidates)? {
                let mut root = todo_view::project(&node, today)?;
                rows.append(&mut root.children);
                rows.push(root);
            }
            brief.items = rules::brief_items(rows, &from, &to);
        }
        Ok(brief)
    })
}

fn session(c: &Connection, id: &str) -> CoreResult<AssistantSession> {
    repo::session(c, id)?.ok_or_else(|| CoreError::NotFound(format!("会话 {id}")))
}

fn draft(c: &Connection, id: &str) -> CoreResult<AssistantDraft> {
    repo::draft(c, id)?.ok_or_else(|| CoreError::NotFound(format!("草稿 {id}")))
}

pub fn start_turn(
    c: &Connection,
    session_id: Option<&str>,
    text: &str,
    source: AssistantSource,
) -> CoreResult<AssistantMessage> {
    if text.trim().is_empty() {
        return Err(CoreError::Validation("消息不能为空".into()));
    }
    with_tx(c, |tx| {
        let now = Utc::now();
        let session_id = if let Some(id) = session_id {
            session(tx, id)?;
            repo::touch(tx, id, now)?;
            id.to_owned()
        } else {
            let title = text
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(30)
                .collect();
            let s = AssistantSession {
                session_id: new_id(id_prefix::ASSISTANT_SESSION),
                title,
                engine_session_id: None,
                created_at: now,
                updated_at: now,
            };
            repo::insert_session(tx, &s)?;
            s.session_id
        };
        let m = AssistantMessage {
            message_id: new_id(id_prefix::ASSISTANT_MESSAGE),
            session_id,
            role: MessageRole::User,
            source: Some(source),
            text: text.into(),
            created_at: now,
            draft: None,
            commit: None,
        };
        repo::insert_message(tx, &m)?;
        Ok(m)
    })
}

/// 只能通过校验构造，不能从界面回传的 JSON 反序列化。
#[derive(Debug)]
pub struct ValidatedDraft(DraftPayload);

impl ValidatedDraft {
    pub fn payload(&self) -> &DraftPayload {
        &self.0
    }
}

fn stale(reason: &str) -> CoreError {
    CoreError::Conflict(format!("{reason}，请让助手按现状重新提议"))
}

fn current(c: &Connection, id: &str) -> CoreResult<Option<TodoView>> {
    match todo::show(c, id) {
        Ok(detail) if detail.view.todo.id == id => Ok(Some(detail.view)),
        Ok(_) | Err(CoreError::NotFound(_)) => Ok(None),
        Err(e) => Err(e),
    }
}

fn check_time(
    c: &Connection,
    view: &TodoView,
    next: &dashboard_domain::Schedule,
) -> CoreResult<()> {
    let parent = todo::parent_of(c, &view.todo)?;
    rules::check_time(view, parent.as_ref(), next)
}

// 只比较实际要写的字段，避免覆盖其他入口的无关修改。
fn check_target(
    c: &Connection,
    id: &str,
    item: &DraftItem,
    before: &DraftBefore,
) -> CoreResult<TodoView> {
    let view = current(c, id)?.ok_or_else(|| stale("待办已删除"))?;
    let t = &view.todo;
    if t.status != TodoStatus::Open {
        return Err(stale("待办已完成"));
    }
    if item.title != before.title && t.title != before.title {
        return Err(stale("标题已变化"));
    }
    if item.schedule != before.schedule {
        if t.schedule != before.schedule || view.effective != before.effective {
            return Err(stale("时间已变化"));
        }
        check_time(c, &view, &item.schedule).map_err(|e| match e {
            CoreError::Validation(reason) => stale(&reason),
            other => other,
        })?;
    }
    Ok(view)
}

pub fn validate_draft(
    c: &Connection,
    brief: &TodoBrief,
    data: Value,
) -> CoreResult<ValidatedDraft> {
    with_snapshot(c, |tx| {
        let mut checked = false;
        let mut payload = rules::parse(data, brief, |id| {
            if !checked {
                if *brief != todo_brief(tx)? {
                    return Err(stale("待办清单已变化"));
                }
                checked = true;
            }
            let view = current(tx, id)?.ok_or_else(|| stale("待办已删除"))?;
            Ok(DraftBefore {
                title: view.todo.title,
                schedule: view.todo.schedule,
                effective: view.effective,
            })
        })?;
        if let DraftPayload::Items { items } = &mut payload {
            rules::check_items(items)?;
            for item in items {
                item.item_id = new_id(id_prefix::ASSISTANT_ITEM);
                if let DraftOp::Update { target_id, before } = &item.op {
                    check_target(tx, target_id, item, before)?;
                }
            }
        }
        Ok(ValidatedDraft(payload))
    })
}

pub fn save_reply(
    c: &Connection,
    user_message_id: &str,
    text: &str,
    draft: Option<ValidatedDraft>,
) -> CoreResult<AssistantMessage> {
    with_tx(c, |tx| {
        let session_id = repo::latest_user_session(tx, user_message_id)?
            .ok_or_else(|| CoreError::Conflict("这一轮已结束或已被替换".into()))?;
        let now = Utc::now();
        let mut m = AssistantMessage {
            message_id: new_id(id_prefix::ASSISTANT_MESSAGE),
            session_id,
            role: MessageRole::Assistant,
            source: None,
            text: text.into(),
            created_at: now,
            draft: None,
            commit: None,
        };
        repo::insert_message(tx, &m)?;
        if let Some(ValidatedDraft(payload)) = draft {
            repo::supersede_pending(tx, &m.session_id, payload.kind())?;
            let d = AssistantDraft {
                draft_id: new_id(id_prefix::ASSISTANT_DRAFT),
                session_id: m.session_id.clone(),
                message_id: m.message_id.clone(),
                payload,
                status: DraftStatus::Pending,
                settled_item_ids: vec![],
                created_at: now,
            };
            repo::insert_draft(tx, &d)?;
            m.draft = Some(d);
        }
        repo::touch(tx, &m.session_id, now)?;
        Ok(m)
    })
}

pub fn prepare_revision(
    c: &Connection,
    draft_id: &str,
    item_ids: &[String],
    brief: &TodoBrief,
) -> CoreResult<Revision> {
    with_snapshot(c, |tx| {
        let d = draft(tx, draft_id)?;
        if d.status != DraftStatus::Pending {
            return Err(CoreError::Conflict("草稿已不再等待确认".into()));
        }
        if *brief != todo_brief(tx)? {
            return Err(stale("待办清单已变化"));
        }
        rules::revision(&d, item_ids, brief)
    })
}

fn author(draft_id: &str) -> Author<'_> {
    Author {
        actor: Actor::Ai,
        draft_id: Some(draft_id),
    }
}

fn apply_item(tx: &Connection, draft_id: &str, item: &DraftItem) -> CoreResult<UndoItem> {
    let (t, before) = match &item.op {
        DraftOp::Create => {
            let input = CreateTodoInput {
                title: item.title.clone(),
                schedule: item.schedule.clone(),
                ..Default::default()
            };
            (todo::insert(tx, &input, author(draft_id))?, None)
        }
        DraftOp::Update { target_id, before } => {
            let view = check_target(tx, target_id, item, before)?;
            let patch = rules::changes(item, before);
            let t = todo::save_edit(tx, view.todo, patch, author(draft_id), "todo.edit")?;
            (t, Some(before.as_ref().clone()))
        }
    };
    Ok(UndoItem {
        item_id: item.item_id.clone(),
        clocks: sync_repo::clocks(tx, &t.id)?,
        todo_id: t.id,
        before,
    })
}

pub fn confirm(c: &Connection, draft_id: &str, item_ids: &[String]) -> CoreResult<CommitResult> {
    todo::write(c, |tx| {
        let mut d = draft(tx, draft_id)?;
        let selected = rules::selected(&d, item_ids, false)?;
        let item_ids: Vec<_> = selected.iter().map(|i| i.item_id.clone()).collect();
        if d.status == DraftStatus::Committed {
            return repo::active_commit(tx, draft_id)?
                .filter(|a| a.item_ids == item_ids)
                .ok_or_else(|| CoreError::Conflict("草稿已按其他勾选提交".into()));
        }
        if d.status != DraftStatus::Pending {
            return Err(CoreError::Conflict("草稿已被替换".into()));
        }
        let message = match d.payload {
            DraftPayload::Items { ref items } => {
                rules::check_items(items)?;
                if selected
                    .iter()
                    .any(|i| matches!(i.op, DraftOp::Update { .. }))
                    && !include_todos(tx)?
                {
                    return Err(stale("已关闭附带近期待办"));
                }
                "已写入待办。".into()
            }
            DraftPayload::Navigate { page } => format!("打开了{}", rules::page_name(page)),
        };
        let undo = selected
            .into_iter()
            .map(|item| apply_item(tx, draft_id, item))
            .collect::<CoreResult<_>>()?;
        let now = Utc::now();
        let commit = AssistantCommit {
            result: CommitResult {
                commit_id: new_id(id_prefix::ASSISTANT_COMMIT),
                item_ids,
                message,
            },
            draft_id: draft_id.into(),
            undo,
            created_at: now,
            undone_at: None,
            undo_result: None,
        };
        repo::insert_commit(tx, &commit)?;
        d.status = DraftStatus::Committed;
        repo::update_status(tx, &d)?;
        repo::touch(tx, &d.session_id, now)?;
        Ok(commit.result)
    })
}

fn restore(
    tx: &Connection,
    draft_id: &str,
    item: &DraftItem,
    record: &UndoItem,
) -> CoreResult<Option<String>> {
    let Some(view) = current(tx, &record.todo_id)? else {
        // 父任务被删只会隐藏子任务，恢复后它仍在，不能再新建一份。
        if todo_repo::get(tx, &record.todo_id)?.is_some_and(|t| t.deleted_at.is_none()) {
            return Ok(Some("父任务已删除，子任务仍保留".into()));
        }
        return Ok(record.before.as_ref().map(|_| "待办已删除".into()));
    };
    let clocks = sync_repo::clocks(tx, &record.todo_id)?;
    let Some(before) = &record.before else {
        if clocks != record.clocks {
            return Ok(Some("待办已被修改".into()));
        }
        if view.link_count + view.image_count > 0 {
            return Ok(Some("待办已有附件".into()));
        }
        if !view.children.is_empty() {
            return Ok(Some("待办已有子任务".into()));
        }
        todo::delete_one(tx, view.todo, true, author(draft_id))?;
        return Ok(None);
    };
    let unchanged = |key: &str| {
        record
            .clocks
            .get(key)
            .is_some_and(|hlc| clocks.get(key) == Some(hlc))
    };
    let mut reasons = Vec::new();
    let mut patch = json!({});
    if before.title != item.title {
        if unchanged("title") {
            patch["title"] = json!(before.title);
        } else {
            reasons.push("标题已被修改".to_string());
        }
    }
    if before.schedule != item.schedule {
        if !unchanged("schedule") {
            reasons.push("时间已被修改".into());
        } else {
            match check_time(tx, &view, &before.schedule) {
                Ok(()) => patch["schedule"] = json!(before.schedule),
                Err(CoreError::Validation(reason)) => reasons.push(reason),
                Err(e) => return Err(e),
            }
        }
    }
    todo::save_edit(tx, view.todo, patch, author(draft_id), "todo.edit")?;
    Ok((!reasons.is_empty()).then(|| reasons.join("，")))
}

pub fn undo(c: &Connection, commit_id: &str) -> CoreResult<UndoResult> {
    todo::write(c, |tx| {
        let commit = repo::commit(tx, commit_id)?
            .ok_or_else(|| CoreError::NotFound(format!("提交 {commit_id}")))?;
        if let Some(result) = commit.undo_result {
            return Ok(result);
        }
        let mut d = draft(tx, &commit.draft_id)?;
        let mut result = UndoResult::default();
        for record in &commit.undo {
            let item = d
                .payload
                .items()
                .iter()
                .find(|i| i.item_id == record.item_id)
                .ok_or_else(|| CoreError::Conflict("提交与草稿不一致".into()))?;
            if let Some(reason) = restore(tx, &d.draft_id, item, record)? {
                d.settled_item_ids.push(item.item_id.clone());
                result.kept.push(KeptItem {
                    item_id: item.item_id.clone(),
                    title: item.title.clone(),
                    reason,
                });
            }
        }
        let settled = matches!(&d.payload, DraftPayload::Items { items }
            if items.len() == d.settled_item_ids.len());
        d.status = if settled || !repo::is_latest(tx, &d)? {
            DraftStatus::Superseded
        } else {
            DraftStatus::Pending
        };
        let now = Utc::now();
        repo::mark_undone(tx, commit_id, now, &result)?;
        repo::update_status(tx, &d)?;
        repo::touch(tx, &d.session_id, now)?;
        Ok(result)
    })
}

pub fn list_sessions(c: &Connection, limit: usize) -> CoreResult<Vec<SessionSummary>> {
    if limit == 0 || limit > i64::MAX as usize {
        return Err(CoreError::Validation("会话条数须为正整数".into()));
    }
    with_snapshot(c, |tx| {
        repo::sessions(tx, limit)?
            .into_iter()
            .map(|s| {
                let tags = rules::tags(&repo::cards(tx, &s.session_id)?);
                Ok(SessionSummary {
                    session_id: s.session_id,
                    title: s.title,
                    updated_at: s.updated_at,
                    tags,
                })
            })
            .collect()
    })
}

pub fn load_session(c: &Connection, id: &str) -> CoreResult<StoredSession> {
    with_snapshot(c, |tx| {
        let s = session(tx, id)?;
        let mut messages = repo::messages(tx, id, None)?;
        let mut cards: HashMap<_, _> = repo::cards(tx, id)?
            .into_iter()
            .map(|(d, a)| (d.message_id.clone(), (d, a)))
            .collect();
        for m in &mut messages {
            if let Some((d, commit)) = cards.remove(&m.message_id) {
                m.draft = Some(d);
                m.commit = commit;
            }
        }
        Ok(StoredSession {
            session_id: s.session_id,
            title: s.title,
            messages,
        })
    })
}

#[derive(Debug, Serialize)]
pub struct HistoryMessage {
    pub role: MessageRole,
    pub text: String,
}

pub fn recent_messages(c: &Connection, id: &str, limit: usize) -> CoreResult<Vec<HistoryMessage>> {
    with_snapshot(c, |tx| {
        session(tx, id)?;
        Ok(repo::messages(tx, id, Some(limit))?
            .into_iter()
            .map(|m| HistoryMessage {
                role: m.role,
                text: m.text,
            })
            .collect())
    })
}

fn remove(tx: &Connection, id: &str) -> CoreResult<()> {
    repo::delete_session(tx, id)?;
    activity_repo::record(
        tx,
        Utc::now(),
        Actor::User,
        "assistant.delete_session",
        "assistant_session",
        Some(id),
        &json!({}),
    )?;
    Ok(())
}

pub fn delete_session(c: &Connection, id: &str) -> CoreResult<()> {
    todo::write(c, |tx| {
        session(tx, id)?;
        remove(tx, id)
    })
}

pub fn clear_sessions(c: &Connection) -> CoreResult<()> {
    todo::write(c, |tx| {
        for id in repo::session_ids(tx)? {
            remove(tx, &id)?;
        }
        Ok(())
    })
}
