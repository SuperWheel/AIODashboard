//! 待办与同步的桌面接口。参数用 camelCase，schedule 内部和返回值用 snake_case。
use crate::{actor, conn, storage, R};
use dashboard_core::{
    blob_store,
    sync_service::{self as sync, SyncConfig, SyncStatus},
    tag_service::{self as tag, EditTag},
    todo_service::{self as todo, CreateTodoInput, EditTodo, TodoDetail, TodoSetDone},
    todo_view::{DayAgenda, DayCounts, TodoHeatmap, TodoView},
    CoreError,
};
use dashboard_domain::{Tag, Todo, TodoAttachment};
use std::path::PathBuf;

pub(crate) fn message(error: CoreError) -> String {
    match error {
        CoreError::Validation(s) | CoreError::Conflict(s) => s,
        CoreError::NotFound(s) => format!("未找到记录：{s}"),
        CoreError::PermissionDenied(s) => format!("没有权限：{s}"),
        CoreError::Unavailable(s) => format!("服务不可用：{s}"),
        CoreError::Storage(e) => format!("数据库错误：{e}"),
    }
}

#[tauri::command]
pub(crate) fn tag_list() -> R<Vec<Tag>> {
    tag::list(&conn()?).map_err(message)
}

#[tauri::command]
pub(crate) fn tag_create(name: String, color: String) -> R<Tag> {
    tag::create(&conn()?, &name, &color, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn tag_edit(id: String, patch: EditTag) -> R<Tag> {
    tag::edit(&conn()?, &id, &patch, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn tag_set_deleted(id: String, deleted: bool) -> R<Tag> {
    tag::set_deleted(&conn()?, &id, deleted, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_calendar(from: String, to: String) -> R<Vec<DayAgenda>> {
    todo::calendar(&conn()?, &from, &to).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_range(from: Option<String>, to: Option<String>) -> R<Vec<TodoView>> {
    todo::list_range(&conn()?, from.as_deref(), to.as_deref()).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_undated() -> R<Vec<TodoView>> {
    todo::undated(&conn()?).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_day_agenda(day: String) -> R<DayAgenda> {
    todo::day_agenda(&conn()?, &day).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_month_summary(month: String) -> R<Vec<DayCounts>> {
    todo::month_summary(&conn()?, &month).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_range_summary(from: String, to: String) -> R<Vec<DayCounts>> {
    todo::range_summary(&conn()?, &from, &to).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_search(query: String, limit: Option<usize>) -> R<Vec<TodoView>> {
    todo::search(&conn()?, &query, limit).map_err(message)
}

/// 完成热力图，`weeks` 缺省 20。
#[tauri::command]
pub(crate) fn todo_heatmap(weeks: Option<u32>) -> R<TodoHeatmap> {
    todo::heatmap(&conn()?, weeks.unwrap_or(20)).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_show(id: String) -> R<TodoDetail> {
    todo::show(&conn()?, &id).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_create(params: CreateTodoInput) -> R<Todo> {
    todo::create(&conn()?, &params, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_create_batch(items: Vec<CreateTodoInput>) -> R<Vec<Todo>> {
    todo::create_batch(&conn()?, &items, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_edit(id: String, patch: EditTodo, occurrence: Option<String>) -> R<Todo> {
    todo::edit(&conn()?, &id, &patch, occurrence.as_deref(), actor()).map_err(message)
}

/// `parent_id` 传 null 提成顶层。
#[tauri::command]
pub(crate) fn todo_set_parent(id: String, parent_id: Option<String>) -> R<Todo> {
    todo::set_parent(&conn()?, &id, parent_id.as_deref(), actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_set_done(id: String, done: bool, occurrence: Option<String>) -> R<TodoSetDone> {
    todo::set_done(&conn()?, &id, done, occurrence.as_deref(), actor()).map_err(message)
}

/// day 为 null 时清除日期，子任务恢复跟随。
#[tauri::command]
pub(crate) fn todo_move(id: String, day: Option<String>) -> R<Todo> {
    todo::move_todo(&conn()?, &id, day.as_deref(), actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_set_deleted(id: String, deleted: bool) -> R<Todo> {
    todo::set_deleted(&conn()?, &id, deleted, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn todo_set_deleted_many(ids: Vec<String>, deleted: bool) -> R<Vec<Todo>> {
    todo::set_deleted_many(&conn()?, &ids, deleted, actor()).map_err(message)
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
pub(crate) async fn todo_attach_image_bytes(
    id: String,
    bytes: Vec<u8>,
    title: Option<String>,
) -> R<TodoAttachment> {
    tauri::async_runtime::spawn_blocking(move || {
        todo::attach_image_bytes(
            &conn()?,
            &id,
            &storage::default_data_dir(),
            &bytes,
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

    use serde_json::{from_value, json};

    #[test]
    fn todo_create_camel_case_and_snake_case_schedule() {
        let input: CreateTodoInput = from_value(json!({
            "title":"备课","parentId":"tdo_p","tagId":"tag_x","reminders":[0,15],"remindAlarm":true,"kind":"todo",
            "links":["https://example.com"],"children":[{"title":"大纲"}],
            "location":"教室","schedule":{"start":{"day":"2026-12-28"},"all_day":true}
        }))
        .unwrap();
        assert_eq!(input.parent_id.as_deref(), Some("tdo_p"));
        assert_eq!(input.tag_id.as_deref(), Some("tag_x"));
        assert_eq!(input.reminders, Some(Some(vec![0, 15])));
        assert!(input.remind_alarm);
        assert_eq!(input.kind, Some(dashboard_domain::TodoKind::Todo));
        assert_eq!(input.links.len(), 1);
        assert_eq!(input.children[0].title, "大纲");
        assert_eq!(input.location, "教室");
        assert!(input.schedule.all_day);
        assert_eq!(
            input.schedule.start.unwrap().day.as_deref(),
            Some("2026-12-28")
        );
        for bad in [
            json!({"title":"x","plannedDay":"2026-12-28"}),
            json!({"title":"x","time":null}),
            json!({"title":"x","remindMinutes":0}),
            json!({"title":"x","remind_minutes":0}),
            json!({"title":"x","schedule":{"allDay":true}}),
            json!({"title":"x","schedule":{"start":{"period":"noon"}}}),
        ] {
            assert!(from_value::<CreateTodoInput>(bad).is_err());
        }
    }

    #[test]
    fn todo_patch_missing_null_and_camel_case() {
        let missing: EditTodo = from_value(json!({"title":"改名"})).unwrap();
        assert_eq!(
            missing,
            EditTodo {
                title: Some("改名".into()),
                ..Default::default()
            }
        );
        let clear: EditTodo = from_value(json!({
            "notes":null,"schedule":null,"location":null,"reminders":null,"tagId":null
        }))
        .unwrap();
        assert_eq!(clear.notes, Some(None));
        assert_eq!(clear.schedule, Some(None));
        assert_eq!(clear.location, Some(None));
        assert_eq!(clear.reminders, Some(None));
        assert_eq!(clear.tag_id, Some(None));
        let set: EditTodo = from_value(json!({
            "schedule":{"end":{"day":"2026-12-28"}},"reminders":[0],"remindAlarm":false,"kind":"event","color":"#123ABC","tagId":"tag_x","sortOrder":2
        }))
        .unwrap();
        assert_eq!(set.reminders, Some(Some(vec![0])));
        assert_eq!(set.remind_alarm, Some(false));
        assert_eq!(set.kind, Some(dashboard_domain::TodoKind::Event));
        assert_eq!(set.color.as_deref(), Some("#123ABC"));
        assert_eq!(set.tag_id, Some(Some("tag_x".into())));
        assert_eq!(set.sort_order, Some(2.0));
        assert_eq!(
            set.schedule.unwrap().unwrap().end.unwrap().day.as_deref(),
            Some("2026-12-28")
        );
        let tag: EditTag = from_value(json!({"sortOrder":3})).unwrap();
        assert_eq!(tag.sort_order, Some(3.0));
        assert!(from_value::<EditTodo>(json!({"time":null})).is_err());
    }

    #[test]
    fn repeat_params_and_response() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        storage::migrate(&c).unwrap();
        let items:Vec<CreateTodoInput>=from_value(json!([{"title":"例会","schedule":{"start":{"day":"2099-01-04"}},"repeat":"weekly","repeatInterval":2,"repeatWeekdays":[7,3]}])).unwrap();
        let t = todo::create_batch(&c, &items, actor()).unwrap().remove(0);
        assert_eq!(json!(t)["repeat_interval"], 2);
        assert_eq!(json!(t)["repeat_weekdays"], json!([3, 7]));
        let patch = from_value(json!({"repeatInterval":3,"repeatWeekdays":[1,5]})).unwrap();
        let t = todo::edit(&c, &t.id, &patch, None, actor()).unwrap();
        assert_eq!(json!(t)["repeat_interval"], 3);
        assert_eq!(json!(t)["repeat_weekdays"], json!([1, 5]));
    }

    #[test]
    fn day_counts_response_matches_typescript() {
        let counts = DayCounts {
            day: "2026-12-24".into(),
            planned_count: 3,
            open_count: 1,
            event_count: 2,
            ended_event_count: 1,
            done_count: 2,
            carried_count: 4,
            total_count: 7,
            level: 4,
            has_open: true,
            special_days: vec![],
        };
        assert_eq!(
            json!(counts),
            json!({
                "day":"2026-12-24", "planned_count":3, "open_count":1,
                "event_count":2, "ended_event_count":1, "done_count":2,
                "carried_count":4, "total_count":7, "level":4, "has_open":true, "special_days":[]
            })
        );
    }

    #[test]
    fn read_image_rejects_path_components() {
        let result = tauri::async_runtime::block_on(todo_read_image("../dashboard.db".into()));
        assert!(result.unwrap_err().contains("SHA-256"));
    }
}
