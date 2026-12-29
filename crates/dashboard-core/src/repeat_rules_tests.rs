use super::*;
use chrono::{Datelike, Days};
use dashboard_domain::RepeatSpec;

fn spec(repeat: TodoRepeat, interval: u8, days: &[u8]) -> RepeatSpec {
    RepeatSpec {
        repeat,
        interval,
        weekdays: days.to_vec(),
    }
}

fn custom(r: RepeatSpec, start: &str) -> Rule {
    Rule::new(r, &Schedule::on(start), false).unwrap().unwrap()
}

#[test]
fn b1_b2_intervals_and_calendar_limits() {
    for (kind, second, last) in [
        (Daily, "2024-02-02", "2024-05-09"),
        (Weekly, "2024-02-14", "2025-12-24"),
        (Monthly, "2024-03-31", "2032-04-30"),
        (Yearly, "2026-01-31", "2123-01-31"),
    ] {
        for (n, want) in [(2, second), (99, last)] {
            let r = custom(spec(kind, n, &[]), "2024-01-31");
            assert_eq!(r.nth(1), Some(date(want)));
            for i in 0..10 {
                let d = r.nth(i).unwrap();
                assert_eq!(r.due(d), d);
                assert_eq!(r.due(r.nth(i + 1).unwrap().pred_opt().unwrap()), d);
                assert_eq!(r.after(d), r.nth(i + 1));
            }
            assert!(r.nth(u32::MAX).is_none());
        }
    }
    for (n, first, second) in [
        (1, "2023-02-28", "2023-03-31"),
        (2, "2023-03-31", "2023-05-31"),
        (3, "2023-04-30", "2023-07-31"),
    ] {
        let r = custom(spec(Monthly, n, &[]), "2023-01-31");
        assert_eq!(
            [r.nth(1), r.nth(2)],
            [Some(date(first)), Some(date(second))]
        );
    }
    for n in [1, 4] {
        assert_eq!(
            custom(spec(Yearly, n, &[]), "2024-02-29").nth(4 / u32::from(n)),
            Some(date("2028-02-29"))
        );
    }
}

#[test]
fn b3_b4_week_boundaries() {
    let sunday = "2026-12-27";
    let w = custom(spec(Weekly, 2, &[3, 7]), sunday);
    for (i, d) in [
        sunday,
        "2027-01-06",
        "2027-01-10",
        "2027-01-20",
        "2027-01-24",
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(w.nth(i as u32), Some(date(d)));
    }
    assert!(w.nth(u32::MAX).is_none());
    for (n, next) in [(1, "2026-12-30"), (2, "2027-01-06")] {
        let r = custom(spec(Weekly, n, &[3, 7]), "2026-12-23");
        assert_eq!(r.nth(1), Some(date(sunday)));
        assert_eq!(r.nth(2), Some(date(next)));
    }
    let work = custom(spec(Weekly, 1, &[1, 2, 3, 4, 5]), "2026-12-25");
    assert_eq!(work.nth(1), Some(date(TODAY)));
    assert!(!work.contains(date(sunday)));
}

#[test]
fn b5_two_years_day_by_day() {
    for start in ["2026-12-23", "2026-12-27", "2026-12-28"].map(date) {
        for interval in [1, 2, 3, 5, 99] {
            for mask in 1..128u8 {
                let days: Vec<u8> = (1..=7).filter(|d| mask & (1 << (d - 1)) != 0).collect();
                let r = custom(spec(Weekly, interval, &days), &start.to_string());
                let mut last = start;
                let mut n = 0;
                for i in 0..731 {
                    let d = start + Days::new(i);
                    let week = (i + u64::from(start.weekday().num_days_from_monday())) / 7;
                    let selected = days.contains(&(d.weekday().number_from_monday() as u8))
                        || d.weekday() == start.weekday();
                    if week.is_multiple_of(u64::from(interval)) && selected {
                        assert_eq!(r.nth(n), Some(d));
                        n += 1;
                        last = d;
                    }
                    assert_eq!(r.due(d), last, "{start} {d} {days:?} {interval}");
                }
            }
        }
    }
}

#[test]
fn b6_b7_normalize_and_shortest_gap() {
    let s: Schedule = serde_json::from_value(
        json!({"start":{"day":TODAY,"time":"10:00"},"end":{"day":"2026-12-29","time":"11:00"}}),
    )
    .unwrap();
    let (rule, moved) = repeat::normalize(spec(Weekly, 2, &[3, 3]), s, false).unwrap();
    assert!(rule.weekdays.is_empty());
    assert_eq!(
        json!(moved)["start"],
        json!({"day":"2026-12-30","time":"10:00","period":null})
    );
    assert_eq!(
        json!(moved)["end"],
        json!({"day":"2026-12-31","time":"11:00"})
    );
    let (_, only_end) = repeat::normalize(
        spec(Weekly, 1, &[1, 2, 3, 4, 5]),
        serde_json::from_value(json!({"end":{"day":"2026-12-27"}})).unwrap(),
        false,
    )
    .unwrap();
    assert_eq!(json!(only_end)["end"]["day"], TODAY);
    assert!(repeat::normalize(spec(Weekly, 1, &[1]), Schedule::on("9999-12-31"), false).is_err());
    for (rule, max) in [
        (spec(Daily, 2, &[]), 2),
        (spec(Weekly, 1, &[1, 2, 3, 4, 5]), 1),
        (spec(Weekly, 1, &[3, 7]), 3),
        (spec(Weekly, 2, &[]), 14),
        (spec(Weekly, 2, &[3, 7]), 4),
        (spec(Monthly, 3, &[]), 84),
        (spec(Yearly, 2, &[]), 730),
    ] {
        let a = "2026-12-30";
        let check = |n| Rule::new(rule.clone(), &span(a, &add_days(a, n).unwrap()), false);
        assert!(check(max - 1).is_ok());
        assert!(check(max).is_err());
    }
}

#[test]
fn b8_rule_text() {
    for (kind, n, days, text) in [
        (TodoRepeat::None, 1, &[][..], "不重复"),
        (Daily, 1, &[], "每天"),
        (Weekly, 1, &[], "每周"),
        (Monthly, 1, &[], "每月"),
        (Yearly, 1, &[], "每年"),
        (Daily, 2, &[], "每 2 天"),
        (Weekly, 2, &[], "每 2 周"),
        (Monthly, 2, &[], "每 2 个月"),
        (Yearly, 2, &[], "每 2 年"),
        (Weekly, 1, &[1, 2, 3, 4, 5], "工作日"),
        (Weekly, 1, &[3, 7], "每周 · 周三、周日"),
        (Weekly, 2, &[3, 7], "每 2 周 · 周三、周日"),
        (Weekly, 2, &[1, 2, 3, 4, 5], "每 2 周 · 周一至周五"),
    ] {
        assert_eq!(repeat::text(&spec(kind, n, days)), text);
    }
}

fn weekly_input(start: &str, n: u8, days: &[u8]) -> CreateTodoInput {
    CreateTodoInput {
        repeat_interval: n,
        repeat_weekdays: days.to_vec(),
        ..input(start, Weekly)
    }
}

#[test]
fn c1_c2_c3_overdue_and_early_completion() {
    let _date = context_service::fixed_day("2026-12-23");
    for (draft, today, count, next) in [
        (
            weekly_input("2026-12-23", 2, &[]),
            "2027-01-05",
            13,
            "2027-01-06",
        ),
        (
            weekly_input("2026-12-25", 1, &[1, 2, 3, 4, 5]),
            "2026-12-26",
            1,
            TODAY,
        ),
    ] {
        let c = db();
        create(&c, &draft, USER).unwrap();
        assert_eq!(
            agenda_on(&c, today, today).unwrap().carried[0].overdue_days,
            count
        );
        let a = agenda_on(&c, next, next).unwrap();
        assert!(a.carried.is_empty());
        assert_eq!(state(&a.planned[0]), "current");
    }
    let c = db();
    let id = create(&c, &weekly_input("2026-12-23", 2, &[3, 7]), USER)
        .unwrap()
        .id;
    for (d, next) in [("2026-12-23", "2026-12-27"), ("2026-12-27", "2027-01-06")] {
        assert_eq!(
            set_done(&c, &id, true, Some(d), USER)
                .unwrap()
                .next_day
                .as_deref(),
            Some(next)
        );
    }
}

#[test]
fn d1_d2_create_batch_and_replace() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let all = create_batch(
        &c,
        &[
            weekly_input("2026-12-27", 1, &[1, 2, 3, 4, 5]),
            weekly_input(TODAY, 2, &[7, 3, 3]),
            input(TODAY, TodoRepeat::None),
        ],
        USER,
    )
    .unwrap();
    assert_eq!(all[0].schedule, Schedule::on(TODAY));
    assert_eq!(all[1].repeat_weekdays, [3, 7]);
    assert_eq!(all[1].schedule, Schedule::on("2026-12-30"));
    let mut old = json!(all[2]);
    for key in ["repeat_interval", "repeat_weekdays"] {
        old.as_object_mut().unwrap().remove(key);
    }
    assert_eq!(
        serde_json::from_value::<dashboard_domain::Todo>(old).unwrap(),
        all[2]
    );
    for args in [
        json!({"repeat":"weekly","repeat_interval":0}),
        json!({"repeat":"monthly","repeat_interval":100}),
        json!({"repeat":"none","repeat_interval":2}),
        json!({"repeat":"daily","repeat_weekdays":[2]}),
        json!({"repeat":"none","repeat_weekdays":[2]}),
        json!({"repeat":"weekly","repeat_weekdays":[0]}),
        json!({"repeat":"weekly","repeat_weekdays":[8]}),
    ] {
        let mut value = args.clone();
        value["title"] = json!("无效");
        value["schedule"] = json!(Schedule::on(TODAY));
        assert!(create(&c, &serde_json::from_value(value).unwrap(), USER).is_err());
        assert!(edit(
            &c,
            &all[1].id,
            &serde_json::from_value(args).unwrap(),
            None,
            USER
        )
        .is_err());
    }
    let patch = |i: usize, v| {
        edit(
            &c,
            &all[i].id,
            &serde_json::from_value(v).unwrap(),
            None,
            USER,
        )
    };
    assert!(patch(2, json!({"repeat_interval":1})).is_err());
    assert!(patch(2, json!({"repeat_weekdays":[]})).is_err());
    assert_eq!(
        patch(1, json!({"repeat_interval":3}))
            .unwrap()
            .repeat_weekdays,
        [3, 7]
    );
    assert_eq!(
        patch(1, json!({"repeat_weekdays":[1,5]}))
            .unwrap()
            .repeat_interval,
        3
    );
    let replaced = patch(1, json!({"repeat":"weekly"})).unwrap();
    assert_eq!(replaced.repeat_interval, 1);
    assert!(replaced.repeat_weekdays.is_empty());
}

#[test]
fn d3_d4_edit_second_weekday_and_move() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let id = create(&c, &weekly_input("2026-12-30", 2, &[3, 7]), USER)
        .unwrap()
        .id;
    set_done(&c, &id, true, None, USER).unwrap();
    let kid = child(&c, &id, Some("2027-01-02"));
    let count = report(&c).done_count;
    let patch = |v| edit(&c, &id, &serde_json::from_value(v).unwrap(), None, USER).unwrap();
    patch(
        json!({"schedule":{"start":{"day":"2027-01-03","time":"10:00"}},"repeat":"weekly","repeat_interval":2,"repeat_weekdays":[7,3]}),
    );
    assert_eq!(json!(raw(&c, &id).schedule)["start"]["day"], "2026-12-30");
    patch(json!({"repeat_interval":3}));
    assert_eq!(json!(raw(&c, &id).schedule)["start"]["day"], "2027-01-03");
    patch(json!({"repeat_weekdays":[1,3]}));
    assert_eq!(json!(raw(&c, &id).schedule)["start"]["day"], "2027-01-04");
    move_todo(&c, &id, Some("2027-01-05"), USER).unwrap();
    assert_eq!(json!(raw(&c, &id).schedule)["start"]["day"], "2027-01-06");
    assert_eq!(raw(&c, &kid).schedule, Schedule::on("2027-01-05"));
    assert_eq!(report(&c).done_count, count);
}

#[test]
fn a2_a3_e2_upgrade_matches_out_of_order_replay() {
    let object = json!({"repeat":"weekly","interval":2,"weekdays":[3,7]});
    for stamp in [1, 5] {
        let old = db();
        let base = op(
            stamp,
            json!({"title":"例会","schedule":Schedule::on(TODAY),"repeat":"daily"}),
        );
        apply_remote_ops(&old, std::slice::from_ref(&base)).unwrap();
        migration::as_v17(&old);
        let mut ops = vec![
            base,
            op(4, json!({"repeat":object})),
            op(
                2,
                json!({"repeat":{"repeat":"monthly","interval":3,"weekdays":[]}}),
            ),
        ];
        for (i, bad) in [
            json!({"repeat":"daily","interval":2,"weekdays":[1]}),
            json!({"repeat":"none","interval":1,"weekdays":[]}),
            json!({"repeat":"weekly","interval":2,"weekdays":[],"extra":true}),
            json!({"repeat":"weekly","interval":2}),
            json!({"repeat":"weekly","weekdays":[1]}),
            json!({"interval":2,"weekdays":[]}),
            json!({"repeat":"weekly","interval":2,"weekdays":[7,3]}),
            json!({"repeat":"weekly","interval":2,"weekdays":[3,3]}),
            json!({"repeat":"weekly","interval":2,"weekdays":[0,7]}),
            json!({"repeat":"weekly","interval":2,"weekdays":[8]}),
            json!({"repeat":"weekly","interval":0,"weekdays":[]}),
            json!({"repeat":"weekly","interval":100,"weekdays":[]}),
            json!({"repeat":"weekly","interval":2.5,"weekdays":[]}),
            json!({"repeat":"weekly","interval":"2","weekdays":[]}),
            json!({"repeat":"weekly","interval":2,"weekdays":null}),
            json!(["weekly", 2, [3, 7]]),
        ]
        .into_iter()
        .enumerate()
        {
            ops.push(op(10 + i, json!({"repeat":bad})));
        }
        for o in &ops[1..] {
            sync_repo::append(&old, o, "remote").unwrap();
        }
        let log = sync_repo::list(&old).unwrap();
        migrate(&old).unwrap();
        assert_eq!(sync_repo::list(&old).unwrap(), log);
        assert_eq!(
            sync_repo::clocks(&old, ID).unwrap()["repeat"],
            ops[usize::from(stamp == 1)].hlc
        );
        let t = raw(&old, ID);
        if stamp == 1 {
            assert_eq!(t.repeat_weekdays, [3, 7]);
            assert_eq!(t.repeat_interval, 2);
            let r = Rule::of(&t).unwrap();
            assert_eq!(r.nth(1), Some(date("2026-12-30")));
            assert!(r.contains(date("2027-01-11")));
        } else {
            assert_eq!(t.repeat, Daily);
            assert_eq!(t.repeat_interval, 1);
            assert!(t.repeat_weekdays.is_empty());
        }
        for _ in 0..2 {
            let c = db();
            apply_remote_ops(&c, &ops).unwrap();
            assert_eq!(raw(&c, ID), t);
            assert_eq!(
                sync_repo::clocks(&old, ID).unwrap(),
                sync_repo::clocks(&c, ID).unwrap()
            );
            apply_remote_ops(&c,&[op(100,json!({"title":"新名","repeat":{"repeat":"weekly","interval":-1,"weekdays":[]}}))]).unwrap();
            assert_eq!(raw(&c, ID).title, "新名");
            assert_eq!(
                sync_repo::clocks(&old, ID).unwrap()["repeat"],
                sync_repo::clocks(&c, ID).unwrap()["repeat"]
            );
            ops.reverse();
        }
    }
}

#[test]
fn e1_single_field_and_invalid_span_fallback() {
    let _date = context_service::fixed_day(TODAY);
    let c = db();
    let t = create(&c, &weekly_input(TODAY, 2, &[1, 3]), USER).unwrap();
    set_rule(&c, &t.id, Weekly);
    let log = sync_repo::list(&c).unwrap();
    assert_eq!(
        log[0].patch["repeat"],
        json!({"repeat":"weekly","interval":2,"weekdays":[1,3]})
    );
    assert_eq!(log[1].patch["repeat"], "weekly");
    for op in log {
        assert!(
            op.patch.get("repeat_interval").is_none() && op.patch.get("repeat_weekdays").is_none()
        );
    }
    change(
        &c,
        ID,
        json!({"title":"被合并","schedule":span(TODAY,"2026-12-29"),"repeat":{"repeat":"weekly","interval":2,"weekdays":[1,2]}}),
    );
    let view = get_todo(&c, ID).unwrap();
    assert_eq!(view.repeat, TodoRepeat::None);
    assert_eq!(view.repeat_interval, 1);
    assert!(view.repeat_weekdays.is_empty());
    assert_eq!(raw(&c, ID).repeat_weekdays, [1, 2]);
}

#[test]
fn b6_union_keeps_anchor_on_clock_only_edit() {
    let _date = context_service::fixed_day("2027-01-11");
    let c = db();
    change(
        &c,
        ID,
        json!({"title":"合并","schedule":Schedule::on(TODAY),"repeat":{"repeat":"weekly","interval":2,"weekdays":[3,7]}}),
    );
    let t = get_todo(&c, ID).unwrap();
    assert_eq!(t.repeat_weekdays, [1, 3, 7]);
    let mut submitted = t.schedule;
    submitted.start.as_mut().unwrap().time = Some("11:00".into());
    let patch = EditTodo {
        schedule: Some(Some(submitted.clone())),
        ..Default::default()
    };
    let result = edit(&c, ID, &patch, None, USER).unwrap();
    assert_eq!(result.schedule, submitted);
    let saved = raw(&c, ID);
    assert_eq!(saved.repeat_weekdays, [3, 7]);
    assert_eq!(schedule::dates(&saved.schedule).unwrap().0, TODAY);
}
