use super::*;
use chrono::{DateTime, Datelike, Duration, FixedOffset, Months, NaiveDate, TimeZone, Utc};
use dashboard_domain::{RepeatSpec, Schedule, SpecialDayKind, SpecialDayReminder, TodoRepeat};

fn date(s: &str) -> NaiveDate {
    s.parse().unwrap()
}
fn now() -> DateTime<Utc> {
    date("2027-01-01").and_hms_opt(1, 0, 0).unwrap().and_utc()
}
fn east() -> FixedOffset {
    FixedOffset::east_opt(8 * 3600).unwrap()
}
pub(super) fn sample() -> Content {
    Content {
        title: "小明".into(),
        time: Time::Todo {
            day: Some(date("2027-01-01")),
            clock: Some("23:55".parse().unwrap()),
        },
        location: "一楼".into(),
        repeat: None,
        reminders: Alerts {
            minutes: vec![0, 15, 1440],
            alarm: true,
        },
    }
}
fn series(origin: &str, repeat: TodoRepeat, n: u8, days: &[u8]) -> Series {
    Series {
        anchor: date(origin),
        spec: RepeatSpec {
            repeat,
            interval: n,
            weekdays: days.to_vec(),
        },
    }
}
pub(super) fn write(c: &Content) -> WritePlan {
    to_write(c, "Asia/Shanghai", &east()).unwrap()
}
pub(super) fn saved(p: WritePlan) -> SystemEntry {
    let w = p.entry;
    SystemEntry {
        event_id: "7".into(),
        calendar_id: "5".into(),
        title: w.title,
        location: w.location,
        begin: w.begin,
        end: w.end,
        all_day: w.all_day,
        timezone: w.timezone,
        duration: w.duration,
        rrule: w.rrule,
        marker: Some("aiolist://system/1?item=2".into()),
        alarm: Some(p.alarm),
        reminders: p
            .minutes
            .into_iter()
            .enumerate()
            .map(|(i, minutes)| SystemReminder {
                id: i.to_string(),
                minutes,
                alert: true,
            })
            .collect(),
        rdate: None,
        exrule: None,
        exdate: None,
        original_id: None,
        original_begin: None,
        cancelled: false,
        deleted: false,
        has_guests: false,
    }
}
fn read(e: &SystemEntry, c: &Content) -> ReadBack {
    from_entry(
        e,
        c,
        &["0".into(), "1".into(), "2".into(), "3".into(), "4".into()],
        |tz| (tz == "Asia/Shanghai").then(east),
    )
    .unwrap()
}
fn roundtrip(c: &Content) {
    let p = write(c);
    assert_eq!(p.entry.duration.is_some(), c.repeat.is_some());
    assert_eq!(p.entry.end.is_none(), c.repeat.is_some());
    assert_eq!(read(&saved(p), c).content, *c);
}

#[test]
fn t11_times_and_private_fields() {
    let mut c = sample();
    let p = write(&c);
    assert_eq!(p.entry.end.unwrap() - p.entry.begin, 1800000);
    assert_eq!(
        p.entry.begin,
        date("2027-01-01")
            .and_hms_opt(15, 55, 0)
            .unwrap()
            .and_utc()
            .timestamp_millis()
    );
    assert_eq!(
        serde_json::to_value(&p.entry)
            .unwrap()
            .as_object()
            .unwrap()
            .len(),
        8
    );
    roundtrip(&c);
    let d = date("2027-01-01");
    for time in [
        Time::Timed {
            start: d.and_hms_opt(23, 30, 0).unwrap(),
            end: d.succ_opt().unwrap().and_hms_opt(0, 20, 0).unwrap(),
        },
        Time::AllDay {
            start: d,
            end: d.succ_opt().unwrap(),
        },
        Time::Todo {
            day: Some(d),
            clock: None,
        },
    ] {
        c.time = time;
        if write(&c).entry.all_day {
            let w = write(&c).entry;
            assert_eq!(w.timezone, "UTC");
            assert_eq!(w.begin, 1798761600000);
            assert_eq!(
                w.end.unwrap() - w.begin,
                if matches!(time, Time::AllDay { .. }) {
                    172800000
                } else {
                    86400000
                }
            );
        }
        roundtrip(&c);
        c.repeat = Some(series("2027-01-01", TodoRepeat::Weekly, 1, &[]));
        roundtrip(&c);
        c.repeat = None;
    }
    c.time = Time::Todo {
        day: None,
        clock: None,
    };
    assert_eq!(to_write(&c, "UTC", &Utc).unwrap_err(), Skip::Undated);
}

#[test]
fn t11_lossy_fields_and_todo_duration() {
    let base = sample();
    let mut e = saved(write(&base));
    e.end = e.end.map(|t| t + 3600000);
    assert_eq!(read(&e, &base).content, base);
    e.title = "猫".repeat(501);
    e.location = Some("第一行\r\n地址".into());
    let r = read(&e, &base);
    assert_eq!(r.content.title, "猫".repeat(500));
    assert_eq!(r.content.location, "第一行");
    let m = merge(&base, &variant(2), &r);
    assert!(!m.to_system.contains(&Field::Title));
    assert!(!m.to_system.contains(&Field::Location));
    e.begin += 60000;
    assert_eq!(merge(&base, &base, &read(&e, &base)).to_aio.len(), 3);
}

#[test]
fn t14_rezone_future_only() {
    let c = sample();
    let e = saved(write(&c));
    let west = FixedOffset::west_opt(5 * 3600).unwrap();
    let w = to_write(&read(&e, &c).content, "America/Lima", &west)
        .unwrap()
        .entry;
    assert_eq!(w.begin - e.begin, 13 * 3600000);
    assert!(needs_rezone(&e, "America/Lima", now()));
    assert!(!needs_rezone(&e, "Asia/Shanghai", now()));
    assert!(!needs_rezone(
        &e,
        "America/Lima",
        Utc.timestamp_millis_opt(e.begin).unwrap()
    ));
    assert!(from_entry::<FixedOffset>(&e, &c, &[], |_| None).is_err());
}

// 逐日筛选，不调用生产解析器、按序号推算或短月截断。
fn expands(rrule: &str, first: NaiveDate, d: NaiveDate) -> bool {
    if d <= first {
        return d == first;
    }
    let fields = rrule
        .split(';')
        .map(|v| v.split_once('=').unwrap())
        .collect::<std::collections::HashMap<_, _>>();
    let step = fields["INTERVAL"].parse::<i64>().unwrap();
    let days = (d - first).num_days();
    let years = i64::from(d.year() - first.year());
    let day = || match fields["BYMONTHDAY"] {
        "-1" => d.succ_opt().unwrap().day() == 1,
        value => d.day() == value.parse::<u32>().unwrap(),
    };
    match fields["FREQ"] {
        "DAILY" => days % step == 0,
        "WEEKLY" => {
            assert_eq!(fields["WKST"], "MO");
            let week = (days + i64::from(first.weekday().num_days_from_monday())) / 7;
            let code = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
                [d.weekday().num_days_from_monday() as usize];
            week % step == 0 && fields["BYDAY"].split(',').any(|x| x == code)
        }
        "MONTHLY" => {
            (12 * years + i64::from(d.month()) - i64::from(first.month())) % step == 0 && day()
        }
        "YEARLY" => {
            years % step == 0
                && if let Some(m) = fields.get("BYMONTH") {
                    d.month() == m.parse::<u32>().unwrap() && day()
                } else {
                    d.month() == first.month() && d.day() == first.day()
                }
        }
        _ => panic!(),
    }
}

#[test]
fn t12_t51_compare_each_day() {
    use TodoRepeat::*;
    let mut rules = vec![
        series("2027-01-01", Daily, 1, &[]),
        series("2027-01-01", Daily, 3, &[]),
        series("2027-01-01", Weekly, 2, &[]),
        series("2027-01-01", Weekly, 1, &[1, 2, 3, 4, 5]),
        series("2027-01-03", Weekly, 3, &[1, 3, 7]),
        series("2024-02-29", Yearly, 1, &[]),
        series("2025-04-01", Yearly, 2, &[]),
        series("2027-01-31", Monthly, 2, &[]),
    ];
    for day in 1..=31 {
        rules.push(series(&format!("2027-01-{day:02}"), Monthly, 1, &[]));
    }
    for s in rules {
        let r =
            crate::repeat::Rule::new(s.spec.clone(), &Schedule::on(&s.anchor.to_string()), false)
                .unwrap()
                .unwrap();
        for first in [s.anchor, r.nth(1).unwrap()] {
            let mut c = sample();
            c.time = Time::Todo {
                day: Some(first),
                clock: Some("10:00".parse().unwrap()),
            };
            c.repeat = Some(s.clone());
            let p = write(&c);
            let rr = p.entry.rrule.unwrap();
            let short = s.spec.repeat == Monthly && matches!(s.anchor.day(), 29 | 30);
            assert_eq!(p.notes.contains(&Note::FebruaryGap), short);
            let limit = first
                .checked_add_months(Months::new(if s.spec.repeat == Yearly { 60 } else { 12 }))
                .unwrap();
            for day in first.iter_days().take_while(|&d| d < limit) {
                if r.contains(day) != expands(&rr, first, day) {
                    assert!(short && day.month() == 2 && r.contains(day), "{rr} {day}");
                }
            }
            roundtrip(&c);
        }
    }
}

#[test]
fn t12_start_after_done_and_keep_anchor() {
    let mut c = sample();
    c.repeat = Some(series("2027-01-31", TodoRepeat::Monthly, 1, &[]));
    c.time = Time::Todo {
        day: Some(date("2027-01-31")),
        clock: None,
    };
    let next = next_start(&c, date("2027-01-01"), &[date("2027-01-31")]).unwrap();
    let w = write(&next).entry;
    assert_eq!(w.rrule.unwrap(), "FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=-1");
    assert_eq!(w.duration.unwrap(), "P1D");
    assert_eq!(
        w.begin,
        date("2027-02-28")
            .and_time(chrono::NaiveTime::MIN)
            .and_utc()
            .timestamp_millis()
    );
}

#[test]
fn t13_t27_refuse_loss_and_normalize() {
    let mut c = sample();
    c.repeat = Some(series("2027-01-01", TodoRepeat::Weekly, 1, &[1, 5]));
    let mut e = saved(write(&c));
    e.rrule = Some("rrule:byday=fr,mo;freq=weekly;wkst=su".into());
    e.duration = Some("PT30M".into());
    let r = read(&e, &c);
    assert_eq!(r.content, c);
    assert!(merge(&c, &c, &r).to_system.is_empty());
    let mut list = vec![];
    for rule in [
        "FREQ=DAILY;COUNT=1",
        "FREQ=DAILY;UNTIL=20290501",
        "FREQ=MONTHLY;BYDAY=2WE",
        "FREQ=MONTHLY;BYMONTHDAY=1,2",
        "FREQ=MONTHLY;BYMONTHDAY=1;BYSETPOS=1",
        "FREQ=MONTHLY;BYMONTHDAY=31",
        "FREQ=WEEKLY;WKST=SU;INTERVAL=2;BYDAY=FR,MO",
        "FREQ=DAILY;INTERVAL=100",
        "FREQ=WEEKLY;BYDAY=TU",
        "FREQ=DAILY;FREQ=DAILY",
        "FREQ=YEARLY;BYMONTH=5",
        "FREQ=DAILY;UNKNOWN=YES",
        "FREQ=HOURLY",
    ] {
        let mut x = e.clone();
        x.rrule = Some(rule.into());
        list.push(x);
    }
    for i in 0..4 {
        let mut x = e.clone();
        let field = match i {
            0 => &mut x.rdate,
            1 => &mut x.exdate,
            2 => &mut x.exrule,
            _ => &mut x.original_id,
        };
        *field = Some("1".into());
        list.push(x);
    }
    for x in list {
        let r = read(&x, &c);
        assert_eq!(r.content.repeat, c.repeat);
        let m = merge(&c, &variant(2), &r);
        assert!(m.notes.contains(&Note::UnsupportedRule), "{x:?}");
        assert_eq!(
            m.to_system,
            vec![Field::Title, Field::Location, Field::Reminders]
        );
        assert!(m.to_aio.is_empty());
    }
}

#[test]
fn t37_t52_offsets_ownership_and_collision() {
    let mut c = sample();
    assert_eq!(write(&c).minutes, vec![0, 15, 1440]);
    c.time = Time::Todo {
        day: Some(date("2027-01-01")),
        clock: None,
    };
    c.reminders.minutes = vec![0, 539, 540, 1440, 4320];
    assert_eq!(write(&c).minutes, vec![-540, 0, 900, 3780]);
    roundtrip(&c);
    let mut e = saved(write(&c));
    e.reminders.push(SystemReminder {
        id: "user".into(),
        minutes: 3,
        alert: true,
    });
    e.reminders.push(SystemReminder {
        id: "4".into(),
        minutes: 30,
        alert: false,
    });
    e.reminders[0].minutes = -510;
    let r = read(&e, &c);
    assert_eq!(r.content.reminders.minutes, vec![30, 539, 540, 1440, 4320]);
    assert_eq!(r.other_reminders.len(), 2);
    e.alarm = None;
    assert!(read(&e, &c).content.reminders.alarm);
    c.reminders.minutes.clear();
    assert!(!write(&c).alarm);
}

fn birthday() -> Content {
    let mut c = sample();
    c.time = Time::Special {
        kind: SpecialDayKind::Birthday,
        day: date("2027-02-28"),
    };
    c.repeat = Some(series("2024-02-29", TodoRepeat::Yearly, 1, &[]));
    c.location.clear();
    c.reminders = Alerts {
        minutes: vec![0, 4320],
        alarm: false,
    };
    c
}

#[test]
fn t51_t52_t53_special_days() {
    let mut c = birthday();
    assert_eq!(write(&c).entry.title, "小明的生日");
    c.title = "Mom's Birthday".into();
    assert_eq!(write(&c).entry.title, "Mom's Birthday");
    c.title = "小明".into();
    assert_eq!(write(&c).minutes, vec![-540, 3780]);
    assert_eq!(
        write(&c).entry.rrule.unwrap(),
        "FREQ=YEARLY;INTERVAL=1;BYMONTH=2;BYMONTHDAY=-1"
    );
    roundtrip(&c);
    for name in ["小明的生日", "生日会", "李小明", "Mom's Birthday"] {
        c.title = name.into();
        roundtrip(&c);
    }
    c.repeat = None;
    c.time = Time::Special {
        kind: SpecialDayKind::Anniversary,
        day: date("2027-02-28"),
    };
    let at = |days_before, time: &str| SpecialDayReminder {
        days_before,
        time: time.into(),
    };
    c.reminders = special_alerts(&[
        at(0, "09:00"),
        at(3, "09:00"),
        at(0, "21:00"),
        at(0, "00:01"),
    ])
    .unwrap();
    assert_eq!(write(&c).minutes, vec![-1260, -540, 0, 3780]);
    roundtrip(&c);
    c.time = Time::Special {
        kind: SpecialDayKind::Countdown,
        day: date("2027-02-28"),
    };
    roundtrip(&c);
}

fn variant(n: u8) -> Content {
    let mut c = sample();
    c.title = format!("标题{n}");
    c.location = format!("地址{n}");
    c.time = Time::Todo {
        day: Some(date("2027-01-01")),
        clock: Some(chrono::NaiveTime::from_hms_opt(n.into(), 15, 0).unwrap()),
    };
    c.repeat = Some(series("2027-01-01", TodoRepeat::Daily, n, &[]));
    c.reminders = Alerts {
        minutes: vec![n.into()],
        alarm: n % 2 == 1,
    };
    c
}
#[test]
fn t25_table() {
    let a = sample();
    let b = variant(1);
    let c = variant(2);
    let all = vec![
        Field::Title,
        Field::Time,
        Field::Location,
        Field::Repeat,
        Field::Reminders,
    ];
    for (ours, theirs, winner, aio, sys, conflict) in [
        (&a, &a, &a, false, false, false),
        (&b, &a, &b, false, true, false),
        (&a, &b, &b, true, false, false),
        (&b, &b, &b, false, false, false),
        (&b, &c, &b, false, true, true),
    ] {
        let m = merge(&a, ours, &ReadBack::from(theirs.clone()));
        assert_eq!(m.new_base, *winner);
        assert_eq!(m.to_aio, if aio { all.clone() } else { vec![] });
        assert_eq!(m.to_system, if sys { all.clone() } else { vec![] });
        assert_eq!(m.conflicts.len(), if conflict { 5 } else { 0 });
        if conflict {
            assert!(m.conflicts.contains(&Conflict::Title(c.title.clone())));
            assert!(m
                .conflicts
                .contains(&Conflict::Reminders(c.reminders.clone())));
        }
    }
}

#[test]
fn t25_random_independent_and_idempotent() {
    let mut seed = 246813579u32;
    let mut pick = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        variant(1 + (seed >> 29) as u8)
    };
    let mut random = || Content {
        title: pick().title,
        time: pick().time,
        location: pick().location,
        repeat: pick().repeat,
        reminders: pick().reminders,
    };
    for _ in 0..1000 {
        let (a, b, c) = (random(), random(), random());
        let m = merge(&a, &b, &ReadBack::from(c.clone()));
        let mut left = b.clone();
        let mut right = c.clone();
        for f in &m.to_aio {
            f.copy(&m.new_base, &mut left);
        }
        for f in &m.to_system {
            f.copy(&m.new_base, &mut right);
        }
        assert_eq!(left, m.new_base);
        assert_eq!(right, m.new_base);
        let again = merge(&m.new_base, &left, &ReadBack::from(right));
        assert!(
            again.to_aio.is_empty() && again.to_system.is_empty() && again.conflicts.is_empty()
        );
        let local = merge(&a, &b, &ReadBack::from(a.clone()));
        assert!(local.to_aio.is_empty());
        assert_eq!(local.new_base, b);
        let remote = merge(&a, &a, &ReadBack::from(c.clone()));
        assert!(remote.to_system.is_empty());
        assert_eq!(remote.new_base, c);
    }
}

#[test]
fn t49_late_values() {
    let mut recent = Recent::default();
    for n in 1..=11 {
        recent.record(variant(n), now());
    }
    for n in [7, 3, 5, 2, 10] {
        assert!(recent.is_late(&variant(n), now() + Duration::seconds(599)));
    }
    assert!(!recent.is_late(&variant(1), now()));
    assert!(!recent.is_late(&variant(4), now() + Duration::minutes(10)));
    assert!(!recent.is_late(&variant(4), now() - Duration::seconds(1)));
}

fn link(id: &str) -> Link {
    Link {
        event_id: id.into(),
        ended_at: None,
        suspect_since: Some(now() - Duration::seconds(10)),
    }
}
fn batch(values: &[Observation]) -> CalendarRead {
    CalendarRead {
        permission: true,
        query_ok: true,
        account: true,
        calendar: true,
        live_count: 5,
        by_id: values
            .iter()
            .enumerate()
            .map(|(i, &v)| (i.to_string(), v))
            .collect(),
    }
}

#[test]
fn t29_any_uncertainty_stops_whole_calendar() {
    use Observation::*;
    for mask in 0..32 {
        for x in [Live, Missing, Deleted, Unreadable] {
            for y in [Live, Missing, Deleted, Unreadable] {
                let mut b = batch(&[x, y]);
                b.permission = mask & 1 != 0;
                b.query_ok = mask & 2 != 0;
                b.account = mask & 4 != 0;
                b.calendar = mask & 8 != 0;
                b.live_count = if mask & 16 != 0 { 5 } else { 0 };
                let result = presence(&b, &[link("0"), link("1")], now());
                assert_eq!(result.len(), 2);
                if mask != 31 || [x, y].contains(&Unreadable) {
                    assert!(result.values().all(|v| matches!(
                        v,
                        Presence::Unavailable | Presence::Disconnected | Presence::Blank
                    )));
                }
            }
        }
    }
    assert_eq!(
        presence(&batch(&[Deleted]), &[link("0"), link("1")], now())["0"],
        Presence::Unavailable
    );
}
#[test]
fn t30_t32_absence_and_recovery() {
    let mut l = link("0");
    let outcome = |l: &Link, v, t| presence(&batch(&[v]), std::slice::from_ref(l), t)["0"];
    assert_eq!(
        outcome(&l, Observation::Missing, now()),
        Presence::ConfirmedDeleted
    );
    assert_eq!(
        outcome(&l, Observation::Deleted, now()),
        Presence::FlaggedDeleted
    );
    assert_eq!(
        outcome(&l, Observation::OccurrenceRemoved, now()),
        Presence::OccurrenceRemoved
    );
    l.suspect_since = None;
    let at = outcome(&l, Observation::Missing, now());
    assert_eq!(at, Presence::Suspect(now()));
    l.suspect_since = at.suspect_since();
    assert_eq!(
        outcome(&l, Observation::Missing, now() + Duration::seconds(9)),
        at
    );
    let recovered = outcome(&l, Observation::Live, now());
    assert_eq!(recovered, Presence::Live);
    l.suspect_since = recovered.suspect_since();
    assert_eq!(
        outcome(&l, Observation::Missing, now() + Duration::seconds(15)),
        Presence::Suspect(now() + Duration::seconds(15))
    );
    l.ended_at = Some(now() - Duration::days(30));
    assert_eq!(
        outcome(&l, Observation::Deleted, now()),
        Presence::FlaggedDeleted
    );
    assert_eq!(
        outcome(&l, Observation::Deleted, now() + Duration::seconds(1)),
        Presence::Archived
    );
}

#[test]
fn t31_bulk_pause() {
    use Observation::*;
    let result = presence(
        &batch(&[Deleted, Missing, Missing, Live]),
        &[link("0"), link("1"), link("2"), link("3")],
        now(),
    );
    assert_eq!(result.values().filter(|&&v| v == Presence::Ask).count(), 3);
    assert_eq!(result["3"], Presence::Live);
}

pub(super) fn calendar() -> SystemCalendar {
    SystemCalendar {
        id: "5".into(),
        account_type: "local".into(),
        account_name: "a".into(),
        name: "日历".into(),
        color: "#ffffff".into(),
        writable: true,
        visible: true,
        primary: true,
        birthday: false,
        dingtalk: false,
    }
}
#[test]
fn t45_default_calendar() {
    let mut c = calendar();
    assert!(default_calendar(&[], None).is_none());
    let mut d = c.clone();
    d.id = "6".into();
    assert!(default_calendar(&[c.clone(), d.clone()], None).is_none());
    for k in 0..3 {
        c = calendar();
        match k {
            0 => c.visible = false,
            1 => c.primary = false,
            _ => c.writable = false,
        };
        assert_eq!(
            default_calendar(&[c.clone(), d.clone()], None).unwrap().id,
            "6"
        );
    }
    c = calendar();
    c.primary = false;
    assert_eq!(
        default_calendar(&[c.clone(), d.clone()], Some(&c))
            .unwrap()
            .id,
        "5"
    );
    assert!(default_calendar(&[d], Some(&c)).is_none());
}
#[test]
fn t22_t23_identity_and_guests() {
    let e = saved(write(&sample()));
    let cal = calendar();
    let guard = Guard {
        guests_confirmed: false,
        event_id: e.event_id.clone(),
        calendar_id: cal.id.clone(),
        account_type: cal.account_type.clone(),
        account_name: cal.account_name.clone(),
        calendar_name: cal.name.clone(),
        proof: Proof::Marker(e.marker.clone().unwrap()),
    };
    let original = Guard {
        proof: Proof::Seen {
            title: e.title.clone(),
            begin: e.begin,
            end: e.end.unwrap(),
        },
        ..guard.clone()
    };
    assert!(original.written().is_none());
    for n in 0..=10 {
        let mut changed = e.clone();
        let mut c = cal.clone();
        match n {
            1 => changed.event_id.push('x'),
            2 => changed.calendar_id.push('x'),
            3 => changed.marker = None,
            4 => changed.has_guests = true,
            5 => c.writable = false,
            6 => changed.title.push('x'),
            7 => changed.begin += 1,
            8 => c.account_name.push('x'),
            9 => changed.end = Some(1),
            10 => c.dingtalk = true,
            _ => {}
        }
        let target = (&c, &changed);
        let written = guard.written().unwrap();
        assert_eq!(
            allowed(Automatic::Delete, written, target),
            matches!(n, 0 | 6 | 7 | 9)
        );
        assert_eq!(
            allowed(Automatic::Update, written, target),
            matches!(n, 0 | 6 | 7 | 9)
        );
        assert_eq!(
            allowed(Converted::Update, &original, target),
            matches!(n, 0 | 3)
        );
        assert_eq!(
            allowed(
                ConfirmedDelete::by_user(&original, false).unwrap(),
                &original,
                target
            ),
            matches!(n, 0 | 3)
        );
    }
}

#[test]
fn t15_t53_preview() {
    let make = |content| Candidate {
        content,
        done: false,
        child: false,
        completed: vec![],
    };
    let mut first = sample();
    first.title = "不同".into();
    let mut other = first.clone();
    other.title = "不提醒".into();
    other.reminders.minutes.clear();
    let mut items = vec![make(first), make(other), make(sample()), make(birthday())];
    let mut old = sample();
    old.time = Time::Todo {
        day: Some(date("2026-12-31")),
        clock: None,
    };
    items.push(make(old));
    items.push(Candidate {
        done: true,
        ..make(sample())
    });
    items.push(Candidate {
        child: true,
        ..make(sample())
    });
    let mut existing = saved(write(
        &next_start(&birthday(), date("2027-01-01"), &[]).unwrap(),
    ));
    existing.title = "小明生日 🎂".into();
    let plan = first_batch(
        &items,
        &[existing, saved(write(&sample()))],
        date("2027-01-01"),
        "Asia/Shanghai",
        &east(),
    );
    assert_eq!(plan.write, vec![0, 1]);
    assert_eq!(plan.with_reminders, 1);
    assert_eq!(
        plan.skipped,
        vec![
            (2, Skip::Duplicate),
            (3, Skip::Duplicate),
            (4, Skip::Past),
            (5, Skip::Done),
            (6, Skip::Child)
        ]
    );
}

#[test]
fn t31_bulk_decisions_only_apply_to_confirmed_set() {
    use Observation::*;
    let links = [link("0"), link("1"), link("2"), link("3")];
    let b = batch(&[Missing, Deleted, Deleted, Live]);
    let results = presence(&b, &links, now());
    for choice in [BulkChoice::Delete, BulkChoice::KeepAndRewrite] {
        assert_eq!(results["0"].resolve(choice), Some(choice));
        assert_eq!(results["3"].resolve(choice), None);
        assert_eq!(Presence::Unavailable.resolve(choice), None);
    }
    let partial = presence(&b, &links, now() - Duration::seconds(1));
    assert_eq!(
        partial["0"],
        Presence::Suspect(now() - Duration::seconds(10))
    );
    assert!(!partial
        .values()
        .any(|v| matches!(v, Presence::FlaggedDeleted | Presence::ConfirmedDeleted)));
}

#[test]
fn t23_confirmation_is_bound_to_seen_item() {
    let mut e = saved(write(&sample()));
    let c = calendar();
    let shown = Guard {
        guests_confirmed: false,
        event_id: e.event_id.clone(),
        calendar_id: c.id.clone(),
        account_name: c.account_name.clone(),
        account_type: c.account_type.clone(),
        calendar_name: c.name.clone(),
        proof: Proof::Seen {
            title: e.title.clone(),
            begin: e.begin,
            end: e.end.unwrap(),
        },
    };
    let mut other = shown.clone();
    other.event_id = "8".into();
    e.event_id = "8".into();
    assert!(!allowed(
        ConfirmedDelete::by_user(&shown, false).unwrap(),
        &other,
        (&c, &e)
    ));
    assert!(allowed(
        ConfirmedDelete::by_user(&other, false).unwrap(),
        &other,
        (&c, &e)
    ));
    e.has_guests = true;
    let marked = Guard {
        proof: Proof::Marker(e.marker.clone().unwrap()),
        ..other.clone()
    };
    for proof in [&other, &marked] {
        assert!(!allowed(
            ConfirmedDelete::by_user(&other, false).unwrap(),
            proof,
            (&c, &e)
        ));
    }
    assert!(!allowed(Converted::RemoveOwnReminders, &other, (&c, &e)));
}

#[test]
fn t53_duplicate_uses_local_day_for_timed_entries() {
    let item = Candidate {
        content: birthday(),
        done: false,
        child: false,
        completed: vec![],
    };
    let mut e = saved(write(&sample()));
    e.title = "小明生日".into();
    e.begin = east()
        .with_ymd_and_hms(2026, 2, 28, 1, 0, 0)
        .unwrap()
        .timestamp_millis();
    e.end = Some(e.begin + 1800000);
    assert_eq!(
        first_batch(&[item], &[e], date("2027-01-01"), "Asia/Shanghai", &east()).skipped,
        vec![(0, Skip::Duplicate)]
    );
}

#[test]
fn t13_t27_duration_and_unsupported_system_exceptions() {
    let mut c = sample();
    c.repeat = Some(series("2027-01-01", TodoRepeat::Daily, 1, &[]));
    let mut e = saved(write(&c));
    e.duration = Some("P1800S".into());
    assert_eq!(read(&e, &c).content, c);
    e.original_begin = Some(e.begin);
    assert!(read(&e, &c).notes.contains(&Note::UnsupportedRule));
    e.duration = Some("PT999999999999999999999H".into());
    assert!(from_entry(&e, &c, &[], |_| Some(east())).is_err());
}

#[test]
fn t15_recurring_done_occurrence_does_not_reappear() {
    let mut c = sample();
    c.repeat = Some(series("2027-01-01", TodoRepeat::Daily, 1, &[]));
    let mut next = c.clone();
    next.time = Time::Todo {
        day: Some(date("2027-01-02")),
        clock: Some("23:55".parse().unwrap()),
    };
    let item = Candidate {
        content: c,
        done: true,
        child: false,
        completed: vec![],
    };
    let plan = first_batch(
        &[item],
        &[saved(write(&next))],
        date("2027-01-01"),
        "Asia/Shanghai",
        &east(),
    );
    assert_eq!(plan.skipped, vec![(0, Skip::Duplicate)]);
}

#[test]
fn crossed_time_and_repeat_fall_back_as_a_pair() {
    let base = sample();
    let mut rule = base.clone();
    rule.repeat = Some(series("2027-01-01", TodoRepeat::Weekly, 1, &[]));
    for d in ["2026-12-25", "2027-01-02"] {
        let mut moved = base.clone();
        moved.time = Time::Todo {
            day: Some(date(d)),
            clock: None,
        };
        moved.title = "改期".into();
        for (ours, remote, conflict) in [
            (&rule, &moved, Conflict::Time(moved.time)),
            (&moved, &rule, Conflict::Repeat(rule.repeat.clone())),
        ] {
            let m = merge(&base, ours, &ReadBack::from(remote.clone()));
            assert!(to_write(&m.new_base, "UTC", &Utc).is_ok());
            assert_eq!(m.new_base.time, ours.time);
            assert_eq!(m.new_base.repeat, ours.repeat);
            assert_eq!(m.new_base.title, moved.title);
            assert_eq!(m.conflicts, vec![conflict]);
            assert!(m.to_system.contains(&Field::Time) && m.to_system.contains(&Field::Repeat));
            assert!(!m.to_aio.contains(&Field::Time) && !m.to_aio.contains(&Field::Repeat));
        }
    }
    let mut valid = base.clone();
    valid.time = Time::Todo {
        day: Some(date("2027-01-08")),
        clock: None,
    };
    let m = merge(&base, &rule, &ReadBack::from(valid.clone()));
    assert_eq!(m.to_aio, vec![Field::Time]);
    assert_eq!(m.to_system, vec![Field::Repeat]);
    assert!(m.conflicts.is_empty());
}

#[test]
fn random_writable_inputs_stay_writable() {
    let mut seed = 0xd00d1234u32;
    let mut pick = |n: u32| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 8) % n
    };
    let mut content = || {
        let mut c = sample();
        let anchor = date("2027-01-01") + Duration::days(pick(20).into());
        let freq = [
            TodoRepeat::None,
            TodoRepeat::Daily,
            TodoRepeat::Weekly,
            TodoRepeat::Monthly,
            TodoRepeat::Yearly,
        ][pick(5) as usize];
        let mut day = anchor;
        if freq != TodoRepeat::None {
            let s = series(&anchor.to_string(), freq, 1 + pick(3) as u8, &[]);
            day = s.rule().unwrap().nth(pick(3)).unwrap();
            c.repeat = Some(s);
        }
        c.time = match pick(3) {
            0 => Time::AllDay {
                start: day,
                end: day,
            },
            1 => Time::Timed {
                start: day.and_hms_opt(10, 0, 0).unwrap(),
                end: day.and_hms_opt(12, 0, 0).unwrap(),
            },
            _ => Time::Todo {
                day: Some(day),
                clock: None,
            },
        };
        c
    };
    for i in 0..2000 {
        let mut base = content();
        let ours = content();
        let theirs = content();
        // 独立生成的日期很少相同，特意让其中一组保持基准值。
        if i % 3 != 0 {
            base.repeat = None;
            base.time = if i % 3 == 1 { ours.time } else { theirs.time };
        }
        for c in [&base, &ours, &theirs] {
            write(c);
        }
        let m = merge(&base, &ours, &ReadBack::from(theirs.clone()));
        write(&m.new_base);
        let (mut left, mut right) = (ours, theirs);
        for f in m.to_aio {
            f.copy(&m.new_base, &mut left);
        }
        for f in m.to_system {
            f.copy(&m.new_base, &mut right);
        }
        assert_eq!(left, m.new_base);
        assert_eq!(right, m.new_base);
    }
}

mod engine;
mod execution;

#[test]
fn t51_t52_t53_five_years_for_both_special_kinds() {
    for kind in [SpecialDayKind::Birthday, SpecialDayKind::Anniversary] {
        for yearly in [false, true] {
            let mut c = birthday();
            let first = date("2024-02-29");
            c.time = Time::Special { kind, day: first };
            if !yearly {
                c.repeat = None;
            }
            let w = write(&c);
            let actual: Vec<_> = first
                .iter_days()
                .take_while(|d| *d < date("2029-02-28"))
                .filter(|day| {
                    w.entry
                        .rrule
                        .as_ref()
                        .map_or(*day == first, |rr| expands(rr, first, *day))
                })
                .collect();
            let mut expected = vec![first];
            if yearly {
                expected.extend(["2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"].map(date));
            }
            assert_eq!(actual, expected);
            assert_eq!(
                w.entry.title,
                if kind == SpecialDayKind::Birthday {
                    "小明的生日"
                } else {
                    "小明"
                }
            );
            roundtrip(&c);
        }
    }
}
