mod details;
mod entities;
mod timing;
use super::{decode, invalid, navigation};
use crate::{
    assistant_draft::check_time,
    context_service::local_today,
    kind, preferences, repeat, schedule, special_day,
    special_day_service::{self as days, CreateSpecialDayInput},
    sync_merge::{decode_schedule, todo_title, Author},
    tag_service,
    todo_service::{self as todos, CreateTodoInput},
    todo_view::TodoView,
    CoreError, CoreResult,
};
use chrono::Utc;
use dashboard_domain::{
    id_prefix, new_id, CardField, CardItem, CreatedTag, RepeatSpec, Schedule, Tag, TodoKind,
    TodoStatus, UndoItem,
};
use dashboard_storage::{settings_repo, special_day_repo, sync_repo, tag_repo, todo_repo};
pub(super) use details::{normalize_todo, reminder};
pub(super) use entities::{
    apply_special, apply_tag_action, display, normalize_special, special, tag, undo_special,
    undo_tag,
};
use rusqlite::Connection;
use serde_json::{json, Value};
pub(super) use timing::{create_schedule, legacy_card};

fn stale(reason: &str) -> CoreError {
    CoreError::Conflict(format!("{reason}，请让助手按现状重新提议"))
}
fn stale_validation(e: CoreError) -> CoreError {
    match e {
        CoreError::Validation(s) => stale(&s),
        e => e,
    }
}
pub(super) fn item(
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
pub(super) fn field(key: &str, label: &str, kind: &str, value: Value, text: &str) -> CardField {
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
pub(super) fn changed(mut field: CardField, before: Value, text: &str) -> CardField {
    field.before = before;
    field.before_text = Some(text.into());
    field
}
fn record(item: &CardItem, id: String) -> UndoItem {
    UndoItem {
        item_id: item.item_id.clone(),
        entity_id: id,
        created_ids: vec![],
        created_tag: None,
        todo_changes: vec![],
        clocks: Default::default(),
        written_at: Default::default(),
    }
}
fn current(c: &Connection, id: &str) -> CoreResult<Option<TodoView>> {
    match todos::write_view(c, id) {
        Ok(view) if view.todo.id == id => Ok(Some(view)),
        Ok(_) | Err(CoreError::NotFound(_)) => Ok(None),
        Err(e) => Err(e),
    }
}
pub(super) fn kind_name(kind: TodoKind) -> &'static str {
    match kind {
        TodoKind::Todo => "待办",
        TodoKind::Event => "日程",
    }
}
pub(super) fn time_text(s: &Schedule) -> String {
    let text = schedule::schedule_text(s, false);
    if let Some(due) = text.strip_suffix(" 前") {
        format!("{due} 到期")
    } else {
        text
    }
}
fn time_field(s: &Schedule) -> CardField {
    field(
        "schedule",
        if s.start.is_none() && s.end.is_some() {
            "到期"
        } else {
            "时间"
        },
        "schedule",
        json!(s),
        &time_text(s),
    )
}
fn repeat_field(rule: &RepeatSpec) -> CardField {
    field(
        "repeat",
        "重复",
        "choice",
        json!(rule.repeat),
        &repeat::text(rule),
    )
}

pub(super) fn repeat_args(args: &mut Value, spec: &RepeatSpec) {
    args["repeat"] = json!(spec.repeat);
    args["repeat_interval"] = json!(spec.interval);
    args["repeat_weekdays"] = json!(spec.weekdays);
}

fn repeat_input(args: &Value) -> CoreResult<todos::EditTodo> {
    Ok(todos::EditTodo {
        repeat: args.get("repeat").map(decode).transpose()?,
        repeat_interval: args.get("repeat_interval").map(decode).transpose()?,
        repeat_weekdays: args.get("repeat_weekdays").map(decode).transpose()?,
        ..Default::default()
    })
}

pub(super) fn new_rule(args: &Value) -> CoreResult<RepeatSpec> {
    let input = repeat_input(args)?;
    Ok(RepeatSpec {
        repeat: input.repeat.unwrap_or_default(),
        interval: input.repeat_interval.unwrap_or(1),
        weekdays: input.repeat_weekdays.unwrap_or_default(),
    })
}

fn parse_time(v: &Value) -> CoreResult<Schedule> {
    if v.is_null() {
        Ok(Schedule::default())
    } else {
        decode_schedule(v)
    }
}
fn can_complete(v: &TodoView) -> CoreResult<()> {
    todos::check_completion(v.todo.kind)?;
    if v.children.iter().any(|c| c.todo.status == TodoStatus::Open) {
        return Err(invalid("会连带完成未完成的子任务，请到待办页操作"));
    }
    Ok(())
}
fn check_move(c: &Connection, v: &TodoView, s: &Schedule) -> CoreResult<()> {
    check_time(v, todos::parent_of(c, &v.todo)?.as_ref(), s)
}

const COLORS: [&str; 6] = [
    "#4C97D8", "#C7772B", "#6A4FBE", "#C4588F", "#A3912C", "#109E94",
];
pub(super) type NewTags = Vec<(String, String)>;

fn find_tag<'a>(tags: &'a [Tag], name: &str) -> Option<&'a Tag> {
    tags.iter().find(|t| t.name == name).or_else(|| {
        let lower = name.to_lowercase();
        tags.iter().find(|t| t.name.to_lowercase() == lower)
    })
}

fn existing(tag: &Tag) -> Value {
    json!({"id":tag.id,"name":tag.name,"color":tag.color,"is_new":false})
}

fn tag_value(tags: &[Tag], input: &Value, new_tags: &mut NewTags) -> CoreResult<Value> {
    if input.is_null() {
        return Ok(Value::Null);
    }
    let name = input.as_str().unwrap_or_default().trim();
    if !(1..=20).contains(&name.chars().count()) || name.starts_with("tag_") {
        return Err(invalid("请填写 1–20 字的标签名称，不能使用标签编号"));
    }
    if let Some(tag) = find_tag(tags, name) {
        return Ok(existing(tag));
    }
    let lower = name.to_lowercase();
    let (name, color) =
        if let Some((first, color)) = new_tags.iter().find(|(n, _)| n.to_lowercase() == lower) {
            (first.as_str(), color.as_str())
        } else {
            if new_tags.len() >= 6 {
                return Err(invalid("一张卡片最多建议 6 个新标签，请优先用已有标签"));
            }
            let color = COLORS
                .into_iter()
                .filter(|c| !new_tags.iter().any(|(_, used)| used == *c))
                .min_by_key(|c| tags.iter().any(|t| t.color.eq_ignore_ascii_case(c)))
                .ok_or_else(|| invalid("一张卡片最多建议 6 个新标签，请优先用已有标签"))?;
            new_tags.push((name.to_owned(), color.into()));
            (name, color)
        };
    Ok(json!({"id":null,"name":name,"color":color,"is_new":true}))
}

fn tag_field(
    c: &Connection,
    args: &Value,
    old: Option<&str>,
    new_tags: &mut NewTags,
) -> CoreResult<Option<CardField>> {
    let Some(input) = args.get("tag") else {
        return Ok(None);
    };
    let tags = tag_service::list(c)?;
    let before = tags.iter().find(|t| Some(t.id.as_str()) == old);
    let value = tag_value(&tags, input, new_tags)?;
    if value["is_new"] != true && value["id"].as_str() == before.map(|t| t.id.as_str()) {
        return Ok(None);
    }
    let mut text = value["name"].as_str().unwrap_or("没有标签").to_owned();
    if value["is_new"] == true {
        text.push_str("（新标签）");
    }
    Ok(Some(changed(
        field("tag", "标签", "tag", value, &text),
        before.map(existing).unwrap_or_default(),
        before.map_or("没有标签", |t| &t.name),
    )))
}

fn alarm_field(
    c: &Connection,
    row: &mut CardItem,
    args: &Value,
    s: &Schedule,
    old: Option<&dashboard_domain::Todo>,
) -> CoreResult<()> {
    let before = old.is_some_and(|t| t.remind_alarm);
    let requested = args
        .get("remind_alarm")
        .and_then(Value::as_bool)
        .unwrap_or(before);
    let minutes = args
        .get("reminders")
        .map(decode::<Option<Vec<i64>>>)
        .transpose()?
        .map(Option::unwrap_or_default)
        .unwrap_or_else(|| old.map(|t| t.reminders.clone()).unwrap_or_default());
    let kind = args
        .get("kind")
        .map(decode)
        .transpose()?
        .or_else(|| old.map(|t| t.kind))
        .unwrap_or_default();
    let base = crate::kind::reminder_base(kind, s);
    let active = requested && base.is_some() && !minutes.is_empty();
    if before == active
        && !(active && (row.args.get("reminders").is_some() || row.args.get("schedule").is_some()))
    {
        return Ok(());
    }
    let mut text = if active {
        minutes
            .iter()
            .min()
            .and_then(|n| base?.checked_sub_signed(chrono::Duration::minutes(*n)))
            .map(|t| format!("{} 闹钟提醒", t.format("%H:%M")))
            .ok_or_else(|| invalid("闹钟时间无效"))?
    } else {
        "关闭闹钟提醒".into()
    };
    if active && kind == TodoKind::Event && !crate::system_sync::enabled(c)? {
        text.push_str("（连接系统日历后才按闹钟方式提醒，现在只弹通知）");
    }
    row.args["remind_alarm"] = json!(active);
    row.fields.push(field(
        "remind_alarm",
        "闹钟提醒",
        "choice",
        json!(active),
        &text,
    ));
    Ok(())
}

pub(super) fn todo(
    c: &Connection,
    name: &str,
    args: Value,
    new_tags: &mut NewTags,
) -> CoreResult<CardItem> {
    let mut args = args;
    normalize_todo(&mut args)?;
    if name == "todo.create" {
        let title = todo_title(args["title"].as_str().unwrap_or_default())?;
        let s = create_schedule(&mut args, false)?;
        let kind = decode(&args["kind"])?;
        let parent = details::parent(c, &args, &s)?;
        let (rule, s) = repeat::normalize(new_rule(&args)?, s, parent.is_some())?;
        let tag = tag_field(c, &args, None, new_tags)?;
        let tag_id = tag.as_ref().and_then(|f| f.value["id"].as_str());
        let mut row = item(
            name,
            kind_name(kind),
            "新建",
            title.clone(),
            json!({"title":title,"schedule":s,"kind":kind}),
            navigation::new_todo(Some(&title), &s, tag_id, &args, &rule),
        );
        row.fields = vec![
            field("title", "标题", "text", json!(title), &title),
            time_field(&s),
        ];
        if args.get("repeat").is_some() {
            repeat_args(&mut row.args, &rule);
            row.fields.push(repeat_field(&rule));
        }
        if let Some(f) = tag {
            row.args["tag"] = f.value["name"].clone();
            row.fields.push(f);
        } else if args.get("tag").is_some() {
            row.args["tag"] = Value::Null;
        }
        row.fields.push(timing::kind_field(kind));
        if let Some(color) = args.get("color") {
            row.fields.push(display("color", color, false)?);
            row.args["color"] = color.clone();
        }
        details::create_fields(&mut row, &args, &s, parent.as_ref())?;
        alarm_field(c, &mut row, &args, &s, None)?;
        return Ok(row);
    }
    let id = args["target"]
        .as_str()
        .ok_or_else(|| invalid("请提供 target"))?;
    let v = current(c, id)?.ok_or_else(|| stale("待办已删除"))?;
    let t = &v.todo;
    if matches!(name, "todo.complete" | "todo.reopen")
        && t.kind == dashboard_domain::TodoKind::Event
    {
        return Err(invalid(format!(
            "「{}」是日程，到点自动结束，不用打勾",
            t.title
        )));
    }
    if name == "todo.reopen" {
        return details::reopen(c, &v, args);
    }
    if name == "todo.complete" && v.occurrence.is_some() {
        todos::check_due(c, &v)?;
    }
    if t.status != TodoStatus::Open && !(name == "todo.update" && args["kind"] == "event") {
        return Err(stale("待办已完成"));
    }
    let url = navigation::detail("todo", id);
    if name == "todo.complete" {
        can_complete(&v)?;
        let mut row = item(name, "待办", "完成", t.title.clone(), args, url);
        row.before = json!({"status":"open","guard":timing::guard(c,&v)?});
        if let Some(o) = &v.occurrence {
            repeat_args(&mut row.before, &t.repeat_spec());
            row.before["occurrence"] = json!(o.day);
            row.fields
                .push(field("occurrence", "日期", "day", json!(o.day), &o.day));
        }
        row.fields.push(changed(
            field("status", "状态", "choice", json!("done"), "已完成"),
            json!("open"),
            "未完成",
        ));
        return Ok(row);
    }
    let mut row = item(
        name,
        kind_name(t.kind),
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
    row.before["guard"] = timing::guard(c, &v)?;
    let existing = t.repeat_spec();
    let (next, s) = timing::update_schedule(c, &mut row, &args, &v)?;
    if let Some(f) = tag_field(c, &args, t.tag_id.as_deref(), new_tags)? {
        row.args["tag"] = f.value["name"].clone();
        row.before["tag"] = f.before["id"].clone();
        row.fields.push(f);
    }
    if next != existing {
        row.fields.push(changed(
            repeat_field(&next),
            json!(t.repeat),
            &repeat::text(&existing),
        ));
        repeat_args(&mut row.args, &next);
    }
    details::update_fields(c, &mut row, &args, &v, &s)?;
    alarm_field(c, &mut row, &args, &s, Some(t))?;
    if row.args.get("schedule").is_some()
        || row.args.get("repeat").is_some()
        || (v.occurrence.is_some() && details::has_details(&row.args))
    {
        row.before["schedule"] = json!(t.schedule);
        row.before["effective"] = json!(v.effective);
        if let Some(o) = &v.occurrence {
            row.before["occurrence"] = json!(o.day);
        }
        if v.occurrence.is_some() || row.args.get("repeat").is_some() {
            repeat_args(&mut row.before, &existing);
        }
    }
    if row.fields.is_empty() {
        return Err(invalid(
            "请修改类型、时间、颜色、标题、重复、标签、提醒、备注、地点或添加链接",
        ));
    }
    Ok(row)
}

fn check_tag(tx: &Connection, value: &Value) -> CoreResult<()> {
    if let Some(id) = value["id"].as_str() {
        if tag_repo::get(tx, id)?.is_none_or(|t| t.deleted_at.is_some() || value["name"] != t.name)
        {
            return Err(stale("标签已删除或改名"));
        }
    }
    Ok(())
}

fn apply_tag(
    tx: &Connection,
    row: &CardItem,
    author: &Author<'_>,
    created: &mut Option<CreatedTag>,
) -> CoreResult<Option<String>> {
    let Some(f) = row.fields.iter().find(|f| f.key == "tag") else {
        return Ok(None);
    };
    check_tag(tx, &f.before)?;
    let v = &f.value;
    if v["is_new"] != true {
        check_tag(tx, v)?;
        return Ok(v["id"].as_str().map(String::from));
    }
    let name = v["name"].as_str().ok_or_else(|| invalid("缺少标签名称"))?;
    if let Some(tag) = find_tag(&tag_service::list(tx)?, name) {
        return Ok(Some(tag.id.clone()));
    }
    let color = v["color"].as_str().ok_or_else(|| invalid("缺少标签颜色"))?;
    let tag = tag_service::insert(tx, name, color, author.clone())?;
    *created = Some(CreatedTag {
        id: tag.id.clone(),
        clocks: sync_repo::clocks(tx, &tag.id)?,
    });
    Ok(Some(tag.id))
}

fn todo_clocks(
    tx: &Connection,
    row: &CardItem,
    id: &str,
) -> CoreResult<std::collections::BTreeMap<String, dashboard_domain::Hlc>> {
    if row.action == "todo.create" {
        return Ok(sync_repo::clocks(tx, id)?);
    }
    let key = row.before["occurrence"]
        .as_str()
        .map(|day| format!("occurrence:{day}"));
    let mut fields = vec![
        "notes",
        "location",
        "reminders",
        "remind_alarm",
        "kind",
        "color",
        "title",
        "tag_id",
        "schedule",
        "completion",
        "parent_id",
    ];
    if row.before.get("reminders").is_some() {
        fields.push("remind_minutes");
    }
    if row.before.get("repeat").is_some() {
        fields.push("repeat");
    }
    fields.extend(key.as_deref());
    Ok(sync_repo::field_clocks(tx, id, &fields)?)
}

pub(super) fn apply_todo(
    tx: &Connection,
    row: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    let args = &row.args;
    if row.action == "todo.reopen" {
        return details::apply_reopen(tx, row, author);
    }
    let mut created_ids = vec![];
    let mut created_tag = None;
    let mut changes = vec![];
    let input = repeat_input(args)?;
    let occurrence = row.before["occurrence"].as_str();
    let t = if row.action == "todo.create" {
        let s = decode_schedule(&args["schedule"])?;
        let parent = details::parent(tx, args, &s).map_err(stale_validation)?;
        if let Some(p) = &parent {
            if details::parent_state(p) != row.before["parent"] {
                return Err(stale("父任务已变化"));
            }
        }
        schedule::validate(&s, parent.is_some())?;
        let before = if let Some(p) = parent.filter(|p| p.todo.status == TodoStatus::Done) {
            let mut old = json!({});
            old[&p.todo.id] =
                todos::completion(p.todo.completed_at.zip(p.todo.completed_day.as_deref()));
            Some(old)
        } else {
            None
        };
        let created = todos::insert(
            tx,
            &CreateTodoInput {
                title: todo_title(&row.title)?,
                tag_id: apply_tag(tx, row, &author, &mut created_tag)?,
                schedule: s,
                repeat: input.repeat.unwrap_or_default(),
                repeat_interval: input.repeat_interval.unwrap_or(1),
                repeat_weekdays: input.repeat_weekdays.unwrap_or_default(),
                ..details::create_input(args)?
            },
            author.clone(),
        )?;
        if let Some(before) = before {
            changes = todos::reopen_undo(tx, &before)?;
        }
        created
    } else {
        let id = row
            .target_id
            .as_deref()
            .ok_or_else(|| invalid("缺少待办编号"))?;
        let v = current(tx, id)?.ok_or_else(|| stale("待办已删除"))?;
        timing::recheck(tx, row, &v)?;
        if v.todo.status != TodoStatus::Open
            && !(row.action == "todo.update" && args["kind"] == "event")
        {
            return Err(stale("待办已完成"));
        }
        if (row.action == "todo.complete"
            || input.edits_repeat()
            || args.get("schedule").is_some()
            || details::has_details(args))
            && occurrence != v.occurrence.as_ref().map(|o| o.day.as_str())
        {
            return Err(stale("待办的当前日期已变化"));
        }
        if row.before.get("repeat").is_some() && new_rule(&row.before)? != v.todo.repeat_spec() {
            return Err(stale("重复规则已变化"));
        }
        if row.action == "todo.complete" {
            can_complete(&v).map_err(|e| stale(&e.to_string()))?;
            if let Some(day) = occurrence {
                todos::complete_once(tx, &v, day, author).map_err(stale_validation)?
            } else {
                let patch = todos::completion(Some((Utc::now(), &local_today())));
                todos::save_edit(tx, v.todo, patch, author, "todo.done")?
            }
        } else {
            let mut patch = json!({});
            if let Some(title) = args["title"].as_str() {
                if row.before["title"] != v.todo.title {
                    return Err(stale("标题已变化"));
                }
                patch["title"] = json!(todo_title(title)?);
            }
            if row.before.get("schedule").is_some()
                && (row.before["schedule"] != json!(v.todo.schedule)
                    || row.before["effective"] != json!(v.effective))
            {
                return Err(stale("时间已变化"));
            }
            let schedule = args.get("schedule").map(decode_schedule).transpose()?;
            if let Some(s) = &schedule {
                check_move(tx, &v, s).map_err(stale_validation)?;
            }
            if let Some(old) = row.before.get("tag") {
                if old != &json!(v.todo.tag_id) {
                    return Err(stale("待办的标签已变化"));
                }
                patch["tag_id"] = json!(apply_tag(tx, row, &author, &mut created_tag)?);
            }
            details::apply_fields(tx, row, &v, &mut patch)?;
            let input = todos::EditTodo {
                kind: args.get("kind").map(decode).transpose()?,
                color: args.get("color").map(decode).transpose()?,
                remind_alarm: args.get("remind_alarm").map(decode).transpose()?,
                reminders: args.get("reminders").map(decode).transpose()?,
                schedule: schedule.map(Some),
                ..input
            };
            let (todo, undo) =
                todos::edit_from_card(tx, id, &input, occurrence, patch, author.clone())
                    .map_err(stale_validation)?;
            if let Some(links) = args["add_links"].as_array() {
                for link in links {
                    let meta = todos::link_meta(id, link.as_str().unwrap_or_default(), None);
                    created_ids.push(todos::add_attachment(tx, meta, author.clone())?.id);
                }
            }
            changes = undo;
            todo
        }
    };
    let mut undo = record(row, t.id.clone());
    undo.created_tag = created_tag;
    undo.todo_changes = changes;
    undo.clocks = todo_clocks(tx, row, &t.id)?;
    if row.action == "todo.create" {
        created_ids = details::family_ids(tx, &t.id)?;
    }
    details::remember_created(tx, &mut undo, created_ids)?;
    Ok((json!(t), undo))
}

pub(super) fn undo_todo(
    tx: &Connection,
    row: &CardItem,
    r: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let id = &r.entity_id;
    if row.action == "todo.reopen" {
        return todos::restore_edit(tx, &r.todo_changes, author);
    }
    let Some(v) = current(tx, id)? else {
        if todo_repo::get(tx, id)?.is_some_and(|t| t.deleted_at.is_none()) {
            return Ok(Some("父任务已删除，子任务仍保留".into()));
        }
        return Ok(row.target_id.as_ref().map(|_| "待办已删除".into()));
    };
    let clocks = todo_clocks(tx, row, id)?;
    let unchanged = |k: &str| {
        r.clocks
            .get(k)
            .is_some_and(|hlc| clocks.get(k) == Some(hlc))
    };
    if row.action == "todo.create" {
        return details::undo_create(tx, v, r, author);
    }
    if row.action == "todo.complete" {
        if let Some(day) = row.before["occurrence"].as_str() {
            if !unchanged(&format!("occurrence:{day}"))
                || clocks.get("parent_id") != r.clocks.get("parent_id")
                || clocks.get("repeat") != r.clocks.get("repeat")
            {
                return Ok(Some("这次完成记录已被修改".into()));
            }
            return todos::undo_occurrence(tx, id, day, author);
        }
        if v.occurrence.is_some() || !unchanged("completion") {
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
    if row.before.get("color").is_some() {
        if unchanged("color") && clocks.get("kind") == r.clocks.get("kind") {
            patch["color"] = row.before["color"].clone();
        } else {
            reasons.push("颜色或类型已被修改".into());
        }
    }
    if !r.todo_changes.is_empty() {
        if let Some(reason) = todos::restore_edit(tx, &r.todo_changes, author.clone())? {
            reasons.push(reason);
        }
    } else if let Some(s) = row
        .before
        .get("schedule")
        .filter(|_| row.args.get("schedule").is_some())
    {
        if v.occurrence.is_some()
            || !unchanged("schedule")
            || (r.clocks.contains_key("kind") && !unchanged("kind"))
        {
            reasons.push("时间已被修改".into());
        } else {
            match check_move(tx, &v, &decode_schedule(s)?) {
                Ok(()) => {
                    patch["schedule"] = s.clone();
                    patch["kind"] = json!(v.todo.kind);
                }
                Err(CoreError::Validation(reason)) => reasons.push(reason),
                Err(e) => return Err(e),
            }
        }
    }
    if let Some(field) = row.fields.iter().find(|f| f.key == "tag") {
        // 以提议时可见的标签为准，忽略当时已经失效的编号。
        let old = &field.before["id"];
        if !unchanged("tag_id") {
            reasons.push("标签已被修改".into());
        } else if let Some(id) = old.as_str() {
            if tag_repo::get(tx, id)?.is_none_or(|t| t.deleted_at.is_some()) {
                reasons.push("原来的标签已删除".into());
            } else {
                patch["tag_id"] = old.clone();
            }
        } else {
            patch["tag_id"] = Value::Null;
        }
    }
    for (key, label) in details::DETAILS {
        if key == "reminders" && r.todo_changes.iter().any(|u| u.before.get(key).is_some()) {
            continue;
        }
        if let Some(old) = row.before.get(key) {
            let legacy = key == "reminders"
                && !clocks.contains_key("reminders")
                && !r.clocks.contains_key("reminders")
                && unchanged("remind_minutes");
            if unchanged(key) || legacy {
                patch[key] = old.clone();
            } else {
                reasons.push(format!("{label}已被修改"));
            }
        }
    }
    details::undo_links(tx, r, &mut reasons, author.clone())?;
    if patch != json!({}) {
        todos::save_edit(tx, v.todo, patch, author, "todo.edit")?;
    }
    Ok((!reasons.is_empty()).then(|| reasons.join("，")))
}

pub(super) fn preference_field(key: &str, v: &Value) -> CardField {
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
        "reminder_show_title" => ("锁屏显示提醒标题", if v == true { "开启" } else { "关闭" }),
        "hold_to_talk" => ("长按小球说话", if v == true { "开启" } else { "关闭" }),
        _ => ("顺延提醒", if v == true { "开启" } else { "关闭" }),
    };
    field(key, label, "choice", v.clone(), text)
}
pub(super) fn settings(
    c: &Connection,
    name: &str,
    mut args: Value,
    _: &mut NewTags,
) -> CoreResult<CardItem> {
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
