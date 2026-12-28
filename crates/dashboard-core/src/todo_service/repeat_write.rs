use super::*;
use crate::todo_view::OccurrenceState;
use chrono::NaiveDate;

pub(super) struct Series {
    root: TodoRow,
    rule: Rule,
    today: String,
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
            today: local_today(),
        }))
    }

    fn current(&self, tx: &Connection) -> CoreResult<NaiveDate> {
        self.rule
            .current(parse_day(&self.today)?, |d| {
                Ok(record(tx, &self.root, self.rule, d)?.is_some())
            })?
            .ok_or_else(|| CoreError::Validation("重复日期超出范围".into()))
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
        todo_view::project(&node, &self.today)
    }
}

fn invalid_day() -> CoreError {
    CoreError::Validation("这一天没有对应的重复待办".into())
}

pub(super) fn present(tx: &Connection, row: TodoRow) -> CoreResult<Todo> {
    let todo = if let Some(series) = Series::of(tx, &row)? {
        let day = series.current(tx)?;
        let v = record(tx, &row, series.rule, day)?;
        let mut t = repeat::instance(
            &row,
            Some(series.rule),
            day,
            OccurrenceState::Current,
            v.as_ref(),
        )?
        .todo;
        if series.root.id == row.id {
            t.repeat = row.repeat;
        }
        t
    } else {
        let mut t = row.0;
        t.repeat = TodoRepeat::None;
        t
    };
    display_tag(tx, todo)
}

fn put(patch: &mut Value, day: NaiveDate, v: Option<&TodoOccurrence>) {
    patch[format!("occurrence:{day}")] = json!(v);
}

fn clear(
    tx: &Connection,
    row: &TodoRow,
    rule: Rule,
    day: NaiveDate,
    actor: Actor,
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
    actor: Actor,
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
    actor: Actor,
) -> CoreResult<TodoSetDone> {
    let today = &series.today;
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
                result.schedule = series.at(row, day)?;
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
    let shown = current_view(tx, &t.id)?;
    let s = if let Some(r) = next {
        r.anchor(tx, &shown.todo.schedule)?
    } else if let (Some(r), Some(day)) = (&prev, old) {
        schedule::promoted(&shown.todo.schedule, &r.at(&r.root, day)?)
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

pub(super) fn edit(
    tx: &Connection,
    row: TodoRow,
    input: &EditTodo,
    key: Option<&str>,
    mut patch: Value,
    actor: Actor,
    action: &str,
) -> CoreResult<Todo> {
    let series = Series::of(tx, &row)?;
    if key.is_some() && series.is_none() {
        return Err(invalid_day());
    }
    let day = series.as_ref().map(|r| r.selected(tx, key)).transpose()?;
    let repeat = input.repeat.unwrap_or(row.repeat);
    if input.repeat.is_some() && repeat != TodoRepeat::None && row.parent_id.is_some() {
        return Err(CoreError::Validation("子任务不能设置重复".into()));
    }
    if input.schedule.is_none() && input.repeat.is_none() {
        return save_fields(tx, row, patch, actor.into(), action);
    }
    let shown = match (&series, day) {
        (Some(r), Some(d)) => r.at(&row, d)?,
        _ => row.schedule.clone(),
    };
    let submitted = input
        .schedule
        .clone()
        .map(Option::unwrap_or_default)
        .unwrap_or_else(|| shown.clone());
    let child = row.parent_id.is_some();
    schedule::validate(&submitted, child)?;
    let anchor = match (&series, day) {
        (Some(r), Some(d)) if child => repeat::at(&submitted, d, r.rule.start)?,
        (Some(r), Some(d)) => r.rule.origin(d, &submitted, repeat)?,
        _ => submitted.clone(),
    };
    let new = Rule::new(repeat, &anchor, child)?;
    if anchor != row.schedule {
        patch["schedule"] = json!(anchor);
    }
    if repeat != row.repeat {
        patch["repeat"] = json!(repeat);
    }
    if child || (series.is_none() && new.is_none()) {
        return save_fields(tx, row, patch, actor.into(), action);
    }
    let start = new.map(|r| r.start);
    if schedule::dates(&submitted).map(|p| p.0) == schedule::dates(&shown).map(|p| p.0)
        && repeat == row.repeat
    {
        return save_fields(tx, row, patch, actor.into(), action);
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
    patch["schedule"] = json!(anchor);
    patch["repeat"] = json!(repeat);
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
        let next = schedule::shifted(&visible, delta)?;
        if next != child.schedule {
            schedule::validate(&next, true)?;
            change_set["schedule"] = json!(next);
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
        if change_set != json!({}) {
            change(tx, &child.id, change_set, actor.clone(), "todo.move")?;
        }
    }
    let updated = change(tx, &row.id, patch, actor, action)?;
    present(tx, updated)
}
