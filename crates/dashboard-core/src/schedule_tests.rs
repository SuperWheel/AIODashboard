use super::*;
use crate::{
    context_service::local_today, fixtures, logical_day::add_days, sync_merge::*,
    tag_service as tags, todo_service::*,
};
use dashboard_domain::{Hlc, Schedule, SyncOp, Todo, TodoStatus};
use dashboard_storage::{sync_repo, todo_repo};
use serde_json::{json, Value};

const CLI: Actor = Actor::Cli;
const A: &str = "2026-01-31";
const B: &str = "2026-02-01";
const C: &str = "2026-02-02";

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn schedule(v: Value) -> Schedule {
    serde_json::from_value::<dashboard_domain::LegacySchedule>(v)
        .unwrap()
        .into()
}

fn span(a: &str, b: &str) -> Schedule {
    schedule(json!({"start":{"day":a,"time":"08:00"},"end":{"day":b,"time":"16:00"}}))
}

fn new(c: &Connection, s: Schedule) -> Todo {
    create(
        c,
        &CreateTodoInput {
            title: "t".into(),
            schedule: s,
            ..Default::default()
        },
        CLI,
    )
    .unwrap()
}

fn patch(c: &Connection, t: &Todo, v: Value) -> CoreResult<Todo> {
    edit(c, &t.id, &serde_json::from_value(v).unwrap(), None, CLI)
}

fn kid(c: &Connection, p: &Todo, s: Schedule) -> CoreResult<Todo> {
    create(
        c,
        &CreateTodoInput {
            title: "child".into(),
            parent_id: Some(p.id.clone()),
            schedule: s,
            ..Default::default()
        },
        CLI,
    )
}

fn view(c: &Connection, t: &Todo) -> todo_view::TodoView {
    show(c, &t.id).unwrap().view
}

fn count(c: &Connection) -> usize {
    sync_repo::list(c).unwrap().len()
}

fn day(n: i64) -> String {
    add_days(&local_today(), n).unwrap()
}

#[test]
fn b1_five_forms_round_trip_move_and_noop() {
    let c = db();
    for s in [
        Schedule::default(),
        Schedule::on(A),
        schedule(json!({"end":{"day":A,"time":"09:00"}})),
        span(A, B),
        schedule(json!({"start":{"day":A},"end":{"day":B},"all_day":true})),
    ] {
        let t = new(&c, s.clone());
        assert_eq!(
            todo_repo::get(&c, &t.id).unwrap().unwrap().schedule,
            t.schedule
        );
        assert_eq!(
            view(&c, &t).todo.schedule,
            kind::effective_schedule(t.kind, &s)
        );
        let n = count(&c);
        patch(&c, &t, json!({"schedule":s})).unwrap();
        assert_eq!(count(&c), n);
        let m = move_todo(&c, &t.id, Some(B), CLI).unwrap();
        assert_eq!(
            schedule::placement(&m),
            Some((
                B,
                if s.start.is_some() && s.end.is_some() {
                    C
                } else {
                    B
                }
            ))
        );
        if s != Schedule::default() {
            assert_eq!(
                move_todo(&c, &t.id, Some(A), CLI).unwrap().schedule,
                t.schedule
            );
        }
        if t.kind == dashboard_domain::TodoKind::Event {
            assert!(move_todo(&c, &t.id, None, CLI).is_err());
            continue;
        }
        assert_eq!(
            move_todo(&c, &t.id, None, CLI).unwrap().schedule,
            Schedule::default()
        );
    }
}

#[test]
fn b2_reject_invalid_forms_and_old_keys() {
    let c = db();
    for s in [
        json!({"start":{"day":A,"time":"24:00"}}),
        json!({"end":{"day":A,"time":"9:5"}}),
        json!({"start":{"day":"2026-02-29"}}),
        json!({"start":{"time":"10:00"}}),
        json!({"end":{"time":"10:00"}}),
        json!({"start":{"period":"morning"}}),
        json!({"start":{"day":A,"period":"evening"}}),
        json!({"start":{"day":A},"all_day":true}),
        json!({"start":{"day":A,"time":"10:00","period":"morning"}}),
        json!({"start":{"day":A,"period":"morning"},"end":{"day":A,"time":"11:00"}}),
        json!({"start":{"day":A,"time":"10:00"},"all_day":true}),
        json!({"start":{"day":A},"end":{"day":B,"time":"10:00"}}),
        json!({"start":{"day":A,"time":"10:00"},"end":{"time":"12:00"}}),
        json!({"start":{"day":A,"time":"10:00"},"end":{"day":A,"time":"10:00"}}),
        json!({"start":{"day":A,"time":"10:01"},"end":{"day":A,"time":"10:00"}}),
        json!({"start":{"day":B},"end":{"day":A},"all_day":true}),
        json!({"start":{"day":B},"end":{"day":C}}),
        json!({"start":{}}),
        json!({"all_day":true}),
        json!({"end":{"day":A},"all_day":true}),
    ] {
        let input = CreateTodoInput {
            title: "bad".into(),
            schedule: schedule(s.clone()),
            ..Default::default()
        };
        assert!(create(&c, &input, CLI).is_err(), "{s}");
    }
    for key in ["day", "planned_day", "time", "day_inherited", "repeat"] {
        assert!(
            serde_json::from_value::<CreateTodoInput>(json!({"title":"bad",key:null})).is_err()
        );
        assert!(serde_json::from_value::<EditTodo>(json!({key:null})).is_err());
    }
    assert!(serde_json::from_value::<Schedule>(json!({"end":{"period":"evening"}})).is_err());
    assert_eq!(count(&c), 0);
}

#[test]
fn b3_all_day_is_explicit() {
    let c = db();
    for s in [
        Schedule::on(A),
        schedule(json!({"start":{"day":A},"end":{"day":C},"all_day":true})),
    ] {
        let t = new(&c, s.clone());
        assert_eq!(view(&c, &t).effective, kind::effective_schedule(t.kind, &s));
    }
}

#[test]
fn c1_no_schedule_has_no_placement() {
    let c = db();
    let t = new(&c, Schedule::default());
    assert!(!view(&c, &t).is_overdue);
    assert_eq!(schedule::placement(&t), None);
    assert_eq!(day_agenda(&c, &local_today()).unwrap().total_count, 0);
    assert!(list_range(&c, None, None).unwrap().is_empty());
    assert!(month_summary(&c, &local_today()[..7])
        .unwrap()
        .iter()
        .all(|d| d.planned_count == 0));
}

#[test]
fn c2_completion_places_only_on_completion_day() {
    let c = db();
    let t = new(&c, Schedule::default());
    set_done(&c, &t.id, true, None, CLI).unwrap();
    for today in [day(0), day(1)] {
        let g = agenda_on(&c, &day(0), &today).unwrap();
        assert_eq!((g.done_count, g.total_count), (1, 1));
        assert_eq!(g.planned[0].todo.schedule, Schedule::default());
    }
    assert_eq!(agenda_on(&c, &day(1), &day(1)).unwrap().total_count, 0);
    let d = month_summary(&c, &day(0)[..7])
        .unwrap()
        .into_iter()
        .find(|d| d.day == day(0))
        .unwrap();
    assert_eq!((d.planned_count, d.done_count), (1, 1));
    assert_eq!(
        list_range(&c, Some(&day(0)), Some(&day(0))).unwrap().len(),
        1
    );
}

#[test]
fn c3_reopen_delete_restore_and_reschedule() {
    let c = db();
    let t = new(&c, Schedule::default());
    set_done(&c, &t.id, true, None, CLI).unwrap();
    set_deleted(&c, &t.id, true, CLI).unwrap();
    assert_eq!(day_agenda(&c, &day(0)).unwrap().total_count, 0);
    set_deleted(&c, &t.id, false, CLI).unwrap();
    assert_eq!(day_agenda(&c, &day(0)).unwrap().total_count, 1);
    set_done(&c, &t.id, false, None, CLI).unwrap();
    assert_eq!(day_agenda(&c, &day(0)).unwrap().total_count, 0);
    assert_eq!(undated(&c).unwrap()[0].todo.id, t.id);
    set_done(&c, &t.id, true, None, CLI).unwrap();
    move_todo(&c, &t.id, Some(&day(1)), CLI).unwrap();
    assert_eq!(day_agenda(&c, &day(0)).unwrap().total_count, 0);
    assert_eq!(day_agenda(&c, &day(1)).unwrap().done_count, 1);
}

#[test]
fn c4_undated_counts_open_roots_only() {
    let c = db();
    let t = new(&c, Schedule::default());
    kid(&c, &t, Schedule::default()).unwrap();
    let done = new(&c, Schedule::default());
    set_done(&c, &done.id, true, None, CLI).unwrap();
    let gone = new(&c, Schedule::default());
    set_deleted(&c, &gone.id, true, CLI).unwrap();
    new(&c, Schedule::on(A));
    let rows = undated(&c).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].todo.id, t.id);
    assert_eq!(
        context_service::context_today(&c)
            .unwrap()
            .undated_todo_count,
        1
    );
}

#[test]
fn d1_deadline_uses_day_not_clock() {
    let c = db();
    new(&c, schedule(json!({"end":{"day":B,"time":"00:00"}})));
    assert_eq!(agenda_on(&c, A, A).unwrap().total_count, 0);
    assert!(!agenda_on(&c, B, B).unwrap().planned[0].is_overdue);
    assert_eq!(agenda_on(&c, C, C).unwrap().carried[0].overdue_days, 1);
}

#[test]
fn d2_ended_interval_never_carries() {
    let c = db();
    new(&c, span(A, A));
    assert!(agenda_on(&c, B, B).unwrap().carried.is_empty());
}

// 同步可能得到类型为待办、时间仍有起止的旧条目。
fn legacy_interval(c: &Connection, a: &str, b: &str) -> Todo {
    apply_remote_ops(
        c,
        &[op(
            1,
            json!({"title":"旧待办","kind":"todo","schedule":span(a,b)}),
        )],
    )
    .unwrap();
    get_todo(c, "tdo_mix").unwrap()
}

#[test]
fn d3_cross_month_todo_counts_due_day() {
    let c = db();
    let t = legacy_interval(&c, A, C);
    for d in [A, B, C] {
        let a = agenda_on(&c, d, C).unwrap();
        assert_eq!(a.total_count, usize::from(d == C));
        assert!(a.planned.iter().all(|v| !v.is_overdue));
    }
    assert_eq!(
        agenda_on(&c, "2026-02-03", "2026-02-03").unwrap().carried[0].overdue_days,
        1
    );
    set_done(&c, &t.id, true, None, CLI).unwrap();
    for d in [A, B, C] {
        let a = day_agenda(&c, d).unwrap();
        let count = usize::from(d == C);
        assert_eq!((a.total_count, a.done_count), (count, count));
        let m = month_summary(&c, &d[..7])
            .unwrap()
            .into_iter()
            .find(|x| x.day == d)
            .unwrap();
        assert_eq!(
            (m.planned_count, m.done_count, m.open_count),
            (count, count, 0)
        );
    }
}

#[test]
fn d4_range_and_heatmap_count_once() {
    let c = db();
    let t = legacy_interval(&c, A, C);
    set_done(&c, &t.id, true, None, CLI).unwrap();
    for (l, r) in [(A, C), (B, B)] {
        assert_eq!(
            list_range(&c, Some(l), Some(r)).unwrap().len(),
            usize::from(r == C)
        );
    }
    assert_eq!(heatmap(&c, 1).unwrap().total_done, 1);
}

#[test]
fn d5_daily_order_uses_visible_endpoint() {
    let c = db();
    let t = legacy_interval(&c, A, C);
    for d in [A, B, C] {
        let mut ids = vec![];
        for s in [
            json!({"start":{"day":d,"time":"09:00"}}),
            json!({"end":{"day":d,"time":"10:00"}}),
            json!({"end":{"day":d}}),
            json!({"start":{"day":d,"time":"17:00"},"end":{"day":d,"time":"18:00"}}),
            json!({"start":{"day":d},"end":{"day":d},"all_day":true}),
            json!({"start":{"day":d}}),
        ] {
            ids.push(new(&c, schedule(s)).id);
        }
        let manual = ids.pop().unwrap();
        patch(
            &c,
            &get_todo(&c, &manual).unwrap(),
            json!({"sort_order":-1}),
        )
        .unwrap();
        let timed = ids.remove(3);
        let all_day = ids.pop().unwrap();
        if d == C {
            ids.insert(2, t.id.clone());
        }
        ids.splice(0..0, [all_day, timed, manual]);
        assert_eq!(
            day_agenda(&c, d)
                .unwrap()
                .planned
                .into_iter()
                .map(|v| v.todo.id)
                .collect::<Vec<_>>(),
            ids
        );
    }
}

#[test]
fn d6_calendar_matches_agenda_and_limits_range() {
    let c = db();
    let p = legacy_interval(&c, A, C);
    kid(&c, &p, Schedule::on(A)).unwrap();
    let u = new(&c, Schedule::default());
    set_done(&c, &u.id, true, None, CLI).unwrap();
    for (from, to) in [(A.to_owned(), add_days(A, 123).unwrap()), (day(-1), day(1))] {
        let expected: Vec<_> = logical_day::days_inclusive(&from, &to)
            .unwrap()
            .iter()
            .map(|d| day_agenda(&c, d).unwrap())
            .collect();
        assert_eq!(json!(calendar(&c, &from, &to).unwrap()), json!(expected));
    }
    assert!(calendar(&c, A, &add_days(A, 124).unwrap()).is_err());
    assert!(calendar(&c, C, A).is_err());
}

#[test]
fn e2_parent_end_limits_child() {
    let c = db();
    let p = legacy_interval(&c, B, C);
    assert!(kid(&c, &p, span(A, A)).is_err());
    kid(&c, &p, Schedule::due_on(A)).unwrap();
    kid(&c, &p, schedule(json!({"end":{"day":C,"time":"16:00"}}))).unwrap();
    kid(&c, &p, Schedule::on(C)).unwrap();
    assert!(kid(&c, &p, schedule(json!({"end":{"day":C,"time":"16:01"}}))).is_err());
}

#[test]
fn e3_undated_parent_has_child_due_once() {
    let c = db();
    let p = new(&c, Schedule::default());
    assert!(kid(&c, &p, span(&day(-1), &day(0))).is_err());
    kid(&c, &p, Schedule::on(&day(0))).unwrap();
    for d in [day(-1), day(0)] {
        let a = day_agenda(&c, &d).unwrap();
        let n = usize::from(d == day(0));
        assert_eq!((a.child_due.len(), a.total_count), (n, n));
    }
    set_done(&c, &p.id, true, None, CLI).unwrap();
    let a = day_agenda(&c, &day(0)).unwrap();
    assert_eq!((a.planned.len(), a.total_count, a.done_count), (1, 1, 1));
}

#[test]
fn e4_clock_only_child_matches_parent_endpoints() {
    let c = db();
    let p = legacy_interval(&c, A, C);
    let u = new(&c, Schedule::default());
    for (s, e) in [
        (
            json!({"start":{"time":"07:00"}}),
            json!({"end":{"day":C,"time":"07:00"}}),
        ),
        (
            json!({"end":{"time":"16:00"}}),
            json!({"end":{"day":C,"time":"16:00"}}),
        ),
    ] {
        let k = kid(&c, &p, schedule(s.clone())).unwrap();
        assert_eq!(view(&c, &k).effective, schedule(e));
        assert!(kid(&c, &u, schedule(s)).is_err());
    }
    assert!(kid(
        &c,
        &p,
        schedule(json!({"start":{"time":"08:00"},"end":{"time":"16:00"}}))
    )
    .is_err());
    let p = new(&c, schedule(json!({"end":{"day":A}})));
    let k = kid(&c, &p, schedule(json!({"start":{"time":"12:00"}}))).unwrap();
    assert_eq!(schedule::dates(&view(&c, &k).effective), Some((A, A)));
}

#[test]
fn e5_parent_never_borrows_child_clock() {
    let c = db();
    for s in [json!({"start":{"day":A}}), json!({"end":{"day":A}})] {
        let p = new(&c, schedule(s));
        kid(&c, &p, schedule(json!({"start":{"time":"11:00"}}))).unwrap();
        let v = view(&c, &p);
        assert_eq!(v.effective, Schedule::due_on(A));
        assert_eq!(v.effective_from, "self");
    }
}

#[test]
fn e6_only_translation_shifts_dated_children() {
    let c = db();
    let p = new(&c, Schedule::on(A));
    let k = kid(&c, &p, Schedule::on(A)).unwrap();
    for (s, d) in [
        (Schedule::on(B), B),
        (Schedule::due_on(C), C),
        (Schedule::due_on(B), B),
        (Schedule::default(), B),
        (Schedule::on(C), B),
    ] {
        patch(&c, &p, json!({"schedule":s})).unwrap();
        assert_eq!(view(&c, &k).todo.schedule, Schedule::due_on(d));
    }
}

#[test]
fn e6_invalid_interval_keeps_children() {
    let c = db();
    let due = |d: &str| schedule(json!({"end":{"day":d,"time":"16:00"}}));
    let p = new(&c, due(C));
    let k = kid(&c, &p, Schedule::on(B)).unwrap();
    assert!(patch(&c, &p, json!({"schedule":span(A,C)})).is_err());
    for (s, d) in [(due(C), B), (due(B), A), (Schedule::on(C), B)] {
        patch(&c, &p, json!({"schedule":s})).unwrap();
        assert_eq!(view(&c, &k).todo.schedule, Schedule::due_on(d));
    }
}

#[test]
fn e8_overnight_child_rejected_locally_and_legacy_uses_end() {
    let c = db();
    let overnight =
        schedule(json!({"start":{"day":A,"time":"20:00"},"end":{"day":B,"time":"08:00"}}));
    let p = new(&c, Schedule::on(B));
    assert!(kid(&c, &p, overnight.clone()).is_err());
    apply_remote_ops(
        &c,
        &[op(
            1,
            json!({"title":"旧子任务","parent_id":p.id,"schedule":overnight}),
        )],
    )
    .unwrap();
    let t = move_todo(&c, "tdo_mix", None, CLI).unwrap();
    assert_eq!(t.schedule, schedule(json!({"end":{"time":"08:00"}})));
    let t = set_parent(&c, &t.id, None, CLI).unwrap();
    assert_eq!(
        t.schedule,
        schedule(json!({"end":{"day":B,"time":"08:00"}}))
    );
}

#[test]
fn e7_shortening_clamps_without_overwrite_or_overdue() {
    let c = db();
    let p = legacy_interval(&c, A, C);
    let k = kid(&c, &p, schedule(json!({"end":{"day":C,"time":"16:00"}}))).unwrap();
    patch(&c, &p, json!({"schedule":{"end":{"day":C,"time":"15:00"}}})).unwrap();
    let v = view(&c, &k);
    assert_eq!(
        v.todo.schedule,
        schedule(json!({"end":{"day":C,"time":"16:00"}}))
    );
    assert_eq!(
        v.effective,
        schedule(json!({"end":{"day":C,"time":"15:00"}}))
    );
    assert_eq!(v.effective_from, "parent");
    assert_eq!(v.overdue_days, 0);
    assert!(!v.is_overdue);
}

#[test]
fn e8_clearing_then_promoting_resolves_or_drops_clock() {
    let c = db();
    for clear in [false, true] {
        let p = new(&c, Schedule::on(C));
        let k = kid(&c, &p, schedule(json!({"end":{"day":A,"time":"08:00"}}))).unwrap();
        let follow = move_todo(&c, &k.id, None, CLI).unwrap();
        assert_eq!(follow.schedule, schedule(json!({"end":{"time":"08:00"}})));
        if clear {
            move_todo(&c, &p.id, None, CLI).unwrap();
            assert_eq!(view(&c, &k).effective, Schedule::default());
        }
        let t = set_parent(&c, &k.id, None, CLI).unwrap();
        assert_eq!(
            t.schedule,
            if clear {
                Schedule::default()
            } else {
                schedule(json!({"end":{"day":C,"time":"08:00"}}))
            }
        );
    }
}

#[test]
fn f1_location_trim_limit_newline_clear() {
    let c = db();
    let t = new(&c, Schedule::default());
    for v in ["a\nb", "a\rb", &"字".repeat(201)] {
        assert!(patch(&c, &t, json!({"location":v})).is_err());
    }
    assert_eq!(
        patch(&c, &t, json!({"location":format!(" {} ","字".repeat(200))}))
            .unwrap()
            .location,
        "字".repeat(200)
    );
    assert_eq!(
        patch(&c, &t, json!({"location":null})).unwrap().location,
        ""
    );
}

#[test]
fn f2_reminders_follow_effective_wall_clock() {
    let c = db();
    let t = legacy_interval(&c, B, C);
    let k = kid(&c, &t, Schedule::default()).unwrap();
    let at = |x: &Todo| view(&c, x).remind_times.into_iter().next();
    patch(&c, &t, json!({"reminders":[0]})).unwrap();
    assert_eq!(at(&t).as_deref(), Some("2026-02-02T16:00"));
    patch(&c, &k, json!({"reminders":[510]})).unwrap();
    assert_eq!(at(&k).as_deref(), Some("2026-02-02T07:30"));
    move_todo(&c, &t.id, Some("2026-02-03"), CLI).unwrap();
    assert_eq!(at(&k).as_deref(), Some("2026-02-03T07:30"));
    for s in [
        json!(Schedule::due_on(A)),
        json!(Schedule::on(A)),
        json!(null),
    ] {
        patch(&c, &t, json!({"schedule":s})).unwrap();
        assert_eq!(
            at(&t).as_deref(),
            (!s.is_null()).then_some("2026-01-31T09:00")
        );
    }
    patch(
        &c,
        &t,
        json!({"schedule":{"end":{"day":B,"time":"00:10"}},"reminders":[15]}),
    )
    .unwrap();
    assert_eq!(at(&t).as_deref(), Some("2026-01-31T23:55"));
    // 不限预设档位：任意整数分钟，最多 366 天。
    for (minutes, expected) in [
        (7, "2026-02-01T00:03"),
        (95, "2026-01-31T22:35"),
        (20_000, "2026-01-18T02:50"),
        (schedule::REMIND_MAX, "2025-01-31T00:10"),
    ] {
        patch(&c, &t, json!({"reminders":[minutes]})).unwrap();
        assert_eq!(at(&t).as_deref(), Some(expected));
    }
    for bad in [-1, schedule::REMIND_MAX + 1] {
        assert!(patch(&c, &t, json!({"reminders":[bad]})).is_err());
    }
    set_done(&c, &t.id, true, None, CLI).unwrap();
    assert_eq!(at(&t), None);
    set_done(&c, &t.id, false, None, CLI).unwrap();
    let gone = set_deleted(&c, &t.id, true, CLI).unwrap();
    assert!(
        kind::remind_times(&gone, &gone.schedule, None, &context_service::local_now()).is_empty()
    );
}

#[test]
fn f3_tag_lifecycle_order_validation_and_conflicts() {
    let c = db();
    assert!(tags::list(&c).unwrap().is_empty());
    let add = |name: &str| tags::create(&c, name, "#aaBB00", CLI);
    for name in [" ", &"汉".repeat(21)] {
        assert!(add(name).is_err());
    }
    for color in ["#xxx", "ffffff", "#00112g", "#0000000"] {
        assert!(tags::create(&c, "x", color, CLI).is_err());
    }
    let a = add(" A ").unwrap();
    let b = add("B").unwrap();
    assert!(a.id.starts_with("tag_"));
    assert_eq!(a.name, "A");
    assert!(add("A").is_err());
    let update = |v| tags::edit(&c, &b.id, &serde_json::from_value(v).unwrap(), CLI);
    assert!(update(json!({"name":"A"})).is_err());
    let changed = update(json!({"name":"C","color":"#112233","sort_order":-1})).unwrap();
    assert_eq!(
        (&*changed.name, &*changed.color, changed.sort_order),
        ("C", "#112233", -1.)
    );
    assert_eq!(tags::list(&c).unwrap(), [changed, a.clone()]);
    tags::set_deleted(&c, &a.id, true, CLI).unwrap();
    add("A").unwrap();
    assert!(tags::set_deleted(&c, &a.id, false, CLI).is_err());
}

#[test]
fn f4_tag_visibility_is_not_destructive() {
    let c = db();
    let tag = tags::create(&c, "A", "#112233", CLI).unwrap();
    let add = |id: &str| {
        create(
            &c,
            &CreateTodoInput {
                title: "t".into(),
                tag_id: Some(id.into()),
                ..Default::default()
            },
            CLI,
        )
    };
    assert!(matches!(add("tag_missing"), Err(CoreError::NotFound(_))));
    let t = add(&tag.id).unwrap();
    let k = kid(&c, &t, Schedule::default()).unwrap();
    assert!(view(&c, &k).todo.tag_id.is_none());
    let n = count(&c);
    tags::set_deleted(&c, &tag.id, true, CLI).unwrap();
    assert_eq!(count(&c), n + 1);
    assert!(add(&tag.id).is_err());
    assert!(patch(&c, &t, json!({"tag_id":tag.id})).is_err());
    assert_eq!(view(&c, &t).todo.tag_id, None);
    assert_eq!(todo_repo::get(&c, &t.id).unwrap().unwrap().tag_id, t.tag_id);
    tags::set_deleted(&c, &tag.id, false, CLI).unwrap();
    assert_eq!(view(&c, &t).todo.tag_id, t.tag_id);
}

#[test]
fn g1_patch_atomic_minimal_and_nullable() {
    let c = db();
    let t = new(&c, Schedule::on(A));
    let tag = tags::create(&c, "work", "#000000", CLI).unwrap();
    let n = count(&c);
    assert!(patch(&c, &t, json!({"title":"new","location":"bad\nline"})).is_err());
    assert_eq!(count(&c), n);
    assert_eq!(todo_repo::get(&c, &t.id).unwrap().unwrap().0, t);
    let changed=patch(&c,&t,json!({"title":"new","notes":"n","location":"room","schedule":Schedule::due_on(C),"tag_id":tag.id,"reminders":[15],"sort_order":1})).unwrap();
    assert_eq!(count(&c), n + 1);
    assert_eq!(view(&c, &t).todo, kind::effective(changed, false));
    patch(&c,&t,json!({"title":"new","notes":"n","location":" room ","schedule":Schedule::due_on(C),"tag_id":tag.id,"reminders":[0],"sort_order":1})).unwrap();
    assert_eq!(
        sync_repo::list(&c).unwrap().last().unwrap().patch,
        json!({"reminders":[0]})
    );
    let r = patch(
        &c,
        &t,
        json!({"notes":null,"schedule":null,"tag_id":null,"reminders":null}),
    )
    .unwrap();
    assert_eq!(r.schedule, Schedule::default());
    assert_eq!(r.notes, "");
    assert_eq!(r.location, "room");
    assert!(r.tag_id.is_none() && r.reminders.is_empty());
}

#[test]
fn g2_children_created_atomically() {
    let c = db();
    let add = |title| {
        create(
            &c,
            &serde_json::from_value(
                json!({"title":"p","children":[{"title":"a"},{"title":title}]}),
            )
            .unwrap(),
            CLI,
        )
    };
    assert!(add(" ").is_err());
    assert_eq!(count(&c), 0);
    assert!(undated(&c).unwrap().is_empty());
    let p = add("b").unwrap();
    assert_eq!(view(&c, &p).child_total_count, 2);
    assert!(serde_json::from_value::<CreateTodoInput>(
        json!({"title":"p","children":[{"title":"c","notes":"bad"}]})
    )
    .is_err());
}

#[test]
fn g3_audit_per_op_snapshot_per_commit() {
    let c = db();
    fixtures::observe_snapshots(&c);
    let t = create(
        &c,
        &serde_json::from_value(json!({"title":"p","children":[{"title":"k"}]})).unwrap(),
        CLI,
    )
    .unwrap();
    assert_eq!(fixtures::refreshes(&c), 1);
    set_done(&c, &t.id, true, None, CLI).unwrap();
    assert_eq!(fixtures::refreshes(&c), 2);
    let tag = tags::create(&c, "a", "#333333", CLI).unwrap();
    tags::edit(
        &c,
        &tag.id,
        &serde_json::from_value(json!({"name":"b"})).unwrap(),
        CLI,
    )
    .unwrap();
    tags::set_deleted(&c, &tag.id, true, CLI).unwrap();
    tags::set_deleted(&c, &tag.id, false, CLI).unwrap();
    assert_eq!(fixtures::refreshes(&c), 6);
    assert_eq!(list_activity(&c, 100, None).unwrap().len(), 8);
    assert_eq!(count(&c), 8);
    assert!(patch(&c, &t, json!({"title":""})).is_err());
    set_done(&c, &t.id, true, None, CLI).unwrap();
    assert_eq!(fixtures::refreshes(&c), 6);
}

fn op(n: i64, patch: Value) -> SyncOp {
    let device_id = format!("dev_{}", n % 2);
    SyncOp {
        op_id: format!("op_{n}"),
        hlc: Hlc(format!("{n:013}:00000:{device_id}")),
        device_id,
        entity_type: "todo".into(),
        entity_id: "tdo_mix".into(),
        patch,
        created_at: DateTime::from_timestamp_millis(n).unwrap(),
        server_seq: Some(n),
    }
}

fn mixed() -> Vec<SyncOp> {
    vec![
        op(1, json!({"title":"old","planned_day":A})),
        op(2, json!({"time":{"kind":"at","value":"19:00"}})),
        op(3, json!({"schedule":span(A,B)})),
        op(
            4,
            json!({"title":"new","location":"room","tag_id":"tag_a","remind_minutes":0}),
        ),
        op(5, json!({"schedule":span(B,C)})),
        op(
            6,
            json!({"completion":{"status":"done","completed_at":"2026-02-01T01:00:00Z","completed_day":B}}),
        ),
        op(
            7,
            json!({"planned_day":null,"time":{"kind":"before","value":"10:00"}}),
        ),
    ]
}

#[test]
fn h1_schedule_lww_independent_of_other_fields() {
    let c = db();
    let mut ops = mixed();
    ops.reverse();
    apply_remote_ops(&c, &ops).unwrap();
    let t = todo_repo::get(&c, "tdo_mix").unwrap().unwrap();
    assert_eq!(t.schedule, span(B, C));
    assert_eq!(
        (&*t.title, &*t.location, t.status),
        ("new", "room", TodoStatus::Done)
    );
    assert_eq!(t.tag_id.as_deref(), Some("tag_a"));
    assert_eq!(t.reminders, [0]);
}

fn shuffle(ops: &mut [SyncOp], seed: &mut u64) {
    for i in (1..ops.len()).rev() {
        *seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        ops.swap(i, (*seed >> 32) as usize % (i + 1));
    }
}

#[test]
fn h2_shuffled_mixed_logs_converge() {
    let mut seed = 12_u64;
    let mut ops = mixed();
    let fold = |ops: &[SyncOp]| {
        ops.iter()
            .fold(MergeState::default(), |state, o| merge(&state, o).unwrap())
    };
    let want = fold(&ops);
    ops.extend(mixed());
    for round in 0..128 {
        shuffle(&mut ops, &mut seed);
        assert_eq!(fold(&ops), want);
        if round < 8 {
            let c = db();
            assert_eq!(apply_remote_ops(&c, &ops).unwrap(), 7);
            assert_eq!(todo_repo::get(&c, "tdo_mix").unwrap(), want.todo);
            assert_eq!(sync_repo::clocks(&c, "tdo_mix").unwrap(), want.clocks);
        }
    }
}

#[test]
fn h3_shuffled_replay_matches_in_place_upgrade() {
    let c = fixtures::v10();
    let mut ops = sync_repo::list(&c).unwrap();
    dashboard_storage::migrate(&c).unwrap();
    let mut seed = 127;
    for _ in 0..12 {
        shuffle(&mut ops, &mut seed);
        let peer = db();
        assert_eq!(apply_remote_ops(&peer, &ops).unwrap(), ops.len());
        assert_eq!(apply_remote_ops(&peer, &ops).unwrap(), 0);
        for o in &ops {
            let id = &o.entity_id;
            assert_eq!(
                sync_repo::clocks(&c, id).unwrap(),
                sync_repo::clocks(&peer, id).unwrap()
            );
            assert_eq!(
                todo_repo::get(&c, id).unwrap(),
                todo_repo::get(&peer, id).unwrap()
            );
            assert_eq!(
                dashboard_storage::attachment_repo::get(&c, id).unwrap(),
                dashboard_storage::attachment_repo::get(&peer, id).unwrap()
            );
        }
    }
}

#[test]
fn h4_newer_legacy_fields_cannot_replace_schedule() {
    let c = db();
    let ops = mixed();
    apply_remote_ops(&c, &ops[..6]).unwrap();
    apply_remote_ops(&c, &ops[6..]).unwrap();
    assert_eq!(
        todo_repo::get(&c, "tdo_mix").unwrap().unwrap().schedule,
        span(B, C)
    );
    assert_eq!(
        sync_repo::clocks(&c, "tdo_mix").unwrap()["schedule"],
        ops[4].hlc
    );
}

#[test]
fn h5_skip_invalid_schedule_accept_clock_only() {
    let c = db();
    let good = op(1, json!({"schedule":{"start":{"time":"11:00"}}}));
    let bad = op(
        2,
        json!({"schedule":{"start":{"time":"25:00"}},"title":"ok"}),
    );
    apply_remote_ops(
        &c,
        &[
            bad,
            op(3, json!({"schedule":[]})),
            op(4, json!({"schedule":{"start":["2026-01-01","10:00",null]}})),
            good.clone(),
        ],
    )
    .unwrap();
    assert_eq!(
        sync_repo::clocks(&c, "tdo_mix").unwrap()["schedule"],
        good.hlc
    );
    let t = get_todo(&c, "tdo_mix").unwrap();
    assert_eq!(t.title, "ok");
    assert_eq!(t.schedule, schedule(json!({"end":{"time":"11:00"}})));
}

#[test]
fn h6_late_tag_and_duplicate_names() {
    let c = db();
    let peer = db();
    let tag = tags::create(&peer, "x", "#000000", CLI).unwrap();
    tags::create(&c, "x", "#111111", CLI).unwrap();
    let t = create(
        &peer,
        &CreateTodoInput {
            title: "t".into(),
            tag_id: Some(tag.id.clone()),
            ..Default::default()
        },
        CLI,
    )
    .unwrap();
    let ops = sync_repo::list(&peer).unwrap();
    apply_remote_ops(&c, &ops[1..]).unwrap();
    assert_eq!(view(&c, &t).todo.tag_id, None);
    apply_remote_ops(&c, &ops[..1]).unwrap();
    assert_eq!(view(&c, &t).todo.tag_id, t.tag_id);
    assert_eq!(tags::list(&c).unwrap().len(), 2);
}

#[test]
fn a1_sql_matches_legacy_conversion() {
    let c = fixtures::v10();
    dashboard_storage::migrate(&c).unwrap();
    let mut found = 0;
    for op in sync_repo::list(&c)
        .unwrap()
        .iter()
        .filter(|o| o.patch.get("planned_day").is_some())
    {
        let legacy = todo_repo::legacy(&c, &op.entity_id).unwrap().unwrap();
        let t = todo_repo::get(&c, &op.entity_id).unwrap().unwrap();
        assert_eq!(t.schedule, schedule::from_legacy(&legacy));
        let expected = match &*t.title {
            "日期" => json!({"start":{"day":"2026-12-28"}}),
            "时刻" => json!({"start":{"day":"2026-12-25","time":"09:00"}}),
            "截止" => json!({"end":{"day":"2026-12-26","time":"18:00"}}),
            "时段" => json!({"start":{"day":"2026-12-27","period":"afternoon"}}),
            "跟随" => json!({}),
            "跟随时刻" => json!({"start":{"time":"11:00"}}),
            "跟随截止" => json!({"end":{"time":"16:00"}}),
            "提前" => continue,
            _ => panic!(),
        };
        assert_eq!(t.schedule, schedule(expected));
        found += 1;
    }
    assert_eq!(found, 7);
}

#[test]
fn a4_v10_daily_groups_counts_overdue_and_heatmap() {
    let c = fixtures::v10();
    dashboard_storage::migrate(&c).unwrap();
    assert_v10_baseline(&c);
}

fn assert_v10_baseline(c: &Connection) {
    let today = "2026-12-27";
    let m = month_summary_on(c, "2026-12", today).unwrap();
    let h = heatmap_on(c, 1, today).unwrap();
    let days: Vec<_> = m
        .iter()
        .map(|d| {
            let g = agenda_on(c, &d.day, today).unwrap();
            let parts = [&g.planned, &g.carried, &g.completed_earlier, &g.child_due].map(|rows| {
                rows.iter()
                    .map(|v| {
                        json!([
                            v.todo.title,
                            v.overdue_days,
                            v.carried_forward,
                            v.todo.remind_alarm
                        ])
                    })
                    .collect::<Vec<_>>()
            });
            json!([
                d.day,
                parts,
                g.done_count,
                g.total_count,
                d.planned_count,
                d.done_count,
                d.open_count,
                d.carried_count
            ])
        })
        .collect();
    assert_eq!(
        json!([days, h]),
        serde_json::from_str::<Value>(include_str!("v10_baseline.json")).unwrap()
    );
}

#[test]
fn once_import_still_plans_today() {
    let c = db();
    task_service::create_task(
        &c,
        &task_service::CreateTaskInput {
            title: "old".into(),
            recurrence: dashboard_domain::Recurrence::Once,
            ..Default::default()
        },
        CLI,
    )
    .unwrap();
    assert_eq!(import_once_tasks(&c, true, CLI).unwrap().task_ids.len(), 1);
    assert_eq!(count(&c), 0);
    let report = import_once_tasks(&c, false, CLI).unwrap();
    assert_eq!(report.todos[0].schedule, Schedule::due_on(&local_today()));
    assert!(import_once_tasks(&c, false, CLI).unwrap().todos.is_empty());
}
