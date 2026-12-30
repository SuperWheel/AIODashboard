use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Access {
    Granted,
    Unasked,
    Denied,
    Blocked,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectorState {
    Off,
    On,
    NeedsPermission,
    MobileOnly,
    Error,
    Unsupported,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SystemCalendar {
    pub id: String,
    pub account_type: String,
    pub account_name: String,
    pub name: String,
    pub color: String,
    pub writable: bool,
    pub visible: bool,
    pub primary: bool,
    #[serde(default)]
    pub birthday: bool,
}

#[derive(Serialize)]
pub struct SystemEvent {
    pub key: String,
    pub event_id: String,
    pub calendar_id: String,
    pub calendar_name: String,
    pub title: String,
    pub location: Option<String>,
    pub color: String,
    pub all_day: bool,
    pub start_day: String,
    pub start_time: Option<String>,
    pub end_day: String,
    pub end_time: Option<String>,
    pub begin: i64,
    pub end: i64,
    pub state: &'static str,
}
