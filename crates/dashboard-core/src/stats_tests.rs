use crate::{
    fixtures, list_activity,
    logical_day::{add_days, parse_day},
    special_day_service::{self, CreateSpecialDayInput},
    stats::{self, DayBand::*, StatsReport, StatsScope::*, WeekStart},
    stats_service::{completed_on, report_on},
    tag_service,
    todo_service::*,
};
use chrono::{Local, TimeZone, Utc};
use dashboard_domain::{Actor, Schedule, Todo, TodoStatus};
use dashboard_storage::{sync_repo, todo_repo};
use rusqlite::Connection;
use serde_json::json;

const CLI: Actor = Actor::Cli;
const TODAY: &str = "2026-02-02"; // 周一

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn day(offset: i64) -> String {
    add_days(TODAY, offset).unwrap()
}

fn open(id: &str, s: Schedule) -> Todo {
    let ts = parse_day(TODAY)
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc();
    Todo {
        repeat: Default::default(),
        repeat_interval: 1,
        repeat_weekdays: vec![],
        id: format!("tdo_{id}"),
        title: id.into(),
        schedule: s,
        notes: String::new(),
        parent_id: None,
        tag_id: None,
        location: String::new(),
        kind: Default::default(),
        color: None,
        reminders: vec![],
        remind_alarm: false,
        status: TodoStatus::Open,
        completed_day: None,
        completed_at: None,
        created_at: ts,
        updated_at: ts,
        deleted_at: None,
        sort_order: 0.,
    }
}

fn done(id: &str, date: &str, hour: u32) -> Todo {
    let local = parse_day(date).unwrap().and_hms_opt(hour, 0, 0).unwrap();
    Todo {
        status: TodoStatus::Done,
        completed_day: Some(date.into()),
        completed_at: Some(
            Local
                .from_local_datetime(&local)
                .earliest()
                .unwrap()
                .with_timezone(&Utc),
        ),
        ..open(id, Schedule::default())
    }
}

fn span(a: &str, b: &str) -> Schedule {
    serde_json::from_value(json!({"start":{"day":a,"time":"08:00"},"end":{"day":b,"time":"16:00"}}))
        .unwrap()
}

fn save(c: &Connection, t: &Todo) {
    todo_repo::save(c, &todo_repo::TodoRow(t.clone())).unwrap();
}

fn week(c: &Connection) -> StatsReport {
    report_on(c, Week, false, None, None, TODAY).unwrap()
}

#[test]
fn t1_periods_and_validation() {
    let now = "2025-01-01";
    for (scope, rolling, anchor, from, to) in [
        (Week, false, None, "2024-12-30", "2025-01-05"),
        (Month, false, Some("2024-02-29"), "2024-02-01", "2024-02-29"),
        (Month, false, Some("2023-02-28"), "2023-02-01", "2023-02-28"),
        (Year, false, Some("2024-02-29"), "2024-01-01", "2024-12-31"),
        (Week, true, None, "2024-12-26", now),
        (Month, true, None, "2024-12-03", now),
        (Year, true, None, "2024-02-01", now),
        (Month, false, Some("2025-01-31"), now, "2025-01-31"),
    ] {
        assert_eq!(
            stats::period(scope, rolling, anchor, None, now).unwrap(),
            (from.into(), to.into())
        );
    }
    for (s, r, a) in [
        (Week, false, "2025-01-06"),
        (Month, false, "2025-02-29"),
        (Year, true, now),
        (Week, false, "2024-1-1"),
    ] {
        assert!(stats::period(s, r, Some(a), None, now).is_err());
    }
}

#[test]
fn sunday_week_includes_anchor_across_year_and_rejects_future_start() {
    let now = "2025-01-01";
    let sunday = Some(WeekStart::Sunday);
    for anchor in [Some("2024-12-29"), Some(now), Some("2025-01-04"), None] {
        assert_eq!(
            stats::period(Week, false, anchor, sunday, now).unwrap(),
            ("2024-12-29".into(), "2025-01-04".into())
        );
    }
    assert!(stats::period(Week, false, Some("2025-01-05"), sunday, now).is_err());
}

#[test]
fn sunday_week_keeps_monday_based_weekday_numbers() {
    let c = db();
    save(&c, &done("sunday", "2026-02-01", 12));
    let r = report_on(&c, Week, false, None, Some(WeekStart::Sunday), TODAY).unwrap();
    assert_eq!(r.series[0].key, "2026-02-01");
    assert_eq!(r.series[0].done_count, 1);
    assert_eq!(r.busiest_weekday, Some(7));
}

#[test]
fn week_start_ignored_outside_calendar_weeks() {
    for (scope, rolling) in [
        (Month, false),
        (Year, false),
        (Week, true),
        (Month, true),
        (Year, true),
    ] {
        assert_eq!(
            stats::period(scope, rolling, None, Some(WeekStart::Sunday), TODAY).unwrap(),
            stats::period(scope, rolling, None, None, TODAY).unwrap()
        );
    }
}

#[test]
fn t2_effective_deadlines_and_reopen() {
    let c = db();
    let p = open("parent", Schedule::on(&day(-2)));
    save(&c, &p);
    for (name, s) in [
        ("undated", Schedule::default()),
        (
            "deadline",
            serde_json::from_value(json!({"end":{"day":TODAY,"time":"06:00"}})).unwrap(),
        ),
        ("interval", span(TODAY, TODAY)),
        ("cross", span(&day(-4), &day(-1))),
        ("moved", Schedule::on(&day(-1))),
    ] {
        save(
            &c,
            &Todo {
                schedule: s,
                ..done(name, TODAY, 20)
            },
        );
    }
    move_todo(&c, "tdo_moved", Some(TODAY), CLI).unwrap();
    for (name, s) in [
        ("inherit", Schedule::default()),
        ("clamped", Schedule::on(TODAY)),
    ] {
        save(
            &c,
            &Todo {
                parent_id: Some(p.id.clone()),
                schedule: s,
                ..done(name, TODAY, 12)
            },
        );
    }
    let r = week(&c);
    assert_eq!((r.done_count, r.on_time_count, r.late_count), (7, 4, 3));
    let items = completed_on(&c, TODAY, TODAY, TODAY).unwrap();
    for item in items {
        assert_eq!(
            item.late_days,
            match item.title.as_str() {
                "cross" => 1,
                "inherit" | "clamped" => 2,
                _ => 0,
            }
        );
        assert_eq!(item.on_time, item.late_days == 0);
    }
    set_deleted(&c, &p.id, true, CLI).unwrap();
    assert_eq!(week(&c).done_count, 5);
    set_deleted(&c, "tdo_moved", true, CLI).unwrap();
    set_done(&c, "tdo_cross", false, None, CLI).unwrap();
    assert_eq!(week(&c).done_count, 3);
}

#[test]
fn t3_open_roots_in_period_and_carry() {
    let c = db();
    for (id, s) in [
        ("future", Schedule::on(&day(7))),
        ("later", Schedule::on(&day(4))),
        ("early", span(TODAY, TODAY)),
        ("today", Schedule::on(TODAY)),
        ("overlap", span(&day(-10), &day(-2))),
        ("older", Schedule::on(&day(-8))),
        ("none", Schedule::default()),
    ] {
        save(&c, &open(id, s));
    }
    save(
        &c,
        &Todo {
            parent_id: Some("tdo_later".into()),
            ..open("child", Schedule::on(TODAY))
        },
    );
    let titles = |r: StatsReport| {
        r.open_items
            .into_iter()
            .map(|v| v.todo.title)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        titles(week(&c)),
        ["older", "overlap", "early", "today", "later"]
    );
    let past = report_on(&c, Week, false, Some(&day(-1)), None, TODAY).unwrap();
    assert_eq!(past.current_streak, None);
    assert_eq!(titles(past), ["overlap"]);
}

#[test]
fn t4_design_counts_and_seeded_totals() {
    let c = db();
    for i in 0..80 {
        let mut t = done(&i.to_string(), TODAY, 10);
        if i < 12 {
            t.schedule = Schedule::on(&day(-1));
        }
        save(&c, &t);
    }
    for i in 0..5 {
        save(&c, &open(&format!("open{i}"), Schedule::on(TODAY)));
    }
    let r = week(&c);
    assert_eq!(
        (
            r.done_count,
            r.on_time_count,
            r.late_count,
            r.on_time_rate,
            r.open_count,
            r.planned_count
        ),
        (80, 68, 12, Some(85), 5, 85)
    );
    let mut seed = 14_u64;
    let mut next = |n: u64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        (seed >> 32) % n
    };
    let tag = tag_service::create(&c, "工作", "#112233", CLI).unwrap();
    for i in 0..600 {
        let d = day(-(next(400) as i64));
        let mut t = done(&format!("random{i}"), &d, next(24) as u32);
        t.schedule = Schedule::on(&add_days(&d, next(7) as i64 - 3).unwrap());
        t.tag_id = (next(2) == 1).then(|| tag.id.clone());
        t.parent_id = (next(4) == 0).then(|| "tdo_open0".into());
        t.deleted_at = (next(11) == 0).then_some(t.created_at);
        save(&c, &t);
    }
    for s in [Week, Month, Year] {
        for rolling in [false, true] {
            let r = report_on(&c, s, rolling, None, None, TODAY).unwrap();
            let n = r.done_count;
            assert_eq!(r.open_items.len(), r.open_count);
            assert_eq!(r.planned_count, n + r.open_count);
            assert_eq!(n, r.on_time_count + r.late_count);
            assert_eq!(n, r.series.iter().map(|v| v.done_count).sum::<usize>());
            assert_eq!(n, r.day_heatmap.iter().map(|v| v.done_count).sum::<usize>());
            assert_eq!(
                n,
                r.time_heatmap.iter().map(|v| v.done_count).sum::<usize>()
            );
            assert_eq!(n, r.tags.iter().map(|v| v.done_count).sum::<usize>());
            assert_eq!(n, completed_on(&c, &r.from, &r.to, TODAY).unwrap().len());
        }
    }
}

#[test]
fn t5_series_and_elapsed_averages() {
    let c = db();
    for (i, d) in [0, 0, 0, -7, -7, 1].into_iter().enumerate() {
        save(&c, &done(&i.to_string(), &day(d), 9));
    }
    let r = week(&c);
    assert_eq!((r.series.len(), r.average_done, r.active_days), (7, 3., 1));
    assert!(r.series[1..]
        .iter()
        .all(|s| s.is_future && s.done_count == 0 && s.on_time_rate.is_none()));
    assert!(r.day_heatmap[1..]
        .iter()
        .all(|d| d.is_future && d.done_count == 0));
    assert_eq!(r.busiest_weekday, Some(1));
    let r = report_on(&c, Month, false, None, None, TODAY).unwrap();
    assert_eq!((r.series.len(), r.average_done), (28, 1.5));
    let r = report_on(&c, Year, false, None, None, TODAY).unwrap();
    assert_eq!((r.series.len(), r.average_done), (12, 2.5));
    assert_eq!((&*r.series[0].key, r.series[0].done_count), ("2026-01", 2));
    assert!(!r.series[1].is_future && r.series[2].is_future);
    assert_eq!(r.weekday_average.len(), 7);
    assert_eq!(r.weekday_average[0].average, 1.);
    let r = report_on(&c, Month, true, None, None, TODAY).unwrap();
    assert_eq!(r.average_done, 0.2);
}

#[test]
fn t6_local_bands_relative_levels_and_ties() {
    let c = db();
    for (h, n) in [(0, 1), (9, 2), (12, 5), (18, 5)] {
        for i in 0..n {
            save(&c, &done(&format!("{h}-{i}"), TODAY, h));
        }
    }
    let r = week(&c);
    assert_eq!(r.time_heatmap.len(), 28);
    for (band, n, level) in [
        (Early, 1, 1),
        (Morning, 2, 2),
        (Afternoon, 5, 4),
        (Evening, 5, 4),
    ] {
        let cell = r
            .time_heatmap
            .iter()
            .find(|v| v.weekday == 1 && v.band == band)
            .unwrap();
        assert_eq!((cell.done_count, cell.level), (n, level));
    }
    assert_eq!(r.busiest_band, Some(Afternoon));
    assert_eq!(json!(r.busiest_band), "afternoon");
}

#[test]
fn t7_daily_levels_home_heatmap_and_streaks() {
    let c = db();
    for i in 1..=8 {
        for j in 0..i {
            save(&c, &done(&format!("{i}-{j}"), &day(-i), 16));
        }
    }
    let h = heatmap_on(&c, 2, TODAY).unwrap();
    let r = report_on(&c, Week, true, None, None, TODAY).unwrap();
    assert_eq!(r.current_streak, Some(h.streak_days));
    assert_eq!((h.streak_days, r.longest_streak), (8, 6));
    for d in &r.day_heatmap {
        assert_eq!(
            d.done_count,
            h.days.iter().find(|s| s.day == d.day).unwrap().done_count
        );
    }
    assert_eq!(
        (0..=8).map(stats::level).collect::<Vec<_>>(),
        [0, 1, 1, 2, 2, 3, 3, 4, 4]
    );
    save(&c, &done("now", TODAY, 0));
    assert_eq!(week(&c).current_streak, Some(9));
}

#[test]
fn t8_tag_inheritance_rounding_and_deleted_tags() {
    let c = db();
    let a = tag_service::create(&c, "甲", "#112233", CLI).unwrap();
    let b = tag_service::create(&c, "乙", "#223344", CLI).unwrap();
    let p = Todo {
        tag_id: Some(a.id.clone()),
        ..open("parent", Schedule::default())
    };
    save(&c, &p);
    for (name, id) in [
        ("inherit", None),
        ("own", Some(b.id.clone())),
        ("missing", Some("tag_missing".into())),
    ] {
        save(
            &c,
            &Todo {
                parent_id: Some(p.id.clone()),
                tag_id: id,
                ..done(name, TODAY, 11)
            },
        );
    }
    let r = week(&c);
    assert_eq!(
        r.tags.iter().map(|v| v.percent).collect::<Vec<_>>(),
        [34, 33, 33]
    );
    assert!(r.tags[2].tag_id.is_none());
    tag_service::set_deleted(&c, &b.id, true, CLI).unwrap();
    let r = week(&c);
    assert_eq!(r.tags[0].tag_id, Some(a.id.clone()));
    assert_eq!((r.tags[0].percent, r.tags[1].percent), (33, 67));
    assert_eq!((&*r.tags[1].name, &*r.tags[1].color), ("其他", "#B4BAC5"));
    for item in completed_on(&c, TODAY, TODAY, TODAY).unwrap() {
        assert_eq!(item.tag_id, (item.title == "inherit").then(|| a.id.clone()));
    }
    tag_service::set_deleted(&c, &a.id, true, CLI).unwrap();
    let r = week(&c);
    assert_eq!((r.tags.len(), r.tags[0].percent), (1, 100));
}

#[test]
fn t9_words_quantities_case_and_limit() {
    let c = db();
    for (h, title) in [
        (8, "cpa，CPA！财管：第 6 章习题 30 道"),
        (
            10,
            "Cpa / 3 公里；12345，１２３。第12节复习，太长太长太长太长太长太长",
        ),
    ] {
        save(
            &c,
            &Todo {
                title: title.into(),
                ..done(&h.to_string(), TODAY, h)
            },
        );
    }
    let r = week(&c);
    assert_eq!(
        r.words
            .iter()
            .map(|v| (&*v.word, v.count))
            .collect::<Vec<_>>(),
        [("Cpa", 2), ("习题", 1), ("复习", 1), ("财管", 1)]
    );
    for i in 0..70 {
        save(&c, &done(&format!("word{i}"), TODAY, 12));
    }
    let r = week(&c);
    assert_eq!((r.words.len(), r.words[0].count), (60, 2));
}

#[test]
fn t10_empty_and_recent_records() {
    let c = db();
    let r = week(&c);
    assert_eq!(
        (r.current_streak, r.longest_streak, r.average_done),
        (Some(0), 0, 0.)
    );
    assert!(r.on_time_rate.is_none() && r.busiest_band.is_none() && r.busiest_weekday.is_none());
    assert!(r.tags.is_empty() && r.words.is_empty());
    assert_eq!(
        json!(r.records),
        json!({"best_day":null,"best_month":null,"longest_streak":null})
    );
    for i in [-5, -4, -1, 0] {
        save(&c, &done(&i.to_string(), &day(i), 11));
    }
    let r = report_on(&c, Year, false, None, None, TODAY).unwrap();
    assert_eq!(
        json!(r.records),
        json!({"best_day":{"day":TODAY,"done_count":1,"event_count":0},"best_month":{"month":"2026-02","done_count":2},"longest_streak":{"days":2,"from":day(-1),"to":TODAY}})
    );
}

#[test]
fn t11_completed_order_clock_weekday_and_bounds() {
    let c = db();
    save(&c, &done("older", TODAY, 9));
    let mut t = done("latest", TODAY, 21);
    t.completed_at = t.completed_at.map(|v| v + chrono::Duration::minutes(10));
    t.completed_day = Some(day(-1));
    save(&c, &t);
    let rows = completed_on(&c, &day(-365), TODAY, TODAY).unwrap();
    assert_eq!(rows.len(), 2);
    let v = &rows[0];
    assert_eq!(
        (&*v.id, &*v.completed_time, v.weekday, v.band),
        ("tdo_latest", "21:10", 7, Some(Evening))
    );
    assert!(completed_on(&c, &day(-366), TODAY, TODAY).is_err());
    assert!(completed_on(&c, TODAY, &day(-1), TODAY).is_err());
    assert!(completed_on(&c, "2026-2-1", TODAY, TODAY).is_err());
}

#[test]
fn t12_range_matches_daily_agendas_and_month() {
    let c = db();
    save(&c, &open("span", span(&day(-2), TODAY)));
    save(&c, &open("overdue", Schedule::on(&day(-3))));
    save(&c, &done("undated", &day(-1), 11));
    save(
        &c,
        &Todo {
            schedule: Schedule::on(&day(-3)),
            ..done("late", TODAY, 9)
        },
    );
    let p = open("future", Schedule::on(&day(3)));
    save(&c, &p);
    save(
        &c,
        &Todo {
            parent_id: Some(p.id),
            schedule: Schedule::on(&day(-1)),
            ..done("child", &day(-1), 17)
        },
    );
    let days = range_summary_on(&c, &day(-2), &day(121), TODAY).unwrap();
    assert_eq!(days.len(), 124);
    let month = month_summary_on(&c, "2026-02", TODAY).unwrap();
    assert_eq!(json!(month), json!(days[1..29]));
    for d in &days {
        let g = agenda_on(&c, &d.day, TODAY).unwrap();
        assert_eq!(d.total_count, g.total_count);
        let unfinished_events = d.event_count - d.ended_event_count;
        assert_eq!(d.has_open, g.total_count > g.done_count + unfinished_events);
        assert_eq!(d.level, stats::level(g.total_count));
        assert_eq!(d.planned_count, g.planned.len());
        assert_eq!(
            d.open_count + d.done_count + unfinished_events,
            d.planned_count
        );
        assert_eq!(d.carried_count, g.carried.len());
    }
    let d = &days[1];
    assert_eq!(
        (d.total_count, d.planned_count, d.done_count, d.level),
        (2, 1, 1, 1)
    );
    // 特殊日逐日与当天清单一致，且不改变任何数量。
    let before = json!(days);
    for (name, on) in [("生日", day(-1)), ("纪念日", day(5))] {
        let kind = serde_json::from_value(json!("anniversary")).unwrap();
        let input = CreateSpecialDayInput {
            kind,
            name: name.into(),
            day: on,
            notes: String::new(),
            color: None,
            repeat: None,
            reminders: vec![],
        };
        special_day_service::create(&c, &input, CLI).unwrap();
    }
    let mut marked = range_summary_on(&c, &day(-2), &day(121), TODAY).unwrap();
    assert_eq!(marked[1].special_days[0].special_day.name, "生日");
    for d in &mut marked {
        let g = agenda_on(&c, &d.day, TODAY).unwrap();
        assert_eq!(json!(d.special_days), json!(g.special_days));
        d.special_days.clear();
    }
    assert_eq!(json!(marked), before);
    assert!(range_summary(&c, TODAY, &day(124)).is_err());
    assert!(range_summary(&c, TODAY, &day(-1)).is_err());

    let legacy = fixtures::v10();
    dashboard_storage::migrate(&legacy).unwrap();
    let today = "2026-12-27";
    let counts = range_summary_on(&legacy, "2026-12-01", "2026-12-31", today).unwrap();
    for d in counts {
        let g = agenda_on(&legacy, &d.day, today).unwrap();
        let unfinished_events = d.event_count - d.ended_event_count;
        assert_eq!(
            (d.total_count, d.has_open),
            (
                g.total_count,
                g.total_count > g.done_count + unfinished_events
            )
        );
    }
}

#[test]
fn t13_batch_atomic_idempotent_parent_restore_and_audit() {
    let c = db();
    let add = |name: &str, parent_id| {
        create(
            &c,
            &CreateTodoInput {
                title: name.into(),
                parent_id,
                ..Default::default()
            },
            CLI,
        )
        .unwrap()
    };
    let p = add("parent", None);
    let child = add("child", Some(p.id.clone()));
    let other = add("other", None);
    fixtures::observe_snapshots(&c);
    let ids = [
        child.id.clone(),
        p.id.clone(),
        other.id.clone(),
        p.id.clone(),
    ];
    let counts = || {
        (
            sync_repo::list(&c).unwrap().len(),
            list_activity(&c, 100, None).unwrap().len(),
            fixtures::refreshes(&c),
        )
    };
    assert!(set_deleted_many(&c, &[p.id.clone(), "missing".into()], true, CLI).is_err());
    assert!(set_deleted_many(&c, &vec![p.id.clone(); 501], true, CLI).is_err());
    assert_eq!(counts(), (3, 3, 0));
    assert!(get_todo(&c, &child.id).is_ok());
    for _ in 0..2 {
        let result = set_deleted_many(&c, &ids, true, CLI).unwrap();
        assert_eq!(result.len(), 2);
        assert_eq!(counts(), (5, 5, 1));
        assert!(get_todo(&c, &child.id).is_err());
        assert!(todo_repo::get(&c, &child.id)
            .unwrap()
            .unwrap()
            .deleted_at
            .is_none());
    }
    assert!(set_deleted_many(&c, &[other.id.clone(), child.id.clone()], false, CLI).is_err());
    assert_eq!(counts(), (5, 5, 1));
    assert!(get_todo(&c, &other.id).is_err());
    set_deleted_many(&c, &ids, false, CLI).unwrap();
    assert_eq!(counts(), (7, 7, 2));
    assert_eq!(show(&c, &p.id).unwrap().view.children[0].todo.id, child.id);
}

#[test]
fn t14_search_fields_escapes_order_visibility_and_limits() {
    let c = db();
    let p = open("parent", Schedule::on(&day(-2)));
    save(&c, &p);
    save(
        &c,
        &Todo {
            parent_id: Some(p.id.clone()),
            ..open("CPA_child", Schedule::default())
        },
    );
    save(&c, &open("cpa%", Schedule::on(TODAY)));
    save(&c, &open("cpa", Schedule::default()));
    save(
        &c,
        &Todo {
            notes: "Cpa".into(),
            ..open("notes", Schedule::on(TODAY))
        },
    );
    save(
        &c,
        &Todo {
            location: "CPA\\room".into(),
            ..open("place", Schedule::on(&day(-3)))
        },
    );
    let titles = |q| {
        search_on(&c, q, None, TODAY)
            .unwrap()
            .into_iter()
            .map(|v| v.todo.title)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        titles(" cPa "),
        ["cpa%", "CPA_child", "cpa", "notes", "place"]
    );
    save(&c, &open("École", Schedule::default()));
    assert_eq!(titles("éCOLE"), ["École"]);
    assert_eq!(titles("%"), ["cpa%"]);
    assert_eq!(titles("_"), ["CPA_child"]);
    assert_eq!(titles("\\"), ["place"]);
    assert!(search(&c, "  ", None).is_err());
    assert!(search(&c, "cpa", Some(201)).is_err());
    set_deleted(&c, &p.id, true, CLI).unwrap();
    set_deleted(&c, "tdo_cpa%", true, CLI).unwrap();
    assert_eq!(titles("cpa"), ["cpa", "notes", "place"]);
    for i in 0..210 {
        save(&c, &open(&format!("test{i}"), Schedule::default()));
    }
    for (limit, n) in [(None, 50), (Some(200), 200), (Some(2), 2)] {
        assert_eq!(search(&c, "test", limit).unwrap().len(), n);
    }
}

#[test]
#[ignore = "release 下手动计时"]
fn report_year_10k() {
    let c = db();
    let tag = tag_service::create(&c, "工作", "#123456", CLI).unwrap();
    let dates = crate::logical_day::days_inclusive("2026-01-01", "2026-12-31").unwrap();
    let tx = c.unchecked_transaction().unwrap();
    for i in 0..10_000 {
        let d = &dates[(i / 2) % dates.len()];
        let mut t = done(&i.to_string(), d, (i % 24) as u32);
        t.title = format!("CPA 财管：第 {} 章习题 30 道", i % 20);
        if i % 2 == 0 {
            t.schedule = Schedule::on(d);
            t.tag_id = Some(tag.id.clone());
        } else {
            t.parent_id = Some(format!("tdo_{}", i - 1));
        }
        save(&tx, &t);
    }
    tx.commit().unwrap();
    let start = std::time::Instant::now();
    let r = report_on(&c, Year, false, None, None, "2026-12-31").unwrap();
    eprintln!("全年 10000 条（含 5000 子任务） {:?}", start.elapsed());
    assert_eq!(
        (r.done_count, r.tags[0].done_count, r.active_days),
        (10_000, 10_000, 365)
    );
}

// 023 F 组。直接保存起点，日程不需要写入完成记录。
fn event(id: &str, first: &str, last: &str, all_day: bool) -> Todo {
    let schedule = serde_json::from_value(json!({
        "start":{"day":first,"time":(!all_day).then_some("15:00")},
        "end":{"day":last,"time":(!all_day).then_some("16:00")},
        "all_day":all_day
    }))
    .unwrap();
    Todo {
        kind: dashboard_domain::TodoKind::Event,
        ..open(id, schedule)
    }
}

#[test]
fn f1_end_day_and_minute() {
    let c = db();
    save(&c, &event("today", TODAY, TODAY, false));
    save(&c, &event("cross", &day(-2), TODAY, false));
    save(&c, &event("all", &day(-3), &day(-1), true));
    save(&c, &event("ongoing", &day(-1), TODAY, true));
    save(&c, &event("future", &day(1), &day(1), false));
    for (minute, n) in [(959, 0), (960, 2)] {
        let _clock = crate::context_service::fixed_now(TODAY, minute);
        let r = crate::stats_service::report(&c, Week, true, None, None).unwrap();
        assert_eq!(r.done_count, n + 1);
        assert_eq!(r.series[5].done_count, 1);
        assert_eq!(r.series[6].done_count, n);
        assert_eq!(
            crate::stats_service::completed(&c, TODAY, TODAY)
                .unwrap()
                .len(),
            n
        );
        assert_eq!(heatmap(&c, 2).unwrap().total_done, n + 1);
    }
}

#[test]
fn f2_counts_and_rates_in_all_scopes() {
    let _clock = crate::context_service::fixed_now(TODAY, 960);
    let c = db();
    save(&c, &done("early", TODAY, 12));
    save(
        &c,
        &Todo {
            schedule: Schedule::on(&day(-1)),
            ..done("late", TODAY, 14)
        },
    );
    save(&c, &event("ended", TODAY, TODAY, false));
    save(&c, &event("ongoing", TODAY, TODAY, true));
    for scope in [Week, Month, Year] {
        let r = report_on(&c, scope, false, None, None, TODAY).unwrap();
        assert_eq!(
            (r.done_count, r.on_time_count, r.late_count, r.on_time_rate),
            (3, 1, 1, Some(50))
        );
        assert_eq!(json!(r)["event_count"], 1);
        for point in r.series {
            let n = usize::from(point.done_count > 0);
            assert_eq!(
                (point.done_count, point.on_time_count, point.late_count),
                (3 * n, n, n)
            );
            assert_eq!(json!(point)["event_count"], n);
            assert_eq!(point.on_time_rate, (n > 0).then_some(50));
        }
    }
}

#[test]
fn f3_events_only_have_no_rate() {
    let c = db();
    save(&c, &event("only", &day(-1), &day(-1), false));
    let r = report_on(&c, Month, false, None, None, TODAY).unwrap();
    assert_eq!(r.done_count, 1);
    assert_eq!(json!(r).get("on_time_rate"), Some(&json!(null)));
    assert_eq!(json!(r.series[0]).get("on_time_rate"), Some(&json!(null)));
}

#[test]
fn f4_events_never_bridge_streaks() {
    let _clock = crate::context_service::fixed_now(TODAY, 960);
    let c = db();
    save(
        &c,
        &Todo {
            repeat: dashboard_domain::TodoRepeat::Daily,
            ..event("daily", &day(-12), &day(-12), false)
        },
    );
    let report = || report_on(&c, Week, true, None, None, TODAY).unwrap();
    let r = report();
    assert_eq!(r.done_count, 7);
    assert_eq!(
        (r.active_days, r.longest_streak, r.current_streak),
        (0, 0, Some(0))
    );
    assert!(r.records.longest_streak.is_none());
    let h = heatmap(&c, 2).unwrap();
    assert_eq!((h.total_done, h.streak_days), (8, 0));
    assert!(h
        .days
        .iter()
        .all(|d| d.done_count == 1 && json!(d)["event_count"] == 1));
    for i in [-4, -2, -1] {
        save(&c, &done(&i.to_string(), &day(i), 11));
    }
    let r = report();
    assert_eq!(
        (r.active_days, r.longest_streak, r.current_streak),
        (3, 2, Some(2))
    );
    assert_eq!(
        json!(r.records.longest_streak),
        json!({"days":2,"from":day(-2),"to":day(-1)})
    );
    assert_eq!(heatmap(&c, 2).unwrap().streak_days, 2);
}

#[test]
fn f5_event_distributions_and_records() {
    let c = db();
    let tag = tag_service::create(&c, "工作", "#112233", CLI).unwrap();
    for all in [true, false] {
        let mut t = event(if all { "all" } else { "timed" }, &day(-2), &day(-1), all);
        t.title = "会议".into();
        t.tag_id = Some(tag.id.clone());
        if !all {
            t.schedule.start.as_mut().unwrap().time = Some("08:00".into());
        }
        save(&c, &t);
    }
    let r = report_on(&c, Month, false, None, None, TODAY).unwrap();
    assert_eq!(
        (r.series[0].done_count, r.day_heatmap[0].done_count),
        (2, 2)
    );
    assert_eq!((r.average_done, r.weekday_average[6].average), (1., 2.));
    assert_eq!(r.busiest_weekday, Some(7));
    assert_eq!(r.busiest_band, Some(Afternoon));
    assert_eq!(
        r.time_heatmap.iter().map(|v| v.done_count).sum::<usize>(),
        1
    );
    assert_eq!(
        (&r.tags[0].tag_id, r.tags[0].done_count),
        (&Some(tag.id), 2)
    );
    assert_eq!((&*r.words[0].word, r.words[0].count), ("会议", 2));
    let best = r.records.best_day.unwrap();
    assert_eq!((best.day, best.done_count), (day(-1), 2));
    let month = r.records.best_month.unwrap();
    assert_eq!((&*month.month, month.done_count), ("2026-02", 2));
    let h = heatmap_on(&c, 2, TODAY).unwrap();
    assert_eq!(h.total_done, r.done_count);
    assert_eq!(
        json!(h.days[6]),
        json!({"day":day(-1),"done_count":2,"event_count":2})
    );
}

#[test]
fn f6_open_and_planned_exclude_unfinished_events() {
    let c = db();
    save(&c, &open("task", Schedule::on(TODAY)));
    save(&c, &event("ongoing", &day(-1), TODAY, true));
    save(&c, &event("later", &day(1), &day(1), false));
    save(&c, &event("ended", &day(-1), &day(-1), true));
    let r = report_on(&c, Month, false, None, None, TODAY).unwrap();
    assert_eq!(
        (r.open_count, r.open_items.len(), r.planned_count),
        (1, 1, 2)
    );
    assert_eq!(r.open_items[0].todo.title, "task");
}

#[test]
fn f7_completed_event_fields() {
    let c = db();
    save(&c, &event("all", &day(-2), &day(-1), true));
    save(&c, &event("timed", &day(-2), &day(-1), false));
    save(&c, &done("task", &day(-1), 11));
    let items = json!(completed_on(&c, &day(-1), &day(-1), TODAY).unwrap());
    assert_eq!(items.as_array().unwrap().len(), 3);
    for (id, time, band) in [
        ("timed", "16:00", json!("afternoon")),
        ("all", "", json!(null)),
        ("task", "11:00", json!("morning")),
    ] {
        let item = items
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["title"] == id)
            .unwrap();
        assert_eq!(item["kind"], if id == "task" { "todo" } else { "event" });
        assert_eq!(item["completed_day"], day(-1));
        assert_eq!(item["completed_time"], time);
        assert_eq!(item.get("band"), Some(&band));
        assert_eq!(item["on_time"], true);
        assert_eq!(item["late_days"], 0);
    }
}

#[test]
fn f8_deadlines_compare_dates_only() {
    let c = db();
    for (id, date) in [("same", TODAY), ("next", &day(1))] {
        save(
            &c,
            &Todo {
                schedule: serde_json::from_value(json!({"end":{"day":TODAY,"time":"15:00"}}))
                    .unwrap(),
                ..done(id, date, 17)
            },
        );
        let row = completed_on(&c, date, date, date).unwrap().pop().unwrap();
        assert_eq!(
            (row.on_time, row.late_days),
            (id == "same", i64::from(id == "next"))
        );
    }
}

#[test]
fn f9_weekly_cross_day_delete_and_restore() {
    let c = db();
    let mut t = Todo {
        repeat: dashboard_domain::TodoRepeat::Weekly,
        ..event("weekly", "2024-01-01", "2024-01-02", false)
    };
    let (from, to) = ("2026-01-06", "2026-12-31");
    let mut expected = vec![];
    let mut start = "2024-01-01".to_string();
    while start.as_str() < to {
        let end = add_days(&start, 1).unwrap();
        if end.as_str() >= from {
            expected.push((Some(start.clone()), end));
        }
        start = add_days(&start, 7).unwrap();
    }
    for deleted in [false, true, false] {
        t.deleted_at = deleted.then_some(t.updated_at);
        save(&c, &t);
        let items = completed_on(&c, from, to, to).unwrap();
        let mut actual: Vec<_> = items
            .into_iter()
            .map(|v| (v.occurrence_day, v.completed_day))
            .collect();
        actual.sort();
        if deleted {
            assert!(actual.is_empty());
        } else {
            assert_eq!(actual, expected);
        }
        assert_eq!(heatmap_on(&c, 52, to).unwrap().total_done, actual.len());
    }
}

#[test]
fn f10_migrated_events_ignore_old_completions() {
    use crate::kind_tests::migration;
    let _clock = crate::context_service::fixed_now("2026-12-29", 600);
    let c = db();
    migration::as_v18(&c).unwrap();
    migration::seed_v18(&c).unwrap();
    dashboard_storage::migrate(&c).unwrap();
    let previous = || {
        (
            todo_repo::get(&c, "M10").unwrap(),
            dashboard_storage::occurrence_repo::between(&c, "2026-12-01", "2026-12-31").unwrap(),
        )
    };
    let before = previous();
    assert_eq!(before.1.iter().filter(|v| v.0 == "M18").count(), 3);
    let r = crate::stats_service::report(&c, Month, false, None, None).unwrap();
    assert_eq!((r.done_count, r.on_time_count + r.late_count), (8, 2));
    assert_eq!(json!(r)["event_count"], 6);
    let h = heatmap(&c, 5).unwrap();
    assert_eq!(h.total_done, r.done_count);
    for n in [2, 9, 16, 23, 27, 28] {
        let day = &r.series[n - 1];
        let cell = h.days.iter().find(|d| d.day == day.key).unwrap();
        assert_eq!(cell.done_count, if n == 28 { 3 } else { 1 });
        assert_eq!(json!(cell)["event_count"], 1);
        assert_eq!(day.done_count, cell.done_count);
    }
    let items = crate::stats_service::completed(&c, &r.from, &r.to).unwrap();
    assert_eq!(items.iter().filter(|v| v.id == "M18").count(), 4);
    for (id, d) in [("M9", "2026-12-28"), ("M10", "2026-12-27")] {
        assert_eq!(
            items
                .iter()
                .filter(|v| v.id == id)
                .map(|v| v.completed_day.as_str())
                .collect::<Vec<_>>(),
            [d]
        );
    }
    assert_eq!(before, previous());
}

#[test]
#[ignore = "手动计时，不设时限"]
fn f11_year_1000_tasks_50_daily_events() {
    let _clock = crate::context_service::fixed_now("2026-12-31", 960);
    let c = db();
    let tx = c.unchecked_transaction().unwrap();
    for i in 0..1000 {
        save(
            &tx,
            &done(
                &format!("task{i}"),
                &add_days("2026-01-01", i % 365).unwrap(),
                10,
            ),
        );
    }
    for i in 0..50 {
        save(
            &tx,
            &Todo {
                repeat: dashboard_domain::TodoRepeat::Daily,
                ..event(&format!("daily{i}"), "2024-12-31", "2024-12-31", false)
            },
        );
    }
    tx.commit().unwrap();
    let start = std::time::Instant::now();
    let r = crate::stats_service::report(&c, Year, false, None, None).unwrap();
    eprintln!("F11 年度统计读取 {:?}", start.elapsed());
    assert_eq!(r.done_count, 1000 + 365 * 50);
    assert_eq!(json!(r)["event_count"], 365 * 50);
}
