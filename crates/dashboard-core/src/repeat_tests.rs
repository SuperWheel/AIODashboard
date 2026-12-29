#[path = "../../dashboard-storage/tests/support/repeat.rs"]
mod migration;
use crate::{
    assistant_service, context_service,
    logical_day::{add_days, parse_day},
    repeat::{self, Rule},
    schedule,
    stats::StatsScope,
    stats_service::{completed_on, report_on},
    sync_merge::{apply_remote_ops, local_change, TODO},
    todo_service::*,
    todo_view::TodoView,
};
use chrono::NaiveDate;
use dashboard_domain::{
    Actor, Hlc, Schedule, SyncOp, TodoOccurrence,
    TodoRepeat::{self, Daily, Monthly, Weekly, Yearly},
    TodoStatus,
};
use dashboard_storage::{migrate, occurrence_repo, sync_repo, todo_repo, with_tx};
use rusqlite::Connection;
use serde_json::{json, Value};

const TODAY: &str = "2026-12-28";
const ID: &str = "tdo_a";
fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    migrate(&c).unwrap();
    c
}

fn change(c: &Connection, id: &str, patch: Value) {
    with_tx(c, |tx| {
        local_change(tx, TODO, id, patch, Actor::Cli, "todo.edit")
    })
    .unwrap();
}

fn seed(c: &Connection, id: &str, day: &str, rule: TodoRepeat) {
    change(
        c,
        id,
        json!({"title":"跑步","schedule":Schedule::on(day),"repeat":rule}),
    );
}

fn record(day: &str, completed: &str) -> TodoOccurrence {
    TodoOccurrence {
        schedule: Schedule::on(day),
        completed_at: format!("{completed}T01:00:00Z").parse().unwrap(),
        completed_day: completed.into(),
    }
}

fn finish(c: &Connection, id: &str, day: &str, completed: &str) {
    change(
        c,
        id,
        json!({format!("occurrence:{day}"):record(day,completed)}),
    );
}

fn date(s: &str) -> NaiveDate {
    parse_day(s).unwrap()
}

fn rule(r: TodoRepeat, start: &str) -> Rule {
    Rule::new(r, &Schedule::on(start), false).unwrap().unwrap()
}

fn state(v: &TodoView) -> Value {
    json!(v.occurrence)["state"].clone()
}

fn day(v: &TodoView) -> &str {
    &v.occurrence.as_ref().unwrap().day
}

fn op(n: usize, patch: Value) -> SyncOp {
    SyncOp {
        entity_type: TODO.into(),
        entity_id: ID.into(),
        op_id: format!("op_{n}"),
        created_at: "2026-01-01T00:00:00Z".parse().unwrap(),
        device_id: "dev".into(),
        hlc: Hlc(format!("{n:013}:00000:dev")),
        patch,
        server_seq: None,
    }
}

#[test]
fn a4_upgrade_matches_replay() {
    let _date = context_service::fixed_day(TODAY);
    let old = db();
    let new = db();
    let base = op(1, json!({"title":"例会","schedule":Schedule::on(TODAY)}));
    apply_remote_ops(&old, std::slice::from_ref(&base)).unwrap();
    migration::as_v14(&old);
    let ops = [
        base,
        op(3, json!({"repeat":"daily","occurrence:2026-12-27":null})),
        op(
            2,
            json!({"repeat":"monthly","occurrence:2026-12-28":record(TODAY,TODAY),"occurrence:2026-12-27":record("2026-12-27",TODAY)}),
        ),
    ];
    for o in &ops[1..] {
        sync_repo::append(&old, o, "remote").unwrap();
    }
    migrate(&old).unwrap();
    apply_remote_ops(&new, &ops).unwrap();
    assert_eq!(
        todo_repo::get(&old, ID).unwrap(),
        todo_repo::get(&new, ID).unwrap()
    );
    assert_eq!(
        sync_repo::clocks(&old, ID).unwrap(),
        sync_repo::clocks(&new, ID).unwrap()
    );
    for d in ["2026-12-27", TODAY] {
        assert_eq!(
            occurrence_repo::get(&old, ID, d).unwrap(),
            occurrence_repo::get(&new, ID, d).unwrap()
        );
    }
}

#[test]
fn b1_b2_b3_anchor_math() {
    for (r, want) in [(Daily, "2027-01-01"), (Weekly, "2027-01-07")] {
        assert_eq!(rule(r, "2026-12-31").nth(1), Some(date(want)));
    }
    let monthly = rule(Monthly, "2023-01-31");
    for (i, d) in [
        "2023-01-31",
        "2023-02-28",
        "2023-03-31",
        "2023-04-30",
        "2023-05-31",
        "2023-06-30",
        "2023-07-31",
        "2023-08-31",
        "2023-09-30",
        "2023-10-31",
        "2023-11-30",
        "2023-12-31",
        "2024-01-31",
        "2024-02-29",
        "2024-03-31",
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(monthly.nth(i as u32), Some(date(d)));
        assert!(monthly.contains(date(d)));
    }
    assert!(!monthly.contains(date("2023-03-28")));
    let yearly = rule(Yearly, "2024-02-29");
    assert_eq!(yearly.nth(1), Some(date("2025-02-28")));
    assert_eq!(yearly.nth(4), Some(date("2028-02-29")));
    assert_eq!(yearly.after(date("2028-02-28")), yearly.nth(4));
    assert!(rule(Daily, "9999-12-31").nth(1).is_none());
}

fn span(a: &str, b: &str) -> Schedule {
    serde_json::from_value(json!({"start":{"day":a},"end":{"day":b},"all_day":true})).unwrap()
}

#[test]
fn b4_schedule_and_inverse() {
    for s in [
        json!({"start":{"day":"2026-01-31","time":"08:00"}}),
        json!({"end":{"day":"2026-01-31","time":"09:00"}}),
        json!({"start":{"day":"2026-01-31","time":"08:00"},"end":{"day":"2026-02-01","time":"09:00"}}),
        json!(span("2026-01-31", "2026-02-01")),
    ] {
        let s: Schedule = serde_json::from_value(s).unwrap();
        let shifted = repeat::at(&s, date("2026-01-31"), date("2026-02-28")).unwrap();
        assert_eq!(schedule::dates(&shifted).unwrap().0, "2026-02-28");
        assert_eq!(
            repeat::at(&shifted, date("2026-02-28"), date("2026-01-31")).unwrap(),
            s
        );
        assert_eq!(shifted, schedule::shifted(&s, 28).unwrap());
        let monthly = rule(Monthly, "2026-01-31");
        assert_eq!(
            monthly
                .origin(date("2026-02-28"), &shifted, Monthly)
                .unwrap(),
            s
        );
        assert_eq!(
            monthly
                .origin(date("2026-02-28"), &shifted, Weekly)
                .unwrap(),
            shifted
        );
        assert_eq!(
            monthly
                .origin(date("2026-02-27"), &shifted, Monthly)
                .unwrap(),
            shifted
        );
    }
}

#[test]
fn b5_direct_window() {
    for r in [Daily, Weekly, Monthly, Yearly] {
        let rule = rule(r, "2023-12-31");
        let (a, b) = (date("2026-11-20"), date("2027-02-05"));
        assert_eq!(
            rule.between(a, b).collect::<Vec<_>>(),
            (0..1200)
                .filter_map(|n| rule.nth(n))
                .filter(|d| (a..=b).contains(d))
                .collect::<Vec<_>>()
        );
    }
}

#[test]
fn b6_invalid_rules() {
    assert!(Rule::new(Daily, &Schedule::default(), false).is_err());
    for (r, n) in [(Daily, 1), (Weekly, 7), (Monthly, 28), (Yearly, 365)] {
        assert!(Rule::new(r, &span(TODAY, &add_days(TODAY, n).unwrap()), false).is_err());
        assert!(Rule::new(r, &Schedule::on(TODAY), true).is_err());
    }
}

#[test]
fn c1_c2_c3_c4_c5_current() {
    let _date = context_service::fixed_day(TODAY);
    let w = rule(Weekly, "2026-12-21");
    for (today, done, want) in [
        ("2026-12-14", vec![], "2026-12-21"),
        ("2026-12-23", vec![], "2026-12-21"),
        (TODAY, vec![], TODAY),
        (TODAY, vec![TODAY], "2027-01-04"),
        (TODAY, vec![TODAY, "2027-01-04"], "2027-01-11"),
    ] {
        assert_eq!(
            w.current(date(today), |d| Ok(done.contains(&d.to_string().as_str())))
                .unwrap(),
            Some(date(want))
        );
    }
    let daily = rule(Daily, "2026-12-25");
    for d in [TODAY, "2026-12-29"] {
        assert_eq!(
            daily.current(date(d), |_| Ok(false)).unwrap(),
            Some(date(d))
        );
    }
}

#[test]
fn c2_c3_c6_overdue() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, "2026-12-21", Weekly);
    assert_eq!(
        agenda_on(&c, "2026-12-23", "2026-12-23").unwrap().carried[0].overdue_days,
        2
    );
    assert_eq!(
        state(&agenda_on(&c, "2026-12-21", TODAY).unwrap().planned[0]),
        "missed"
    );
    // 未写明类型的区间按日程读取，不进入延期清单。
    change(&c, ID, json!({"schedule":span("2026-12-21","2026-12-23")}));
    assert!(agenda_on(&c, "2026-12-24", "2026-12-24")
        .unwrap()
        .carried
        .is_empty());
    // 显式待办收到旧区间后，按结束日判断延期。
    change(&c, ID, json!({"kind":"todo"}));
    assert!(agenda_on(&c, "2026-12-23", "2026-12-23")
        .unwrap()
        .carried
        .is_empty());
    assert_eq!(
        agenda_on(&c, "2026-12-24", "2026-12-24").unwrap().carried[0].overdue_days,
        1
    );
    seed(&c, ID, "2026-12-25", Daily);
    let before = c.total_changes();
    for n in 1..=3 {
        let a = agenda_on(&c, &add_days(TODAY, -n).unwrap(), TODAY).unwrap();
        assert_eq!(state(&a.planned[0]), "missed");
        assert!(!a.planned[0].is_overdue);
    }
    assert_eq!(
        state(&agenda_on(&c, TODAY, TODAY).unwrap().planned[0]),
        "current"
    );
    assert_eq!(before, c.total_changes());
}

#[test]
fn c7_invalid_fallback() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    change(&c, ID, json!({"title":"家务","repeat":"daily"}));
    assert_eq!(undated(&c).unwrap()[0].todo.repeat, TodoRepeat::None);
    change(&c, ID, json!({"schedule":span(TODAY,"2026-12-29")}));
    change(
        &c,
        "tdo_c",
        json!({"title":"拖地","parent_id":ID,"repeat":"weekly","schedule":Schedule::on(TODAY)}),
    );
    let v = show(&c, ID).unwrap().view;
    assert!(v.occurrence.is_none() && v.children[0].occurrence.is_none());
    assert_eq!(v.children[0].todo.repeat, TodoRepeat::None);
    assert_eq!(todo_repo::get(&c, ID).unwrap().unwrap().repeat, Daily);
}

#[test]
fn e1_e3_e4_groups_and_counts() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, "2026-12-07", Weekly);
    finish(&c, ID, "2026-12-07", TODAY);
    let a = agenda_on(&c, TODAY, TODAY).unwrap();
    assert_eq!((a.total_count, a.done_count, a.carried.len()), (2, 1, 0));
    assert_eq!(day(&a.completed_earlier[0]), "2026-12-07");
    assert_eq!(day(&a.planned[0]), TODAY);
    for (d, s) in [
        ("2026-12-07", "done"),
        ("2026-12-14", "missed"),
        (TODAY, "current"),
        ("2027-01-04", "upcoming"),
    ] {
        let a = agenda_on(&c, d, TODAY).unwrap();
        assert_eq!(state(&a.planned[0]), s);
        let rows = range_summary_on(&c, d, d, TODAY).unwrap();
        assert_eq!(
            (rows[0].total_count, rows[0].has_open),
            (a.total_count, a.total_count > a.done_count)
        );
    }
    let c = db();
    let now = context_service::local_today();
    seed(&c, ID, &add_days(&now, -15).unwrap(), Weekly);
    assert_eq!(
        context_service::context_today(&c)
            .unwrap()
            .overdue_todo_count,
        1
    );
}

#[test]
fn e2_e7_calendar_matches_days() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    for (id, r) in [
        (ID, Monthly),
        ("tdo_b", Weekly),
        ("tdo_c", Yearly),
        ("tdo_d", Daily),
    ] {
        seed(
            &c,
            id,
            if r == Weekly {
                "2025-02-01"
            } else {
                "2025-01-31"
            },
            r,
        );
    }
    change(&c, ID, json!({"schedule":span("2025-01-31","2025-02-01")}));
    change(
        &c,
        "tdo_k",
        json!({"parent_id":ID,"title":"子项","schedule":Schedule::on("2025-01-30")}),
    );
    finish(&c, "tdo_d", "2026-01-31", "2026-02-01");
    let days = calendar(&c, "2026-01-29", "2026-03-02").unwrap();
    let summary = range_summary(&c, "2026-01-29", "2026-03-02").unwrap();
    for (a, s) in days.iter().zip(summary) {
        assert_eq!(
            json!(a),
            json!(day_agenda(&c, &a.day).unwrap()),
            "{}",
            a.day
        );
        assert_eq!(a.total_count, s.total_count);
        assert!(a.planned.iter().all(|v| day(v) >= "2026-01-01"));
    }
    // 带子任务的区间按到期日列一次，重复键仍取原起点。
    assert_eq!(days[2].planned.len(), 3);
    assert!(days[3]
        .planned
        .iter()
        .any(|v| v.todo.id == ID && day(v) == "2026-01-31"));
    for (d, want) in [("2026-01-30", "2026-01-31"), ("2026-02-27", "2026-02-28")] {
        let v = &days.iter().find(|a| a.day == d).unwrap().child_due[0];
        assert_eq!(day(v), want);
        assert_eq!(day(&v.children[0]), want);
        assert_eq!(v.children[0].todo.schedule, Schedule::due_on(d));
    }
}

#[test]
fn e5_e6_e7_current_only() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let today = context_service::local_today();
    let next = add_days(&today, 1).unwrap();
    seed(&c, ID, "0001-01-01", Daily);
    finish(&c, ID, &today, &today);
    let rows = list_range(&c, None, None).unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].todo.status, TodoStatus::Done);
    assert_eq!(day(&rows[1]), next);
    assert_eq!(day(&show(&c, ID).unwrap().view), next);
    assert_eq!(get_todo(&c, ID).unwrap().schedule, Schedule::due_on(&next));
    let hits = search(&c, "跑步", None).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(day(&hits[0]), next);
    let brief = assistant_service::todo_brief(&c).unwrap();
    assert_eq!(brief.items.len(), 1);
    assert_eq!(brief.items[0].effective, Schedule::due_on(&next));
    assert_eq!(json!(brief.items[0])["repeat"], "daily");
    assert!(undated(&c).unwrap().is_empty());
    assert_eq!(
        day(&day_agenda(&c, "9999-12-31").unwrap().planned[0]),
        "9999-12-31"
    );
}

#[test]
fn e8_plain_views() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let today = context_service::local_today();
    seed(&c, ID, &today, TodoRepeat::None);
    let v = show(&c, ID).unwrap().view;
    assert_eq!(json!(v)["occurrence"], Value::Null);
    assert_eq!(json!(v)["repeat"], "none");
    assert_eq!(json!(v), json!(day_agenda(&c, &today).unwrap().planned[0]));
    assert_eq!(
        json!(v),
        json!(list_range(&c, Some(&today), Some(&today)).unwrap()[0])
    );
    assert_eq!(json!(v), json!(search(&c, "跑步", None).unwrap()[0]));
    let tomorrow = add_days(&today, 1).unwrap();
    assert!(agenda_on(&c, &today, &tomorrow).unwrap().planned[0].carried_forward);
}

fn report(c: &Connection) -> crate::stats::StatsReport {
    report_on(c, StatsScope::Week, false, None, None, TODAY).unwrap()
}

#[test]
fn f1_f2_f3_f4_stats_and_history() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, "2025-12-28", Daily);
    with_tx(&c, |tx| {
        local_change(
            tx,
            crate::sync_merge::TAG,
            "tag_sport",
            json!({"name":"体育","color":"#ABCDEF"}),
            Actor::Cli,
            "tag.create",
        )
    })
    .unwrap();
    change(&c, ID, json!({"tag_id":"tag_sport"}));
    change(&c, "tdo_c", json!({"title":"热身","parent_id":ID}));
    finish(&c, ID, "2026-12-26", "2026-12-27");
    finish(&c, ID, "2026-12-27", TODAY);
    finish(&c, "tdo_c", "2026-12-27", TODAY);
    finish(&c, ID, TODAY, TODAY);
    let r = report(&c);
    assert_eq!(
        (r.done_count, r.on_time_count, r.late_count, r.open_count),
        (3, 1, 2, 1)
    );
    assert_eq!(day(&r.open_items[0]), "2026-12-29");
    assert_eq!(r.current_streak, Some(2));
    assert_eq!(r.tags[0].done_count, 3);
    assert_eq!(r.tags[0].name, "体育");
    assert_eq!(r.words[0].count, 2);
    assert_eq!(r.records.best_day.unwrap().done_count, 3);
    let h = heatmap_on(&c, 1, TODAY).unwrap();
    assert_eq!((h.total_done, h.streak_days), (3, 2));
    change(
        &c,
        ID,
        json!({"schedule":Schedule::on("2026-12-30"),"repeat":"weekly","title":"晨练"}),
    );
    let r = report(&c);
    assert_eq!((r.done_count, r.late_count), (3, 2));
    let items = completed_on(&c, TODAY, TODAY, TODAY).unwrap();
    assert_eq!(items.iter().filter(|i| i.title == "晨练").count(), 2);
    assert!(items.iter().all(|i| i.occurrence_day.is_some()));
    assert_eq!(
        agenda_on(&c, "2026-12-27", TODAY).unwrap().planned[0]
            .children
            .len(),
        1
    );
    assert!(agenda_on(&c, TODAY, TODAY).unwrap().planned[0]
        .children
        .is_empty());
    change(&c, ID, json!({"deleted":true}));
    assert_eq!(report(&c).done_count, 0);
    assert_eq!(heatmap_on(&c, 2, TODAY).unwrap().total_done, 0);
}

#[test]
fn f5_stopped_history() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, TODAY, TodoRepeat::None);
    change(
        &c,
        ID,
        completion(Some((record(TODAY, TODAY).completed_at, TODAY))),
    );
    assert_eq!(report(&c).done_count, 1);
    change(
        &c,
        ID,
        json!({"repeat":"daily","completion":{"status":"open"},"occurrence:2026-12-28":record(TODAY,TODAY)}),
    );
    assert_eq!(report(&c).done_count, 1);
    change(
        &c,
        ID,
        json!({"repeat":"none","schedule":Schedule::on("2026-12-29")}),
    );
    assert_eq!(report(&c).done_count, 1);
    assert_eq!(
        state(&agenda_on(&c, TODAY, TODAY).unwrap().planned[0]),
        "done"
    );
}

#[test]
fn g1_g2_g3_reminders() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let set = |time: &str, minutes: i64| {
        change(
            &c,
            ID,
            json!({"title":"服药","schedule":{"start":{"day":"2026-12-25","time":time}},"repeat":"daily","remind_minutes":minutes}),
        )
    };
    let reminder = |d: &str| {
        agenda_on(&c, d, TODAY)
            .unwrap()
            .planned
            .remove(0)
            .remind_times
            .into_iter()
            .next()
    };
    set("08:00", 0);
    assert!(reminder("2026-12-27").is_none());
    assert_eq!(reminder(TODAY).as_deref(), Some("2026-12-28T08:00"));
    set("09:00", 1440);
    assert_eq!(reminder("2027-01-01").as_deref(), Some("2026-12-31T09:00"));
    finish(&c, ID, TODAY, TODAY);
    assert!(reminder(TODAY).is_none());
}

#[test]
fn h3_bad_fields() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let patch = json!({
        "title":"有效","repeat":"never",
        "occurrence:2026-02-30":record(TODAY,TODAY),
        "occurrence:2026-01-01":{"schedule":{}},
        "occurrence:2026-12-01":{
            "completed_day":"2026-02-30","completed_at":"2026-12-28T01:00:00Z","schedule":{}
        },
        "occurrence:2026-12-28":record(TODAY,TODAY)
    });
    apply_remote_ops(&c, &[op(1, patch)]).unwrap();
    let clocks = sync_repo::clocks(&c, ID).unwrap();
    assert_eq!(clocks.len(), 2);
    assert!(clocks.contains_key("title") && clocks.contains_key("occurrence:2026-12-28"));
}

#[test]
fn h4_record_first() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    apply_remote_ops(
        &c,
        &[op(2, json!({"occurrence:2026-12-28":record(TODAY,TODAY)}))],
    )
    .unwrap();
    assert!(undated(&c).unwrap().is_empty());
    assert_eq!(report(&c).done_count, 0);
    assert_eq!(agenda_on(&c, TODAY, TODAY).unwrap().total_count, 0);
    apply_remote_ops(
        &c,
        &[op(
            1,
            json!({"title":"跑步","repeat":"daily","schedule":Schedule::on(TODAY)}),
        )],
    )
    .unwrap();
    assert_eq!(report(&c).done_count, 1);
}

#[test]
fn h5_legacy_completion() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, "2025-01-01", Daily);
    change(
        &c,
        ID,
        completion(Some((record(TODAY, TODAY).completed_at, TODAY))),
    );
    assert_eq!(report(&c).done_count, 1);
    assert_eq!(
        day(&search_on(&c, "跑步", None, TODAY).unwrap()[0]),
        "2026-12-29"
    );
    finish(&c, ID, TODAY, "2026-12-27");
    assert_eq!(report(&c).done_count, 0);
    assert_eq!(heatmap_on(&c, 2, TODAY).unwrap().total_done, 1);
    assert_eq!(
        completed_on(&c, "2026-12-27", TODAY, TODAY).unwrap().len(),
        1
    );
}

#[test]
fn h5_legacy_child_uses_parent_rule() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, "2026-12-21", Weekly);
    change(
        &c,
        "tdo_c",
        json!({"title":"热身","parent_id":ID,"schedule":Schedule::on("2026-12-20")}),
    );
    let completed = "2026-12-23";
    change(
        &c,
        "tdo_c",
        completion(Some((record(completed, completed).completed_at, completed))),
    );
    let a = agenda_on(&c, "2026-12-21", TODAY).unwrap();
    assert_eq!(state(&a.planned[0].children[0]), "done");
    let a = agenda_on(&c, TODAY, TODAY).unwrap();
    assert_eq!(state(&a.planned[0].children[0]), "current");
    assert_eq!(
        a.planned[0].children[0].todo.schedule,
        Schedule::due_on("2026-12-27")
    );
    let items = completed_on(&c, completed, completed, TODAY).unwrap();
    assert_eq!(items[0].occurrence_day.as_deref(), Some("2026-12-21"));
}

fn benchmark_db() -> Connection {
    let c = db();
    let days = crate::logical_day::days_inclusive("2024-01-01", "2026-12-31").unwrap();
    with_tx(&c, |tx| -> crate::CoreResult<()> {
        for n in 0..20 {
            let id = format!("tdo_{n}");
            local_change(
                tx,
                TODO,
                &id,
                json!({"title":"跑步","repeat":"daily","schedule":Schedule::on(&days[0])}),
                Actor::Cli,
                "todo.create",
            )?;
            for d in &days {
                occurrence_repo::save(tx, &id, d, &record(d, d))?;
            }
        }
        Ok(())
    })
    .unwrap();
    c
}

#[test]
#[ignore]
fn j1_calendar_124_days() {
    let _date = context_service::fixed_day(TODAY);
    let c = benchmark_db();
    let start = std::time::Instant::now();
    let days = calendar(&c, "2026-08-30", "2026-12-31").unwrap();
    eprintln!("J1 {:?}", start.elapsed());
    assert_eq!(days.len(), 124);
    assert!(days.iter().all(|d| d.done_count == 20));
}

#[test]
#[ignore]
fn j2_year_stats() {
    let _date = context_service::fixed_day(TODAY);
    let c = benchmark_db();
    let start = std::time::Instant::now();
    let r = report_on(&c, StatsScope::Year, false, None, None, "2026-12-31").unwrap();
    eprintln!("J2 {:?}", start.elapsed());
    assert_eq!(r.done_count, 20 * 365);
    assert_eq!(r.current_streak, Some(1096));
}

#[test]
fn e8_missing_or_hidden_todo_keeps_input() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    change(&c, ID, json!({"title":"隐藏","deleted":true}));
    for input in ["missing", ID, "_a"] {
        let message = format!("not found: todo {input}");
        assert_eq!(show(&c, input).unwrap_err().to_string(), message);
        assert_eq!(get_todo(&c, input).unwrap_err().to_string(), message);
    }
}

const USER: Actor = Actor::User;
fn input(day: &str, repeat: TodoRepeat) -> CreateTodoInput {
    CreateTodoInput {
        title: "读书".into(),
        schedule: Schedule::on(day),
        repeat,
        ..Default::default()
    }
}
fn add(c: &Connection, day: &str, r: TodoRepeat) -> String {
    create(c, &input(day, r), USER).unwrap().id
}
fn child(c: &Connection, id: &str, day: Option<&str>) -> String {
    create(
        c,
        &CreateTodoInput {
            title: "热身".into(),
            schedule: day.map(Schedule::on).unwrap_or_default(),
            parent_id: Some(id.into()),
            ..Default::default()
        },
        USER,
    )
    .unwrap()
    .id
}
fn set_rule(c: &Connection, id: &str, r: TodoRepeat) {
    edit(
        c,
        id,
        &EditTodo {
            repeat: Some(r),
            ..Default::default()
        },
        None,
        USER,
    )
    .unwrap();
}
fn snap(c: &Connection, id: &str, d: &str) -> Option<TodoOccurrence> {
    occurrence_repo::get(c, id, d).unwrap()
}
fn raw(c: &Connection, id: &str) -> todo_repo::TodoRow {
    todo_repo::get(c, id).unwrap().unwrap()
}

#[test]
fn d1_create_batch_atomic() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let mut batch = [Daily, Weekly, Monthly, Yearly].map(|r| input("2025-12-28", r));
    batch[0].children.push(CreateChildInput {
        title: "一章".into(),
    });
    let items = create_batch(&c, &batch, USER).unwrap();
    assert_eq!(items.len(), 4);
    assert_eq!(items[0].schedule, Schedule::due_on(TODAY));
    assert_eq!(show(&c, &items[0].id).unwrap().view.children.len(), 1);
    let before = sync_repo::list(&c).unwrap();
    batch[3].schedule = Schedule::default();
    assert!(create_batch(&c, &batch, USER).is_err());
    assert!(set_parent(&c, &items[1].id, Some(&items[2].id), USER).is_err());
    batch[1].parent_id = Some(items[0].id.clone());
    assert!(create(&c, &batch[1], USER).is_err());
    assert_eq!(sync_repo::list(&c).unwrap(), before);
}

#[test]
fn d2_d3_audit_idempotent() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = add(&c, "2025-12-28", Daily);
    let before = raw(&c, &id);
    crate::fixtures::observe_snapshots(&c);
    let d = set_done(&c, &id, true, None, USER).unwrap();
    assert_eq!(d.occurrence_day.as_deref(), Some(TODAY));
    assert_eq!(d.next_day.as_deref(), Some("2026-12-29"));
    assert_eq!(d.todo.schedule, Schedule::due_on(TODAY));
    assert_eq!(d.todo.status, TodoStatus::Done);
    let after = raw(&c, &id);
    assert_eq!(after.schedule, before.schedule);
    assert_eq!(after.status, TodoStatus::Open);
    assert_eq!(after.repeat, Daily);
    for key in [Some(TODAY), None] {
        set_done(&c, &id, true, key, USER).unwrap();
    }
    assert_eq!(crate::fixtures::refreshes(&c), 1);
    assert_eq!(crate::list_activity(&c, 10, None).unwrap().len(), 2);
    let log = sync_repo::list(&c).unwrap();
    assert_eq!(log.len(), 2);
    assert_eq!(log[1].patch.as_object().unwrap().len(), 1);
    assert!(log[1].patch["occurrence:2026-12-28"].is_object());
}

#[test]
fn d4_d5_old_future_and_cancel() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = add(&c, "2026-12-21", Weekly);
    for d in ["2026-12-21", "2027-01-04"] {
        set_done(&c, &id, true, Some(d), USER).unwrap();
        assert_eq!(snap(&c, &id, d).unwrap().completed_day, TODAY);
    }
    assert_eq!(report(&c).done_count, 2);
    assert!(set_done(&c, &id, true, Some("2026-12-22"), USER).is_err());
    let plain = add(&c, TODAY, TodoRepeat::None);
    assert!(set_done(&c, &plain, true, Some(TODAY), USER).is_err());
    set_done(&c, &id, true, None, USER).unwrap();
    set_done(&c, &id, false, None, USER).unwrap();
    move_todo(&c, &id, Some("2026-12-30"), USER).unwrap();
    set_done(&c, &id, false, Some("2026-12-21"), USER).unwrap();
    assert_eq!(day_agenda(&c, "2026-12-21").unwrap().total_count, 0);
    assert_eq!(report(&c).done_count, 1);
}

#[test]
fn d5_cancel_child_after_parent_rule_changed() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = add(&c, "2026-12-21", Weekly);
    let k = child(&c, &id, None);
    let past = Some("2026-12-21");
    set_done(&c, &k, true, past, USER).unwrap();
    move_todo(&c, &id, Some("2026-12-30"), USER).unwrap();
    assert_eq!(report(&c).done_count, 1);
    set_done(&c, &k, false, past, USER).unwrap();
    assert_eq!(report(&c).done_count, 0);
    assert!(set_done(&c, &k, true, past, USER).is_err());
}

#[test]
fn d6_d7_d8_children_and_cascade() {
    let _date = context_service::fixed_day("2026-02-28");
    let c = db();
    let id = add(&c, "2026-01-31", Monthly);
    let first = child(&c, &id, Some("2026-02-27"));
    let second = child(&c, &id, None);
    assert_eq!(raw(&c, &first).schedule, Schedule::due_on("2026-01-30"));
    assert_eq!(day_agenda(&c, "2026-02-27").unwrap().child_due.len(), 1);
    set_done(&c, &first, true, None, USER).unwrap();
    crate::fixtures::observe_snapshots(&c);
    let n = crate::list_activity(&c, 50, None).unwrap().len();
    let t = set_done(&c, &id, true, None, USER).unwrap().todo;
    assert_eq!(crate::fixtures::refreshes(&c), 1);
    assert_eq!(crate::list_activity(&c, 50, None).unwrap().len(), n + 2);
    let d = "2026-02-28";
    assert_eq!(
        Some(snap(&c, &second, d).unwrap().completed_at),
        t.completed_at
    );
    assert_eq!(show(&c, &id).unwrap().view.child_done_count, 0);
    assert_eq!(
        get_todo(&c, &first).unwrap().schedule,
        Schedule::due_on("2026-03-30")
    );
    let later = child(&c, &id, None);
    assert_eq!(day_agenda(&c, d).unwrap().planned[0].children.len(), 2);
    set_done(&c, &id, false, None, USER).unwrap();
    assert!(snap(&c, &first, d).is_some() && snap(&c, &second, d).is_none());
    set_done(&c, &id, true, None, USER).unwrap();
    set_done(&c, &first, false, None, USER).unwrap();
    assert!(snap(&c, &id, d).is_none());
    set_deleted(&c, &later, true, USER).unwrap();
    assert_eq!(show(&c, &id).unwrap().view.children.len(), 2);
}

fn clocked(d: &str, time: &str) -> Schedule {
    serde_json::from_value(json!({"end":{"day":d,"time":time}})).unwrap()
}
fn timed(d: &str, time: &str) -> EditTodo {
    EditTodo {
        schedule: Some(Some(clocked(d, time))),
        ..Default::default()
    }
}

#[test]
fn d9_d14_clock_only_across_midnight() {
    let _date = context_service::fixed_day("2026-02-28");
    let c = db();
    let id = add(&c, "2026-01-31", Monthly);
    let d = "2026-02-28";
    edit(&c, &id, &timed(d, "09:00"), Some(d), USER).unwrap();
    assert_eq!(raw(&c, &id).schedule, clocked("2026-01-31", "09:00"));
    set_done(&c, &id, true, None, USER).unwrap();
    let _next = context_service::fixed_day("2026-03-31");
    let t = edit(&c, &id, &timed(d, "10:00"), Some(d), USER).unwrap();
    assert_eq!(t.schedule, clocked("2026-03-31", "10:00"));
    assert_eq!(raw(&c, &id).schedule, clocked("2026-01-31", "10:00"));
    assert_eq!(snap(&c, &id, d).unwrap().schedule, clocked(d, "09:00"));
}

#[test]
fn d10_d11_move_and_rule() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = add(&c, "2026-12-21", Weekly);
    let k = child(&c, &id, Some("2026-12-27"));
    set_done(&c, &k, true, None, USER).unwrap();
    set_done(&c, &id, true, Some("2027-01-04"), USER).unwrap();
    let before = report(&c).done_count;
    assert!(move_todo(&c, &id, Some("2027-01-04"), USER).is_err());
    move_todo(&c, &id, Some("2026-12-30"), USER).unwrap();
    assert_eq!(
        get_todo(&c, &k).unwrap().schedule,
        Schedule::due_on("2026-12-29")
    );
    assert!(snap(&c, &k, "2026-12-30").is_some() && snap(&c, &k, TODAY).is_none());
    set_rule(&c, &id, Monthly);
    assert_eq!(report(&c).done_count, before);
    for op in sync_repo::list(&c)
        .unwrap()
        .iter()
        .filter(|op| op.entity_id == id && op.patch.get("schedule").is_some())
    {
        assert!(op.patch.get("repeat").is_some());
    }
}

#[test]
fn d10_move_keeps_child_offset_and_rejects_interval() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let mut draft = input(TODAY, Weekly);
    draft.schedule = Schedule::due_on(TODAY);
    let id = create(&c, &draft, USER).unwrap().id;
    let k = child(&c, &id, Some("2026-12-27"));
    let patch = EditTodo {
        schedule: Some(Some(span("2026-12-30", "2027-01-01"))),
        ..Default::default()
    };
    assert!(edit(&c, &id, &patch, Some(TODAY), USER).is_err());
    move_todo(&c, &id, Some("2026-12-30"), USER).unwrap();
    assert_eq!(
        get_todo(&c, &k).unwrap().schedule,
        Schedule::due_on("2026-12-29")
    );
}

#[test]
fn d12_d13_d15_toggle_and_clear() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = add(&c, TODAY, TodoRepeat::None);
    let k = child(&c, &id, None);
    set_done(&c, &k, true, None, USER).unwrap();
    set_rule(&c, &id, Daily);
    assert_eq!(show(&c, &id).unwrap().view.child_done_count, 1);
    assert!(move_todo(&c, &id, None, USER).is_err());
    assert!(edit(
        &c,
        &id,
        &EditTodo {
            schedule: Some(None),
            ..Default::default()
        },
        None,
        USER
    )
    .is_err());
    set_rule(&c, &id, TodoRepeat::None);
    assert_eq!(get_todo(&c, &k).unwrap().status, TodoStatus::Done);
    assert_eq!(report(&c).done_count, 1);
    set_done(&c, &id, true, None, USER).unwrap();
    set_rule(&c, &id, Weekly);
    assert_eq!(day(&show(&c, &id).unwrap().view), "2027-01-04");
    assert_eq!(report(&c).done_count, 2);
    edit(
        &c,
        &id,
        &EditTodo {
            repeat: Some(TodoRepeat::None),
            schedule: Some(None),
            ..Default::default()
        },
        None,
        USER,
    )
    .unwrap();
    assert_eq!(undated(&c).unwrap().len(), 1);
    assert_eq!(report(&c).done_count, 2);
    assert_eq!(
        day_agenda(&c, TODAY).unwrap().planned[0].child_done_count,
        1
    );
}

#[test]
fn d16_d17_promote_delete_restore() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = add(&c, "2024-01-01", Daily);
    let k = child(&c, &id, None);
    set_done(&c, &k, true, None, USER).unwrap();
    let t = set_parent(&c, &k, None, USER).unwrap();
    assert_eq!(t.schedule, Schedule::due_on(TODAY));
    assert_eq!(t.status, TodoStatus::Done);
    assert_eq!(report(&c).done_count, 1);
    set_done(&c, &id, true, None, USER).unwrap();
    for many in [false, true] {
        for deleted in [true, false] {
            let t = if many {
                set_deleted_many(&c, std::slice::from_ref(&id), deleted, USER)
                    .unwrap()
                    .remove(0)
            } else {
                set_deleted(&c, &id, deleted, USER).unwrap()
            };
            assert_eq!(t.schedule, Schedule::due_on("2026-12-29"));
            assert_eq!(report(&c).done_count, if deleted { 1 } else { 2 });
        }
    }
}

/// 助手的未完成清单：重复待办只列现在该做的那次，旧版本写过的完成状态不能把它藏掉。
#[test]
fn action_list_shows_current_once() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, "2026-12-07", Weekly);
    finish(&c, ID, "2026-12-07", "2026-12-07");
    change(&c, ID, completion(Some((chrono::Utc::now(), TODAY))));
    let out = crate::actions::run(&c, "todo.list", json!({}), Actor::Cli).unwrap();
    assert_eq!(out["total"], 1);
    assert_eq!(out["rows"][0]["title"], "跑步");
    let day = show(&c, ID).unwrap().view.todo.schedule;
    assert_eq!(day, Schedule::due_on("2027-01-04"));
    assert_eq!(
        out["rows"][0]["text"],
        crate::schedule::schedule_text(&day, false)
    );
}

#[test]
fn h1_concurrent_changes_both_orders() {
    let _date = context_service::fixed_day(TODAY);
    let mut done = record(TODAY, TODAY);
    done.schedule = clocked(TODAY, "09:00");
    let first = json!({"occurrence:2026-12-28":done});
    let second = record("2026-12-29", TODAY);
    for (case, patch) in [
        json!({"occurrence:2026-12-28":record(TODAY,"2026-12-29")}),
        json!({"occurrence:2026-12-29":second}),
        json!({"occurrence:2026-12-28":null}),
        json!({"schedule":clocked(TODAY,"10:00")}),
        json!({"schedule":Schedule::on("2026-12-30"),"repeat":"daily"}),
        json!({"repeat":"none","schedule":Schedule::on(TODAY)}),
        json!({"deleted":true}),
        json!({"title":"新增","parent_id":ID}),
    ]
    .into_iter()
    .enumerate()
    {
        let mut other = op(3, patch);
        other.device_id = "dev_b".into();
        other.hlc = Hlc("0000000000003:00000:dev_b".into());
        if case == 7 {
            other.entity_id = "tdo_k".into();
        }
        let mut ops = [
            op(
                1,
                json!({"title":"读书","schedule":clocked(TODAY,"09:00"),"repeat":"daily"}),
            ),
            op(2, first.clone()),
            other,
        ];
        let mut previous = None;
        for _ in 0..2 {
            let c = db();
            apply_remote_ops(&c, &ops).unwrap();
            let a = day_agenda(&c, TODAY).unwrap();
            if let Some(v) = previous {
                assert_eq!(json!(a), v);
            }
            previous = Some(json!(a));
            match case {
                0 => assert_eq!(snap(&c, ID, TODAY).unwrap().completed_day, "2026-12-29"),
                1 => assert_eq!(report(&c).done_count, 2),
                2 => assert_eq!(state(&a.planned[0]), "current"),
                3 => {
                    assert_eq!(
                        a.planned[0].todo.schedule,
                        serde_json::from_value::<Schedule>(
                            json!({"end":{"day":TODAY,"time":"09:00"}})
                        )
                        .unwrap()
                    );
                    assert_eq!(
                        get_todo(&c, ID).unwrap().schedule,
                        serde_json::from_value::<Schedule>(
                            json!({"end":{"day":"2026-12-29","time":"10:00"}})
                        )
                        .unwrap()
                    );
                }
                4 => assert_eq!(day(&show(&c, ID).unwrap().view), "2026-12-30"),
                5 => assert_eq!((a.total_count, a.done_count), (2, 1)),
                6 => assert_eq!((a.total_count, report(&c).done_count), (0, 0)),
                _ => {
                    assert!(a.planned[0].children.is_empty());
                    assert_eq!(show(&c, ID).unwrap().view.children.len(), 1);
                }
            }
            ops.swap(1, 2);
        }
    }
}

#[test]
fn h2_shuffled_replay() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = add(&c, TODAY, Daily);
    set_done(&c, &id, true, None, USER).unwrap();
    set_done(&c, &id, false, None, USER).unwrap();
    set_done(&c, &id, true, Some("2026-12-31"), USER).unwrap();
    move_todo(&c, &id, Some("2026-12-30"), USER).unwrap();
    set_rule(&c, &id, Weekly);
    set_deleted(&c, &id, true, USER).unwrap();
    set_deleted(&c, &id, false, USER).unwrap();
    let mut ops = sync_repo::list(&c).unwrap();
    ops.extend(ops.clone());
    let mut seed = 16u64;
    for _ in 0..16 {
        for i in (1..ops.len()).rev() {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            ops.swap(i, (seed >> 32) as usize % (i + 1));
        }
        let peer = db();
        apply_remote_ops(&peer, &ops).unwrap();
        assert_eq!(apply_remote_ops(&peer, &ops).unwrap(), 0);
        assert_eq!(raw(&peer, &id), raw(&c, &id));
        assert_eq!(
            sync_repo::clocks(&peer, &id).unwrap(),
            sync_repo::clocks(&c, &id).unwrap()
        );
        assert_eq!(
            json!(list_range(&peer, None, None).unwrap()),
            json!(list_range(&c, None, None).unwrap())
        );
    }
}

#[test]
#[ignore]
fn j3_single_change() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    seed(&c, ID, "2020-01-01", Daily);
    with_tx(&c, |tx| -> crate::CoreResult<()> {
        for n in 0..1000 {
            let d = add_days("2020-01-01", n)?;
            local_change(
                tx,
                TODO,
                ID,
                json!({format!("occurrence:{d}"):record(&d,&d)}),
                USER,
                "todo.done",
            )?;
        }
        Ok(())
    })
    .unwrap();
    let patch = json!({"occurrence:2026-12-28":record(TODAY,TODAY)});
    let start = std::time::Instant::now();
    let merged = with_tx(&c, |tx| {
        local_change(tx, TODO, ID, patch, USER, "todo.done")
    })
    .unwrap();
    eprintln!("J3 {:?}", start.elapsed());
    assert_eq!((merged.clocks.len(), merged.occurrences.len()), (1, 1));
    assert!(snap(&c, ID, "2020-01-01").is_some());
}

#[path = "repeat_rules_tests.rs"]
mod rules;

fn event_db() -> Connection {
    let c = db();
    seed(&c, ID, TODAY, Daily);
    let mut t = raw(&c, ID);
    t.kind = dashboard_domain::TodoKind::Event;
    t.schedule = serde_json::from_value(
        json!({"start":{"day":TODAY,"time":"15:00"},"end":{"day":TODAY,"time":"16:00"}}),
    )
    .unwrap();
    t.reminders = vec![15];
    todo_repo::save(&c, &t).unwrap();
    c
}

#[test]
fn g1_event_occurrences_follow_time_only() {
    let _clock = context_service::fixed_now("2026-12-29", 930);
    let c = event_db();
    occurrence_repo::save(&c, ID, "2026-12-29", &record("2026-12-29", TODAY)).unwrap();
    let rows = calendar(&c, TODAY, "2026-12-30").unwrap();
    for (a, s) in rows.iter().zip(["done", "current", "upcoming"]) {
        assert_eq!(a.planned.len(), 1);
        assert_eq!(state(&a.planned[0]), s);
        assert_eq!(a.planned[0].todo.status, TodoStatus::Open);
    }
}

#[test]
fn g2_current_advances_at_end_without_writes() {
    let c = event_db();
    let before = c.total_changes();
    for (minute, d) in [(959, TODAY), (960, "2026-12-29")] {
        let _clock = context_service::fixed_now(TODAY, minute);
        let v = show(&c, ID).unwrap().view;
        assert_eq!(day(&v), d);
        assert_eq!(state(&v), "current");
        assert_eq!(day(&search(&c, "跑步", None).unwrap()[0]), d);
    }
    assert_eq!(before, c.total_changes());
}

#[test]
fn g3_current_todo_late_then_missed_tomorrow() {
    let c = db();
    seed(&c, ID, TODAY, Daily);
    let mut row = raw(&c, ID);
    row.schedule.start.as_mut().unwrap().time = Some("09:00".into());
    todo_repo::save(&c, &row).unwrap();
    let _clock = context_service::fixed_now(TODAY, 541);
    let v = show(&c, ID).unwrap().view;
    assert_eq!(state(&v), "current");
    assert!(v.is_overdue && v.overdue_days == 0);
    let _next = context_service::fixed_now("2026-12-29", 0);
    assert_eq!(state(&day_agenda(&c, TODAY).unwrap().planned[0]), "missed");
}

#[test]
fn g4_event_reanchor_or_rule_change_drops_history() {
    let _clock = context_service::fixed_now("2026-12-31", 0);
    for reanchor in [true, false] {
        let c = event_db();
        let old = "2026-12-29";
        occurrence_repo::save(&c, ID, old, &record(old, old)).unwrap();
        assert_eq!(day_agenda(&c, old).unwrap().planned.len(), 1);
        let mut t = raw(&c, ID);
        if reanchor {
            t.schedule = schedule::shifted(&t.schedule, 2).unwrap()
        } else {
            t.repeat = Weekly
        }
        todo_repo::save(&c, &t).unwrap();
        assert!(day_agenda(&c, old).unwrap().planned.is_empty());
        assert!(list_range(&c, Some(old), Some(old)).unwrap().is_empty());
        assert!(completion_counts(&c, old).unwrap().is_empty());
    }
}

#[test]
fn g6_event_reminders_use_each_start() {
    let _clock = context_service::fixed_now(TODAY, 0);
    let rows = calendar(&event_db(), TODAY, "2026-12-29").unwrap();
    for a in rows {
        assert_eq!(
            json!(a.planned[0])["remind_times"],
            json!([format!("{}T14:45", a.day)])
        );
    }
}
