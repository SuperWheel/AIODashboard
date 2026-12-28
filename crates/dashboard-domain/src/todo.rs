use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TodoStatus {
    Open,
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DayPeriod {
    Morning,
    Afternoon,
    Evening,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScheduleStart {
    pub day: Option<String>,
    pub time: Option<String>,
    pub period: Option<DayPeriod>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScheduleEnd {
    pub day: Option<String>,
    pub time: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Schedule {
    pub start: Option<ScheduleStart>,
    pub end: Option<ScheduleEnd>,
    pub all_day: bool,
}

impl Schedule {
    pub fn on(day: &str) -> Self {
        Self {
            start: Some(ScheduleStart {
                day: Some(day.into()),
                ..Default::default()
            }),
            ..Default::default()
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tag {
    pub id: String,
    pub name: String,
    pub color: String,
    pub sort_order: f64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub deleted_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TodoRepeat {
    #[default]
    None,
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TodoOccurrence {
    pub completed_at: DateTime<Utc>,
    pub completed_day: String,
    pub schedule: Schedule,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Todo {
    pub id: String,
    pub title: String,
    pub notes: String,
    pub schedule: Schedule,
    #[serde(default)]
    pub repeat: TodoRepeat,
    pub location: String,
    pub remind_minutes: Option<i64>,
    pub tag_id: Option<String>,
    pub parent_id: Option<String>,
    pub status: TodoStatus,
    pub completed_at: Option<DateTime<Utc>>,
    pub completed_day: Option<String>,
    pub sort_order: f64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub deleted_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttachmentKind {
    Link,
    Image,
}

/// 附件元数据在同步时作为一个不可拆分的字段。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttachmentMeta {
    pub todo_id: String,
    pub kind: AttachmentKind,
    pub url: Option<String>,
    pub title: Option<String>,
    pub blob_sha256: Option<String>,
    pub mime: Option<String>,
    pub size_bytes: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TodoAttachment {
    pub id: String,
    #[serde(flatten)]
    pub meta: AttachmentMeta,
    pub sort_order: f64,
    pub created_at: DateTime<Utc>,
    pub deleted_at: Option<DateTime<Utc>>,
}

/// 定宽物理毫秒、逻辑计数、设备号。字典序即全序。
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Hlc(pub String);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SyncOp {
    pub op_id: String,
    pub device_id: String,
    pub hlc: Hlc,
    pub entity_type: String,
    pub entity_id: String,
    pub patch: serde_json::Value,
    pub server_seq: Option<i64>,
    pub created_at: DateTime<Utc>,
}
