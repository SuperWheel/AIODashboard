use super::*;
use chrono::NaiveDate;
use dashboard_domain::TodoUndo;
use dashboard_storage::sync_repo;

pub(super) struct Series {
    root: TodoRow,
    rule: Rule,
    now: LocalNow,
}

fn record(
    tx: &Connection,
    row: &TodoRow,
    rule: Rule,
    day: NaiveDate,
) -> CoreResult<Option<TodoOccurrence>> {
    if let Some(v) = occurrence_repo::get(tx, &row.id, &day.to_string())?.filter(valid_record) {
        return Ok(Some(v));
    }
    Ok(repeat::legacy(row, rule)?
        .filter(|(d, _)| *d == day)
        .map(|(_, v)| v))
}

impl Series {
    pub(super) fn of(tx: &Connection, row: &TodoRow) -> CoreResult<Option<Self>> {
        let root = parent_row(tx, row)?.unwrap_or_else(|| row.clone());
        Ok(Rule::of(&root).map(|rule| Self {
            root,
            rule,
            now: local_now(),
        }))
    }

    fn current(&self, tx: &Connection) -> CoreResult<NaiveDate> {
        let today = parse_day(&self.now.day)?;
        let current = if effective_kind(tx, &self.root)? == TodoKind::Event {
            self.rule
                .event_current(&self.root.schedule, &self.now, today)?
        } else {
            self.rule.current(today, |d| {
                Ok(record(tx, &self.root, self.rule, d)?.is_some())
            })?
        };
        current.ok_or_else(|| CoreError::Validation("重复日期超出范围".into()))
    }

    fn selected(&self, tx: &Connection, key: Option<&str>) -> CoreResult<NaiveDate> {
        if let Some(key) = key {
            validate_day(key)?;
            let d = parse_day(key)?;
            if !self.rule.contains(d) {
                return Err(invalid_day());
            }
            Ok(d)
        } else {
            self.current(tx)
        }
    }

    fn at(&self, row: &TodoRow, day: NaiveDate) -> CoreResult<Schedule> {
        repeat::at(&row.schedule, self.rule.start, day)
    }

    pub(super) fn anchor(&self, tx: &Connection, s: &Schedule) -> CoreResult<Schedule> {
        repeat::at(s, self.current(tx)?, self.rule.start)
    }

    fn project(&self, tx: &Connection, day: NaiveDate) -> CoreResult<TodoView> {
        let family = Family {
            root: self.root.clone(),
            children: children_of(tx, &self.root)?,
        };
        let mut records = Records::new();
        for t in family.rows() {
            if let Some(v) = record(tx, t, self.rule, day)? {
                records.entry(t.id.clone()).or_default().insert(day, v);
            }
        }
        let node = family
            .expand(Window::Current, Some(day), [day].into(), &records)?
            .pop()
            .ok_or_else(invalid_day)?;
        todo_view::project(&node, &self.now)
    }
}

pub(crate) fn check_due(tx: &Connection, view: &TodoView) -> CoreResult<()> {
    due_for_card(tx, view).map(|_| ())
}

pub(crate) fn complete_once(
    tx: &Connection,
    view: &TodoView,
    day: &str,
    author: Author<'_>,
) -> CoreResult<Todo> {
    let (row, series) = due_for_card(tx, view)?;
    Ok(set_done(tx, &row, series, true, Some(day), author)?.todo)
}

fn due_for_card(tx: &Connection, view: &TodoView) -> CoreResult<(TodoRow, Series)> {
    let row = visible(tx, &view.todo.id)?;
    check_completion(effective_kind(tx, &row)?)?;
    let series = Series::of(tx, &row)?.ok_or_else(invalid_day)?;
    let today = parse_day(&series.now.day)?;
    let due = series.rule.due(today);
    if view
        .occurrence
        .as_ref()
        .is_some_and(|o| o.day == due.to_string())
        && view.todo.status == TodoStatus::Open
    {
        return Ok((row, series));
    }
    let next = series.rule.current(today, |d| {
        Ok(record(tx, &series.root, series.rule, d)?.is_some()
            || row.id != series.root.id && record(tx, &row, series.rule, d)?.is_some())
    })?;
    let reason = match next {
        Some(next) => format!("{due} 这次已完成，下一次是 {next}"),
        None => format!("{due} 这次已完成"),
    };
    Err(CoreError::Validation(reason))
}

fn invalid_day() -> CoreError {
    CoreError::Validation("这一天没有对应的重复待办".into())
}

pub(super) fn present(tx: &Connection, row: TodoRow) -> CoreResult<Todo> {
    let kind = effective_kind(tx, &row)?;
    let mut todo = if let Some(series) = Series::of(tx, &row)? {
        let day = series.current(tx)?;
        let v = if kind == TodoKind::Event {
            None
        } else {
            record(tx, &row, series.rule, day)?
        };
        let mut t = repeat::occurrence_todo(&row, Some(series.rule), day, v.as_ref())?;
        if series.root.id == row.id {
            t.set_repeat(series.rule.spec());
        }
        t
    } else {
        let mut t = row.0;
        t.set_repeat(TodoRepeat::None.into());
        t
    };
    todo.kind = kind;
    display_tag(tx, kind::effective(todo, false))
}

fn put(patch: &mut Value, day: NaiveDate, v: Option<&TodoOccurrence>) {
    patch[format!("occurrence:{day}")] = json!(v);
}

fn clear(
    tx: &Connection,
    row: &TodoRow,
    rule: Rule,
    day: NaiveDate,
    actor: Author<'_>,
) -> CoreResult<()> {
    let mut patch = json!({});
    put(&mut patch, day, None);
    if repeat::legacy(row, rule)?.is_some_and(|(d, _)| d == day) {
        patch["completion"] = completion(None)["completion"].take();
    }
    change(tx, &row.id, patch, actor, "todo.reopen")?;
    Ok(())
}

fn finish(
    tx: &Connection,
    v: &TodoView,
    day: NaiveDate,
    at: DateTime<Utc>,
    today: &str,
    actor: Author<'_>,
) -> CoreResult<()> {
    let mut patch = json!({});
    put(
        &mut patch,
        day,
        Some(&TodoOccurrence {
            completed_at: at,
            completed_day: today.into(),
            schedule: v.effective.clone(),
        }),
    );
    change(tx, &v.todo.id, patch, actor, "todo.done")?;
    Ok(())
}

pub(super) fn set_done(
    tx: &Connection,
    row: &TodoRow,
    series: Series,
    done: bool,
    key: Option<&str>,
    actor: Author<'_>,
) -> CoreResult<TodoSetDone> {
    let today = &series.now.day;
    let day = if let Some(d) = key {
        validate_day(d)?;
        parse_day(d)?
    } else {
        series.rule.due(parse_day(today)?)
    };
    let old = record(tx, row, series.rule, day)?;
    if old.is_none() && !series.rule.contains(day) {
        return Err(invalid_day());
    }
    let parent = series.root.id == row.id;
    let view = series.project(tx, day)?;
    let selected = if parent {
        &view
    } else {
        view.children
            .iter()
            .find(|v| v.todo.id == row.id)
            .ok_or_else(invalid_day)?
    };
    let mut result = selected.todo.clone();
    if done != old.is_some() {
        if done {
            let at = Utc::now();
            for child in selected
                .children
                .iter()
                .filter(|c| c.todo.status == TodoStatus::Open)
            {
                finish(tx, child, day, at, today, actor.clone())?;
            }
            finish(tx, selected, day, at, today, actor)?;
            result.status = TodoStatus::Done;
            result.completed_day = Some(today.clone());
            result.completed_at = Some(at);
            result.schedule = selected.effective.clone();
        } else {
            if parent {
                for child in children_of(tx, row)? {
                    if record(tx, &child, series.rule, day)?
                        .is_some_and(|v| Some(v.completed_at) == result.completed_at)
                    {
                        clear(tx, &child, series.rule, day, actor.clone())?;
                    }
                }
            } else if view.todo.status == TodoStatus::Done {
                clear(tx, &series.root, series.rule, day, actor.clone())?;
            }
            clear(tx, row, series.rule, day, actor)?;
            result.status = TodoStatus::Open;
            result.completed_day = None;
            result.completed_at = None;
            if series.rule.contains(day) {
                result.schedule = kind::effective_schedule(TodoKind::Todo, &series.at(row, day)?);
            }
        }
        result.updated_at = lookup(tx, &row.id)?.updated_at;
    }
    let root = lookup(tx, &series.root.id)?;
    let next = series.rule.current(parse_day(today)?, |d| {
        Ok(record(tx, &root, series.rule, d)?.is_some())
    })?;
    Ok(TodoSetDone {
        todo: display_tag(tx, result)?,
        occurrence_day: Some(day.to_string()),
        next_day: next.map(|d| d.to_string()),
    })
}

fn from_completion(row: &Todo, schedule: Schedule) -> Option<TodoOccurrence> {
    Some(TodoOccurrence {
        completed_at: row.completed_at?,
        completed_day: row.completed_day.clone()?,
        schedule,
    })
}

fn transfer(patch: &mut Value, old: Option<NaiveDate>, new: Option<NaiveDate>, v: &TodoOccurrence) {
    if let Some(day) = old {
        if Some(day) != new {
            put(patch, day, None);
        }
    } else {
        patch["completion"] = completion(None)["completion"].take();
    }
    if let Some(day) = new {
        put(patch, day, Some(v));
    } else {
        patch["completion"] =
            completion(Some((v.completed_at, &v.completed_day)))["completion"].take();
    }
}

pub(super) fn reparent(
    tx: &Connection,
    t: &TodoRow,
    parent: Option<&TodoRow>,
    patch: &mut Value,
) -> CoreResult<()> {
    let prev = Series::of(tx, t)?;
    let next = parent.map(|p| Series::of(tx, p)).transpose()?.flatten();
    if prev.is_none() && next.is_none() {
        return Ok(());
    }
    let old = prev.as_ref().map(|r| r.current(tx)).transpose()?;
    let new = next.as_ref().map(|r| r.current(tx)).transpose()?;
    let shown = write_view(tx, &t.id)?;
    let s = if let Some(r) = next {
        r.anchor(tx, &shown.todo.schedule)?
    } else if let (Some(r), Some(day)) = (&prev, old) {
        schedule::promoted(
            &shown.todo.schedule,
            &kind::effective_schedule(TodoKind::Todo, &r.at(&r.root, day)?),
        )
    } else {
        shown.todo.schedule.clone()
    };
    patch["schedule"] = json!(s);
    if let Some(r) = &prev {
        preserve_legacy(tx, t, r.rule, patch)?;
    }
    if let Some(v) = from_completion(&shown.todo, shown.effective) {
        transfer(patch, old, new, &v);
    }
    Ok(())
}

// 原有 completion 必须在改规则之前按旧起点定位，免得历史跟着新规则移动。
fn preserve_legacy(
    tx: &Connection,
    row: &TodoRow,
    rule: Rule,
    patch: &mut Value,
) -> CoreResult<()> {
    if let Some((d, v)) = repeat::legacy(row, rule)? {
        if occurrence_repo::get(tx, &row.id, &d.to_string())?.is_none() {
            put(patch, d, Some(&v));
        }
        patch["completion"] = completion(None)["completion"].take();
    }
    Ok(())
}

// 只保存这次实际改写的字段。起点、规则和父子关系共同决定能否安全回退。
fn guard_clocks(
    tx: &Connection,
    id: &str,
    patch: &Value,
) -> CoreResult<BTreeMap<String, dashboard_domain::Hlc>> {
    let mut keys = vec!["schedule", "repeat", "parent_id", "completion", "deleted"];
    if let Some(fields) = patch.as_object() {
        keys.extend(
            fields
                .keys()
                .filter(|k| {
                    k.starts_with("occurrence:")
                        || matches!(k.as_str(), "remind_alarm" | "reminders" | "kind" | "color")
                })
                .map(String::as_str),
        );
    }
    Ok(sync_repo::field_clocks(tx, id, &keys)?)
}

fn save_change(
    tx: &Connection,
    row: &TodoRow,
    patch: Value,
    actor: Author<'_>,
    action: &str,
    undo: &mut Vec<TodoUndo>,
) -> CoreResult<TodoRow> {
    let before = undo_fields(tx, row, &patch, &actor)?;
    let next = if patch == json!({}) {
        row.clone()
    } else {
        change(tx, &row.id, patch, actor.clone(), action)?
    };
    if actor.draft_id.is_some() {
        undo.push(TodoUndo {
            id: row.id.clone(),
            clocks: guard_clocks(tx, &row.id, &before)?,
            before,
        });
    }
    Ok(next)
}

fn undo_fields(
    tx: &Connection,
    row: &TodoRow,
    patch: &Value,
    actor: &Author<'_>,
) -> CoreResult<Value> {
    let mut before = json!({});
    if actor.draft_id.is_some() {
        if let Some(fields) = patch.as_object() {
            for key in fields.keys() {
                before[key] = match key.as_str() {
                    "kind" => json!(row.kind),
                    "color" if patch.get("kind").is_some() && patch["kind"] != json!(row.kind) => {
                        json!(row.color)
                    }
                    "schedule" => json!(row.schedule),
                    "remind_alarm" => json!(row.remind_alarm),
                    // 闹钟依赖提醒，两者一起变时才一起恢复。
                    "reminders" if patch.get("remind_alarm").is_some() => json!(row.reminders),
                    "repeat" => row.repeat_spec().sync_value(),
                    "completion" => completion(row.completed_at.zip(row.completed_day.as_deref()))
                        ["completion"]
                        .take(),
                    _ => {
                        let Some(day) = key.strip_prefix("occurrence:") else {
                            continue;
                        };
                        json!(occurrence_repo::get(tx, &row.id, day)?)
                    }
                };
            }
        }
    }
    Ok(before)
}

// 非重复待办也可能因清空日期或提醒而联动关掉闹钟。撤销需要同时恢复依赖字段。
fn save_plain(
    tx: &Connection,
    row: TodoRow,
    patch: Value,
    actor: Author<'_>,
    action: &str,
) -> CoreResult<(Todo, Vec<TodoUndo>)> {
    let mut undo = vec![];
    if actor.draft_id.is_some() && patch.get("remind_alarm").is_some() {
        let before = undo_fields(tx, &row, &patch, &actor)?;
        let next = save_fields(tx, row, patch, actor, action)?;
        undo.push(TodoUndo {
            id: next.id.clone(),
            clocks: guard_clocks(tx, &next.id, &before)?,
            before,
        });
        return Ok((next, undo));
    }
    Ok((save_fields(tx, row, patch, actor, action)?, undo))
}

pub(super) fn edit(
    tx: &Connection,
    row: TodoRow,
    input: &EditTodo,
    key: Option<&str>,
    mut patch: Value,
    actor: Author<'_>,
    action: &str,
) -> CoreResult<(Todo, Vec<TodoUndo>)> {
    let mut undo = vec![];
    let series = Series::of(tx, &row)?;
    if key.is_some() && series.is_none() {
        return Err(invalid_day());
    }
    let day = series.as_ref().map(|r| r.selected(tx, key)).transpose()?;
    let old_kind = effective_kind(tx, &row)?;
    let kind = input.kind.unwrap_or(old_kind);
    let converting = old_kind != kind;
    if let Some(color) = &input.color {
        let value = kind::normalize_color(kind, color)?;
        if row.color.as_ref() != Some(&value) {
            patch["color"] = json!(value);
        }
    } else if converting && kind == TodoKind::Event && row.color.is_none() {
        patch["color"] = json!(kind::DEFAULT_EVENT_COLOR);
    }
    if let Some(minutes) = &input.reminders {
        let value = kind::normalize_reminders(minutes.clone().unwrap_or_default())?;
        if value != row.reminders {
            patch["reminders"] = json!(value);
        }
    }
    let has_reminders = patch
        .get("reminders")
        .map_or(!row.reminders.is_empty(), |v| {
            v.as_array().is_some_and(|a| !a.is_empty())
        });
    let dated = match &input.schedule {
        Some(s) => s.as_ref().is_some_and(|s| schedule::dates(s).is_some()),
        None => schedule::dates(&row.schedule).is_some(),
    };
    let alarm = has_reminders && dated && input.remind_alarm.unwrap_or(row.remind_alarm);
    if alarm != row.remind_alarm {
        patch["remind_alarm"] = json!(alarm);
    }
    if input.schedule.is_none() && !input.edits_repeat() && !converting {
        return save_plain(tx, row, patch, actor, action);
    }
    let shown = match (&series, day) {
        (Some(r), Some(d)) => r.at(&row, d)?,
        _ => row.schedule.clone(),
    };
    let shown = kind::effective_schedule(old_kind, &shown);
    let child = row.parent_id.is_some();
    let has_children = kind == TodoKind::Event && !children_of(tx, &row)?.is_empty();
    let submitted = match &input.schedule {
        Some(s) => {
            kind::validate_schedule(kind, s.clone().unwrap_or_default(), child, has_children)?
        }
        None if converting => kind::convert_schedule(kind, &shown, child, has_children)?,
        None => shown.clone(),
    };
    // 合并后实际显示的周几可能包含起点，单改钟点不能把这天移走。
    let existing = match &series {
        Some(r) if !child => r.rule.spec(),
        _ => row.repeat_spec(),
    };
    let (spec, submitted) = repeat::normalize(input.repeat_spec(&existing)?, submitted, child)?;
    let unchanged = spec == existing;
    // 改日程日期（包括跨天的结束日）或规则时，从所选这一次重新起算。
    let restart_event = kind == TodoKind::Event
        && (converting || schedule::dates(&shown) != schedule::dates(&submitted) || !unchanged);
    let anchor = match (&series, day) {
        _ if restart_event || converting => submitted.clone(),
        (Some(r), Some(d)) if child => repeat::at(&submitted, d, r.rule.start)?,
        (Some(r), Some(d)) => r.rule.origin(d, &submitted, spec.clone())?,
        _ => submitted.clone(),
    };
    let new = Rule::new(spec.clone(), &anchor, child)?;
    if converting || anchor != row.schedule || restart_event {
        patch["kind"] = json!(kind);
        patch["schedule"] = json!(anchor);
    }
    if !unchanged {
        patch["repeat"] = spec.sync_value();
    }
    // 助手换类型即使不重复也要记录原始起点，与类型及本次写入的颜色一起恢复。
    if series.is_none() && new.is_none() && !(converting && actor.draft_id.is_some()) {
        return save_plain(tx, row, patch, actor, action);
    }
    // 日程与换类型都保留原完成记录，不把旧打勾搬到别的日期。
    if converting || kind == TodoKind::Event {
        if restart_event && !converting {
            patch["repeat"] = spec.sync_value();
        }
        let next = save_change(tx, &row, patch, actor, action, &mut undo)?;
        return Ok((present(tx, next)?, undo));
    }
    let start = new.map(|r| r.start);
    if child
        || (schedule::dates(&submitted).map(|p| p.0) == schedule::dates(&shown).map(|p| p.0)
            && unchanged)
    {
        let next = save_change(tx, &row, patch, actor, action, &mut undo)?;
        check_limit(tx, &next)?;
        return Ok((present(tx, next)?, undo));
    }
    let target = schedule::dates(&submitted)
        .map(|(d, _)| parse_day(d))
        .transpose()?;
    if let Some(d) = target {
        let done = match &series {
            Some(r) => record(tx, &row, r.rule, d)?,
            None => occurrence_repo::get(tx, &row.id, &d.to_string())?,
        };
        if done.is_some() {
            return Err(CoreError::Validation("那天已经完成过".into()));
        }
    }
    patch["kind"] = json!(kind);
    patch["schedule"] = json!(anchor);
    patch["repeat"] = spec.sync_value();
    let before = current_view(tx, &row.id)?;
    if let Some(r) = &series {
        preserve_legacy(tx, &row, r.rule, &mut patch)?;
    } else if let Some(v) = from_completion(&row, before.effective) {
        transfer(&mut patch, None, start, &v);
    }
    let delta = match (day, target) {
        (Some(d), Some(x)) => (x - d).num_days(),
        _ => schedule::shift_days(&shown, &submitted)?,
    };
    for child in children_of(tx, &row)? {
        let mut change_set = json!({});
        let visible = match (&series, day) {
            (Some(r), Some(d)) => r.at(&child, d)?,
            _ => child.schedule.clone(),
        };
        let next = schedule::shifted(&kind::effective_schedule(TodoKind::Todo, &visible), delta)?;
        if next != child.schedule {
            schedule::validate(&next, true)?;
            change_set["schedule"] = json!(next);
            change_set["kind"] = json!(TodoKind::Todo);
        }
        let finished = if let (Some(r), Some(d)) = (&series, day) {
            preserve_legacy(tx, &child, r.rule, &mut change_set)?;
            record(tx, &child, r.rule, d)?
        } else {
            before
                .children
                .iter()
                .find(|v| v.todo.id == child.id)
                .and_then(|v| from_completion(&child, v.effective.clone()))
        };
        if let Some(mut v) = finished {
            if day != start {
                if let (Some(a), Some(b)) = (day, start) {
                    v.schedule = repeat::at(&v.schedule, a, b)?;
                }
                transfer(&mut change_set, day, start, &v);
            }
        }
        save_change(
            tx,
            &child,
            change_set,
            actor.clone(),
            "todo.move",
            &mut undo,
        )?;
    }
    let updated = save_change(tx, &row, patch, actor, action, &mut undo)?;
    Ok((present(tx, updated)?, undo))
}

pub(crate) fn restore_edit(
    tx: &Connection,
    changes: &[TodoUndo],
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let Some((root, children)) = changes.split_last() else {
        return Ok(None);
    };
    for item in changes {
        if guard_clocks(tx, &item.id, &item.before)? != item.clocks {
            return Ok(Some(
                "类型、时间、颜色、重复规则或关联的完成记录已被修改".into(),
            ));
        }
    }
    let row = visible(tx, &root.id)?;
    if root.before["kind"] == "event" && !children_of(tx, &row)?.is_empty() {
        return Ok(Some("已有子任务，不能恢复为日程".into()));
    }
    if root.before.get("repeat").is_some() {
        if children_of(tx, &row)?.len() != children.len() {
            return Ok(Some("子任务已变化".into()));
        }
    } else if let Some(s) = root.before.get("schedule") {
        let original = crate::sync_merge::decode_schedule(s)?;
        if let Some(parent) = parent_row(tx, &row)? {
            if schedule::check_child(&original, &parent.schedule).is_err() {
                return Ok(Some("父任务已改期，不能恢复原来的时间".into()));
            }
        } else if children_of(tx, &row)?
            .iter()
            .any(|child| schedule::check_child(&child.schedule, &original).is_err())
        {
            return Ok(Some("子任务已改期，不能恢复原来的时间".into()));
        }
    }
    for item in changes {
        if item.before != json!({}) {
            change(
                tx,
                &item.id,
                item.before.clone(),
                author.clone(),
                "todo.edit",
            )?;
        }
    }
    Ok(None)
}

pub(crate) fn undo_occurrence(
    tx: &Connection,
    id: &str,
    day: &str,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let row = visible(tx, id)?;
    let Some(series) = Series::of(tx, &row)? else {
        return Ok(Some("重复规则已变化".into()));
    };
    let day = parse_day(day)?;
    if row.id != series.root.id && record(tx, &series.root, series.rule, day)?.is_some() {
        return Ok(Some("父任务这次已完成，不能单独重开子任务".into()));
    }
    if repeat::legacy(&row, series.rule)?.is_some_and(|(d, _)| d == day) {
        return Ok(Some("完成状态已被修改".into()));
    }
    let mut patch = json!({});
    put(&mut patch, day, None);
    change(tx, id, patch, author, "todo.reopen")?;
    Ok(None)
}

// 取消完成会连带同一批完成的子任务，或重开父任务。保留原记录和时刻，
// 重开后只允许撤销这一批未被再次修改的完成状态。
pub(crate) fn reopen_before(tx: &Connection, id: &str, key: Option<&str>) -> CoreResult<Value> {
    let t = visible(tx, id)?;
    check_completion(effective_kind(tx, &t)?)?;
    let series = Series::of(tx, &t)?;
    let date = match (&series, key) {
        (Some(_), None) => {
            return Err(CoreError::Validation(
                "重复待办请从 stats.completed 查出计划日期并填写 day，指明取消完成哪一次".into(),
            ))
        }
        (None, Some(_)) => return Err(CoreError::Validation("普通待办请省略 day".into())),
        (_, key) => key.map(parse_day).transpose()?,
    };
    let state = |row: &TodoRow| -> CoreResult<Option<(DateTime<Utc>, Value)>> {
        if let (Some(s), Some(day)) = (&series, date) {
            return Ok(record(tx, row, s.rule, day)?.map(|v| {
                let mut patch = json!({});
                put(&mut patch, day, Some(&v));
                (v.completed_at, patch)
            }));
        }
        Ok(row
            .completed_at
            .zip(row.completed_day.as_deref())
            .map(|(at, d)| (at, completion(Some((at, d))))))
    };
    let (at, patch) = state(&t)?
        .ok_or_else(|| CoreError::Validation("这次待办尚未完成，请先查 stats.completed".into()))?;
    let mut fields = json!({});
    fields[id] = patch;
    if let Some(p) = parent_row(tx, &t)? {
        if let Some((_, patch)) = state(&p)? {
            fields[&p.id] = patch;
        }
    } else {
        for child in children_of(tx, &t)? {
            if let Some((_, patch)) = state(&child)?.filter(|(time, _)| *time == at) {
                fields[&child.id] = patch;
            }
        }
    }
    Ok(fields)
}

pub(crate) fn reopen_undo(tx: &Connection, states: &Value) -> CoreResult<Vec<TodoUndo>> {
    let mut rows = vec![];
    if let Some(states) = states.as_object() {
        for (id, before) in states {
            rows.push(TodoUndo {
                id: id.clone(),
                before: before.clone(),
                clocks: guard_clocks(tx, id, before)?,
            });
        }
    }
    Ok(rows)
}
