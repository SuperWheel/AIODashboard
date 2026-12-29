//! 按逻辑日统计，钟面时刻只影响分时段和明细显示。
use crate::{
    context_service::LocalNow,
    logical_day, schedule,
    todo_view::{self, TodoNode, TodoView},
    CoreError, CoreResult,
};
use chrono::{DateTime, Datelike, Months, NaiveDateTime, NaiveTime, Timelike, Utc};
use dashboard_domain::{Tag, TodoKind, TodoStatus};
use serde::{Deserialize, Serialize};
use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashMap, HashSet},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StatsScope {
    Week,
    Month,
    Year,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WeekStart {
    #[default]
    Monday,
    Sunday,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DayBand {
    Early,
    Morning,
    Afternoon,
    Evening,
}

const BANDS: [DayBand; 4] = [
    DayBand::Early,
    DayBand::Morning,
    DayBand::Afternoon,
    DayBand::Evening,
];

#[derive(Debug, Serialize)]
pub struct StatsReport {
    pub scope: StatsScope,
    pub rolling: bool,
    pub from: String,
    pub to: String,
    pub today: String,
    pub done_count: usize,
    pub on_time_count: usize,
    pub late_count: usize,
    pub event_count: usize,
    pub on_time_rate: Option<usize>,
    pub open_count: usize,
    pub planned_count: usize,
    pub active_days: usize,
    pub current_streak: Option<usize>,
    pub longest_streak: usize,
    pub average_done: f64,
    pub series: Vec<SeriesPoint>,
    pub time_heatmap: Vec<TimeCell>,
    pub busiest_band: Option<DayBand>,
    pub day_heatmap: Vec<DayCell>,
    pub weekday_average: Vec<WeekdayAverage>,
    pub busiest_weekday: Option<usize>,
    pub tags: Vec<TagShare>,
    pub open_items: Vec<TodoView>,
    pub words: Vec<WordCount>,
    pub records: Records,
}

#[derive(Debug, Serialize)]
pub struct CompletedItem {
    pub kind: TodoKind,
    pub occurrence_day: Option<String>,
    pub id: String,
    pub title: String,
    pub parent_id: Option<String>,
    pub completed_day: String,
    pub completed_time: String,
    pub weekday: usize,
    pub band: Option<DayBand>,
    pub tag_id: Option<String>,
    pub on_time: bool,
    pub late_days: i64,
}

#[derive(Debug, Serialize)]
pub struct SeriesPoint {
    pub key: String,
    pub done_count: usize,
    pub on_time_count: usize,
    pub late_count: usize,
    pub event_count: usize,
    pub on_time_rate: Option<usize>,
    pub is_future: bool,
}

#[derive(Debug, Serialize)]
pub struct TimeCell {
    pub weekday: usize,
    pub band: DayBand,
    pub done_count: usize,
    pub level: u8,
}

#[derive(Debug, Serialize)]
pub struct DayCell {
    pub day: String,
    pub done_count: usize,
    pub level: u8,
    pub is_future: bool,
}

#[derive(Debug, Serialize)]
pub struct WeekdayAverage {
    pub weekday: usize,
    pub average: f64,
}

#[derive(Debug, Serialize)]
pub struct TagShare {
    pub tag_id: Option<String>,
    pub name: String,
    pub color: String,
    pub done_count: usize,
    pub percent: usize,
}

#[derive(Debug, Serialize)]
pub struct WordCount {
    pub word: String,
    pub count: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct Records {
    pub best_day: Option<todo_view::DayDone>,
    pub best_month: Option<BestMonth>,
    pub longest_streak: Option<Streak>,
}

#[derive(Debug, Serialize)]
pub struct BestMonth {
    pub month: String,
    pub done_count: usize,
}

#[derive(Debug, Serialize)]
pub struct Streak {
    pub days: usize,
    pub from: String,
    pub to: String,
}

fn week_range(day: &str, start: WeekStart) -> CoreResult<(String, String)> {
    match start {
        WeekStart::Monday => logical_day::week_range(day),
        WeekStart::Sunday => {
            let offset = logical_day::parse_day(day)?
                .weekday()
                .num_days_from_sunday();
            let from = logical_day::add_days(day, -i64::from(offset))?;
            let to = logical_day::add_days(&from, 6)?;
            Ok((from, to))
        }
    }
}

pub(crate) fn period(
    scope: StatsScope,
    rolling: bool,
    anchor: Option<&str>,
    week_start: Option<WeekStart>,
    today: &str,
) -> CoreResult<(String, String)> {
    if rolling && anchor.is_some() {
        return Err(CoreError::Validation("滚动窗口不能指定锚点日期".into()));
    }
    let day = anchor.unwrap_or(today);
    schedule::validate_day(day)?;
    let (from, to) = if rolling {
        let from = match scope {
            StatsScope::Week => logical_day::add_days(day, -6)?,
            StatsScope::Month => logical_day::add_days(day, -29)?,
            StatsScope::Year => {
                let (start, _) = logical_day::month_range(day)?;
                logical_day::parse_day(&start)?
                    .checked_sub_months(Months::new(11))
                    .map(logical_day::fmt_day)
                    .ok_or_else(|| CoreError::Validation("日期超出范围".into()))?
            }
        };
        (from, today.into())
    } else {
        match scope {
            StatsScope::Week => week_range(day, week_start.unwrap_or_default())?,
            StatsScope::Month => logical_day::month_range(day)?,
            StatsScope::Year => logical_day::year_range(day)?,
        }
    };
    if from.as_str() > today {
        return Err(CoreError::Validation("统计起始日不能晚于今天".into()));
    }
    Ok((from, to))
}

pub(crate) fn level(n: usize) -> u8 {
    n.div_ceil(2).min(4) as u8
}

pub(crate) struct Entries {
    pub done: Vec<CompletedItem>,
    open: Vec<TodoView>,
    tags: HashMap<String, Tag>,
    history: Vec<String>,
}

fn band(time: NaiveTime) -> DayBand {
    match time.hour() {
        0..9 => DayBand::Early,
        9..12 => DayBand::Morning,
        12..18 => DayBand::Afternoon,
        _ => DayBand::Evening,
    }
}

pub(crate) fn entries(
    nodes: Vec<TodoNode>,
    tags: Vec<Tag>,
    history: Vec<String>,
    from: &str,
    to: &str,
    now: &LocalNow,
    clock: impl Fn(DateTime<Utc>) -> NaiveDateTime,
) -> CoreResult<Entries> {
    let today = now.day.as_str();
    let tags: HashMap<_, _> = tags.into_iter().map(|tag| (tag.id.clone(), tag)).collect();
    let mut done = vec![];
    let mut open = vec![];
    for node in nodes {
        // 日程一路已经按结束时刻筛好。全天没有钟点，同日排序放在有钟点的条目之后。
        if node.todo.kind == TodoKind::Event {
            let t = &node.todo;
            let Some(end) = &t.schedule.end else { continue };
            let Some(day) = end.day.as_deref() else {
                continue;
            };
            let time = end
                .time
                .as_deref()
                .filter(|_| !t.schedule.all_day)
                .and_then(|s| NaiveTime::parse_from_str(s, "%H:%M").ok());
            let date = logical_day::parse_day(day)?;
            done.push((
                (date, time, None),
                CompletedItem {
                    kind: t.kind,
                    id: t.id.clone(),
                    occurrence_day: node.occurrence.map(|o| o.day),
                    title: t.title.clone(),
                    parent_id: None,
                    completed_day: day.into(),
                    completed_time: time
                        .map(|v| v.format("%H:%M").to_string())
                        .unwrap_or_default(),
                    weekday: date.weekday().number_from_monday() as usize,
                    band: time.map(band),
                    tag_id: t
                        .tag_id
                        .as_ref()
                        .filter(|id| tags.contains_key(*id))
                        .cloned(),
                    on_time: true,
                    late_days: 0,
                },
            ));
            continue;
        }
        let mut root = todo_view::project(&node, now)?;
        for v in std::iter::once(&root).chain(&root.children) {
            let t = &v.todo;
            let (Some(day), Some(at)) = (t.completed_day.as_deref(), t.completed_at) else {
                continue;
            };
            if t.status != TodoStatus::Done || day < from || day > to || day > today {
                continue;
            }
            let late_days = match schedule::dates(&v.effective) {
                Some((_, last)) if last < day => logical_day::days_between(last, day)?,
                _ => 0,
            };
            let local = clock(at);
            let time = local.time();
            // 显式指定但已失效的标签归其他，只有未指定才借用父标签。
            let tag_id = t
                .tag_id
                .as_ref()
                .or(root.todo.tag_id.as_ref())
                .filter(|id| tags.contains_key(*id))
                .cloned();
            done.push((
                (local.date(), Some(time), Some(at)),
                CompletedItem {
                    kind: t.kind,
                    id: t.id.clone(),
                    occurrence_day: v.occurrence.as_ref().map(|o| o.day.clone()),
                    title: t.title.clone(),
                    parent_id: t.parent_id.clone(),
                    completed_day: day.into(),
                    completed_time: time.format("%H:%M").to_string(),
                    weekday: logical_day::weekday_index(day)? as usize + 1,
                    band: Some(band(time)),
                    tag_id,
                    on_time: late_days == 0,
                    late_days,
                },
            ));
        }
        if node.current()
            && root.todo.status == TodoStatus::Open
            && schedule::placement(&root.todo)
                .is_some_and(|(a, b)| a <= to && (b >= from || from <= today && today <= to))
        {
            for t in
                std::iter::once(&mut root.todo).chain(root.children.iter_mut().map(|c| &mut c.todo))
            {
                t.tag_id = t.tag_id.take().filter(|id| tags.contains_key(id));
            }
            open.push(root);
        }
    }
    done.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.id.cmp(&b.1.id))
            .then_with(|| a.1.occurrence_day.cmp(&b.1.occurrence_day))
    });
    open.sort_by(|a, b| {
        b.overdue_days
            .cmp(&a.overdue_days)
            .then_with(|| {
                schedule::placement(&a.todo)
                    .map(|p| p.0)
                    .cmp(&schedule::placement(&b.todo).map(|p| p.0))
            })
            .then_with(|| {
                schedule::sort_minute(&a.effective, None)
                    .cmp(&schedule::sort_minute(&b.effective, None))
            })
            .then_with(|| a.todo.id.cmp(&b.todo.id))
    });
    Ok(Entries {
        done: done.into_iter().map(|(_, v)| v).collect(),
        open,
        tags,
        history,
    })
}

fn shares(done: &[CompletedItem], tags: &HashMap<String, Tag>) -> Vec<TagShare> {
    let mut counts = HashMap::new();
    for t in done {
        *counts.entry(t.tag_id.as_ref()).or_insert(0usize) += 1;
    }
    let mut rows: Vec<_> = counts
        .into_iter()
        .map(|(id, n)| {
            let tag = id.and_then(|s| tags.get(s));
            TagShare {
                tag_id: id.cloned(),
                name: tag.map_or("其他", |t| &t.name).into(),
                color: tag.map_or("#B4BAC5", |t| &t.color).into(),
                done_count: n,
                percent: n * 100 / done.len(),
            }
        })
        .collect();
    rows.sort_by(|a, b| {
        (a.tag_id.is_none(), Reverse(a.done_count), &a.tag_id).cmp(&(
            b.tag_id.is_none(),
            Reverse(b.done_count),
            &b.tag_id,
        ))
    });
    let remainder = 100 - rows.iter().map(|v| v.percent).sum::<usize>();
    let mut indices: Vec<_> = (0..rows.len()).collect();
    indices.sort_by_key(|&i| Reverse(rows[i].done_count * 100 % done.len()));
    for i in indices.into_iter().take(remainder) {
        rows[i].percent += 1;
    }
    rows
}

fn strip_quantities(title: &str) -> String {
    let mut text = String::new();
    let mut rest = title;
    while let Some(ch) = rest.chars().next() {
        if ch == '第' || ch.is_numeric() {
            let start = rest.strip_prefix('第').unwrap_or(rest).trim_start();
            let tail = start.trim_start_matches(char::is_numeric);
            if tail.len() < start.len() {
                let unit = tail.trim_start();
                if let Some(s) = [
                    "公里", "小时", "分钟", "千米", "千克", "毫升", "章", "节", "道", "页", "题",
                    "次", "个", "本", "篇", "课", "组", "套", "天", "周", "月", "年", "日", "时",
                    "分", "秒", "米", "遍", "项", "件", "轮", "集", "册", "张", "步", "圈", "杯",
                    "单", "份", "条",
                ]
                .iter()
                .find_map(|u| unit.strip_prefix(u))
                {
                    text.push(' ');
                    rest = s;
                    continue;
                }
            }
        }
        text.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    text
}

fn words(done: &[CompletedItem]) -> Vec<WordCount> {
    let mut counts = HashMap::new();
    for t in done {
        let mut seen = HashSet::new();
        for word in strip_quantities(&t.title).split(|ch: char| !ch.is_alphanumeric()) {
            if !(2..=10).contains(&word.chars().count()) || word.chars().all(char::is_numeric) {
                continue;
            }
            let key = word.to_ascii_lowercase();
            if seen.insert(key.clone()) {
                let row = counts.entry(key).or_insert_with(|| WordCount {
                    word: word.into(),
                    count: 0,
                });
                row.count += 1;
            }
        }
    }
    let mut rows: Vec<_> = counts.into_values().collect();
    rows.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.word.cmp(&b.word)));
    rows.truncate(60);
    rows
}

fn rate(on_time: usize, total: usize) -> Option<usize> {
    (total > 0).then(|| (on_time * 100 + total / 2) / total)
}

fn average(n: usize, divisor: usize) -> f64 {
    if divisor == 0 {
        0.
    } else {
        (n as f64 * 10. / divisor as f64).round() / 10.
    }
}

fn times(done: &[CompletedItem]) -> (Vec<TimeCell>, Option<DayBand>) {
    let mut grid = [[0_usize; 4]; 7];
    let mut totals = [0; 4];
    let mut max = 0;
    for t in done {
        let Some(band) = t.band else { continue };
        let count = &mut grid[t.weekday - 1][band as usize];
        *count += 1;
        max = max.max(*count);
        totals[band as usize] += 1;
    }
    let mut cells = Vec::with_capacity(28);
    for (i, row) in grid.into_iter().enumerate() {
        for (band, n) in BANDS.into_iter().zip(row) {
            cells.push(TimeCell {
                weekday: i + 1,
                band,
                done_count: n,
                level: (n * 4).div_ceil(max.max(1)) as u8,
            });
        }
    }
    let busiest = BANDS
        .into_iter()
        .rev()
        .filter(|&b| totals[b as usize] > 0)
        .max_by_key(|&b| totals[b as usize]);
    (cells, busiest)
}

fn records(days: &[DayCell], events: &HashMap<&str, usize>) -> Records {
    let mut r = Records::default();
    let mut run = 0;
    let mut monthly = BTreeMap::new();
    for (i, d) in days.iter().enumerate() {
        let n = d.done_count;
        if n == 0 {
            run = 0;
            continue;
        }
        let event_count = events.get(d.day.as_str()).copied().unwrap_or(0);
        *monthly.entry(&d.day[..7]).or_insert(0) += n;
        if r.best_day.as_ref().is_none_or(|best| n >= best.done_count) {
            r.best_day = Some(todo_view::DayDone {
                day: d.day.clone(),
                done_count: n,
                event_count,
            });
        }
        if n == event_count {
            run = 0;
            continue;
        }
        run += 1;
        if r.longest_streak.as_ref().is_none_or(|s| run >= s.days) {
            r.longest_streak = Some(Streak {
                days: run,
                from: days[i + 1 - run].day.clone(),
                to: d.day.clone(),
            });
        }
    }
    r.best_month = monthly
        .into_iter()
        .max_by_key(|&(_, n)| n)
        .map(|(m, n)| BestMonth {
            month: m.into(),
            done_count: n,
        });
    r
}

pub(crate) fn summarize(
    scope: StatsScope,
    rolling: bool,
    from: String,
    to: String,
    today: &str,
    entries: Entries,
) -> CoreResult<StatsReport> {
    let Entries {
        done,
        open,
        tags,
        history,
    } = entries;
    let mut todos = BTreeMap::new();
    let mut events = HashMap::new();
    let mut punctual = HashMap::new();
    for item in &done {
        if item.kind == TodoKind::Event {
            *events.entry(item.completed_day.as_str()).or_insert(0) += 1;
            continue;
        }
        *todos.entry(item.completed_day.clone()).or_insert(0) += 1;
        *punctual.entry(item.completed_day.as_str()).or_insert(0) += usize::from(item.on_time);
    }
    let active_days = todos.len();
    let event_count: usize = events.values().sum();
    let on_time_count = punctual.values().sum();
    let done_count = done.len();
    let mut day_heatmap = vec![];
    let mut series: Vec<SeriesPoint> = vec![];
    let mut weekdays = [(0, 0); 7];
    for day in logical_day::days_inclusive(&from, &to)? {
        let tasks = todos.get(&day).copied().unwrap_or(0);
        let ended = events.get(day.as_str()).copied().unwrap_or(0);
        let n = tasks + ended;
        let on_time = punctual.get(day.as_str()).copied().unwrap_or(0);
        let is_future = day.as_str() > today;
        if !is_future {
            let (total, elapsed) = &mut weekdays[logical_day::weekday_index(&day)? as usize];
            *total += n;
            *elapsed += 1;
        }
        let key = if scope == StatsScope::Year {
            &day[..7]
        } else {
            day.as_str()
        };
        if let Some(point) = series.last_mut().filter(|p| p.key == key) {
            point.done_count += n;
            point.on_time_count += on_time;
            point.late_count += tasks - on_time;
            point.event_count += ended;
            point.on_time_rate = rate(point.on_time_count, point.on_time_count + point.late_count);
        } else {
            series.push(SeriesPoint {
                key: key.into(),
                done_count: n,
                on_time_count: on_time,
                late_count: tasks - on_time,
                event_count: ended,
                on_time_rate: rate(on_time, tasks),
                is_future,
            });
        }
        day_heatmap.push(DayCell {
            day,
            done_count: n,
            level: level(n),
            is_future,
        });
    }
    let average_done = average(done_count, series.iter().filter(|v| !v.is_future).count());
    let mut weekday_average = vec![];
    let mut busiest_weekday = None;
    let mut best = (0, 1);
    for (i, (total, elapsed)) in weekdays.into_iter().enumerate() {
        weekday_average.push(WeekdayAverage {
            weekday: i + 1,
            average: average(total, elapsed),
        });
        if total * best.1 > best.0 * elapsed {
            busiest_weekday = Some(i + 1);
            best = (total, elapsed);
        }
    }
    let (time_heatmap, busiest_band) = times(&done);
    let records = records(&day_heatmap, &events);
    let current_streak = if to.as_str() >= today {
        // 当前连续允许越过窗口左边界，最长连续仅取段内。
        todos.extend(history.into_iter().map(|day| (day, 1)));
        Some(todo_view::heatmap(&todos, 1, today)?.streak_days)
    } else {
        None
    };
    Ok(StatsReport {
        scope,
        rolling,
        from,
        to,
        today: today.into(),
        done_count,
        on_time_count,
        late_count: done_count - event_count - on_time_count,
        event_count,
        on_time_rate: rate(on_time_count, done_count - event_count),
        open_count: open.len(),
        planned_count: done_count + open.len(),
        active_days,
        current_streak,
        longest_streak: records.longest_streak.as_ref().map_or(0, |s| s.days),
        average_done,
        series,
        time_heatmap,
        busiest_band,
        day_heatmap,
        weekday_average,
        busiest_weekday,
        tags: shares(&done, &tags),
        open_items: open,
        words: words(&done),
        records,
    })
}
