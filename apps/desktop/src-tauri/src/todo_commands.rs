//! 待办与同步的桌面接口。嵌套输入使用前端 camelCase，输出沿用 core 的 serde 字段。
use crate::{actor, conn, storage, R};
use dashboard_core::{
    blob_store,
    sync_service::{self as sync, SyncConfig, SyncStatus},
    todo_service::{self as todo, CreateTodoInput, TodoDetail},
    todo_view::{DayAgenda, DayCounts},
};
use dashboard_domain::{Todo, TodoAttachment};
use std::path::PathBuf;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateParams {
    title: String,
    #[serde(default)]
    notes: String,
    #[serde(alias = "planned_day", alias = "day")]
    planned_day: Option<String>,
    #[serde(default)]
    links: Vec<String>,
}

impl From<CreateParams> for CreateTodoInput {
    fn from(p: CreateParams) -> Self {
        Self {
            title: p.title,
            notes: p.notes,
            planned_day: p.planned_day,
            links: p.links,
        }
    }
}

#[tauri::command]
pub(crate) fn todo_day_agenda(day: String) -> R<DayAgenda> {
    todo::day_agenda(&conn()?, &day).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_month_summary(month: String) -> R<Vec<DayCounts>> {
    todo::month_summary(&conn()?, &month).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_show(id: String) -> R<TodoDetail> {
    todo::show(&conn()?, &id).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_create(params: CreateParams) -> R<Todo> {
    todo::create_todo(&conn()?, &params.into(), actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_create_batch(items: Vec<CreateParams>) -> R<Vec<Todo>> {
    let inputs = items.into_iter().map(Into::into).collect::<Vec<_>>();
    todo::create_batch(&conn()?, &inputs, actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_edit(
    id: String,
    title: Option<String>,
    notes: Option<String>,
    sort_order: Option<f64>,
) -> R<Todo> {
    todo::edit_todo(
        &conn()?,
        &id,
        title.as_deref(),
        notes.as_deref(),
        sort_order,
        actor(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_set_done(id: String, done: bool) -> R<Todo> {
    todo::set_done(&conn()?, &id, done, actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_move(id: String, day: String) -> R<Todo> {
    todo::move_todo(&conn()?, &id, &day, actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_set_deleted(id: String, deleted: bool) -> R<Todo> {
    todo::set_deleted(&conn()?, &id, deleted, actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_attach_link(
    id: String,
    url: String,
    title: Option<String>,
) -> R<TodoAttachment> {
    todo::attach_link(&conn()?, &id, &url, title.as_deref(), actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn todo_attach_image(id: String, file: PathBuf) -> R<TodoAttachment> {
    tauri::async_runtime::spawn_blocking(move || {
        todo::attach_image(&conn()?, &id, &storage::default_data_dir(), &file, actor())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) fn todo_detach(id: String) -> R<TodoAttachment> {
    todo::detach(&conn()?, &id, actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_reorder_attachment(id: String, sort_order: f64) -> R<TodoAttachment> {
    todo::reorder_attachment(&conn()?, &id, sort_order, actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn todo_read_image(sha256: String) -> R<Vec<u8>> {
    tauri::async_runtime::spawn_blocking(move || {
        blob_store::read(&storage::default_data_dir(), &sha256).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) fn sync_config_get() -> R<SyncConfig> {
    sync::config_get(&conn()?).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn sync_config_set(url: String, token: String) -> R<SyncConfig> {
    sync::config_set(&conn()?, &url, &token, actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn sync_status() -> R<SyncStatus> {
    sync::status(&conn()?).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn sync_run() -> R<SyncStatus> {
    tauri::async_runtime::spawn_blocking(|| {
        sync::run_once(&conn()?, &storage::default_data_dir()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_create_input_keeps_planned_day() {
        let params: CreateParams = serde_json::from_value(serde_json::json!({
            "title":"x","plannedDay":"2026-12-16","links":["https://example.com"]
        }))
        .unwrap();
        let input: CreateTodoInput = params.into();
        assert_eq!(input.planned_day.as_deref(), Some("2026-12-16"));
        assert!(input.notes.is_empty());
        assert_eq!(input.links.len(), 1);
    }

    #[test]
    fn read_image_rejects_path_components() {
        let result = tauri::async_runtime::block_on(todo_read_image("../dashboard.db".into()));
        assert!(result.unwrap_err().contains("SHA-256"));
    }
}
