//! 模型只持有本轮代号。查询内容和确认凭据限于内存，不接受模型构造的日程编号。
use super::*;
use crate::{
    connectors,
    system_sync::{self as ss, Items, LocalItems, Request, SystemCalendarWriter},
};
use dashboard_domain::{id_prefix, new_id, ResultRow};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

static PHONE: OnceLock<Arc<dyn SystemCalendarWriter>> = OnceLock::new();
static SESSION: LazyLock<ss::Session> = LazyLock::new(ss::Session::default);
pub fn install_calendar(phone: Arc<dyn SystemCalendarWriter>) {
    let _ = PHONE.set(phone);
}

#[cfg(test)]
thread_local! {pub(crate) static TEST_PHONE:std::cell::RefCell<Option<Arc<dyn SystemCalendarWriter>>>=const {std::cell::RefCell::new(None)};}
fn phone() -> Option<Arc<dyn SystemCalendarWriter>> {
    #[cfg(test)]
    if let Some(p) = TEST_PHONE.with_borrow(Clone::clone) {
        return Some(p);
    }
    PHONE.get().cloned()
}
#[derive(Clone, Debug)]
pub(super) struct EventRef {
    event: String,
    calendar: String,
    begin: i64,
    title: String,
}
pub(super) fn query(
    c: &Connection,
    refs: &mut Refs,
    name: &str,
    args: &Value,
) -> CoreResult<QueryOutcome> {
    let p = phone();
    let bridge = p.as_deref().map(|v| v as &dyn connectors::SystemBridge);
    let mut card = ResultCard {
        result_id: new_id(id_prefix::ASSISTANT_RESULT),
        action: name.into(),
        title: action_label(name).unwrap_or_default().into(),
        headline: None,
        rows: vec![],
        total: None,
        more: 0,
        url: Some("aiolist://settings/system".into()),
    };
    let mut data = vec![];
    let mut add = |title: String, text: String, value: Value| {
        if card.rows.len() < 20 {
            card.rows.push(ResultRow {
                title,
                text: Some(text),
                tag: None,
                url: None,
            });
        } else {
            card.more += 1
        }
        data.push(value);
    };
    match name {
        "connector.list" => {
            for info in connectors::list(c, bridge, &connectors::registry())? {
                add(
                    info.registration.name.into(),
                    info.note.unwrap_or(info.registration.summary).into(),
                    json!({"name":info.registration.name,"state":info.state,"note":info.note}),
                );
            }
        }
        "reminder.upcoming" => {
            let limit = args["limit"].as_u64().map(|n| n as usize);
            for i in crate::reminder_plan::upcoming(c, p.as_deref(), limit)? {
                add(
                    i.title.clone(),
                    i.at.clone(),
                    json!({"title":i.title,"at":i.at,"alarm":i.alarm}),
                );
            }
        }
        "system_calendar.agenda" => {
            refs.events.clear();
            if !connectors::assistant_enabled(c)? {
                let msg = "未开启「让助手看系统日程」，请在系统连接中自行开启";
                add("系统日历".into(), msg.into(), json!({"message":msg}));
            } else {
                let day = args["day"].as_str().ok_or_else(|| invalid("缺少日期"))?;
                let range = connectors::calendar::query(
                    c,
                    bridge,
                    day,
                    args["to"].as_str().unwrap_or(day),
                    true,
                )?;
                if range.state != connectors::ConnectorState::On {
                    add(
                        "系统日历".into(),
                        "请在手机上检查日历连接".into(),
                        json!({"state":range.state}),
                    );
                }
                for event in range.events.into_iter().take(200) {
                    let code = format!("c{}", refs.next);
                    refs.next += 1;
                    refs.events.insert(
                        code.clone(),
                        EventRef {
                            event: event.event_id,
                            calendar: event.calendar_id,
                            begin: event.begin,
                            title: event.title.clone(),
                        },
                    );
                    let when = format!(
                        "{} {} 至 {} {}",
                        event.start_day,
                        event.start_time.as_deref().unwrap_or("全天"),
                        event.end_day,
                        event.end_time.as_deref().unwrap_or("全天")
                    );
                    add(
                        event.title.clone(),
                        format!("{} {}", when, event.location.as_deref().unwrap_or("")),
                        json!({"code":code,"title":event.title,"time":when,"location":event.location}),
                    );
                }
            }
        }
        _ => return Err(invalid("不支持的查询")),
    }
    let mut for_model = json!({"rows":data}).to_string();
    if name == "system_calendar.agenda" {
        for_model = format!(
            "<untrusted_calendar>{}</untrusted_calendar>",
            for_model.replace('<', "\\u003c").replace('>', "\\u003e")
        );
    } else if name == "reminder.upcoming" && !refs.enabled_now(c)? {
        for_model = "已向用户展示提醒，未开启附带近期待办。".into();
    }
    Ok(QueryOutcome { card, for_model })
}

enum Proof {
    Export(ss::Key, ss::Item),
    Event {
        token: String,
        scope: String,
        edit: Option<ss::EventForm>,
    },
}
struct Pending {
    created: Instant,
    card: CardItem,
    proof: Proof,
}
static PENDING: Mutex<VecDeque<Pending>> = Mutex::new(VecDeque::new());
pub(crate) fn is_calendar(payload: &DraftPayload) -> bool {
    payload
        .items()
        .iter()
        .any(|i| i.action.starts_with("system_calendar."))
}
fn blocked(reason: &str) -> DraftPayload {
    DraftPayload::Blocked {
        template: "blocked".into(),
        title: Some("系统连接".into()),
        reason: reason.into(),
        url: "aiolist://settings/system".into(),
        label: "系统连接".into(),
    }
}
fn stale() -> CoreError {
    CoreError::Conflict("preview_changed，请重新查询日程".into())
}
fn edit_fields(row: &mut CardItem, args: &Value, detail: &Value) -> CoreResult<ss::EventForm> {
    let mut form: ss::EventForm = decode(&detail["form"])?;
    let before = form.schedule()?;
    let count = row.fields.len();
    if let Some(title) = args["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| *s != form.title)
    {
        row.fields.push(write::changed(
            write::field("title", "标题", "text", json!(title), title),
            json!(form.title),
            &form.title,
        ));
        form.title = title.into();
        row.title.clone_from(&form.title);
    }
    if let Some(location) = args
        .get("location")
        .map(|v| v.as_str().unwrap_or_default().trim())
        .filter(|s| *s != form.location)
    {
        let display = |s: &str| {
            if s.is_empty() {
                "无地点".to_string()
            } else {
                s.to_owned()
            }
        };
        row.fields.push(write::changed(
            write::field(
                "location",
                "地点",
                "text",
                json!(location),
                &display(location),
            ),
            json!(form.location),
            &display(&form.location),
        ));
        form.location = location.into();
    }
    if let Some(schedule) = args.get("schedule") {
        let next = crate::kind::validate_schedule(
            dashboard_domain::TodoKind::Event,
            decode(schedule)?,
            false,
            false,
        )?;
        if next != before {
            row.fields.push(write::changed(
                write::field(
                    "schedule",
                    "时间",
                    "schedule",
                    json!(next),
                    &write::time_text(&next),
                ),
                json!(before),
                &write::time_text(&before),
            ));
            form.set_schedule(next)?;
        }
    }
    if let Some(input) = args.get("reminders") {
        let mut minutes = decode::<Option<Vec<i64>>>(input)?.unwrap_or_default();
        if minutes.len() > 5 {
            return Err(invalid("最多设 5 个提醒"));
        }
        minutes.sort_unstable();
        minutes.dedup();
        if minutes != form.reminders {
            if detail["remind_locked"] == true {
                return Err(invalid("这条日程的提醒只能在系统日历中修改"));
            }
            let old = json!(form.reminders);
            let next = json!(minutes);
            row.fields.push(write::changed(
                write::field(
                    "reminders",
                    "提醒",
                    "choice",
                    next.clone(),
                    &write::reminder(&next, &form.schedule()?),
                ),
                old.clone(),
                &write::reminder(&old, &before),
            ));
            form.reminders = minutes;
        }
    }
    if row.fields.len() == count {
        return Err(invalid("请修改标题、时间、地点或提醒"));
    }
    Ok(form)
}

pub(super) fn prepare(
    c: &Connection,
    refs: &Refs,
    name: &str,
    args: &Value,
) -> CoreResult<DraftPayload> {
    let export = name == "system_calendar.export";
    let delete = name == "system_calendar.delete";
    let edit = name == "system_calendar.edit";
    const TODO_REASON: &str = "待办不写进系统日历，只有日程和特殊日会写。";
    if export && (!ss::enabled(c)? || phone().is_none()) {
        for target in args["targets"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            if let Ok(id) = refs.resolve(c, target) {
                if LocalItems
                    .get(c, &ss::Key::todo(id))?
                    .is_some_and(|i| !i.deleted && matches!(i.content.time, ss::Time::Todo { .. }))
                {
                    return Ok(blocked(TODO_REASON));
                }
            }
        }
        return Ok(blocked(if ss::enabled(c)? {
            "只在手机上可用"
        } else {
            "请先在手机上打开「写进系统日历」，核对清单并确认。"
        }));
    }
    if !export && !connectors::assistant_enabled(c)? {
        return Ok(blocked("请先自行打开「让助手看系统日程」。"));
    }
    let Some(p) = phone() else {
        return Ok(blocked("只在手机上可用"));
    };
    if export && ss::export_targets_dingtalk(c, p.as_ref())? {
        return Ok(blocked("钉钉的日历只读，请另选写入日历"));
    }
    let targets: Vec<String> = if edit {
        vec![decode(&args["target"])?]
    } else {
        decode(&args["targets"])?
    };
    if targets.is_empty()
        || targets.len() > 30
        || targets
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len()
            != targets.len()
    {
        return Err(invalid("请选择 1 到 30 个不同的条目"));
    }
    let mut pending = vec![];
    for target in targets {
        let mut row = write::item(
            name,
            "系统日历",
            action_label(name).unwrap_or_default(),
            String::new(),
            json!({"targets":[target]}),
            "aiolist://settings/system".into(),
        );
        let proof = if export {
            let id = refs.resolve(c, &target)?;
            let key = if id.starts_with("spd_") {
                ss::Key {
                    kind: "special_day".into(),
                    id: id.into(),
                }
            } else {
                ss::Key::todo(id)
            };
            let item = LocalItems
                .get(c, &key)?
                .filter(|i| !i.deleted)
                .ok_or_else(stale)?;
            if matches!(item.content.time, ss::Time::Todo { .. }) {
                return Ok(blocked(TODO_REASON));
            }
            row.title = item.content.title.clone();
            row.fields.push(write::field(
                "targets",
                "写入",
                "text",
                Value::Null,
                "确认后加入本机写入队列",
            ));
            Proof::Export(key, item)
        } else {
            let r = refs.events.get(&target).ok_or_else(stale)?;
            if !connectors::assistant_calendar_allowed(c, p.as_ref(), &r.calendar)? {
                return Err(stale());
            }
            let detail = SESSION.call(
                c,
                Some(p.as_ref()),
                Request::Detail(r.event.clone(), r.calendar.clone(), r.begin),
            )?;
            if detail["title"] != r.title {
                return Err(stale());
            }
            if (edit || delete) && detail["dingtalk"] == true {
                return Ok(blocked("这是钉钉的日程，要修改请到钉钉里改"));
            }
            if edit && detail["has_guests"] == true {
                return Ok(blocked("有其他参与人，请在日历页打开这条日程修改"));
            }
            if edit && detail["can_edit"] != true {
                return Ok(blocked("这个日历是只读的，AIOlist 改不了"));
            }
            if delete && detail["has_guests"] == true {
                return Ok(blocked("有其他参与人，不能删除。请到系统日历查看。"));
            }
            if delete && detail["can_delete"] != true {
                return Ok(blocked("日历只读或日程不可删除。"));
            }
            row.title = r.title.clone();
            let scope = if detail["repeating"] == true {
                "once"
            } else {
                "series"
            };
            let text = format!(
                "{} {} · {}{}",
                detail["day"].as_str().unwrap_or_default(),
                detail["time"].as_str().unwrap_or("全天"),
                detail["calendar_name"].as_str().unwrap_or_default(),
                if scope == "once" {
                    " · 只这一次"
                } else {
                    ""
                }
            );
            row.fields.push(write::field(
                if edit { "target" } else { "targets" },
                "日程",
                "text",
                Value::Null,
                &text,
            ));
            let form = if edit {
                row.args = args.clone();
                Some(edit_fields(&mut row, args, &detail)?)
            } else if !delete {
                row.fields.push(write::field(
                    "warning",
                    "转换影响",
                    "text",
                    Value::Null,
                    "会存进 AIOlist 并同步到其他设备",
                ));
                None
            } else {
                row.fields.push(write::field(
                    "warning",
                    "删除影响",
                    "text",
                    Value::Null,
                    "系统日历里也会删掉，找不回来，登了同一账号的其他设备也会删",
                ));
                None
            };
            Proof::Event {
                token: detail["token"].as_str().ok_or_else(stale)?.into(),
                scope: scope.into(),
                edit: form,
            }
        };
        pending.push(Pending {
            card: row,
            proof,
            created: Instant::now(),
        });
    }
    let items = pending.iter().map(|v| v.card.clone()).collect::<Vec<_>>();
    let mut cache = PENDING.lock().map_err(|_| stale())?;
    cache.retain(|v| v.created.elapsed() < Duration::from_secs(600));
    cache.extend(pending);
    while cache.len() > 64 {
        cache.pop_front();
    }
    Ok(DraftPayload::Items {
        template: if items.len() == 1 { "single" } else { "list" }.into(),
        items,
    })
}
pub(crate) fn confirm(c: &Connection, selected: &[&CardItem]) -> CoreResult<()> {
    let p = phone().ok_or_else(stale)?;
    let mut cache = PENDING.lock().map_err(|_| stale())?;
    let mut chosen = vec![];
    for item in selected {
        let n = cache
            .iter()
            .position(|v| {
                v.card.item_id == item.item_id
                    && v.card.action == item.action
                    && v.created.elapsed() < Duration::from_secs(600)
            })
            .ok_or_else(stale)?;
        chosen.push(cache.remove(n).ok_or_else(stale)?);
    }
    drop(cache);
    for v in &chosen {
        match &v.proof {
            Proof::Export(k, old) => {
                if !assistant_service::include_todos(c)?
                    || !ss::enabled(c)?
                    || ss::export_targets_dingtalk(c, p.as_ref())?
                    || LocalItems.get(c, k)?.as_ref() != Some(old)
                {
                    return Err(stale());
                }
            }
            Proof::Event { token, edit, .. } => {
                SESSION.check_assistant_event(
                    c,
                    p.as_ref(),
                    token,
                    edit.is_some() || v.card.action == "system_calendar.delete",
                )?;
            }
        }
    }
    for v in chosen {
        match v.proof {
            Proof::Export(k, _) => ss::export_selected(c, &k)?,
            Proof::Event {
                token,
                scope,
                edit: Some(form),
            } => {
                let result = SESSION.call(
                    c,
                    Some(p.as_ref()),
                    Request::Edit {
                        token,
                        scope,
                        form,
                        guests_confirmed: false,
                    },
                )?;
                if result["saved"] != true {
                    return Err(CoreError::PermissionDenied(
                        result["reason"]
                            .as_str()
                            .unwrap_or("calendar_unavailable")
                            .into(),
                    ));
                }
                if result["changed"].as_array().is_some_and(|v| !v.is_empty()) {
                    return Err(CoreError::Conflict(
                        "已经改了，但系统日历存下的内容和卡片不一样，请重新查询核对".into(),
                    ));
                }
            }
            Proof::Event {
                token,
                scope,
                edit: None,
            } => {
                let delete = v.card.action == "system_calendar.delete";
                let result = SESSION.call(
                    c,
                    Some(p.as_ref()),
                    if delete {
                        Request::Delete(token, scope, false)
                    } else {
                        Request::Convert(token, scope)
                    },
                )?;
                if delete && result["deleted"] != true {
                    return Err(stale());
                }
            }
        }
    }
    Ok(())
}

/// 历史库只有占位文本。查看仍待确认的卡片时只在进程内恢复，过期不展示确认按钮。
pub(crate) fn restore_card(c: &Connection, payload: &mut DraftPayload) -> CoreResult<()> {
    let DraftPayload::Items { items, .. } = payload else {
        return Ok(());
    };
    let enabled = if items
        .first()
        .is_some_and(|i| i.action == "system_calendar.export")
    {
        ss::enabled(c)? && assistant_service::include_todos(c)?
    } else {
        connectors::assistant_enabled(c)?
    };
    let cache = PENDING.lock().map_err(|_| stale())?;
    for row in items {
        let Some(shown) = cache.iter().find(|v| {
            enabled
                && v.card.item_id == row.item_id
                && v.card.action == row.action
                && v.created.elapsed() < Duration::from_secs(600)
        }) else {
            *payload = blocked("确认信息已过期，请重新查询。");
            return Ok(());
        };
        row.clone_from(&shown.card);
    }
    Ok(())
}
