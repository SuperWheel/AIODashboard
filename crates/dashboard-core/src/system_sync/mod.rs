//! 系统日历同步的换算、核对和执行。
mod items;
pub use items::LocalItems;
mod engine;
pub use engine::*;
mod writer;
pub use writer::*;
mod batch;
mod entry;
mod guard;
mod merge;
mod presence;
mod queue;
mod remind;
mod rrule;
#[cfg(test)]
mod tests;

pub use batch::*;
pub use dashboard_domain::system::SystemCalendar;
pub use entry::*;
pub use guard::*;
pub use merge::*;
pub use presence::*;
pub use queue::*;
pub use remind::*;
pub use rrule::*;

use chrono::{NaiveDate, NaiveDateTime, NaiveTime};
use dashboard_domain::{RepeatSpec, SpecialDayKind};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Content {
    pub title: String,
    pub time: Time,
    pub location: String,
    pub repeat: Option<Series>,
    pub reminders: Alerts,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Time {
    Todo {
        day: Option<NaiveDate>,
        clock: Option<NaiveTime>,
    },
    Timed {
        start: NaiveDateTime,
        end: NaiveDateTime,
    },
    AllDay {
        start: NaiveDate,
        end: NaiveDate,
    },
    Special {
        kind: SpecialDayKind,
        day: NaiveDate,
    },
}

impl Time {
    fn start(self) -> Option<NaiveDate> {
        match self {
            Self::Todo { day, .. } => day,
            Self::Timed { start, .. } => Some(start.date()),
            Self::AllDay { start, .. } | Self::Special { day: start, .. } => Some(start),
        }
    }
    fn all_day(self) -> bool {
        !matches!(self, Self::Timed { .. } | Self::Todo { clock: Some(_), .. })
    }
    fn birthday(self) -> bool {
        matches!(
            self,
            Self::Special {
                kind: SpecialDayKind::Birthday,
                ..
            }
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Series {
    pub spec: RepeatSpec,
    // 首次写出的那一天可能已经被短月截断。
    pub anchor: NaiveDate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Alerts {
    pub minutes: Vec<i64>,
    pub alarm: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Note {
    FebruaryGap,
    UnsupportedRule,
    LongTitle,
    MultilineLocation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Skip {
    Undated,
    Countdown,
    InvalidTime,
    InvalidRepeat,
    InvalidReminders,
    Done,
    Child,
    Past,
    Duplicate,
}
