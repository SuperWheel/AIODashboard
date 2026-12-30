use super::*;
use serde_json::{json, Value};

fn open(session: &Session, e: &Engine<FixedOffset>, id: &str, begin: i64) -> Value {
    session
        .perform(e, Request::Detail(id.into(), calendar().id, begin))
        .unwrap()
}

#[test]
fn t1_detail_uses_phone_time_and_inclusive_midnight() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let id = p.state().put(&sample());
    let begin = p.event(&id).begin;
    p.state().row(&id).timezone = "Europe/Berlin".into();
    p.state().row(&id).end = Some(begin + 300_000);
    let v = open(&s, &a.engine(&p), &id, begin);
    assert_eq!(
        v["form"],
        json!({"title":"小明","location":"一楼","all_day":false,
        "start_day":"2027-01-01","end_day":"2027-01-01","start_time":"23:55","end_time":"00:00",
        "repeat":"none","repeat_interval":1,"repeat_weekdays":[],"reminders":[0,15,1440]})
    );
    assert_eq!(v["can_edit"], true);
    assert_eq!(v["edit_reason"], Value::Null);
}

#[test]
fn t35_actions_edit_needs_confirmation_and_keeps_card_in_memory() {
    use crate::{actions, assistant_service as svc, connectors};
    use dashboard_domain::{Actor, AssistantSource, DraftPayload};
    use std::sync::Arc;
    let a = Local::new(0);
    let c = &a.db;
    let p = Arc::new(Phone::new());
    actions::calendar::TEST_PHONE.with_borrow_mut(|v| *v = Some(p.clone()));
    let mut content = sample();
    content.repeat = Some(series("2027-01-01", TodoRepeat::Daily, 1, &[]));
    let id = p.state().put(&content);
    let root = p.event(&id);
    let day = DateTime::from_timestamp_millis(root.begin)
        .unwrap()
        .with_timezone(&chrono::Local)
        .date_naive();
    connectors::set(
        c,
        Some(p.as_ref()),
        "system_calendar",
        serde_json::from_value(json!({"show":true,"assistant":true,"calendars":["5"]})).unwrap(),
    )
    .unwrap();
    let mut refs = actions::new_refs(&svc::todo_brief(c).unwrap());
    actions::query(c, &mut refs, "system_calendar.agenda", json!({"day":day})).unwrap();
    let args = json!({"target":"c1","title":"私人会议","location":"二楼","schedule":{"start":{"day":day,"time":"11:15"},"end":{"day":day,"time":"12:00"}},"reminders":[5]});
    let propose = || {
        let svc::Proposal::Card(d) = svc::propose(
            c,
            &refs,
            json!({"actions":[{"action":"system_calendar.edit","args":args}]}),
        )
        .unwrap()
        .proposal
        else {
            panic!()
        };
        d
    };
    p.state().row(&id).has_guests = true;
    assert!(
        matches!(propose().payload(), DraftPayload::Blocked{reason,..} if reason.contains("有其他参与人，请在日历页打开这条日程修改"))
    );
    p.state().row(&id).has_guests = false;
    p.state().cal.writable = false;
    assert!(
        matches!(propose().payload(), DraftPayload::Blocked{reason,..} if reason.contains("只读"))
    );
    p.state().cal.writable = true;
    let card = propose();
    assert!(actions::calendar::is_calendar(card.payload()));
    let fields = &card.payload().items()[0].fields;
    assert!(fields.iter().any(|f| f.text.contains("只这一次")));
    for key in ["title", "location", "schedule", "reminders"] {
        let field = fields.iter().find(|v| v.key == key).unwrap();
        if key == "reminders" {
            assert_eq!(field.field_type, "choice");
        }
        assert!(field.before_text.is_some());
        assert_ne!(field.before, field.value);
    }
    assert!(matches!(
        actions::run(c, "system_calendar.edit", args.clone(), Actor::User),
        Err(CoreError::PermissionDenied(_))
    ));
    let turn = svc::start_turn(c, None, "改这条日程", AssistantSource::Typed).unwrap();
    let reply = svc::save_reply(c, &turn.message_id, "请确认", Some(card), vec![], None).unwrap();
    let stored = json!(svc::session_metadata(c, &reply.session_id).unwrap()).to_string();
    assert!(!stored.contains("私人会议") && !stored.contains("二楼"));
    let loaded = svc::load_session(c, &reply.session_id).unwrap();
    let d = loaded.messages[1].draft.as_ref().unwrap();
    let item = &d.payload.items()[0];
    assert!(item.fields.iter().any(|v| v.text == "私人会议"));
    assert_eq!(p.writes(), 0);
    svc::confirm(c, &d.draft_id, std::slice::from_ref(&item.item_id)).unwrap();
    assert_eq!(p.event(&id), root);
    let child = p.event("2");
    assert_eq!(child.title, "私人会议");
    assert_eq!(child.location.as_deref(), Some("二楼"));
    assert_eq!(child.reminders[0].minutes, 5);
    assert_eq!(child.end.unwrap() - child.begin, 45 * 60_000);
    actions::calendar::TEST_PHONE.with_borrow_mut(|v| *v = None);
}

fn token(v: &Value) -> String {
    v["token"].as_str().unwrap().into()
}

fn edit(v: &Value, scope: &str, patch: Value, guests_confirmed: bool) -> Request {
    let mut form = v["form"].clone();
    for (k, x) in patch.as_object().unwrap() {
        form[k] = x.clone();
    }
    Request::Edit {
        token: token(v),
        scope: scope.into(),
        form: serde_json::from_value(form).unwrap(),
        guests_confirmed,
    }
}

#[test]
fn t1_only_changed_fields_are_written_and_read_back() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let id = p.state().put(&sample());
    let mut expected = p.event(&id);
    let save = |patch| {
        let v = open(&s, &e, &id, p.event(&id).begin);
        let r = edit(&v, "series", patch, false);
        assert!(r.mutates());
        s.perform(&e, r).unwrap()
    };
    let saved = json!({"saved":true,"changed":[]});
    assert_eq!(save(json!({"title":"新日程"})), saved);
    expected.title = "新日程".into();
    assert_eq!(p.event(&id), expected);
    assert_eq!(save(json!({"location":""})), saved);
    expected.location = None;
    assert_eq!(p.event(&id), expected);
    assert_eq!(
        save(json!({"start_time":"23:50","end_time":"00:15"})),
        saved
    );
    expected.begin -= 300_000;
    expected.end = Some(expected.begin + 25 * 60_000);
    assert_eq!(p.event(&id), expected);
    assert_eq!(save(json!({"repeat":"daily","repeat_interval":2})), saved);
    expected.rrule = Some("FREQ=DAILY;INTERVAL=2".into());
    expected.duration = Some("PT1500S".into());
    expected.end = None;
    assert_eq!(p.event(&id), expected);
    assert_eq!(save(json!({"repeat":"none","repeat_interval":1})), saved);
    expected.rrule = None;
    expected.duration = None;
    expected.end = Some(expected.begin + 25 * 60_000);
    assert_eq!(p.event(&id), expected);
    assert_eq!(save(json!({"reminders":[]})), saved);
    expected.reminders.clear();
    assert_eq!(p.event(&id), expected);
    assert_eq!(
        save(json!({"all_day":true,"start_time":null,"end_time":null})),
        saved
    );
    expected.begin = date("2027-01-01")
        .and_time(NaiveTime::MIN)
        .and_utc()
        .timestamp_millis();
    expected.end = Some(expected.begin + 2 * 86_400_000);
    expected.all_day = true;
    expected.timezone = "UTC".into();
    assert_eq!(p.event(&id), expected);
    assert_eq!(p.writes(), 7);
    assert_eq!(p.state().updates, 6);
    assert!(a.items.rows.borrow().is_empty() && a.links().is_empty());
    p.state().rewrite_title = true;
    assert_eq!(save(json!({"title":"重写"}))["changed"], json!(["title"]));
}

#[test]
fn t2_t3_noop_stale_reused_and_expired_tokens_never_write() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let id = p.state().put(&sample());
    let detail = || open(&s, &e, &id, p.event(&id).begin);
    let v = detail();
    p.state().view_only = true;
    assert_eq!(
        s.perform(&e, edit(&v, "series", json!({}), false)).unwrap(),
        json!({"saved":true,"changed":[]})
    );
    let stale = |v: &Value| {
        assert!(
            matches!(s.perform(&e,edit(v,"series",json!({"title":"改"}),false)),Err(CoreError::Conflict(m)) if m=="preview_changed")
        )
    };
    stale(&v);
    let v = detail();
    p.state().row(&id).location = None;
    stale(&v);
    let v = detail();
    s.expire_event(&token(&v));
    stale(&v);
    assert_eq!(p.state().asked, 0);
    assert_eq!(p.writes(), 0);
}

fn repeating(p: &Phone) -> (String, i64) {
    let mut content = sample();
    content.repeat = Some(series("2027-01-01", TodoRepeat::Daily, 1, &[]));
    let id = p.state().put(&content);
    let at = p.event(&id).begin + 7 * 86_400_000;
    p.state().instance = Some((id.clone(), at));
    (id, at)
}

#[test]
fn t4_series_moves_by_local_days_and_once_reuses_exception() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let (id, at) = repeating(&p);
    let v = open(&s, &e, &id, at);
    assert_eq!(v["form"]["start_day"], "2027-01-08");
    assert_eq!(v["form"]["end_day"], "2027-01-09");
    let original = p.event(&id);
    assert!(s
        .perform(&e, edit(&v, "once", json!({"repeat":"monthly"}), false))
        .is_err());
    assert_eq!(p.writes(), 0);
    let v = open(&s, &e, &id, at);
    let patch = json!({"title":"特例","location":"三楼","reminders":[10]});
    assert_eq!(
        s.perform(&e, edit(&v, "once", patch, false)).unwrap()["changed"],
        json!([])
    );
    assert_eq!(p.event(&id), original);
    let child = p.event("2");
    assert_eq!(child.original_id.as_ref(), Some(&id));
    assert_eq!(child.original_begin, Some(at));
    assert_eq!(child.rrule, None);
    assert_eq!(child.title, "特例");
    assert_eq!(child.reminders[0].minutes, 10);
    let v = open(&s, &e, &id, at);
    s.perform(&e, edit(&v, "once", json!({"location":"四楼"}), false))
        .unwrap();
    assert_eq!(p.state().events.len(), 2);
    assert_eq!(p.event("2").title, "特例");
    assert_eq!(p.event("2").location.as_deref(), Some("四楼"));
    let v = open(&s, &e, &id, at);
    let patch = json!({"start_day":"2027-01-10","start_time":"11:00","end_day":"2027-01-10","end_time":"12:00"});
    assert_eq!(
        s.perform(&e, edit(&v, "series", patch, false)).unwrap()["changed"],
        json!([])
    );
    let after = p.event(&id);
    assert_eq!(
        after.begin,
        east()
            .with_ymd_and_hms(2027, 1, 3, 11, 0, 0)
            .unwrap()
            .timestamp_millis()
    );
    assert_eq!(after.duration.as_deref(), Some("PT3600S"));
    assert_eq!(after.rrule, original.rrule);
    assert_eq!(after.timezone, original.timezone);
}

#[test]
fn local_once_edits_a_standalone_event_and_keeps_the_rest_of_the_series() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    p.state().no_sync_id = true;
    let (id, at) = repeating(&p);
    let mut original = p.event(&id);
    let v = open(&s, &e, &id, at);
    let patch = json!({"title":"本次会议","location":"三楼","start_time":"23:45","reminders":[10]});
    assert_eq!(
        s.perform(&e, edit(&v, "once", patch, false)).unwrap(),
        json!({"saved":true,"changed":[]})
    );
    original.exdate = Some("20270108T155500Z".into());
    assert_eq!(p.event(&id), original);
    assert_eq!(open(&s, &e, &id, original.begin)["rule_locked"], true);
    assert_eq!(p.state().events.len(), 2);
    let child = p.event("2");
    assert_eq!(child.original_id, None);
    assert_eq!(child.original_begin, None);
    assert_eq!(child.marker, None);
    assert_eq!(child.rrule, None);
    assert_eq!(child.rdate, None);
    assert_eq!(child.exdate, None);
    assert_eq!(child.title, "本次会议");
    assert_eq!(child.location.as_deref(), Some("三楼"));
    assert_eq!(child.begin, at - 600_000);
    assert_eq!(child.end, Some(at + 1_800_000));
    assert_eq!(child.reminders.len(), 1);
    assert_eq!(child.reminders[0].minutes, 10);
    assert!(p
        .instances(at, at + 1, &[calendar().id])
        .unwrap()
        .is_empty());
}

#[test]
fn once_deletion_excludes_local_date_or_cancels_synced_exception() {
    for local in [true, false] {
        let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
        let e = a.engine(&p);
        p.state().no_sync_id = local;
        let (id, at) = repeating(&p);
        if local {
            p.state().row(&id).exdate = Some("20270103T155500Z".into());
        }
        let mut original = p.event(&id);
        let v = open(&s, &e, &id, at);
        assert_eq!(
            s.perform(&e, Request::Delete(token(&v), "once".into(), false))
                .unwrap()["deleted"],
            true
        );
        if local {
            original.exdate = Some("20270103T155500Z\n20270108T155500Z".into());
            assert_eq!(p.state().events.len(), 1);
            assert!(p
                .instances(at, at + 1, &[calendar().id])
                .unwrap()
                .is_empty());
        } else {
            let child = p.event("2");
            assert_eq!(child.original_id.as_ref(), Some(&id));
            assert_eq!(child.original_begin, Some(at));
            assert!(child.cancelled);
        }
        assert_eq!(p.event(&id), original);
    }
}

#[test]
fn local_once_requires_guest_confirmation_before_excluding_the_date() {
    for delete in [false, true] {
        let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
        let e = a.engine(&p);
        p.state().no_sync_id = true;
        let (id, at) = repeating(&p);
        p.state().row(&id).has_guests = true;
        let v = open(&s, &e, &id, at);
        let request = |confirmed| {
            if delete {
                Request::Delete(token(&v), "once".into(), confirmed)
            } else {
                edit(&v, "once", json!({"title":"会议"}), confirmed)
            }
        };
        assert_eq!(
            s.perform(&e, request(false)).unwrap()["reason"],
            "calendar_guests"
        );
        assert_eq!(p.writes(), 0);
        assert_eq!(p.event(&id).exdate, None);
        assert_eq!(
            s.perform(&e, request(true)).unwrap()[if delete { "deleted" } else { "saved" }],
            true
        );
        assert_eq!(p.event(&id).exdate.as_deref(), Some("20270108T155500Z"));
        if !delete {
            assert!(p.event("2").has_guests);
        }
    }
}

#[test]
fn t5_locked_rule_allows_series_text_and_once_time() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let (id, at) = repeating(&p);
    p.state().row(&id).rrule = Some("FREQ=DAILY;UNTIL=20270201T000000Z".into());
    let mut expected = p.event(&id);
    let detail = || open(&s, &e, &id, at);
    assert_eq!(detail()["rule_locked"], true);
    for patch in [json!({"start_time":"22:00"}), json!({"repeat":"daily"})] {
        assert!(
            matches!(s.perform(&e,edit(&detail(),"series",patch,false)),Err(CoreError::Validation(m)) if m=="rule_locked")
        );
    }
    assert_eq!(p.writes(), 0);
    s.perform(
        &e,
        edit(&detail(), "series", json!({"title":"改名"}), false),
    )
    .unwrap();
    expected.title = "改名".into();
    assert_eq!(p.event(&id), expected);
    s.perform(
        &e,
        edit(&detail(), "once", json!({"start_time":"22:00"}), false),
    )
    .unwrap();
    assert_eq!(p.event("2").begin, at - 115 * 60_000);
    assert_eq!(p.event(&id), expected);
}

#[test]
fn t6_readonly_and_write_permission() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let id = p.state().put(&sample());
    let detail = || open(&s, &e, &id, p.event(&id).begin);
    let save = || {
        s.perform(
            &e,
            edit(&detail(), "series", json!({"location":"楼下"}), false),
        )
        .unwrap()
    };
    p.state().cal.writable = false;
    p.state().view_only = true;
    let v = detail();
    assert_eq!(v["edit_reason"], "calendar_readonly");
    assert_eq!(v["can_edit"], false);
    assert_eq!(save()["reason"], "calendar_readonly");
    assert_eq!(p.state().asked, 0);
    p.state().cal.writable = true;
    assert_eq!(save()["reason"], "calendar_permission");
    assert_eq!(p.state().asked, 1);
    assert_eq!(p.writes(), 0);
    p.state().grants = true;
    assert_eq!(save()["saved"], true);
    assert_eq!(p.state().asked, 2);
}

#[test]
fn t7_lock_unrepresentable_alerts_and_keep_other_methods() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let mut content = sample();
    let day = date("2027-01-01");
    content.time = Time::AllDay {
        start: day,
        end: day,
    };
    let id = p.state().put(&content);
    let detail = || open(&s, &e, &id, p.event(&id).begin);
    let mail = SystemReminder {
        id: "mail".into(),
        minutes: -510,
        alert: false,
    };
    p.state().row(&id).reminders.push(mail.clone());
    let valid = p.event(&id).reminders;
    for extra in [vec![-600], vec![-1], vec![0, 1, 2]] {
        p.state().row(&id).reminders = valid.clone();
        for m in extra {
            p.state().row(&id).reminders.push(SystemReminder {
                id: m.to_string(),
                minutes: m,
                alert: true,
            });
        }
        let v = detail();
        assert_eq!(v["remind_locked"], true);
        assert_eq!(v["form"]["reminders"][0], 0);
        assert!(s
            .perform(&e, edit(&v, "series", json!({"reminders":[]}), false))
            .is_err());
        let original = p.event(&id).reminders;
        s.perform(
            &e,
            edit(
                &detail(),
                "series",
                json!({"title":format!("第{}次",p.writes())}),
                false,
            ),
        )
        .unwrap();
        assert_eq!(p.event(&id).reminders, original);
    }
    p.state().row(&id).reminders = valid;
    let v = detail();
    assert_eq!(v["remind_locked"], false);
    assert_eq!(v["form"]["reminders"], json!([0, 15, 1440]));
    s.perform(&e, edit(&v, "series", json!({"reminders":[30]}), false))
        .unwrap();
    let alerts = p.event(&id).reminders;
    assert!(alerts.contains(&mail));
    assert!(alerts.iter().any(|r| r.alert && r.minutes == -510));
}

#[test]
fn t8_guest_confirmation_retries_same_token_for_edit_and_delete() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let id = p.state().put(&sample());
    p.state().row(&id).has_guests = true;
    for delete in [false, true] {
        let v = open(&s, &e, &id, p.event(&id).begin);
        assert_eq!(v["can_edit"], true);
        assert_eq!(v["can_delete"], true);
        let request = |confirmed| {
            if delete {
                Request::Delete(token(&v), "series".into(), confirmed)
            } else {
                edit(&v, "series", json!({"title":"会议"}), confirmed)
            }
        };
        let before = p.writes();
        assert_eq!(
            s.perform(&e, request(false)).unwrap()["reason"],
            "calendar_guests"
        );
        assert_eq!(p.writes(), before);
        assert_eq!(
            s.perform(&e, request(true)).unwrap()[if delete { "deleted" } else { "saved" }],
            true
        );
        assert_eq!(p.writes(), before + 1);
        assert!(s.perform(&e, request(true)).is_err());
    }
}

#[test]
fn t9_only_explicit_confirmations_authorize_guests() {
    let mut e = saved(write(&sample()));
    let c = calendar();
    e.has_guests = true;
    let mut g = seen_guard(&c, &e).unwrap();
    g.guests_confirmed = true;
    assert!(!allowed(Converted::Update, &g, (&c, &e)));
    assert!(!allowed(Converted::RemoveOwnReminders, &g, (&c, &e)));
    assert!(!allowed(
        ConfirmedEdit::by_user(&g, false).unwrap(),
        &g,
        (&c, &e)
    ));
    assert!(!allowed(
        ConfirmedDelete::by_user(&g, false).unwrap(),
        &g,
        (&c, &e)
    ));
    g.proof = Proof::Marker(e.marker.clone().unwrap());
    assert!(ConfirmedEdit::by_user(&g, true).is_none());
    assert!(ConfirmedDelete::by_user(&g, true).is_none());
    for action in [Automatic::Update, Automatic::Delete] {
        assert!(!allowed(action, g.written().unwrap(), (&c, &e)));
    }
}

#[test]
fn invalid_form_and_unknown_fields_are_rejected_before_writing() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let id = p.state().put(&sample());
    let detail = || open(&s, &e, &id, p.event(&id).begin);
    let mut form = detail()["form"].clone();
    form["guests_confirmed"] = json!(true);
    assert!(serde_json::from_value::<EventForm>(form).is_err());
    for patch in [
        json!({"title":"  "}),
        json!({"title":"字".repeat(501)}),
        json!({"end_day":"2026-12-31"}),
        json!({"repeat_interval":100}),
        json!({"repeat_weekdays":[0]}),
        json!({"reminders":[1,2,3,4,5,6]}),
    ] {
        assert!(matches!(
            s.perform(&e, edit(&detail(), "series", patch, false)),
            Err(CoreError::Validation(_))
        ));
    }
    assert_eq!(p.writes(), 0);
}

#[test]
fn editing_an_already_converted_event_preserves_link_and_private_audit() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let id = p.state().put(&sample());
    let event = p.event(&id);
    let v = open(&s, &e, &id, event.begin);
    let key = e.convert(&calendar(), &event, Scope::Series).unwrap();
    let link = a.links();
    assert_eq!(link[0].origin, "system");
    let out = s
        .perform(&e, edit(&v, "series", json!({"title":"仅留系统"}), false))
        .unwrap();
    assert_eq!(out["saved"], true);
    assert_eq!(p.event(&id).title, "仅留系统");
    assert_eq!(link, a.links());
    assert_eq!(a.items.item(&key.id).content.title, event.title);
    let logs = crate::list_activity(&a.db, 100, None).unwrap();
    assert_eq!(
        logs.iter()
            .filter(|r| r.action == "calendar.edit_original")
            .count(),
        1
    );
    assert!(!json!(logs).to_string().contains("仅留系统"));
}

#[test]
fn existing_exception_keeps_its_own_protected_reminders() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let (id, at) = repeating(&p);
    let g = seen_guard(&calendar(), &p.event(&id)).unwrap();
    let child = p.occurrence(&g, at).unwrap();
    p.state().row(&child).reminders.push(SystemReminder {
        id: "private".into(),
        minutes: -1,
        alert: true,
    });
    let original = p.event(&child);
    let v = open(&s, &e, &id, at);
    assert!(
        matches!(s.perform(&e, edit(&v,"once",json!({"title":"改名","reminders":[]}),false)),Err(CoreError::Validation(m)) if m=="remind_locked")
    );
    assert_eq!(p.event(&child), original);
    let v = open(&s, &e, &child, at);
    assert!(s
        .perform(&e, edit(&v, "series", json!({"repeat":"daily"}), false))
        .is_err());
    assert_eq!(p.event(&child), original);
}

#[test]
fn t4_moving_a_series_takes_its_weekdays_along() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    // 2027-01-01 是周五
    let (id, _) = repeating(&p);
    let set = |rule: &str, days: i64| {
        let mut st = p.state();
        let mut row = st.row(&id).clone();
        row.rrule = Some(rule.into());
        *st.row(&id) = row.clone();
        let at = row.begin + days * 86_400_000;
        st.instance = Some((id.clone(), at));
        at
    };
    let begin = p.event(&id).begin;
    let day = 86_400_000;
    // 打开第二周的那次，挪到后一天
    let at = set("FREQ=WEEKLY;BYDAY=FR", 7);
    let v = open(&s, &e, &id, at);
    let patch = json!({"start_day":"2027-01-09","end_day":"2027-01-10"});
    assert_eq!(
        s.perform(&e, edit(&v, "series", patch, false)).unwrap(),
        json!({"saved":true,"changed":[]})
    );
    assert_eq!(p.event(&id).begin, begin + day);
    assert_eq!(
        p.event(&id).rrule.as_deref(),
        Some("FREQ=WEEKLY;INTERVAL=1;WKST=MO;BYDAY=SA")
    );
    // 改成只有周一和周三：起点落到下一个周一
    let at = set("FREQ=WEEKLY;BYDAY=SA", 0);
    let v = open(&s, &e, &id, at);
    let patch = json!({"repeat_weekdays":[1,3]});
    assert_eq!(
        s.perform(&e, edit(&v, "series", patch, false)).unwrap()["changed"],
        json!([])
    );
    assert_eq!(p.event(&id).begin, begin + 3 * day);
    assert_eq!(
        p.event(&id).rrule.as_deref(),
        Some("FREQ=WEEKLY;INTERVAL=1;WKST=MO;BYDAY=MO,WE")
    );
    // 每月几号跟着走
    let at = set("FREQ=MONTHLY;BYMONTHDAY=4", 0);
    let v = open(&s, &e, &id, at);
    let patch = json!({"start_day":"2027-01-06","end_day":"2027-01-07"});
    s.perform(&e, edit(&v, "series", patch, false)).unwrap();
    assert_eq!(
        p.event(&id).rrule.as_deref(),
        Some("FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=6")
    );
}

#[test]
fn t39_dingtalk_precedes_guests_and_write_request() {
    let (a, p, s) = (Local::new(0), Phone::new(), Session::default());
    let e = a.engine(&p);
    let (id, begin) = repeating(&p);
    p.state().cal.account_type = "com.dingtalk".into();
    p.state().row(&id).has_guests = true;
    p.state().view_only = true;
    p.state().grants = true;
    let detail = || open(&s, &e, &id, begin);
    let v = detail();
    assert_eq!(v["dingtalk"], true);
    assert_eq!(v["edit_reason"], "calendar_dingtalk");
    assert_eq!(v["can_edit"], false);
    assert_eq!(v["can_delete"], false);
    for scope in ["series", "once"] {
        for confirmed in [false, true] {
            let edit = edit(
                &detail(),
                scope,
                json!({"title":"新标题","reminders":[5]}),
                confirmed,
            );
            assert_eq!(s.perform(&e, edit).unwrap()["reason"], "calendar_dingtalk");
            let delete = Request::Delete(token(&detail()), scope.into(), confirmed);
            assert_eq!(
                s.perform(&e, delete).unwrap()["reason"],
                "calendar_dingtalk"
            );
        }
    }
    let event = p.event(&id);
    let g = seen_guard(&p.state().cal, &event).unwrap();
    let r = e.delete_original(ConfirmedDelete::by_user(&g, true).unwrap(), Scope::Series);
    assert!(matches!(r,Err(CoreError::PermissionDenied(m)) if m=="calendar_dingtalk"));
    assert_eq!(p.state().asked, 0);
    assert_eq!(p.writes(), 0);
}

#[test]
fn t39_dingtalk_assistant_blocks_before_confirmation() {
    use crate::{actions, assistant_service as svc, connectors, todo_service};
    use dashboard_domain::Actor;
    use std::sync::Arc;
    let a = Local::new(0);
    let c = &a.db;
    let p = Arc::new(Phone::new());
    actions::calendar::TEST_PHONE.with_borrow_mut(|v| *v = Some(p.clone()));
    connectors::set(
        c,
        Some(p.as_ref()),
        "system_calendar",
        serde_json::from_value(json!({"show":true,"assistant":true,"calendars":["5"]})).unwrap(),
    )
    .unwrap();
    let input=serde_json::from_value(json!({"title":"本机日程","kind":"event","schedule":{"all_day":true,"start":{"day":crate::context_service::local_today()}}})).unwrap();
    todo_service::create(c, &input, Actor::User).unwrap();
    enable(&real(c, &p));
    let id = p.state().put(&sample());
    p.state().row(&id).has_guests = true;
    p.state().cal.dingtalk = true;
    let day = DateTime::from_timestamp_millis(p.event(&id).begin)
        .unwrap()
        .with_timezone(&chrono::Local)
        .date_naive();
    let mut refs = actions::new_refs(&svc::todo_brief(c).unwrap());
    actions::query(c, &mut refs, "system_calendar.agenda", json!({"day":day})).unwrap();
    for (name, args) in [
        (
            "system_calendar.edit",
            json!({"target":"c1","title":"会议"}),
        ),
        ("system_calendar.delete", json!({"targets":["c1"]})),
        ("system_calendar.export", json!({"targets":["t1"]})),
    ] {
        let svc::Proposal::Card(d) =
            svc::propose(c, &refs, json!({"actions":[{"action":name,"args":args}]}))
                .unwrap()
                .proposal
        else {
            panic!()
        };
        assert!(d.payload().items().is_empty());
        let reason = json!(d.payload())["reason"].as_str().unwrap().to_owned();
        if name == "system_calendar.export" {
            assert!(reason.contains("钉钉"));
        } else {
            assert_eq!(reason, "这是钉钉的日程，要修改请到钉钉里改");
        }
    }
    assert_eq!(p.writes(), 0);
    actions::calendar::TEST_PHONE.with_borrow_mut(|v| *v = None);
}
