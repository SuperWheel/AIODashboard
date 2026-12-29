use super::*;
use dashboard_storage::attachment_repo;

pub(super) const DETAILS: [(&str, &str); 3] = [
    ("reminders", "提醒"),
    ("notes", "备注"),
    ("location", "地点"),
];

pub(in crate::actions) fn normalize_todo(a: &mut Value) -> CoreResult<()> {
    entities::normalize_color(a, &entities::DAY_COLORS)?;
    if let Some(value) = a.get("reminders") {
        a["reminders"] = json!(kind::normalize_reminders(
            decode::<Option<Vec<i64>>>(value)?.unwrap_or_default()
        )?);
    }
    if let Some(location) = a["location"].as_str() {
        if location.contains(['\n', '\r']) || location.trim().chars().count() > 200 {
            return Err(invalid("地点限单行 200 字符"));
        }
        a["location"] = json!(location.trim());
    }
    for key in ["links", "add_links", "children"] {
        if let Some(arr) = a.get_mut(key).and_then(Value::as_array_mut) {
            for v in arr {
                let raw = v.as_str().unwrap_or_default().trim();
                if key == "children" {
                    *v = json!(todo_title(raw)?);
                } else {
                    crate::sync_merge::validate_link(raw)?;
                    *v = json!(raw);
                }
            }
        }
    }
    Ok(())
}

pub(super) fn parent(c: &Connection, a: &Value, s: &Schedule) -> CoreResult<Option<TodoView>> {
    let Some(id) = a["parent"].as_str() else {
        return Ok(None);
    };
    if a.get("children").is_some() {
        return Err(invalid("parent 与 children 只能填一个"));
    }
    let p = current(c, id)?.ok_or_else(|| stale("父任务已删除"))?;
    if p.todo.kind == TodoKind::Event {
        return Err(invalid("日程不能作为父任务"));
    }
    if p.todo.parent_id.is_some() {
        return Err(invalid("只能指定顶层待办作父任务"));
    }
    schedule::check_child(s, &p.todo.schedule)?;
    Ok(Some(p))
}
pub(super) fn parent_state(v: &TodoView) -> Value {
    json!({"title":v.todo.title,"schedule":v.todo.schedule,"completed_at":v.todo.completed_at,"day":v.occurrence.as_ref().map(|o|&o.day)})
}
pub(super) fn create_input(a: &Value) -> CoreResult<CreateTodoInput> {
    Ok(CreateTodoInput {
        parent_id: a["parent"].as_str().map(String::from),
        location: a["location"].as_str().unwrap_or_default().into(),
        kind: a.get("kind").map(decode).transpose()?,
        color: a.get("color").map(decode).transpose()?,
        remind_alarm: a["remind_alarm"].as_bool().unwrap_or(false),
        reminders: a.get("reminders").map(decode).transpose()?,
        notes: a["notes"].as_str().unwrap_or_default().into(),
        links: a.get("links").map(decode).transpose()?.unwrap_or_default(),
        children: a
            .get("children")
            .map(decode::<Vec<String>>)
            .transpose()?
            .unwrap_or_default()
            .into_iter()
            .map(|title| todos::CreateChildInput { title })
            .collect(),
        ..Default::default()
    })
}

pub(in crate::actions) fn reminder(v: &Value, s: &Schedule) -> String {
    let mut text = v
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_i64)
        .map(|n| match n {
            0 => "准时".to_owned(),
            n if n % 1440 == 0 => format!("提前 {} 天", n / 1440),
            n if n % 60 == 0 => format!("提前 {} 小时", n / 60),
            n => format!("提前 {n} 分钟"),
        })
        .collect::<Vec<_>>()
        .join("、");
    if text.is_empty() {
        text = "不提醒".into();
    }
    if schedule::dates(s).is_none() {
        text.push_str("（填了到期时间才会提醒）");
    } else if text != "不提醒" && s.end.as_ref().is_none_or(|p| p.time.is_none()) {
        text.push_str("（当天 09:00 起算）");
    }
    text
}
fn check_reminders(a: &Value, s: &Schedule) -> CoreResult<()> {
    if schedule::dates(s).is_none()
        && a["reminders"]
            .as_array()
            .is_some_and(|values| !values.is_empty())
    {
        return Err(invalid("请先填待办的到期时间，再设置提醒"));
    }
    Ok(())
}
fn detail(k: &str, label: &str, v: &Value, s: &Schedule) -> CardField {
    if k == "reminders" {
        return field(k, label, "choice", v.clone(), &reminder(v, s));
    }
    let text = v
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("没有{label}"));
    field(k, label, "text", v.clone(), &text)
}
fn joined(v: &Value) -> String {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join("、")
}
pub(super) fn create_fields(
    row: &mut CardItem,
    a: &Value,
    s: &Schedule,
    p: Option<&TodoView>,
) -> CoreResult<()> {
    let effective = p.map(|p| schedule::child_effective(s, &p.todo.schedule, &p.effective).0);
    let s = effective.as_ref().unwrap_or(s);
    check_reminders(a, s)?;
    if let Some(p) = p {
        row.args["parent"] = a["parent"].clone();
        row.before["parent"] = parent_state(p);
        row.fields.push(field(
            "parent",
            "父任务",
            "text",
            a["parent"].clone(),
            &p.todo.title,
        ));
    }
    for (k, label) in DETAILS {
        if let Some(v) = a.get(k) {
            row.args[k] = v.clone();
            row.fields.push(detail(k, label, v, s));
        }
    }
    for (k, label) in [("links", "链接"), ("children", "子任务")] {
        if let Some(v) = a.get(k) {
            row.args[k] = v.clone();
            row.fields
                .push(field(k, label, "text", v.clone(), &joined(v)));
        }
    }
    Ok(())
}
pub(super) fn has_details(a: &Value) -> bool {
    a.get("remind_alarm").is_some()
        || DETAILS.iter().any(|(key, _)| a.get(*key).is_some())
        || a.get("add_links").is_some()
        || a.get("color").is_some()
}
fn links(c: &Connection, id: &str) -> CoreResult<Value> {
    Ok(json!(attachment_repo::list(c, id)?
        .into_iter()
        .filter_map(|a| a.meta.url)
        .collect::<Vec<_>>()))
}
pub(super) fn update_fields(
    c: &Connection,
    row: &mut CardItem,
    a: &Value,
    v: &TodoView,
    s: &Schedule,
) -> CoreResult<()> {
    let old = json!(v.todo);
    let effective = if s == &v.todo.schedule {
        v.effective.clone()
    } else if let Some(id) = v.todo.parent_id.as_deref() {
        let p = current(c, id)?.ok_or_else(|| stale("父任务已删除"))?;
        schedule::child_effective(s, &p.todo.schedule, &p.effective).0
    } else {
        s.clone()
    };
    check_reminders(a, &effective)?;
    for (k, label) in DETAILS {
        let previous = &old[k];
        let value = match a.get(k) {
            Some(value) if value.is_null() => json!(""),
            Some(value) => value.clone(),
            None => previous.clone(),
        };
        let before = detail(k, label, previous, &v.effective);
        let next = detail(k, label, &value, &effective);
        if value != *previous {
            row.before[k] = previous.clone();
            row.args[k] = a[k].clone();
        } else if k != "reminders" || before.text == next.text {
            continue;
        }
        row.fields.push(changed(next, before.value, &before.text));
    }
    if let Some(add) = a.get("add_links") {
        let old = links(c, &v.todo.id)?;
        let text = joined(&old);
        row.fields.push(changed(
            field("links", "链接", "text", add.clone(), &joined(add)),
            old.clone(),
            if text.is_empty() {
                "没有链接"
            } else {
                &text
            },
        ));
        row.before["links"] = old;
        row.args["add_links"] = add.clone();
    }
    Ok(())
}
pub(super) fn apply_fields(
    tx: &Connection,
    row: &CardItem,
    v: &TodoView,
    patch: &mut Value,
) -> CoreResult<()> {
    let old = json!(v.todo);
    for (k, label) in DETAILS {
        if let Some(value) = row.args.get(k) {
            if old[k] != row.before[k] {
                return Err(stale(&format!("{label}已变化")));
            }
            if k != "reminders" {
                patch[k] = json!(value.as_str().unwrap_or_default());
            }
        }
    }
    if row.args.get("add_links").is_some() && links(tx, &v.todo.id)? != row.before["links"] {
        return Err(stale("链接已变化"));
    }
    Ok(())
}

pub(super) fn family_ids(tx: &Connection, id: &str) -> CoreResult<Vec<String>> {
    let mut ids: Vec<_> = attachment_repo::list(tx, id)?
        .into_iter()
        .map(|a| a.id)
        .collect();
    ids.extend(todo_repo::children(tx, id)?.into_iter().map(|t| t.0.id));
    ids.sort();
    Ok(ids)
}

pub(super) fn remember_created(
    tx: &Connection,
    r: &mut UndoItem,
    ids: Vec<String>,
) -> CoreResult<()> {
    for id in &ids {
        for (k, clock) in sync_repo::clocks(tx, id)? {
            r.clocks.insert(format!("{id}/{k}"), clock);
        }
    }
    r.created_ids = ids;
    Ok(())
}
fn unchanged(tx: &Connection, r: &UndoItem, id: &str) -> CoreResult<bool> {
    let prefix = format!("{id}/");
    let old = r
        .clocks
        .iter()
        .filter_map(|(k, v)| k.strip_prefix(&prefix).map(|s| (s.to_owned(), v.clone())))
        .collect();
    Ok(sync_repo::clocks(tx, id)? == old)
}
pub(super) fn undo_create(
    tx: &Connection,
    v: TodoView,
    r: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let clocks = sync_repo::clocks(tx, &r.entity_id)?;
    if clocks
        != r.clocks
            .iter()
            .filter(|(k, _)| !k.contains('/'))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect()
    {
        return Ok(Some("待办已被修改".into()));
    }
    if family_ids(tx, &r.entity_id)? != r.created_ids {
        return Ok(Some("待办的附件或子任务已变化".into()));
    }
    for id in &r.created_ids {
        if !unchanged(tx, r, id)? || !attachment_repo::list(tx, id)?.is_empty() {
            return Ok(Some("附件或子任务已被修改".into()));
        }
    }
    for a in attachment_repo::list(tx, &r.entity_id)? {
        todos::detach_tx(tx, &a.id, author.clone())?;
    }
    for child in v.children {
        todos::delete_one(tx, child.todo, true, author.clone())?;
    }
    todos::delete_one(tx, v.todo, true, author.clone())?;
    if !r.todo_changes.is_empty() {
        return todos::restore_edit(tx, &r.todo_changes, author);
    }
    Ok(None)
}
pub(super) fn undo_links(
    tx: &Connection,
    r: &UndoItem,
    reasons: &mut Vec<String>,
    author: Author<'_>,
) -> CoreResult<()> {
    for id in &r.created_ids {
        if unchanged(tx, r, id)? {
            todos::detach_tx(tx, id, author.clone())?;
        } else {
            reasons.push("链接已被修改".into());
        }
    }
    Ok(())
}
pub(super) fn reopen(c: &Connection, v: &TodoView, args: Value) -> CoreResult<CardItem> {
    let id = &v.todo.id;
    let before = todos::reopen_before(c, id, args["day"].as_str())?;
    let mut row = item(
        "todo.reopen",
        "待办",
        "取消完成",
        v.todo.title.clone(),
        args,
        navigation::detail("todo", id),
    );
    row.before = json!({"guard":timing::guard(c,v)?,"completion_before":before});
    if let Some(d) = row.args["day"].as_str() {
        row.fields.push(field("day", "日期", "day", json!(d), d));
    }
    row.fields.push(changed(
        field("status", "状态", "choice", json!("open"), "未完成"),
        json!("done"),
        "已完成",
    ));
    Ok(row)
}
pub(super) fn apply_reopen(
    tx: &Connection,
    row: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    let id = row.args["target"]
        .as_str()
        .ok_or_else(|| invalid("请提供待办代号"))?;
    let day = row.args["day"].as_str();
    let v = current(tx, id)?.ok_or_else(|| stale("待办已删除"))?;
    timing::recheck(tx, row, &v)?;
    let before = row.before.get("completion_before").unwrap_or(&row.before);
    if &todos::reopen_before(tx, id, day).map_err(stale_validation)? != before {
        return Err(stale("完成状态已变化"));
    }
    let t = todos::set_done_tx(tx, id, false, day, author)?;
    let mut undo = record(row, id.into());
    undo.todo_changes = todos::reopen_undo(tx, before)?;
    Ok((json!(t), undo))
}
