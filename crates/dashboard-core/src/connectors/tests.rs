use super::calendar::convert;
use super::*;
use chrono::{FixedOffset, TimeZone, Utc};
use serde_json::json;
use std::sync::Mutex;

const DAY: &str = "2026-04-01";
const SECRET: &str = "PRIVATE_EVENT_314159";
const ID: &str = "9007199254740993";

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn ms(instant: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(instant)
        .unwrap()
        .timestamp_millis()
}

fn raw() -> RawInstance {
    RawInstance {
        event_id: "123".into(),
        calendar_id: ID.into(),
        title: SECRET.into(),
        location: Some("一楼".into()),
        all_day: true,
        begin: ms("2026-04-01T00:00:00Z"),
        end: ms("2026-04-02T00:00:00Z"),
        color: "#abcdef".into(),
    }
}

struct Phone {
    marker: Option<String>,
    access: Access,
    calendars: Vec<SystemCalendar>,
    events: Vec<RawInstance>,
    fail: bool,
    calls: Mutex<Vec<(i64, i64, Vec<String>)>>,
}

impl Phone {
    fn new() -> Self {
        Self {
            marker: None,
            access: Access::Granted,
            calendars: vec![SystemCalendar {
                id: ID.into(),
                account_type: "local".into(),
                account_name: "private-account".into(),
                name: "private-calendar".into(),
                color: "#abcdef".into(),
                writable: true,
                visible: true,
                primary: false,
                birthday: false,
                dingtalk: false,
            }],
            events: vec![raw()],
            fail: false,
            calls: Mutex::default(),
        }
    }
    fn patch(&self, c: &Connection, patch: serde_json::Value) -> CoreResult<ConnectorDetail> {
        set(
            c,
            Some(self),
            "system_calendar",
            serde_json::from_value(patch).unwrap(),
        )
    }
    fn select(&self, c: &Connection) {
        self.patch(c, json!({"show":true,"calendars":[ID]}))
            .unwrap();
    }
    fn read(&self, c: &Connection) -> CalendarRange {
        range(c, Some(self), DAY, DAY).unwrap()
    }
}

impl SystemBridge for Phone {
    fn markers(&self, _: &str) -> CoreResult<Vec<(String, String)>> {
        Ok(self
            .marker
            .iter()
            .map(|m| ("123".to_owned(), m.clone()))
            .collect())
    }
    fn calendar_access(&self) -> CoreResult<Access> {
        Ok(self.access)
    }
    fn calendars(&self) -> CoreResult<Vec<SystemCalendar>> {
        assert_eq!(self.access, Access::Granted);
        Ok(self.calendars.clone())
    }
    fn instances(
        &self,
        from_ms: i64,
        to_ms: i64,
        calendars: &[String],
    ) -> CoreResult<Vec<RawInstance>> {
        self.calls
            .lock()
            .unwrap()
            .push((from_ms, to_ms, calendars.to_vec()));
        if self.fail {
            return Err(CoreError::Unavailable(SECRET.into()));
        }
        Ok(self.events.clone())
    }
}

#[test]
fn t1_t2_registry_drives_list_and_desktop_has_no_bridge() {
    let c = db();
    let mut entries = registry();
    let mut fake = entries[0].clone();
    fake.id = "fake";
    fake.tools[0].name = "fake.read";
    entries.push(fake);
    let all = serde_json::to_value(list(&c, None, &entries).unwrap()).unwrap();
    assert_eq!(all[0]["state"], "mobile_only");
    assert_eq!(all[0]["note"], "只在手机上可用");
    assert_eq!(
        all[0]["permissions"],
        json!(["READ_CALENDAR", "WRITE_CALENDAR"])
    );
    assert_eq!(all[1]["state"], "unsupported");
    assert_eq!(all[1]["note"], "还不支持");
    assert_eq!(all[2]["id"], "fake");
    assert_eq!(all[2]["tools"][0]["name"], "fake.read");
    let tool = &all[0]["tools"][0];
    assert_eq!(tool["name"], "system_calendar.agenda");
    assert_eq!(tool["inputSchema"]["required"], json!(["day"]));
    assert_eq!(
        tool["annotations"],
        json!({"readOnlyHint":true,"destructiveHint":false})
    );
    assert_eq!(
        range(&c, None, DAY, DAY).unwrap().state,
        ConnectorState::MobileOnly
    );
}

#[test]
fn t4_all_day_is_utc_but_state_follows_local_today() {
    for offset in [8, -5] {
        let tz = FixedOffset::east_opt(offset * 3600).unwrap();
        let mut instance = raw();
        instance.end = ms("2026-04-04T00:00:00Z");
        for (day, expected) in [(31, "upcoming"), (1, "now"), (3, "now"), (4, "ended")] {
            let now = tz
                .with_ymd_and_hms(2026, if day == 31 { 3 } else { 4 }, day, 23, 59, 59)
                .unwrap();
            let e = convert(&instance, "私人", &now).unwrap();
            assert_eq!((&*e.start_day, &*e.end_day), (DAY, "2026-04-03"));
            assert_eq!((e.start_time, e.end_time), (None, None));
            assert_eq!(e.state, expected);
        }
        instance.end = instance.begin;
        assert_eq!(
            convert(&instance, "私人", &Utc::now().with_timezone(&tz))
                .unwrap()
                .end_day,
            DAY
        );
    }
}

#[test]
fn t4_local_midnight_is_exclusive_except_zero_length() {
    for offset in [8, -5] {
        let tz = FixedOffset::east_opt(offset * 3600).unwrap();
        let midnight = tz.with_ymd_and_hms(2026, 4, 2, 0, 0, 0).unwrap();
        let mut i = raw();
        i.all_day = false;
        i.end = midnight.timestamp_millis();
        i.begin = i.end - 3600000;
        let e = convert(&i, "私人", &midnight).unwrap();
        assert_eq!(
            (e.start_time.as_deref(), e.end_time.as_deref()),
            (Some("23:00"), Some("00:00"))
        );
        assert_eq!((&*e.start_day, &*e.end_day, e.state), (DAY, DAY, "ended"));
        i.end += 60000;
        let e = convert(&i, "私人", &midnight).unwrap();
        assert_eq!((&*e.end_day, e.state), ("2026-04-02", "now"));
        i.begin = midnight.timestamp_millis();
        i.end = i.begin;
        assert_eq!(
            convert(&i, "私人", &midnight).unwrap().end_day,
            "2026-04-02"
        );
    }
}

#[test]
fn t5_revalidate_each_identity_field_and_never_follow_a_reused_id() {
    let c = db();
    let mut p = Phone::new();
    p.select(&c);
    let saved = p.calendars[0].clone();
    for field in 0..4 {
        let mut changed = saved.clone();
        match field {
            0 => changed.id.push('2'),
            1 => changed.account_type.push('2'),
            2 => changed.account_name.push('2'),
            _ => changed.name.push('2'),
        }
        p.calendars = vec![changed];
        assert!(p.read(&c).events.is_empty());
        let settings = show(&c, Some(&p), "system_calendar").unwrap().settings;
        assert!(settings.needs_reselect);
        assert!(settings.calendars.is_empty());
    }
    assert!(p.calls.lock().unwrap().is_empty());
    assert!(p
        .patch(&c, json!({"assistant":true,"calendars":["missing"]}))
        .is_err());
    p.calendars = vec![saved];
    assert_eq!(p.read(&c).events.len(), 1);
    assert!(
        !show(&c, Some(&p), "system_calendar")
            .unwrap()
            .settings
            .assistant
    );
}

#[test]
fn t5_keep_valid_selection_when_one_account_changes() {
    let c = db();
    let mut p = Phone::new();
    let mut second = p.calendars[0].clone();
    second.id = "42".into();
    p.calendars.push(second);
    p.patch(&c, json!({"show":true,"calendars":[ID,"42"]}))
        .unwrap();
    p.calendars[1].account_name.push('2');
    p.events.push(RawInstance {
        calendar_id: "42".into(),
        ..raw()
    });
    let detail = show(&c, Some(&p), "system_calendar").unwrap();
    assert!(detail.settings.needs_reselect);
    assert_eq!(detail.settings.calendars, [ID]);
    assert_eq!(p.read(&c).events.len(), 1);
    assert_eq!(p.calls.lock().unwrap()[0].2, [ID]);
}

#[test]
fn t6_distinguish_disabled_revoked_empty_and_failed_reads() {
    let c = db();
    let mut p = Phone::new();
    assert_eq!(p.read(&c).state, ConnectorState::Off);
    assert_eq!(calendars(Some(&p)).unwrap().suggested, [ID]);
    p.calendars[0].visible = false;
    assert!(calendars(Some(&p)).unwrap().suggested.is_empty());
    p.calendars[0].visible = true;
    p.calendars[0].writable = false;
    assert!(calendars(Some(&p)).unwrap().suggested.is_empty());
    p.patch(&c, json!({"show":true})).unwrap();
    assert!(p.read(&c).events.is_empty());
    p.select(&c);
    for access in [Access::Denied, Access::Unasked, Access::Blocked] {
        p.access = access;
        assert_eq!(p.read(&c).state, ConnectorState::NeedsPermission);
    }
    p.access = Access::Granted;
    p.calendars.clear();
    assert!(calendars(Some(&p)).unwrap().calendars.is_empty());
    assert!(p.read(&c).events.is_empty());
    assert!(p.calls.lock().unwrap().is_empty());
    p.calendars = Phone::new().calendars;
    p.events.clear();
    let empty = p.read(&c);
    assert_eq!(empty.state, ConnectorState::On);
    assert!(empty.events.is_empty());
    p.fail = true;
    let failure = p.read(&c);
    assert_eq!(failure.state, ConnectorState::Error);
    assert!(!serde_json::to_string(&failure).unwrap().contains(SECRET));
}

#[test]
fn t4_range_is_padded_filtered_and_bounded() {
    let c = db();
    let mut p = Phone::new();
    p.select(&c);
    p.events.push(RawInstance {
        begin: ms("2026-04-02T00:00:00Z"),
        ..raw()
    });
    p.events.push(RawInstance {
        calendar_id: "other".into(),
        ..raw()
    });
    assert_eq!(p.read(&c).events.len(), 1);
    let local = |m, d| {
        chrono::Local
            .with_ymd_and_hms(2026, m, d, 0, 0, 0)
            .unwrap()
            .timestamp_millis()
    };
    assert_eq!(
        p.calls.lock().unwrap()[0],
        (local(3, 31), local(4, 3), vec![ID.to_owned()])
    );
    range(&c, Some(&p), DAY, "2026-06-01").unwrap();
    for to in ["2026-06-02", "2026-03-31", "bad"] {
        assert!(matches!(
            range(&c, Some(&p), DAY, to),
            Err(CoreError::Validation(_))
        ));
    }
}

#[test]
fn t7_t8_calendar_reads_do_not_write_anything_and_assistant_is_opt_in() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.db");
    let c = dashboard_storage::open(&path).unwrap();
    let p = Phone::new();
    p.select(&c);
    let before = c.total_changes();
    assert_eq!(p.read(&c).events[0].title, SECRET);
    assert!(matches!(agenda_for_assistant(&c,Some(&p),DAY,None),
        Err(CoreError::PermissionDenied(s)) if s=="用户没有允许助手看系统日程"));
    assert_eq!(p.calls.lock().unwrap().len(), 1);
    assert_eq!(before, c.total_changes());
    let log = crate::list_activity(&c, 10, None).unwrap();
    assert_eq!(log.len(), 1);
    assert!(!serde_json::to_string(&log).unwrap().contains("private-"));
    assert!(dashboard_storage::sync_repo::list(&c).unwrap().is_empty());
    assert!(crate::todo_service::search(&c, SECRET, None)
        .unwrap()
        .is_empty());
    assert!(
        !serde_json::to_string(&crate::snapshot::build_today(&c).unwrap())
            .unwrap()
            .contains(SECRET)
    );
    drop(c);
    let bytes = std::fs::read(path).unwrap();
    assert!(bytes.windows(ID.len()).any(|w| w == ID.as_bytes()));
    assert!(!bytes.windows(SECRET.len()).any(|w| w == SECRET.as_bytes()));
}

#[test]
fn t9_assistant_projection_is_limited_and_explicit() {
    let c = db();
    let mut p = Phone::new();
    p.select(&c);
    p.patch(&c, json!({"assistant":true})).unwrap();
    let single = agenda_for_assistant(&c, Some(&p), DAY, None).unwrap();
    assert!(!single.truncated);
    assert_eq!(
        serde_json::to_value(single.events).unwrap(),
        json!([{
            "title":SECRET, "location":"一楼",
            "all_day":true,"start_day":DAY,"end_day":DAY,"start_time":null,"end_time":null
        }])
    );
    p.events = (0..201)
        .map(|n| RawInstance {
            event_id: n.to_string(),
            ..raw()
        })
        .collect();
    let many = agenda_for_assistant(&c, Some(&p), DAY, Some("2026-05-01")).unwrap();
    assert_eq!(many.events.len(), 200);
    assert!(many.truncated);
    assert!(matches!(
        agenda_for_assistant(&c, Some(&p), DAY, Some("2026-05-02")),
        Err(CoreError::Validation(_))
    ));
}

#[test]
fn range_excludes_only_existing_marked_items() {
    let c = db();
    let mut p = Phone::new();
    p.select(&c);
    let t = crate::todo_service::create(
        &c,
        &crate::todo_service::CreateTodoInput {
            title: "本机".into(),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    p.marker = Some(format!("aiolist://system/scl_1?item={}", t.id));
    assert!(p.read(&c).events.is_empty());
    crate::todo_service::set_deleted(&c, &t.id, true, Actor::User).unwrap();
    assert_eq!(p.read(&c).events.len(), 1);
}
