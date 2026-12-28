use crate::{
    actions, assistant_service as svc,
    context_service::local_today,
    logical_day,
    stats_service::{report_on, StatsScope, WeekStart},
    tag_service, todo_service,
};
use chrono::{Local, TimeZone};
use dashboard_domain::{Actor, TodoStatus};
use dashboard_storage::todo_repo;
use rusqlite::Connection;
use serde_json::{json, Value};

const TODAY: &str = "2026-03-11"; // 周三

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn done(c: &Connection, day: &str, tag_id: Option<String>) {
    let mut t = todo_service::create(
        c,
        &todo_service::CreateTodoInput {
            title: "私密标题".into(),
            tag_id,
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    let time = logical_day::parse_day(day)
        .unwrap()
        .and_hms_opt(15, 0, 0)
        .unwrap();
    t.completed_at = Some(Local.from_local_datetime(&time).earliest().unwrap().into());
    t.completed_day = Some(day.into());
    t.status = TodoStatus::Done;
    todo_repo::save(c, &todo_repo::TodoRow(t)).unwrap();
}

fn summary(c: &Connection, scope: StatsScope, today: &str) -> Value {
    let mut refs = actions::new_refs(&svc::brief_on(c, today).unwrap());
    let out = actions::query(c, &mut refs, "stats.summary", json!({"scope":scope})).unwrap();
    assert_eq!(out.card.rows.len(), 3);
    assert!(!out.for_model.contains("私密标题"));
    serde_json::from_str(&out.for_model).unwrap()
}

#[test]
fn t19_periods_ties_and_records() {
    let c = db();
    for day in [
        "2026-02-01",
        "2026-02-02",
        "2026-03-09",
        TODAY,
        "2026-03-12",
        "2026-04-01",
    ] {
        done(&c, day, None);
    }
    for scope in [StatsScope::Week, StatsScope::Month, StatsScope::Year] {
        let r = report_on(&c, scope, false, None, Some(WeekStart::Monday), TODAY).unwrap();
        let v = summary(&c, scope, TODAY);
        let year = scope == StatsScope::Year;
        let (key, period) = if year {
            ("by_month", "month")
        } else {
            ("by_day", "day")
        };
        let points = v[key].as_array().unwrap();
        assert_eq!(
            points.len(),
            if scope == StatsScope::Month { 11 } else { 3 }
        );
        for (row, p) in points.iter().zip(&r.series) {
            assert!(!p.is_future);
            assert_eq!(row[period], p.key);
            assert_eq!(row["done"], p.done_count);
        }
        assert_eq!(v["average"], r.average_done);
        assert_eq!(v["average_unit"], if year { "月均" } else { "日均" });
        assert_eq!(v["active_days"], r.active_days);
        assert_eq!(v["current_streak"], json!(r.current_streak));
        assert_eq!(v["longest_streak"], r.longest_streak);
        assert_eq!(v["busiest_band"], "下午");
        if year {
            assert_eq!(
                v["busiest"],
                json!([{"month":"2026-02","done":2},{"month":"2026-03","done":2}])
            );
            let day = r.records.best_day.unwrap();
            let month = r.records.best_month.unwrap();
            assert_eq!(v["best_day"], json!({"day":day.day,"done":day.done_count}));
            assert_eq!(
                v["best_month"],
                json!({"month":month.month,"done":month.done_count})
            );
            assert!(v.get("by_day").is_none());
        } else {
            assert_eq!(
                v["busiest"],
                json!([{"day":"2026-03-09","weekday":"周一","done":1},{"day":TODAY,"weekday":"周三","done":1}])
            );
            assert_eq!(points.last().unwrap()["weekday"], "周三");
            assert!(v.get("by_month").is_none() && v.get("best_day").is_none());
        }
    }
}

#[test]
fn t19_empty_periods() {
    let c = db();
    for scope in [StatsScope::Week, StatsScope::Month, StatsScope::Year] {
        let v = summary(&c, scope, TODAY);
        assert_eq!(v.get("busiest"), Some(&Value::Null));
        assert_eq!(v.get("busiest_band"), Some(&Value::Null));
        assert_eq!(v["average"], 0.0);
        assert_eq!(v["active_days"], 0);
        if scope == StatsScope::Year {
            assert_eq!(v.get("best_day"), Some(&Value::Null));
            assert_eq!(v.get("best_month"), Some(&Value::Null));
        }
    }
}

#[test]
fn t19_tags_private_and_card_unchanged() {
    let c = db();
    let today = local_today();
    for i in 0..11 {
        let tag = tag_service::create(&c, &format!("私有{i}"), "#109E94", Actor::User).unwrap();
        done(&c, &today, Some(tag.id));
    }
    let r = report_on(&c, StatsScope::Week, false, None, None, &today).unwrap();
    let mut refs = actions::new_refs(&svc::todo_brief(&c).unwrap());
    let read =
        |refs: &mut actions::Refs| actions::query(&c, refs, "stats.summary", json!({})).unwrap();
    let before = c.total_changes();
    let out = read(&mut refs);
    let mut model: Value = serde_json::from_str(&out.for_model).unwrap();
    let expected: Vec<_> = r
        .tags
        .iter()
        .take(10)
        .map(|t| json!({"name":t.name,"done":t.done_count,"percent":t.percent}))
        .collect();
    assert_eq!(model["tags"], json!(expected));
    assert!(!out.for_model.contains("tag_"));
    let mut cli = actions::run(&c, "stats.summary", json!({}), Actor::Cli).unwrap();
    assert_eq!(before, c.total_changes());
    cli["result_id"] = json!(out.card.result_id);
    assert_eq!(cli, json!(out.card));
    assert_eq!(cli["headline"], json!({"value":"11","unit":"件已完成"}));
    assert_eq!(cli["rows"].as_array().unwrap().len(), 3);
    for k in ["tags", "by_day", "average", "busiest", "active_days"] {
        assert!(cli.get(k).is_none());
    }
    svc::set_include_todos(&c, false).unwrap();
    let hidden = read(&mut refs);
    assert!(!hidden.for_model.contains("私有"));
    model.as_object_mut().unwrap().remove("tags");
    assert_eq!(
        serde_json::from_str::<Value>(&hidden.for_model).unwrap(),
        model
    );
}
