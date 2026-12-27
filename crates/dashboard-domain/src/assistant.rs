use crate::{Hlc, Schedule};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssistantPage {
    Overview,
    Todo,
    Calendar,
    Stats,
    Settings,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DraftBefore {
    pub title: String,
    pub schedule: Schedule,
    pub effective: Schedule,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum DraftOp {
    Create,
    Update {
        target_id: String,
        before: Box<DraftBefore>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DraftItem {
    pub item_id: String,
    #[serde(flatten)]
    pub op: DraftOp,
    pub title: String,
    pub schedule: Schedule,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DraftPayload {
    Items { items: Vec<DraftItem> },
    Navigate { page: AssistantPage },
}

impl DraftPayload {
    pub fn items(&self) -> &[DraftItem] {
        match self {
            Self::Items { items } => items,
            Self::Navigate { .. } => &[],
        }
    }
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Items { .. } => "items",
            Self::Navigate { .. } => "navigate",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DraftStatus {
    Pending,
    Superseded,
    Committed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssistantDraft {
    pub draft_id: String,
    pub session_id: String,
    pub message_id: String,
    #[serde(flatten)]
    pub payload: DraftPayload,
    pub status: DraftStatus,
    pub settled_item_ids: Vec<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeptItem {
    pub item_id: String,
    pub title: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UndoResult {
    pub kept: Vec<KeptItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoItem {
    pub item_id: String,
    pub todo_id: String,
    pub before: Option<DraftBefore>,
    pub clocks: BTreeMap<String, Hlc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommitResult {
    pub commit_id: String,
    pub item_ids: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssistantCommit {
    #[serde(flatten)]
    pub result: CommitResult,
    pub draft_id: String,
    pub undo: Vec<UndoItem>,
    pub created_at: DateTime<Utc>,
    pub undone_at: Option<DateTime<Utc>>,
    pub undo_result: Option<UndoResult>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssistantSource {
    Typed,
    Voice,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MessageRole {
    User,
    Assistant,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssistantMessage {
    pub message_id: String,
    pub session_id: String,
    pub role: MessageRole,
    pub source: Option<AssistantSource>,
    pub text: String,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub draft: Option<AssistantDraft>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<CommitResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssistantSession {
    pub session_id: String,
    pub title: String,
    pub engine_session_id: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredSession {
    pub session_id: String,
    pub title: String,
    pub messages: Vec<AssistantMessage>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TagTone {
    Result,
    Status,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionTag {
    pub tone: TagTone,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSummary {
    pub session_id: String,
    pub title: String,
    pub updated_at: DateTime<Utc>,
    pub tags: Vec<SessionTag>,
}
