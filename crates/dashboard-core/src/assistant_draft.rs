//! 草稿与提示的纯规则。模型输入和本机草稿使用不同的类型。
use crate::{
    logical_day, schedule,
    sync_merge::{decode_schedule, todo_title},
    todo_view::{self, TodoView},
    CoreError, CoreResult,
};
use dashboard_domain::{
    AssistantDraft, AssistantPage, CommitResult, DraftBefore, DraftItem, DraftOp, DraftPayload,
    DraftStatus, Schedule, SessionTag, TagTone, Todo, TodoStatus,
};
use serde::{Deserialize, Serialize};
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
    pub effective: Schedule,
    #[serde(skip)]
    pub(crate) id: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct TodoBrief {
    pub today: String,
    pub enabled: bool,
    pub items: Vec<BriefItem>,
}

pub(crate) fn brief_items(mut rows: Vec<TodoView>, from: &str, to: &str) -> Vec<BriefItem> {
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
            effective: v.effective,
            id: v.todo.id,
        })
        .collect()
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Proposal {
    Items { items: Vec<ProposalItem> },
    Navigate { page: AssistantPage },
}

// 缺字段表示沿用，显式 null 只允许用来清空时间。
fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum ProposalItem {
    Create {
        title: String,
        #[serde(default)]
        schedule: Option<Value>,
    },
    Update {
        target: String,
        #[serde(default, deserialize_with = "present")]
        title: Option<String>,
        #[serde(default, deserialize_with = "present")]
        schedule: Option<Value>,
    },
}

pub(crate) fn parse(
    data: Value,
    brief: &TodoBrief,
    mut resolve: impl FnMut(&str) -> CoreResult<DraftBefore>,
) -> CoreResult<DraftPayload> {
    let proposal: Proposal = serde_json::from_value(data)
        .map_err(|e| CoreError::Validation(format!("草稿格式不正确：{e}")))?;
    match proposal {
        Proposal::Navigate { page } => Ok(DraftPayload::Navigate { page }),
        Proposal::Items { items } => {
            check_count(items.len())?;
            let mut rows = Vec::new();
            for input in items {
                let (op, title, schedule) = match input {
                    ProposalItem::Create { title, schedule } => {
                        let schedule = schedule
                            .as_ref()
                            .map(decode_schedule)
                            .transpose()?
                            .unwrap_or_default();
                        (DraftOp::Create, title, schedule)
                    }
                    ProposalItem::Update {
                        target,
                        title,
                        schedule,
                    } => {
                        let entry = brief
                            .items
                            .iter()
                            .find(|t| t.code == target && brief.enabled)
                            .ok_or_else(|| {
                                CoreError::Validation("只能修改本次清单中的待办".into())
                            })?;
                        let before = resolve(&entry.id)?;
                        let title = title.unwrap_or_else(|| before.title.clone());
                        let schedule = match schedule {
                            None => before.schedule.clone(),
                            Some(Value::Null) => Schedule::default(),
                            Some(s) => decode_schedule(&s)?,
                        };
                        (
                            DraftOp::Update {
                                target_id: entry.id.clone(),
                                before: Box::new(before),
                            },
                            title,
                            schedule,
                        )
                    }
                };
                rows.push(DraftItem {
                    item_id: String::new(),
                    op,
                    title: todo_title(&title)?,
                    schedule,
                });
            }
            Ok(DraftPayload::Items { items: rows })
        }
    }
}

fn check_count(n: usize) -> CoreResult<()> {
    if !(1..=30).contains(&n) {
        return Err(CoreError::Validation("草稿需包含 1–30 条待办".into()));
    }
    Ok(())
}

pub(crate) fn check_items(items: &[DraftItem]) -> CoreResult<()> {
    check_count(items.len())?;
    let mut seen = HashSet::new();
    for item in items {
        todo_title(&item.title)?;
        match &item.op {
            DraftOp::Create => schedule::validate(&item.schedule, false)?,
            DraftOp::Update { target_id, before } => {
                if !seen.insert(target_id) {
                    return Err(CoreError::Validation("不能重复修改同一待办".into()));
                }
                if before.title == item.title && before.schedule == item.schedule {
                    return Err(CoreError::Validation("修改前后没有变化".into()));
                }
            }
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
) -> CoreResult<Vec<&'a DraftItem>> {
    if !allow_empty && matches!(d.payload, DraftPayload::Items { .. }) && ids.is_empty() {
        return Err(CoreError::Validation("请至少勾选一条待办".into()));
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

pub(crate) fn changes(item: &DraftItem, before: &DraftBefore) -> Value {
    let mut patch = json!({});
    if item.title != before.title {
        patch["title"] = json!(item.title);
    }
    if item.schedule != before.schedule {
        patch["schedule"] = json!(item.schedule);
    }
    patch
}

#[derive(Debug, Serialize)]
pub struct Revision {
    pub draft: Value,
    pub omitted: Vec<String>,
}

pub(crate) fn revision(
    d: &AssistantDraft,
    ids: &[String],
    brief: &TodoBrief,
) -> CoreResult<Revision> {
    let selected = selected(d, ids, true)?;
    let mut omitted = Vec::new();
    let draft = match d.payload {
        DraftPayload::Navigate { page } => json!({"kind":"navigate","page":page}),
        DraftPayload::Items { .. } => {
            let mut items = Vec::new();
            for item in selected {
                match &item.op {
                    DraftOp::Create => items
                        .push(json!({"op":"create","title":item.title,"schedule":item.schedule})),
                    DraftOp::Update { target_id, before } => {
                        let Some(target) = brief.items.iter().find(|t| &t.id == target_id) else {
                            omitted.push(format!(
                                "第 {} 项的目标已不在本次清单中，已移除",
                                items.len() + omitted.len() + 1
                            ));
                            continue;
                        };
                        let mut update = changes(item, before);
                        update["op"] = json!("update");
                        update["target"] = json!(target.code);
                        if item.schedule != before.schedule && item.schedule == Schedule::default()
                        {
                            update["schedule"] = Value::Null;
                        }
                        items.push(update);
                    }
                }
            }
            json!({"kind":"items","items":items})
        }
    };
    Ok(Revision { draft, omitted })
}

pub fn page_name(page: AssistantPage) -> &'static str {
    match page {
        AssistantPage::Overview => "总览",
        AssistantPage::Todo => "待办",
        AssistantPage::Calendar => "日历",
        AssistantPage::Stats => "统计",
        AssistantPage::Settings => "设置",
    }
}

pub(crate) fn tags(cards: &[(AssistantDraft, Option<CommitResult>)]) -> Vec<SessionTag> {
    let (mut todos, mut events) = (0, 0);
    let (mut edited, mut moved, mut pending) = (false, false, false);
    let mut pages = Vec::new();
    for (d, commit) in cards {
        pending |= d.status == DraftStatus::Pending;
        let Some(commit) = commit else { continue };
        if let DraftPayload::Navigate { page } = d.payload {
            if !pages.contains(&page) {
                pages.push(page);
            }
        }
        for item in d
            .payload
            .items()
            .iter()
            .filter(|i| commit.item_ids.contains(&i.item_id))
        {
            match &item.op {
                DraftOp::Create if item.schedule.start.is_some() && item.schedule.end.is_some() => {
                    events += 1
                }
                DraftOp::Create => todos += 1,
                DraftOp::Update { before, .. } if item.title == before.title => moved = true,
                DraftOp::Update { .. } => edited = true,
            }
        }
    }
    let mut tags = Vec::new();
    for (label, n) in [("待办", todos), ("日程", events)] {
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
    }
    for page in pages {
        status(format!("打开了{}", page_name(page)));
    }
    if pending {
        status("等你确认".into());
    }
    tags
}
