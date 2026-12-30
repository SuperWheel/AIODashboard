use crate::{
    system_host::{Host, Missed, ReminderStatus, SettingsKind},
    todo_commands::message,
    R,
};
use dashboard_core::{
    connectors::{
        self, CalendarList, CalendarRange, ConnectorDetail, ConnectorInfo, HubEntry, Patch,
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
        .map_err(|_| "连接调用失败".to_string())?
}

#[tauri::command]
pub(crate) async fn connector_hub(host: State<'_, Arc<Host>>) -> R<Vec<HubEntry>> {
    blocking(host, |h| {
        Ok(connectors::hub(
            &dashboard_storage::open_default()?,
            h.phone(),
        ))
    })
    .await
}

#[tauri::command]
pub(crate) async fn connector_request(host: State<'_, Arc<Host>>, id: String) -> R<HubEntry> {
    blocking(host, move |h| {
        connectors::request(&dashboard_storage::open_default()?, h.phone(), &id)
    })
    .await
}

#[tauri::command]
pub(crate) async fn connector_connect(host: State<'_, Arc<Host>>, id: String) -> R<HubEntry> {
    blocking(host, move |h| {
        connectors::connect(&dashboard_storage::open_default()?, h.phone(), &id)
    })
    .await
}

#[tauri::command]
pub(crate) async fn connector_stop(
    host: State<'_, Arc<Host>>,
    id: String,
    clear: bool,
) -> R<HubEntry> {
    blocking(host, move |h| h.stop(&id, clear)).await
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

use dashboard_core::system_sync::{EventForm, Key, Request};
use serde_json::Value;

#[tauri::command]
pub(crate) async fn system_export_status(host: State<'_, Arc<Host>>) -> R<Value> {
    blocking(host, move |h| h.export(Request::Status)).await
}

#[tauri::command]
pub(crate) async fn system_export_request(host: State<'_, Arc<Host>>) -> R<Value> {
    blocking(host, move |h| h.export(Request::RequestAccess)).await
}

#[tauri::command]
pub(crate) async fn system_export_preview(
    host: State<'_, Arc<Host>>,
    calendar_id: Option<String>,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::Preview(calendar_id))).await
}

#[tauri::command]
pub(crate) async fn system_export_confirm(
    host: State<'_, Arc<Host>>,
    token: String,
    include: Vec<Key>,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::Confirm(token, include))).await
}

#[tauri::command]
pub(crate) async fn system_export_disable(host: State<'_, Arc<Host>>, mode: String) -> R<Value> {
    blocking(host, move |h| h.export(Request::Disable(mode))).await
}

#[tauri::command]
pub(crate) async fn system_export_sync(host: State<'_, Arc<Host>>) -> R<Value> {
    blocking(host, move |h| h.export(Request::Sync)).await
}

#[tauri::command]
pub(crate) async fn system_export_decide(
    host: State<'_, Arc<Host>>,
    items: Vec<Key>,
    choice: String,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::Decide(items, choice))).await
}

#[tauri::command]
pub(crate) async fn system_export_rewrite(host: State<'_, Arc<Host>>) -> R<Value> {
    blocking(host, move |h| h.export(Request::Rewrite)).await
}

#[tauri::command]
pub(crate) async fn system_export_restore(host: State<'_, Arc<Host>>, items: Vec<Key>) -> R<Value> {
    blocking(host, move |h| h.export(Request::Restore(items))).await
}

#[tauri::command]
pub(crate) async fn system_export_revert(host: State<'_, Arc<Host>>, id: String) -> R<Value> {
    blocking(host, move |h| h.export(Request::Revert(id))).await
}

#[tauri::command]
pub(crate) async fn system_export_item(
    host: State<'_, Arc<Host>>,
    kind: String,
    id: String,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::Info(Key { kind, id }))).await
}

#[tauri::command]
pub(crate) async fn system_calendar_detail(
    host: State<'_, Arc<Host>>,
    event_id: String,
    calendar_id: String,
    begin: i64,
) -> R<Value> {
    blocking(host, move |h| {
        h.export(Request::Detail(event_id, calendar_id, begin))
    })
    .await
}

#[tauri::command]
pub(crate) async fn system_calendar_convert(
    host: State<'_, Arc<Host>>,
    token: String,
    scope: String,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::Convert(token, scope))).await
}

#[tauri::command]
pub(crate) async fn system_calendar_edit(
    host: State<'_, Arc<Host>>,
    token: String,
    scope: String,
    form: EventForm,
    guests_confirmed: Option<bool>,
) -> R<Value> {
    blocking(host, move |h| {
        h.export(Request::Edit {
            token,
            scope,
            form,
            guests_confirmed: guests_confirmed.unwrap_or(false),
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn system_calendar_delete(
    host: State<'_, Arc<Host>>,
    token: String,
    scope: String,
    guests_confirmed: Option<bool>,
) -> R<Value> {
    blocking(host, move |h| {
        h.export(Request::Delete(
            token,
            scope,
            guests_confirmed.unwrap_or(false),
        ))
    })
    .await
}

#[tauri::command]
pub(crate) async fn system_calendar_confirm_delete(
    host: State<'_, Arc<Host>>,
    items: Vec<Key>,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::ConfirmDelete(items))).await
}

#[tauri::command]
pub(crate) async fn system_calendar_keep_original(
    host: State<'_, Arc<Host>>,
    items: Vec<Key>,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::KeepOriginal(items))).await
}

#[tauri::command]
pub(crate) async fn system_todo_withdraw_preview(host: State<'_, Arc<Host>>) -> R<Value> {
    blocking(host, move |h| h.export(Request::WithdrawPreview)).await
}

#[tauri::command]
pub(crate) async fn system_todo_withdraw(host: State<'_, Arc<Host>>, token: String) -> R<Value> {
    blocking(host, move |h| h.export(Request::Withdraw(token))).await
}

#[tauri::command]
pub(crate) async fn system_days_preview(host: State<'_, Arc<Host>>) -> R<Value> {
    blocking(host, move |h| h.export(Request::DaysPreview)).await
}

#[tauri::command]
pub(crate) async fn system_days_confirm(
    host: State<'_, Arc<Host>>,
    token: String,
    skip: Vec<String>,
) -> R<Value> {
    blocking(host, move |h| h.export(Request::DaysConfirm(token, skip))).await
}

#[tauri::command]
pub(crate) async fn system_days_disable(host: State<'_, Arc<Host>>, mode: String) -> R<Value> {
    blocking(host, move |h| h.export(Request::DaysDisable(mode))).await
}
