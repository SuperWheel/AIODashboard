//! 一次应用进程内的日历交互。用户看过的内容只留在有时限的内存表。
use super::*;
use chrono::Local;
use dashboard_storage::sync_repo;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::time::{Duration as Wait, Instant};

mod edit;
pub use edit::EventForm;

pub enum Request {
    Status,
    RequestAccess,
    Preview(Option<String>),
    Confirm(String, Vec<Key>),
    Disable(String),
    WithdrawPreview,
    Withdraw(String),
    DaysPreview,
    DaysConfirm(String, Vec<String>),
    DaysDisable(String),
    Sync,
    Background,
    Decide(Vec<Key>, String),
    Rewrite,
    Restore(Vec<Key>),
    Revert(String),
    Info(Key),
    Detail(String, String, i64),
    Convert(String, String),
    Edit {
        token: String,
        scope: String,
        form: EventForm,
        guests_confirmed: bool,
    },
    Delete(String, String, bool),
    ConfirmDelete(Vec<Key>),
    KeepOriginal(Vec<Key>),
}
impl Request {
    pub fn mutates(&self) -> bool {
        !matches!(
            self,
            Self::Status
                | Self::RequestAccess
                | Self::Preview(_)
                | Self::WithdrawPreview
                | Self::DaysPreview
                | Self::Info(_)
                | Self::Detail(..)
        )
    }
}
#[derive(Serialize, Default)]
pub struct DaysStatus {
    pub on: bool,
    pub count: usize,
}
#[derive(Serialize, Default)]
pub struct ExportStatus {
    pub withdraw: usize,
    pub unwritten: usize,
    pub days: DaysStatus,
    pub state: &'static str,
    pub paused: Option<&'static str>,
    pub calendar: Option<SystemCalendar>,
    /// 写好的提醒是不是交给系统日历弹，为假时仍由 AIOlist 弹
    pub system_rings: bool,
    pub linked: usize,
    pub waiting: usize,
    pub failed: usize,
    pub missing: Vec<Value>,
    pub deletes: Vec<Value>,
    pub conflicts: Vec<Value>,
    pub notes: Vec<Value>,
}
#[derive(Clone)]
struct Seen {
    cal: SystemCalendar,
    event: SystemEntry,
    begin: i64,
    series: bool,
    editor: edit::Editor,
}
enum Ticket {
    List(Box<Preview>),
    Withdraw(Vec<withdraw::Withdrawal>),
    Days(days::DayPreview),
    Event(Box<Seen>),
}
#[derive(Default)]
struct State {
    generation: u64,
    tickets: VecDeque<(String, Instant, Ticket)>,
    // 本机删待办前通过 export_item 展示原日程警告，确认可能早于下一轮后台比对。
    lookups: VecDeque<(Instant, Record)>,
    missing: Vec<Key>,
    shown_missing: Option<String>,
    restored: BTreeMap<Key, String>,
    deletes: BTreeMap<Key, Record>,
    undelivered: BTreeMap<Key, String>,
    changed: bool,
    pause: Option<&'static str>,
    wake: Option<DateTime<Utc>>,
}
fn stale() -> CoreError {
    CoreError::Conflict("preview_changed".into())
}
fn distinct(items: &[Key]) -> CoreResult<()> {
    if items.is_empty() || items.iter().collect::<BTreeSet<_>>().len() != items.len() {
        return Err(stale());
    }
    Ok(())
}
impl State {
    fn reset(&mut self) {
        *self = Self {
            generation: self.generation.wrapping_add(1),
            ..Self::default()
        };
    }
    fn put(&mut self, t: Ticket) -> String {
        self.tickets
            .retain(|(_, at, _)| at.elapsed() < Wait::from_secs(600));
        while self.tickets.len() >= 64 {
            self.tickets.pop_front();
        }
        let token = uuid::Uuid::new_v4().to_string();
        self.tickets.push_back((token.clone(), Instant::now(), t));
        token
    }
    fn take(&mut self, token: &str) -> CoreResult<Ticket> {
        self.remove_ticket(token).map(|(_, ticket)| ticket)
    }
    fn remove_ticket(&mut self, token: &str) -> CoreResult<(Instant, Ticket)> {
        let n = self
            .tickets
            .iter()
            .position(|v| v.0 == token)
            .ok_or_else(stale)?;
        self.tickets
            .remove(n)
            .filter(|v| v.1.elapsed() < Wait::from_secs(600))
            .map(|v| (v.1, v.2))
            .ok_or_else(stale)
    }
    fn event(
        &mut self,
        token: String,
        f: impl FnOnce(&Seen) -> CoreResult<Value>,
    ) -> CoreResult<Value> {
        let (at, Ticket::Event(seen)) = self.remove_ticket(&token)? else {
            return Err(stale());
        };
        let result = f(&seen)?;
        if result["reason"] == "calendar_guests" {
            self.tickets.push_back((token, at, Ticket::Event(seen)));
        }
        Ok(result)
    }
}
#[derive(Default)]
pub struct Session {
    // 只串行化同步。前台操作只拿 state，不能等网络。
    syncing: Mutex<()>,
    state: Mutex<State>,
}
fn view(k: &Key, i: &Item) -> Value {
    let time = match i.content.time {
        Time::Todo { clock, .. } => clock,
        Time::Timed { start, .. } => Some(start.time()),
        _ => None,
    };
    json!({"kind":k.kind,"id":k.id,"title":i.content.title,"day":i.content.time.start(),"time":time.map(|t|t.format("%H:%M").to_string()),"repeat":i.content.repeat.is_some()})
}
fn text(c: &Content, field: &str) -> String {
    match field {
        "title" => c.title.clone(),
        "location" => c.location.clone(),
        "time" => match c.time {
            Time::Timed { start, end } => format!(
                "{} 至 {}",
                start.format("%Y-%m-%d %H:%M"),
                end.format("%Y-%m-%d %H:%M")
            ),
            Time::AllDay { start, end } => format!("{start} 至 {end} 全天"),
            Time::Todo {
                day: Some(d),
                clock: Some(t),
            } => format!("{d} {}", t.format("%H:%M")),
            t => t
                .start()
                .map(|d| d.to_string())
                .unwrap_or_else(|| "无日期".into()),
        },
        "repeat" => c
            .repeat
            .as_ref()
            .map(|r| {
                let unit = match r.spec.repeat {
                    dashboard_domain::TodoRepeat::Daily => "天",
                    dashboard_domain::TodoRepeat::Weekly => "周",
                    dashboard_domain::TodoRepeat::Monthly => "月",
                    dashboard_domain::TodoRepeat::Yearly => "年",
                    _ => return "不重复".into(),
                };
                let mut s = format!("每 {} {unit}", r.spec.interval);
                if !r.spec.weekdays.is_empty() {
                    s.push_str(&format!(" 星期{:?}", r.spec.weekdays))
                }
                s
            })
            .unwrap_or_else(|| "不重复".into()),
        _ => {
            let mut s = c
                .reminders
                .minutes
                .iter()
                .map(|m| {
                    if *m == 0 {
                        "准时".into()
                    } else {
                        format!("提前 {m} 分钟")
                    }
                })
                .collect::<Vec<String>>()
                .join("、");
            if s.is_empty() {
                s = "不提醒".into()
            } else if c.reminders.alarm {
                s.push_str(" 闹钟提醒")
            }
            s
        }
    }
}
fn status<T: TimeZone>(e: &Engine<T>, s: &mut State) -> CoreResult<ExportStatus> {
    let cal = e.target()?;
    let links = db::all(e.db)?;
    let days = DaysStatus {
        on: days_enabled(e.db)?,
        count: links.iter().filter(|l| imported_day(l)).count(),
    };
    let mut out = ExportStatus {
        state: "off",
        withdraw: links.iter().filter(|l| legacy(l)).count(),
        days,
        ..Default::default()
    };
    if cal.is_some() {
        out.state = match s.pause {
            Some("permission") => "needs_permission",
            Some(_) => "paused",
            None => "on",
        };
        out.paused = s.pause.filter(|p| *p != "permission");
        out.calendar = cal.map(|mut c| {
            c.dingtalk |= s.pause == Some("dingtalk");
            c.normalized()
        });
        out.system_rings =
            s.pause != Some("dingtalk") && e.phone.permissions().is_ok_and(|p| p.rings);
        out.unwritten = e.unwritten()?;
    } else if out.days.on {
        // 没开写入时没有 needs_permission 这个状态，读不出来统一按不可用显示。
        out.paused = s
            .pause
            .map(|p| if p == "permission" { "unavailable" } else { p });
    } else {
        return Ok(out);
    }
    let jobs = db::jobs(e.db)?;
    out.failed = jobs.iter().filter(|v| v.last_error.is_some()).count();
    out.waiting = jobs.len() - out.failed;
    let conflicts = db::conflicts(e.db)?;
    s.deletes.clear();
    for l in links {
        let active = if imported_day(&l) {
            out.days.on
        } else {
            out.calendar.is_some()
        };
        if !active {
            continue;
        }
        // 读入的特殊日另计在 days.count，不算写进去的。
        if l.state == "linked" && !imported_day(&l) {
            out.linked += 1;
        }
        let Ok(Some(i)) = e.items.get(e.db, &l.key) else {
            continue;
        };
        let item = view(&l.key, &i);
        if l.origin == "system"
            && l.state == "delete_pending"
            && i.deleted
            && base(&l).is_ok_and(|b| b.protected_original(None).is_none())
        {
            out.deletes.push(item.clone());
            s.deletes.insert(l.key.clone(), l.clone());
        }
        if let Some(note) = l.note.as_deref().or_else(|| {
            jobs.iter()
                .find(|j| j.key == l.key)
                .and_then(|j| j.last_error.as_deref())
        }) {
            // 通讯录里的生日本来就是只读的，详情里已经说明，不算问题。
            if !(imported_day(&l) && note == "calendar_readonly") {
                out.notes.push(json!({"item":item,"note":note}));
            }
        }
        for r in conflicts
            .iter()
            .filter(|v| v.link_id == l.id && e.now - v.created_at <= Duration::days(30))
        {
            let mut c = i.content.clone();
            match r.field.as_str() {
                "title" => c.title = decode(&r.system_value)?,
                "location" => c.location = decode(&r.system_value)?,
                "time" => c.time = decode(&r.system_value)?,
                "repeat" => c.repeat = decode(&r.system_value)?,
                "remind" => c.reminders = decode(&r.system_value)?,
                _ => continue,
            }
            out.conflicts.push(json!({"item":item,"id":r.id,"field":r.field,"ours":text(&i.content,&r.field),"system":text(&c,&r.field),"created_at":r.created_at}));
        }
    }
    out.missing = missing_items(e, &s.missing)?;
    s.shown_missing = Some(hash(&out.missing)?);
    Ok(out)
}
fn missing_items<T: TimeZone>(e: &Engine<T>, keys: &[Key]) -> CoreResult<Vec<Value>> {
    keys.iter()
        .map(|k| {
            let i = e
                .items
                .get(e.db, k)?
                .filter(|i| !i.deleted)
                .ok_or_else(stale)?;
            Ok(view(k, &i))
        })
        .collect()
}
fn as_json(v: impl Serialize) -> CoreResult<Value> {
    serde_json::to_value(v).map_err(|_| invalid())
}
fn preview<T: TimeZone>(e: &Engine<T>, s: &mut State, id: Option<&str>) -> CoreResult<Value> {
    let _round = e.lock()?;
    let calendars = e.calendars(true)?;
    let choices: Vec<_> = calendars.iter().filter(|c| c.writable).collect();
    let empty = |blocked: Option<&str>| json!({"token":null,"calendar":null,"blocked":blocked,"choices":choices,"write":[],"with_reminders":0,"skipped":[],"duplicates":[],"claims":0,"remove":0});
    let p = match e.build_preview(id, &calendars) {
        Ok(p) => p,
        Err(CoreError::Validation(m)) if m == "select_calendar" => return Ok(empty(None)),
        Err(CoreError::PermissionDenied(m)) if id.is_none() && m == "calendar_dingtalk" => {
            return Ok(empty(Some("dingtalk")))
        }
        Err(err) => return Err(err),
    };
    let item = |k: &Key| {
        p.items.iter().find(|(key,_)|key==k).map(|(_,i)|view(k,i)).unwrap_or_else(||json!({"kind":k.kind,"id":k.id,"title":"","day":null,"time":null,"repeat":false}))
    };
    let mut v = json!({"blocked":null,"choices":choices,"calendar":p.calendar,"write":p.write.iter().map(item).collect::<Vec<_>>(),"claims":p.claims.len(),"remove":p.remove,"with_reminders":p.with_reminders,
 "skipped":p.skipped.iter().map(|(k,r)|json!({"item":item(k),"reason":r})).collect::<Vec<_>>(),
 "duplicates":p.duplicates.iter().map(|(k,m)|json!({"item":item(k),"matches":m})).collect::<Vec<_>>()});
    v["token"] = json!(s.put(Ticket::List(Box::new(p))));
    Ok(v)
}
fn info<T: TimeZone>(e: &Engine<T>, s: &mut State, k: &Key) -> CoreResult<Value> {
    let supported = e.phone.alarm_supported().unwrap_or(false);
    let mut out = json!({"linked":false,"origin":null,"note":null,"alarm":null,"alarm_supported":supported,"reminded_by":"none"});
    if k.id.is_empty() {
        return Ok(out);
    }
    if let Some(l) = db::by_item(e.db, k)? {
        if l.origin == "system"
            && l.state == "linked"
            && e.items.get(e.db, k)?.is_some_and(|i| !i.deleted)
        {
            s.lookups.retain(|(_, r)| &r.key != k);
            if s.lookups.len() >= 256 {
                s.lookups.pop_front();
            }
            s.lookups.push_back((Instant::now(), l.clone()));
        }
        out["linked"] = json!(l.event_id.is_some());
        out["origin"] = json!(l.origin);
        out["note"] = json!(l.note);
        out["alarm"] = json!(e.alarm_status(k).ok().flatten());
    }
    if e.items
        .get(e.db, k)?
        .is_some_and(|i| !i.deleted && !i.done && !i.content.reminders.minutes.is_empty())
    {
        out["reminded_by"] = json!(if verified_reminders(e.db, e.phone)
            .is_ok_and(|keys| keys.contains(k))
        {
            "system"
        } else {
            "aiolist"
        });
    }
    Ok(out)
}
fn detail<T: TimeZone>(
    e: &Engine<T>,
    s: &mut State,
    id: String,
    cal_id: String,
    begin: i64,
) -> CoreResult<Value> {
    let cal = e
        .calendars(false)?
        .into_iter()
        .find(|c| c.id == cal_id)
        .ok_or_else(stale)?;
    let event = e.one(&cal, &id)?;
    let repeating = event.rrule.is_some() || event.rdate.is_some();
    if repeating {
        e.verify_instance(&event, begin)?;
    } else if event.begin != begin {
        return Err(stale());
    }
    let editor = edit::Editor::from_entry(&e.tz, &event, begin)?;
    let series = !repeating || !editor.rule_locked;
    let writable = cal.writable && event.marker.is_none();
    let mut v = json!({
        "title":event.title,"day":editor.form.start_day,"time":editor.form.start_time,
        "calendar_name":cal.name,"writable":cal.writable,"has_guests":event.has_guests,
        "repeating":repeating,"series":series,"can_delete":writable,"can_edit":writable,
        "dingtalk":cal.dingtalk,
        "edit_reason":(!writable).then_some(if cal.dingtalk {"calendar_dingtalk"} else {"calendar_readonly"}),
        "form":editor.form,"rule_locked":editor.rule_locked,"remind_locked":editor.remind_locked
    });
    v["token"] = json!(s.put(Ticket::Event(Box::new(Seen {
        cal,
        event,
        begin,
        series,
        editor
    }))));
    Ok(v)
}
fn verify<T: TimeZone>(e: &Engine<T>, seen: &Seen) -> CoreResult<SystemCalendar> {
    let cal = e
        .calendars(false)?
        .into_iter()
        .find(|c| c.id == seen.cal.id)
        .ok_or_else(stale)?;
    if calendar_key(&cal)? != calendar_key(&seen.cal)?
        || e.one(&cal, &seen.event.event_id).map_err(|_| stale())? != seen.event
    {
        return Err(stale());
    }
    Ok(cal)
}

/// 只开了显示时没有写权限，用户确认保存或删除后才申请。
fn write_granted(phone: &dyn SystemCalendarWriter) -> CoreResult<bool> {
    Ok(phone.permissions()?.write == Access::Granted
        || phone.request_access(true)?.write == Access::Granted)
}

fn act<T: TimeZone>(
    e: &Engine<T>,
    seen: &Seen,
    scope: &str,
    delete: Option<bool>,
) -> CoreResult<Value> {
    let scope = match scope {
        "series" if seen.series => Scope::Series,
        "once" if seen.event.rrule.is_some() || seen.event.rdate.is_some() => {
            Scope::Once(seen.begin)
        }
        _ => return Err(invalid()),
    };
    if delete.is_some() && seen.cal.dingtalk {
        return Ok(json!({"deleted":false,"reason":"calendar_dingtalk"}));
    }
    if delete.is_some() && e.phone.permissions()?.access != Access::Granted {
        return Ok(json!({"deleted":false,"reason":"calendar_permission"}));
    }
    let cal = verify(e, seen)?;
    let Some(guests_confirmed) = delete else {
        return Ok(json!({"id":e.convert(&cal,&seen.event,scope)?.id}));
    };
    let reason = if cal.dingtalk {
        Some("calendar_dingtalk")
    } else if seen.event.has_guests && !guests_confirmed {
        Some("calendar_guests")
    } else if !cal.writable {
        Some("calendar_readonly")
    } else if !write_granted(e.phone)? {
        Some("calendar_permission")
    } else {
        None
    };
    if let Some(reason) = reason {
        return Ok(json!({"deleted":false,"reason":reason}));
    }
    let g = seen_guard(&cal, &seen.event)?;
    let r = e.delete_original(
        ConfirmedDelete::by_user(&g, guests_confirmed).ok_or_else(stale)?,
        scope,
    )?;
    Ok(
        json!({"deleted":matches!(r,DeleteResult::Deleted),"reason":if matches!(r,DeleteResult::Deleted){None}else{Some("calendar_guests")}}),
    )
}
fn originals<T: TimeZone>(
    e: &Engine<T>,
    s: &mut State,
    keys: &[Key],
    keep: bool,
) -> CoreResult<()> {
    distinct(keys)?;
    let mut rows = vec![];
    for k in keys {
        let l = db::by_item(e.db, k)?
            .filter(|l| l.origin == "system")
            .ok_or_else(stale)?;
        let item = e
            .items
            .get(e.db, k)?
            .filter(|i| i.deleted)
            .ok_or_else(stale)?;
        let b = base(&l)?;
        let calendar = (!keep).then(|| e.calendar(&l, false)).transpose()?;
        if let Some(c) = &calendar {
            if let Some(reason) = b.protected_original(Some((c, &b.actual))) {
                return Err(CoreError::PermissionDenied(reason.into()));
            }
        }
        let shown = s.deletes.get(k) == Some(&l);
        let local = !keep
            && matches!(item.change, Change::Local)
            && s.lookups.iter().any(|(at, r)| {
                at.elapsed() < Wait::from_secs(600)
                    && r.id == l.id
                    && r.event_id == l.event_id
                    && r.baseline == l.baseline
                    && matches!(l.state.as_str(), "linked" | "delete_pending")
            });
        if !shown && !local {
            return Err(stale());
        }
        let Some(c) = calendar else {
            rows.push((l, None));
            continue;
        };
        e.require_write()?;
        let current = e.one(&c, &b.actual.event_id)?;
        if let Some(reason) = b.protected_original(Some((&c, &current))) {
            return Err(CoreError::PermissionDenied(reason.into()));
        }
        if current != b.actual || !matches_link(&l, &b, &current) {
            return Err(stale());
        }
        rows.push((l, Some(seen_guard(&c, &current)?)));
    }
    for (l, proof) in rows {
        if let Some(g) = proof {
            let result = e.delete_original(
                ConfirmedDelete::by_user(&g, false).ok_or_else(stale)?,
                Scope::Series,
            )?;
            if matches!(result, DeleteResult::Unlinked(_)) {
                return Err(CoreError::PermissionDenied("calendar_guests".into()));
            }
        } else {
            let _round = e.lock()?;
            with_tx(e.db, |tx| {
                if db::by_item(tx, &l.key)?.as_ref() != Some(&l) {
                    return Err(stale());
                }
                e.skip_original(&l)
            })?;
        }
    }
    Ok(())
}

fn prepare_sync<T: TimeZone>(e: &Engine<T>, s: &mut State) -> CoreResult<bool> {
    s.pause = None;
    s.wake = None;
    let target = e.target()?;
    let calendars = e.calendars(false)?;
    if target.is_some() && dingtalk_target(&calendars, target.as_ref()) {
        // 旧目标不能参与缺失比对，否则会把本机条目当成已在系统删除。
        s.pause = Some("dingtalk");
        s.missing.clear();
        return Ok(false);
    }
    e.require_write()?;
    if target
        .as_ref()
        .is_some_and(|t| default_calendar(&calendars, Some(t)).is_none())
    {
        s.pause = Some("disconnected");
        return Ok(false);
    }
    let r = e.compare()?;
    s.missing = r.pending;
    s.wake = r.recheck_at;
    for k in r.deleted {
        if let Some(i) = e.items.get(e.db, &k)? {
            s.undelivered.insert(k, hash(&i)?);
        }
    }
    if let Some(target) = target.filter(|t| r.paused.contains(&t.id)) {
        let raw = e.phone.entries(&target, &[])?;
        s.pause = Some(if !raw.calendar {
            "disconnected"
        } else if raw.live_count == 0 {
            "empty"
        } else {
            "unavailable"
        });
        return Ok(false);
    }
    if !r.paused.is_empty() {
        s.pause = Some("disconnected");
    }
    Ok(true)
}

// 重复请求或已被新操作取代的轮次只返回当前概况，不消费或改写新会话的确认记录。
fn idle_sync<T: TimeZone>(e: &Engine<T>, s: &State) -> CoreResult<Value> {
    let mut view = State {
        pause: s.pause,
        missing: s.missing.clone(),
        ..State::default()
    };
    Ok(json!({"status":status(e, &mut view)?,"deleted":[],"changed":false}))
}

fn sync<'a, T: TimeZone>(
    session: &'a Session,
    e: &Engine<T>,
    mut state: MutexGuard<'a, State>,
    foreground: bool,
    mut exchange: impl FnMut(&Connection) -> CoreResult<()>,
) -> CoreResult<Value> {
    if !sync_enabled(e.db)? {
        state.reset();
        return idle_sync(e, &state);
    }
    let generation = state.generation;
    let before = sync_repo::last_business_op(e.db)?;
    let mut locked = Some(state);
    let result = (|| -> CoreResult<()> {
        if !prepare_sync(e, locked.as_mut().ok_or_else(unavailable)?)? {
            return Ok(());
        }
        if !enabled(e.db)? {
            return Ok(());
        }
        if settings_repo::get(e.db, "sync.url")?.is_some_and(|s| !s.is_empty()) {
            coordinated(e, foreground, |db| {
                // 包括接手时的第二次交换。此时 run、register_owner 等都已释放 Engine 的轮次锁。
                drop(locked.take());
                let network = exchange(db);
                let current = session.state.lock().map_err(|_| unavailable())?;
                let same = current.generation == generation;
                locked = Some(current);
                if !same || !sync_enabled(db)? {
                    return Err(stale());
                }
                network
            })?;
        } else {
            e.run(foreground, Coordination::Standalone, &BTreeMap::new())?;
        }
        Ok(())
    })();
    let mut state = locked.ok_or_else(unavailable)?;
    if state.generation != generation || !sync_enabled(e.db)? {
        return idle_sync(e, &state);
    }
    let s = &mut *state;
    if let Err(err) = result {
        s.pause = Some(if matches!(err, CoreError::PermissionDenied(_)) {
            "permission"
        } else {
            "unavailable"
        });
    }
    for j in db::jobs(e.db)? {
        let at = j
            .next_try_at
            .or_else(|| (j.attempts == 0).then_some(e.now + Duration::minutes(1)));
        if let Some(t) = at.filter(|t| *t > e.now) {
            s.wake = Some(s.wake.map_or(t, |a| a.min(t)))
        }
    }
    let changed_now = before != sync_repo::last_business_op(e.db)?;
    s.changed |= changed_now;
    if !foreground {
        // 后台轮次不更新用户看过的清单，等前台取出后再允许恢复或确认。
        return Ok(json!({"changed":changed_now}));
    }
    let status = status(e, s)?;
    let mut deleted = vec![];
    for (key, proof) in std::mem::take(&mut s.undelivered) {
        if let Some(i) = e.items.get(e.db, &key)?.filter(|i| i.deleted) {
            if proof == hash(&i)? {
                deleted.push(view(&key, &i));
                s.restored.insert(key, proof);
            }
        }
    }
    let changed = std::mem::take(&mut s.changed);
    Ok(json!({"status":status,"deleted":deleted,"changed":changed}))
}
impl Session {
    /// 在第一条外部写入前先核对整批勾选。真正操作仍会逐条消费凭据并再次检查。
    pub(crate) fn check_assistant_event(
        &self,
        c: &Connection,
        phone: &dyn SystemCalendarWriter,
        token: &str,
        writes_original: bool,
    ) -> CoreResult<()> {
        let seen = {
            let state = self.state.lock().map_err(|_| unavailable())?;
            let (_, _, Ticket::Event(seen)) = state
                .tickets
                .iter()
                .find(|(id, at, _)| id == token && at.elapsed() < Wait::from_secs(600))
                .ok_or_else(stale)?
            else {
                return Err(stale());
            };
            seen.clone()
        };
        if !crate::connectors::assistant_calendar_allowed(c, phone, &seen.cal.id)? {
            return Err(stale());
        }
        let engine = Engine {
            db: c,
            phone,
            items: &LocalItems,
            now: Utc::now(),
            zone: &seen.event.timezone,
            tz: Local,
            resolve: |_| None,
        };
        let cal = verify(&engine, &seen)?;
        if writes_original && (cal.dingtalk || seen.cal.dingtalk) {
            return Err(CoreError::PermissionDenied("calendar_dingtalk".into()));
        }
        // 写权限等用户点了确认再申请
        if writes_original
            && (!cal.writable || seen.event.has_guests || seen.event.marker.is_some())
        {
            return Err(stale());
        }
        if seen.event.rrule.is_some() || seen.event.rdate.is_some() {
            engine.verify_instance(&seen.event, seen.begin)?;
        }
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn expire_event(&self, token: &str) {
        let mut state = self.state.lock().unwrap();
        state.tickets.iter_mut().find(|t| t.0 == token).unwrap().1 -= Wait::from_secs(601);
    }

    pub fn next_wake(&self) -> Option<Wait> {
        self.state
            .lock()
            .ok()?
            .wake
            .map(|t| (t - Utc::now()).to_std().unwrap_or_default())
    }
    pub fn call(
        &self,
        c: &Connection,
        phone: Option<&dyn SystemCalendarWriter>,
        req: Request,
    ) -> CoreResult<Value> {
        let Some(phone) = phone else {
            let status = ExportStatus {
                state: "mobile_only",
                ..Default::default()
            };
            return Ok(match req {
                Request::Sync | Request::Background => {
                    json!({"status":status,"changed":false,"deleted":[]})
                }
                Request::Info(_) => {
                    json!({"state":"mobile_only","linked":false,"origin":null,"note":null,"alarm":null,"alarm_supported":false,"reminded_by":"none"})
                }
                _ => json!(status),
            });
        };
        let zone = iana_time_zone::get_timezone().unwrap_or_else(|_| "UTC".into());
        self.perform(
            &Engine {
                db: c,
                phone,
                items: &LocalItems,
                now: Utc::now(),
                zone: &zone,
                tz: Local,
                resolve: |_| None,
            },
            req,
        )
    }
    pub(crate) fn perform<T: TimeZone>(&self, e: &Engine<T>, req: Request) -> CoreResult<Value> {
        self.perform_with_exchange(e, req, |db| {
            crate::sync_service::run_once(db, &dashboard_storage::default_data_dir()).map(|_| ())
        })
    }
    pub(crate) fn perform_with_exchange<T: TimeZone>(
        &self,
        e: &Engine<T>,
        req: Request,
        exchange: impl FnMut(&Connection) -> CoreResult<()>,
    ) -> CoreResult<Value> {
        use Request::*;
        if matches!(req, Sync | Background) && !sync_enabled(e.db)? {
            if let Ok(mut s) = self.state.try_lock() {
                s.wake = None;
            }
            return Ok(
                json!({"status":status(e,&mut State::default())?,"deleted":[],"changed":false}),
            );
        }
        // 后台等上一轮结束再检查期间新增的任务，前台重复同步直接返回。
        let _round = match req {
            Sync => match self.syncing.try_lock() {
                Ok(guard) => Some(guard),
                Err(std::sync::TryLockError::WouldBlock) => {
                    let s = self.state.lock().map_err(|_| unavailable())?;
                    return idle_sync(e, &s);
                }
                Err(_) => return Err(unavailable()),
            },
            Background => Some(self.syncing.lock().map_err(|_| unavailable())?),
            _ => None,
        };
        let mut s = self.state.lock().map_err(|_| unavailable())?;
        match req {
            Status => {}
            RequestAccess => return as_json(e.phone.request_access(true)?),
            Info(k) => return info(e, &mut s, &k),
            Preview(id) => return preview(e, &mut s, id.as_deref()),
            Confirm(token, include) => {
                let Ticket::List(p) = s.take(&token)? else {
                    return Err(stale());
                };
                if !include.is_empty() {
                    distinct(&include)?
                }
                let paused = !p.paused.is_empty();
                e.confirm(*p, &include)?;
                s.reset();
                if paused {
                    s.pause = Some("disconnected");
                }
            }
            Disable(mode) => {
                e.disable(match mode.as_str() {
                    "keep" => Close::Keep,
                    "clear" => Close::Clear,
                    _ => return Err(invalid()),
                })?;
                s.reset();
            }
            WithdrawPreview => {
                let (mut v, rows) = e.withdraw_preview()?;
                if !rows.is_empty() {
                    v["token"] = json!(s.put(Ticket::Withdraw(rows)));
                }
                return Ok(v);
            }
            Withdraw(token) => {
                let Ticket::Withdraw(rows) = s.take(&token)? else {
                    return Err(stale());
                };
                let (removed, failed) = e.withdraw(rows)?;
                return Ok(json!({"removed":removed,"failed":failed,"status":status(e,&mut s)?}));
            }
            DaysPreview => {
                let access = e.request_calendar()?;
                if access != Access::Granted {
                    return Ok(json!({"access":access,"token":null,"items":[]}));
                }
                let preview = e.preview_days()?;
                let items = preview.items();
                return Ok(
                    json!({"access":access,"token":s.put(Ticket::Days(preview)),"items":items}),
                );
            }
            DaysConfirm(token, skip) => {
                let Ticket::Days(preview) = s.take(&token)? else {
                    return Err(stale());
                };
                e.confirm_days(preview, &skip)?;
                s.reset();
            }
            DaysDisable(mode) => {
                e.disable_days(&mode)?;
                s.reset();
            }
            Sync | Background => return sync(self, e, s, matches!(req, Sync), exchange),
            Decide(keys, choice) => {
                distinct(&keys)?;
                if keys != s.missing
                    || !sync_enabled(e.db)?
                    || s.shown_missing.as_ref() != Some(&hash(&missing_items(e, &keys)?)?)
                {
                    return Err(stale());
                }
                let r = e.decide(
                    &keys,
                    match choice.as_str() {
                        "delete" => BulkChoice::Delete,
                        "rewrite" => BulkChoice::KeepAndRewrite,
                        _ => return Err(invalid()),
                    },
                )?;
                s.missing.clear();
                for k in r.deleted {
                    if let Some(i) = e.items.get(e.db, &k)? {
                        s.restored.insert(k, hash(&i)?);
                    }
                }
                if !r.failed.is_empty() {
                    return Err(unavailable());
                }
            }
            Rewrite => {
                e.rewrite_all()?;
                s.generation = s.generation.wrapping_add(1);
                s.missing.clear();
                s.pause = None;
            }
            Restore(keys) => {
                distinct(&keys)?;
                if !sync_enabled(e.db)? {
                    return Err(stale());
                }
                for k in &keys {
                    let i = e
                        .items
                        .get(e.db, k)?
                        .filter(|i| i.deleted)
                        .ok_or_else(stale)?;
                    if s.restored.get(k) != Some(&hash(&i)?) {
                        return Err(stale());
                    }
                }
                for k in keys {
                    e.restore(&k)?;
                    s.restored.remove(&k);
                }
            }
            Revert(id) => {
                if !sync_enabled(e.db)? {
                    return Err(stale());
                }
                e.revert(&id)?;
            }
            Detail(id, cal, at) => return detail(e, &mut s, id, cal, at),
            Convert(token, scope) => return s.event(token, |seen| act(e, seen, &scope, None)),
            Edit {
                token,
                scope,
                form,
                guests_confirmed,
            } => {
                return s.event(token, |seen| {
                    edit::save(e, seen, &scope, form, guests_confirmed)
                });
            }
            Delete(token, scope, guests_confirmed) => {
                return s.event(token, |seen| act(e, seen, &scope, Some(guests_confirmed)));
            }
            ConfirmDelete(keys) => originals(e, &mut s, &keys, false)?,
            KeepOriginal(keys) => originals(e, &mut s, &keys, true)?,
        }
        as_json(status(e, &mut s)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tickets_are_single_use_bounded_and_expire() {
        let mut state = State::default();
        let ticket = || {
            let event = crate::system_sync::tests::saved(crate::system_sync::tests::write(
                &crate::system_sync::tests::sample(),
            ));
            Ticket::Event(Box::new(Seen {
                cal: crate::system_sync::tests::calendar(),
                editor: edit::Editor::from_entry(&Utc, &event, event.begin).unwrap(),
                event,
                begin: 0,
                series: true,
            }))
        };
        let first = state.put(ticket());
        for _ in 0..64 {
            state.put(ticket());
        }
        assert!(state.take(&first).is_err());
        let last = state.put(ticket());
        let entry = state.tickets.back_mut().unwrap();
        entry.1 -= Wait::from_secs(601);
        assert!(state.take(&last).is_err());
        let token = state.put(ticket());
        state.take(&token).unwrap();
        assert!(state.take(&token).is_err());
    }
}
