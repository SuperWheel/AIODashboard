use crate::assistant_host::Host;
use dashboard_assistant::*;
use dashboard_core::{assistant_attachments as files, assistant_service as svc, preferences};
use dashboard_domain::{
    Actor, AssistantAttachment, CommitResult, SessionSummary, StoredSession, UndoResult,
};
use serde_json::Value;
use std::sync::Arc;
use tauri::{async_runtime::spawn_blocking, ipc::Channel, State};

async fn background<T: Send + 'static>(
    state: State<'_, Arc<Host>>,
    work: impl FnOnce(&Host) -> Result<T, AssistantError> + Send + 'static,
) -> Result<T, AssistantError> {
    let host = state.inner().clone();
    spawn_blocking(move || work(&host))
        .await
        .map_err(|_| ErrorCode::Unknown)?
}

#[tauri::command]
pub(crate) async fn assistant_send(
    state: State<'_, Arc<Host>>,
    request: SendRequest,
    on_event: Channel<AssistantEvent>,
) -> Result<(), AssistantError> {
    background(state, move |host| {
        host.assistant.send(request, &mut |e| {
            let _ = on_event.send(e);
        })
    })
    .await
}

macro_rules! command {
    ($name:ident($($arg:ident: $ty:ty),*) -> $ret:ty, |$host:ident| $body:expr) => {
        #[tauri::command]
        pub(crate) async fn $name(
            state: State<'_, Arc<Host>>, $($arg: $ty),*
        ) -> Result<$ret, AssistantError> {
            background(state, move |$host| $body).await
        }
    };
}
command!(assistant_attachment_capability() -> AttachmentCapability, |h|
    Ok(h.assistant.models.attachment_capability()?));
command!(assistant_attachment_probe() -> ProbeResult, |h| {
    h.assistant.models.attachment_probe().map_err(AssistantError::image_probe)
});
command!(assistant_attachment_consent() -> (), |h| Ok(h.assistant.models.attachment_consent()?));
command!(assistant_attachment_add_image(bytes: Vec<u8>, name: String) -> AssistantAttachment, |h| {
    #[cfg(target_os = "android")]
    h.image_processed(&name);
    Ok(files::add_image(&h.assistant.connection()?, &bytes, &name)?)
});
command!(assistant_attachment_add_text(text: String, name: String) -> AssistantAttachment, |h|
    Ok(files::add_text(&h.assistant.connection()?, &text, &name)?));
command!(assistant_attachment_remove(attachment_id: String) -> (), |h|
    Ok(files::remove(&h.assistant.connection()?, &attachment_id)?));
command!(assistant_attachment_read(attachment_id: String) -> Vec<u8>, |h|
    Ok(files::read(&h.assistant.connection()?, &attachment_id)?));
#[cfg(target_os = "android")]
command!(assistant_attachment_recent_photos(limit: u32) -> Value, |h| h.recent_photos(limit));
#[cfg(target_os = "android")]
command!(assistant_attachment_read_photo(photo_id: String) -> Value, |h| h.read_photo(&photo_id));
command!(assistant_cancel() -> (), |h| {
    h.assistant.cancel();
    Ok(())
});
command!(assistant_warm() -> (), |h| {
    let _ = h.assistant.warm();
    Ok(())
});
#[tauri::command]
pub(crate) async fn assistant_confirm(
    state: State<'_, Arc<Host>>,
    draft_id: String,
    item_ids: Vec<String>,
) -> Result<CommitResult, AssistantError> {
    let host = state.inner().clone();
    let done = background(state, move |h| {
        Ok(svc::confirm(
            &h.assistant.connection()?,
            &draft_id,
            &item_ids,
        )?)
    })
    .await?;
    spawn_blocking(move || host.assistant.refresh());
    Ok(done)
}
#[tauri::command]
pub(crate) async fn assistant_undo(
    state: State<'_, Arc<Host>>,
    commit_id: String,
) -> Result<UndoResult, AssistantError> {
    let host = state.inner().clone();
    let done = background(state, move |h| {
        Ok(svc::undo(&h.assistant.connection()?, &commit_id)?)
    })
    .await?;
    spawn_blocking(move || host.assistant.refresh());
    Ok(done)
}
command!(assistant_sessions(limit: Option<usize>) -> Vec<SessionSummary>, |h|
    Ok(svc::list_sessions(&h.assistant.connection()?, limit.unwrap_or(50))?));
command!(assistant_session_load(session_id: String) -> StoredSession, |h|
    Ok(svc::load_session(&h.assistant.connection()?, &session_id)?));
command!(assistant_session_delete(session_id: String) -> (), |h|
    h.assistant.delete_session(&session_id));
command!(assistant_sessions_clear() -> (), |h| h.assistant.clear_sessions());
command!(assistant_include_todos_get() -> bool, |h|
    Ok(svc::include_todos(&h.assistant.connection()?)?));
command!(assistant_include_todos_set(enabled: bool) -> (), |h| {
    svc::set_include_todos(&h.assistant.connection()?, enabled)?;
    Ok(())
});
command!(preferences_get() -> Value, |h| Ok(preferences::get(&h.assistant.connection()?)?));
command!(preferences_set(patch: Value) -> Value, |h|
    Ok(preferences::set(&h.assistant.connection()?, patch, Actor::User)?));
command!(open_external(url: String) -> (), |h| h.open_external(&url));

// 测试连接和读取模型列表的失败也是正常响应，其余模型命令抛错误代码。
macro_rules! model_command {
    ($name:ident($($arg:ident: $ty:ty),*) -> $ret:ty, ($($value:expr),*) $(, $failure:expr)?) => {
        #[tauri::command]
        pub(crate) async fn $name(
            state: State<'_, Arc<Host>>, $($arg: $ty),*
        ) -> ProviderResult<$ret> {
            let host = state.inner().clone();
            let result = spawn_blocking(move || host.assistant.models.$name($($value),*)).await;
            model_command!(@finish result $(, $failure)?)
        }
    };
    (@finish $result:ident, $failure:expr) => { Ok($result.unwrap_or_else(|_| $failure)) };
    (@finish $result:ident) => { $result.map_err(|_| ErrorCode::Unknown)? };
    ($name:ident($($arg:ident: $ty:ty),*), ($($value:expr),*)) => {
        model_command!($name($($arg: $ty),*) -> ModelSettings, ($($value),*));
    };
}
model_command!(assistant_settings_get(), ());
// 旧版启用说明未涵盖附件。仅显示过新版说明时可同时记录两项同意。
#[tauri::command]
pub(crate) async fn assistant_provider_use(
    state: State<'_, Arc<Host>>,
    service_id: String,
    accept_notice: bool,
    accept_attachments: Option<bool>,
) -> ProviderResult<ModelSettings> {
    let host = state.inner().clone();
    spawn_blocking(move || {
        let models = &host.assistant.models;
        if accept_attachments == Some(true) {
            models.use_with_attachment_notice(&service_id, accept_notice)
        } else {
            models.assistant_provider_use(&service_id, accept_notice)
        }
    })
    .await
    .map_err(|_| ErrorCode::Unknown)?
}
model_command!(assistant_model_set(service_id: String, model_id: String), (&service_id, &model_id));
model_command!(assistant_thinking_set(level: ThinkingLevel), (level));
model_command!(assistant_key_set(service_id: String, key: String), (&service_id, &key));
model_command!(assistant_key_clear(service_id: String), (&service_id));
model_command!(assistant_key_hint(service_id: String) -> Option<String>, (&service_id));
model_command!(assistant_provider_save(draft: ServiceDraft), (draft));
model_command!(assistant_provider_delete(service_id: String), (&service_id));
model_command!(assistant_provider_test(probe: ServiceProbe) -> TestResult,
    (probe), TestResult::Failed(ErrorCode::Unknown.into()));
model_command!(assistant_models_list(probe: ServiceProbe) -> ModelList,
    (probe), ModelList::Failed(ErrorCode::Unknown.into()));
model_command!(assistant_models_probe(probe: ServiceProbe, model_ids: Vec<String>) -> ModelList,
    (probe, model_ids), ModelList::Failed(ErrorCode::Unknown.into()));
model_command!(assistant_model_check(service_id: String, model_id: String), (&service_id, &model_id));

#[cfg(all(test, debug_assertions, not(target_os = "android")))]
#[path = "assistant_command_tests.rs"]
mod tests;
