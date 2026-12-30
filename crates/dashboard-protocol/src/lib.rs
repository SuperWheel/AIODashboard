//! dashboard-protocol
//!
//! 面向 AI 的稳定输出协议：
//! - 统一 JSON 信封 `{ success, data, error, meta.schema_version }`
//! - 标准 Exit Code（0 成功 / 1 一般错误 / 2 参数错误 / 3 数据不存在 / 4 权限拒绝 / 5 冲突）
//!
//! ## schema_version 历史
//! - "1"：todo 式任务（due_at / todo·doing·done）
//! - "2"：打卡式任务（task-checkin-cards，变更包 003）——Task 字段重构、
//!   新增 checkin/library 命令组、complete/reopen 语义重映射（deprecated）
//! - "3"：任务循环规则（task-recurrence，变更包 004）——Task 增 recurrence 字段、
//!   task create/update 增 --recurrence/--weekdays、SCHEMA_V4 目标区间加循环列
//! - "4"：年总览改滚动窗口（rolling-year-heatmap，变更包 005）——`task overview --period year`
//!   与 library 热力图从日历年改为滚动 53 周（右端为本周），week_index 以窗口起点为第 0 列，
//!   leading_empty_count 恒 0
//! - "5"：任务星级+手动排序（task-priority-drag，变更包 006）——Task 增 priority/sort_order
//!   字段，task create/update 增 --priority
//! - "6"：插件安全加固（变更包 008）——插件列表完整性/授权/修订字段，
//!   permission_denied 错误和默认停用安装；插件协议 v2，数据库 V8。
//! - "7"：按日待办（变更包 010）——新增 todo、sync 命令组，context today 增加
//!   today_todos、overdue_todo_count；已有字段不变。
//! - "8"：待办的时间与一级子任务（变更包 010 切片 1B）——Todo 增 time、parent_id、
//!   day_inherited，列表项增 children 与各项数量，按日视图增 child_due、done_count、
//!   total_count，新增 todo heatmap；列表与月汇总改为只含顶层待办，数据库 V10。
//! - "9"：待办与日程统一（变更包 012），schedule 取代 planned_day 和 time，
//!   视图增 effective、effective_from、remind_at，支持地点、提醒、标签和没有日期的待办。
//! - "10"：特殊日（变更包 013），新增 special-day 命令组，按日视图增 special_days。
//! - "11"：统计与日历查询（变更包 014），新增 stats、待办区间汇总、搜索和批量删除与恢复，
//!   日汇总增 total_count、level、has_open、special_days。
//! - "12"：助手会话（变更包 011），只新增只读 assistant 命令组，已有字段不变，数据库 V13。
//! - "13"：助手动作（变更包 015），增加 action list/run，assistant show 返回通用卡片和查询结果，数据库 V14。
//! - "14"：待办重复（变更包 016），数据库 V15。新增 repeat、occurrence、occurrence_day、
//!   next_day。同一编号可出现多次，以编号和 occurrence.day 区分。done 仅完成指定或当期的一次。
//! - "14"：助手过程（变更包 017），数据库 V16 给 assistant_messages 增加可空的 process。
//!   assistant show --json 的 messages[] 有过程时返回 process（version、status、elapsed_ms、steps），
//!   旧消息和用户消息省略此字段。中途停止且已有内容的回复也存为助手消息，text 可能为空，
//!   请用 process.status == "stopped" 判断停止。action list --json 增加展示用短名 label，调用仍用 name。
//! - "14"：助手归类（变更包 019），增加 todo.list、待办动作的 tag 参数和标签卡片字段。

//! - "15"：助手附件（变更包 018），数据库 V17。assistant show --json 的消息增加 attachments 数组，
//!   仅含 attachment_id、kind、name、mime、size_bytes、width、height，不含内容。
//! - "16"：助手动作补齐待办、特殊日、标签的明细与查询；action run special_day.create 未给 reminders 时带默认提醒；新增 settings、assistant model、todo move-attachment/export-image、todo list --tag、todo add --child；remind_minutes 上限由 10080 放宽到 527040；已有字段未变（021）
//! - "17"：更多重复规则（变更包 022），数据库 V18。仅新增 repeat_interval、repeat_weekdays，
//!   五种 repeat 取值不变，隔周和工作日需结合新字段读取。
//! - "18"：待办与日程分开（变更包 023），数据库 V19。下表为完整迁移目标，写入、统计分片接入。
//!
//! | 协议 17 | 协议 18 | 按 17 写的调用方会怎样 |
//! |---|---|---|
//! | 没有类型 | `kind: "todo" \| "event"` | 不看 `kind` 的会把日程当成起止都填的待办 |
//! | `schedule` 四种写法 | 待办只用 `end`；日程 `start`、`end` 都有 | 「只填开始」的旧条目现在读出来在 `end` 里，`start` 是 null |
//! | `schedule.start.period` | 去掉 | 读不到这个键；写入带它返回校验错误（退出码 2） |
//! | `remind_minutes: number \| null` | 去掉，改为 `reminders: number[]` | 读不到；写入带它返回校验错误 |
//! | `remind_at: string \| null` | 去掉，改为 `remind_times: string[]` | 读不到 |
//! | 只填日期不提醒 | 按当天 09:00 提醒 | — |
//! | 新建不给提醒 = 不提醒 | 有日期的带一个「准时」；不要提醒传 `[]` | 用旧写法新建的会多出一个提醒 |
//! | 过了钟点不算逾期 | 当天过了到期钟点 `is_overdue = true`、`overdue_days = 0` | 只看 `overdue_days > 0` 的会漏掉当天逾期的 |
//! | `overdue_todo_count` 是顺延的条数 | 是 `is_overdue` 的条数 | 数字可能变大 |
//! | 起止都填的可以 `todo done` | 日程不能打勾，返回校验错误（退出码 2） | — |
//! | 日程的 `status` 会变成 `done` | 恒为 `open`，看 `event_state` | 按 `status` 数完成的会漏掉日程 |
//! | `effective_from` 有 `children` | 没有 | — |
//! | 统计 `done_count = on_time_count + late_count` | 还要加 `event_count` | 自己算按时率的要改分母 |
//! | `CompletedItem.band` 必有 | 全天日程为 null | — |
//! | 没有 | `color`、`event_state`、`event_count`、`ended_event_count` | — |

//!
//! - "19"：系统日历和本机提醒（020），数据库 V20。Todo 新增布尔值 `remind_alarm`，
//!   默认 false，随 sync.protocol/v1 合并。旧客户端可跳过，升级时从已有操作补读。
//!   偏好新增 `reminder_show_title`，默认 false。退出码、既有字段和同步协议版本不变。
//! - "20"：系统日历第二轮（024），数据库 V21。特殊日视图新增 `source`（aiolist 或 system）
//!   和 `source_readonly`。提醒清单（`reminder upcoming`）每项新增布尔值 `alarm`。
//!   退出码和同步协议不变。
//!
//! - "21"：新建待办和日程默认不提醒（025）。编号 20 由变更包 024 使用。
//!   字段、退出码、同步协议不变。已有条目不变。
//!
//! | 协议 19 | 协议 21 | 按 19 写的调用方会怎样 |
//! |---|---|---|
//! | 新建有日期、不给提醒 → `[0]` | `[]` | 想要准时提醒的要写 `--remind 0` 或 `"reminders":[0]`，否则不会提醒 |
//! | 不要提醒要写 `--no-remind` 或 `[]` | 可以不写，写了照样有效 | 无 |

pub mod sync;

use serde::Serialize;

pub const SCHEMA_VERSION: &str = "21";

/// 标准 Exit Code。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExitCode {
    Ok = 0,
    GeneralError = 1,
    UsageError = 2,
    NotFound = 3,
    PermissionDenied = 4,
    Conflict = 5,
}

impl From<ExitCode> for i32 {
    fn from(c: ExitCode) -> i32 {
        c as i32
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ApiErrorBody {
    pub code: &'static str,
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct Meta {
    pub schema_version: &'static str,
}

/// 统一 JSON 信封。机器输出格式不随 UI 调整而变化。
#[derive(Debug, Serialize)]
pub struct Envelope<T> {
    pub success: bool,
    pub data: Option<T>,
    pub error: Option<ApiErrorBody>,
    pub meta: Meta,
}

impl<T> Envelope<T>
where
    T: Serialize,
{
    pub fn ok(data: T) -> Self {
        Self {
            success: true,
            data: Some(data),
            error: None,
            meta: Meta {
                schema_version: SCHEMA_VERSION,
            },
        }
    }
}

impl Envelope<()> {
    pub fn err(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            success: false,
            data: None,
            error: Some(ApiErrorBody {
                code,
                message: message.into(),
            }),
            meta: Meta {
                schema_version: SCHEMA_VERSION,
            },
        }
    }
}

impl<T: Serialize> Envelope<T> {
    /// 序列化为 pretty JSON 字符串。
    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).unwrap_or_else(|_| {
            "{\"success\":false,\"error\":{\"code\":\"internal\",\"message\":\"serialize failed\"}}"
                .to_string()
        })
    }
}

#[test]
fn r025_a6_schema_version_on_success_and_error() {
    assert_eq!(Envelope::ok(()).meta.schema_version, "21");
    assert_eq!(
        Envelope::err("validation", "无效").meta.schema_version,
        "21"
    );
}
