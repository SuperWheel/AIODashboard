//! 统计页和完成明细共用同一套取数与钟面时间换算。
use crate::{
    context_service::local_today, logical_day, schedule::validate_day, stats, tag_service,
    todo_service, CoreError, CoreResult,
};
use chrono::Local;
use dashboard_storage::{todo_repo, with_snapshot};
use rusqlite::Connection;

pub use crate::stats::{CompletedItem, StatsReport, StatsScope, WeekStart};

pub fn report(
    conn: &Connection,
    scope: StatsScope,
    rolling: bool,
    anchor: Option<&str>,
    week_start: Option<WeekStart>,
) -> CoreResult<StatsReport> {
    report_on(conn, scope, rolling, anchor, week_start, &local_today())
}

pub(crate) fn report_on(
    conn: &Connection,
    scope: StatsScope,
    rolling: bool,
    anchor: Option<&str>,
    week_start: Option<WeekStart>,
    today: &str,
) -> CoreResult<StatsReport> {
    let (from, to) = stats::period(scope, rolling, anchor, week_start, today)?;
    let entries = read(conn, &from, &to, today, true)?;
    stats::summarize(scope, rolling, from, to, today, entries)
}

pub fn completed(conn: &Connection, from: &str, to: &str) -> CoreResult<Vec<CompletedItem>> {
    completed_on(conn, from, to, &local_today())
}

pub(crate) fn completed_on(
    conn: &Connection,
    from: &str,
    to: &str,
    today: &str,
) -> CoreResult<Vec<CompletedItem>> {
    validate_day(from)?;
    validate_day(to)?;
    if !(0..366).contains(&logical_day::days_between(from, to)?) {
        return Err(CoreError::Validation("完成明细范围须为 1–366 天".into()));
    }
    Ok(read(conn, from, to, today, false)?.done)
}

fn read(
    conn: &Connection,
    from: &str,
    to: &str,
    today: &str,
    full: bool,
) -> CoreResult<stats::Entries> {
    let (nodes, tags, history) = with_snapshot(conn, |c| -> CoreResult<_> {
        let mut rows = todo_repo::completed_between(c, from, to.min(today))?;
        if full {
            rows.extend(todo_repo::open_through(c, to)?);
        }
        let history = if full && to >= today {
            todo_service::completion_counts(c, &logical_day::add_days(from, -1)?)?
                .into_keys()
                .collect()
        } else {
            vec![]
        };
        Ok((
            todo_service::family_nodes(
                c,
                rows,
                crate::repeat::Window::Stats(from, to.min(today)),
                today,
            )?,
            tag_service::list(c)?,
            history,
        ))
    })?;
    stats::entries(nodes, tags, history, from, to, today, |at| {
        at.with_timezone(&Local).time()
    })
}
