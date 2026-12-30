use super::*;
use crate::{connectors, special_day_service as service, system_sync::days::classify};
use dashboard_domain::Actor;
use dashboard_storage::special_day_repo as repo;
use serde_json::{from_value, json, Value};

#[test]
fn t21_last_occurrence_including_today_and_leap_years() {
    for (start, expected) in [
        ("2000-12-12", "2026-12-12"),
        ("2000-12-30", "2026-12-30"),
        ("2000-12-31", "2025-12-31"),
        ("2000-02-29", "2026-02-28"),
        ("2030-01-01", "2030-01-01"),
    ] {
        let mut c = birthday();
        c.time = Time::Special {
            kind: SpecialDayKind::Birthday,
            day: date(start),
        };
        c.repeat = Some(series(start, TodoRepeat::Yearly, 1, &[]));
        let next = next_start(&c, date("2026-12-30"), &[]).unwrap();
        assert_eq!(next.time.start(), Some(date(expected)));
        write(&next);
    }
}
fn select(a: &Local, p: &Phone) {
    connectors::set(
        &a.db,
        Some(p),
        "system_calendar",
        from_value(json!({"show":true,"calendars":["5"]})).unwrap(),
    )
    .unwrap();
}
fn special(name: &str, day: &str) -> SystemEntry {
    let mut c = birthday();
    c.time = Time::Special {
        kind: SpecialDayKind::Anniversary,
        day: date(day),
    };
    c.repeat = Some(series(day, TodoRepeat::Yearly, 1, &[]));
    c.title = name.into();
    let mut e = saved(write(&c));
    e.marker = None;
    e
}
fn add(a: &Local, name: &str, day: &str, kind: &str) -> Key {
    let input = from_value(json!({"kind":kind,"name":name,"day":day,"notes":"保留"})).unwrap();
    Key {
        kind: "special_day".into(),
        id: service::create(&a.db, &input, Actor::User).unwrap().id,
    }
}
fn confirm(s: &Session, e: &TestEngine, v: &Value, skip: Vec<String>) -> Value {
    s.perform(
        e,
        Request::DaysConfirm(v["token"].as_str().unwrap().into(), skip),
    )
    .unwrap()
}
fn import(s: &Session, e: &TestEngine) -> Value {
    confirm(s, e, &s.perform(e, Request::DaysPreview).unwrap(), vec![])
}
#[test]
fn t20_t23_countdown_lifecycle_and_unwritten() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = real(&a.db, &p);
    enable(&e);
    add(&a, "过去", "2026-12-01", "countdown");
    let k = add(&a, "考试", "2027-03-04", "countdown");
    add(&a, "重复", "2027-04-05", "countdown");
    p.state().push(special("重复", "2027-04-05"));
    assert_eq!(s.perform(&e, Request::Status).unwrap()["unwritten"], 0);
    db::clear_queue(&a.db).unwrap();
    assert_eq!(s.perform(&e, Request::Status).unwrap()["unwritten"], 2);
    start(&e);
    assert_eq!(s.perform(&e, Request::Status).unwrap()["unwritten"], 0);
    assert_eq!(a.links().len(), 1);
    assert_eq!(p.event("2").title, "考试");
    service::edit(
        &a.db,
        &k.id,
        &from_value(json!({"day":"2027-03-05"})).unwrap(),
        Actor::User,
    )
    .unwrap();
    run(&e);
    assert_eq!(p.event("2").begin, special("考试", "2027-03-05").begin);
    service::set_deleted(&a.db, &[k.id], true, Actor::User).unwrap();
    run(&e);
    assert_eq!(p.state().deletes, 1);
}
#[test]
fn t22_year_is_local_and_changed_month_day_reanchors() {
    let (a, p) = (Local::new(0), Phone::new());
    let e = real(&a.db, &p);
    let k = add(&a, "小张", "1998-05-01", "birthday");
    start(&e);
    let edit = |day: &str| {
        service::edit(
            &a.db,
            &k.id,
            &from_value(json!({"day":day})).unwrap(),
            Actor::User,
        )
        .unwrap();
        run(&e);
    };
    edit("1999-05-01");
    assert_eq!(p.state().updates, 0);
    edit("1999-07-02");
    assert_eq!(p.event("1").begin, special("生日", "2026-07-02").begin);
    for (day, want) in [("2026-04-01", "1999-04-01"), ("2028-02-29", "1996-02-29")] {
        p.state().row("1").begin = special("生日", day).begin;
        assert!(e.compare().unwrap().failed.is_empty());
        run(&e);
        assert_eq!(service::show(&a.db, &k.id).unwrap().special_day.day, want);
        assert_eq!(p.state().updates, 1);
    }
}
#[test]
fn t24_classification() {
    let mut cal = calendar();
    let mut leap = special("生日", "2028-02-29");
    leap.rrule = Some("FREQ=YEARLY".into());
    assert_eq!(classify(&leap, &cal), Some(SpecialDayKind::Birthday));
    let mut e = special("旅行", "2026-08-12");
    assert_eq!(classify(&e, &cal), Some(SpecialDayKind::Anniversary));
    for name in ["爸爸的生日", "Dad BIRTHDAY", "birthday"] {
        e.title = name.into();
        assert_eq!(classify(&e, &cal), Some(SpecialDayKind::Birthday));
    }
    for n in 0..13 {
        let mut x = e.clone();
        match n {
            0 => x.marker = Some("aiolist://system/x?item=y".into()),
            1 => x.cancelled = true,
            2 => x.deleted = true,
            3 => x.has_guests = true,
            4 => x.original_id = Some("8".into()),
            5 => x.all_day = false,
            6 => x.duration = Some("P2D".into()),
            7 => x.title = " ".into(),
            8 => x.title = "名".repeat(51),
            9 => x.rrule = Some("FREQ=YEARLY;INTERVAL=2".into()),
            10 => x.rrule = Some("FREQ=YEARLY;UNTIL=20300101".into()),
            11 => x.rrule = Some("FREQ=YEARLY;COUNT=2".into()),
            _ => x.exdate = Some("20270812".into()),
        }
        assert_eq!(classify(&x, &cal), None, "{n}");
    }
    e.rrule = None;
    assert_eq!(classify(&e, &cal), None);
    cal.birthday = true;
    assert_eq!(classify(&e, &cal), Some(SpecialDayKind::Birthday));
    for name in ["节假日", "节日", "节气", "HOLIDAY"] {
        cal.name = name.into();
        assert_eq!(classify(&e, &cal), None);
    }
}
#[test]
fn t25_t26_t27_t28_preview_skip_auto_match_bidirectional_without_export() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    select(&a, &p);
    let c = &a.db;
    let e = real(c, &p);
    let k = add(&a, "小张", "1998-03-04", "birthday");
    p.state().push(special("小张的生日！", "2025-03-04"));
    p.state().push(special("忽略", "2026-04-05"));
    p.state().view_only = true;
    assert!(s.perform(&e, Request::DaysPreview).unwrap()["token"].is_null());
    p.state().grants = true;
    let n = c.total_changes();
    let v = s.perform(&e, Request::DaysPreview).unwrap();
    assert_eq!(c.total_changes(), n);
    let items = v["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert!(items.iter().any(|i| !i["matches"].is_null()));
    let skip = items.iter().find(|i| i["name"] == "忽略").unwrap()["key"]
        .as_str()
        .unwrap();
    let status = confirm(&s, &e, &v, vec![skip.into()]);
    assert_eq!(status["state"], "off");
    assert_eq!(status["days"], json!({"on":true,"count":1}));
    let n = c.total_changes();
    s.perform(&e, Request::Sync).unwrap();
    assert_eq!(c.total_changes(), n);
    assert_eq!(p.writes(), 0);
    let view = service::show(c, &k.id).unwrap();
    assert_eq!(view.source, "system");
    assert_eq!(view.special_day.notes, "保留");
    assert_eq!(view.special_day.day, "1998-03-04");
    assert_eq!(service::list(c).unwrap().len(), 1);
    assert!(connectors::range(c, Some(&p), "2025-03-04", "2025-03-04")
        .unwrap()
        .events
        .is_empty());
    let before = p.event("1");
    service::edit(
        c,
        &k.id,
        &from_value(json!({"name":"小王","day":"1998-05-06"})).unwrap(),
        Actor::User,
    )
    .unwrap();
    s.perform(&e, Request::Background).unwrap();
    assert_eq!(p.event("1").title, "小王的生日");
    // 系统里那条从 2025 年开始，改月日不能把起始年份带走
    assert_eq!(p.event("1").begin, special("生日", "2025-05-06").begin);
    assert_eq!(p.event("1").reminders, before.reminders);
    p.state().row("1").title = "家人的生日".into();
    p.state().row("1").begin = special("家人", "2026-07-08").begin;
    p.state().push(special("纪念", "2020-03-01"));
    s.perform(&e, Request::Sync).unwrap();
    let day = service::show(c, &k.id).unwrap().special_day;
    assert_eq!(day.name, "家人");
    assert_eq!(day.day, "1998-07-08");
    assert_eq!(service::list(c).unwrap().len(), 2);
    assert!(db::jobs(c).unwrap().is_empty());
    assert_eq!(p.state().updates, 1);
    for (repeat, day) in [("none", "1998-07-08"), ("yearly", "2026-07-08")] {
        service::edit(
            c,
            &k.id,
            &from_value(json!({"repeat":repeat})).unwrap(),
            Actor::User,
        )
        .unwrap();
        s.perform(&e, Request::Sync).unwrap();
        assert_eq!(p.event("1").rrule.is_some(), repeat == "yearly");
        assert_eq!(p.event("1").begin, special("生日", day).begin);
    }
    let log = json!(crate::list_activity(c, 200, None).unwrap()).to_string();
    for name in ["小张", "小王", "家人", "忽略", "纪念"] {
        assert!(!log.contains(name));
    }
}
#[test]
fn t29_delete_original_or_keep_and_explicit_restore() {
    for keep in [true, false] {
        let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
        select(&a, &p);
        p.state().push(special("妈妈的生日", "2025-11-12"));
        let e = real(&a.db, &p);
        import(&s, &e);
        let key = a.links()[0].key.clone();
        service::set_deleted(&a.db, std::slice::from_ref(&key.id), true, Actor::User).unwrap();
        let v = s.perform(&e, Request::Sync).unwrap();
        assert_eq!(v["status"]["deletes"][0]["id"], key.id);
        assert_eq!(p.writes(), 0);
        s.perform(
            &e,
            if keep {
                Request::KeepOriginal(vec![key.clone()])
            } else {
                Request::ConfirmDelete(vec![key.clone()])
            },
        )
        .unwrap();
        s.perform(&e, Request::Sync).unwrap();
        assert!(a.links().is_empty());
        assert!(service::list(&a.db).unwrap().is_empty());
        assert_eq!(p.state().deletes, usize::from(!keep));
        if keep {
            assert_eq!(
                s.perform(&e, Request::DaysPreview).unwrap()["items"],
                json!([])
            );
            // 原编号已排除。同名同月日的新编号只允许在预览确认时恢复。
            p.state().push(special("妈妈的生日", "2025-11-12"));
            s.perform(&e, Request::Sync).unwrap();
            assert!(a.links().is_empty());
            import(&s, &e);
            assert_eq!(a.links()[0].key, key);
            assert_eq!(service::list(&a.db).unwrap().len(), 1);
        }
    }
}
#[test]
fn t30_empty_errors_and_permission_loss_do_not_delete_bulk_requires_confirmation() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    select(&a, &p);
    for i in 0..5 {
        p.state().push(special(&format!("家人{i}"), "2020-02-20"));
    }
    let e = real(&a.db, &p);
    import(&s, &e);
    for fault in 0..3 {
        p.state().blank = fault == 0;
        p.state().offline = fault == 1;
        p.state().permitted = fault != 2;
        let status = &s.perform(&e, Request::Sync).unwrap()["status"];
        // 只开了读入，读不出来也要让用户看到
        assert_eq!(status["state"], "off");
        assert!(status["paused"].is_string(), "{fault}");
        assert_eq!(a.links().len(), 5);
        assert_eq!(service::list(&a.db).unwrap().len(), 5);
    }
    p.state().permitted = true;
    p.state().row("1").deleted = true;
    let result = s.perform(&e, Request::Sync).unwrap();
    assert_eq!(result["deleted"].as_array().unwrap().len(), 1);
    assert_eq!(service::list(&a.db).unwrap().len(), 4);
    for id in ["2", "3", "4"] {
        p.state().row(id).deleted = true;
    }
    let result = s.perform(&e, Request::Sync).unwrap();
    let missing = result["status"]["missing"].as_array().unwrap();
    assert_eq!(missing.len(), 3);
    assert_eq!(service::list(&a.db).unwrap().len(), 4);
    let keys = missing
        .iter()
        .map(|i| Key {
            kind: "special_day".into(),
            id: i["id"].as_str().unwrap().into(),
        })
        .collect();
    s.perform(&e, Request::Decide(keys, "delete".into()))
        .unwrap();
    assert_eq!(service::list(&a.db).unwrap().len(), 1);
    assert!(db::jobs(&a.db).unwrap().is_empty());
}
#[test]
fn t31_two_devices_share_id() {
    let (a, b, p) = (Local::new(0), Local::new(0), Phone::new());
    p.state().push(special("伙伴", "2000-03-04"));
    for local in [&a, &b] {
        select(local, &p);
        import(&Session::default(), &real(&local.db, &p));
    }
    assert_eq!(a.links()[0].key, b.links()[0].key);
    let mut service = MemoryService(vec![]);
    for c in [&a.db, &b.db, &a.db] {
        service.exchange(c).unwrap();
        assert_eq!(repo::list(c, false).unwrap().len(), 1);
    }
    assert_eq!(p.writes(), 0);
}
#[test]
fn t32_readonly_birthday_book_even_when_not_selected() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let mut book = calendar();
    book.id = "6".into();
    book.primary = false;
    book.writable = false;
    book.birthday = true;
    book.name = "通讯录".into();
    p.state().extra.push(book);
    let mut row = special("妈妈", "1990-03-01");
    row.calendar_id = "6".into();
    row.rrule = None;
    p.state().push(row);
    let c = &a.db;
    let e = real(c, &p);
    assert_eq!(import(&s, &e)["notes"], json!([]));
    let d = service::list(c).unwrap().remove(0);
    assert!(d.source_readonly);
    assert_eq!(d.special_day.kind, SpecialDayKind::Birthday);
    assert_eq!(
        d.special_day.repeat,
        dashboard_domain::SpecialDayRepeat::Yearly
    );
    assert!(d.special_day.reminders.is_empty());
    assert_eq!(d.special_day.color, crate::special_day::DEFAULT_COLOR);
    let n = c.total_changes();
    s.perform(&e, Request::Sync).unwrap();
    assert_eq!(c.total_changes(), n);
    let id = d.special_day.id;
    for patch in [
        json!({"name":"新"}),
        json!({"day":"1999-11-12"}),
        json!({"repeat":"none"}),
    ] {
        assert!(
            matches!(service::edit(c,&id,&from_value(patch).unwrap(),Actor::Ai),Err(CoreError::Validation(m)) if m=="这个特殊日来自只读的系统日历，名称、日期和重复改不了")
        );
    }
    service::edit(
        c,
        &id,
        &from_value(json!({"notes":"礼物","reminders":[{"time":"09:00","days_before":0}]}))
            .unwrap(),
        Actor::User,
    )
    .unwrap();
    p.state().row("1").title = "母亲".into();
    s.perform(&e, Request::Sync).unwrap();
    assert_eq!(service::show(c, &id).unwrap().special_day.name, "母亲");
    service::set_deleted(c, &[id], true, Actor::User).unwrap();
    s.perform(&e, Request::Sync).unwrap();
    s.perform(&e, Request::Sync).unwrap();
    assert!(a.links().is_empty());
    assert!(service::list(c).unwrap().is_empty());
    assert_eq!(p.writes(), 0);
}
#[test]
fn t33_disable_is_local_only() {
    for mode in ["keep", "remove"] {
        let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
        select(&a, &p);
        p.state().push(special("纪念", "2020-01-02"));
        let e = real(&a.db, &p);
        enable(&e);
        import(&s, &e);
        let k = a.links()[0].key.clone();
        let n = a.db.total_changes();
        s.perform(&e, Request::Sync).unwrap();
        assert_eq!(a.db.total_changes(), n);
        let result = s.perform(&e, Request::DaysDisable(mode.into())).unwrap();
        assert_eq!(result["days"], json!({"on":false,"count":0}));
        assert!(a.links().is_empty());
        if mode == "keep" {
            service::edit(
                &a.db,
                &k.id,
                &from_value(json!({"name":"更新"})).unwrap(),
                Actor::User,
            )
            .unwrap();
        }
        run(&e);
        assert_eq!(
            service::list(&a.db).unwrap().len(),
            usize::from(mode == "keep")
        );
        assert_eq!(p.writes(), 0);
    }
}

#[test]
fn connector_stop_keeps_days_and_requires_fresh_confirmation() {
    for (clear, export) in [(false, false), (true, false), (false, true), (true, true)] {
        let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
        let c = &a.db;
        let e = real(c, &p);
        let connect = || connectors::connect(c, Some(&p), "system_calendar").unwrap();
        connect();
        if export {
            enable(&e);
        }
        p.state().push(special("纪念", "2020-01-02"));
        assert_eq!(import(&s, &e)["days"]["on"], true);
        let original = service::list(c).unwrap().remove(0).special_day;
        p.state().push(special("新生日", "2020-03-04"));
        let old = s.perform(&e, Request::DaysPreview).unwrap();

        connectors::stop(c, &s, Some(&p), "system_calendar", clear).unwrap();
        assert_eq!(s.perform(&e, Request::Status).unwrap()["days"]["on"], false);
        assert!(!sync_enabled(c).unwrap());
        assert_eq!(
            crate::list_activity(c, 50, None)
                .unwrap()
                .iter()
                .filter(|a| a.action == "calendar.days_disable")
                .count(),
            1
        );
        let assert_idle = |req| {
            let before = p.state().calls;
            s.perform(&e, req).unwrap();
            assert_eq!(p.state().calls, before);
            let days = service::list(c).unwrap();
            assert_eq!(days.len(), 1);
            assert_eq!(days[0].special_day, original);
        };
        assert_idle(Request::Background);
        connect();
        assert_idle(Request::Sync);
        assert!(matches!(
            s.perform(
                &e,
                Request::DaysConfirm(old["token"].as_str().unwrap().into(), vec![])
            ),
            Err(CoreError::Conflict(_))
        ));
        let preview = s.perform(&e, Request::DaysPreview).unwrap();
        assert_eq!(s.perform(&e, Request::Status).unwrap()["days"]["on"], false);
        assert_eq!(confirm(&s, &e, &preview, vec![])["days"]["on"], true);
        s.perform(&e, Request::Sync).unwrap();
        assert_eq!(service::list(c).unwrap().len(), 2);
        assert_eq!(
            service::show(c, &original.id).unwrap().special_day,
            original
        );
        assert_eq!(p.writes(), 0);
    }
}

#[test]
fn connector_stop_invalidates_unconfirmed_day_preview_without_disable_log() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let c = &a.db;
    let e = real(c, &p);
    connectors::connect(c, Some(&p), "system_calendar").unwrap();
    p.state().push(special("纪念", "2020-01-02"));
    let preview = s.perform(&e, Request::DaysPreview).unwrap();
    let token = preview["token"].as_str().unwrap();
    connectors::stop(c, &s, Some(&p), "system_calendar", false).unwrap();
    connectors::connect(c, Some(&p), "system_calendar").unwrap();
    assert!(matches!(
        s.perform(&e, Request::DaysConfirm(token.into(), vec![])),
        Err(CoreError::Conflict(_))
    ));
    assert!(!sync_enabled(c).unwrap());
    assert!(!crate::list_activity(c, 20, None)
        .unwrap()
        .iter()
        .any(|a| a.action == "calendar.days_disable"));
}

#[test]
fn stale_day_preview_and_calendar_id_reuse_do_not_import() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    select(&a, &p);
    p.state().push(special("原日程", "2025-04-01"));
    let e = real(&a.db, &p);
    let preview = s.perform(&e, Request::DaysPreview).unwrap();
    assert_eq!(preview["items"].as_array().unwrap().len(), 1);
    p.state().cal.account_name.push('!');
    let token = preview["token"].as_str().unwrap();
    assert!(
        matches!(s.perform(&e,Request::DaysConfirm(token.into(),vec![])),Err(CoreError::Conflict(msg)) if msg=="preview_changed")
    );
    assert_eq!(
        s.perform(&e, Request::DaysPreview).unwrap()["items"],
        json!([])
    );
    assert!(service::list(&a.db).unwrap().is_empty());
    assert!(!sync_enabled(&a.db).unwrap());
    assert_eq!(p.writes(), 0);
}

#[test]
fn t40_dingtalk_days_only_still_import_readonly() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    p.state().cal.name = "钉钉工作".into();
    select(&a, &p);
    let id = p.state().push(special("周年", "2000-05-01"));
    let e = real(&a.db, &p);
    assert_eq!(import(&s, &e)["state"], "off");
    assert!(service::list(&a.db).unwrap()[0].source_readonly);
    p.state().row(&id).title = "新周年".into();
    s.perform(&e, Request::Sync).unwrap();
    assert_eq!(service::list(&a.db).unwrap()[0].special_day.name, "新周年");
    assert_eq!(p.writes(), 0);
}
