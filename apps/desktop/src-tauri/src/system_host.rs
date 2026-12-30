use dashboard_core::{
    connectors::{self, Access, HubEntry, RawInstance, SystemBridge, SystemCalendar},
    reminder_plan,
    system_sync::{
        CalendarAccess, EntryBatch, EntryWrite, Guard, Request, Session, SystemCalendarWriter,
        SystemEntry,
    },
    CoreError, CoreResult,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::json;
use std::sync::{Arc, Mutex};
use tauri::Manager;

pub(crate) struct Host {
    #[cfg(target_os = "android")]
    handle: tauri::plugin::PluginHandle<tauri::Wry>,
    #[cfg(target_os = "android")]
    changes: std::sync::mpsc::SyncSender<()>,
    session: Session,
    scheduled: Mutex<Vec<String>>,
}

pub(crate) fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let plugin = tauri::plugin::Builder::<tauri::Wry>::new("aio-system").setup(|app, _api| {
        #[cfg(target_os = "android")]
        let (changes, rx) = std::sync::mpsc::sync_channel(1);
        let host = Arc::new(Host {
            #[cfg(target_os = "android")]
            handle: _api.register_android_plugin("com.aiolist.mobile", "AioSystemPlugin")?,
            #[cfg(target_os = "android")]
            changes,
            session: Session::default(),
            scheduled: Mutex::default(),
        });
        #[cfg(target_os = "android")]
        start_worker(app.clone(), host.clone(), rx)?;
        #[cfg(target_os = "android")]
        dashboard_core::actions::install_calendar(host.clone());
        app.manage(host);
        Ok(())
    });
    #[cfg(target_os = "android")]
    let plugin = plugin.on_event(|app, event| {
        if matches!(event, tauri::RunEvent::Resumed) {
            if let Some(host) = app.try_state::<Arc<Host>>() {
                let _ = host.changes.try_send(());
            }
        }
    });
    plugin.build()
}

#[cfg(target_os = "android")]
fn start_worker(
    app: tauri::AppHandle,
    host: Arc<Host>,
    rx: std::sync::mpsc::Receiver<()>,
) -> std::io::Result<()> {
    use std::{sync::mpsc::RecvTimeoutError, time::Duration};
    thread_local! { static WORKING:std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }
    let signal = host.changes.clone();
    // 信号只表示需要重算，队列里已有一个时不必让写入方等待。
    dashboard_core::snapshot::on_change(move || {
        if !WORKING.get() {
            let _ = signal.try_send(());
        }
    });
    let _ = host.changes.try_send(());
    std::thread::Builder::new()
        .name("aio-reminders".into())
        .spawn(move || {
            WORKING.set(true);
            loop {
                if let Some(wait) = host.session.next_wake() {
                    if matches!(rx.recv_timeout(wait), Err(RecvTimeoutError::Disconnected)) {
                        break;
                    }
                } else if rx.recv().is_err() {
                    break;
                }

                loop {
                    match rx.recv_timeout(Duration::from_millis(700)) {
                        Ok(()) => continue,
                        Err(RecvTimeoutError::Disconnected) => return,
                        Err(RecvTimeoutError::Timeout) => break,
                    }
                }
                // 仅本线程的快照回调被抑制。同时发生的手动修改仍会唤醒下一轮。
                if let Ok(c) = dashboard_storage::open_default() {
                    let result = host
                        .session
                        .call(&c, Some(host.as_ref()), Request::Background);
                    // 十秒复查可能删改本机条目。仅本轮有新变化时唤醒界面，前台读取累计结果。
                    if result.is_ok_and(|r| r["changed"] == true) {
                        for window in app.webview_windows().values() {
                            let _ = window
                                .eval("window.dispatchEvent(new Event('aio-calendar-changed'))");
                        }
                    }
                }
                if host.sync().is_err() {
                    eprintln!("[dashboard] 提醒重算失败");
                }
            }
        })?;
    Ok(())
}

fn unavailable() -> CoreError {
    CoreError::Unavailable("连接调用失败".into())
}

#[cfg(any(test, target_os = "android"))]
fn calendar_error(code: &str) -> CoreError {
    match code {
        "calendar_permission" | "calendar_readonly" | "calendar_dingtalk" => {
            CoreError::PermissionDenied(code.into())
        }
        "calendar_guests" => CoreError::Conflict(code.into()),
        "calendar_unavailable" => CoreError::Unavailable(code.into()),
        _ => unavailable(),
    }
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum WriteReply {
    Rows { rows: usize },
    Created { event_id: String },
    Alarm { alarm: serde_json::Value },
}
impl WriteReply {
    fn id(&self) -> CoreResult<String> {
        match self {
            Self::Created { event_id } if !event_id.is_empty() => Ok(event_id.clone()),
            Self::Rows { rows: 0 } => Err(CoreError::Conflict("identity".into())),
            _ => Err(unavailable()),
        }
    }
    fn alarm(&self) -> CoreResult<Option<bool>> {
        match self {
            Self::Alarm {
                alarm: serde_json::Value::Null,
            } => Ok(None),
            Self::Alarm {
                alarm: serde_json::Value::Bool(v),
            } => Ok(Some(*v)),
            Self::Rows { rows: 0 } => Err(CoreError::Conflict("identity".into())),
            _ => Err(unavailable()),
        }
    }
}
#[derive(Deserialize)]
struct Rows {
    rows: usize,
}

#[derive(Deserialize)]
struct Notifications {
    notifications: Access,
    exact: bool,
}

#[derive(Serialize)]
pub(crate) struct ReminderStatus {
    supported: bool,
    access: Access,
    exact: bool,
    scheduled: usize,
    next: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
pub(crate) struct Missed {
    count: usize,
    titles: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SettingsKind {
    App,
    Notification,
    ExactAlarm,
}

impl Host {
    pub(crate) fn phone(&self) -> Option<&dyn SystemCalendarWriter> {
        self.bridge().map(|_| self as &dyn SystemCalendarWriter)
    }

    pub(crate) fn stop(&self, id: &str, clear: bool) -> CoreResult<HubEntry> {
        let c = dashboard_storage::open_default()?;
        let entry = connectors::stop(&c, &self.session, self.phone(), id, clear)?;
        #[cfg(target_os = "android")]
        let _ = self.changes.try_send(());
        Ok(entry)
    }

    pub(crate) fn export(&self, req: Request) -> CoreResult<serde_json::Value> {
        let c = dashboard_storage::open_default()?;
        let phone = self.phone();
        #[cfg(target_os = "android")]
        let wake = req.mutates()
            && (!matches!(req, Request::Sync) || dashboard_core::system_sync::sync_enabled(&c)?);
        let result = self.session.call(&c, phone, req);
        #[cfg(target_os = "android")]
        if wake {
            let _ = self.changes.try_send(());
        }
        result
    }

    pub(crate) fn bridge(&self) -> Option<&dyn SystemBridge> {
        #[cfg(target_os = "android")]
        {
            Some(self)
        }
        #[cfg(not(target_os = "android"))]
        {
            None
        }
    }

    #[cfg(target_os = "android")]
    fn call<T: DeserializeOwned>(&self, name: &str, args: impl Serialize) -> CoreResult<T> {
        self.handle.run_mobile_plugin(name, args).map_err(|err| {
            if let tauri::plugin::mobile::PluginInvokeError::InvokeRejected(response) = err {
                return calendar_error(
                    response
                        .message
                        .as_deref()
                        .or(response.code.as_deref())
                        .unwrap_or_default(),
                );
            }
            unavailable()
        })
    }

    #[cfg(not(target_os = "android"))]
    fn call<T: DeserializeOwned>(&self, _name: &str, _args: impl Serialize) -> CoreResult<T> {
        Err(CoreError::Unavailable("只在手机上可用".into()))
    }

    pub(crate) fn calendar_open(&self, event_id: String, begin: i64, end: i64) -> CoreResult<()> {
        self.call::<serde_json::Value>(
            "calendarOpen",
            json!({"event_id":event_id,"begin":begin,"end":end}),
        )?;
        Ok(())
    }

    pub(crate) fn open_settings(&self, kind: SettingsKind) -> CoreResult<()> {
        self.call::<serde_json::Value>("openSettings", json!({"kind":kind}))?;
        Ok(())
    }

    fn sync(&self) -> CoreResult<()> {
        #[derive(Deserialize)]
        struct Synced {
            scheduled: usize,
        }
        // 手动刷新和后台重算须按顺序取数并提交，避免旧清单后到覆盖新清单。
        let mut times = self.scheduled.lock().map_err(|_| unavailable())?;
        let plan = reminder_plan::current_plan_with_calendar(
            &dashboard_storage::open_default()?,
            chrono::Local::now().naive_local(),
            self,
        )?;
        let result: Synced = self.call("reminderSync", &plan)?;
        *times = plan
            .items
            .into_iter()
            .take(result.scheduled)
            .map(|item| item.at)
            .collect();
        Ok(())
    }

    pub(crate) fn status(&self, request: bool) -> CoreResult<ReminderStatus> {
        if self.bridge().is_none() {
            return Ok(ReminderStatus {
                supported: false,
                access: Access::Unasked,
                exact: false,
                scheduled: 0,
                next: None,
            });
        }
        let command = if request {
            "reminderRequest"
        } else {
            "reminderAccess"
        };
        let access: Notifications = self.call(command, json!({}))?;
        let now = chrono::Local::now().format("%Y-%m-%dT%H:%M").to_string();
        let mut times = self.scheduled.lock().map_err(|_| unavailable())?;
        times.retain(|t| t > &now);
        Ok(ReminderStatus {
            supported: true,
            access: access.notifications,
            exact: access.exact,
            scheduled: times.len(),
            next: times.first().cloned(),
        })
    }

    pub(crate) fn refresh(&self) -> CoreResult<ReminderStatus> {
        if self.bridge().is_some() {
            self.sync()?;
        }
        self.status(false)
    }

    pub(crate) fn missed(&self) -> CoreResult<Missed> {
        if self.bridge().is_none() {
            return Ok(Missed::default());
        }
        self.call("reminderTakeMissed", json!({}))
    }

    pub(crate) fn opened(&self) -> CoreResult<Option<String>> {
        #[derive(Deserialize)]
        struct Opened {
            link: Option<String>,
        }
        if self.bridge().is_none() {
            return Ok(None);
        }
        Ok(self.call::<Opened>("reminderTakeOpened", json!({}))?.link)
    }
}

impl SystemBridge for Host {
    fn markers(&self, id: &str) -> CoreResult<Vec<(String, String)>> {
        Ok(self
            .marked(id)?
            .into_iter()
            .filter(|e| !e.deleted && !e.cancelled)
            .filter_map(|e| Some((e.event_id, e.marker?)))
            .collect())
    }
    fn calendar_access(&self) -> CoreResult<Access> {
        Ok(self.permissions()?.access)
    }
    fn calendars(&self) -> CoreResult<Vec<SystemCalendar>> {
        #[derive(Deserialize)]
        struct Calendars {
            calendars: Vec<SystemCalendar>,
        }
        Ok(self.call::<Calendars>("calendarList", json!({}))?.calendars)
    }
    fn instances(
        &self,
        from_ms: i64,
        to_ms: i64,
        calendars: &[String],
    ) -> CoreResult<Vec<RawInstance>> {
        #[derive(Deserialize)]
        struct Instances {
            instances: Vec<RawInstance>,
        }
        let args = json!({"from_ms":from_ms,"to_ms":to_ms,"calendars":calendars});
        Ok(self.call::<Instances>("calendarInstances", args)?.instances)
    }
}

impl SystemCalendarWriter for Host {
    fn alarm_supported(&self) -> CoreResult<bool> {
        #[derive(Deserialize)]
        struct Capabilities {
            alarm_supported: bool,
        }
        Ok(self
            .call::<Capabilities>("calendarCapabilities", json!({}))?
            .alarm_supported)
    }

    fn permissions(&self) -> CoreResult<CalendarAccess> {
        self.call("calendarAccess", json!({}))
    }
    fn request_access(&self, write: bool) -> CoreResult<CalendarAccess> {
        self.call("calendarRequest", json!({"write":write}))
    }
    fn entries(&self, calendar: &SystemCalendar, ids: &[String]) -> CoreResult<EntryBatch> {
        self.call("calendarEntries", json!({"calendar":calendar,"ids":ids}))
    }
    fn days(&self, calendar_id: &str, all: bool) -> CoreResult<Vec<SystemEntry>> {
        #[derive(Deserialize)]
        struct Days {
            entries: Vec<SystemEntry>,
        }
        Ok(self
            .call::<Days>("calendarDays", json!({"calendar_id":calendar_id,"all":all}))?
            .entries)
    }
    fn marked(&self, calendar_id: &str) -> CoreResult<Vec<SystemEntry>> {
        #[derive(Deserialize)]
        struct Marked {
            entries: Vec<SystemEntry>,
        }
        Ok(self
            .call::<Marked>("calendarMarked", json!({"calendar_id":calendar_id}))?
            .entries)
    }
    fn insert(
        &self,
        calendar: &SystemCalendar,
        marker: &str,
        entry: &EntryWrite,
    ) -> CoreResult<String> {
        self.call::<WriteReply>(
            "calendarInsert",
            json!({"calendar":calendar,"marker":marker,"entry":entry}),
        )?
        .id()
    }
    fn update(&self, guard: &Guard, entry: &EntryWrite) -> CoreResult<usize> {
        Ok(self
            .call::<Rows>("calendarUpdate", json!({"guard":guard,"entry":entry}))?
            .rows)
    }
    fn delete(&self, guard: &Guard) -> CoreResult<usize> {
        Ok(self
            .call::<Rows>("calendarDelete", json!({"guard":guard}))?
            .rows)
    }
    fn delete_once(&self, guard: &Guard, original_begin: i64) -> CoreResult<usize> {
        Ok(self
            .call::<Rows>(
                "calendarDeleteOnce",
                json!({"guard":guard,"original_begin":original_begin}),
            )?
            .rows)
    }
    fn set_reminders(&self, guard: &Guard, add: &[i64], remove: &[String]) -> CoreResult<usize> {
        Ok(self
            .call::<Rows>(
                "calendarSetReminders",
                json!({"guard":guard,"add":add,"remove":remove}),
            )?
            .rows)
    }
    fn occurrence(&self, guard: &Guard, original_begin: i64) -> CoreResult<String> {
        self.call::<WriteReply>(
            "calendarOccurrence",
            json!({"guard":guard,"original_begin":original_begin}),
        )?
        .id()
    }
    fn set_alarm(&self, guard: &Guard, on: bool) -> CoreResult<Option<bool>> {
        self.call::<WriteReply>("calendarSetAlarm", json!({"guard":guard,"on":on}))?
            .alarm()
    }
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;
    #[test]
    fn unsupported_platform_never_requests_permission_or_schedules() {
        let host = Host {
            session: Session::default(),
            scheduled: Mutex::default(),
        };
        assert!(host.bridge().is_none());
        for status in [host.status(false), host.status(true), host.refresh()] {
            assert_eq!(
                serde_json::to_value(status.unwrap()).unwrap(),
                json!({
                    "supported":false,"access":"unasked","exact":false,"scheduled":0,"next":null
                })
            );
        }
        assert!(host.opened().unwrap().is_none());
        assert_eq!(host.missed().unwrap().count, 0);
    }
}

#[cfg(test)]
mod writer_tests {
    use super::*;
    #[test]
    fn zero_rows_is_neither_a_new_event_nor_an_alarm_result() {
        let rejected: WriteReply = serde_json::from_value(json!({"rows":0})).unwrap();
        assert!(rejected.id().is_err());
        assert!(rejected.alarm().is_err());
        for alarm in [None, Some(true), Some(false)] {
            let reply: WriteReply = serde_json::from_value(json!({"alarm":alarm})).unwrap();
            assert_eq!(reply.alarm().unwrap(), alarm);
        }
        let result: WriteReply = serde_json::from_value(json!({"event_id":"77"})).unwrap();
        assert_eq!(result.id().unwrap(), "77");
        for code in [
            "calendar_permission",
            "calendar_unavailable",
            "calendar_readonly",
            "calendar_dingtalk",
            "calendar_guests",
        ] {
            assert!(calendar_error(code).to_string().contains(code));
        }
        assert!(!calendar_error("私人信息").to_string().contains("私人信息"));
    }
}
