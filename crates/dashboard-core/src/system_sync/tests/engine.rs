use super::*;
use crate::{
    connectors::{Access, RawInstance, SystemBridge},
    CoreError, CoreResult,
};
use dashboard_storage::system_link_repo as db;
use rusqlite::Connection;
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
    sync::Mutex,
};

#[derive(Default)]
struct Memory {
    rows: RefCell<BTreeMap<Key, Item>>,
    writes: Cell<usize>,
    race: Cell<bool>,
}
impl Memory {
    fn add(&self, id: &str, content: Content) {
        self.rows.borrow_mut().insert(
            Key::todo(id),
            Item {
                content,
                done: false,
                child: false,
                deleted: false,
                completed: vec![],
                change: Change::Local,
            },
        );
    }
    fn edit(&self, id: &str, f: impl FnOnce(&mut Item)) {
        f(self.rows.borrow_mut().get_mut(&Key::todo(id)).unwrap())
    }
    fn item(&self, id: &str) -> Item {
        self.rows.borrow()[&Key::todo(id)].clone()
    }
}
impl Items for Memory {
    fn candidates(&self, _: &Connection) -> CoreResult<Vec<Key>> {
        Ok(self.rows.borrow().keys().cloned().collect())
    }
    fn get(&self, c: &Connection, k: &Key) -> CoreResult<Option<Item>> {
        let old = self.rows.borrow().get(k).cloned();
        if self.race.replace(false) {
            self.edit(&k.id, |i| i.content.title = "再改".into());
            db::enqueue(c, k)?;
        }
        Ok(old)
    }
    fn apply(&self, _: &Connection, k: &Key, source: &Content, fields: &[Field]) -> CoreResult<()> {
        self.writes.set(self.writes.get() + 1);
        self.edit(&k.id, |i| {
            for f in fields {
                f.copy(source, &mut i.content)
            }
        });
        Ok(())
    }
    fn trash(&self, _: &Connection, k: &Key) -> CoreResult<()> {
        self.edit(&k.id, |i| i.deleted = true);
        Ok(())
    }
    fn restore(&self, _: &Connection, k: &Key) -> CoreResult<()> {
        self.edit(&k.id, |i| i.deleted = false);
        Ok(())
    }
    fn create(&self, _: &Connection, content: &Content) -> CoreResult<Key> {
        let id = format!("new{}", self.rows.borrow().len());
        self.add(&id, content.clone());
        Ok(Key::todo(id))
    }
}
struct Cloud {
    cal: SystemCalendar,
    events: BTreeMap<String, SystemEntry>,
    next: usize,
    permitted: bool,
    offline: bool,
    blank: bool,
    absent: bool,
    calls: usize,
    kill: usize,
    writes: usize,
    deletes: usize,
    updates: usize,
    normalize: bool,
    alarm_fail: bool,
}
impl Cloud {
    fn push(&mut self, mut e: SystemEntry) -> String {
        self.next += 1;
        let id = self.next.to_string();
        e.event_id = id.clone();
        self.events.insert(id.clone(), e);
        id
    }
    fn put(&mut self, content: &Content) -> String {
        let mut e = saved(write(content));
        e.marker = None;
        self.push(e)
    }
    fn clear(&mut self) {
        self.events.clear();
        self.next = 0;
    }
    fn row(&mut self, id: &str) -> &mut SystemEntry {
        self.events.get_mut(id).unwrap()
    }
}
struct Phone(Mutex<Cloud>);
impl Phone {
    fn new() -> Self {
        Self(Mutex::new(Cloud {
            cal: calendar(),
            events: BTreeMap::new(),
            next: 0,
            permitted: true,
            offline: false,
            absent: false,
            blank: false,
            calls: 0,
            kill: 0,
            writes: 0,
            deletes: 0,
            updates: 0,
            normalize: false,
            alarm_fail: false,
        }))
    }
    fn state(&self) -> std::sync::MutexGuard<'_, Cloud> {
        self.0.lock().unwrap()
    }
    fn call<T>(&self, write: bool, f: impl FnOnce(&mut Cloud) -> T) -> CoreResult<T> {
        let mut s = self.state();
        s.calls += 1;
        if write {
            s.writes += 1;
            assert!(s.permitted && !s.absent && !s.blank && s.cal.writable);
        }
        if s.offline {
            return Err(CoreError::Unavailable("隐私".into()));
        }
        let value = f(&mut s);
        if s.kill == s.calls {
            return Err(CoreError::Unavailable("模拟崩溃".into()));
        }
        Ok(value)
    }
    fn event(&self, id: &str) -> SystemEntry {
        self.state().events[id].clone()
    }
    fn writes(&self) -> usize {
        self.state().writes
    }
}
impl SystemBridge for Phone {
    fn calendar_access(&self) -> CoreResult<Access> {
        Ok(self.permissions()?.access)
    }
    fn calendars(&self) -> CoreResult<Vec<SystemCalendar>> {
        self.call(false, |s| {
            if s.absent {
                vec![]
            } else {
                vec![s.cal.clone()]
            }
        })
    }
    fn instances(&self, a: i64, b: i64, _: &[String]) -> CoreResult<Vec<RawInstance>> {
        self.call(false, |s| {
            s.events
                .values()
                .filter(|e| !s.blank && !e.deleted && !e.cancelled && (a..b).contains(&e.begin))
                .map(|e| RawInstance {
                    event_id: e.event_id.clone(),
                    calendar_id: e.calendar_id.clone(),
                    title: e.title.clone(),
                    location: e.location.clone(),
                    all_day: e.all_day,
                    begin: e.begin,
                    end: e.finish().unwrap(),
                    color: String::new(),
                })
                .collect()
        })
    }
}
impl SystemCalendarWriter for Phone {
    fn permissions(&self) -> CoreResult<CalendarAccess> {
        self.call(false, |s| {
            let access = if s.permitted {
                Access::Granted
            } else {
                Access::Denied
            };
            CalendarAccess {
                access,
                write: access,
            }
        })
    }
    fn request_access(&self, _: bool) -> CoreResult<CalendarAccess> {
        self.permissions()
    }
    fn entries(&self, c: &SystemCalendar, ids: &[String]) -> CoreResult<EntryBatch> {
        self.call(false, |s| EntryBatch {
            calendar: !s.absent && s.cal.account_name == c.account_name,
            live_count: if s.blank {
                0
            } else {
                s.events.values().filter(|e| !e.deleted).count()
            },
            entries: ids
                .iter()
                .filter(|_| !s.blank)
                .filter_map(|id| s.events.get(id).cloned())
                .collect(),
        })
    }
    fn marked(&self, _: &str) -> CoreResult<Vec<SystemEntry>> {
        self.call(false, |s| {
            s.events
                .values()
                .filter(|e| !s.blank && !e.deleted && e.marker.is_some())
                .cloned()
                .collect()
        })
    }
    fn insert(&self, _: &SystemCalendar, m: &str, w: &EntryWrite) -> CoreResult<String> {
        self.call(true, |s| {
            let mut e = saved(WritePlan {
                entry: w.clone(),
                minutes: vec![],
                alarm: false,
                notes: vec![],
            });
            if s.normalize {
                e.timezone = "Asia/Hong_Kong".into();
                e.rrule = e.rrule.map(|r| r.to_lowercase());
            }
            e.marker = Some(m.into());
            s.push(e)
        })
    }
    fn update(&self, g: &Guard, w: &EntryWrite) -> CoreResult<usize> {
        self.call(true, |s| {
            s.updates += 1;
            let e = s.row(&g.event_id);
            assert!(!e.has_guests);
            e.title = w.title.clone();
            e.location = w.location.clone();
            e.begin = w.begin;
            e.end = w.end;
            e.duration = w.duration.clone();
            e.rrule = w.rrule.clone();
            e.timezone = w.timezone.clone();
            e.all_day = w.all_day;
            1
        })
    }
    fn delete(&self, g: &Guard) -> CoreResult<usize> {
        self.call(true, |s| {
            assert!(!s.row(&g.event_id).has_guests);
            s.events.remove(&g.event_id);
            s.deletes += 1;
            1
        })
    }
    fn delete_once(&self, g: &Guard, at: i64) -> CoreResult<usize> {
        let id = self.occurrence(g, at)?;
        self.state().row(&id).cancelled = true;
        Ok(1)
    }
    fn set_reminders(&self, g: &Guard, add: &[i64], remove: &[String]) -> CoreResult<usize> {
        self.call(true, |s| {
            let n = s.calls;
            let e = s.row(&g.event_id);
            assert!(!e.has_guests);
            e.reminders.retain(|r| !remove.contains(&r.id));
            for (i, &minutes) in add.iter().enumerate() {
                e.reminders.push(SystemReminder {
                    id: format!("{n}{i}"),
                    minutes,
                    alert: true,
                })
            }
            add.len() + remove.len()
        })
    }
    fn occurrence(&self, g: &Guard, at: i64) -> CoreResult<String> {
        self.call(true, |s| {
            if let Some(e) = s.events.values().find(|e| {
                e.original_id.as_ref() == Some(&g.event_id) && e.original_begin == Some(at)
            }) {
                return e.event_id.clone();
            }
            let mut e = s.row(&g.event_id).clone();
            assert!(!e.has_guests);
            e.original_id = Some(g.event_id.clone());
            e.original_begin = Some(at);
            e.begin = at;
            e.rrule = None;
            e.end = e.finish();
            e.duration = None;
            s.push(e)
        })
    }
    fn set_alarm(&self, g: &Guard, on: bool) -> CoreResult<Option<bool>> {
        self.call(true, |s| {
            let yes = on && !s.alarm_fail;
            let e = s.row(&g.event_id);
            assert!(!e.has_guests);
            e.alarm = Some(yes);
            e.alarm
        })
    }
}
struct Local {
    db: Connection,
    items: Memory,
}
impl Local {
    fn new(n: usize) -> Self {
        let db = Connection::open_in_memory().unwrap();
        dashboard_storage::migrate(&db).unwrap();
        db.execute_batch(db::SCHEMA_V20).unwrap();
        let items = Memory::default();
        for i in 1..=n {
            let mut c = sample();
            c.title = format!("待办{i}");
            items.add(&i.to_string(), c)
        }
        Self { db, items }
    }
    fn engine<'a>(&'a self, p: &'a Phone) -> Engine<'a, FixedOffset> {
        Engine {
            db: &self.db,
            items: &self.items,
            phone: p,
            now: now(),
            zone: "Asia/Shanghai",
            tz: east(),
            resolve: |_| Some(east()),
        }
    }
    fn queue(&self, id: &str) {
        db::enqueue(&self.db, &Key::todo(id)).unwrap()
    }
    fn links(&self) -> Vec<db::Record> {
        db::all(&self.db).unwrap()
    }
}
type TestEngine<'a> = Engine<'a, FixedOffset>;
fn enable(e: &TestEngine) {
    let preview = e.preview(None).unwrap();
    e.confirm(preview, &[]).unwrap();
}
fn run(e: &TestEngine) {
    e.run(true, Coordination::Standalone, &BTreeMap::new())
        .unwrap();
}
fn start(e: &TestEngine) {
    enable(e);
    run(e)
}
#[test]
fn preview_is_read_only_and_bound_to_content() {
    let a = Local::new(2);
    let p = Phone::new();
    let e = a.engine(&p);
    p.state().put(&a.items.item("2").content);
    a.queue("1");
    let before = a.db.total_changes();
    run(&e);
    assert_eq!(p.state().calls, 0);
    let v = e.preview(None).unwrap();
    assert_eq!(v.write.len(), 1);
    assert_eq!(v.with_reminders, 1);
    assert_eq!(v.duplicates.len(), 1);
    assert_eq!(before, a.db.total_changes());
    a.items.edit("1", |i| i.content.title.push('!'));
    assert!(e.confirm(v, &[]).is_err());
    let v = e.preview(None).unwrap();
    p.state().permitted = false;
    assert!(e.confirm(v, &[]).is_err());
    p.state().permitted = true;
    let v = e.preview(None).unwrap();
    p.state().cal.account_name.push('!');
    assert!(e.confirm(v, &[]).is_err());
    run(&e);
    assert_eq!(p.writes(), 0);
    let v = e.preview(None).unwrap();
    e.confirm(v, &[Key::todo("2")]).unwrap();
    run(&e);
    assert_eq!(a.links().len(), 2);
}
#[test]
fn t16_t17_t26_coalesce_generation_and_inbound() {
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    start(&e);
    for _ in 0..10 {
        a.items.edit("1", |i| i.content.title.push('!'));
        a.queue("1")
    }
    a.items.race.set(true);
    run(&e);
    run(&e);
    assert_eq!(p.state().updates, 2);
    assert_eq!(p.event("1").title, "再改");
    let before = p.writes();
    p.state().row("1").title = "手机".into();
    for _ in 0..11 {
        e.compare().unwrap();
    }
    assert_eq!(a.items.item("1").content.title, "手机");
    assert_eq!(a.items.writes.get(), 1);
    assert_eq!(p.writes(), before);
}
#[test]
fn t18_kill_after_each_call() {
    for step in 1..=16 {
        let a = Local::new(1);
        let p = Phone::new();
        let mut e = a.engine(&p);
        enable(&e);
        {
            let mut s = p.state();
            s.kill = s.calls + step;
        }
        let _ = e.run(true, Coordination::Standalone, &BTreeMap::new());
        p.state().kill = 0;
        e.now += Duration::minutes(2);
        run(&e);
        e.compare().unwrap();
        run(&e);
        assert_eq!(p.state().events.len(), 1, "{step}");
        assert_eq!(p.event("1").reminders.len(), 3, "{step}");
        assert_eq!(p.event("1").alarm, Some(true));
        assert_eq!(a.links()[0].state, "linked");
    }
}
#[test]
fn t19_reinstall_and_reenable() {
    let p = Phone::new();
    let a = Local::new(1);
    start(&a.engine(&p));
    let b = Local::new(1);
    let e = b.engine(&p);
    for _ in 0..3 {
        start(&e);
        assert_eq!(b.links().len(), 1);
        e.disable(Close::Keep).unwrap();
        let n = p.state().calls;
        run(&e);
        e.compare().unwrap();
        assert_eq!(p.state().calls, n);
    }
    assert_eq!(p.state().events.len(), 1);
}
#[test]
fn t20_retry_and_private_logs() {
    let p = Phone::new();
    let a = Local::new(1);
    let mut e = a.engine(&p);
    enable(&e);
    p.state().offline = true;
    for n in [1, 5, 30, 0] {
        assert!(e
            .run(true, Coordination::Standalone, &BTreeMap::new())
            .is_err());
        assert!(db::due(&a.db, e.now, false).unwrap().is_empty());
        e.now += Duration::minutes(n);
    }
    p.state().offline = false;
    run(&e);
    assert_eq!(p.state().events.len(), 1);
    let data = serde_json::to_string(&crate::list_activity(&a.db, 100, None).unwrap()).unwrap();
    assert!(!data.contains("隐私") && !data.contains("待办1") && !data.contains("一楼"));
}
#[test]
fn t22_t29_danger_stops_all_writes() {
    for fault in 0..9 {
        let p = Phone::new();
        let a = Local::new(2);
        let mut e = a.engine(&p);
        start(&e);
        let n = p.writes();
        let links = a.links();
        {
            let mut s = p.state();
            match fault {
                0 => s.permitted = false,
                1 => s.offline = true,
                2 => s.blank = true,
                3 => s.absent = true,
                4 => s.cal.account_name.clear(),
                5 => {
                    s.clear();
                    s.put(&sample());
                }
                6 => s.row("1").calendar_id = "6".into(),
                7 => s.row("1").marker = None,
                _ => s.row("1").event_id = "5".into(),
            }
        }
        a.items.edit("1", |i| i.content.title.push('!'));
        a.queue("1");
        for _ in 0..2 {
            let _ = e.compare();
            let _ = e.run(true, Coordination::Standalone, &BTreeMap::new());
            e.now += Duration::seconds(11);
        }
        assert!(!a.items.item("2").deleted);
        assert_eq!(a.links().len(), 2);
        if fault < 5 {
            assert_eq!(links, a.links())
        }
        assert_eq!(n, p.writes(), "{fault}");
        assert_eq!(p.state().deletes, 0);
    }
}
#[test]
fn t27_t38_t39_t40_reminders_and_exceptions() {
    let p = Phone::new();
    let a = Local::new(2);
    let e = a.engine(&p);
    p.state().normalize = true;
    a.items.edit("2", |i| {
        i.content.repeat = Some(series("2027-01-01", TodoRepeat::Daily, 1, &[]))
    });
    start(&e);
    let n = p.writes();
    e.compare().unwrap();
    assert_eq!(p.writes(), n);
    let original = p.event("1");
    p.state().row("1").reminders.push(SystemReminder {
        id: "user".into(),
        alert: true,
        minutes: 7,
    });
    a.items.edit("1", |i| i.done = true);
    a.queue("1");
    a.items.edit("2", |i| i.completed.push(date("2027-01-02")));
    a.queue("2");
    run(&e);
    e.compare().unwrap();
    let mut actual = p.event("1");
    assert_eq!(actual.reminders.len(), 2);
    assert!(actual.reminders.iter().any(|r| r.id == "user"));
    actual.reminders = original.reminders.clone();
    assert_eq!(actual, original);
    assert!(p.event("3").reminders.is_empty());
    assert_eq!(p.event("2").reminders.len(), 3);
    a.items.edit("1", |i| i.done = false);
    a.items.edit("2", |i| i.completed.clear());
    a.queue("1");
    a.queue("2");
    run(&e);
    assert_eq!(p.event("1").reminders.len(), 4);
    assert_eq!(p.event("3").reminders.len(), 3);
    p.state().row("1").alarm = Some(false);
    e.compare().unwrap();
    assert_eq!(p.event("1").alarm, Some(true));
    p.state().alarm_fail = true;
    p.state().row("1").alarm = Some(false);
    e.compare().unwrap();
    let count = p.writes();
    e.compare().unwrap();
    assert_eq!(count, p.writes());
    assert_eq!(
        db::by_item(&a.db, &Key::todo("1"))
            .unwrap()
            .unwrap()
            .note
            .as_deref(),
        Some("alarm_unavailable")
    );
    a.items.edit("2", |i| i.content.repeat = None);
    a.queue("2");
    run(&e);
    assert!(!p.state().events.contains_key("3"));
}
#[test]
fn t28_conflict_and_expiry() {
    let a = Local::new(1);
    let p = Phone::new();
    let mut e = a.engine(&p);
    start(&e);
    for title in ["手机", "另一次修改"] {
        p.state().row("1").title = title.into();
        a.items.edit("1", |i| i.content.title.push('!'));
        a.queue("1");
        run(&e);
        let list = db::conflicts(&a.db).unwrap();
        assert_eq!(list.len(), 1);
        if e.now == now() {
            e.revert(&list[0].id).unwrap();
            run(&e);
            assert_eq!(p.event("1").title, "手机");
            e.now += Duration::minutes(11);
        } else {
            e.now += Duration::days(31);
            e.compare().unwrap();
            assert!(db::conflicts(&a.db).unwrap().is_empty());
        }
    }
}
#[test]
fn t30_t31_t32_deletion_restore_bulk_archive() {
    for choice in [BulkChoice::Delete, BulkChoice::KeepAndRewrite] {
        let a = Local::new(5);
        let p = Phone::new();
        let mut e = a.engine(&p);
        start(&e);
        p.state().events.remove("1");
        assert!(e.compare().unwrap().deleted.is_empty());
        e.now += Duration::seconds(10);
        let keys = e.compare().unwrap().deleted;
        assert_eq!(keys, [Key::todo("1")]);
        assert!(a.items.item("1").deleted);
        e.restore(&keys[0]).unwrap();
        run(&e);
        assert_eq!(p.state().events.len(), 5);
        for id in ["2", "3", "4"] {
            p.state().events.remove(id);
        }
        e.compare().unwrap();
        e.now += Duration::seconds(11);
        let pending = e.compare().unwrap().pending;
        assert_eq!(pending.len(), 3);
        let r = e.decide(&pending, choice).unwrap();
        run(&e);
        if choice == BulkChoice::Delete {
            assert_eq!(r.deleted.len(), 3)
        } else {
            assert_eq!(p.state().events.len(), 5)
        }
        e.now += Duration::days(32);
        p.state().events.remove("5");
        e.compare().unwrap();
        e.now += Duration::seconds(11);
        e.compare().unwrap();
        assert!(!a.items.item("5").deleted);
    }
}
#[test]
fn t23_t33_t34_t46_t47_originals() {
    let a = Local::new(0);
    let p = Phone::new();
    let e = a.engine(&p);
    enable(&e);
    for _ in 0..10 {
        p.state().put(&sample());
    }
    p.state().row("2").has_guests = true;
    let original = p.state().events.clone();
    for n in 1..=10 {
        e.convert(&calendar(), &p.event(&n.to_string()), Scope::Series)
            .unwrap();
    }
    e.compare().unwrap();
    run(&e);
    assert_eq!(p.state().events, original);
    a.items.edit("new0", |i| i.deleted = true);
    a.queue("new0");
    run(&e);
    assert_eq!(
        db::by_item(&a.db, &Key::todo("new0"))
            .unwrap()
            .unwrap()
            .state,
        "delete_pending"
    );
    a.items.edit("new1", |i| i.content.title.push('!'));
    a.queue("new1");
    run(&e);
    for id in ["2", "1"] {
        let g = seen_guard(&calendar(), &p.event(id)).unwrap();
        let result = e
            .delete_original(ConfirmedDelete::by_user(&g).unwrap(), Scope::Series)
            .unwrap();
        if id == "2" {
            assert!(matches!(result, DeleteResult::Unlinked(_)));
            assert_eq!(p.writes(), 0);
        }
    }
    assert_eq!(p.state().events.len(), 9);
    let g = seen_guard(&calendar(), &p.event("3")).unwrap();
    p.state().row("3").title.push('!');
    assert!(e
        .delete_original(ConfirmedDelete::by_user(&g).unwrap(), Scope::Series)
        .is_err());
    let mut r = variant(1);
    r.title = "会议".into();
    let id = p.state().put(&r);
    let g = seen_guard(&calendar(), &p.event(&id)).unwrap();
    e.delete_original(
        ConfirmedDelete::by_user(&g).unwrap(),
        Scope::Once(p.event(&id).begin),
    )
    .unwrap();
    assert!(p.state().events.contains_key(&id));
    assert!(p.state().events.values().any(|e| e.cancelled));
    p.state().row(&id).rrule = Some("FREQ=DAILY;COUNT=3".into());
    assert!(e
        .convert(&calendar(), &p.event(&id), Scope::Series)
        .is_err());
    let k = e
        .convert(&calendar(), &p.event(&id), Scope::Once(p.event(&id).begin))
        .unwrap();
    assert!(db::by_item(&a.db, &k).unwrap().is_none());
    a.queue(&k.id);
    run(&e);
    assert_eq!(p.writes(), 2);
}
#[test]
fn t35_t36_t48_t49_two_phones() {
    for strip in [false, true] {
        let p = Phone::new();
        let a = Local::new(1);
        let b = Local::new(1);
        let ea = a.engine(&p);
        let eb = b.engine(&p);
        enable(&ea);
        enable(&eb);
        let registrations = [
            Registration {
                device: "A",
                server_seq: 1,
                registered_at: now(),
                takeover: false,
            },
            Registration {
                device: "B",
                server_seq: 2,
                registered_at: now(),
                takeover: false,
            },
        ];
        let sync = |e: &TestEngine, device| {
            e.run(
                true,
                Coordination::Synced {
                    device,
                    registrations: &registrations,
                },
                &BTreeMap::new(),
            )
            .unwrap();
        };
        for e in [&ea, &eb] {
            e.run(true, Coordination::Offline, &BTreeMap::new())
                .unwrap();
        }
        sync(&eb, "B");
        assert_eq!(p.writes(), 0);
        sync(&ea, "A");
        if strip {
            p.state().row("1").marker = None;
        }
        sync(&eb, "B");
        assert_eq!(b.links().len(), 1);
        assert_eq!(p.state().events.len(), 1);
        if strip {
            continue;
        }
        let mut history = vec![];
        for i in 0..5 {
            a.items
                .edit("1", |it| it.content.title = format!("版本{i}"));
            a.queue("1");
            sync(&ea, "A");
            b.items.edit("1", |it| {
                it.content = a.items.item("1").content;
                it.change = Change::Remote { received_at: now() }
            });
            b.queue("1");
            sync(&eb, "B");
            eb.compare().unwrap();
            history.push(p.event("1"));
        }
        for i in [3, 0, 1, 2, 4] {
            p.state().events.insert("1".into(), history[i].clone());
            ea.compare().unwrap();
            eb.compare().unwrap();
            assert_eq!(a.items.item("1").content.title, "版本4");
            assert_eq!(b.items.item("1").content.title, "版本4");
        }
        let witness = p.state().put(&sample());
        let untouched = p.event(&witness);
        a.items.edit("1", |i| i.deleted = true);
        a.queue("1");
        sync(&ea, "A");
        let mut peer = b.engine(&p);
        peer.compare().unwrap();
        peer.now += Duration::seconds(10);
        assert_eq!(peer.compare().unwrap().deleted, [Key::todo("1")]);
        assert!(b.items.item("1").deleted);
        assert!(a.links().is_empty() && b.links().is_empty());
        assert_eq!(p.state().events.len(), 1);
        assert_eq!(p.event(&witness), untouched);
    }
}
#[test]
fn t24_seeded_convergence_and_untouched_original() {
    let a = Local::new(4);
    let p = Phone::new();
    let mut e = a.engine(&p);
    let id = p.state().put(&sample());
    let original = p.event(&id);
    start(&e);
    let mut seed = 317u32;
    for step in 0..400 {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let key = Key::todo((1 + (seed >> 24) % 4).to_string());
        let link = db::by_item(&a.db, &key).unwrap().and_then(|l| l.event_id);
        match (seed >> 8) % 8 {
            0 => {
                a.items
                    .edit(&key.id, |i| i.content.title = format!("本机{step}"));
                a.queue(&key.id)
            }
            1 => {
                a.items.edit(&key.id, |i| i.done = !i.done);
                a.queue(&key.id)
            }
            2 => {
                if let Some(row) = link.and_then(|id| p.state().events.get(&id).cloned()) {
                    p.state().row(&row.event_id).title = format!("系统{step}")
                }
            }
            3 => {
                if let Some(id) = link {
                    p.state().events.remove(&id);
                }
            }
            4 => {
                let mut s = p.state();
                s.kill = s.calls + 1 + (seed % 9) as usize;
            }
            5 => {
                let mut s = p.state();
                s.permitted = !s.permitted;
            }
            6 => {
                if a.items.item(&key.id).deleted {
                    e.restore(&key).unwrap()
                } else {
                    a.items.edit(&key.id, |i| i.deleted = true);
                    a.queue(&key.id)
                }
            }
            _ => {}
        }
        let _ = e.run(true, Coordination::Standalone, &BTreeMap::new());
        let _ = e.compare();
        e.now += Duration::seconds(12);
        assert_eq!(p.event(&id), original);
    }
    p.state().permitted = true;
    p.state().kill = 0;
    for _ in 0..4 {
        e.now += Duration::minutes(31);
        e.compare().unwrap();
        run(&e);
    }
    let stable = p.writes();
    e.compare().unwrap();
    run(&e);
    assert_eq!(p.writes(), stable);
    assert_eq!(p.state().events.len(), a.links().len() + 1);
    for l in a.links() {
        let local = a.items.item(&l.key.id);
        assert!(!local.deleted);
        assert_eq!(
            p.event(l.event_id.as_ref().unwrap()).title,
            local.content.title
        );
    }
    for i in 1..=4 {
        let key = i.to_string();
        if a.items.item(&key).deleted {
            e.restore(&Key::todo(&key)).unwrap();
        }
        a.items.edit(&key, |it| it.done = false);
        a.queue(&key);
    }
    for _ in 0..4 {
        run(&e);
        e.compare().unwrap();
    }
    assert_eq!(p.state().events.len(), 5);
    assert_eq!(a.links().len(), 4);
    for l in a.links() {
        let item = a.items.item(&l.key.id);
        let row = p.event(&l.event_id.unwrap());
        let ids: Vec<_> = row.reminders.iter().map(|r| r.id.clone()).collect();
        assert_eq!(
            from_entry(&row, &item.content, &ids, |_| Some(east()))
                .unwrap()
                .content,
            item.content
        );
    }
    let n = p.writes();
    run(&e);
    e.compare().unwrap();
    assert_eq!(n, p.writes());
    e.disable(Close::Clear).unwrap();
    assert_eq!(p.state().events.len(), 1);
    assert_eq!(p.event(&id), original);
}
#[test]
fn t31_changed_decision_cannot_delete() {
    let a = Local::new(4);
    let p = Phone::new();
    let mut e = a.engine(&p);
    start(&e);
    let back = p.event("3");
    for id in ["1", "2", "3"] {
        p.state().events.remove(id);
    }
    e.compare().unwrap();
    e.now += Duration::seconds(11);
    let pending = e.compare().unwrap().pending;
    p.state().events.insert("3".into(), back);
    assert!(e.decide(&pending, BulkChoice::Delete).is_err());
    assert_eq!(a.links().len(), 4);
}
#[test]
fn t23_guest_every_path_and_readonly() {
    for guest in [true, false] {
        let a = Local::new(0);
        let p = Phone::new();
        let e = a.engine(&p);
        enable(&e);
        let id = p.state().put(&sample());
        p.state().row(&id).has_guests = guest;
        p.state().cal.writable = guest;
        let original = p.event(&id);
        let c = p.state().cal.clone();
        let k = e.convert(&c, &original, Scope::Series).unwrap();
        for done in [true, false] {
            a.items.edit(&k.id, |i| {
                i.content.title.push('!');
                i.done = done;
            });
            a.queue(&k.id);
            run(&e);
            e.compare().unwrap();
        }
        a.items.edit(&k.id, |i| i.deleted = true);
        a.queue(&k.id);
        run(&e);
        let g = seen_guard(&c, &original).unwrap();
        let outcome = e.delete_original(ConfirmedDelete::by_user(&g).unwrap(), Scope::Series);
        assert_eq!(outcome.is_ok(), guest);
        e.disable(Close::Clear).unwrap();
        assert_eq!(p.writes(), 0);
        assert_eq!(p.event(&id), original);
    }
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    start(&e);
    p.state().row("1").has_guests = true;
    let n = p.writes();
    a.items.edit("1", |i| {
        i.content.title.push('!');
        i.done = true;
    });
    a.queue("1");
    run(&e);
    e.compare().unwrap();
    e.disable(Close::Clear).unwrap();
    assert_eq!(n, p.writes());
}
#[test]
fn t48_t50_takeover_and_duplicate_order() {
    let a = Local::new(1);
    let p = Phone::new();
    let mut e = a.engine(&p);
    enable(&e);
    let regs = [
        Registration {
            device: "a",
            registered_at: now(),
            server_seq: 1,
            takeover: false,
        },
        Registration {
            device: "b",
            registered_at: now() + Duration::days(1),
            server_seq: 2,
            takeover: true,
        },
    ];
    let k = Key::todo("1");
    let synced = |n| Coordination::Synced {
        device: "b",
        registrations: &regs[..n],
    };
    e.now += Duration::days(1);
    a.items.edit("1", |i| {
        i.content.time = Time::Todo {
            day: Some(date("2027-01-03")),
            clock: None,
        }
    });
    assert_eq!(
        e.run_one(&k, true, synced(1), &BTreeMap::new()).unwrap(),
        Some(Creation::RegisterTakeover)
    );
    e.run_one(&k, true, synced(2), &BTreeMap::new()).unwrap();
    assert_eq!(p.state().events.len(), 1);
    let mut first = p.event("1");
    first.marker = Some("aiolist://system/scl_first?item=1".into());
    p.state().push(first);
    p.state().put(&sample());
    let order = BTreeMap::from([("1".into(), 2), ("2".into(), 1)]);
    let b = Local::new(1);
    b.items.edit("1", |i| i.content = a.items.item("1").content);
    let peer = b.engine(&p);
    enable(&peer);
    peer.run_one(&k, true, synced(2), &order).unwrap();
    assert_eq!(p.state().events.keys().collect::<Vec<_>>(), vec!["2", "3"]);
    assert_eq!(b.links()[0].event_id.as_deref(), Some("2"));
}
#[test]
fn t18_t38_interrupt_completion_and_undo() {
    for step in 1..=8 {
        let a = Local::new(1);
        let p = Phone::new();
        let mut e = a.engine(&p);
        start(&e);
        a.items.edit("1", |i| i.done = true);
        a.queue("1");
        {
            let mut s = p.state();
            s.kill = s.calls + step;
        }
        let _ = e.run(true, Coordination::Standalone, &BTreeMap::new());
        p.state().kill = 0;
        e.now += Duration::minutes(2);
        run(&e);
        assert_eq!(
            a.items.item("1").content.reminders.minutes,
            vec![0, 15, 1440],
            "{step}"
        );
        a.items.edit("1", |i| i.done = false);
        a.queue("1");
        run(&e);
        assert_eq!(p.event("1").reminders.len(), 3, "{step}");
    }
}
#[test]
fn t46_stale_calendar_and_original_writeback() {
    let a = Local::new(0);
    let p = Phone::new();
    let e = a.engine(&p);
    enable(&e);
    let id = p.state().put(&sample());
    let old = p.event(&id);
    let key = e.convert(&calendar(), &old, Scope::Series).unwrap();
    a.items
        .edit(&key.id, |i| i.content.location = "新地点".into());
    a.queue(&key.id);
    run(&e);
    assert_eq!(p.event(&id).location.as_deref(), Some("新地点"));
    assert_eq!(p.event(&id).reminders, old.reminders);
    p.state().row(&id).title = "新标题".into();
    e.compare().unwrap();
    assert_eq!(a.items.item(&key.id).content.title, "新标题");
    let g = seen_guard(&calendar(), &p.event(&id)).unwrap();
    p.state().cal.account_name.push('!');
    assert!(e
        .delete_original(ConfirmedDelete::by_user(&g).unwrap(), Scope::Series)
        .is_err());
    assert_eq!(p.state().deletes, 0);
}
#[test]
fn t16_registration_rolls_back_with_item() {
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    let key = Key::todo("1");
    register(&a.db, &key, now()).unwrap();
    assert!(db::due(&a.db, now(), false).unwrap().is_empty());
    enable(&e);
    let fail: CoreResult<()> = dashboard_storage::with_tx(&a.db, |tx| {
        register(tx, &key, now())?;
        Err(CoreError::Conflict("rollback".into()))
    });
    assert!(fail.is_err());
    assert_eq!(db::due(&a.db, now(), false).unwrap()[0].generation, 1);
}

#[test]
fn t30_only_one_occurrence_removed() {
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    a.items.edit("1", |i| i.content = variant(1));
    start(&e);
    p.state().row("1").exdate = Some("20270105T011500Z".into());
    e.compare().unwrap();
    assert_eq!(a.links()[0].note.as_deref(), Some("occurrence_removed"));
    assert!(!a.items.item("1").deleted);
}
#[test]
fn t42_t44_remote_alarm_requires_fresh_readback() {
    let a = Local::new(1);
    let p = Phone::new();
    let mut e = a.engine(&p);
    a.items.edit("1", |i| i.content.reminders.alarm = false);
    start(&e);
    a.items.edit("1", |i| {
        i.content.reminders.alarm = true;
        i.change = Change::Remote { received_at: now() };
    });
    a.queue("1");
    run(&e);
    assert_eq!(p.event("1").alarm, Some(false));
    e.now += Duration::minutes(10);
    run(&e);
    assert_eq!(p.event("1").alarm, Some(true));
    a.items.edit("1", |i| {
        i.content.reminders.alarm = false;
        i.change = Change::Local;
    });
    a.queue("1");
    run(&e);
    assert_eq!(p.event("1").alarm, Some(false));
    assert_eq!(p.event("1").reminders.len(), 3);
}
#[test]
fn t29_reused_id_blocks_unrelated_jobs() {
    let a = Local::new(2);
    let p = Phone::new();
    let e = a.engine(&p);
    start(&e);
    let writes = p.writes();
    {
        let mut s = p.state();
        s.clear();
        s.put(&sample());
    }
    a.items.add("3", variant(1));
    a.queue("3");
    let _ = e.run(true, Coordination::Standalone, &BTreeMap::new());
    assert_eq!(p.writes(), writes);
    assert_eq!(a.links().len(), 2);
}
#[test]
fn t36_unmarked_ambiguous_and_t44_no_false_success() {
    let p = Phone::new();
    let a = Local::new(1);
    let e = a.engine(&p);
    enable(&e);
    for _ in 0..2 {
        p.state().put(&a.items.item("1").content);
    }
    let k = Key::todo("1");
    let decision = e
        .run_one(
            &k,
            true,
            Coordination::Synced {
                device: "b",
                registrations: &[],
            },
            &BTreeMap::new(),
        )
        .unwrap();
    assert_eq!(decision, Some(Creation::Review));
    assert_eq!(p.writes(), 0);
    assert_eq!(e.alarm_status(&k).unwrap(), None);
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    start(&e);
    assert_eq!(e.alarm_status(&k).unwrap(), Some(true));
    p.state().row("1").alarm = Some(false);
    assert_eq!(e.alarm_status(&k).unwrap(), Some(false));
    p.state().permitted = false;
    assert!(e.alarm_status(&k).is_err());
}

#[test]
fn t38_one_shot_reschedule_and_t47_local_deletion() {
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    let witness = p.state().put(&sample());
    let before = p.event(&witness);
    start(&e);
    let start = p.event("2").begin;
    a.items.edit("1", |i| {
        i.content.time = Time::Todo {
            day: Some(date("2027-01-02")),
            clock: Some("23:55".parse().unwrap()),
        };
        i.content.reminders.minutes = vec![15, 60];
    });
    a.queue("1");
    run(&e);
    let row = p.event("2");
    assert_eq!(row.begin, start + 86_400_000);
    assert_eq!(
        row.reminders.iter().map(|r| r.minutes).collect::<Vec<_>>(),
        [15, 60]
    );
    p.state().row("2").reminders[0].minutes = 10;
    e.compare().unwrap();
    assert_eq!(a.items.item("1").content.reminders.minutes, [10, 60]);
    a.items.edit("1", |i| {
        i.content.time = Time::Todo {
            day: None,
            clock: None,
        }
    });
    a.queue("1");
    run(&e);
    assert!(a.links().is_empty());
    assert_eq!(p.state().events.len(), 1);
    assert_eq!(p.event(&witness), before);
}

#[test]
fn t50_late_duplicate_can_replace_an_existing_link() {
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    start(&e);
    let mut first = p.event("1");
    first.marker = Some("aiolist://system/scl_earlier?item=1".into());
    p.state().push(first);
    let order = BTreeMap::from([("1".to_string(), 9), ("2".to_string(), 4)]);
    let k = Key::todo("1");
    e.reconcile_copies(
        &k,
        Coordination::Synced {
            device: "a",
            registrations: &[],
        },
        &order,
    )
    .unwrap();
    assert_eq!(a.links()[0].event_id.as_deref(), Some("2"));
    assert_eq!(p.state().events.len(), 1);
    e.compare().unwrap();
    assert!(!a.items.item("1").deleted);
}

#[test]
fn t19_unrelated_standalone_phone_does_not_take_over_after_preview() {
    let a = Local::new(1);
    let p = Phone::new();
    let e = a.engine(&p);
    enable(&e);
    let mut other = saved(write(&variant(1)));
    other.marker = Some("aiolist://system/scl_foreign?item=1".into());
    let id = p.state().push(other);
    let original = p.event(&id);
    run(&e);
    assert_eq!(p.event(&id), original);
    assert_eq!(p.state().events.len(), 2);
    e.disable(Close::Clear).unwrap();
    assert_eq!(p.event(&id), original);
}
