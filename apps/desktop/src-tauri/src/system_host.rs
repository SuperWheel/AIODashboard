use dashboard_core::{
    connectors::{Access, RawInstance, SystemBridge, SystemCalendar},
    reminder_plan, CoreError, CoreResult,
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
            scheduled: Mutex::default(),
        });
        #[cfg(target_os = "android")]
        start_worker(host.clone(), rx)?;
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
fn start_worker(host: Arc<Host>, rx: std::sync::mpsc::Receiver<()>) -> std::io::Result<()> {
    use std::{sync::mpsc::RecvTimeoutError, time::Duration};
    let signal = host.changes.clone();
    // 信号只表示需要重算，队列里已有一个时不必让写入方等待。
    dashboard_core::snapshot::on_change(move || {
        let _ = signal.try_send(());
    });
    let _ = host.changes.try_send(());
    std::thread::Builder::new()
        .name("aio-reminders".into())
        .spawn(move || {
            while rx.recv().is_ok() {
                loop {
                    match rx.recv_timeout(Duration::from_millis(700)) {
                        Ok(()) => continue,
                        Err(RecvTimeoutError::Disconnected) => return,
                        Err(RecvTimeoutError::Timeout) => break,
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
    CoreError::Unavailable("系统连接调用失败".into())
}

#[derive(Deserialize)]
struct CalendarAccess {
    access: Access,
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
        self.handle
            .run_mobile_plugin(name, args)
            .map_err(|_| unavailable())
    }

    #[cfg(not(target_os = "android"))]
    fn call<T: DeserializeOwned>(&self, _name: &str, _args: impl Serialize) -> CoreResult<T> {
        Err(CoreError::Unavailable("只在手机上可用".into()))
    }

    pub(crate) fn calendar_request(&self) -> CoreResult<Access> {
        Ok(self
            .call::<CalendarAccess>("calendarRequest", json!({}))?
            .access)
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
        let plan = reminder_plan::current_plan(
            &dashboard_storage::open_default()?,
            chrono::Local::now().naive_local(),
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
    fn calendar_access(&self) -> CoreResult<Access> {
        Ok(self
            .call::<CalendarAccess>("calendarAccess", json!({}))?
            .access)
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

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;
    #[test]
    fn unsupported_platform_never_requests_permission_or_schedules() {
        let host = Host {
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
