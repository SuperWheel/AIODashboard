use super::{
    calendar_state, enabled, registry, Access, ConnectorState, Identity, Registration,
    SystemBridge, SystemCalendar, ASSISTANT, CALENDARS, SHOW,
};
use crate::system_sync::{self, Request, Session, SystemCalendarWriter};
use crate::{log_activity, todo_service, CoreError, CoreResult};
use chrono::Utc;
use dashboard_domain::Actor;
use dashboard_storage::{settings_repo, system_link_repo, with_snapshot};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::json;

const CONNECTED: &str = "connector.calendar.connected";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Connected,
    Paused,
    Available,
    MobileOnly,
    Unsupported,
}

#[derive(Serialize)]
pub struct Grant {
    pub id: &'static str,
    pub name: &'static str,
    pub purpose: &'static str,
    pub effect: &'static str,
    pub icon: &'static str,
    pub required: bool,
}

#[derive(Serialize)]
pub struct GrantStatus {
    #[serde(flatten)]
    pub grant: &'static Grant,
    pub access: Access,
}

#[derive(Serialize)]
pub struct HubEntry {
    pub id: &'static str,
    pub name: &'static str,
    pub summary: &'static str,
    pub phase: Phase,
    pub state: ConnectorState,
    pub note: Option<&'static str>,
    pub glyph: &'static str,
    pub grants: Vec<GrantStatus>,
    pub written: usize,
}

type Phone<'a> = &'a dyn SystemCalendarWriter;
type AccessList = Vec<(&'static str, Access)>;
pub type GrantAccess = fn(Phone<'_>, &[&str]) -> CoreResult<AccessList>;
type Inspection = (Phase, ConnectorState, usize);

pub(super) struct Lifecycle {
    inspect: fn(&Connection, bool, &[GrantStatus]) -> CoreResult<Inspection>,
    connect: fn(&Connection, Phone<'_>, &str) -> CoreResult<()>,
    stop: fn(&Connection, &Session, Phone<'_>, &str, bool) -> CoreResult<()>,
}

pub(super) const CALENDAR_GRANTS: &[Grant] = &[
    Grant {
        id: "read",
        name: "读取日历",
        purpose: "把手机日历里的日程和特殊日显示进来",
        effect: "现在读不到系统日程",
        icon: "eye",
        required: true,
    },
    Grant {
        id: "write",
        name: "修改日历",
        purpose: "把这里的日程和特殊日写过去，待办不写",
        effect: "现在只读不写",
        icon: "pencil",
        required: false,
    },
];

pub(super) const CALENDAR_LIFECYCLE: Lifecycle = Lifecycle {
    inspect: inspect_calendar,
    connect: connect_calendar,
    stop: stop_calendar,
};

pub(super) fn calendar_access(phone: Phone<'_>, missing: &[&str]) -> CoreResult<AccessList> {
    // 安卓日历读写属于同一权限组，缺一项也只发起一次请求。
    let access = if !missing.is_empty() {
        phone.request_access(true)?
    } else {
        phone.permissions()?
    };
    Ok(vec![("read", access.access), ("write", access.write)])
}

fn registration(id: &str) -> CoreResult<Registration> {
    registry()
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| CoreError::NotFound("连接器".into()))
}

fn mobile(phone: Option<Phone<'_>>) -> CoreResult<Phone<'_>> {
    phone.ok_or_else(|| CoreError::Unavailable("只在手机上可用".into()))
}

impl Registration {
    fn operations(&self) -> CoreResult<&Lifecycle> {
        self.lifecycle
            .ok_or_else(|| CoreError::Unavailable("还不支持".into()))
    }

    fn grants_for(&self, values: &[(&str, Access)]) -> Vec<GrantStatus> {
        self.grants
            .iter()
            .map(|grant| GrantStatus {
                grant,
                access: values
                    .iter()
                    .find(|(id, _)| *id == grant.id)
                    .map_or(Access::Unasked, |(_, access)| *access),
            })
            .collect()
    }

    fn entry(
        &self,
        c: &Connection,
        phone: Option<Phone<'_>>,
        access: CoreResult<AccessList>,
    ) -> HubEntry {
        let failed = access.is_err();
        let grants = self.grants_for(&access.unwrap_or_default());
        let snapshot = if let Some(ops) = self.lifecycle {
            (ops.inspect)(c, phone.is_some(), &grants)
        } else {
            (self.status)(c, phone.map(|p| p as &dyn SystemBridge))
                .map(|state| (Phase::Available, state, 0))
        };
        let (phase, mut state, written) =
            snapshot.unwrap_or((Phase::Available, ConnectorState::Error, 0));
        if failed {
            state = ConnectorState::Error;
        }
        let (phase, note) = match state {
            ConnectorState::MobileOnly => (Phase::MobileOnly, Some("只在手机上可用")),
            ConnectorState::Unsupported => (Phase::Unsupported, self.note),
            _ => (phase, self.note),
        };
        HubEntry {
            id: self.id,
            name: self.name,
            summary: self.summary,
            phase,
            state,
            note,
            glyph: self.glyph,
            grants,
            written,
        }
    }

    fn current(&self, c: &Connection, phone: Option<Phone<'_>>) -> HubEntry {
        let access = phone.map_or_else(|| Ok(vec![]), |p| (self.access)(p, &[]));
        self.entry(c, phone, access)
    }
}

pub(super) fn entries(
    c: &Connection,
    phone: Option<Phone<'_>>,
    registrations: &[Registration],
) -> Vec<HubEntry> {
    registrations.iter().map(|r| r.current(c, phone)).collect()
}

pub fn hub(c: &Connection, phone: Option<Phone<'_>>) -> Vec<HubEntry> {
    entries(c, phone, &registry())
}

pub fn request(c: &Connection, phone: Option<Phone<'_>>, id: &str) -> CoreResult<HubEntry> {
    let phone = mobile(phone)?;
    let r = registration(id)?;
    let mut access = (r.access)(phone, &[])?;
    let missing: Vec<_> = r
        .grants_for(&access)
        .iter()
        .filter(|g| g.access != Access::Granted)
        .map(|g| g.grant.id)
        .collect();
    if !missing.is_empty() {
        access = (r.access)(phone, &missing)?;
    }
    Ok(r.entry(c, Some(phone), Ok(access)))
}

pub fn connect(c: &Connection, phone: Option<Phone<'_>>, id: &str) -> CoreResult<HubEntry> {
    let phone = mobile(phone)?;
    let r = registration(id)?;
    let ops = r.operations()?;
    let access = (r.access)(phone, &[])?;
    if let Some(missing) = r
        .grants_for(&access)
        .iter()
        .find(|g| g.grant.required && g.access != Access::Granted)
    {
        return Err(CoreError::PermissionDenied(format!(
            "请先授权{}",
            missing.grant.name
        )));
    }
    (ops.connect)(c, phone, r.id)?;
    Ok(r.entry(c, Some(phone), Ok(access)))
}

pub fn stop(
    c: &Connection,
    session: &Session,
    phone: Option<Phone<'_>>,
    id: &str,
    clear: bool,
) -> CoreResult<HubEntry> {
    let phone = mobile(phone)?;
    let r = registration(id)?;
    (r.operations()?.stop)(c, session, phone, r.id, clear)?;
    Ok(r.current(c, Some(phone)))
}

fn calendar_phase(c: &Connection) -> CoreResult<Phase> {
    Ok(match settings_repo::get(c, CONNECTED)?.as_deref() {
        Some("true") => Phase::Connected,
        Some("false") => Phase::Paused,
        _ if enabled(c, SHOW)? || system_sync::sync_enabled(c)? => Phase::Connected,
        _ => Phase::Available,
    })
}

pub(super) fn preserve_connection(c: &Connection, show: bool) -> CoreResult<()> {
    // 旧数据靠显示开关判断是否已连接，须在关闭显示之前补记。
    if show || calendar_phase(c)? == Phase::Connected {
        settings_repo::set(c, CONNECTED, "true")?;
    }
    Ok(())
}

fn inspect_calendar(
    c: &Connection,
    mobile: bool,
    grants: &[GrantStatus],
) -> CoreResult<Inspection> {
    with_snapshot(c, |tx| {
        let read = grants
            .iter()
            .find(|g| g.grant.id == "read")
            .map_or(Access::Unasked, |g| g.access);
        let state = calendar_state(enabled(tx, SHOW)?, mobile.then_some(|| Ok(read)));
        let written = system_link_repo::all(tx)?
            .into_iter()
            .filter(|l| l.origin == "aiolist" && l.event_id.is_some())
            .count();
        Ok((calendar_phase(tx)?, state, written))
    })
}

fn select_calendars(c: &Connection, books: Vec<SystemCalendar>) -> CoreResult<()> {
    let mut saved: Vec<Identity> = settings_repo::get(c, CALENDARS)?
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let count = saved.len();
    saved.retain(|s| books.iter().any(|b| s.matches(b)));
    if !saved.is_empty() && count == saved.len() {
        return Ok(());
    }
    if saved.is_empty() {
        let suggested = books.iter().any(|b| b.visible && b.writable);
        saved = books
            .into_iter()
            .filter(|b| b.visible && (!suggested || b.writable))
            .map(|b| Identity {
                id: b.id,
                account_type: b.account_type,
                account_name: b.account_name,
                name: b.name,
            })
            .collect();
    }
    let value =
        serde_json::to_string(&saved).map_err(|_| CoreError::Validation("日历选择无效".into()))?;
    settings_repo::set(c, CALENDARS, &value)?;
    Ok(())
}

fn connect_calendar(c: &Connection, phone: Phone<'_>, id: &str) -> CoreResult<()> {
    let books = phone.calendars()?;
    todo_service::write(c, |tx| {
        if calendar_phase(tx)? != Phase::Connected {
            settings_repo::set(tx, SHOW, "true")?;
        }
        select_calendars(tx, books)?;
        settings_repo::set(tx, CONNECTED, "true")?;
        log_activity(
            tx,
            Utc::now(),
            Actor::User,
            "connector.connect",
            "connector",
            Some(id),
            &json!({}),
        );
        Ok(())
    })
}

fn stop_calendar(
    c: &Connection,
    session: &Session,
    phone: Phone<'_>,
    id: &str,
    clear: bool,
) -> CoreResult<()> {
    if system_sync::enabled(c)? {
        let mode = if clear { "clear" } else { "keep" };
        session.call(c, Some(phone), Request::Disable(mode.into()))?;
    }
    // 清除只针对写到系统日历的条目。读入的特殊日一律保留，未确认的清单也随会话重置。
    session.call(c, Some(phone), Request::DaysDisable("keep".into()))?;
    todo_service::write(c, |tx| {
        settings_repo::set(tx, SHOW, "false")?;
        settings_repo::set(tx, ASSISTANT, "false")?;
        settings_repo::set(tx, CONNECTED, if clear { "" } else { "false" })?;
        if clear {
            settings_repo::set(tx, CALENDARS, "[]")?;
        }
        let action = if clear {
            "connector.disconnect"
        } else {
            "connector.pause"
        };
        log_activity(
            tx,
            Utc::now(),
            Actor::User,
            action,
            "connector",
            Some(id),
            &json!({}),
        );
        Ok(())
    })
}
