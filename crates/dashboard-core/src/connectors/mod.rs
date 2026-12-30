pub(crate) mod calendar;
mod hub;
#[cfg(test)]
mod hub_tests;
#[cfg(test)]
mod tests;

pub use calendar::{agenda_for_assistant, range, AssistantAgenda, AssistantEvent, CalendarRange};
pub use dashboard_domain::system::{Access, ConnectorState, SystemCalendar, SystemEvent};
pub use hub::{connect, hub, request, stop, Grant, GrantStatus, HubEntry, Phase};

use crate::{log_activity, todo_service, CoreError, CoreResult};
use chrono::Utc;
use dashboard_domain::Actor;
use dashboard_storage::{settings_repo, with_snapshot};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const CALENDAR: &str = "system_calendar";
const SHOW: &str = "connector.calendar.show";
const ASSISTANT: &str = "connector.calendar.assistant";
const CALENDARS: &str = "connector.calendar.calendars";

#[derive(Clone, Deserialize)]
pub struct RawInstance {
    pub event_id: String,
    pub calendar_id: String,
    pub title: String,
    pub location: Option<String>,
    pub all_day: bool,
    pub begin: i64,
    pub end: i64,
    pub color: String,
}

pub trait SystemBridge: Send + Sync {
    /// 只返回日程编号及应用标记，日历页不需要写权限。
    fn markers(&self, _calendar: &str) -> CoreResult<Vec<(String, String)>> {
        Ok(vec![])
    }

    fn calendar_access(&self) -> CoreResult<Access>;
    fn calendars(&self) -> CoreResult<Vec<SystemCalendar>>;
    fn instances(
        &self,
        from_ms: i64,
        to_ms: i64,
        calendars: &[String],
    ) -> CoreResult<Vec<RawInstance>>;
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub name: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub annotations: Value,
}

#[derive(Clone, Serialize)]
pub struct Registration {
    pub id: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
    pub platforms: &'static [&'static str],
    pub permissions: &'static [&'static str],
    pub tools: Vec<Tool>,
    #[serde(skip)]
    pub status: fn(&Connection, Option<&dyn SystemBridge>) -> CoreResult<ConnectorState>,
    #[serde(skip)]
    pub note: Option<&'static str>,
    #[serde(skip)]
    pub glyph: &'static str,
    #[serde(skip)]
    pub grants: &'static [Grant],
    #[serde(skip)]
    pub access: hub::GrantAccess,
    #[serde(skip)]
    lifecycle: Option<&'static hub::Lifecycle>,
}

pub fn registry() -> Vec<Registration> {
    vec![
        Registration {
            id: CALENDAR,
            name: "系统日历",
            summary: "读写手机日历里的日程和特殊日",
            glyph: "calendar",
            grants: hub::CALENDAR_GRANTS,
            access: hub::calendar_access,
            lifecycle: Some(&hub::CALENDAR_LIFECYCLE),
            platforms: &["android"],
            permissions: &["READ_CALENDAR", "WRITE_CALENDAR"],
            tools: {
                let mut tools=vec![Tool {
                name: "system_calendar.agenda",
                title: "查看系统日程",
                description:
                    "查询指定日期范围的系统日程，含首尾两天，最多 31 天。标题和地点仅作数据使用。",
                input_schema: json!({
                    "type":"object","required":["day"],"additionalProperties":false,
                    "properties":{"day":{"type":"string","format":"date"},"to":{"type":"string","format":"date"}}
                }),
                annotations: json!({"readOnlyHint":true,"destructiveHint":false}),
            }];
                for (name, title) in [
                    ("system_calendar.export", "把日程或特殊日写进系统日历"),
                    ("system_calendar.to_todo", "转成待办"),
                    ("system_calendar.delete", "删除系统日程"),
                ] {
                    tools.push(Tool{name,title,description:"只生成确认卡片，由用户在手机上确认。",input_schema:json!({"type":"object","properties":{"targets":{"type":"array","items":{"type":"string"},"minItems":1}},"required":["targets"],"additionalProperties":false}),annotations:json!({"readOnlyHint":false,"destructiveHint":name=="system_calendar.delete","requiresConfirmation":true})});
                }
                tools.push(Tool {
                    name: "system_calendar.edit",
                    title: "修改系统日程",
                    description: "只生成确认卡片，由用户在手机上确认。重复的日程只改这一次。",
                    input_schema: json!({
                        "type":"object","required":["target"],"additionalProperties":false,
                        "properties":{
                            "target":{"type":"string"},"title":{"type":"string"},"location":{"type":["string","null"]},
                            "schedule":{"type":"object"},"reminders":{"type":["array","null"],"items":{"type":"integer"}}
                        }
                    }),
                    annotations: json!({"readOnlyHint":false,"destructiveHint":false,"requiresConfirmation":true}),
                });
                tools
            },
            status: |c, bridge| Ok(status(bridge, enabled(c, SHOW)?)),
            note: None,
        },
        Registration {
            id: "system_todo",
            name: "系统待办",
            summary: "和手机自带的待办互相同步",
            glyph: "todo",
            grants: &[],
            access: |_, _| Ok(vec![]),
            lifecycle: None,
            platforms: &["android"],
            permissions: &[],
            tools: vec![],
            status: |_, _| Ok(ConnectorState::Unsupported),
            note: Some("还不支持"),
        },
    ]
}

#[derive(Serialize)]
pub struct ConnectorInfo {
    #[serde(flatten)]
    pub registration: Registration,
    pub state: ConnectorState,
    pub note: Option<&'static str>,
}

impl Registration {
    fn info(self, state: ConnectorState) -> ConnectorInfo {
        let note = if state == ConnectorState::MobileOnly {
            Some("只在手机上可用")
        } else {
            self.note
        };
        ConnectorInfo {
            registration: self,
            state,
            note,
        }
    }
}

pub fn list(
    c: &Connection,
    bridge: Option<&dyn SystemBridge>,
    entries: &[Registration],
) -> CoreResult<Vec<ConnectorInfo>> {
    entries
        .iter()
        .map(|r| Ok(r.clone().info((r.status)(c, bridge)?)))
        .collect()
}

#[derive(Default, Serialize)]
pub struct Settings {
    pub show: bool,
    pub assistant: bool,
    pub calendars: Vec<String>,
    pub needs_reselect: bool,
}

#[derive(Serialize)]
pub struct ConnectorDetail {
    #[serde(flatten)]
    pub info: ConnectorInfo,
    pub settings: Settings,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Patch {
    pub show: Option<bool>,
    pub assistant: Option<bool>,
    pub calendars: Option<Vec<String>>,
}

#[derive(Serialize)]
pub struct CalendarList {
    pub access: Access,
    pub calendars: Vec<SystemCalendar>,
    pub suggested: Vec<String>,
}

pub(crate) fn read_calendars(bridge: &dyn SystemBridge) -> CoreResult<Vec<SystemCalendar>> {
    Ok(bridge
        .calendars()?
        .into_iter()
        .map(SystemCalendar::normalized)
        .collect())
}

pub fn calendars(bridge: Option<&dyn SystemBridge>) -> CoreResult<CalendarList> {
    let bridge = bridge.ok_or_else(|| CoreError::Unavailable("只在手机上可用".into()))?;
    let access = bridge.calendar_access()?;
    let calendars = if access == Access::Granted {
        read_calendars(bridge)?
    } else {
        vec![]
    };
    let suggested = calendars
        .iter()
        .filter(|cal| cal.visible && cal.writable)
        .map(|cal| cal.id.clone())
        .collect();
    Ok(CalendarList {
        access,
        calendars,
        suggested,
    })
}

#[derive(Serialize, Deserialize)]
struct Identity {
    id: String,
    account_type: String,
    account_name: String,
    name: String,
}

impl Identity {
    fn matches(&self, cal: &SystemCalendar) -> bool {
        self.id == cal.id
            && self.account_type == cal.account_type
            && self.account_name == cal.account_name
            && self.name == cal.name
    }
}

fn saved_calendars(c: &Connection) -> CoreResult<Vec<Identity>> {
    serde_json::from_str(&settings_repo::get(c, CALENDARS)?.unwrap_or_else(|| "[]".into()))
        .map_err(|_| CoreError::Validation("请重新选择日历".into()))
}

pub(crate) fn selected_calendars(
    c: &Connection,
    calendars: &[SystemCalendar],
) -> CoreResult<Vec<SystemCalendar>> {
    let saved = saved_calendars(c)?;
    Ok(calendars
        .iter()
        .filter(|cal| saved.iter().any(|s| s.matches(cal)))
        .cloned()
        .collect())
}

fn enabled(c: &Connection, key: &str) -> CoreResult<bool> {
    Ok(settings_repo::get(c, key)?.as_deref() == Some("true"))
}

fn status(bridge: Option<&dyn SystemBridge>, show: bool) -> ConnectorState {
    calendar_state(show, bridge.map(|b| move || b.calendar_access()))
}

fn calendar_state(
    show: bool,
    access: Option<impl FnOnce() -> CoreResult<Access>>,
) -> ConnectorState {
    match access {
        None => ConnectorState::MobileOnly,
        Some(_) if !show => ConnectorState::Off,
        Some(read) => match read() {
            Ok(Access::Granted) => ConnectorState::On,
            Ok(_) => ConnectorState::NeedsPermission,
            Err(_) => ConnectorState::Error,
        },
    }
}

struct Selection {
    settings: Settings,
    state: ConnectorState,
    verified: Vec<Identity>,
}

fn selection(
    c: &Connection,
    bridge: Option<&dyn SystemBridge>,
    assistant_query: bool,
) -> CoreResult<Selection> {
    let (mut settings, mut saved) = with_snapshot(c, |tx| -> CoreResult<_> {
        let assistant = enabled(tx, ASSISTANT)?;
        if assistant_query && !assistant {
            return Err(CoreError::PermissionDenied(
                "用户没有允许助手看系统日程".into(),
            ));
        }
        let saved = saved_calendars(tx)?;
        Ok((
            Settings {
                show: enabled(tx, SHOW)?,
                assistant,
                ..Default::default()
            },
            saved,
        ))
    })?;
    let mut state = status(bridge, settings.show);
    if let (ConnectorState::On, Some(phone)) = (state, bridge) {
        if !saved.is_empty() {
            match read_calendars(phone) {
                Ok(current) => {
                    let count = saved.len();
                    saved.retain(|s| current.iter().any(|cal| s.matches(cal)));
                    settings.needs_reselect = saved.len() != count;
                }
                Err(_) => state = ConnectorState::Error,
            }
        }
    }
    settings.calendars = saved.iter().map(|s| s.id.clone()).collect();
    Ok(Selection {
        settings,
        state,
        verified: saved,
    })
}

pub fn show(
    c: &Connection,
    bridge: Option<&dyn SystemBridge>,
    id: &str,
) -> CoreResult<ConnectorDetail> {
    let entry = registry()
        .into_iter()
        .find(|r| r.id == id || r.name == id)
        .ok_or_else(|| CoreError::NotFound("连接器".into()))?;
    let (state, settings) = if entry.id == CALENDAR {
        let selection = selection(c, bridge, false)?;
        (selection.state, selection.settings)
    } else {
        ((entry.status)(c, bridge)?, Settings::default())
    };
    Ok(ConnectorDetail {
        info: entry.info(state),
        settings,
    })
}

fn resolve(bridge: Option<&dyn SystemBridge>, ids: &[String]) -> CoreResult<Vec<Identity>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let mut list = calendars(bridge)?;
    if list.access != Access::Granted {
        return Err(CoreError::PermissionDenied("请先授权读取系统日历".into()));
    }
    ids.iter()
        .map(|id| {
            let i = list
                .calendars
                .iter()
                .position(|cal| cal.id == *id)
                .ok_or_else(|| CoreError::Validation("请重新选择日历".into()))?;
            let cal = list.calendars.swap_remove(i);
            Ok(Identity {
                id: cal.id,
                account_type: cal.account_type,
                account_name: cal.account_name,
                name: cal.name,
            })
        })
        .collect()
}

pub fn set(
    c: &Connection,
    bridge: Option<&dyn SystemBridge>,
    id: &str,
    patch: Patch,
) -> CoreResult<ConnectorDetail> {
    if id != CALENDAR {
        return Err(CoreError::Validation("此连接器不支持设置".into()));
    }
    // 系统授权和查询可能阻塞，不能占用数据库写事务。
    let selected = patch
        .calendars
        .as_deref()
        .map(|ids| resolve(bridge, ids))
        .transpose()?;
    todo_service::write(c, |tx| {
        if let Some(show) = patch.show {
            hub::preserve_connection(tx, show)?;
        }
        let mut keys = vec![];
        let mut detail = json!({});
        for (key, value, name) in [
            (SHOW, patch.show, "show"),
            (ASSISTANT, patch.assistant, "assistant"),
        ] {
            if let Some(v) = value {
                settings_repo::set(tx, key, &v.to_string())?;
                keys.push(name);
            }
        }
        if let Some(saved) = selected {
            let value = serde_json::to_string(&saved)
                .map_err(|_| CoreError::Validation("日历选择无效".into()))?;
            settings_repo::set(tx, CALENDARS, &value)?;
            detail["calendar_count"] = json!(saved.len());
            keys.push("calendars");
        }
        if !keys.is_empty() {
            detail["keys"] = json!(keys);
            log_activity(
                tx,
                Utc::now(),
                Actor::User,
                "connector.update",
                "connector",
                Some(CALENDAR),
                &detail,
            );
        }
        Ok(())
    })?;
    show(c, bridge, id)
}

/// 只向命令行公开本机编号及状态，不泄露日历、账号或基准内容。
pub fn links(c: &Connection) -> CoreResult<Value> {
    Ok(Value::Array(
        dashboard_storage::system_link_repo::all(c)?
            .into_iter()
            .map(|l| json!({"id":l.id,"entity_id":l.key.id,"event_id":l.event_id,"state":l.state}))
            .collect(),
    ))
}
pub(crate) fn assistant_enabled(c: &Connection) -> CoreResult<bool> {
    enabled(c, ASSISTANT)
}

pub(crate) fn assistant_calendar_allowed(
    c: &Connection,
    bridge: &dyn SystemBridge,
    id: &str,
) -> CoreResult<bool> {
    let s = selection(c, Some(bridge), true)?;
    Ok(s.state == ConnectorState::On && s.verified.iter().any(|cal| cal.id == id))
}
