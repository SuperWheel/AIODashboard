use chrono::{DateTime, Duration, Utc};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Observation {
    Live,
    Missing,
    Deleted,
    OccurrenceRemoved,
    Unreadable,
}

#[derive(Debug, Clone)]
pub struct CalendarRead {
    pub permission: bool,
    pub query_ok: bool,
    pub account: bool,
    pub calendar: bool,
    pub live_count: usize,
    // 未覆盖的编号和成功查过但没有结果的编号必须区分。
    pub by_id: BTreeMap<String, Observation>,
}

#[derive(Debug, Clone)]
pub struct Link {
    pub event_id: String,
    pub ended_at: Option<DateTime<Utc>>,
    pub suspect_since: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Presence {
    Unavailable,
    Disconnected,
    Blank,
    Live,
    Suspect(DateTime<Utc>),
    ConfirmedDeleted,
    FlaggedDeleted,
    Ask,
    PendingBatch,
    Archived,
    OccurrenceRemoved,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BulkChoice {
    Delete,
    KeepAndRewrite,
}

impl Presence {
    pub fn resolve(self, choice: BulkChoice) -> Option<BulkChoice> {
        (self == Self::Ask).then_some(choice)
    }

    pub fn suspect_since(self) -> Option<DateTime<Utc>> {
        if let Self::Suspect(t) = self {
            Some(t)
        } else {
            None
        }
    }
}

pub fn presence(
    read: &CalendarRead,
    links: &[Link],
    now: DateTime<Utc>,
) -> BTreeMap<String, Presence> {
    use Presence::*;
    let mut ids = BTreeSet::new();
    let stop = if !read.permission || !read.query_ok {
        Some(Unavailable)
    } else if !read.account || !read.calendar {
        Some(Disconnected)
    } else if read.live_count == 0 {
        Some(Blank)
    } else if read.by_id.values().any(|v| *v == Observation::Unreadable)
        || links.iter().any(|l| {
            l.event_id.is_empty()
                || !ids.insert(&l.event_id)
                || !read.by_id.contains_key(&l.event_id)
        })
    {
        Some(Unavailable)
    } else {
        None
    };
    let mut results = BTreeMap::new();
    for link in links {
        let status = if let Some(reason) = stop {
            reason
        } else if link
            .ended_at
            .is_some_and(|end| now - end > Duration::days(30))
        {
            Archived
        } else {
            match read.by_id.get(&link.event_id) {
                Some(Observation::Live) => Live,
                Some(Observation::OccurrenceRemoved) => OccurrenceRemoved,
                Some(Observation::Deleted) => FlaggedDeleted,
                Some(Observation::Missing) => {
                    let first = link.suspect_since.filter(|&t| t <= now).unwrap_or(now);
                    if now - first >= Duration::seconds(10) {
                        ConfirmedDeleted
                    } else {
                        Suspect(first)
                    }
                }
                _ => Unavailable,
            }
        };
        results.insert(link.event_id.clone(), status);
    }
    let gone = |v: Presence| matches!(v, ConfirmedDeleted | FlaggedDeleted);
    let count = results.values().filter(|&&v| gone(v)).count();
    let suspects = results.values().filter(|v| matches!(v, Suspect(_))).count();
    // 同一批可能同时出现软删除和硬删除，等后者复查后再一起处理。
    if count + suspects >= 3 {
        for v in results.values_mut().filter(|v| gone(**v)) {
            *v = if count >= 3 { Ask } else { PendingBatch };
        }
    }
    results
}
