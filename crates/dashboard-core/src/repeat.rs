//! 库中只存起点和完成记录。所有序号从起点算，短月截断不影响下一次。
use crate::{
    logical_day::parse_day,
    schedule, special_day,
    todo_view::{Occurrence, OccurrenceState, TodoNode},
    CoreError, CoreResult,
};
use chrono::{Datelike, Days, Months, NaiveDate};
use dashboard_domain::{Schedule, TodoOccurrence, TodoRepeat, TodoStatus};
use dashboard_storage::todo_repo::TodoRow;
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[derive(Clone, Copy)]
pub struct Rule {
    start: NaiveDate,
    length: Days,
    repeat: TodoRepeat,
}

impl Rule {
    pub fn new(repeat: TodoRepeat, s: &Schedule, child: bool) -> CoreResult<Option<Self>> {
        let (limit, label) = match repeat {
            TodoRepeat::None => return Ok(None),
            TodoRepeat::Daily => (1, "每天"),
            TodoRepeat::Weekly => (7, "每周"),
            TodoRepeat::Monthly => (28, "每月"),
            TodoRepeat::Yearly => (365, "每年"),
        };
        if child {
            return Err(CoreError::Validation("子任务不能设置重复".into()));
        }
        let (a, b) =
            schedule::dates(s).ok_or_else(|| CoreError::Validation("重复待办必须有日期".into()))?;
        schedule::validate(s, false)?;
        let start = parse_day(a)?;
        let span = (parse_day(b)? - start).num_days();
        if !(0..limit).contains(&span) {
            return Err(CoreError::Validation(format!(
                "{label}重复的安排不能超过 {limit} 天"
            )));
        }
        Ok(Some(Self {
            start,
            repeat,
            length: Days::new(span as u64),
        }))
    }

    pub(crate) fn of(t: &TodoRow) -> Option<Self> {
        Self::new(t.repeat, &t.schedule, t.parent_id.is_some())
            .ok()
            .flatten()
    }

    /// 面板保存时仍以打开时的那次为准，避免跨零点误改起点。
    pub fn origin(
        self,
        displayed: NaiveDate,
        submitted: &Schedule,
        repeat: TodoRepeat,
    ) -> CoreResult<Schedule> {
        if repeat == self.repeat
            && schedule::dates(submitted).is_some_and(|(first, _)| first == displayed.to_string())
        {
            at(submitted, displayed, self.start)
        } else {
            Ok(submitted.clone())
        }
    }

    pub fn nth(self, n: u32) -> Option<NaiveDate> {
        let d = match self.repeat {
            TodoRepeat::None => return None,
            TodoRepeat::Daily => self.start.checked_add_days(Days::new(n.into())),
            TodoRepeat::Weekly => self.start.checked_add_days(Days::new(u64::from(n) * 7)),
            TodoRepeat::Monthly => self.start.checked_add_months(Months::new(n)),
            TodoRepeat::Yearly if n <= 9999 => {
                special_day::anniversary(self.start, self.start.year() + n as i32)
            }
            TodoRepeat::Yearly => None,
        }?;
        (d.checked_add_days(self.length)?.year() <= 9999).then_some(d)
    }

    /// 当期（尚未开始时为第一次）。月、年按日历差估算，最多回退一次。
    fn index(self, d: NaiveDate) -> u32 {
        if d <= self.start {
            return 0;
        }
        let years = (d.year() - self.start.year()) as u32;
        let n = match self.repeat {
            TodoRepeat::None => 0,
            TodoRepeat::Daily => (d - self.start).num_days() as u32,
            TodoRepeat::Weekly => (d - self.start).num_days() as u32 / 7,
            TodoRepeat::Monthly => years * 12 + d.month() - self.start.month(),
            TodoRepeat::Yearly => years,
        };
        if self.nth(n).is_some_and(|v| v <= d) {
            n
        } else {
            n.saturating_sub(1)
        }
    }

    pub fn due(self, d: NaiveDate) -> NaiveDate {
        self.nth(self.index(d)).unwrap_or(self.start)
    }

    pub fn after(self, d: NaiveDate) -> Option<NaiveDate> {
        if d < self.start {
            Some(self.start)
        } else {
            self.nth(self.index(d) + 1)
        }
    }

    pub fn contains(self, d: NaiveDate) -> bool {
        self.due(d) == d
    }

    pub fn current(
        self,
        today: NaiveDate,
        mut done: impl FnMut(NaiveDate) -> CoreResult<bool>,
    ) -> CoreResult<Option<NaiveDate>> {
        let mut day = Some(self.due(today));
        while let Some(d) = day {
            if !done(d)? {
                break;
            }
            day = self.after(d);
        }
        Ok(day)
    }

    pub fn between(self, a: NaiveDate, b: NaiveDate) -> impl Iterator<Item = NaiveDate> {
        (self.index(a)..)
            .map_while(move |i| self.nth(i))
            .take_while(move |d| *d <= b)
            .filter(move |d| *d >= a)
    }
}

/// 起点与面板中的那次互换时，只需交换 from 和 to。
pub fn at(s: &Schedule, from: NaiveDate, to: NaiveDate) -> CoreResult<Schedule> {
    let shifted = schedule::shifted(s, (to - from).num_days())?;
    if let Some((a, b)) = schedule::dates(&shifted) {
        schedule::validate_day(a)?;
        schedule::validate_day(b)?;
    }
    Ok(shifted)
}

pub(crate) type Records = HashMap<String, BTreeMap<NaiveDate, TodoOccurrence>>;

#[derive(Clone, Copy)]
pub(crate) enum Window<'a> {
    Current,
    Calendar(&'a str, &'a str),
    Range(&'a str, &'a str),
    Stats(&'a str, &'a str),
}

pub(crate) struct Family {
    pub root: TodoRow,
    pub children: Vec<TodoRow>,
}

impl Family {
    pub fn rows(&self) -> impl Iterator<Item = &TodoRow> {
        std::iter::once(&self.root).chain(&self.children)
    }

    pub fn days(
        &self,
        window: Window<'_>,
        current: Option<NaiveDate>,
        records: &Records,
    ) -> CoreResult<BTreeSet<NaiveDate>> {
        let mut days = BTreeSet::new();
        days.extend(current);
        if matches!(window, Window::Current) {
            return Ok(days);
        }
        for row in self.rows() {
            if let Some(map) = records.get(&row.id) {
                days.extend(map.keys().copied());
            }
        }
        if let (Window::Calendar(from, to), Some(rule)) = (window, Rule::of(&self.root)) {
            let (from, to) = (parse_day(from)?, parse_day(to)?);
            // 子任务可以提前很多天。分别反推各自的窗口，避免把中间的次数全展开。
            for row in self.rows() {
                if let Some((a, b)) = schedule::dates(&row.schedule) {
                    let first = from - (parse_day(b)? - rule.start);
                    let last = to - (parse_day(a)? - rule.start);
                    days.extend(rule.between(first, last));
                }
            }
        }
        Ok(days)
    }

    pub fn expand(
        &self,
        window: Window<'_>,
        current: Option<NaiveDate>,
        days: BTreeSet<NaiveDate>,
        records: &Records,
    ) -> CoreResult<Vec<TodoNode>> {
        let rule = Rule::of(&self.root);
        let mut nodes = vec![];
        if rule.is_none() {
            let mut root = plain(&self.root);
            root.children = self.children.iter().map(plain).collect();
            nodes.push(root);
        }
        for day in days {
            let record = |r: &TodoRow| records.get(&r.id).and_then(|m| m.get(&day));
            let done = record(&self.root);
            let active = rule.filter(|r| r.contains(day));
            if done.is_none()
                && Some(day) != current
                && !matches!(window, Window::Stats(..) | Window::Calendar(..))
            {
                continue;
            }
            if done.is_none() && active.is_none() && !matches!(window, Window::Stats(..)) {
                continue;
            }
            let state = match current {
                Some(d) if day == d => OccurrenceState::Current,
                Some(d) if day > d => OccurrenceState::Upcoming,
                _ => OccurrenceState::Missed,
            };
            let make = |row: &TodoRow| -> CoreResult<TodoNode> {
                let mut node = plain(row);
                let t = &mut node.todo;
                let mut occurrence = Occurrence {
                    day: day.to_string(),
                    state,
                };
                if let Some(v) = record(row) {
                    t.status = TodoStatus::Done;
                    t.schedule = v.schedule.clone();
                    t.completed_at = Some(v.completed_at);
                    t.completed_day = Some(v.completed_day.clone());
                    occurrence.state = OccurrenceState::Done;
                } else {
                    t.status = TodoStatus::Open;
                    t.completed_at = None;
                    t.completed_day = None;
                    if let Some(r) = active {
                        t.schedule = at(&row.schedule, r.start, day)?;
                    }
                }
                node.occurrence = Some(occurrence);
                Ok(node)
            };
            let mut root = make(&self.root)?;
            if rule.is_some() {
                root.todo.repeat = self.root.repeat;
            }
            for child in &self.children {
                if (done.is_some() || active.is_none()) && record(child).is_none() {
                    continue;
                }
                root.children.push(make(child)?);
            }
            nodes.push(root);
        }
        Ok(nodes)
    }
}

fn plain(row: &TodoRow) -> TodoNode {
    let mut t = row.0.clone();
    t.repeat = TodoRepeat::None;
    t.into()
}

pub(crate) fn legacy(row: &TodoRow, rule: Rule) -> CoreResult<Option<(NaiveDate, TodoOccurrence)>> {
    let (Some(completed_at), Some(d)) = (row.completed_at, &row.completed_day) else {
        return Ok(None);
    };
    let day = rule.due(parse_day(d)?);
    Ok(Some((
        day,
        TodoOccurrence {
            completed_at,
            completed_day: d.clone(),
            schedule: at(&row.schedule, rule.start, day)?,
        },
    )))
}
