use crate::{
    system_host::{Host, Missed, ReminderStatus, SettingsKind},
    todo_commands::message,
    R,
};
use dashboard_core::{
    connectors::{
        self, Access, CalendarList, CalendarRange, ConnectorDetail, ConnectorInfo, Patch,
    },
    CoreResult,
};
use std::sync::Arc;
use tauri::State;

async fn blocking<T: Send + 'static>(
    host: State<'_, Arc<Host>>,
    f: impl FnOnce(&Host) -> CoreResult<T> + Send + 'static,
) -> R<T> {
    let host = host.inner().clone();
    tauri::async_runtime::spawn_blocking(move || f(&host).map_err(message))
        .await
        .map_err(|_| "系统连接调用失败".to_string())?
}

#[tauri::command]
pub(crate) async fn connector_list(host: State<'_, Arc<Host>>) -> R<Vec<ConnectorInfo>> {
    blocking(host, |h| {
        connectors::list(
            &dashboard_storage::open_default()?,
            h.bridge(),
            &connectors::registry(),
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn connector_show(host: State<'_, Arc<Host>>, id: String) -> R<ConnectorDetail> {
    blocking(host, move |h| {
        connectors::show(&dashboard_storage::open_default()?, h.bridge(), &id)
    })
    .await
}

#[tauri::command]
pub(crate) async fn connector_set(
    host: State<'_, Arc<Host>>,
    id: String,
    patch: Patch,
) -> R<ConnectorDetail> {
    blocking(host, move |h| {
        connectors::set(&dashboard_storage::open_default()?, h.bridge(), &id, patch)
    })
    .await
}

#[tauri::command]
pub(crate) async fn system_calendar_request(host: State<'_, Arc<Host>>) -> R<Access> {
    blocking(host, Host::calendar_request).await
}

#[tauri::command]
pub(crate) async fn system_calendar_calendars(host: State<'_, Arc<Host>>) -> R<CalendarList> {
    blocking(host, |h| connectors::calendars(h.bridge())).await
}

#[tauri::command]
pub(crate) async fn system_calendar_range(
    host: State<'_, Arc<Host>>,
    from: String,
    to: String,
) -> R<CalendarRange> {
    blocking(host, move |h| {
        connectors::range(&dashboard_storage::open_default()?, h.bridge(), &from, &to)
    })
    .await
}

#[tauri::command]
pub(crate) async fn system_calendar_open(
    host: State<'_, Arc<Host>>,
    event_id: String,
    begin: i64,
    end: i64,
) -> R<()> {
    blocking(host, move |h| h.calendar_open(event_id, begin, end)).await
}

#[tauri::command]
pub(crate) async fn system_settings_open(host: State<'_, Arc<Host>>, kind: SettingsKind) -> R<()> {
    blocking(host, move |h| h.open_settings(kind)).await
}

#[tauri::command]
pub(crate) async fn reminder_status(host: State<'_, Arc<Host>>) -> R<ReminderStatus> {
    blocking(host, |h| h.status(false)).await
}

#[tauri::command]
pub(crate) async fn reminder_request(host: State<'_, Arc<Host>>) -> R<ReminderStatus> {
    blocking(host, |h| h.status(true)).await
}

#[tauri::command]
pub(crate) async fn reminder_refresh(host: State<'_, Arc<Host>>) -> R<ReminderStatus> {
    blocking(host, Host::refresh).await
}

#[tauri::command]
pub(crate) async fn reminder_take_missed(host: State<'_, Arc<Host>>) -> R<Missed> {
    blocking(host, Host::missed).await
}

#[tauri::command]
pub(crate) async fn reminder_take_opened(host: State<'_, Arc<Host>>) -> R<Option<String>> {
    blocking(host, Host::opened).await
}
