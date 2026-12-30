//! 面向用户的能力边界，命令名与桌面端登记表对应。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Layer {
    Cli,
    Assistant,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Status {
    UserOnly,
    Later,
    Pending,
    UiOnly,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Exception {
    pub title: &'static str,
    pub layer: Layer,
    pub keys: &'static [&'static str],
    pub reason: &'static str,
    pub status: Status,
}
macro_rules! entry {
    ($layer:ident,$status:ident,$title:literal,$keys:expr,$reason:expr) => {
        Exception {
            title: $title,
            layer: Layer::$layer,
            keys: $keys,
            reason: $reason,
            status: Status::$status,
        }
    };
}
const ATTACHMENTS: &[&str] = &[
    "assistant_attachment_capability",
    "assistant_attachment_probe",
    "assistant_attachment_consent",
    "assistant_attachment_add_image",
    "assistant_attachment_add_text",
    "assistant_attachment_remove",
    "assistant_attachment_read",
    "assistant_attachment_recent_photos",
    "assistant_attachment_read_photo",
];
const MESSAGES: &[&str] = &[
    "assistant_send",
    "assistant_cancel",
    "assistant_warm",
    "assistant_confirm",
    "assistant_undo",
];
const HISTORY: &[&str] = &["assistant_session_delete", "assistant_sessions_clear"];
const SHARING: &[&str] = &["assistant_include_todos_get", "assistant_include_todos_set"];
const SERVICES: &[&str] = &[
    "assistant_provider_use",
    "assistant_provider_save",
    "assistant_provider_delete",
    "assistant_provider_test",
    "assistant_models_list",
    "assistant_models_probe",
    "assistant_model_check",
];
const SECRETS: &[&str] = &[
    "assistant_key_set",
    "assistant_key_clear",
    "assistant_key_hint",
];
const MODEL: &[&str] = &["assistant_model_set", "assistant_thinking_set"];
const SWITCHES: &[&str] = &[
    "connector_set",
    "connector_connect",
    "connector_stop",
    "system_export_confirm",
    "system_export_disable",
    "system_todo_withdraw",
    "system_days_confirm",
    "system_days_disable",
];
const MOBILE: &[&str] = &[
    "connector_request",
    "system_export_request",
    "reminder_request",
    "system_calendar_open",
    "system_settings_open",
    "reminder_take_opened",
];
const SWITCH_REASON: &str =
    "显示系统日程、让助手看系统日程、写进系统日历、撤回旧待办和读入特殊日涉及手机系统权限，须由用户在应用内自行决定。";
const MOBILE_REASON: &str =
    "申请日历或通知权限、打开系统日历或设置、处理通知点击需要手机上的系统界面。";
const DELETE: &str = "删除的确认卡片还没做好，请先在应用里操作。";
pub fn exceptions() -> &'static [Exception] {
    &[
        entry!(Assistant, UserOnly, "连接开关", SWITCHES, SWITCH_REASON),
        entry!(Cli, UserOnly, "连接开关", SWITCHES, SWITCH_REASON),
        entry!(Assistant, UiOnly, "手机系统操作", MOBILE, MOBILE_REASON),
        entry!(Cli, UiOnly, "手机系统操作", MOBILE, MOBILE_REASON),
        entry!(
            Assistant,
            Pending,
            "删除、批量删除或恢复待办",
            &["todo_set_deleted", "todo_set_deleted_many"],
            DELETE
        ),
        entry!(
            Assistant,
            Pending,
            "删除或恢复特殊日",
            &["special_day_set_deleted"],
            DELETE
        ),
        entry!(
            Assistant,
            Pending,
            "删除或恢复标签",
            &["tag_set_deleted"],
            DELETE
        ),
        entry!(Assistant, Pending, "移除附件", &["todo_detach"], DELETE),
        entry!(
            Assistant,
            Later,
            "给待办加图片、查看图片",
            &[
                "todo_attach_image",
                "todo_attach_image_bytes",
                "todo_read_image"
            ],
            "还不能在对话中读写待办图片，请先在详情页操作。"
        ),
        entry!(
            Assistant,
            UiOnly,
            "调整附件、特殊日、待办和标签的顺序",
            &[
                "todo_reorder_attachment",
                "special_day_reorder",
                "todo_edit.sort_order",
                "tag_edit.sort_order"
            ],
            "顺序由你在界面中直接调整。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "立即同步",
            &["sync_run"],
            "确认卡片时不能同时联网，请在同步页操作。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "同步地址和令牌",
            &["sync_config_get", "sync_config_set"],
            "同步凭据需要你本人在同步设置里管理。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "切换或管理服务、查看和探测模型列表",
            SERVICES,
            "服务配置和联网测试需要你本人在模型服务页操作。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "管理密钥",
            SECRETS,
            "密钥只能由你本人在模型服务页管理。"
        ),
        entry!(
            Assistant,
            Later,
            "切换模型和思考强度",
            MODEL,
            "暂时只能在模型服务页切换。"
        ),
        entry!(
            Assistant,
            Later,
            "更改助手运行位置",
            &["preferences_set.assistant_host"],
            "目前只有一种运行方式可用。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "查看会话",
            &["assistant_sessions", "assistant_session_load"],
            "对话只附带最近六轮历史，其他会话请自行查看。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "删除会话",
            HISTORY,
            "对话记录只能由你本人删除。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "发送、停止、预热、确认和撤销",
            MESSAGES,
            "对话控制和确认操作由你在应用中发起。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "管理对话附件",
            ATTACHMENTS,
            "照片和文件由你本人授权和选择。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "附带近期待办开关",
            SHARING,
            "只有你能决定是否向模型提供待办。"
        ),
        entry!(
            Assistant,
            UserOnly,
            "打开外部链接",
            &["open_external"],
            "离开应用访问外部网站需要你本人点击。"
        ),
        entry!(
            Assistant,
            Later,
            "更改父任务",
            &["todo_set_parent"],
            "暂时只支持新建时指定父任务。"
        ),
        entry!(
            Cli,
            UserOnly,
            "对话控制、预热、确认和撤销",
            MESSAGES,
            "对话由本人在应用中操作，外部助手可直接使用 action run。"
        ),
        entry!(
            Cli,
            UserOnly,
            "管理对话附件",
            ATTACHMENTS,
            "对话附件由你本人在应用里选择和授权。"
        ),
        entry!(
            Cli,
            UserOnly,
            "管理密钥",
            SECRETS,
            "密钥只能由你本人在模型服务页管理。"
        ),
        entry!(
            Cli,
            UserOnly,
            "管理服务与探测模型",
            SERVICES,
            "服务配置和联网测试需要你本人在模型服务页操作。"
        ),
        entry!(
            Cli,
            Later,
            "切换模型和思考强度",
            MODEL,
            "暂时只能在模型服务页切换。"
        ),
        entry!(
            Cli,
            UserOnly,
            "删除会话",
            HISTORY,
            "对话记录只能由你本人在应用中删除。"
        ),
        entry!(
            Cli,
            UserOnly,
            "附带近期待办开关",
            SHARING,
            "只有你能决定是否向模型提供待办。"
        ),
        entry!(
            Cli,
            UiOnly,
            "打开外部链接",
            &["open_external"],
            "访问外部网站请在应用里点击链接。"
        ),
    ]
}
