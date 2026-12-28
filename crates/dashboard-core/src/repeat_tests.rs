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
    change(&c, ID, json!({"schedule":span("2026-12-21","2026-12-23")}));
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
    assert_eq!(days[2].planned.len(), 4);
    for (d, want) in [("2026-01-30", "2026-01-31"), ("2026-02-27", "2026-02-28")] {
        let v = &days.iter().find(|a| a.day == d).unwrap().child_due[0];
        assert_eq!(day(v), want);
        assert_eq!(day(&v.children[0]), want);
        assert_eq!(v.children[0].todo.schedule, Schedule::on(d));
    }
}

#[test]
fn e5_e6_e7_current_only() {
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
    assert_eq!(get_todo(&c, ID).unwrap().schedule, Schedule::on(&next));
    let hits = search(&c, "跑步", None).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(day(&hits[0]), next);
    let brief = assistant_service::todo_brief(&c).unwrap();
    assert_eq!(brief.items.len(), 1);
    assert_eq!(brief.items[0].effective, Schedule::on(&next));
    assert_eq!(json!(brief.items[0])["repeat"], "daily");
    assert!(undated(&c).unwrap().is_empty());
    assert_eq!(
        day(&day_agenda(&c, "9999-12-31").unwrap().planned[0]),
        "9999-12-31"
    );
}

#[test]
fn e8_plain_views() {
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
    let c = db();
    let set = |time: &str, minutes: i64| {
        change(
            &c,
            ID,
            json!({"title":"服药","schedule":{"start":{"day":"2026-12-25","time":time}},"repeat":"daily","remind_minutes":minutes}),
        )
    };
    let reminder = |d: &str| agenda_on(&c, d, TODAY).unwrap().planned.remove(0).remind_at;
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
        Schedule::on("2026-12-27")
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
    let c = benchmark_db();
    let start = std::time::Instant::now();
    let r = report_on(&c, StatsScope::Year, false, None, None, "2026-12-31").unwrap();
    eprintln!("J2 {:?}", start.elapsed());
    assert_eq!(r.done_count, 20 * 365);
    assert_eq!(r.current_streak, Some(1096));
}
