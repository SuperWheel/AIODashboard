use crate::{
    context_service::local_today,
    schedule::validate_day,
    special_day::{self, SpecialDayView},
    sync_merge::{local_change, Author, SPECIAL_DAY},
    todo_service::write,
    CoreError, CoreResult,
};
use chrono::Local;
use dashboard_domain::{
    id_prefix, new_id, Actor, SpecialDay, SpecialDayKind, SpecialDayReminder, SpecialDayRepeat,
};
use dashboard_storage::special_day_repo;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateSpecialDayInput {
    pub kind: SpecialDayKind,
    pub name: String,
    pub day: String,
    #[serde(default)]
    pub notes: String,
    pub color: Option<String>,
    pub repeat: Option<SpecialDayRepeat>,
    #[serde(default)]
    pub reminders: Vec<SpecialDayReminder>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditSpecialDay {
    pub name: Option<String>,
    pub day: Option<String>,
    pub notes: Option<String>,
    pub color: Option<String>,
    pub repeat: Option<SpecialDayRepeat>,
    pub reminders: Option<Vec<SpecialDayReminder>>,
}

fn rows(c: &Connection, include_deleted: bool) -> CoreResult<Vec<SpecialDay>> {
    let mut rows = special_day_repo::list(c, include_deleted)?;
    rows.retain(|d| !d.name.trim().is_empty() && validate_day(&d.day).is_ok());
    Ok(rows)
}

fn resolve(rows: &[SpecialDay], input: &str, include_deleted: bool) -> CoreResult<usize> {
    let missing = || CoreError::NotFound(format!("特殊日 {input}"));
    let index = if let Some(i) = rows.iter().position(|d| d.id == input) {
        i
    } else {
        let mut matches = rows
            .iter()
            .enumerate()
            .filter(|(_, d)| !input.is_empty() && d.id.ends_with(input));
        let (i, _) = matches.next().ok_or_else(missing)?;
        if matches.next().is_some() {
            return Err(CoreError::Validation(format!(
                "ID 后缀 {input} 不唯一，请输入更长的后缀"
            )));
        }
        i
    };
    if !include_deleted && rows[index].deleted_at.is_some() {
        return Err(missing());
    }
    Ok(index)
}

fn resolve_many(
    rows: &[SpecialDay],
    ids: &[String],
    include_deleted: bool,
) -> CoreResult<Vec<usize>> {
    let mut seen = HashSet::new();
    let mut indices = Vec::new();
    for id in ids {
        let i = resolve(rows, id, include_deleted)?;
        if !seen.insert(i) {
            if include_deleted {
                continue;
            }
            return Err(CoreError::Validation("特殊日编号不能重复".into()));
        }
        indices.push(i);
    }
    Ok(indices)
}

pub(crate) fn list_on(c: &Connection, today: &str) -> CoreResult<Vec<SpecialDayView>> {
    let mut views = special_day::project(rows(c, false)?, today, Local::now().time())?;
    for view in &mut views {
        set_source(c, view)?;
    }
    Ok(views)
}

fn set_source(c: &Connection, view: &mut SpecialDayView) -> CoreResult<()> {
    if let Some(readonly) = crate::system_sync::day_source(c, &view.special_day.id)? {
        view.source = "system";
        view.source_readonly = readonly;
    }
    Ok(())
}

pub fn list(c: &Connection) -> CoreResult<Vec<SpecialDayView>> {
    list_on(c, &local_today())
}

pub fn home(c: &Connection) -> CoreResult<Vec<SpecialDayView>> {
    let mut views = list(c)?;
    views.retain(|v| v.home_position.is_some());
    views.sort_by_key(|v| v.home_position);
    Ok(views)
}

pub fn show(c: &Connection, id: &str) -> CoreResult<SpecialDayView> {
    let all = rows(c, true)?;
    let index = resolve(&all, id, false)?;
    let full = all[index].id.clone();
    let mut view = special_day::project(all, &local_today(), Local::now().time())?
        .into_iter()
        .find(|v| v.special_day.id == full)
        .ok_or(CoreError::NotFound(full))?;
    set_source(c, &mut view)?;
    Ok(view)
}

pub fn occurring_on(c: &Connection, day: &str) -> CoreResult<Vec<SpecialDayView>> {
    let today = local_today();
    special_day::occurring_on(&list_on(c, &today)?, day, &today)
}

pub(crate) fn change<'a>(
    c: &Connection,
    id: &str,
    patch: Value,
    actor: impl Into<Author<'a>>,
    action: &str,
) -> CoreResult<SpecialDay> {
    if action == "special_day.edit"
        && ["name", "day", "repeat"]
            .iter()
            .any(|field| patch.get(field).is_some())
        && crate::system_sync::day_source(c, id)? == Some(true)
    {
        return Err(CoreError::Validation(
            "这个特殊日来自只读的系统日历，名称、日期和重复改不了".into(),
        ));
    }
    local_change(c, SPECIAL_DAY, id, patch, actor, action)?
        .special_day
        .ok_or_else(|| CoreError::NotFound(id.into()))
}

pub fn create(
    c: &Connection,
    input: &CreateSpecialDayInput,
    actor: Actor,
) -> CoreResult<SpecialDay> {
    write(c, |tx| insert(tx, input, actor.into()))
}

pub(crate) fn default_repeat(kind: SpecialDayKind) -> SpecialDayRepeat {
    match kind {
        SpecialDayKind::Countdown => SpecialDayRepeat::None,
        _ => SpecialDayRepeat::Yearly,
    }
}

pub(crate) fn insert(
    tx: &Connection,
    input: &CreateSpecialDayInput,
    actor: Author<'_>,
) -> CoreResult<SpecialDay> {
    insert_with_id(tx, &new_id(id_prefix::SPECIAL_DAY), input, actor)
}

pub(crate) fn insert_with_id(
    tx: &Connection,
    id: &str,
    input: &CreateSpecialDayInput,
    actor: Author<'_>,
) -> CoreResult<SpecialDay> {
    let repeat = input.repeat.unwrap_or_else(|| default_repeat(input.kind));
    let patch = json!({
        "kind":input.kind,"name":special_day::name(&input.name)?,"notes":input.notes,"day":input.day,
        "color":special_day::color(input.color.as_deref().unwrap_or(special_day::DEFAULT_COLOR))?,
        "repeat":repeat,"reminders":special_day::reminders(input.reminders.clone())?,
        "sort_order":0,"home_rank":null,"deleted":false,
    });
    change(tx, id, patch, actor, "special_day.create")
}

pub fn edit(
    c: &Connection,
    id: &str,
    input: &EditSpecialDay,
    actor: Actor,
) -> CoreResult<SpecialDay> {
    write(c, |tx| edit_tx(tx, id, input, Some(actor)))
}

pub(crate) fn apply_calendar_edit(
    tx: &Connection,
    id: &str,
    input: &EditSpecialDay,
) -> CoreResult<SpecialDay> {
    edit_tx(tx, id, input, None)
}

fn edit_tx(
    tx: &Connection,
    id: &str,
    input: &EditSpecialDay,
    user: Option<Actor>,
) -> CoreResult<SpecialDay> {
    let all = rows(tx, true)?;
    let d = &all[resolve(&all, id, false)?];
    let mut patch = json!({});
    if let Some(name) = input
        .name
        .as_deref()
        .map(special_day::name)
        .transpose()?
        .filter(|v| *v != d.name)
    {
        patch["name"] = json!(name);
    }
    if let Some(notes) = input.notes.as_ref().filter(|v| **v != d.notes) {
        patch["notes"] = json!(notes);
    }
    if let Some(day) = input.day.as_ref().filter(|v| **v != d.day) {
        patch["day"] = json!(day);
    }
    if let Some(color) = input
        .color
        .as_deref()
        .map(special_day::color)
        .transpose()?
        .filter(|v| *v != d.color)
    {
        patch["color"] = json!(color);
    }
    if let Some(repeat) = input.repeat.filter(|v| *v != d.repeat) {
        patch["repeat"] = json!(repeat);
    }
    if let Some(reminders) = input
        .reminders
        .clone()
        .map(special_day::reminders)
        .transpose()?
        .filter(|v| *v != d.reminders)
    {
        patch["reminders"] = json!(reminders);
    }
    if patch == json!({}) {
        return Ok(d.clone());
    }
    match user {
        Some(actor) => change(tx, &d.id, patch, actor, "special_day.edit"),
        None => local_change(
            tx,
            SPECIAL_DAY,
            &d.id,
            patch,
            Actor::System,
            "special_day.edit",
        )?
        .special_day
        .ok_or_else(|| CoreError::NotFound(d.id.clone())),
    }
}

pub fn reorder(c: &Connection, ids: &[String], actor: Actor) -> CoreResult<Vec<SpecialDayView>> {
    write(c, |tx| {
        let all = rows(tx, true)?;
        let mut order = resolve_many(&all, ids, false)?;
        let selected: HashSet<_> = order.iter().copied().collect();
        // 没列出的按现在显示的次序接在后面。
        let active = list(tx)?
            .iter()
            .map(|v| resolve(&all, &v.special_day.id, false))
            .collect::<CoreResult<Vec<_>>>()?;
        order.extend(active.iter().copied().filter(|i| !selected.contains(i)));
        let unsorted = active.iter().any(|&i| all[i].sort_order <= 0.);
        if unsorted || order != active {
            // 复用原位置，删除留下的空位不应让其余条目都产生变更。
            let renumber = unsorted
                || active
                    .windows(2)
                    .any(|w| all[w[0]].sort_order == all[w[1]].sort_order);
            for (pos, i) in order.into_iter().enumerate() {
                let sort = if renumber {
                    (pos + 1) as f64
                } else {
                    all[active[pos]].sort_order
                };
                if all[i].sort_order != sort {
                    change(
                        tx,
                        &all[i].id,
                        json!({"sort_order":sort}),
                        actor.clone(),
                        "special_day.reorder",
                    )?;
                }
            }
        }
        list(tx)
    })
}

pub fn set_home(c: &Connection, ids: &[String], actor: Actor) -> CoreResult<Vec<SpecialDayView>> {
    if ids.len() > special_day::HOME_LIMIT {
        return Err(CoreError::Validation("首页最多选择 5 个特殊日".into()));
    }
    write(c, |tx| {
        let all = rows(tx, true)?;
        let selected = resolve_many(&all, ids, false)?;
        for (i, d) in all.iter().enumerate() {
            let rank = selected.iter().position(|n| *n == i).map(|n| n as i64 + 1);
            if d.home_rank != rank {
                change(
                    tx,
                    &d.id,
                    json!({"home_rank":rank}),
                    actor.clone(),
                    "special_day.set_home",
                )?;
            }
        }
        home(tx)
    })
}

pub fn set_deleted(
    c: &Connection,
    ids: &[String],
    deleted: bool,
    actor: Actor,
) -> CoreResult<Vec<SpecialDay>> {
    write(c, |tx| {
        let all = rows(tx, true)?;
        let action = if deleted {
            "special_day.delete"
        } else {
            "special_day.restore"
        };
        resolve_many(&all, ids, true)?
            .into_iter()
            .map(|i| {
                let d = &all[i];
                if d.deleted_at.is_some() == deleted {
                    return Ok(d.clone());
                }
                change(tx, &d.id, json!({"deleted":deleted}), actor.clone(), action)
            })
            .collect()
    })
}
