use super::*;

pub(in crate::actions) fn legacy_card(item: &CardItem) -> CoreResult<Option<CardItem>> {
    if !matches!(item.action.as_str(), "todo.create" | "todo.update")
        || item.args.get("kind").is_some()
        || item.before.get("guard").is_some()
    {
        return Ok(None);
    }
    let mut row = item.clone();
    for data in [&mut row.args, &mut row.before] {
        if let Some(old) = data
            .as_object_mut()
            .and_then(|m| m.remove("remind_minutes"))
        {
            data["reminders"] = if old.is_array() {
                old
            } else {
                json!(decode::<Option<i64>>(&old)?.into_iter().collect::<Vec<_>>())
            };
        }
        for key in ["schedule", "effective"] {
            if let Some(value) = data.get_mut(key) {
                let s = parse_time(value)?;
                let kind = kind::infer_kind(&s, false);
                *value = json!(kind::effective_schedule(kind, &s));
            }
        }
    }
    // 旧卡片没有展示的提醒不能在确认时自动添加。
    if row.action == "todo.create" && row.args.get("reminders").is_none() {
        row.args["reminders"] = json!([]);
    }
    Ok(Some(row))
}

pub(super) fn guard(c: &Connection, v: &TodoView) -> CoreResult<Value> {
    let t = &v.todo;
    let clocks = sync_repo::field_clocks(
        c,
        &t.id,
        &[
            "kind",
            "schedule",
            "color",
            "reminders",
            "remind_minutes",
            "remind_alarm",
        ],
    )?;
    Ok(
        json!({"kind":t.kind,"schedule":t.schedule,"effective":v.effective,"color":t.color,"reminders":t.reminders,"remind_alarm":t.remind_alarm,"clocks":clocks}),
    )
}
pub(super) fn recheck(c: &Connection, row: &CardItem, v: &TodoView) -> CoreResult<()> {
    if let Some(old) = row.before.get("guard") {
        if *old != guard(c, v)? {
            return Err(stale("类型、时间、颜色或提醒已变化"));
        }
    }
    Ok(())
}

pub(in crate::actions) fn create_schedule(a: &mut Value, panel: bool) -> CoreResult<Schedule> {
    let mut s = parse_time(&a["schedule"])?;
    let parent = a.get("parent").is_some();
    let children = a.get("children").is_some();
    let explicit = a.get("kind").map(decode::<TodoKind>).transpose()?;
    let inferred = kind::infer_kind(&s, false);
    let kind = if explicit.is_none() && (parent || children) && inferred == TodoKind::Event {
        schedule::validate(&s, false)?;
        s = kind::effective_schedule(TodoKind::Todo, &s);
        TodoKind::Todo
    } else {
        explicit.unwrap_or(inferred)
    };
    if kind == TodoKind::Event && (parent || children) {
        return Err(invalid("日程不能有子任务，也不能作为子任务"));
    }
    if !panel || s != Schedule::default() {
        s = kind::validate_schedule(kind, s, parent, children)?;
    }
    if let Some(color) = a["color"].as_str() {
        kind::normalize_color(kind, color)?;
    } else if kind == TodoKind::Event && !panel {
        a["color"] = json!(kind::DEFAULT_EVENT_COLOR);
    }
    a["kind"] = json!(kind);
    if !panel && a.get("reminders").is_none() {
        let reminders = kind::create_reminders(&s, a["remind_alarm"] == true, None)?;
        if !reminders.is_empty() {
            a["reminders"] = json!(reminders);
        }
    }
    Ok(s)
}

pub(super) fn kind_field(kind: TodoKind) -> CardField {
    field("kind", "类型", "choice", json!(kind), kind_name(kind))
}

pub(super) fn update_schedule(
    c: &Connection,
    row: &mut CardItem,
    args: &Value,
    v: &TodoView,
) -> CoreResult<(RepeatSpec, Schedule)> {
    let t = &v.todo;
    let kind = args.get("kind").map(decode).transpose()?.unwrap_or(t.kind);
    let converting = kind != t.kind;
    let child = t.parent_id.is_some();
    let children = !v.children.is_empty();
    let s = match args.get("schedule") {
        Some(value) => kind::validate_schedule(kind, parse_time(value)?, child, children)?,
        None if converting => kind::convert_schedule(kind, &t.schedule, child, children)?,
        None => t.schedule.clone(),
    };
    let input = repeat_input(args)?;
    let (next, s) = if converting || args.get("schedule").is_some() || input.edits_repeat() {
        repeat::normalize(input.repeat_spec(&t.repeat_spec())?, s, child)?
    } else {
        (t.repeat_spec(), s)
    };
    if converting {
        row.fields
            .push(changed(kind_field(kind), json!(t.kind), kind_name(t.kind)));
        row.args["kind"] = json!(kind);
        row.before["kind"] = json!(t.kind);
    }
    if converting || s != t.schedule {
        check_move(c, v, &s)?;
        let mut f = time_field(&s);
        if converting {
            f.label = "时间".into();
        }
        row.fields
            .push(changed(f, json!(t.schedule), &time_text(&t.schedule)));
        row.args["schedule"] = json!(s);
    }
    let mut color = args["color"]
        .as_str()
        .map(|s| kind::normalize_color(kind, s))
        .transpose()?;
    if converting && kind == TodoKind::Event && color.is_none() {
        // 待办视图会隐藏以前保存的日程颜色。
        color = Some(
            todo_repo::get(c, &t.id)?
                .and_then(|r| r.0.color)
                .unwrap_or_else(|| kind::DEFAULT_EVENT_COLOR.into()),
        );
    }
    if let Some(color) = color.filter(|value| Some(value) != t.color.as_ref()) {
        let mut f = display("color", &json!(color), false)?;
        if let Some(old) = &t.color {
            let before = display("color", &json!(old), false)?;
            f = changed(f, before.value, &before.text);
            row.before["color"] = json!(old);
        }
        row.args["color"] = json!(color);
        row.fields.push(f);
    }
    Ok((next, s))
}
