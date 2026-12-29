//! Context 系统：`dashboard context today`
//!
//! AI 协作体验的核心：一次调用即可了解用户当前状态。

use chrono::{DateTime, Duration, Local, TimeZone, Timelike, Utc};
use dashboard_domain::{Note, TaskStatus};
use rusqlite::Connection;
use serde::Serialize;

use crate::checkin_service::TaskDayView;
use crate::CoreResult;
use dashboard_storage as ds;

#[derive(Debug, Serialize)]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct TodayStats {
    /// 今日在册且适用的任务数（含今天完成的一次性任务）
    pub task_total: i64,
    /// 今日已达标任务数
    pub completed_today: i64,
    /// 今日完成率（Σmin(count,target) / Σtarget，超额封顶）
    pub completion_rate: f64,
    /// 近 7 天「已错过」天数（全部启用任务合计）
    pub missed_last_7d: i64,
}

#[derive(Debug, Serialize)]
pub struct TodayContext {
    pub generated_at: DateTime<Utc>,
    /// 本地日期（逻辑日），例如 "2026-08-22"
    pub date: String,
    pub stats: TodayStats,
    /// 今日有效任务（含打卡状态）
    pub today_tasks: Vec<TaskDayView>,
    pub today_todos: crate::todo_view::DayAgenda,
    pub overdue_todo_count: usize,
    pub undated_todo_count: usize,
    pub active_projects: Vec<ProjectSummary>,
    pub open_inbox_count: i64,
    pub recent_notes: Vec<Note>,
}

/// 本地时区的“今天”区间 [start, end)，返回 UTC 时间。
pub fn local_today_range(now: DateTime<Utc>) -> (DateTime<Utc>, DateTime<Utc>) {
    let now_local = Local.from_utc_datetime(&now.naive_utc());
    let start_local = now_local
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .unwrap_or(now.naive_utc());
    let start = Local
        .from_local_datetime(&start_local)
        .earliest()
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or(now);
    let end = start + Duration::days(1);
    (start, end)
}

/// 同一时刻的本地日期和自午夜起的分钟，秒数舍去。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalNow {
    pub day: String,
    pub minute: u32,
}

// 旧的统计、助手和按日测试只传日期。指定历史日时从当天零点算起。
impl From<&str> for LocalNow {
    fn from(day: &str) -> Self {
        let now = local_now();
        if day == now.day {
            now
        } else {
            Self {
                day: day.into(),
                minute: 0,
            }
        }
    }
}
impl From<&String> for LocalNow {
    fn from(day: &String) -> Self {
        day.as_str().into()
    }
}
impl From<&LocalNow> for LocalNow {
    fn from(now: &LocalNow) -> Self {
        now.clone()
    }
}

pub fn local_now_at<T: TimeZone>(at: DateTime<T>) -> LocalNow {
    LocalNow {
        day: crate::logical_day::fmt_day(at.date_naive()),
        minute: at.hour() * 60 + at.minute(),
    }
}

#[cfg(test)]
thread_local! {
    static TEST_NOW: std::cell::Cell<Option<(&'static str,u32)>> = const { std::cell::Cell::new(None) };
}

#[cfg(test)]
pub(crate) struct FixedDay(Option<(&'static str, u32)>);

#[cfg(test)]
impl Drop for FixedDay {
    fn drop(&mut self) {
        TEST_NOW.set(self.0);
    }
}

#[cfg(test)]
pub(crate) fn fixed_day(day: &'static str) -> FixedDay {
    fixed_now(day, 0)
}

#[cfg(test)]
pub(crate) fn fixed_now(day: &'static str, minute: u32) -> FixedDay {
    assert!(minute < 1440);
    FixedDay(TEST_NOW.replace(Some((day, minute))))
}

pub fn local_now() -> LocalNow {
    #[cfg(test)]
    if let Some((day, minute)) = TEST_NOW.get() {
        return LocalNow {
            day: day.into(),
            minute,
        };
    }
    local_now_at(Local::now())
}

/// 本地时区的今天（逻辑日，YYYY-MM-DD）。打卡体系的「今天」唯一入口。
pub fn local_today() -> String {
    local_now().day
}

/// 今日任务视图列表：今天在册（活动区间覆盖今天，含今天刚归档）且今天适用的任务，
/// 按状态分组排序（进行中 > 待完成 > 已完成）。
/// 今天完成的一次性任务以完成态保留（完成即归档，但当留痕），明天起退出。
pub fn today_task_views(conn: &Connection) -> CoreResult<Vec<TaskDayView>> {
    let today = local_today();
    let covering: std::collections::HashSet<String> =
        ds::period_repo::task_ids_covering(conn, &today)?
            .into_iter()
            .collect();
    // 全量（不限 status）按创建时间排序后过滤，保持「档内最新在前」的既有次序
    let tasks = ds::task_repo::list(
        conn,
        &ds::task_repo::TaskQuery {
            limit: 10_000,
            ..Default::default()
        },
    )?;
    let mut views = Vec::new();
    for t in tasks {
        if !covering.contains(&t.id) {
            continue;
        }
        let view = crate::checkin_service::task_day_view(conn, &t.id)?;
        // 今天不适用的任务（无有效目标、手动归档未完成的关闭日等）不进今日列表
        if view.state == crate::day_state::TaskDayState::NotApplicable.as_str() {
            continue;
        }
        views.push(view);
    }
    let rank = |s: &str| match s {
        "in_progress" => 0,
        "pending" => 1,
        "completed" => 2,
        _ => 3,
    };
    views.sort_by_key(|v| rank(&v.state));
    Ok(views)
}

/// 任务墙视图：当日在册任务的当日视图。
/// Today 只看今日适用；任务墙要展示"存在但今天轮空"的卡（否则每周任务
/// 在非适用日会从任务页整卡消失）。顺序按创建时间升序。
pub fn wall_task_views(conn: &Connection) -> CoreResult<Vec<TaskDayView>> {
    let today = local_today();
    wall_task_views_on(conn, &today)
}

/// 任务墙视图（指定逻辑日）：活动区间覆盖该日的全部任务在该日的视图
/// （含已归档任务——历史翻页可回看；覆盖含关闭日当天，完成日留痕）。
/// 「今天」含当日不适用者（004：轮空卡不消失，但仅限启用中任务）；
/// **翻页到其他日期时过滤不适用任务**（如该日尚未创建的任务不出现在那天）。
/// 过去日未达标 = missed、未来日 = pending。顺序按创建时间升序。
pub fn wall_task_views_on(conn: &Connection, day: &str) -> CoreResult<Vec<TaskDayView>> {
    crate::logical_day::parse_day(day)?;
    let covering: std::collections::HashSet<String> =
        ds::period_repo::task_ids_covering(conn, day)?
            .into_iter()
            .collect();
    let tasks = ds::task_repo::list(
        conn,
        &ds::task_repo::TaskQuery {
            limit: 10_000,
            ..Default::default()
        },
    )?;
    let include_na = day == local_today();
    let mut views = Vec::with_capacity(tasks.len());
    for t in tasks {
        if !covering.contains(&t.id) {
            continue;
        }
        let view = crate::checkin_service::task_day_view_on(conn, &t.id, day)?;
        if view.state == crate::day_state::TaskDayState::NotApplicable.as_str() {
            // 已归档任务的 NA 卡任何日期都不展示（手动归档 = 立即退出）；
            // 轮空卡保留仅限启用中任务的「今天」。
            let keep = include_na && t.status == TaskStatus::Active;
            if !keep {
                continue;
            }
        }
        views.push(view);
    }
    sort_wall_views(&mut views);
    Ok(views)
}

/// 任务墙排序口径（006）：星级降序分档 → 手动 sort_order 升序 → created_at 升序。
/// 打卡状态不参与排序（与状态解耦，完成不移动卡片）。
fn sort_wall_views(views: &mut [crate::checkin_service::TaskDayView]) {
    views.sort_by(|a, b| {
        b.task
            .priority
            .cmp(&a.task.priority)
            .then(
                a.task
                    .sort_order
                    .partial_cmp(&b.task.sort_order)
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
            .then(a.task.created_at.cmp(&b.task.created_at))
    });
}

/// 近 7 天已错过天数（所有启用任务合计）。
pub fn missed_days_last_7d(conn: &Connection) -> CoreResult<i64> {
    let today = local_today();
    let from = crate::logical_day::add_days(&today, -6)?;
    let tasks = ds::task_repo::list(
        conn,
        &ds::task_repo::TaskQuery {
            status: Some(TaskStatus::Active),
            limit: 10_000,
            ..Default::default()
        },
    )?;
    let mut missed = 0i64;
    for t in &tasks {
        let counts: std::collections::HashMap<String, i64> =
            ds::completion_repo::counts_between(conn, &t.id, &from, &today)?
                .into_iter()
                .collect();
        for day in crate::logical_day::days_inclusive(&from, &today)? {
            let period = ds::period_repo::target_on(conn, &t.id, &day)?;
            let target = period.as_ref().map(|p| p.target);
            let applicable = ds::period_repo::is_active_on(conn, &t.id, &day)?
                && period
                    .as_ref()
                    .map(|p| p.recurrence.matches(&p.start_day, &day))
                    .unwrap_or(false);
            let actual = counts.get(&day).copied().unwrap_or(0).max(0);
            let state = crate::day_state::eval_day_state(applicable, target, actual, &day, &today);
            if state == crate::day_state::TaskDayState::Missed {
                missed += 1;
            }
        }
    }
    Ok(missed)
}

pub fn context_today(conn: &Connection) -> CoreResult<TodayContext> {
    let now = Utc::now();
    let local = local_now();
    let today = local.day.clone();

    let views = today_task_views(conn)?;
    let completed = views
        .iter()
        .filter(|v| v.state == crate::day_state::TaskDayState::Completed.as_str())
        .count() as i64;
    let rate = crate::day_state::today_rate(
        &views
            .iter()
            .filter_map(|v| v.target.map(|t| (v.count, t)))
            .collect::<Vec<_>>(),
    );
    let missed = missed_days_last_7d(conn)?;

    let projects = ds::project_repo::list(conn, false)?;
    let inbox_open = ds::inbox_repo::count_open(conn)?;
    let recent_notes = ds::note_repo::recent(conn, 3)?;

    let mut today_todos = crate::todo_service::agenda_on(conn, &today, &local)?;
    today_todos.planned.sort_by_key(crate::todo_view::finished);
    Ok(TodayContext {
        overdue_todo_count: today_todos.carried.len()
            + today_todos.planned.iter().filter(|v| v.is_overdue).count(),
        undated_todo_count: crate::todo_service::undated_count(conn)?,
        today_todos,
        generated_at: now,
        date: today,
        stats: TodayStats {
            task_total: views.len() as i64,
            completed_today: completed,
            completion_rate: rate,
            missed_last_7d: missed,
        },
        today_tasks: views,
        active_projects: projects
            .into_iter()
            .take(5)
            .map(|p| ProjectSummary {
                id: p.id,
                name: p.name,
            })
            .collect(),
        open_inbox_count: inbox_open,
        recent_notes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn today_range_is_24h_starting_midnight_local() {
        let now = Utc::now();
        let (s, e) = local_today_range(now);
        assert_eq!((e - s), Duration::days(1));
        // 起点应为本地 00:00
        let s_local = Local.from_utc_datetime(&s.naive_utc());
        assert_eq!(
            s_local.time(),
            chrono::NaiveTime::from_hms_opt(0, 0, 0).unwrap()
        );
    }

    #[test]
    fn c1_fixed_local_now_across_midnight() {
        let _before = fixed_now("2026-12-29", 1439);
        assert_eq!(
            local_now(),
            LocalNow {
                day: "2026-12-29".into(),
                minute: 1439
            }
        );
        assert_eq!(local_today(), local_now().day);
        {
            let _after = fixed_now("2026-12-30", 0);
            assert_eq!(
                local_now(),
                LocalNow {
                    day: "2026-12-30".into(),
                    minute: 0
                }
            );
            assert_eq!(local_today(), local_now().day);
        }
        assert_eq!(local_now().minute, 1439);
    }

    #[test]
    fn local_today_format() {
        let t = local_today();
        assert_eq!(t.len(), 10);
        assert!(crate::logical_day::parse_day(&t).is_ok());
    }
}
