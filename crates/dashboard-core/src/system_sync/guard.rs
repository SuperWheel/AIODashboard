use super::{SystemCalendar, SystemEntry};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Proof {
    Marker(String),
    Seen { title: String, begin: i64, end: i64 },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Guard {
    pub event_id: String,
    pub calendar_id: String,
    pub account_type: String,
    pub account_name: String,
    pub calendar_name: String,
    pub proof: Proof,
}

#[derive(Clone, Copy)]
pub struct WrittenGuard<'a>(&'a Guard);

impl Guard {
    pub fn written(&self) -> Option<WrittenGuard<'_>> {
        match &self.proof {
            Proof::Marker(m) if !m.is_empty() => Some(WrittenGuard(self)),
            _ => None,
        }
    }
}

// 队列只能收到 Automatic 和 WrittenGuard，不能把用户看过的标题当成标记。
#[derive(Debug, Clone, Copy)]
pub enum Automatic {
    Update,
    Delete,
}

#[derive(Debug, Clone, Copy)]
pub enum Converted {
    Update,
    RemoveOwnReminders,
}

// 确认只消费一次，不参与队列序列化。
pub struct ConfirmedDelete(Guard);
impl ConfirmedDelete {
    pub(super) fn shown(&self) -> &Guard {
        &self.0
    }
    pub fn by_user(shown: &Guard) -> Option<Self> {
        matches!(shown.proof, Proof::Seen { .. }).then(|| Self(shown.clone()))
    }
}

mod sealed {
    pub trait Sealed {}
    impl Sealed for super::Automatic {}
    impl Sealed for super::Converted {}
    impl Sealed for super::ConfirmedDelete {}
}

pub trait Action<'a>: sealed::Sealed {
    type Evidence;
    fn check(self, proof: Self::Evidence, entry: &SystemEntry) -> Option<&'a Guard>;
}
impl<'a> Action<'a> for Automatic {
    type Evidence = WrittenGuard<'a>;
    fn check(self, proof: Self::Evidence, entry: &SystemEntry) -> Option<&'a Guard> {
        let guard = proof.0;
        match &guard.proof {
            Proof::Marker(m) if !entry.has_guests && entry.marker.as_ref() == Some(m) => {
                Some(guard)
            }
            _ => None,
        }
    }
}

fn seen(g: &Guard, e: &SystemEntry) -> bool {
    matches!(&g.proof,Proof::Seen{title,begin,end} if title==&e.title&& *begin==e.begin && Some(*end)==e.finish())
}
impl<'a> Action<'a> for Converted {
    type Evidence = &'a Guard;
    fn check(self, g: Self::Evidence, e: &SystemEntry) -> Option<&'a Guard> {
        (!e.has_guests && seen(g, e)).then_some(g)
    }
}
impl<'a> Action<'a> for ConfirmedDelete {
    type Evidence = &'a Guard;
    fn check(self, g: Self::Evidence, e: &SystemEntry) -> Option<&'a Guard> {
        // 即使用户已确认，系统仍可能向参与人发送取消通知。
        if e.has_guests {
            return None;
        }
        let same_item = self.0.event_id == g.event_id
            && self.0.calendar_id == g.calendar_id
            && self.0.account_type == g.account_type
            && self.0.account_name == g.account_name
            && self.0.calendar_name == g.calendar_name;
        let verified = match &g.proof {
            Proof::Marker(m) => !m.is_empty() && e.marker.as_ref() == Some(m),
            Proof::Seen { .. } => self.0 == *g,
        };
        (same_item && verified && seen(&self.0, e)).then_some(g)
    }
}

/// ```compile_fail
/// use dashboard_core::system_sync::*;
/// fn queue(g:&Guard,c:&SystemCalendar,e:&SystemEntry) {
///     allowed(Automatic::Delete, g, (c,e));
/// }
/// ```
pub fn allowed<'a, A: Action<'a>>(
    action: A,
    guard: A::Evidence,
    (calendar, entry): (&SystemCalendar, &SystemEntry),
) -> bool {
    let Some(g) = action.check(guard, entry) else {
        return false;
    };
    calendar.writable
        && !entry.deleted
        && !entry.cancelled
        && !g.event_id.is_empty()
        && !g.calendar_id.is_empty()
        && g.event_id == entry.event_id
        && g.calendar_id == entry.calendar_id
        && g.calendar_id == calendar.id
        && g.account_type == calendar.account_type
        && g.account_name == calendar.account_name
        && g.calendar_name == calendar.name
}
