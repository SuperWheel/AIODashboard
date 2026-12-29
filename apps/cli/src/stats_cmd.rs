//! 待办统计与完成明细。
use crate::{todo_cmd, util, Out};
use clap::Subcommand;
use dashboard_core::{
    stats_service::{self as service, StatsReport, StatsScope, WeekStart},
    CoreResult,
};
use dashboard_domain::TodoKind;
use serde_json::json;

#[derive(Subcommand)]
pub enum StatsCmd {
    /// 查看周、月或年统计
    Report {
        #[arg(long, value_name = "week|month|year", value_parser = parse_scope)]
        scope: StatsScope,
        /// 最近 7 天、30 天或含本月的 12 个月
        #[arg(long, conflicts_with = "anchor")]
        rolling: bool,
        /// 查询该日期所在的周、月或年，缺省为今天
        #[arg(long, value_name = "YYYY-MM-DD")]
        anchor: Option<String>,
        /// 自然周的起始日，缺省为 monday
        #[arg(long, value_name = "monday|sunday", value_parser = parse_week_start)]
        week_start: Option<WeekStart>,
    },
    /// 按完成日查看明细，含起止日，最多 366 天
    Completed {
        #[arg(long, value_name = "YYYY-MM-DD")]
        from: String,
        #[arg(long, value_name = "YYYY-MM-DD")]
        to: String,
    },
}

fn parse_scope(value: &str) -> Result<StatsScope, &'static str> {
    match value {
        "week" => Ok(StatsScope::Week),
        "month" => Ok(StatsScope::Month),
        "year" => Ok(StatsScope::Year),
        _ => Err("范围应为 week、month 或 year"),
    }
}

fn parse_week_start(value: &str) -> Result<WeekStart, &'static str> {
    match value {
        "monday" => Ok(WeekStart::Monday),
        "sunday" => Ok(WeekStart::Sunday),
        _ => Err("周起始日应为 monday 或 sunday"),
    }
}

fn report_text(r: &StatsReport) -> String {
    let mut text = format!(
        "{} 至 {}\n完成 {}  按时 {}  顺延 {}  日程 {}  未完成 {}",
        r.from, r.to, r.done_count, r.on_time_count, r.late_count, r.event_count, r.open_count
    );
    if let Some(days) = r.current_streak {
        text.push_str(&format!("\n当前连续 {days} 天  "));
    } else {
        text.push('\n');
    }
    text.push_str(&format!("最长连续 {} 天", r.longest_streak));
    let tags = r
        .tags
        .iter()
        .map(|t| format!("{} {}%", t.name, t.percent))
        .collect::<Vec<_>>();
    let words = r
        .words
        .iter()
        .take(5)
        .map(|w| format!("{} {}", w.word, w.count))
        .collect::<Vec<_>>();
    for (label, items) in [("标签占比", tags), ("词频", words)] {
        text.push_str(&format!(
            "\n{label}  {}",
            if items.is_empty() {
                "无".into()
            } else {
                items.join("  ")
            }
        ));
    }
    text.push_str("\n待处理");
    if r.open_items.is_empty() {
        text.push_str("  无");
    }
    for item in &r.open_items {
        text.push('\n');
        text.push_str(&todo_cmd::view_line(item));
    }
    text
}

pub(super) fn run(cmd: StatsCmd) -> CoreResult<Out> {
    let conn = util::open_conn()?;
    Ok(match cmd {
        StatsCmd::Report {
            scope,
            rolling,
            anchor,
            week_start,
        } => {
            let report = service::report(&conn, scope, rolling, anchor.as_deref(), week_start)?;
            Out {
                text: report_text(&report),
                data: json!(report),
            }
        }
        StatsCmd::Completed { from, to } => {
            let items = service::completed(&conn, &from, &to)?;
            Out {
                text: items
                    .iter()
                    .map(|item| {
                        let status = if item.kind == TodoKind::Event {
                            "日程".into()
                        } else if item.on_time {
                            "按时".into()
                        } else {
                            format!("顺延 {} 天", item.late_days)
                        };
                        format!(
                            "{} {}  {status}  {}  {}",
                            item.completed_day, item.completed_time, item.id, item.title
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"),
                data: json!(items),
            }
        }
    })
}
