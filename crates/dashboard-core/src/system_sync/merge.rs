use super::{Alerts, Content, Note, ReadBack, Series, Time};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Field {
    Title,
    Time,
    Location,
    Repeat,
    Reminders,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Conflict {
    Title(String),
    Time(Time),
    Location(String),
    Repeat(Option<Series>),
    Reminders(Alerts),
}

impl Field {
    pub fn copy(self, source: &Content, target: &mut Content) {
        match self {
            Self::Title => target.title.clone_from(&source.title),
            Self::Time => target.time = source.time,
            Self::Location => target.location.clone_from(&source.location),
            Self::Repeat => target.repeat.clone_from(&source.repeat),
            Self::Reminders => target.reminders.clone_from(&source.reminders),
        }
    }

    pub(super) fn value(self, c: &Content) -> Conflict {
        match self {
            Self::Title => Conflict::Title(c.title.clone()),
            Self::Time => Conflict::Time(c.time),
            Self::Location => Conflict::Location(c.location.clone()),
            Self::Repeat => Conflict::Repeat(c.repeat.clone()),
            Self::Reminders => Conflict::Reminders(c.reminders.clone()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Merge {
    pub to_aio: Vec<Field>,
    pub to_system: Vec<Field>,
    pub new_base: Content,
    pub conflicts: Vec<Conflict>,
    pub notes: Vec<Note>,
}

// 两边各自合法，交叉取值后却可能把起点移到首次出现之后。
fn incompatible_series(base: &Content, ours: &Content, theirs: &Content) -> bool {
    if ours.time == theirs.time || ours.repeat == theirs.repeat {
        return false;
    }
    let (time, repeat) = match (ours.time == base.time, ours.repeat == base.repeat) {
        (true, false) => (theirs.time, &ours.repeat),
        (false, true) => (ours.time, &theirs.repeat),
        _ => return false,
    };
    repeat.as_ref().is_some_and(|r| r.rule_at(time).is_err())
}

pub fn merge(base: &Content, ours: &Content, theirs: &ReadBack) -> Merge {
    use Field::*;
    let mut result = Merge {
        to_aio: vec![],
        to_system: vec![],
        new_base: base.clone(),
        conflicts: vec![],
        notes: theirs.notes.clone(),
    };
    let keep_pair = incompatible_series(base, ours, &theirs.content);
    for f in [Title, Time, Location, Repeat, Reminders] {
        if matches!(f, Time | Repeat) && theirs.notes.contains(&Note::UnsupportedRule) {
            continue;
        }
        let before = f.value(base);
        let local = f.value(ours);
        let remote = f.value(&theirs.content);
        if local == remote {
            f.copy(ours, &mut result.new_base);
        } else if local == before && !(keep_pair && matches!(f, Time | Repeat)) {
            result.to_aio.push(f);
            f.copy(&theirs.content, &mut result.new_base);
        } else {
            if remote != before {
                result.conflicts.push(remote)
            }
            // 截断过的文字不能再覆盖系统里的原文。
            if (f == Title && theirs.notes.contains(&Note::LongTitle))
                || (f == Location && theirs.notes.contains(&Note::MultilineLocation))
            {
                continue;
            }
            result.to_system.push(f);
            f.copy(ours, &mut result.new_base);
        }
    }
    result
}

#[derive(Default, Clone, Serialize, Deserialize)]
pub struct Recent(VecDeque<(DateTime<Utc>, Content)>);

impl Recent {
    pub fn record(&mut self, value: Content, now: DateTime<Utc>) {
        self.0.push_front((now, value));
        self.0.truncate(10);
    }
    pub fn is_late(&self, value: &Content, now: DateTime<Utc>) -> bool {
        self.0.iter().take(10).any(|(time, c)| {
            c == value && (Duration::zero()..Duration::minutes(10)).contains(&(now - *time))
        })
    }
}
