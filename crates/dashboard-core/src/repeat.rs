//! 库中只存起点和完成记录。所有序号从起点算，短月截断不影响下一次。
use crate::{
    logical_day::parse_day,
    schedule, special_day,
    todo_view::{Occurrence, OccurrenceState, TodoNode},
    CoreError, CoreResult,
};
use chrono::{Datelike, Days, Months, NaiveDate};
use dashboard_domain::{RepeatSpec, Schedule, TodoOccurrence, TodoRepeat, TodoStatus};
use dashboard_storage::todo_repo::TodoRow;
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub fn text(spec: &RepeatSpec) -> String {
    let workdays = spec.weekdays == [1, 2, 3, 4, 5];
    let (simple, unit) = match spec.repeat {
        TodoRepeat::None => return "不重复".into(),
        TodoRepeat::Daily => ("每天", "天"),
        TodoRepeat::Weekly if workdays && spec.interval == 1 => return "工作日".into(),
        TodoRepeat::Weekly => ("每周", "周"),
        TodoRepeat::Monthly => ("每月", "个月"),
        TodoRepeat::Yearly => ("每年", "年"),
    };
    let mut label = if spec.interval == 1 {
        simple.to_owned()
    } else {
        format!("每 {} {unit}", spec.interval)
    };
    if !spec.weekdays.is_empty() {
        label.push_str(" · ");
        if workdays {
            label.push_str("周一至周五");
        } else {
            let names = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
            label.push_str(
                &spec
                    .weekdays
                    .iter()
                    .filter_map(|d| names.get(*d as usize).copied())
                    .collect::<Vec<_>>()
                    .join("、"),
            );
        }
    }
    label
}

pub(crate) fn validate_spec(spec: &RepeatSpec) -> CoreResult<()> {
    if !(1..=99).contains(&spec.interval) || spec.repeat == TodoRepeat::None && spec.interval != 1 {
        return Err(CoreError::Validation(
            "重复间隔应为 1–99 的整数，不重复时只能为 1".into(),
        ));
    }
    if !spec.weekdays.is_empty()
        && (spec.repeat != TodoRepeat::Weekly || spec.weekdays.iter().any(|d| !(1..=7).contains(d)))
    {
        return Err(CoreError::Validation(
            "只有每周重复可选周几，请填写 1–7 的整数".into(),
        ));
    }
    Ok(())
}

/// 整体后移，保留钟点和时长。单个周几以后跟随起点。
pub(crate) fn normalize(
    mut spec: RepeatSpec,
    mut s: Schedule,
    child: bool,
) -> CoreResult<(RepeatSpec, Schedule)> {
    validate_spec(&spec)?;
    schedule::validate(&s, child)?;
    if !spec.weekdays.is_empty() {
        spec.weekdays.sort_unstable();
        spec.weekdays.dedup();
        if let Some((first, _)) = schedule::dates(&s) {
            let weekday = parse_day(first)?.weekday().number_from_monday() as u8;
            if let Some(delta) = spec.weekdays.iter().map(|d| (d + 7 - weekday) % 7).min() {
                s = schedule::shifted(&s, i64::from(delta))?;
            }
        }
        if spec.weekdays.len() == 1 {
            spec.weekdays.clear();
        }
    }
    Rule::new(spec.clone(), &s, child)?;
    Ok((spec, s))
}

#[derive(Clone, Copy)]
pub struct Rule {
    pub(crate) start: NaiveDate,
    length: Days,
    repeat: TodoRepeat,
    interval: u32,
    // 周一为第 0 位。空掩码表示跟随起点。
    weekdays: u8,
}

fn mask(days: &[u8]) -> u8 {
    days.iter().fold(0, |bits, d| bits | (1 << (d - 1)))
}

impl Rule {
    pub fn new(spec: impl Into<RepeatSpec>, s: &Schedule, child: bool) -> CoreResult<Option<Self>> {
        let spec = spec.into();
        validate_spec(&spec)?;
        if spec.repeat == TodoRepeat::None {
            return Ok(None);
        }
        if child {
            return Err(CoreError::Validation("子任务不能设置重复".into()));
        }
        let (a, b) =
            schedule::dates(s).ok_or_else(|| CoreError::Validation("重复待办必须有日期".into()))?;
        schedule::validate(s, false)?;
        let start = parse_day(a)?;
        let span = (parse_day(b)? - start).num_days();
        let rule = Self {
            start,
            repeat: spec.repeat,
            interval: spec.interval.into(),
            weekdays: mask(&spec.weekdays),
            length: Days::new(span as u64),
        };
        let limit = rule.shortest_gap();
        if !(0..i64::from(limit)).contains(&span) {
            return Err(CoreError::Validation(format!(
                "{}重复的安排不能超过 {limit} 天",
                text(&spec)
            )));
        }
        Ok(Some(rule))
    }

    pub(crate) fn of(t: &TodoRow) -> Option<Self> {
        Self::new(t.repeat_spec(), &t.schedule, t.parent_id.is_some())
            .ok()
            .flatten()
    }

    // 起点和规则可能来自不同设备。起点所在的周几也算一次。
    fn selected(self) -> u8 {
        self.weekdays | (1 << self.start.weekday().num_days_from_monday())
    }

    pub(crate) fn spec(self) -> RepeatSpec {
        let mut days = vec![];
        if self.weekdays != 0 {
            days.extend((1..=7).filter(|d| self.selected() & (1 << (d - 1)) != 0));
        }
        RepeatSpec {
            repeat: self.repeat,
            interval: self.interval as u8,
            weekdays: days,
        }
    }

    fn shortest_gap(self) -> u32 {
        let n = self.interval;
        match self.repeat {
            TodoRepeat::None => 0,
            TodoRepeat::Daily => n,
            TodoRepeat::Monthly => 28 * n,
            TodoRepeat::Yearly => 365 * n,
            TodoRepeat::Weekly => {
                let bits = self.selected();
                let first = bits.trailing_zeros();
                let mut last = first;
                let mut gap = 7 * n;
                for d in first + 1..7 {
                    if bits & (1 << d) != 0 {
                        gap = gap.min(d - last);
                        last = d;
                    }
                }
                gap.min(7 * n + first - last)
            }
        }
    }

    /// 面板保存时仍以打开时的那次为准，避免跨零点误改起点。
    pub fn origin(
        self,
        displayed: NaiveDate,
        submitted: &Schedule,
        spec: impl Into<RepeatSpec>,
    ) -> CoreResult<Schedule> {
        if spec.into() == self.spec()
            && schedule::dates(submitted).is_some_and(|(first, _)| first == displayed.to_string())
        {
            at(submitted, displayed, self.start)
        } else {
            Ok(submitted.clone())
        }
    }

    // 周一为 0，跳过起点所在周早于起点的项。
    fn week(self) -> (u8, u32, u32) {
        let bits = self.selected();
        let first = self.start.weekday().num_days_from_monday();
        (bits, first, (bits & ((1 << first) - 1)).count_ones())
    }

    pub fn nth(self, n: u32) -> Option<NaiveDate> {
        let step = self.interval;
        let d = match self.repeat {
            TodoRepeat::None => return None,
            TodoRepeat::Daily => self
                .start
                .checked_add_days(Days::new(u64::from(n) * u64::from(step))),
            TodoRepeat::Weekly => {
                let (bits, first, skip) = self.week();
                let k = bits.count_ones();
                let rank = n.checked_add(skip)?;
                let weeks = u64::from(rank / k) * u64::from(step);
                let day = (0..7u32)
                    .filter(|i| bits & (1 << i) != 0)
                    .nth((rank % k) as usize)?;
                self.start
                    .checked_add_days(Days::new(weeks * 7 + u64::from(day) - u64::from(first)))
            }
            TodoRepeat::Monthly => self
                .start
                .checked_add_months(Months::new(n.checked_mul(step)?)),
            TodoRepeat::Yearly => {
                let years = n.checked_mul(step)?;
                if years > 9999 {
                    return None;
                }
                special_day::anniversary(self.start, self.start.year() + years as i32)
            }
        }?;
        (d.checked_add_days(self.length)?.year() <= 9999).then_some(d)
    }

    /// 当期（尚未开始时为第一次）。月、年按日历差估算，最多回退一次。
    fn index(self, d: NaiveDate) -> u32 {
        if d <= self.start {
            return 0;
        }
        let years = (d.year() - self.start.year()) as u32;
        let elapsed = (d - self.start).num_days() as u32;
        let step = self.interval;
        let n = match self.repeat {
            TodoRepeat::None => 0,
            TodoRepeat::Daily => elapsed / step,
            TodoRepeat::Weekly => {
                let (bits, first, skip) = self.week();
                let week = (elapsed + first) / 7;
                let through = if week.is_multiple_of(step) {
                    (bits & ((1 << d.weekday().number_from_monday()) - 1)).count_ones()
                } else {
                    0
                };
                week.div_ceil(step) * bits.count_ones() + through - skip - 1
            }
            TodoRepeat::Monthly => (years * 12 + d.month() - self.start.month()) / step,
            TodoRepeat::Yearly => years / step,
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
            // 改期后可能只剩子任务的完成记录，统计和指定这次的取消操作仍要能取到。
            if done.is_none() && Some(day) != current {
                match window {
                    Window::Stats(..) => {}
                    Window::Calendar(..) if active.is_some() => {}
                    _ => continue,
                }
            }
            let state = match current {
                Some(d) if day == d => OccurrenceState::Current,
                Some(d) if day > d => OccurrenceState::Upcoming,
                _ => OccurrenceState::Missed,
            };
            let make = |row: &TodoRow| instance(row, active, day, state, record(row));
            let mut root = make(&self.root)?;
            if let Some(r) = rule {
                root.todo.set_repeat(r.spec());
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

pub(crate) fn instance(
    row: &TodoRow,
    active: Option<Rule>,
    day: NaiveDate,
    state: OccurrenceState,
    record: Option<&TodoOccurrence>,
) -> CoreResult<TodoNode> {
    let mut node = plain(row);
    let t = &mut node.todo;
    let mut occurrence = Occurrence {
        day: day.to_string(),
        state,
    };
    if let Some(v) = record {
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
}

fn plain(row: &TodoRow) -> TodoNode {
    let mut t = row.0.clone();
    t.set_repeat(TodoRepeat::None.into());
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
