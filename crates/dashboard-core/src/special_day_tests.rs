#[path = "../../dashboard-storage/tests/support/special_day.rs"]
mod migration;

use crate::{
    context_service::local_today,
    fixtures, list_activity, logical_day,
    special_day::{self, SpecialDayView},
    special_day_service::*,
    sync_merge::apply_remote_ops,
    todo_service, CoreError,
};
use chrono::{DateTime, NaiveTime};
use dashboard_domain::{Actor, Hlc, SpecialDay, SpecialDayRepeat, SyncOp};
use dashboard_storage::sync_repo;
use rusqlite::Connection;
use serde_json::{json, Value};

const CLI: Actor = Actor::Cli;
const DAY: &str = "2024-01-01";

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn add(c: &Connection, kind: &str, name: &str, day: &str) -> SpecialDay {
    create(
        c,
        &serde_json::from_value(json!({"kind":kind,"name":name,"day":day})).unwrap(),
        CLI,
    )
    .unwrap()
}

fn names(rows: &[SpecialDayView]) -> Vec<&str> {
    rows.iter().map(|v| v.special_day.name.as_str()).collect()
}

fn ops(c: &Connection) -> Vec<SyncOp> {
    sync_repo::list(c).unwrap()
}

fn op(n: i64, id: &str, patch: Value) -> SyncOp {
    let device_id = format!("dev_{}", n % 2);
    SyncOp {
        op_id: format!("op_{n}"),
        hlc: Hlc(format!("{n:013}:00000:{device_id}")),
        device_id,
        entity_type: "special_day".into(),
        entity_id: id.into(),
        patch,
        created_at: DateTime::from_timestamp_millis(n).unwrap(),
        server_seq: Some(n),
    }
}

#[test]
fn t1_upgrade_v11_preserves_rows_and_is_idempotent() {
    let c = fixtures::v10();
    migration::v11(&c);
    assert_eq!(migration::version(&c), 11);
    let old = migration::old_rows(&c);
    dashboard_storage::migrate(&c).unwrap();
    assert_eq!(migration::version(&c), 18);
    assert!(list(&c).unwrap().is_empty());
    assert_eq!(migration::old_rows(&c), old);
    let before = c.total_changes();
    dashboard_storage::migrate(&c).unwrap();
    assert_eq!(c.total_changes(), before);
    assert_eq!(migration::old_rows(&c), old);
}

#[test]
fn t2_defaults_validation_and_reminder_order() {
    let c = db();
    for (kind, repeat) in [
        ("birthday", SpecialDayRepeat::Yearly),
        ("anniversary", SpecialDayRepeat::Yearly),
        ("countdown", SpecialDayRepeat::None),
    ] {
        let d = add(&c, kind, "  新年 ", "2099-01-01");
        assert!(d.id.starts_with("spd_"));
        assert_eq!((&*d.name, &*d.color, d.repeat), ("新年", "#C08424", repeat));
        assert!(d.notes.is_empty() && d.reminders.is_empty() && d.home_rank.is_none());
        assert_eq!(show(&c, &d.id[4..]).unwrap().special_day, d);
    }
    let input = |extra: Value| {
        let mut v = json!({"kind":"birthday","name":"生日","day":DAY});
        v.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        serde_json::from_value::<CreateSpecialDayInput>(v)
    };
    let r = |n, t: &str| json!({"days_before":n, "time":t});
    let a = r(0, "00:00");
    let b = r(30, "23:59");
    let d = r(30, "09:00");
    let good = input(json!({"name":"字".repeat(50),"notes":"文".repeat(2000),"color":"#aAbBcC","repeat":"none","reminders":[a,b,d]})).unwrap();
    let item = create(&c, &good, CLI).unwrap();
    assert_eq!(item.color, "#AABBCC");
    assert_eq!(item.repeat, SpecialDayRepeat::None);
    assert_eq!(json!(item.reminders), json!([d, b, a]));
    for bad in [
        json!({"name":"  "}),
        json!({"name":"字".repeat(51)}),
        json!({"notes":"文".repeat(2001)}),
        json!({"color":"aabbcc"}),
        json!({"color":"#fff"}),
        json!({"color":"#00000G"}),
        json!({"day":"2026-02-29"}),
        json!({"day":"2026-2-01"}),
        json!({"day":"0000-01-01"}),
        json!({"reminders":[a,a]}),
        json!({"reminders":[r(-1,"09:00")]}),
        json!({"reminders":[r(31,"09:00")]}),
        json!({"reminders":[r(1,"9:00")]}),
        json!({"reminders":[r(1,"24:00")]}),
        json!({"reminders":[r(1,"23:60")]}),
        json!({"reminders":[a,b,d,r(1,"09:00"),r(2,"09:00"),r(3,"09:00")]}),
    ] {
        assert!(
            create(&c, &input(bad.clone()).unwrap(), CLI).is_err(),
            "{bad}"
        );
    }
    for bad in [
        json!({"unknown":1}),
        json!({"repeat":"daily"}),
        json!({"reminders":[{"daysBefore":1,"time":"09:00"}]}),
    ] {
        assert!(input(bad.clone()).is_err());
        assert!(serde_json::from_value::<EditSpecialDay>(bad).is_err());
    }
    assert!(serde_json::from_value::<EditSpecialDay>(json!({"kind":"countdown"})).is_err());
    assert_eq!(ops(&c).len(), 4);
}

fn view(d: &SpecialDay, today: &str, time: &str) -> SpecialDayView {
    special_day::project(
        vec![d.clone()],
        today,
        NaiveTime::parse_from_str(time, "%H:%M").unwrap(),
    )
    .unwrap()
    .remove(0)
}

#[test]
fn t3_next_occurrence_leap_year_and_bounds() {
    let c = db();
    let b = add(&c, "birthday", "闰日", "2024-02-29");
    for (today, next) in [
        ("2020-01-01", "2024-02-29"),
        ("2024-02-29", "2024-02-29"),
        ("2025-02-28", "2025-02-28"),
        ("2025-03-01", "2026-02-28"),
        ("2027-12-31", "2028-02-29"),
        ("2028-02-28", "2028-02-29"),
    ] {
        let v = view(&b, today, "12:00");
        assert_eq!(v.occurrence.day, next);
        assert_eq!(
            v.occurrence.days_until,
            logical_day::days_between(today, next).unwrap()
        );
        assert!(!v.is_past);
    }
    let past = view(&add(&c, "countdown", "目标", DAY), "2024-01-02", "00:00");
    assert!(past.is_past);
    assert_eq!(past.occurrence.day, DAY);
    assert_eq!(past.occurrence.days_until, -1);
}

#[test]
fn t4_years_and_elapsed_days() {
    let c = db();
    for kind in ["birthday", "anniversary", "countdown"] {
        let d = add(&c, kind, "新年", DAY);
        let years = |n| (kind != "countdown").then_some(n);
        for (today, y, elapsed) in [
            ("2023-12-31", 0, None),
            (DAY, 0, Some(0)),
            ("2024-12-31", 1, Some(365)),
            ("2025-01-01", 1, Some(366)),
        ] {
            let v = view(&d, today, "09:00");
            assert_eq!((v.occurrence.years, v.elapsed_days), (years(y), elapsed));
        }
    }
}

#[test]
fn t5_next_reminder_strictly_after_now() {
    let c = db();
    let mut d = add(&c, "anniversary", "新年", DAY);
    assert_eq!(view(&d, DAY, "08:00").next_remind_at, None);
    d.reminders = serde_json::from_value(
        json!([{"days_before":1,"time":"08:00"},{"days_before":0,"time":"09:00"}]),
    )
    .unwrap();
    for (today, now, want) in [
        ("2023-12-30", "15:00", "2023-12-31T08:00"),
        (DAY, "08:59", "2024-01-01T09:00"),
        (DAY, "09:00", "2024-12-31T08:00"),
        (DAY, "18:00", "2024-12-31T08:00"),
    ] {
        assert_eq!(view(&d, today, now).next_remind_at.as_deref(), Some(want));
    }
    d.day = "2024-03-01".into();
    assert_eq!(
        view(&d, "2024-02-28", "12:00").next_remind_at.as_deref(),
        Some("2024-02-29T08:00")
    );
    d.repeat = SpecialDayRepeat::None;
    assert_eq!(view(&d, "2024-03-02", "00:00").next_remind_at, None);
}

#[test]
fn t6_agenda_matches_calendar_without_counts() {
    let c = db();
    let a = add(&c, "birthday", "甲", DAY);
    let b = add(&c, "countdown", "乙", DAY);
    add(&c, "anniversary", "丙", "2023-12-31");
    reorder(&c, &[b.id, a.id], CLI).unwrap();
    assert!(occurring_on(&c, "2023-01-01").unwrap().is_empty());
    let start = occurring_on(&c, DAY).unwrap();
    assert_eq!(names(&start), ["乙", "甲"]);
    assert_eq!(start[1].occurrence.years, Some(0));
    for year in [2025, 2099] {
        let day = format!("{year}-01-01");
        let days = occurring_on(&c, &day).unwrap();
        assert_eq!(names(&days), ["甲"]);
        assert_eq!(
            days[0].occurrence.days_until,
            logical_day::days_between(&local_today(), &day).unwrap()
        );
        assert_eq!(days[0].occurrence.years, Some(year - 2024));
    }
    let range = todo_service::calendar(&c, "2023-12-31", "2024-01-02").unwrap();
    assert_eq!(names(&range[0].special_days), ["丙"]);
    assert_eq!(range[1].special_days, start);
    for agenda in range {
        assert_eq!(
            json!(agenda),
            json!(todo_service::day_agenda(&c, &agenda.day).unwrap())
        );
        assert_eq!((agenda.done_count, agenda.total_count), (0, 0));
    }
    assert!(todo_service::month_summary(&c, "2024-01")
        .unwrap()
        .iter()
        .all(|x| x.planned_count + x.done_count + x.open_count + x.carried_count == 0));
}

fn sample(c: &Connection) -> Vec<String> {
    ["甲", "乙", "丙", "丁", "戊", "己"]
        .map(|name| add(c, "birthday", name, DAY).id)
        .to_vec()
}

#[test]
fn t7_reorder_full_partial_and_atomic() {
    let c = db();
    let mut ids = sample(&c);
    assert_eq!(
        names(&list(&c).unwrap()),
        ["甲", "乙", "丙", "丁", "戊", "己"]
    );
    ids.swap(1, 2);
    assert_eq!(
        names(&reorder(&c, &ids, CLI).unwrap()),
        ["甲", "丙", "乙", "丁", "戊", "己"]
    );
    // 第一次手动排序固定全部位置，再排一次不产生变更。
    assert_eq!(ops(&c).len(), 12);
    reorder(&c, &ids, CLI).unwrap();
    assert_eq!(ops(&c).len(), 12);
    assert_eq!(
        names(&reorder(&c, &[ids[3][4..].into()], CLI).unwrap()),
        ["丁", "甲", "丙", "乙", "戊", "己"]
    );
    set_deleted(&c, &ids[5..], true, CLI).unwrap();
    let before = list(&c).unwrap();
    for bad in [ids[5].clone(), "missing".into(), ids[2][4..].into()] {
        assert!(reorder(&c, &[ids[2].clone(), bad], CLI).is_err());
        assert_eq!(list(&c).unwrap(), before);
    }
    reorder(&c, &ids[..5], CLI).unwrap();
    add(&c, "birthday", "庚", DAY);
    assert_eq!(
        names(&list(&c).unwrap()),
        ["甲", "丙", "乙", "丁", "戊", "庚"]
    );
}

#[test]
fn t7_nearness_until_manually_sorted() {
    let c = db();
    let day = |n| logical_day::add_days(&local_today(), n).unwrap();
    let past = add(&c, "countdown", "过期", &day(-1));
    let far = add(&c, "countdown", "远", &day(20));
    add(&c, "countdown", "近", &day(2));
    assert_eq!(names(&list(&c).unwrap()), ["近", "远", "过期"]);
    add(&c, "countdown", "今天", &day(0));
    assert_eq!(names(&home(&c).unwrap()), ["今天", "近", "远"]);

    // 只列一个也算手动排过，其余固定在当时显示的次序。
    let want = ["远", "今天", "近", "过期"];
    assert_eq!(names(&reorder(&c, &[far.id], CLI).unwrap()), want);
    add(&c, "countdown", "明天", &day(1));
    assert_eq!(
        names(&list(&c).unwrap()),
        ["远", "今天", "近", "过期", "明天"]
    );
    set_deleted(&c, &[past.id], true, CLI).unwrap();
    assert_eq!(names(&home(&c).unwrap()), ["远", "今天", "近"]);
}

#[test]
fn t8_home_selection_fallback_and_merged_limit() {
    let c = db();
    let past = add(&c, "countdown", "过期", "2000-01-01");
    let ids = sample(&c);
    assert_eq!(names(&home(&c).unwrap()), ["甲", "乙", "丙"]);
    let selected = [ids[4].clone(), past.id];
    assert_eq!(
        names(&set_home(&c, &selected, CLI).unwrap()),
        ["戊", "过期"]
    );
    assert_eq!(show(&c, &selected[1]).unwrap().home_position, Some(2));
    assert_eq!(show(&c, &ids[0]).unwrap().home_position, None);
    for bad in [
        &ids[..],
        &[ids[0].clone(), ids[0][4..].into()],
        &[ids[0].clone(), "missing".into()],
    ] {
        assert!(set_home(&c, bad, CLI).is_err());
        assert_eq!(names(&home(&c).unwrap()), ["戊", "过期"]);
    }
    set_deleted(&c, &selected[..1], true, CLI).unwrap();
    assert_eq!(names(&home(&c).unwrap()), ["过期"]);
    set_deleted(&c, &selected[1..], true, CLI).unwrap();
    assert_eq!(names(&home(&c).unwrap()), ["甲", "乙", "丙"]);
    set_deleted(&c, &selected, false, CLI).unwrap();
    assert_eq!(names(&home(&c).unwrap()), ["戊", "过期"]);
    assert_eq!(names(&set_home(&c, &[], CLI).unwrap()), ["甲", "乙", "丙"]);
    let peer = db();
    apply_remote_ops(&peer, &ops(&c)).unwrap();
    set_home(&c, &ids[..3], CLI).unwrap();
    set_home(&peer, &ids[3..], CLI).unwrap();
    apply_remote_ops(&c, &ops(&peer)).unwrap();
    let mut expected = ids.clone();
    expected.sort_by_key(|id| (ids.iter().position(|s| s == id).unwrap() % 3, id.clone()));
    let cards = home(&c).unwrap();
    assert_eq!(
        cards
            .iter()
            .map(|v| v.special_day.id.clone())
            .collect::<Vec<_>>(),
        expected[..5]
    );
    assert_eq!(show(&c, &expected[5]).unwrap().home_position, None);
}

#[test]
fn t9_bulk_delete_restore_atomic_and_idempotent() {
    let c = db();
    let ids = sample(&c);
    let selection = &ids[1..4];
    set_home(&c, selection, CLI).unwrap();
    let before = list(&c).unwrap();
    let bad = [ids[1].clone(), "missing".into()];
    assert!(set_deleted(&c, &bad, true, CLI).is_err());
    assert_eq!(list(&c).unwrap(), before);
    let deleted = set_deleted(&c, selection, true, CLI).unwrap();
    assert_eq!(deleted.len(), 3);
    assert!(deleted.iter().all(|v| v.deleted_at.is_some()));
    assert!(matches!(show(&c, &ids[1]), Err(CoreError::NotFound(_))));
    let n = ops(&c).len();
    assert_eq!(set_deleted(&c, selection, true, CLI).unwrap(), deleted);
    assert!(set_deleted(&c, &bad, false, CLI).is_err());
    assert_eq!(ops(&c).len(), n);
    set_deleted(&c, selection, false, CLI).unwrap();
    set_deleted(&c, selection, false, CLI).unwrap();
    assert_eq!(ops(&c).len(), n + 3);
    assert_eq!(names(&list(&c).unwrap()), names(&before));
    assert_eq!(names(&home(&c).unwrap()), ["乙", "丙", "丁"]);
}

#[test]
fn t10_minimal_patches_audit_and_snapshot() {
    let c = db();
    fixtures::observe_snapshots(&c);
    let a = add(&c, "birthday", "甲", DAY);
    let b = add(&c, "birthday", "乙", DAY);
    let ids = [b.id, a.id];
    let edit_a = |v| edit(&c, &ids[1][4..], &serde_json::from_value(v).unwrap(), CLI);
    let r = json!({"days_before":1,"time":"09:00"});
    let s = json!({"days_before":0,"time":"09:00"});
    edit_a(json!({"name":" 甲 ","notes":"备注","color":"#c08424","reminders":[s,r]})).unwrap();
    assert_eq!(ops(&c)[2].patch, json!({"notes":"备注","reminders":[r,s]}));
    reorder(&c, &ids, CLI).unwrap();
    set_home(&c, &ids, CLI).unwrap();
    set_deleted(&c, &ids, true, CLI).unwrap();
    set_deleted(&c, &ids, false, CLI).unwrap();
    let changes = c.total_changes();
    set_home(&c, &ids, CLI).unwrap();
    edit_a(json!({"name":" 甲 ","notes":"备注","color":"#c08424","reminders":[s,r]})).unwrap();
    assert!(edit_a(json!({"name":"新名","color":"bad"})).is_err());
    assert_eq!(c.total_changes(), changes);
    assert_eq!(fixtures::refreshes(&c), 7);
    let logs = list_activity(&c, 100, None).unwrap();
    let changes = ops(&c);
    assert_eq!(logs.len(), 11);
    assert_eq!(changes.len(), 11);
    for o in changes {
        assert_eq!(o.entity_type, "special_day");
        assert!(logs
            .iter()
            .any(|l| l.object_id.as_ref() == Some(&o.entity_id) && l.detail["op_id"] == o.op_id));
    }
}

#[test]
fn t11_replay_converges_and_skips_only_invalid_fields() {
    let id = "spd_one";
    let changes = [
        op(
            1,
            id,
            json!({"kind":"birthday","name":"甲","day":DAY,"repeat":"yearly","color":"#111111","home_rank":null,"sort_order":1,"notes":"","reminders":[],"deleted":false}),
        ),
        op(
            2,
            id,
            json!({"notes":"乙","reminders":[{"days_before":1,"time":"10:00"}],"home_rank":1}),
        ),
        op(
            3,
            id,
            json!({"color":"#aabbcc","reminders":[{"days_before":0,"time":"12:00"}],"deleted":true}),
        ),
        op(
            4,
            id,
            json!({"name":"丙","day":"2025-02-29","notes":"字".repeat(2001),"color":"bad","repeat":"daily","kind":"bad","reminders":[[0,"10:00"]],"sort_order":"bad","home_rank":1.2,"deleted":false,"extra":1}),
        ),
    ];
    let forward = db();
    let reverse = db();
    apply_remote_ops(&forward, &changes).unwrap();
    for change in changes.iter().rev() {
        apply_remote_ops(&reverse, std::slice::from_ref(change)).unwrap();
    }
    assert_eq!(apply_remote_ops(&reverse, &changes).unwrap(), 0);
    assert_eq!(list(&forward).unwrap(), list(&reverse).unwrap());
    let clocks = sync_repo::clocks(&reverse, id).unwrap();
    assert_eq!(clocks, sync_repo::clocks(&forward, id).unwrap());
    assert_eq!(clocks.len(), 10);
    assert_eq!(clocks["day"], changes[0].hlc);
    assert_eq!(clocks["reminders"], changes[2].hlc);
    let d = show(&reverse, "one").unwrap().special_day;
    assert_eq!(
        (&*d.name, &*d.notes, &*d.color, &*d.day),
        ("丙", "乙", "#AABBCC", DAY)
    );
    assert_eq!(json!(d.reminders), changes[2].patch["reminders"]);
}

#[test]
fn t11_incomplete_rows_are_hidden_and_suffix_must_be_unique() {
    let c = db();
    let a = "spd_a_xyz";
    let b = "spd_b_xyz";
    apply_remote_ops(
        &c,
        &[
            op(2, a, json!({"name":"甲","day":"2023-02-29","home_rank":1})),
            op(3, b, json!({"day":DAY})),
        ],
    )
    .unwrap();
    assert!(list(&c).unwrap().is_empty() && home(&c).unwrap().is_empty());
    assert!(occurring_on(&c, DAY).unwrap().is_empty());
    assert!(todo_service::day_agenda(&c, DAY)
        .unwrap()
        .special_days
        .is_empty());
    for id in [a, b] {
        assert!(matches!(show(&c, id), Err(CoreError::NotFound(_))));
        assert!(set_deleted(&c, &[id.into()], true, CLI).is_err());
    }
    apply_remote_ops(&c, &[op(1, a, json!({"name":"旧名","day":DAY}))]).unwrap();
    assert_eq!(show(&c, "xyz").unwrap().special_day.name, "甲");
    apply_remote_ops(&c, &[op(4, b, json!({"name":"乙"}))]).unwrap();
    assert!(matches!(show(&c, "xyz"), Err(CoreError::Validation(_))));
}

#[test]
fn t11_two_offline_edits_preserve_distinct_fields() {
    let a = db();
    let b = db();
    let d = add(&a, "birthday", "原名", DAY);
    apply_remote_ops(&b, &ops(&a)).unwrap();
    let rename = EditSpecialDay {
        name: Some("新名".into()),
        ..Default::default()
    };
    let note = EditSpecialDay {
        notes: Some("新备注".into()),
        ..Default::default()
    };
    edit(&a, &d.id, &rename, CLI).unwrap();
    edit(&b, &d.id, &note, CLI).unwrap();
    apply_remote_ops(&a, &ops(&b)).unwrap();
    apply_remote_ops(&b, &ops(&a)).unwrap();
    assert_eq!(list(&a).unwrap(), list(&b).unwrap());
    let merged = show(&a, &d.id).unwrap().special_day;
    assert_eq!(
        (merged.name.as_str(), merged.notes.as_str()),
        ("新名", "新备注")
    );
}
