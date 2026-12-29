//! 待办统计与完成明细的桌面接口。
use crate::{conn, todo_commands::message, R};
use dashboard_core::stats_service::{
    self as service, CompletedItem, StatsReport, StatsScope, WeekStart,
};

#[tauri::command]
pub(crate) async fn stats_report(
    scope: StatsScope,
    rolling: Option<bool>,
    anchor: Option<String>,
    week_start: Option<WeekStart>,
) -> R<StatsReport> {
    tauri::async_runtime::spawn_blocking(move || {
        service::report(
            &conn()?,
            scope,
            rolling.unwrap_or(false),
            anchor.as_deref(),
            week_start,
        )
        .map_err(message)
    })
    .await
    .map_err(|e| format!("生成统计报告失败：{e}"))?
}

#[tauri::command]
pub(crate) fn stats_completed(from: String, to: String) -> R<Vec<CompletedItem>> {
    service::completed(&conn()?, &from, &to).map_err(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use dashboard_core::{
        stats::{
            BestMonth, DayBand, DayCell, Records, SeriesPoint, Streak, TagShare, TimeCell,
            WeekdayAverage, WordCount,
        },
        todo_view::DayDone,
    };
    use serde_json::{from_value, json};

    #[test]
    fn stats_scope_input_and_band_values_match_typescript() {
        for (name, scope) in [
            ("week", StatsScope::Week),
            ("month", StatsScope::Month),
            ("year", StatsScope::Year),
        ] {
            assert_eq!(from_value::<StatsScope>(json!(name)).unwrap(), scope);
            assert_eq!(json!(scope), name);
        }
        assert!(from_value::<StatsScope>(json!("Week")).is_err());
        for (name, start) in [("monday", WeekStart::Monday), ("sunday", WeekStart::Sunday)] {
            assert_eq!(from_value::<WeekStart>(json!(name)).unwrap(), start);
            assert_eq!(json!(start), name);
        }
        assert!(from_value::<WeekStart>(json!("Sunday")).is_err());
        assert_eq!(
            json!([
                DayBand::Early,
                DayBand::Morning,
                DayBand::Afternoon,
                DayBand::Evening
            ]),
            json!(["early", "morning", "afternoon", "evening"])
        );
    }

    #[test]
    fn completed_item_response_matches_typescript() {
        let item = CompletedItem {
            kind: dashboard_domain::TodoKind::Todo,
            occurrence_day: None,
            id: "tdo_1".into(),
            title: "读书".into(),
            parent_id: None,
            completed_day: "2026-12-24".into(),
            completed_time: "21:10".into(),
            weekday: 4,
            band: Some(DayBand::Evening),
            tag_id: None,
            on_time: false,
            late_days: 2,
        };
        assert_eq!(
            json!(item),
            json!({
                "kind":"todo", "id":"tdo_1", "title":"读书", "parent_id":null, "occurrence_day":null,
                "completed_day":"2026-12-24", "completed_time":"21:10",
                "weekday":4, "band":"evening", "tag_id":null, "on_time":false, "late_days":2
            })
        );
    }

    #[test]
    fn stats_report_response_matches_typescript() {
        let day = "2026-12-24";
        // 各序列只取一格，逐项核对返回字段。
        let report = StatsReport {
            scope: StatsScope::Week,
            rolling: true,
            from: "2026-12-18".into(),
            to: day.into(),
            today: day.into(),
            done_count: 3,
            on_time_count: 2,
            late_count: 1,
            event_count: 0,
            on_time_rate: Some(67),
            open_count: 0,
            planned_count: 3,
            active_days: 1,
            current_streak: Some(1),
            longest_streak: 1,
            average_done: 0.4,
            series: vec![SeriesPoint {
                key: day.into(),
                done_count: 3,
                on_time_count: 2,
                late_count: 1,
                event_count: 0,
                on_time_rate: Some(67),
                is_future: false,
            }],
            time_heatmap: vec![TimeCell {
                weekday: 4,
                band: DayBand::Morning,
                done_count: 3,
                level: 4,
            }],
            busiest_band: Some(DayBand::Morning),
            day_heatmap: vec![DayCell {
                day: day.into(),
                done_count: 3,
                level: 2,
                is_future: false,
            }],
            weekday_average: vec![WeekdayAverage {
                weekday: 4,
                average: 3.0,
            }],
            busiest_weekday: Some(4),
            tags: vec![TagShare {
                tag_id: None,
                name: "其他".into(),
                color: "#B4BAC5".into(),
                done_count: 3,
                percent: 100,
            }],
            open_items: vec![],
            words: vec![WordCount {
                word: "复习".into(),
                count: 2,
            }],
            records: Records {
                best_day: Some(DayDone {
                    day: day.into(),
                    done_count: 3,
                    event_count: 0,
                }),
                best_month: Some(BestMonth {
                    month: "2026-12".into(),
                    done_count: 3,
                }),
                longest_streak: Some(Streak {
                    days: 1,
                    from: day.into(),
                    to: day.into(),
                }),
            },
        };
        assert_eq!(
            json!(report),
            json!({
                "scope":"week", "rolling":true, "from":"2026-12-18", "to":day, "today":day,
                "done_count":3, "on_time_count":2, "late_count":1, "event_count":0,
                "on_time_rate":67, "open_count":0, "planned_count":3, "active_days":1, "current_streak":1,
                "longest_streak":1, "average_done":0.4,
                "series":[{"key":day, "done_count":3, "on_time_count":2, "late_count":1,
                           "event_count":0, "on_time_rate":67, "is_future":false}],
                "time_heatmap":[{"weekday":4, "band":"morning", "done_count":3, "level":4}],
                "busiest_band":"morning",
                "day_heatmap":[{"day":day, "done_count":3, "level":2, "is_future":false}],
                "weekday_average":[{"weekday":4, "average":3.0}], "busiest_weekday":4,
                "tags":[{"tag_id":null, "name":"其他", "color":"#B4BAC5", "done_count":3, "percent":100}],
                "open_items":[], "words":[{"word":"复习", "count":2}],
                "records":{
                    "best_day":{"day":day, "done_count":3, "event_count":0},
                    "best_month":{"month":"2026-12", "done_count":3},
                    "longest_streak":{"days":1, "from":day, "to":day}
                }
            })
        );
    }

    #[test]
    fn empty_past_report_keeps_null_fields() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        dashboard_storage::migrate(&conn).unwrap();
        let report =
            json!(
                service::report(&conn, StatsScope::Week, false, Some("2020-02-10"), None).unwrap()
            );
        for key in [
            "on_time_rate",
            "current_streak",
            "busiest_band",
            "busiest_weekday",
        ] {
            assert_eq!(report.get(key), Some(&json!(null)), "{key}");
        }
        assert_eq!(report["series"][0].get("on_time_rate"), Some(&json!(null)));
        assert_eq!(
            report["records"],
            json!({
                "best_day":null, "best_month":null, "longest_streak":null
            })
        );
    }
}
