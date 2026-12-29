use super::*;

fn update(
    current: &SystemEntry,
    c: &Content,
    fields: &[Field],
    notes: &[Note],
) -> Option<EntryWrite> {
    let m = Merge {
        new_base: c.clone(),
        to_system: fields.to_vec(),
        to_aio: vec![],
        conflicts: vec![],
        notes: notes.to_vec(),
    };
    entry_update(current, &write(c), &m).unwrap()
}

#[test]
fn only_selected_fields_change() {
    let mut e = saved(write(&variant(1)));
    e.title = "日".repeat(600);
    e.location = Some("第一行\r\n第二行".into());
    e.timezone = "Asia/Tokyo".into();
    e.duration = Some("PT2H".into());
    e.rrule = Some("rrule:freq=daily;wkst=mo".into());
    let c = variant(3);
    for fields in [&[][..], &[Field::Reminders]] {
        assert!(update(&e, &c, fields, &[]).is_none());
    }
    for field in [Field::Location, Field::Title] {
        let w = update(&e, &c, &[field, Field::Reminders], &[]).unwrap();
        assert_eq!(
            w.title,
            if field == Field::Title {
                c.title.clone()
            } else {
                e.title.clone()
            }
        );
        assert_eq!(
            w.location,
            if field == Field::Location {
                Some(c.location.clone())
            } else {
                e.location.clone()
            }
        );
        assert_eq!((w.begin, w.end), (e.begin, e.end));
        assert_eq!(w.duration, e.duration);
        assert_eq!(w.rrule, e.rrule);
        assert_eq!(w.timezone, e.timezone);
    }
    e.rrule = Some("FREQ=DAILY;COUNT=5".into());
    let notes = [Note::UnsupportedRule];
    assert!(update(&e, &c, &[Field::Time, Field::Repeat], &notes).is_none());
    let w = update(
        &e,
        &c,
        &[Field::Location, Field::Time, Field::Repeat],
        &notes,
    )
    .unwrap();
    assert_eq!(w.begin, e.begin);
    assert_eq!(w.rrule, e.rrule);
    assert_eq!(w.duration, e.duration);
    assert_eq!(w.timezone, e.timezone);
    assert_eq!(w.location, Some(c.location));
}

#[test]
fn preserve_todo_duration_and_convert_end_only_when_needed() {
    let mut e = saved(write(&sample()));
    e.end = Some(e.begin + 7200000);
    e.timezone = "Asia/Tokyo".into();
    let mut c = variant(1);
    c.repeat = None;
    let w = update(&e, &c, &[Field::Time], &[]).unwrap();
    assert_eq!(w.begin, write(&c).entry.begin);
    assert_eq!(w.end, Some(w.begin + 7200000));
    assert_eq!(w.timezone, "Asia/Shanghai");
    let recurring = variant(1);
    let w = update(&e, &recurring, &[Field::Repeat], &[]).unwrap();
    assert_eq!(w.begin, e.begin);
    assert_eq!(w.timezone, e.timezone);
    assert_eq!(w.end, None);
    assert_eq!(w.duration.as_deref(), Some("PT7200S"));
    assert_eq!(w.rrule, write(&recurring).entry.rrule);
    e.rrule = Some("FREQ=DAILY".into());
    e.end = None;
    e.duration = Some("PT2H".into());
    let w = update(&e, &variant(2), &[Field::Time], &[]).unwrap();
    assert_eq!(w.rrule, e.rrule);
    assert_eq!(w.duration, e.duration);
    assert_eq!(w.end, None);
    let w = update(&e, &c, &[Field::Time, Field::Repeat], &[]).unwrap();
    assert_eq!(w.end, Some(w.begin + 7200000));
    assert_eq!((w.duration, w.rrule), (None, None));
    let d = date("2027-01-01");
    c.time = Time::Todo {
        day: Some(d),
        clock: None,
    };
    let w = update(&e, &c, &[Field::Time, Field::Repeat], &[]).unwrap();
    assert_eq!(w.end, Some(w.begin + 86400000));
    let mut allday = saved(write(&c));
    allday.end = Some(allday.begin + 2 * 86400000);
    let w = update(&allday, &sample(), &[Field::Time], &[]).unwrap();
    assert_eq!(w.end, Some(w.begin + 1800000));
    c.time = Time::Timed {
        start: d.and_hms_opt(1, 0, 0).unwrap(),
        end: d.and_hms_opt(4, 0, 0).unwrap(),
    };
    let w = update(&e, &c, &[Field::Time, Field::Repeat], &[]).unwrap();
    assert_eq!(w.end, Some(w.begin + 10800000));
}

fn reminder(id: &str, minutes: i64) -> SystemReminder {
    SystemReminder {
        id: id.into(),
        minutes,
        alert: true,
    }
}

#[test]
fn reminder_delta_respects_ownership_and_existing_minutes() {
    let current = [
        reminder("a", 15),
        reminder("b", 120),
        reminder("user", 30),
        reminder("u", 120),
        SystemReminder {
            alert: false,
            ..reminder("email", 60)
        },
        reminder("dup", 15),
    ];
    let ids = ["a".into(), "b".into(), "email".into(), "dup".into()];
    let delta = reminder_delta(&current, &ids, &[15, 15, 30, -540, -540]);
    assert_eq!(delta.add, vec![-540]);
    assert_eq!(delta.remove, vec!["b", "dup"]);
    let empty = reminder_delta(&current, &[], &[30, 120]);
    assert!(empty.add.is_empty() && empty.remove.is_empty());
}

#[test]
fn retry_and_peer_delay_boundaries() {
    for (failures, minutes) in [(1, 1), (2, 5), (3, 30)] {
        assert_eq!(
            retry_after_failure(failures, now()),
            Retry::At(now() + Duration::minutes(minutes))
        );
    }
    for n in [4, 5, u32::MAX] {
        assert_eq!(retry_after_failure(n, now()), Retry::Foreground);
    }
    assert!(write_due(Change::Local, now()));
    let change = Change::Remote { received_at: now() };
    assert!(!write_due(change, now() + Duration::seconds(599)));
    assert!(write_due(change, now() + Duration::minutes(10)));
}

const MARK: &str = "aiolist://system/1?item=2";

fn decide(found: &[Found<'_>], coord: Coordination<'_>, at: DateTime<Utc>) -> Creation {
    creation("5", MARK, &write(&sample()).entry, found, coord, at)
}

#[test]
fn crash_before_insert_retries_once() {
    assert_eq!(
        decide(&[], Coordination::Standalone, now()),
        Creation::Insert
    );
}

#[test]
fn crash_after_insert_claims_even_if_content_changed() {
    let mut e = saved(write(&variant(3)));
    let claim = Creation::Claim {
        event_id: "7".into(),
        remove: vec![],
    };
    assert_eq!(
        decide(
            &[Found {
                entry: &e,
                server_seq: None
            }],
            Coordination::Standalone,
            now()
        ),
        claim
    );
    e.calendar_id = "wrong".into();
    assert_eq!(
        decide(
            &[Found {
                entry: &e,
                server_seq: None
            }],
            Coordination::Standalone,
            now()
        ),
        Creation::Insert
    );
}

fn registration(device: &str, server_seq: u64, minutes: i64, takeover: bool) -> Registration<'_> {
    Registration {
        device,
        server_seq,
        registered_at: now() + Duration::minutes(minutes),
        takeover,
    }
}

#[test]
fn server_order_and_takeover_require_new_registration() {
    let at = now() + Duration::hours(24);
    let regs = [
        registration("B", 7, 0, false),
        registration("A", 3, 0, false),
        registration("B", 9, 1440, true),
        registration("C", 10, 1440, true),
    ];
    let choose = |device, n, t| {
        decide(
            &[],
            Coordination::Synced {
                device,
                registrations: &regs[..n],
            },
            t,
        )
    };
    assert_eq!(decide(&[], Coordination::Offline, now()), Creation::Wait);
    assert_eq!(choose("A", 0, now()), Creation::Register);
    assert_eq!(choose("A", 2, now()), Creation::Insert);
    assert_eq!(choose("B", 2, at - Duration::seconds(1)), Creation::Wait);
    assert_eq!(choose("B", 2, at), Creation::RegisterTakeover);
    assert_eq!(choose("A", 4, at), Creation::Wait);
    assert_eq!(choose("B", 4, at), Creation::Insert);
    assert_eq!(choose("C", 4, at), Creation::Wait);
    assert_eq!(choose("B", 4, now()), Creation::Wait);
}

#[test]
fn keep_first_registered_not_first_returned() {
    let b = saved(write(&sample()));
    let mut a = b.clone();
    a.event_id = "20".into();
    a.marker = Some("aiolist://system/8?item=2".into());
    let mut other = a.clone();
    other.event_id = "30".into();
    other.marker = Some("aiolist://system/1?item=20".into());
    let found = [
        Found {
            entry: &b,
            server_seq: Some(7),
        },
        Found {
            entry: &a,
            server_seq: Some(3),
        },
        Found {
            entry: &other,
            server_seq: Some(1),
        },
    ];
    let coord = Coordination::Synced {
        device: "B",
        registrations: &[],
    };
    assert_eq!(
        decide(&found, coord, now()),
        Creation::Claim {
            event_id: "20".into(),
            remove: vec!["7".to_string()]
        }
    );
    assert_eq!(
        decide(&found, Coordination::Standalone, now()),
        Creation::Claim {
            event_id: "7".into(),
            remove: vec![]
        }
    );
    let ambiguous = [
        found[0],
        Found {
            entry: &a,
            server_seq: None,
        },
    ];
    assert_eq!(decide(&ambiguous, coord, now()), Creation::Review);
}

#[test]
fn missing_marker_only_claims_unique_exact_match() {
    let mut e = saved(write(&sample()));
    e.marker = None;
    let mut f = e.clone();
    f.event_id = "8".into();
    let coord = Coordination::Synced {
        device: "B",
        registrations: &[],
    };
    let one = Found {
        entry: &e,
        server_seq: None,
    };
    let claim = Creation::Claim {
        event_id: "7".into(),
        remove: vec![],
    };
    assert_eq!(decide(&[one], coord, now()), claim);
    assert_eq!(
        decide(
            &[
                one,
                Found {
                    entry: &f,
                    server_seq: None
                }
            ],
            coord,
            now()
        ),
        Creation::Review
    );
    f.end = f.end.map(|v| v + 1);
    assert_eq!(
        decide(
            &[
                one,
                Found {
                    entry: &f,
                    server_seq: None
                }
            ],
            coord,
            now()
        ),
        claim
    );
    assert_eq!(
        decide(
            &[Found {
                entry: &f,
                server_seq: None
            }],
            coord,
            now()
        ),
        Creation::Register
    );
}

#[test]
fn completion_only_changes_pending_managed_alerts_of_requested_occurrence() {
    let start = now() + Duration::minutes(10);
    let current = [
        reminder("past", 20),
        reminder("now", 10),
        reminder("mine", 5),
        reminder("user", 3),
    ];
    let ids = ["past".into(), "now".into(), "mine".into()];
    for target in [
        ReminderTarget::Single,
        ReminderTarget::Occurrence {
            original_begin: 1234,
        },
    ] {
        let job = Completion {
            target,
            start,
            done: true,
        };
        let change = completion_reminders(job, &current, &ids, &[20, 10, 5], now()).unwrap();
        assert_eq!(change.target, target);
        assert_eq!(change.delta.remove, vec!["mine"]);
        assert!(change.delta.add.is_empty());
        let undo = Completion { done: false, ..job };
        let change = completion_reminders(undo, &current[..2], &ids, &[20, 10, 5], now()).unwrap();
        assert_eq!(change.target, target);
        assert_eq!(change.delta.add, vec![5]);
        assert!(change.delta.remove.is_empty());
        assert!(completion_reminders(job, &current, &ids, &[20, 10, 5], start).is_none());
        let all_day = Completion {
            start: now() - Duration::hours(8),
            ..undo
        };
        assert_eq!(
            completion_reminders(all_day, &[], &[], &[-540, 0], now())
                .unwrap()
                .delta
                .add,
            vec![-540]
        );
    }
}

#[test]
fn local_deletion_only_unlinks_guest_events() {
    let mut e = saved(write(&sample()));
    assert_eq!(local_deletion(&e), LocalDeletion::CheckGuard);
    e.has_guests = true;
    for marker in [e.marker.clone(), None] {
        e.marker = marker;
        let LocalDeletion::UnlinkOnly { reason } = local_deletion(&e) else {
            panic!("带参与人的日程必须保留在系统日历里");
        };
        assert!(
            reason.contains("参与人") && reason.contains("通知") && reason.contains("系统日历")
        );
    }
}

#[test]
fn duplicate_cleanup_never_removes_guest_event() {
    let keep = saved(write(&sample()));
    let mut guest = keep.clone();
    guest.has_guests = true;
    guest.event_id = "8".into();
    let found = [
        Found {
            entry: &keep,
            server_seq: Some(1),
        },
        Found {
            entry: &guest,
            server_seq: Some(2),
        },
    ];
    assert_eq!(
        decide(&found, Coordination::Standalone, now()),
        Creation::Review
    );
}
