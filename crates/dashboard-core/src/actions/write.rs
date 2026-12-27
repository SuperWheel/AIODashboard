use super::{decode, invalid, navigation};
use crate::{
    assistant_draft::check_time,
    context_service::local_today,
    preferences,
    schedule::{self, schedule_text},
    special_day,
    special_day_service::{self as days, CreateSpecialDayInput},
    sync_merge::{decode_schedule, todo_title, Author},
    todo_service::{self as todos, CreateTodoInput},
    todo_view::TodoView,
    CoreError, CoreResult,
};
use chrono::Utc;
use dashboard_domain::{id_prefix, new_id, CardField, CardItem, Schedule, TodoStatus, UndoItem};
use dashboard_storage::{settings_repo, special_day_repo, sync_repo, todo_repo};
use rusqlite::Connection;
use serde_json::{json, Value};

fn stale(reason: &str) -> CoreError {
    CoreError::Conflict(format!("{reason}，请让助手按现状重新提议"))
}
fn item(
    action: &str,
    object: &str,
    verb: &str,
    title: String,
    args: Value,
    url: String,
) -> CardItem {
    CardItem {
        item_id: new_id(id_prefix::ASSISTANT_ITEM),
        action: action.into(),
        object: object.into(),
        verb: verb.into(),
        title,
        target_id: args["target"].as_str().map(String::from),
        args,
        before: json!({}),
        fields: vec![],
        tag: None,
        url: Some(url),
    }
}
fn field(key: &str, label: &str, kind: &str, value: Value, text: &str) -> CardField {
    CardField {
        key: key.into(),
        label: label.into(),
        field_type: kind.into(),
        value,
        text: text.into(),
        before: Value::Null,
        before_text: None,
    }
}
fn changed(mut field: CardField, before: Value, text: &str) -> CardField {
    field.before = before;
    field.before_text = Some(text.into());
    field
}
fn record(item: &CardItem, id: String) -> UndoItem {
    UndoItem {
        item_id: item.item_id.clone(),
        entity_id: id,
        clocks: Default::default(),
        written_at: Default::default(),
    }
}
fn current(c: &Connection, id: &str) -> CoreResult<Option<TodoView>> {
    match todos::show(c, id) {
        Ok(detail) if detail.view.todo.id == id => Ok(Some(detail.view)),
        Ok(_) | Err(CoreError::NotFound(_)) => Ok(None),
        Err(e) => Err(e),
    }
}
fn time_field(s: &Schedule) -> CardField {
    field(
        "schedule",
        "时间",
        "schedule",
        json!(s),
        &schedule_text(s, false),
    )
}
fn parse_time(v: &Value) -> CoreResult<Schedule> {
    if v.is_null() {
        Ok(Schedule::default())
    } else {
        decode_schedule(v)
    }
}
fn can_complete(v: &TodoView) -> CoreResult<()> {
    if v.children.iter().any(|c| c.todo.status == TodoStatus::Open) {
        return Err(invalid("会连带完成未完成的子任务，请到待办页操作"));
    }
    Ok(())
}
fn check_move(c: &Connection, v: &TodoView, s: &Schedule) -> CoreResult<()> {
    check_time(v, todos::parent_of(c, &v.todo)?.as_ref(), s)
}

pub(super) fn todo(c: &Connection, name: &str, args: Value) -> CoreResult<CardItem> {
    if name == "todo.create" {
        let title = todo_title(args["title"].as_str().unwrap_or_default())?;
        let s = parse_time(&args["schedule"])?;
        schedule::validate(&s, false)?;
        let mut row = item(
            name,
            "待办",
            "新建",
            title.clone(),
            json!({"title":title,"schedule":s}),
            navigation::new_todo(Some(&title), &s),
        );
        row.fields = vec![
            field("title", "标题", "text", json!(title), &title),
            time_field(&s),
        ];
        return Ok(row);
    }
    let id = args["target"]
        .as_str()
        .ok_or_else(|| invalid("请提供 target"))?;
    let v = current(c, id)?.ok_or_else(|| stale("待办已删除"))?;
    let t = &v.todo;
    if t.status != TodoStatus::Open {
        return Err(stale("待办已完成"));
    }
    let url = navigation::detail("todo", id);
    if name == "todo.complete" {
        can_complete(&v)?;
        let mut row = item(name, "待办", "完成", t.title.clone(), args, url);
        row.before = json!({"status":"open"});
        row.fields.push(changed(
            field("status", "状态", "choice", json!("done"), "已完成"),
            json!("open"),
            "未完成",
        ));
        return Ok(row);
    }
    let mut row = item(
        name,
        "待办",
        "修改",
        t.title.clone(),
        json!({"target":id}),
        url,
    );
    if let Some(title) = args["title"]
        .as_str()
        .map(todo_title)
        .transpose()?
        .filter(|s| s != &t.title)
    {
        row.fields.push(changed(
            field("title", "标题", "text", json!(title), &title),
            json!(t.title),
            &t.title,
        ));
        row.args["title"] = json!(title);
        row.before["title"] = json!(t.title);
        row.title = title;
    }
    if let Some(s) = args
        .get("schedule")
        .map(parse_time)
        .transpose()?
        .filter(|s| s != &t.schedule)
    {
        check_move(c, &v, &s)?;
        row.fields.push(changed(
            time_field(&s),
            json!(t.schedule),
            &schedule_text(&t.schedule, false),
        ));
        row.args["schedule"] = json!(s);
        row.before["schedule"] = json!(t.schedule);
        row.before["effective"] = json!(v.effective);
    }
    if row.fields.is_empty() {
        return Err(invalid("请提供有变化的 title 或 schedule"));
    }
    Ok(row)
}

pub(super) fn apply_todo(
    tx: &Connection,
    row: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    let args = &row.args;
    let t = if row.action == "todo.create" {
        let s = decode_schedule(&args["schedule"])?;
        schedule::validate(&s, false)?;
        todos::insert(
            tx,
            &CreateTodoInput {
                title: todo_title(&row.title)?,
                schedule: s,
                ..Default::default()
            },
            author,
        )?
    } else {
        let id = row
            .target_id
            .as_deref()
            .ok_or_else(|| invalid("缺少待办编号"))?;
        let v = current(tx, id)?.ok_or_else(|| stale("待办已删除"))?;
        if v.todo.status != TodoStatus::Open {
            return Err(stale("待办已完成"));
        }
        if row.action == "todo.complete" {
            can_complete(&v).map_err(|e| stale(&e.to_string()))?;
            let patch = todos::completion(Some((Utc::now(), &local_today())));
            todos::save_edit(tx, v.todo, patch, author, "todo.done")?
        } else {
            let mut patch = json!({});
            if let Some(title) = args["title"].as_str() {
                if row.before["title"] != v.todo.title {
                    return Err(stale("标题已变化"));
                }
                patch["title"] = json!(todo_title(title)?);
            }
            if let Some(s) = args.get("schedule") {
                if row.before["schedule"] != json!(v.todo.schedule)
                    || row.before["effective"] != json!(v.effective)
                {
                    return Err(stale("时间已变化"));
                }
                check_move(tx, &v, &decode_schedule(s)?).map_err(|e| match e {
                    CoreError::Validation(s) => stale(&s),
                    e => e,
                })?;
                patch["schedule"] = s.clone();
            }
            todos::save_edit(tx, v.todo, patch, author, "todo.edit")?
        }
    };
    let mut undo = record(row, t.id.clone());
    undo.clocks = sync_repo::clocks(tx, &t.id)?;
    Ok((json!(t), undo))
}

pub(super) fn undo_todo(
    tx: &Connection,
    row: &CardItem,
    r: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let id = &r.entity_id;
    let Some(v) = current(tx, id)? else {
        if todo_repo::get(tx, id)?.is_some_and(|t| t.deleted_at.is_none()) {
            return Ok(Some("父任务已删除，子任务仍保留".into()));
        }
        return Ok(row.target_id.as_ref().map(|_| "待办已删除".into()));
    };
    let clocks = sync_repo::clocks(tx, id)?;
    let unchanged = |k: &str| {
        r.clocks
            .get(k)
            .is_some_and(|hlc| clocks.get(k) == Some(hlc))
    };
    if row.action == "todo.create" {
        if clocks != r.clocks {
            return Ok(Some("待办已被修改".into()));
        }
        if v.link_count + v.image_count > 0 {
            return Ok(Some("待办已有附件".into()));
        }
        if !v.children.is_empty() {
            return Ok(Some("待办已有子任务".into()));
        }
        todos::delete_one(tx, v.todo, true, author)?;
        return Ok(None);
    }
    if row.action == "todo.complete" {
        if !unchanged("completion") {
            return Ok(Some("完成状态已被修改".into()));
        }
        if todos::parent_of(tx, &v.todo)?.is_some_and(|p| p.status == TodoStatus::Done) {
            return Ok(Some("父任务已完成，不能单独重开子任务".into()));
        }
        todos::save_edit(tx, v.todo, todos::completion(None), author, "todo.reopen")?;
        return Ok(None);
    }
    let mut reasons = vec![];
    let mut patch = json!({});
    if let Some(title) = row.before.get("title") {
        if unchanged("title") {
            patch["title"] = title.clone();
        } else {
            reasons.push("标题已被修改".to_string());
        }
    }
    if let Some(s) = row.before.get("schedule") {
        if !unchanged("schedule") {
            reasons.push("时间已被修改".into());
        } else {
            match check_move(tx, &v, &decode_schedule(s)?) {
                Ok(()) => patch["schedule"] = s.clone(),
                Err(CoreError::Validation(reason)) => reasons.push(reason),
                Err(e) => return Err(e),
            }
        }
    }
    todos::save_edit(tx, v.todo, patch, author, "todo.edit")?;
    Ok((!reasons.is_empty()).then(|| reasons.join("，")))
}

pub(super) fn special(_: &Connection, name: &str, mut args: Value) -> CoreResult<CardItem> {
    let input: CreateSpecialDayInput = decode(&args)?;
    schedule::validate_day(&input.day)?;
    let title = special_day::name(&input.name)?;
    args["name"] = json!(title);
    args["repeat"] = json!(input
        .repeat
        .unwrap_or_else(|| days::default_repeat(input.kind)));
    let tag = match args["kind"].as_str() {
        Some("birthday") => "生日",
        Some("anniversary") => "纪念日",
        _ => "倒数日",
    };
    let repeat = if args["repeat"] == "yearly" {
        "每年"
    } else {
        "不重复"
    };
    let mut row = item(
        name,
        "特殊日",
        "新建",
        title.clone(),
        args.clone(),
        navigation::new_special(&args),
    );
    row.tag = Some(tag.into());
    row.fields = vec![
        field("name", "名称", "text", json!(title), &title),
        field("day", "日期", "day", args["day"].clone(), &input.day),
        field("repeat", "重复", "choice", args["repeat"].clone(), repeat),
        field(
            "color",
            "颜色",
            "color",
            json!(special_day::DEFAULT_COLOR),
            "暖金",
        ),
    ];
    Ok(row)
}
pub(super) fn apply_special(
    tx: &Connection,
    row: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    let d = days::insert(tx, &decode(&row.args)?, author)?;
    let mut undo = record(row, d.id.clone());
    undo.clocks = sync_repo::clocks(tx, &d.id)?;
    Ok((json!(d), undo))
}
pub(super) fn undo_special(
    tx: &Connection,
    _: &CardItem,
    r: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let id = &r.entity_id;
    if special_day_repo::get(tx, id)?.is_none_or(|d| d.deleted_at.is_some()) {
        return Ok(None);
    }
    if sync_repo::clocks(tx, id)? != r.clocks {
        return Ok(Some("特殊日已被修改".into()));
    }
    days::change(
        tx,
        id,
        json!({"deleted":true}),
        author,
        "special_day.delete",
    )?;
    Ok(None)
}

fn preference_field(key: &str, v: &Value) -> CardField {
    let (label, text) = match key {
        "accent" => {
            let (hex, name) = match v.as_str() {
                Some("blue") => ("#2F7FD8", "湖蓝"),
                Some("amber") => ("#C7772B", "琥珀"),
                Some("graphite") => ("#4A5262", "石墨"),
                _ => ("#059669", "翠绿"),
            };
            return field(key, "主题色", "color", json!(hex), name);
        }
        "theme" => (
            "明暗",
            match v.as_str() {
                Some("dark") => "深色",
                Some("system") => "跟随系统",
                _ => "浅色",
            },
        ),
        "week_start" => ("每周第一天", if v == 6 { "周日" } else { "周一" }),
        _ => ("顺延提醒", if v == true { "开启" } else { "关闭" }),
    };
    field(key, label, "choice", v.clone(), text)
}
pub(super) fn settings(c: &Connection, name: &str, mut args: Value) -> CoreResult<CardItem> {
    preferences::validate(&args, true)?;
    let mut before = preferences::effective(c, &args)?;
    if let (Some(new), Some(old)) = (args.as_object_mut(), before.as_object_mut()) {
        new.retain(|k, v| old.get(k) != Some(v));
        old.retain(|k, _| new.contains_key(k));
        if new.is_empty() {
            return Err(invalid("设置已经是这样，不用修改"));
        }
    }
    let mut row = item(
        name,
        "设置",
        "修改",
        "外观与习惯".into(),
        args,
        "aiolist://settings/appearance".into(),
    );
    if let Some(map) = before.as_object() {
        for (key, old) in map {
            let prev = preference_field(key, old);
            row.fields.push(changed(
                preference_field(key, &row.args[key]),
                prev.value,
                &prev.text,
            ));
        }
    }
    row.before = before;
    Ok(row)
}
pub(super) fn apply_settings(
    tx: &Connection,
    row: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    if preferences::effective(tx, &row.args)? != row.before {
        return Err(stale("设置已变化"));
    }
    let mut undo = record(row, String::new());
    undo.written_at = preferences::apply(tx, &row.args, author)?;
    Ok((preferences::get(tx)?, undo))
}
pub(super) fn undo_settings(
    tx: &Connection,
    row: &CardItem,
    r: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let current = preferences::get(tx)?;
    let mut patch = json!({});
    let mut kept = vec![];
    for (k, stamp) in &r.written_at {
        if current[k] == row.args[k]
            && settings_repo::updated_at(tx, &format!("pref.{k}"))? == Some(*stamp)
        {
            patch[k] = row.before[k].clone();
        } else {
            kept.push(preference_field(k, &row.args[k]).label);
        }
    }
    if patch != json!({}) {
        preferences::apply(tx, &patch, author)?;
    }
    Ok((!kept.is_empty()).then(|| format!("{}已被修改", kept.join("、"))))
}
