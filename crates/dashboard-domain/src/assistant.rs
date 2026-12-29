use crate::{Hlc, Process};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardField {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub field_type: String,
    pub value: Value,
    pub text: String,
    pub before: Value,
    pub before_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardItem {
    pub item_id: String,
    pub action: String,
    pub object: String,
    pub verb: String,
    pub title: String,
    pub target_id: Option<String>,
    pub tag: Option<String>,
    pub url: Option<String>,
    pub fields: Vec<CardField>,
    #[serde(skip_serializing, default)]
    pub args: Value,
    #[serde(skip_serializing, default)]
    pub before: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultRow {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    pub title: String,
    pub text: Option<String>,
    pub url: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultHeadline {
    pub value: String,
    pub unit: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultCard {
    pub result_id: String,
    pub action: String,
    pub title: String,
    pub headline: Option<ResultHeadline>,
    pub rows: Vec<ResultRow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total: Option<usize>,
    pub more: usize,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DraftPayload {
    Items {
        template: String,
        items: Vec<CardItem>,
    },
    Link {
        template: String,
        url: String,
        label: String,
        detail: Option<String>,
    },
    Blocked {
        template: String,
        title: Option<String>,
        reason: String,
        url: String,
        label: String,
    },
}
impl DraftPayload {
    pub fn items(&self) -> &[CardItem] {
        match self {
            Self::Items { items, .. } => items,
            _ => &[],
        }
    }
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Items { .. } => "items",
            Self::Link { .. } => "link",
            Self::Blocked { .. } => "blocked",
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
pub struct CreatedTag {
    pub id: String,
    pub clocks: BTreeMap<String, Hlc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TodoUndo {
    pub id: String,
    pub before: Value,
    pub clocks: BTreeMap<String, Hlc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoItem {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub created_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub todo_changes: Vec<TodoUndo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_tag: Option<CreatedTag>,
    pub item_id: String,
    pub entity_id: String,
    pub written_at: BTreeMap<String, DateTime<Utc>>,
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
pub struct AssistantAttachment {
    pub attachment_id: String,
    pub kind: AssistantAttachmentKind,
    pub name: String,
    pub mime: String,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub missing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AssistantAttachmentKind {
    Image,
    Text,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssistantMessage {
    #[serde(default)]
    pub attachments: Vec<AssistantAttachment>,
    pub message_id: String,
    pub session_id: String,
    pub role: MessageRole,
    pub source: Option<AssistantSource>,
    pub text: String,
    pub results: Vec<ResultCard>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process: Option<Process>,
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
