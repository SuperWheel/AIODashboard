use super::{EntryWrite, Guard, SystemCalendar, SystemEntry};
use crate::{
    connectors::{Access, SystemBridge},
    CoreResult,
};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct CalendarAccess {
    pub access: Access,
    pub write: Access,
    /// 手机上有日历应用登记了接收系统日历的提醒。为假时不能指望系统弹。
    #[serde(default)]
    pub rings: bool,
}

#[derive(Deserialize, Debug)]
pub struct EntryBatch {
    pub calendar: bool,
    pub live_count: usize,
    pub entries: Vec<SystemEntry>,
}

pub trait SystemCalendarWriter: SystemBridge {
    fn alarm_supported(&self) -> CoreResult<bool> {
        Ok(false)
    }
    fn permissions(&self) -> CoreResult<CalendarAccess>;
    fn request_access(&self, write: bool) -> CoreResult<CalendarAccess>;
    fn entries(&self, calendar: &SystemCalendar, ids: &[String]) -> CoreResult<EntryBatch>;
    fn days(&self, calendar_id: &str, all: bool) -> CoreResult<Vec<SystemEntry>>;
    fn marked(&self, calendar_id: &str) -> CoreResult<Vec<SystemEntry>>;
    fn insert(
        &self,
        calendar: &SystemCalendar,
        marker: &str,
        entry: &EntryWrite,
    ) -> CoreResult<String>;
    fn update(&self, guard: &Guard, entry: &EntryWrite) -> CoreResult<usize>;
    fn delete(&self, guard: &Guard) -> CoreResult<usize>;
    fn delete_once(&self, guard: &Guard, original_begin: i64) -> CoreResult<usize>;
    fn set_reminders(&self, guard: &Guard, add: &[i64], remove: &[String]) -> CoreResult<usize>;
    fn occurrence(&self, guard: &Guard, original_begin: i64) -> CoreResult<String>;
    fn set_alarm(&self, guard: &Guard, on: bool) -> CoreResult<Option<bool>>;
}
