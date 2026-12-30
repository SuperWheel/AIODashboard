use super::{reminder_delta, EntryWrite, ReminderDelta, SystemEntry, SystemReminder};
use chrono::{DateTime, Duration, Utc};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Retry {
    At(DateTime<Utc>),
    Foreground,
}

pub fn retry_after_failure(failures: u32, now: DateTime<Utc>) -> Retry {
    let delay = match failures {
        1 => 1,
        2 => 5,
        3 => 30,
        _ => return Retry::Foreground,
    };
    now.checked_add_signed(Duration::minutes(delay))
        .map_or(Retry::Foreground, Retry::At)
}

#[derive(Debug, Clone, Copy, serde::Serialize, PartialEq, Eq)]
pub enum Change {
    Local,
    Remote { received_at: DateTime<Utc> },
}

pub fn write_due(change: Change, now: DateTime<Utc>) -> bool {
    match change {
        Change::Local => true,
        Change::Remote { received_at } => now - received_at >= Duration::minutes(10),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LocalDeletion {
    UnlinkOnly { reason: &'static str },
    CheckGuard,
}

pub fn local_deletion(entry: &SystemEntry) -> LocalDeletion {
    if entry.has_guests {
        LocalDeletion::UnlinkOnly {
            reason: "删除日程可能会通知参与人。AIOlist 只解除关联，保留系统日程。如需删除，请到系统日历操作。",
        }
    } else {
        LocalDeletion::CheckGuard
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Registration<'a> {
    pub device: &'a str,
    pub server_seq: u64,
    pub registered_at: DateTime<Utc>,
    pub takeover: bool,
}

#[derive(Debug, Clone, Copy)]
pub enum Coordination<'a> {
    Standalone,
    Offline,
    Synced {
        device: &'a str,
        registrations: &'a [Registration<'a>],
    },
}

#[derive(Debug, Clone, Copy)]
pub struct Found<'a> {
    pub entry: &'a SystemEntry,
    pub server_seq: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Creation {
    Insert,
    Claim {
        event_id: String,
        remove: Vec<String>,
    },
    Register,
    RegisterTakeover,
    Wait,
    Review,
}

fn owner(coord: Coordination<'_>, now: DateTime<Utc>) -> Creation {
    let (device, registrations) = match coord {
        Coordination::Standalone => return Creation::Insert,
        Coordination::Offline => return Creation::Wait,
        Coordination::Synced {
            device,
            registrations,
        } => (device, registrations),
    };
    let Some(first) = registrations
        .iter()
        .filter(|r| !r.takeover)
        .min_by_key(|r| r.server_seq)
    else {
        return Creation::Register;
    };
    let timeout = Duration::hours(24);
    // 接手也要先登记，不能把最初竞选失败的登记直接当作接手。
    let takeover = registrations
        .iter()
        .filter(|r| {
            r.takeover
                && r.device != first.device
                && r.server_seq > first.server_seq
                && r.registered_at - first.registered_at >= timeout
                && r.registered_at <= now
        })
        .min_by_key(|r| r.server_seq);
    if takeover.unwrap_or(first).device == device {
        Creation::Insert
    } else if takeover.is_none() && now - first.registered_at >= timeout {
        Creation::RegisterTakeover
    } else {
        Creation::Wait
    }
}

pub(super) fn item(marker: &str) -> Option<&str> {
    let (link, item) = marker
        .strip_prefix("aiolist://system/")?
        .split_once("?item=")?;
    (!link.is_empty() && !item.is_empty() && !item.contains(['&', '?', '#'])).then_some(item)
}

fn claim(entry: &SystemEntry, remove: Vec<String>) -> Creation {
    Creation::Claim {
        event_id: entry.event_id.clone(),
        remove,
    }
}

// 只给同一个同步服务、同一条内容和目标日历的登记排先后。删除候选还须逐条通过 allowed。
pub fn creation(
    calendar_id: &str,
    marker: &str,
    expected: &EntryWrite,
    found: &[Found<'_>],
    coord: Coordination<'_>,
    now: DateTime<Utc>,
) -> Creation {
    let Some(id) = item(marker) else {
        return Creation::Review;
    };
    let shared = matches!(coord, Coordination::Synced { .. });
    let mut marked = Vec::new();
    let mut exact = Vec::new();
    for hit in found {
        let e = hit.entry;
        if e.calendar_id != calendar_id || e.deleted || e.cancelled {
            continue;
        }
        match e.marker.as_deref().filter(|s| !s.is_empty()) {
            Some(m) if m == marker || shared && item(m) == Some(id) => marked.push(hit),
            None if shared
                && e.title == expected.title
                && e.begin == expected.begin
                && e.finish().is_some()
                && e.finish() == expected.finish() =>
            {
                exact.push(e)
            }
            _ => {}
        }
    }
    if marked.len() > 1 {
        // 编号和查询顺序都不能证明谁先登记，缺少顺序就不自动删除。
        marked.sort_by_key(|h| h.server_seq);
        if marked
            .iter()
            .any(|h| h.server_seq.is_none() || h.entry.event_id.is_empty())
            || marked
                .windows(2)
                .any(|pair| pair[0].server_seq == pair[1].server_seq)
        {
            return Creation::Review;
        }
        let keep = marked[0].entry;
        let mut remove = Vec::new();
        for hit in &marked[1..] {
            let e = hit.entry;
            if e.has_guests || e.event_id == keep.event_id || remove.contains(&e.event_id) {
                return Creation::Review;
            }
            remove.push(e.event_id.clone());
        }
        return claim(keep, remove);
    }
    if let Some(hit) = marked.first() {
        return claim(hit.entry, vec![]);
    }
    match exact.as_slice() {
        [e] => claim(e, vec![]),
        [] => owner(coord, now),
        _ => Creation::Review,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReminderTarget {
    Single,
    Occurrence { original_begin: i64 },
}

#[derive(Debug, Clone, Copy)]
pub struct Completion {
    pub target: ReminderTarget,
    // 全天传入当地零点对应的时刻，不能拿存储日期用的 UTC 零点算提醒。
    pub start: DateTime<Utc>,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReminderChange {
    pub target: ReminderTarget,
    pub delta: ReminderDelta,
}

pub fn completion_reminders(
    job: Completion,
    current: &[SystemReminder],
    managed_ids: &[String],
    target: &[i64],
    now: DateTime<Utc>,
) -> Option<ReminderChange> {
    let pending = |minutes: i64| {
        minutes != -1
            && Duration::try_minutes(minutes)
                .and_then(|d| job.start.checked_sub_signed(d))
                .is_some_and(|at| at > now)
    };
    let delta = if job.done {
        let remove = current
            .iter()
            .filter(|r| r.alert && managed_ids.contains(&r.id) && pending(r.minutes))
            .map(|r| r.id.clone())
            .collect();
        ReminderDelta {
            add: vec![],
            remove,
        }
    } else {
        let mut delta = reminder_delta(current, managed_ids, target);
        delta.add.retain(|&v| pending(v));
        // 取消完成只恢复缺少的提醒，不清除过往记录。
        delta.remove.clear();
        delta
    };
    (!delta.add.is_empty() || !delta.remove.is_empty()).then_some(ReminderChange {
        target: job.target,
        delta,
    })
}
