//! 助手本机会话、卡片确认与撤销。
use crate::{
    actions::{self, Refs},
    assistant_attachments as files,
    assistant_draft::{self as rules, DateRow, Revision, TodoBrief},
    context_service::local_today,
    logical_day,
    sync_merge::Author,
    tag_service, todo_service as todo, todo_view, CoreError, CoreResult,
};
use chrono::Utc;
use dashboard_domain::{
    id_prefix, new_id, Actor, AssistantCommit, AssistantDraft, AssistantMessage, AssistantSession,
    AssistantSource, CommitResult, DraftPayload, DraftStatus, KeptItem, MessageRole, Process,
    ProcessStatus, ResultCard, SessionSummary, StoredSession, UndoResult,
};
use dashboard_storage::{
    activity_repo, assistant_attachment_repo as attachments, assistant_repo as repo, settings_repo,
    sync_repo, todo_repo, with_snapshot, with_tx,
};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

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
            tags: vec![],
        };
        if enabled {
            let from = logical_day::add_days(today, -7)?;
            let to = logical_day::add_days(today, 14)?;
            let mut rows = Vec::new();
            let candidates = todo_repo::candidates(tx, &from, &to, None)?;
            for node in todo::family_nodes(tx, candidates, crate::repeat::Window::Current, today)? {
                let mut root = todo_view::project(&node, today)?;
                rows.append(&mut root.children);
                rows.push(root);
            }
            let tags = tag_service::list(tx)?;
            brief.items = rules::brief_items(rows, &from, &to, &tags);
            brief.tags = tags.into_iter().take(50).map(|t| t.name).collect();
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
    start_or_retry_turn(c, session_id, text, source, None)
}

/// 只有上一轮失败且那条用户消息仍在会话末尾时才复用。语音重试也保留原来源。
pub fn start_or_retry_turn(
    c: &Connection,
    session_id: Option<&str>,
    text: &str,
    source: AssistantSource,
    failed_message_id: Option<&str>,
) -> CoreResult<AssistantMessage> {
    start_attached_turn(
        c,
        session_id,
        text,
        source,
        failed_message_id,
        &files::Batch::default(),
    )
}

pub fn start_attached_turn(
    c: &Connection,
    session_id: Option<&str>,
    text: &str,
    source: AssistantSource,
    failed_message_id: Option<&str>,
    batch: &files::Batch,
) -> CoreResult<AssistantMessage> {
    Ok(begin_attached_turn(c, session_id, text, source, failed_message_id, batch)?.user)
}

/// 和用户消息在同一事务中取得原状态。模型请求期间不持有事务。
pub struct StartedTurn {
    pub user: AssistantMessage,
    previous: Option<chrono::DateTime<Utc>>,
    reused: bool,
}

impl StartedTurn {
    /// 还没有可展示的回复时，仅在原用户消息上记停止状态，供重建上下文使用。
    /// 无需插入空的助手消息，也不会把超时等普通失败当成用户主动停止。
    pub fn mark_stopped_input(&self, c: &Connection) -> CoreResult<()> {
        let id = &self.user.message_id;
        todo::write(c, |tx| {
            if repo::latest_user_session(tx, id)?.is_none() {
                return Ok(());
            }
            let stopped = Process {
                version: dashboard_domain::PROCESS_VERSION,
                status: ProcessStatus::Stopped,
                elapsed_ms: 0,
                steps: vec![],
            };
            repo::set_user_process(tx, id, &stopped)?;
            activity_repo::record(
                tx,
                Utc::now(),
                Actor::User,
                "assistant.input_stopped",
                "assistant_message",
                Some(id),
                &json!({}),
            )?;
            Ok(())
        })
    }

    pub fn retract_rejected_image(&self, c: &Connection) -> CoreResult<()> {
        let m = &self.user;
        todo::write(c, |tx| {
            if repo::latest_user_session(tx, &m.message_id)?.as_ref() != Some(&m.session_id) {
                return Err(CoreError::Conflict("会话已有新消息".into()));
            }
            // 点「重试」时这条消息在发送前就已存在，保留原绑定。
            if !self.reused {
                repo::retract_user_message(tx, &m.message_id)?;
            }
            if let Some(previous) = self.previous {
                repo::touch(tx, &m.session_id, previous)?;
            } else {
                repo::delete_session(tx, &m.session_id)?;
            }
            activity_repo::record(
                tx,
                Utc::now(),
                Actor::User,
                "assistant.image_rejected",
                "assistant_message",
                Some(&m.message_id),
                &json!({}),
            )?;
            Ok(())
        })
    }
}

pub fn begin_attached_turn(
    c: &Connection,
    session_id: Option<&str>,
    text: &str,
    source: AssistantSource,
    failed_message_id: Option<&str>,
    batch: &files::Batch,
) -> CoreResult<StartedTurn> {
    if text.trim().is_empty() && batch.meta.is_empty() {
        return Err(CoreError::Validation("消息不能为空".into()));
    }
    let write = |tx: &Connection| {
        let now = Utc::now();
        let previous = session_id
            .map(|id| session(tx, id).map(|s| s.updated_at))
            .transpose()?;
        let session_id = if let Some(id) = session_id {
            repo::touch(tx, id, now)?;
            if let Some(failed) = failed_message_id {
                if let Some(last) = repo::messages(tx, id, Some(1))?.pop() {
                    if last.message_id == failed
                        && last.role == MessageRole::User
                        && last.text == text
                        && last
                            .attachments
                            .iter()
                            .map(|a| &a.attachment_id)
                            .eq(batch.meta.iter().map(|a| &a.attachment_id))
                    {
                        return Ok(StartedTurn {
                            user: last,
                            previous,
                            reused: true,
                        });
                    }
                }
            }
            id.to_owned()
        } else {
            let title = if text.trim().is_empty() {
                if batch.images.is_empty() {
                    "文件".into()
                } else {
                    "图片".into()
                }
            } else {
                text.split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(30)
                    .collect()
            };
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
            attachments: batch.meta.clone(),
            source: Some(source),
            results: vec![],
            process: None,
            text: text.into(),
            created_at: now,
            draft: None,
            commit: None,
        };
        repo::insert_message(tx, &m)?;
        batch.bind(tx, &m.message_id)?;
        Ok(StartedTurn {
            user: m,
            previous,
            reused: false,
        })
    };
    if batch.meta.is_empty() {
        with_tx(c, write)
    } else {
        todo::write(c, write)
    }
}

/// 只能通过校验构造，不能从界面回传的 JSON 反序列化。
#[derive(Debug)]
pub struct ValidatedDraft(DraftPayload);

impl ValidatedDraft {
    pub fn payload(&self) -> &DraftPayload {
        &self.0
    }

    /// 只比较本轮仍勾选的动作。重新校验会分配新条目编号，不能用编号判断改动。
    pub fn repeats(&self, original: &AssistantDraft, selected: &[String]) -> bool {
        let items = self.0.items();
        !items.is_empty()
            && original
                .payload
                .items()
                .iter()
                .filter(|item| selected.contains(&item.item_id))
                .map(|item| (&item.action, &item.args, &item.before))
                .eq(items
                    .iter()
                    .map(|item| (&item.action, &item.args, &item.before)))
    }
}

fn stale(reason: &str) -> CoreError {
    CoreError::Conflict(format!("{reason}，请让助手按现状重新提议"))
}

#[derive(Debug)]
pub enum Proposal {
    Card(ValidatedDraft),
    Navigate { url: String, label: String },
}
#[derive(Debug)]
pub struct Proposed {
    pub proposal: Proposal,
    pub say: Option<String>,
}

pub fn propose(c: &Connection, refs: &Refs, args: Value) -> CoreResult<Proposed> {
    let external = args["actions"].as_array().is_some_and(|a| {
        a.iter().any(|v| {
            v["action"]
                .as_str()
                .is_some_and(|n| n.starts_with("system_calendar."))
        })
    });
    let prepare = |tx: &Connection| {
        let (payload, say, direct) = actions::prepare(tx, refs, args)?;
        let proposal = match payload {
            DraftPayload::Link { url, label, .. } if direct => Proposal::Navigate { url, label },
            payload => Proposal::Card(ValidatedDraft(payload)),
        };
        Ok(Proposed { proposal, say })
    };
    if external {
        prepare(c)
    } else {
        with_snapshot(c, prepare)
    }
}

pub fn save_reply(
    c: &Connection,
    user_message_id: &str,
    text: &str,
    draft: Option<ValidatedDraft>,
    results: Vec<ResultCard>,
    process: Option<Process>,
) -> CoreResult<AssistantMessage> {
    with_tx(c, |tx| {
        let session_id = repo::latest_user_session(tx, user_message_id)?
            .ok_or_else(|| CoreError::Conflict("这一轮已结束或已被替换".into()))?;
        let now = Utc::now();
        let mut m = AssistantMessage {
            message_id: new_id(id_prefix::ASSISTANT_MESSAGE),
            session_id,
            role: MessageRole::Assistant,
            attachments: vec![],
            source: None,
            results,
            process: process.map(Process::limited),
            text: text.into(),
            created_at: now,
            draft: None,
            commit: None,
        };
        let mut stored = m.clone();
        if stored
            .results
            .iter()
            .any(|r| r.action == "system_calendar.agenda")
            || draft
                .as_ref()
                .is_some_and(|d| actions::calendar::is_calendar(d.payload()))
        {
            stored.process = None;
            stored.text = "系统日程的内容只在本次查看时显示。".into();
            stored
                .results
                .retain(|r| r.action != "system_calendar.agenda");
        }
        repo::insert_message(tx, &stored)?;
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
            let mut stored = d.clone();
            if actions::calendar::is_calendar(&stored.payload) {
                if let DraftPayload::Items { items, .. } = &mut stored.payload {
                    for i in items {
                        i.title = "请重新查询系统日程后确认".into();
                        i.args = json!({});
                        i.fields.clear();
                    }
                }
            }
            repo::insert_draft(tx, &stored)?;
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
    refs: &Refs,
) -> CoreResult<Revision> {
    with_snapshot(c, |tx| {
        let d = draft(tx, draft_id)?;
        if d.status != DraftStatus::Pending {
            return Err(CoreError::Conflict("草稿已不再等待确认".into()));
        }
        // 撤销后原卡仍可手动重新确认，但不能默认把撤销项交给模型续写。
        let undone = repo::undone_item_ids(tx, draft_id)?;
        rules::revision(&d, item_ids, &undone, refs, refs.enabled_now(tx)?)
    })
}

fn author(draft_id: &str) -> Author<'_> {
    Author {
        actor: Actor::Ai,
        draft_id: Some(draft_id),
    }
}

pub fn confirm(c: &Connection, draft_id: &str, item_ids: &[String]) -> CoreResult<CommitResult> {
    // 外部写入前核对本机待确认卡片，凭据只能从进程内取出一次。平台调用不持有 SQLite 事务。
    let shown = draft(c, draft_id)?;
    let external = actions::calendar::is_calendar(&shown.payload);
    if external && shown.status == DraftStatus::Pending {
        actions::calendar::confirm(c, &rules::selected(&shown, item_ids, false)?)?;
    }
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
        rules::check_items(d.payload.items())?;
        if selected
            .iter()
            .any(|i| i.target_id.is_some() || i.args.get("parent").is_some())
            && !include_todos(tx)?
        {
            return Err(stale("已关闭附带近期待办"));
        }
        let message = format!("已确认 {} 项。", selected.len());
        let undo = if external {
            vec![]
        } else {
            selected
                .into_iter()
                .map(|item| Ok(actions::apply(tx, item, author(draft_id))?.1))
                .collect::<CoreResult<_>>()?
        };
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

pub fn undo(c: &Connection, commit_id: &str) -> CoreResult<UndoResult> {
    todo::write(c, |tx| {
        let commit = repo::commit(tx, commit_id)?
            .ok_or_else(|| CoreError::NotFound(format!("提交 {commit_id}")))?;
        if let Some(result) = commit.undo_result {
            return Ok(result);
        }
        let mut d = draft(tx, &commit.draft_id)?;
        if actions::calendar::is_calendar(&d.payload) {
            return Err(stale("系统日历操作不能撤销"));
        }
        let mut result = UndoResult::default();
        for record in commit.undo.iter().rev() {
            let item = d
                .payload
                .items()
                .iter()
                .find(|i| i.item_id == record.item_id)
                .ok_or_else(|| CoreError::Conflict("提交与草稿不一致".into()))?;
            if let Some(reason) = actions::undo(tx, item, record, author(&d.draft_id))? {
                d.settled_item_ids.push(item.item_id.clone());
                result.kept.push(KeptItem {
                    item_id: item.item_id.clone(),
                    title: item.title.clone(),
                    reason,
                });
            }
        }
        // 同一标签可能由多条待办共用，全部撤完再判断。
        for tag in commit.undo.iter().filter_map(|r| r.created_tag.as_ref()) {
            if !todo_repo::uses_tag(tx, &tag.id)? && sync_repo::clocks(tx, &tag.id)? == tag.clocks {
                tag_service::change(
                    tx,
                    &tag.id,
                    json!({"deleted":true}),
                    author(&d.draft_id),
                    "tag.delete",
                )?;
            }
        }
        let settled = matches!(&d.payload, DraftPayload::Items { items,.. }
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
    let mut session = session_metadata(c, id)?;
    for d in session.messages.iter_mut().filter_map(|m| m.draft.as_mut()) {
        if d.status == DraftStatus::Pending && actions::calendar::is_calendar(&d.payload) {
            actions::calendar::restore_card(c, &mut d.payload)?;
        }
    }
    for a in session.messages.iter_mut().flat_map(|m| &mut m.attachments) {
        if a.kind == dashboard_domain::AssistantAttachmentKind::Image {
            a.missing = files::read(c, &a.attachment_id).is_err();
        }
    }
    Ok(session)
}

/// CLI 只读数据库元数据，不读取文件，也不输出界面使用的 missing。
pub fn session_metadata(c: &Connection, id: &str) -> CoreResult<StoredSession> {
    with_snapshot(c, |tx| {
        let s = session(tx, id)?;
        let mut messages = repo::messages(tx, id, None)?;
        let mut cards: HashMap<_, _> = repo::cards(tx, id)?
            .into_iter()
            .map(|(d, a)| (d.message_id.clone(), (d, a)))
            .collect();
        for m in &mut messages {
            // 用户消息上的停止标记只给 recent_messages 用，界面和 CLI 不显示空过程。
            if m.role == MessageRole::User {
                m.process = None;
            }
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

/// 模型用的最近六批结果，最新在前。同一项重新确认后仅展示最新状态。
pub fn recent_card_outcomes(c: &Connection, id: &str) -> CoreResult<Vec<Vec<String>>> {
    let mut seen = HashSet::new();
    let mut outcomes = vec![];
    for batch in repo::recent_batches(c, id, 6)? {
        let mut rows = vec![];
        for (index, item) in batch.draft.payload.items().iter().enumerate() {
            if !batch.item_ids.contains(&item.item_id) || !seen.insert(item.item_id.clone()) {
                continue;
            }
            let status = if !batch.undone {
                "用户已确认"
            } else if batch.draft.settled_item_ids.contains(&item.item_id) {
                "撤销时保留"
            } else {
                "用户已撤销"
            };
            // 只带新建提议的标题。修改、完成等操作的标题可能来自已关闭的本地清单。
            let mut row = format!("第{}项 {}{}：{}", index + 1, item.verb, item.object, status);
            if item.action.ends_with(".create") {
                row.push_str(&format!("「{}」", item.title));
            }
            rows.push(row);
        }
        if !rows.is_empty() {
            outcomes.push(rows);
        }
    }
    Ok(outcomes)
}

#[derive(Debug, Clone, Serialize)]
pub struct HistoryMessage {
    #[serde(skip)]
    pub attachments: Vec<dashboard_domain::AssistantAttachment>,
    pub role: MessageRole,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<&'static str>,
}

pub fn recent_messages(c: &Connection, id: &str, limit: usize) -> CoreResult<Vec<HistoryMessage>> {
    with_snapshot(c, |tx| {
        session(tx, id)?;
        Ok(repo::messages(tx, id, Some(limit))?
            .into_iter()
            .map(|m| HistoryMessage {
                attachments: m.attachments,
                role: m.role,
                text: m.text,
                note: m
                    .process
                    .filter(|p| p.status == ProcessStatus::Stopped)
                    .map(|_| "用户中途停止"),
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
    let hashes = todo::write(c, |tx| {
        session(tx, id)?;
        let hashes = attachments::session_hashes(tx, id)?;
        remove(tx, id)?;
        Ok(hashes)
    })?;
    files::prune(c, hashes)
}

pub fn clear_sessions(c: &Connection) -> CoreResult<()> {
    let hashes = todo::write(c, |tx| {
        let mut hashes = std::collections::HashSet::new();
        for id in repo::session_ids(tx)? {
            hashes.extend(attachments::session_hashes(tx, &id)?);
            remove(tx, &id)?;
        }
        Ok(hashes)
    })?;
    files::prune(c, hashes)
}
