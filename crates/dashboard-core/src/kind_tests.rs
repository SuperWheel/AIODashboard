#[path = "../../dashboard-storage/tests/support/kind.rs"]
pub(super) mod migration;

use crate::{
    context_service::{local_now_at, LocalNow},
    kind::{self, EventState::*},
    schedule,
    todo_view::OccurrenceState,
};
use chrono::{DateTime, FixedOffset, Utc};
use dashboard_domain::{
    DayPeriod, Schedule, ScheduleEnd, ScheduleStart, Todo,
    TodoKind::{self, Event, Todo as Task},
    TodoStatus::{Done, Open},
};
use dashboard_storage::todo_repo;
use serde_json::json;

const DAY: &str = "2026-12-29";
const PREV: &str = "2026-12-28";
const NEXT: &str = "2026-12-30";

fn now(day: &str, minute: u32) -> LocalNow {
    LocalNow {
        day: day.into(),
        minute,
    }
}

fn due(day: &str, time: &str) -> Schedule {
    Schedule {
        end: Some(ScheduleEnd {
            day: (!day.is_empty()).then(|| day.into()),
            time: (!time.is_empty()).then(|| time.into()),
        }),
        ..Default::default()
    }
}

fn start(day: &str, time: &str) -> Schedule {
    Schedule {
        start: Some(ScheduleStart {
            day: Some(day.into()),
            time: (!time.is_empty()).then(|| time.into()),
            period: None,
        }),
        ..Default::default()
    }
}

fn event(a: &str, at: &str, b: &str, bt: &str) -> Schedule {
    Schedule {
        start: start(a, at).start,
        end: due(b, bt).end,
        all_day: at.is_empty() && bt.is_empty(),
    }
}

fn row(k: TodoKind, s: &Schedule) -> Todo {
    serde_json::from_value(
        json!({"kind":k,"id":"t","title":"测试","notes":"","location":"",
        "schedule":s,"status":"open","sort_order":0,"created_at":"2026-12-01T00:00:00Z",
        "updated_at":"2026-12-01T00:00:00Z","reminders":[0,15,1440]}),
    )
    .unwrap()
}

#[test]
fn a8_sql_matches_core_on_migration_rows() -> rusqlite::Result<()> {
    let c = rusqlite::Connection::open_in_memory()?;
    dashboard_storage::migrate(&c)?;
    migration::as_v18(&c)?;
    migration::seed_v18(&c)?;
    migration::add_deleted_child_case(&c)?;
    dashboard_storage::migrate(&c)?;
    let sql = migration::sql_events(&c, todo_repo::EFFECTIVE_EVENT_SQL)?;
    for id in (1..=22).map(|n| format!("M{n}")).chain(["deleted".into()]) {
        let t = todo_repo::get(&c, &id)?.unwrap();
        let children = todo_repo::children(&c, &id)?;
        assert_eq!(
            sql.contains(&id),
            kind::effective_kind(&t, !children.is_empty()) == Event,
            "{id}"
        );
    }
    Ok(())
}

#[test]
fn b1_effective_kind_requires_all_conditions() {
    let both = event(DAY, "10:00", DAY, "11:00");
    let mut t = row(Event, &both);
    assert_eq!(kind::effective_kind(&t, false), Event);
    assert_eq!(kind::effective_kind(&t, true), Task);
    t.parent_id = Some("p".into());
    assert_eq!(kind::effective_kind(&t, false), Task);
    for s in [
        due(DAY, "11:00"),
        start(DAY, "10:00"),
        due("", "11:00"),
        Schedule::default(),
    ] {
        assert_eq!(kind::effective_kind(&row(Event, &s), false), Task);
    }
    assert_eq!(kind::effective_kind(&row(Task, &both), false), Task);
}

#[test]
fn b2_todo_due_prefers_end_and_discards_period() {
    let mut period = Schedule::on(DAY);
    period.start.as_mut().unwrap().period = Some(DayPeriod::Morning);
    for (raw, want) in [
        (Schedule::default(), Schedule::default()),
        (due(DAY, ""), due(DAY, "")),
        (due(DAY, "10:00"), due(DAY, "10:00")),
        (due("", "10:00"), due("", "10:00")),
        (start(DAY, "10:00"), due(DAY, "10:00")),
        (event(PREV, "10:00", DAY, "11:00"), due(DAY, "11:00")),
        (period, due(DAY, "")),
        (
            Schedule {
                all_day: true,
                ..Schedule::on(DAY)
            },
            due(DAY, ""),
        ),
    ] {
        assert_eq!(kind::effective_schedule(Task, &raw), want);
    }
}

#[test]
fn b3_event_schedule_is_preserved() {
    for s in [
        event(DAY, "09:00", DAY, "10:00"),
        event(PREV, "", DAY, ""),
        event(PREV, "23:00", DAY, "01:00"),
    ] {
        assert_eq!(kind::effective_schedule(Event, &s), s);
    }
}

#[test]
fn b4_validate_todo_shapes_and_legacy_start() {
    let check = |s: Schedule, child| kind::validate_schedule(Task, s, child, false);
    for s in [Schedule::default(), due(DAY, ""), due(DAY, "13:00")] {
        assert_eq!(check(s.clone(), false).unwrap(), s);
    }
    assert!(check(due("", "10:00"), false).is_err());
    assert_eq!(check(due("", "10:00"), true).unwrap(), due("", "10:00"));
    assert_eq!(
        check(start(DAY, "09:00"), false).unwrap(),
        due(DAY, "09:00")
    );
    assert!(check(
        Schedule {
            all_day: true,
            ..Schedule::on(DAY)
        },
        false
    )
    .is_err());
    assert!(check(event(DAY, "09:00", DAY, "10:00"), false)
        .unwrap_err()
        .to_string()
        .contains("起止都有的是日程"));
    let mut s = Schedule::on(DAY);
    s.start.as_mut().unwrap().period = Some(DayPeriod::Morning);
    for k in [Task, Event] {
        assert!(kind::validate_schedule(k, s.clone(), false, false)
            .unwrap_err()
            .to_string()
            .contains("时段"));
    }
}

#[test]
fn b5_validate_event_and_fill_end() {
    let check = |s| kind::validate_schedule(Event, s, false, false);
    for (s, want) in [
        (start(DAY, "10:30"), event(DAY, "10:30", DAY, "11:30")),
        (start(DAY, "23:30"), event(DAY, "23:30", NEXT, "00:30")),
        (
            Schedule {
                all_day: true,
                ..Schedule::on(DAY)
            },
            event(DAY, "", DAY, ""),
        ),
    ] {
        assert_eq!(check(s).unwrap(), want);
        assert_eq!(check(want.clone()).unwrap(), want);
    }
    for s in [
        Schedule::default(),
        due(DAY, "11:00"),
        Schedule::on(DAY),
        start(DAY, "24:00"),
        start("9999-12-31", "23:00"),
        event(DAY, "10:00", DAY, "10:00"),
        event(DAY, "11:00", DAY, "10:00"),
        event(DAY, "", PREV, ""),
        Schedule {
            all_day: true,
            ..start(DAY, "11:00")
        },
        Schedule {
            all_day: true,
            ..event(DAY, "11:00", DAY, "12:00")
        },
    ] {
        assert!(check(s.clone()).is_err(), "{s:?}");
    }
    for (child, children) in [(true, false), (false, true)] {
        assert!(kind::validate_schedule(Event, start(DAY, "11:00"), child, children).is_err());
    }
}

#[test]
fn b6_normalize_and_bound_reminders() {
    for (raw, want) in [
        (vec![], vec![]),
        (vec![1440, 15, 15, 0], vec![0, 15, 1440]),
        (vec![527040, 4, 3, 2, 1, 1], vec![1, 2, 3, 4, 527040]),
    ] {
        assert_eq!(kind::normalize_reminders(raw).unwrap(), want);
    }
    for raw in [vec![-1], vec![527041], vec![1, 2, 3, 4, 5, 6]] {
        assert!(kind::normalize_reminders(raw).is_err());
    }
    // 本地输入类型为整数数组，小数在反序列化时已拒绝。
    let mut input = json!(row(Task, &due(DAY, "")));
    input["reminders"] = json!([1.5]);
    assert!(serde_json::from_value::<Todo>(input).is_err());
}

#[test]
fn r025_a1_b7_create_reminders_distinguish_omitted_and_empty() {
    let s = due(DAY, "");
    for dated in [
        &s,
        &event(DAY, "", DAY, ""),
        &event(DAY, "10:00", DAY, "11:00"),
    ] {
        assert!(kind::create_reminders(dated, false, None)
            .unwrap()
            .is_empty());
        assert_eq!(kind::create_reminders(dated, true, None).unwrap(), [0]);
    }
    assert_eq!(
        kind::create_reminders(&s, true, Some(Some(vec![30, 15, 30]))).unwrap(),
        [15, 30]
    );
    for (s, alarm, given) in [
        (s.clone(), false, Some(Some(vec![]))),
        (s.clone(), false, Some(None)),
        (s.clone(), true, Some(None)),
        (s.clone(), true, Some(Some(vec![]))),
        (Schedule::default(), false, None),
        (due("", "15:00"), false, None),
    ] {
        assert!(kind::create_reminders(&s, alarm, given).unwrap().is_empty());
    }
}

#[test]
fn b8_reminder_bases_and_suppression() {
    let current = now(DAY, 600);
    for (k, s, base) in [
        (Task, due(DAY, "15:00"), "15:00"),
        (Task, due(DAY, ""), "09:00"),
        (Event, event(DAY, "15:00", DAY, "16:00"), "15:00"),
        (Event, event(DAY, "", NEXT, ""), "09:00"),
    ] {
        let mut t = row(k, &s);
        let times = |t: &Todo, occ| kind::remind_times(t, &s, occ, &current);
        let before = if base == "15:00" { "14:45" } else { "08:45" };
        let want = [
            format!("{DAY}T{base}"),
            format!("{DAY}T{before}"),
            format!("{PREV}T{base}"),
        ];
        let actual = times(&t, None);
        assert_eq!(actual, want);
        // ADDED-9 保持下标对应，B8 的时间先后顺序按反向遍历核对。
        assert!(actual.iter().rev().is_sorted());
        for state in [OccurrenceState::Current, OccurrenceState::Upcoming] {
            assert_eq!(times(&t, Some(state)), want);
        }
        for state in [OccurrenceState::Done, OccurrenceState::Missed] {
            assert!(times(&t, Some(state)).is_empty());
        }
        t.deleted_at = Some(DateTime::UNIX_EPOCH);
        assert!(times(&t, None).is_empty());
    }
    let s = due(DAY, "09:00");
    let mut t = row(Task, &s);
    assert!(kind::remind_times(&t, &Schedule::default(), None, &current).is_empty());
    t.status = Done;
    assert!(kind::remind_times(&t, &s, None, &current).is_empty());
    t.status = Open;
    assert_eq!(kind::remind_times(&t, &s, None, &current).len(), 3);
    let ended = event(PREV, "", PREV, "");
    assert!(kind::remind_times(&row(Event, &ended), &ended, None, &current).is_empty());
}

#[test]
fn b9_reminder_crosses_year() {
    let s = due("2027-01-01", "00:10");
    let mut t = row(Task, &s);
    t.reminders = vec![15];
    assert_eq!(
        kind::remind_times(&t, &s, None, &now(DAY, 600)),
        ["2026-12-31T23:55"]
    );
}

#[test]
fn b10_color_rules() {
    assert_eq!(kind::normalize_color(Event, "#4c97d8").unwrap(), "#4C97D8");
    for v in ["#12345", "red", "#12345G", "1234567", "#1234567"] {
        assert!(kind::normalize_color(Event, v).is_err());
    }
    assert!(kind::normalize_color(Task, "#112233").is_err());
    assert_eq!(kind::effective_color(Event, None), Some("#4C97D8"));
    assert_eq!(
        kind::effective_color(Event, Some("#112233")),
        Some("#112233")
    );
    assert_eq!(kind::effective_color(Task, Some("#112233")), None);
}

#[test]
fn b11_convert_kind_uses_due_or_last_day() {
    let timed = due(DAY, "15:00");
    let converted = |to, s: &Schedule| kind::convert_schedule(to, s, false, false);
    let e = event(DAY, "15:00", DAY, "16:00");
    assert_eq!(converted(Event, &timed).unwrap(), e);
    assert_eq!(
        converted(Event, &due(DAY, "")).unwrap(),
        event(DAY, "", DAY, "")
    );
    assert!(converted(Event, &Schedule::default()).is_err());
    assert_eq!(converted(Task, &e).unwrap(), due(DAY, "16:00"));
    assert_eq!(
        converted(Task, &event(PREV, "", NEXT, "")).unwrap(),
        due(NEXT, "")
    );
    assert!(kind::convert_schedule(Event, &timed, false, true).is_err());
    assert!(kind::convert_schedule(Event, &timed, true, false).is_err());
}

fn late(s: &Schedule, n: &LocalNow) -> (bool, i64) {
    kind::overdue(&row(Task, s), s, None, false, n).unwrap()
}

#[test]
fn c2_overdue_acceptance_table() {
    for (s, done, want) in [
        (Schedule::default(), false, (false, 0)),
        (due(DAY, ""), false, (false, 0)),
        (due(PREV, ""), false, (true, 1)),
        (due(DAY, "10:00"), false, (false, 0)),
        (due(DAY, "09:59"), false, (true, 0)),
        (due(PREV, "23:59"), false, (true, 1)),
        (due(NEXT, "09:00"), false, (false, 0)),
        (due(DAY, "09:00"), true, (false, 0)),
    ] {
        let mut t = row(Task, &s);
        if done {
            t.status = Done;
        }
        assert_eq!(
            kind::overdue(&t, &s, None, false, &now(DAY, 600)).unwrap(),
            want,
            "{s:?}"
        );
    }
}

#[test]
fn c3_due_minute_is_inclusive() {
    assert_eq!(late(&due(DAY, "10:00"), &now(DAY, 600)), (false, 0));
    assert_eq!(late(&due(DAY, "10:00"), &now(DAY, 601)), (true, 0));
    assert_eq!(late(&due(DAY, "23:59"), &now(DAY, 1439)), (false, 0));
    assert_eq!(late(&due(DAY, "23:59"), &now(NEXT, 0)), (true, 1));
}

#[test]
fn c4_date_only_expires_at_midnight() {
    assert_eq!(late(&due(DAY, ""), &now(DAY, 1439)), (false, 0));
    assert_eq!(late(&due(DAY, ""), &now(NEXT, 0)), (true, 1));
}

#[test]
fn c5_undated_never_overdue() {
    for n in [now(PREV, 0), now(DAY, 600), now(NEXT, 1439)] {
        assert_eq!(late(&Schedule::default(), &n), (false, 0));
        assert_eq!(late(&due("", "08:00"), &n), (false, 0));
    }
}

#[test]
fn c6_child_follows_parent_day_and_keeps_own_time() {
    let parent = due(DAY, "11:00");
    let own = due("", "09:59");
    let mut child = row(Task, &own);
    child.parent_id = Some("p".into());
    let (s, _, clamped) = schedule::child_effective(&own, &parent, &parent);
    assert_eq!(s, due(DAY, "09:59"));
    let n = now(DAY, 600);
    assert_eq!(
        kind::overdue(&child, &s, None, clamped, &n).unwrap(),
        (true, 0)
    );
    for state in [
        OccurrenceState::Upcoming,
        OccurrenceState::Done,
        OccurrenceState::Missed,
    ] {
        assert_eq!(
            kind::overdue(&child, &s, Some(state), false, &n).unwrap(),
            (false, 0)
        );
    }
    assert_eq!(
        kind::overdue(&child, &s, Some(OccurrenceState::Current), false, &n).unwrap(),
        (true, 0)
    );
    assert_eq!(
        kind::overdue(&child, &s, None, true, &n).unwrap(),
        (false, 0)
    );
    child.status = Done;
    assert_eq!(
        kind::overdue(&child, &s, None, false, &now(NEXT, 0)).unwrap(),
        (false, 0)
    );
}

#[test]
fn c7_same_instant_in_two_offsets() {
    let utc: DateTime<Utc> = "2026-12-29T02:00:59Z".parse().unwrap();
    let at = |hours| local_now_at(utc.with_timezone(&FixedOffset::east_opt(hours * 3600).unwrap()));
    let (east, west) = (at(8), at(-8));
    assert_eq!(east, now(DAY, 600));
    assert_eq!(west, now(PREV, 1080));
    assert_eq!(late(&due(DAY, "09:00"), &east), (true, 0));
    assert_eq!(late(&due(DAY, "09:00"), &west), (false, 0));
}

#[test]
fn c8_event_state_acceptance_table() {
    for (s, want) in [
        (event(DAY, "10:00", DAY, "11:00"), Ongoing),
        (event(DAY, "09:00", DAY, "10:00"), Ended),
        (event(DAY, "10:01", DAY, "11:00"), Upcoming),
        (event(PREV, "23:00", DAY, "01:00"), Ended),
        (event(DAY, "", DAY, ""), Ongoing),
        (event(PREV, "", PREV, ""), Ended),
        (event(PREV, "", NEXT, ""), Ongoing),
    ] {
        assert_eq!(
            kind::event_state(Event, &s, &now(DAY, 600)),
            Some(want),
            "{s:?}"
        );
    }
}

#[test]
fn c9_timed_event_half_open() {
    let s = event(DAY, "15:00", DAY, "16:00");
    for (m, want) in [
        (899, Upcoming),
        (900, Ongoing),
        (959, Ongoing),
        (960, Ended),
    ] {
        assert_eq!(kind::event_state(Event, &s, &now(DAY, m)), Some(want));
    }
}

#[test]
fn c10_all_day_includes_last_day() {
    let s = event(PREV, "", NEXT, "");
    for (day, m, want) in [
        ("2026-12-27", 1439, Upcoming),
        (PREV, 0, Ongoing),
        (DAY, 600, Ongoing),
        (NEXT, 1439, Ongoing),
        ("2026-12-31", 0, Ended),
    ] {
        assert_eq!(kind::event_state(Event, &s, &now(day, m)), Some(want));
    }
}

#[test]
fn c11_overnight_event() {
    let s = event(DAY, "23:00", NEXT, "01:00");
    for (day, m, want) in [(DAY, 1410, Ongoing), (NEXT, 30, Ongoing), (NEXT, 60, Ended)] {
        assert_eq!(kind::event_state(Event, &s, &now(day, m)), Some(want));
    }
}

#[test]
fn c12_events_ignore_completion_and_never_expire_as_tasks() {
    let s = event(PREV, "10:00", PREV, "11:00");
    let mut t = row(Event, &s);
    t.status = Done;
    t.completed_at = Some(DateTime::UNIX_EPOCH);
    t.completed_day = Some(DAY.into());
    let visible = kind::effective(t.clone(), false);
    assert_eq!(visible.status, Open);
    assert_eq!(
        (visible.completed_at, visible.completed_day.as_ref()),
        (None, None)
    );
    assert_eq!(
        kind::overdue(&visible, &s, None, false, &now(DAY, 600)).unwrap(),
        (false, 0)
    );
    let fallback = kind::effective(t, true);
    assert_eq!(fallback.status, Done);
    assert_eq!(fallback.kind, Task);
    assert_eq!(fallback.schedule, due(PREV, "11:00"));
    assert_eq!(kind::event_state(Task, &s, &now(DAY, 600)), None);
}

#[test]
fn c13_no_borrowing_child_clock() {
    let parent = kind::effective(row(Task, &Schedule::on(DAY)), true);
    let child = due("", "15:00");
    let (resolved, _, _) = schedule::child_effective(&child, &parent.schedule, &parent.schedule);
    assert_eq!(resolved, due(DAY, "15:00"));
    assert_eq!(parent.schedule, due(DAY, ""));
    assert_eq!(late(&parent.schedule, &now(DAY, 901)), (false, 0));
    assert_eq!(late(&resolved, &now(DAY, 901)), (true, 0));
}
