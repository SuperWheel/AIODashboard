//! 待办与同步的桌面接口。嵌套输入使用前端 camelCase，输出沿用 core 的 serde 字段。
use crate::{actor, conn, storage, R};
use dashboard_core::{
    blob_store,
    sync_service::{self as sync, SyncConfig, SyncStatus},
    todo_service::{self as todo, CreateTodoInput, TodoDetail},
    todo_view::{DayAgenda, DayCounts, TodoHeatmap},
};
use dashboard_domain::{Todo, TodoAttachment, TodoTime};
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
    time: Option<TodoTime>,
    #[serde(alias = "parent_id")]
    parent_id: Option<String>,
}

impl From<CreateParams> for CreateTodoInput {
    fn from(p: CreateParams) -> Self {
        Self {
            title: p.title,
            notes: p.notes,
            planned_day: p.planned_day,
            links: p.links,
            time: p.time,
            parent_id: p.parent_id,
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

/// 完成热力图，`weeks` 缺省 20。
#[tauri::command]
pub(crate) fn todo_heatmap(weeks: Option<u32>) -> R<TodoHeatmap> {
    todo::heatmap(&conn()?, weeks.unwrap_or(20)).map_err(|e| e.to_string())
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

/// `time` 传 null 清除。
#[tauri::command]
pub(crate) fn todo_set_time(id: String, time: Option<TodoTime>) -> R<Todo> {
    todo::set_time(&conn()?, &id, time, actor()).map_err(|e| e.to_string())
}

/// `parent_id` 传 null 提成顶层。
#[tauri::command]
pub(crate) fn todo_set_parent(id: String, parent_id: Option<String>) -> R<Todo> {
    todo::set_parent(&conn()?, &id, parent_id.as_deref(), actor()).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn todo_set_done(id: String, done: bool) -> R<Todo> {
    todo::set_done(&conn()?, &id, done, actor()).map_err(|e| e.to_string())
}

/// `day` 传 null 时，子任务恢复为跟随父任务的日期。
#[tauri::command]
pub(crate) fn todo_move(id: String, day: Option<String>) -> R<Todo> {
    let conn = conn()?;
    match day {
        Some(day) => todo::move_todo(&conn, &id, &day, actor()),
        None => todo::follow_parent_day(&conn, &id, actor()),
    }
    .map_err(|e| e.to_string())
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
pub(crate) async fn todo_attach_image(
    id: String,
    file: PathBuf,
    title: Option<String>,
) -> R<TodoAttachment> {
    tauri::async_runtime::spawn_blocking(move || {
        todo::attach_image(
            &conn()?,
            &id,
            &storage::default_data_dir(),
            &file,
            title.as_deref(),
            actor(),
        )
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
        assert!(input.time.is_none() && input.parent_id.is_none());
    }

    #[test]
    fn nested_create_input_accepts_time_and_parent() {
        let params: CreateParams = serde_json::from_value(serde_json::json!({
            "title":"x","parentId":"tdo_p","time":{"kind":"period","value":"morning"}
        }))
        .unwrap();
        let input: CreateTodoInput = params.into();
        assert_eq!(input.parent_id.as_deref(), Some("tdo_p"));
        assert_eq!(
            input.time,
            Some(TodoTime::Period(dashboard_domain::DayPeriod::Morning))
        );
        for bad in [
            serde_json::json!({"kind":"period","value":"noon"}),
            serde_json::json!({"kind":"range","value":"15:00"}),
            serde_json::json!({"kind":"at"}),
        ] {
            let value = serde_json::json!({"title":"x","time":bad});
            assert!(serde_json::from_value::<CreateParams>(value).is_err());
        }
    }

    #[test]
    fn read_image_rejects_path_components() {
        let result = tauri::async_runtime::block_on(todo_read_image("../dashboard.db".into()));
        assert!(result.unwrap_err().contains("SHA-256"));
    }
}
