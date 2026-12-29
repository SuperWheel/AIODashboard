//! 草稿与提示的纯规则。
use crate::{
    actions::Refs,
    logical_day, schedule,
    todo_view::{self, TodoView},
    CoreError, CoreResult,
};
use dashboard_domain::{
    AssistantDraft, CardItem, CommitResult, DraftPayload, DraftStatus, Schedule, SessionTag, Tag,
    TagTone, Todo, TodoStatus,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Debug, Serialize)]
pub struct DateRow {
    pub day: String,
    pub weekday: &'static str,
}

pub(crate) fn dates_from(today: &str) -> CoreResult<Vec<DateRow>> {
    const WEEK: [&str; 7] = [
        "星期一",
        "星期二",
        "星期三",
        "星期四",
        "星期五",
        "星期六",
        "星期日",
    ];
    logical_day::days_inclusive(today, &logical_day::add_days(today, 14)?)?
        .into_iter()
        .map(|day| {
            let weekday = WEEK[logical_day::weekday_index(&day)? as usize];
            Ok(DateRow { day, weekday })
        })
        .collect()
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct BriefItem {
    pub code: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    pub kind: dashboard_domain::TodoKind,
    pub event_state: Option<crate::kind::EventState>,
    pub effective: Schedule,
    pub repeat: dashboard_domain::TodoRepeat,
    pub repeat_interval: u8,
    pub repeat_weekdays: Vec<u8>,
    #[serde(skip)]
    pub(crate) id: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct TodoBrief {
    pub today: String,
    pub enabled: bool,
    pub items: Vec<BriefItem>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

pub(crate) fn brief_items(
    mut rows: Vec<TodoView>,
    from: &str,
    to: &str,
    tags: &[Tag],
) -> Vec<BriefItem> {
    rows.retain(|v| {
        v.todo.status == TodoStatus::Open
            && !v.todo.title.is_empty()
            && schedule::dates(&v.effective).is_some_and(|(a, b)| a <= to && b >= from)
    });
    rows.sort_by(|a, b| {
        schedule::dates(&a.effective)
            .map(|d| d.0)
            .cmp(&schedule::dates(&b.effective).map(|d| d.0))
            .then_with(|| todo_view::order(a, b, None))
    });
    rows.into_iter()
        .take(50)
        .enumerate()
        .map(|(i, v)| BriefItem {
            code: format!("t{}", i + 1),
            title: v.todo.title,
            tag: v
                .todo
                .tag_id
                .and_then(|id| tags.iter().find(|t| t.id == id).map(|t| t.name.clone())),
            kind: v.todo.kind,
            event_state: v.event_state,
            effective: v.effective,
            repeat: v.todo.repeat,
            repeat_interval: v.todo.repeat_interval,
            repeat_weekdays: v.todo.repeat_weekdays,
            id: v.todo.id,
        })
        .collect()
}

pub(crate) fn check_items(items: &[CardItem]) -> CoreResult<()> {
    if !(1..=30).contains(&items.len()) {
        return Err(CoreError::Validation("草稿需包含 1–30 个动作".into()));
    }
    let mut targets = HashSet::new();
    let mut prefs = HashSet::new();
    for i in items {
        if i.target_id.as_ref().is_some_and(|id| !targets.insert(id)) {
            return Err(CoreError::Validation(format!(
                "不能重复修改同一{}",
                i.object
            )));
        }
        if i.action == "settings.update"
            && i.args
                .as_object()
                .is_some_and(|map| map.keys().any(|k| !prefs.insert(k)))
        {
            return Err(CoreError::Validation("同一项设置只能修改一次".into()));
        }
    }
    Ok(())
}

pub(crate) fn check_time(
    view: &TodoView,
    parent: Option<&Todo>,
    next: &Schedule,
) -> CoreResult<()> {
    schedule::validate(next, parent.is_some())?;
    if let Some(parent) = parent {
        schedule::check_child(next, &parent.schedule)?;
    }
    let shifts = schedule::shift_days(&view.todo.schedule, next)? != 0;
    for child in &view.children {
        if shifts && schedule::dates(&child.todo.schedule).is_some() {
            return Err(CoreError::Validation(
                "改期会移动有日期的子任务，请到待办页修改".into(),
            ));
        }
        schedule::check_child(&child.todo.schedule, next)?;
    }
    Ok(())
}

pub(crate) fn selected<'a>(
    d: &'a AssistantDraft,
    ids: &[String],
    allow_empty: bool,
) -> CoreResult<Vec<&'a CardItem>> {
    if !matches!(d.payload, DraftPayload::Items { .. }) {
        return Err(CoreError::Validation("只有写入卡片可以勾选和确认".into()));
    }
    if !allow_empty && ids.is_empty() {
        return Err(CoreError::Validation("请至少勾选一项".into()));
    }
    let items: Vec<_> = d
        .payload
        .items()
        .iter()
        .filter(|i| ids.contains(&i.item_id))
        .collect();
    if items.len() != ids.len()
        || items
            .iter()
            .any(|i| d.settled_item_ids.contains(&i.item_id))
    {
        return Err(CoreError::Validation("勾选条目不存在、重复或已保留".into()));
    }
    Ok(items)
}

#[derive(Debug, Serialize)]
pub struct Revision {
    pub draft: Value,
    pub omitted: Vec<String>,
    /// 供重复提议检测使用，和发给模型的草稿采用同一组勾选。
    #[serde(skip)]
    pub selected: Vec<String>,
}

pub(crate) fn revision(
    d: &AssistantDraft,
    ids: &[String],
    undone: &[String],
    refs: &Refs,
    enabled: bool,
) -> CoreResult<Revision> {
    let mut actions = vec![];
    let mut omitted = vec![];
    let mut items = selected(d, ids, true)?;
    items.retain(|i| !undone.contains(&i.item_id));
    let selected = items.iter().map(|i| i.item_id.clone()).collect();
    for (index, item) in items.into_iter().enumerate() {
        let mut args = item.args.clone();
        if let Some(parent) = item.args["parent"].as_str() {
            let Some(code) = refs.code(parent).filter(|_| enabled) else {
                omitted.push(format!("第 {} 项的父任务不在本次清单中，已移除", index + 1));
                continue;
            };
            args["parent"] = json!(code);
        }
        if item.action == "tag.update" {
            if !enabled {
                omitted.push(format!("第 {} 项的标签已移除", index + 1));
                continue;
            }
        } else if let Some(id) = &item.target_id {
            let Some(code) = refs.code(id).filter(|_| enabled) else {
                omitted.push(format!("第 {} 项的目标已不在本次清单中，已移除", index + 1));
                continue;
            };
            args["target"] = json!(code);
            if args["schedule"] == json!(Schedule::default()) {
                args["schedule"] = Value::Null;
            }
        }
        actions.push(json!({"action":item.action,"args":args}));
    }
    Ok(Revision {
        draft: json!({"actions":actions}),
        omitted,
        selected,
    })
}

pub(crate) fn tags(cards: &[(AssistantDraft, Option<CommitResult>)]) -> Vec<SessionTag> {
    let (mut todos, mut events) = (0, 0);
    let (mut edited, mut moved, mut pending) = (false, false, false);
    let mut classified = false;
    let (mut reopened, mut tag_created, mut tag_edited, mut day_edited) = (0, 0, false, false);
    let (mut days, mut done, mut settings) = (0, 0, false);
    for (d, commit) in cards {
        pending |= d.status == DraftStatus::Pending && !d.payload.items().is_empty();
        let Some(commit) = commit else { continue };
        for item in d
            .payload
            .items()
            .iter()
            .filter(|i| commit.item_ids.contains(&i.item_id))
        {
            match item.action.as_str() {
                "todo.create"
                    if item.args["schedule"]["start"].is_object()
                        && item.args["schedule"]["end"].is_object() =>
                {
                    events += 1
                }
                "todo.create" => todos += 1,
                "todo.update" if item.args.get("title").is_some() => edited = true,
                "todo.update" if item.args.get("schedule").is_some() => moved = true,
                "todo.update" if item.args.get("repeat").is_some() => edited = true,
                "todo.update" if item.args.get("tag").is_some() => classified = true,
                "todo.update" => edited = true,
                "todo.reopen" => reopened += 1,
                "special_day.update" => day_edited = true,
                "tag.create" => tag_created += 1,
                "tag.update" => tag_edited = true,
                "todo.complete" => done += 1,
                "special_day.create" => days += 1,
                "settings.update" => settings = true,
                _ => {}
            }
        }
    }
    let mut tags = Vec::new();
    for (label, n) in [
        ("待办", todos),
        ("日程", events),
        ("特殊日", days),
        ("标签", tag_created),
    ] {
        if n > 0 {
            tags.push(SessionTag {
                tone: TagTone::Result,
                label: format!("{label} {n}"),
            });
        }
    }
    let mut status = |label: String| {
        tags.push(SessionTag {
            tone: TagTone::Status,
            label,
        })
    };
    if edited {
        status("已修改".into());
    } else if moved {
        status("已改期".into());
    } else if classified {
        status("已归类".into());
    }
    if done > 0 {
        status(format!("已完成 {done}"));
    }
    if reopened > 0 {
        status(format!("已取消完成 {reopened}"));
    }
    if tag_edited {
        status("已修改标签".into());
    }
    if day_edited {
        status("已修改特殊日".into());
    }
    if settings {
        status("改了设置".into());
    }
    if pending {
        status("等你确认".into());
    }
    tags
}
