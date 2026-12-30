use super::*;
use crate::system_sync::{
    self, CalendarAccess, EntryBatch, EntryWrite, Guard, Request, Session, SystemCalendarWriter,
    SystemEntry,
};
use dashboard_storage::system_link_repo;
use std::sync::Mutex;

const CONNECTED_KEY: &str = "connector.calendar.connected";

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn patch(c: &Connection, value: Value) {
    set(c, None, CALENDAR, serde_json::from_value(value).unwrap()).unwrap();
}

#[test]
fn legacy_show_off_preserves_connection_and_show_on_resumes() {
    let c = db();
    settings_repo::set(&c, SHOW, "true").unwrap();
    patch(&c, json!({"show":false}));
    assert_eq!(
        settings_repo::get(&c, CONNECTED_KEY).unwrap().as_deref(),
        Some("true")
    );
    settings_repo::set(&c, CONNECTED_KEY, "false").unwrap();
    patch(&c, json!({"show":true}));
    assert_eq!(
        settings_repo::get(&c, CONNECTED_KEY).unwrap().as_deref(),
        Some("true")
    );
}

struct Phone {
    access: CalendarAccess,
    fail: bool,
    books: Vec<SystemCalendar>,
    requests: Mutex<Vec<bool>>,
    event: Mutex<Option<SystemEntry>>,
}

impl Phone {
    fn new() -> Self {
        let book = |id: &str, visible, writable| SystemCalendar {
            id: id.into(),
            name: format!("日历{id}"),
            account_name: "用户".into(),
            account_type: "local".into(),
            color: "#ffffff".into(),
            visible,
            writable,
            primary: false,
            birthday: false,
            dingtalk: false,
        };
        Self {
            access: CalendarAccess {
                access: Access::Granted,
                write: Access::Granted,
                rings: false,
            },
            fail: false,
            books: vec![
                book("1", true, true),
                book("2", true, false),
                book("3", false, true),
            ],
            requests: Mutex::default(),
            event: Mutex::default(),
        }
    }
}

impl SystemBridge for Phone {
    fn calendar_access(&self) -> CoreResult<Access> {
        Ok(self.permissions()?.access)
    }
    fn calendars(&self) -> CoreResult<Vec<SystemCalendar>> {
        assert_eq!(self.access.access, Access::Granted);
        Ok(self.books.clone())
    }
    fn instances(&self, _: i64, _: i64, _: &[String]) -> CoreResult<Vec<RawInstance>> {
        Ok(vec![])
    }
}

impl SystemCalendarWriter for Phone {
    fn permissions(&self) -> CoreResult<CalendarAccess> {
        if self.fail {
            return Err(CoreError::Unavailable("读取失败".into()));
        }
        Ok(self.access)
    }
    fn request_access(&self, write: bool) -> CoreResult<CalendarAccess> {
        self.requests.lock().unwrap().push(write);
        Ok(CalendarAccess {
            access: Access::Granted,
            write: Access::Granted,
            rings: false,
        })
    }
    fn entries(&self, _: &SystemCalendar, ids: &[String]) -> CoreResult<EntryBatch> {
        let event = self.event.lock().unwrap();
        Ok(EntryBatch {
            calendar: true,
            live_count: usize::from(event.is_some()),
            entries: event
                .iter()
                .filter(|e| ids.contains(&e.event_id))
                .cloned()
                .collect(),
        })
    }
    fn days(&self, _: &str, _: bool) -> CoreResult<Vec<SystemEntry>> {
        Ok(vec![])
    }
    fn marked(&self, _: &str) -> CoreResult<Vec<SystemEntry>> {
        Ok(self.event.lock().unwrap().iter().cloned().collect())
    }
    fn insert(&self, cal: &SystemCalendar, marker: &str, entry: &EntryWrite) -> CoreResult<String> {
        let mut event = json!(entry);
        event.as_object_mut().unwrap().extend(
            json!({
                "event_id":"42","calendar_id":cal.id,"marker":marker,
                "cancelled":false,"deleted":false,"has_guests":false,"reminders":[]
            })
            .as_object()
            .unwrap()
            .clone(),
        );
        *self.event.lock().unwrap() = Some(serde_json::from_value(event).unwrap());
        Ok("42".into())
    }
    fn delete(&self, _: &Guard) -> CoreResult<usize> {
        Ok(usize::from(self.event.lock().unwrap().take().is_some()))
    }
    fn update(&self, _: &Guard, _: &EntryWrite) -> CoreResult<usize> {
        unreachable!()
    }
    fn delete_once(&self, _: &Guard, _: i64) -> CoreResult<usize> {
        unreachable!()
    }
    fn set_reminders(&self, _: &Guard, _: &[i64], _: &[String]) -> CoreResult<usize> {
        unreachable!()
    }
    fn occurrence(&self, _: &Guard, _: i64) -> CoreResult<String> {
        unreachable!()
    }
    fn set_alarm(&self, _: &Guard, _: bool) -> CoreResult<Option<bool>> {
        unreachable!()
    }
}

fn export_event(c: &Connection, phone: &Phone, session: &Session) {
    todo_service::create(
        c,
        &serde_json::from_value(json!({
            "title":"测试日程","kind":"event","reminders":[],
            "schedule":{"all_day":true,"start":{"day":"2099-01-02"},"end":{"day":"2099-01-02"}}
        }))
        .unwrap(),
        Actor::User,
    )
    .unwrap();
    let call = |req| session.call(c, Some(phone), req).unwrap();
    let preview = call(Request::Preview(Some("1".into())));
    call(Request::Confirm(
        preview["token"].as_str().unwrap().into(),
        vec![],
    ));
    let result = call(Request::Sync);
    assert!(phone.event.lock().unwrap().is_some(), "{result}");
    assert!(system_sync::enabled(c).unwrap());
}

fn read(c: &Connection, p: &Phone) -> HubEntry {
    hub(c, Some(p)).remove(0)
}

#[test]
fn phases_include_legacy_show_and_export_and_explicit_overrides() {
    let c = db();
    let p = Phone::new();
    assert_eq!(read(&c, &p).phase, Phase::Available);
    settings_repo::set(&c, SHOW, "true").unwrap();
    assert_eq!(read(&c, &p).phase, Phase::Connected);
    settings_repo::set(&c, SHOW, "false").unwrap();
    settings_repo::set(
        &c,
        "connector.calendar.export",
        &json!(p.books[0]).to_string(),
    )
    .unwrap();
    assert_eq!(read(&c, &p).phase, Phase::Connected);
    settings_repo::set(&c, CONNECTED_KEY, "false").unwrap();
    assert_eq!(read(&c, &p).phase, Phase::Paused);
    settings_repo::set(&c, "connector.calendar.export", "null").unwrap();
    settings_repo::set(&c, CONNECTED_KEY, "true").unwrap();
    assert_eq!(read(&c, &p).phase, Phase::Connected);
    settings_repo::set(&c, CONNECTED_KEY, "").unwrap();
    assert_eq!(read(&c, &p).phase, Phase::Available);
}

#[test]
fn legacy_days_only_counts_as_connected_until_stopped() {
    let c = db();
    let p = Phone::new();
    settings_repo::set(&c, "connector.calendar.days", "true").unwrap();
    assert!(settings_repo::get(&c, CONNECTED_KEY).unwrap().is_none());
    assert!(!enabled(&c, SHOW).unwrap() && !system_sync::enabled(&c).unwrap());
    assert_eq!(read(&c, &p).phase, Phase::Connected);
    let paused = stop(&c, &Session::default(), Some(&p), CALENDAR, false).unwrap();
    assert_eq!(paused.phase, Phase::Paused);
    assert!(!system_sync::sync_enabled(&c).unwrap());
}

#[test]
fn desktop_and_failed_permission_reads_keep_registry_and_contract() {
    let c = db();
    settings_repo::set(&c, CONNECTED_KEY, "true").unwrap();
    let rows = serde_json::to_value(hub(&c, None)).unwrap();
    assert_eq!(
        rows[0],
        json!({
            "id":"system_calendar","name":"系统日历","summary":"读写手机日历里的日程和特殊日",
            "glyph":"calendar","phase":"mobile_only","state":"mobile_only","note":"只在手机上可用","written":0,
            "grants":[
                {"id":"read","name":"读取日历","purpose":"把手机日历里的日程和特殊日显示进来","effect":"现在读不到系统日程","icon":"eye","required":true,"access":"unasked"},
                {"id":"write","name":"修改日历","purpose":"把这里的日程和特殊日写过去，待办不写","effect":"现在只读不写","icon":"pencil","required":false,"access":"unasked"}
            ]
        })
    );
    assert_eq!(
        rows[1],
        json!({
            "id":"system_todo","name":"系统待办","summary":"和手机自带的待办互相同步",
            "glyph":"todo","phase":"unsupported","state":"unsupported","note":"还不支持","grants":[],"written":0
        })
    );
    for result in [
        connect(&c, None, CALENDAR),
        request(&c, None, CALENDAR),
        stop(&c, &Session::default(), None, CALENDAR, true),
    ] {
        assert!(matches!(result, Err(CoreError::Unavailable(_))));
    }
    let mut p = Phone::new();
    p.fail = true;
    let rows = hub(&c, Some(&p));
    assert_eq!(rows[0].phase, Phase::Connected);
    assert_eq!(rows[0].state, ConnectorState::Error);
    assert_eq!(rows[1].phase, Phase::Unsupported);
    assert!(connect(&c, Some(&p), "system_todo").is_err());
}

#[test]
fn legacy_list_and_show_keys_stay_stable() {
    let c = db();
    let keys = |value: &Value| {
        let mut keys = value
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        keys.sort();
        keys
    };
    let mut expected = vec![
        "id",
        "name",
        "note",
        "permissions",
        "platforms",
        "state",
        "summary",
        "tools",
    ];
    for row in list(&c, None, &registry()).unwrap() {
        assert_eq!(keys(&json!(row)), expected);
    }
    expected.insert(5, "settings");
    assert_eq!(keys(&json!(show(&c, None, CALENDAR).unwrap())), expected);
}

#[test]
fn extra_registration_supplies_its_own_grants() {
    let mut entries = registry();
    let mut fake = entries[1].clone();
    fake.id = "fake";
    fake.glyph = "link";
    fake.status = |_, _| Ok(ConnectorState::Off);
    fake.grants = &[Grant {
        id: "notes",
        name: "笔记",
        purpose: "读取笔记",
        effect: "读不到笔记",
        icon: "eye",
        required: true,
    }];
    fake.access = |_, _| Ok(vec![("notes", Access::Denied)]);
    entries.push(fake);
    let rows = hub::entries(&db(), Some(&Phone::new()), &entries);
    let row = &rows[2];
    assert_eq!(row.id, "fake");
    assert_eq!(row.glyph, "link");
    assert_eq!(row.phase, Phase::Available);
    assert_eq!(json!(row.grants)[0]["id"], "notes");
    assert_eq!(row.grants[0].access, Access::Denied);
}

#[test]
fn request_only_missing_calendar_group_once_and_accept_all_write_states() {
    let c = db();
    let mut p = Phone::new();
    request(&c, Some(&p), CALENDAR).unwrap();
    assert!(p.requests.lock().unwrap().is_empty());
    for (count, state) in ["unasked", "denied", "blocked"].iter().enumerate() {
        p.access = serde_json::from_value(json!({"access":"granted","write":state})).unwrap();
        assert_eq!(json!(read(&c, &p).grants)[1]["access"], *state);
        let row = request(&c, Some(&p), CALENDAR).unwrap();
        assert!(row.grants.iter().all(|g| g.access == Access::Granted));
        assert_eq!(*p.requests.lock().unwrap(), vec![true; count + 1]);
    }
    p.access.access = Access::Unasked;
    p.access.write = Access::Unasked;
    request(&c, Some(&p), CALENDAR).unwrap();
    assert_eq!(*p.requests.lock().unwrap(), vec![true; 4]);
}

#[test]
fn connect_requires_read_but_not_write_and_selects_saved_then_suggested_then_visible() {
    let c = db();
    let mut p = Phone::new();
    p.access.access = Access::Blocked;
    let before = c.total_changes();
    assert!(matches!(
        connect(&c, Some(&p), CALENDAR),
        Err(CoreError::PermissionDenied(_))
    ));
    assert_eq!(c.total_changes(), before);
    p.access.access = Access::Granted;
    p.access.write = Access::Denied;
    set(
        &c,
        Some(&p),
        CALENDAR,
        serde_json::from_value(json!({"calendars":["2","3"]})).unwrap(),
    )
    .unwrap();
    p.books[2].account_name.push('X');
    let result = connect(&c, Some(&p), CALENDAR).unwrap();
    assert_eq!(result.phase, Phase::Connected);
    assert_eq!(result.state, ConnectorState::On);
    let settings = || show(&c, None, CALENDAR).unwrap().settings;
    assert_eq!(settings().calendars, ["2"]);
    assert!(settings().show && !settings().assistant && !system_sync::enabled(&c).unwrap());
    patch(&c, json!({"show":false}));
    connect(&c, Some(&p), CALENDAR).unwrap();
    assert!(!settings().show);
    assert_eq!(settings().calendars, ["2"]);
    p.books[1].name.push('X');
    connect(&c, Some(&p), CALENDAR).unwrap();
    assert_eq!(settings().calendars, ["1"]);
    assert!(!settings().show);
    patch(&c, json!({"calendars":[]}));
    p.books[0].writable = false;
    connect(&c, Some(&p), CALENDAR).unwrap();
    assert_eq!(settings().calendars, ["1", "2"]);
    assert!(!settings().show);
    assert!(p.requests.lock().unwrap().is_empty());
}

fn assert_log(c: &Connection, action: &str) {
    let log = crate::list_activity(c, 1, None).unwrap();
    assert_eq!(log[0].action, action);
    assert_eq!(log[0].object_id.as_deref(), Some(CALENDAR));
}

#[test]
fn pause_preserves_selection_reconnect_restores_show_and_disconnect_resets() {
    let c = db();
    let p = Phone::new();
    let s = Session::default();
    connect(&c, Some(&p), CALENDAR).unwrap();
    assert_log(&c, "connector.connect");
    patch(&c, json!({"assistant":true}));
    let paused = stop(&c, &s, Some(&p), CALENDAR, false).unwrap();
    assert_eq!(paused.phase, Phase::Paused);
    assert_log(&c, "connector.pause");
    let settings = || show(&c, None, CALENDAR).unwrap().settings;
    assert!(!settings().show && !settings().assistant);
    assert_eq!(settings().calendars, ["1"]);
    connect(&c, Some(&p), CALENDAR).unwrap();
    assert!(settings().show && !settings().assistant);
    let reset = stop(&c, &s, Some(&p), CALENDAR, true).unwrap();
    assert_eq!(reset.phase, Phase::Available);
    assert_log(&c, "connector.disconnect");
    assert!(!settings().show && !settings().assistant);
    assert_eq!(
        settings_repo::get(&c, CALENDARS).unwrap().as_deref(),
        Some("[]")
    );
    assert_eq!(
        settings_repo::get(&c, CONNECTED_KEY).unwrap().as_deref(),
        Some("")
    );
    assert!(!crate::list_activity(&c, 20, None)
        .unwrap()
        .iter()
        .any(|a| a.action == "calendar.disable"));
}

#[test]
fn written_excludes_imported_events_and_pending_inserts() {
    let c = db();
    let p = Phone::new();
    let s = Session::default();
    export_event(&c, &p, &s);
    let mut link = system_link_repo::all(&c).unwrap().remove(0);
    link.origin = "system".into();
    link.id = "scl_import".into();
    link.key = system_link_repo::Key::todo("import");
    link.event_id = Some("43".into());
    system_link_repo::insert(&c, &link).unwrap();
    link.origin = "aiolist".into();
    link.id = "scl_pending".into();
    link.key = system_link_repo::Key::todo("pending");
    link.state = "creating".into();
    link.event_id = None;
    system_link_repo::insert(&c, &link).unwrap();
    let rows = hub(&c, Some(&p));
    assert_eq!(rows[0].written, 1);
    assert_eq!(rows[1].written, 0);
}

#[test]
fn stop_uses_engine_keep_or_clear_only_when_export_enabled() {
    for clear in [false, true] {
        let c = db();
        let s = Session::default();
        let p = Phone::new();
        connect(&c, Some(&p), CALENDAR).unwrap();
        export_event(&c, &p, &s);
        assert_eq!(read(&c, &p).written, 1);
        let result = stop(&c, &s, Some(&p), CALENDAR, clear).unwrap();
        assert!(!system_sync::enabled(&c).unwrap());
        assert_eq!(result.written, usize::from(!clear));
        assert_eq!(p.event.lock().unwrap().is_none(), clear);
        assert_eq!(system_link_repo::all(&c).unwrap().is_empty(), clear);
        if !clear {
            stop(&c, &s, Some(&p), CALENDAR, true).unwrap();
            assert!(p.event.lock().unwrap().is_some());
        }
    }
}

#[test]
fn failed_clear_keeps_export_settings_and_event() {
    let c = db();
    let s = Session::default();
    let mut p = Phone::new();
    connect(&c, Some(&p), CALENDAR).unwrap();
    patch(&c, json!({"assistant":true}));
    export_event(&c, &p, &s);
    p.access.write = Access::Blocked;
    let values = || {
        [SHOW, ASSISTANT, CALENDARS, CONNECTED_KEY].map(|key| settings_repo::get(&c, key).unwrap())
    };
    let before = values();
    assert!(stop(&c, &s, Some(&p), CALENDAR, true).is_err());
    assert_eq!(values(), before);
    assert!(system_sync::enabled(&c).unwrap());
    assert!(p.event.lock().unwrap().is_some());
    assert_eq!(read(&c, &p).written, 1);
    assert!(!crate::list_activity(&c, 20, None)
        .unwrap()
        .iter()
        .any(|a| a.action == "connector.disconnect"));
}
