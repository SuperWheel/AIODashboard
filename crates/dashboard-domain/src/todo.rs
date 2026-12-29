use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TodoKind {
    #[default]
    Todo,
    Event,
}

/// 同步字段的规范格式。迁移补读与在线合并共用，非法值不推进时钟。
pub enum TodoKindField {
    Kind(TodoKind),
    Color(Option<String>),
    Reminders(Vec<i64>),
}

impl TodoKindField {
    pub const MAX_MINUTES: i64 = 366 * 1440;
    pub const MAX_REMINDERS: usize = 5;

    pub fn parse_color(text: &str) -> Option<String> {
        let rgb = text.strip_prefix('#')?;
        (rgb.len() == 6 && rgb.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| text.to_ascii_uppercase())
    }

    pub fn from_sync(field: &str, value: &serde_json::Value) -> Option<Self> {
        match field {
            "kind" if value.is_string() => {
                serde_json::from_value(value.clone()).ok().map(Self::Kind)
            }
            "color" if value.is_null() => Some(Self::Color(None)),
            "color" => Some(Self::Color(Some(Self::parse_color(value.as_str()?)?))),
            "reminders" => {
                let items = value.as_array()?;
                if items.len() > Self::MAX_REMINDERS {
                    return None;
                }
                let minutes = items
                    .iter()
                    .map(|item| item.as_i64())
                    .collect::<Option<Vec<_>>>()?;
                (minutes.iter().all(|m| (0..=Self::MAX_MINUTES).contains(m))
                    && minutes.windows(2).all(|pair| pair[0] < pair[1]))
                .then_some(Self::Reminders(minutes))
            }
            _ => None,
        }
    }
}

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

fn default_interval() -> u8 {
    1
}

/// 同步时三个分量共用一个字段时钟。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RepeatSpec {
    pub repeat: TodoRepeat,
    pub interval: u8,
    pub weekdays: Vec<u8>,
}

impl From<TodoRepeat> for RepeatSpec {
    fn from(repeat: TodoRepeat) -> Self {
        Self {
            repeat,
            interval: 1,
            weekdays: vec![],
        }
    }
}

impl RepeatSpec {
    pub fn sync_value(&self) -> serde_json::Value {
        if self.interval == 1 && self.weekdays.is_empty() {
            serde_json::json!(self.repeat)
        } else {
            serde_json::json!(self)
        }
    }

    /// 迁移和在线合并都拒绝不规范的对象，避免错误推进字段时钟。
    pub fn from_sync(value: &serde_json::Value) -> Option<Self> {
        if value.is_string() {
            return serde_json::from_value::<TodoRepeat>(value.clone())
                .ok()
                .map(Self::from);
        }
        if !value.is_object() || !value["repeat"].is_string() {
            return None;
        }
        let spec: Self = serde_json::from_value(value.clone()).ok()?;
        (spec.repeat != TodoRepeat::None
            && (1..=99).contains(&spec.interval)
            && (spec.repeat == TodoRepeat::Weekly || spec.weekdays.is_empty())
            && spec.weekdays.iter().all(|d| (1..=7).contains(d))
            && spec.weekdays.windows(2).all(|pair| pair[0] < pair[1]))
        .then_some(spec)
    }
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
    #[serde(default = "default_interval")]
    pub repeat_interval: u8,
    #[serde(default)]
    pub repeat_weekdays: Vec<u8>,
    pub location: String,
    pub remind_minutes: Option<i64>,
    // 协议 17 只返回旧字段。023 切片 2 升协议后再输出三个生效值。
    #[serde(default, skip_serializing)]
    pub kind: TodoKind,
    #[serde(default, skip_serializing)]
    pub color: Option<String>,
    #[serde(default, skip_serializing)]
    pub reminders: Vec<i64>,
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

impl Todo {
    pub fn repeat_spec(&self) -> RepeatSpec {
        RepeatSpec {
            repeat: self.repeat,
            interval: self.repeat_interval,
            weekdays: self.repeat_weekdays.clone(),
        }
    }

    pub fn set_repeat(&mut self, spec: RepeatSpec) {
        self.repeat = spec.repeat;
        self.repeat_interval = spec.interval;
        self.repeat_weekdays = spec.weekdays;
    }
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
