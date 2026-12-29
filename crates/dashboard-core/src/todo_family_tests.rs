//! 时间、一级子任务与热力图（变更包 010 切片 1B）。
use super::*;
use crate::{context_service::local_today, logical_day::add_days, sync_merge::*, todo_service::*};
use crate::{todo_view, CoreError};
use dashboard_domain::{DayPeriod, Hlc, Schedule, SyncOp, Todo, TodoStatus};
use dashboard_storage::{sync_repo, todo_repo};
use serde_json::{json, Value};
use std::collections::BTreeMap;

const CLI: Actor = Actor::Cli;

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}

fn at(s: &str) -> Option<Schedule> {
    Some(serde_json::from_value(json!({"start":{"time":s}})).unwrap())
}

fn before(s: &str) -> Option<Schedule> {
    Some(serde_json::from_value(json!({"end":{"time":s}})).unwrap())
}

fn period(p: DayPeriod) -> Option<Schedule> {
    Some(decode_schedule(&json!({"start":{"period":p}})).unwrap())
}

fn day(offset: i64) -> String {
    add_days(&local_today(), offset).unwrap()
}

fn on_day(on: Option<i64>, time: Option<Schedule>) -> Schedule {
    let mut s = time.unwrap_or_default();
    if let Some(n) = on {
        if let Some(end) = &mut s.end {
            end.day = Some(day(n));
        } else {
            s.start.get_or_insert_default().day = Some(day(n));
        }
    }
    s
}

fn update_clock(
    c: &Connection,
    id: &str,
    time: Option<Schedule>,
    actor: Actor,
) -> CoreResult<Todo> {
    let mut schedule = time.unwrap_or_default();
    let old = get_todo(c, id)?;
    if let Some((d, _)) = schedule::dates(&old.schedule) {
        if let Some(end) = &mut schedule.end {
            end.day = Some(d.into());
        } else {
            schedule.start.get_or_insert_default().day = Some(d.into());
        }
    }
    edit(
        c,
        id,
        &EditTodo {
            schedule: Some(Some(schedule)),
            ..Default::default()
        },
        None,
        actor,
    )
}

fn draft(title: &str, on: Option<i64>, time: Option<Schedule>) -> CreateTodoInput {
    CreateTodoInput {
        title: title.into(),
        schedule: on_day(on, time),
        ..Default::default()
    }
}

fn top(c: &Connection, title: &str, on: i64, time: Option<Schedule>) -> Todo {
    super::todo_service::create(c, &draft(title, Some(on), time), CLI).unwrap()
}

fn try_child(
    c: &Connection,
    parent: &Todo,
    title: &str,
    on: Option<i64>,
    time: Option<Schedule>,
) -> CoreResult<Todo> {
    let input = CreateTodoInput {
        parent_id: Some(parent.id.clone()),
        ..draft(title, on, time)
    };
    super::todo_service::create(c, &input, CLI)
}

fn child(c: &Connection, p: &Todo, title: &str, on: Option<i64>, time: Option<Schedule>) -> Todo {
    try_child(c, p, title, on, time).unwrap()
}

fn raw(c: &Connection, t: &Todo) -> Todo {
    todo_repo::get(c, &t.id).unwrap().unwrap().0
}

fn done(c: &Connection, t: &Todo) -> bool {
    raw(c, t).status == TodoStatus::Done
}

fn titles(rows: &[todo_view::TodoView]) -> Vec<&str> {
    rows.iter().map(|v| v.todo.title.as_str()).collect()
}

fn ops(c: &Connection) -> usize {
    sync_repo::list(c).unwrap().len()
}

fn is_validation<T>(r: CoreResult<T>) -> bool {
    matches!(r, Err(CoreError::Validation(_)))
}

fn is_missing<T>(r: CoreResult<T>) -> bool {
    matches!(r, Err(CoreError::NotFound(_)))
}

#[test]
fn time_normalizes_start_and_rejects_period_and_bad_values() {
    let c = db();
    let t = top(&c, "a", 0, None);
    for time in [at("00:00"), at("23:59"), before("15:00"), None] {
        assert_eq!(
            update_clock(&c, &t.id, time.clone(), CLI).unwrap().schedule,
            kind::effective_schedule(t.kind, &on_day(Some(0), time.clone()))
        );
        assert_eq!(
            raw(&c, &t).schedule,
            kind::effective_schedule(t.kind, &on_day(Some(0), time))
        );
    }
    let count = ops(&c);
    update_clock(&c, &t.id, None, CLI).unwrap();
    assert_eq!(ops(&c), count, "写同样的值不产生变更");
    assert!(is_validation(update_clock(
        &c,
        &t.id,
        period(DayPeriod::Morning),
        CLI
    )));
    for bad in ["24:00", "9:5", "12:60", "+1:00", "12:00:00", "", "十二"] {
        assert!(
            is_validation(update_clock(&c, &t.id, at(bad), CLI)),
            "{bad}"
        );
        assert!(super::todo_service::create(&c, &draft("x", None, before(bad)), CLI).is_err());
    }
    assert_eq!(ops(&c), count);
    update_clock(&c, &t.id, at("20:00"), CLI).unwrap();
    let moved = move_todo(&c, &t.id, Some(&day(-2)), CLI).unwrap();
    assert_eq!(moved.schedule, on_day(Some(-2), before("20:00")));
    let view = &day_agenda(&c, &local_today()).unwrap().carried[0];
    assert!(view.is_overdue && view.todo.schedule == on_day(Some(-2), before("20:00")));
}

#[test]
fn time_orders_only_until_manual_sort() {
    let c = db();
    let none = top(&c, "none", 0, None);
    for (title, time) in [
        ("evening", None),
        ("1630", at("16:30")),
        ("morning", None),
        ("before15", before("15:00")),
        ("0700", at("07:00")),
    ] {
        top(&c, title, 0, time);
    }
    let agenda = day_agenda(&c, &local_today()).unwrap();
    assert_eq!(
        titles(&agenda.planned),
        ["0700", "before15", "1630", "none", "evening", "morning"]
    );
    edit(
        &c,
        &none.id,
        &EditTodo {
            sort_order: Some(-1.),
            ..Default::default()
        },
        None,
        CLI,
    )
    .unwrap();
    let agenda = day_agenda(&c, &local_today()).unwrap();
    assert_eq!(titles(&agenda.planned)[..2], ["none", "0700"]);
}

#[test]
fn children_follow_or_precede_parent_but_never_later() {
    let c = db();
    let p = top(&c, "p", 5, at("15:00"));
    let follow = child(&c, &p, "follow", None, None);
    assert!(
        follow.schedule == Schedule::default()
            && show(&c, &follow.id).unwrap().view.effective == on_day(Some(5), before("15:00"))
    );
    assert_eq!(raw(&c, &follow).parent_id.as_deref(), Some(p.id.as_str()));
    child(&c, &p, "early", Some(3), at("20:00"));
    child(&c, &p, "early-no-time", Some(4), None);
    child(&c, &p, "same-day", Some(5), None);
    child(&c, &p, "limit", None, before("15:00"));
    let count = ops(&c);
    for (on, time) in [
        (Some(6), None),
        (Some(5), at("15:01")),
        (None, period(DayPeriod::Afternoon)),
    ] {
        assert!(is_validation(try_child(&c, &p, "late", on, time)));
    }
    assert_eq!(ops(&c), count, "被拒绝的写入整体回滚");
    assert!(is_validation(move_todo(&c, &follow.id, Some(&day(6)), CLI)));
    assert!(is_validation(update_clock(
        &c,
        &follow.id,
        at("16:00"),
        CLI
    )));
    assert!(raw(&c, &follow).schedule == Schedule::default());

    let view = show(&c, &p.id).unwrap().view;
    assert_eq!(
        titles(&view.children),
        ["early", "early-no-time", "follow", "same-day", "limit"]
    );
    for (v, (offset, time, source)) in view.children.iter().zip([
        (3, at("20:00"), "self"),
        (4, None, "self"),
        (5, at("15:00"), "parent"),
        (5, at("15:00"), "parent"),
        (5, before("15:00"), "parent"),
    ]) {
        assert_eq!(
            v.effective,
            kind::effective_schedule(v.todo.kind, &on_day(Some(offset), time))
        );
        assert_eq!(v.effective_from, source);
    }
    let single = show(&c, &follow.id).unwrap().view;
    assert_eq!(single.effective, on_day(Some(5), before("15:00")));
}

#[test]
fn parent_without_time_stays_date_only() {
    let c = db();
    let p = top(&c, "p", 5, None);
    child(&c, &p, "earlier-day", Some(4), at("23:00"));
    let view = show(&c, &p.id).unwrap().view;
    assert_eq!(
        (view.effective, view.effective_from),
        (Schedule::due_on(&day(5)), "self")
    );
    child(&c, &p, "a", None, at("10:00"));
    child(&c, &p, "b", Some(5), before("18:30"));
    assert!(is_validation(try_child(&c, &p, "late", Some(6), None)));
    let follow = child(&c, &p, "follow", None, None);
    let view = show(&c, &p.id).unwrap().view;
    assert_eq!(
        (view.effective.clone(), view.effective_from),
        (Schedule::due_on(&day(5)), "self")
    );
    // 没有自己时间的子任务只跟随父任务日期
    let listed = view.children.iter().find(|v| v.todo.id == follow.id);
    let single = show(&c, &follow.id).unwrap().view;
    for v in [listed.unwrap(), &single] {
        assert_eq!(
            (&v.effective, v.effective_from),
            (&Schedule::due_on(&day(5)), "parent")
        );
    }
    assert_eq!(titles(&view.children)[0], "earlier-day");
    assert_eq!(view.todo.schedule, Schedule::due_on(&day(5)));
    assert!(raw(&c, &p).schedule == Schedule::due_on(&day(5)));
}

#[test]
fn parent_must_exist_and_be_top_level() {
    let c = db();
    let p = top(&c, "p", 0, None);
    let k = child(&c, &p, "k", None, None);
    let other = top(&c, "other", 0, None);
    let gone = top(&c, "gone", 0, None);
    set_deleted(&c, &gone.id, true, CLI).unwrap();
    assert!(is_missing(try_child(&c, &gone, "x", None, None)));
    assert!(is_validation(try_child(&c, &k, "x", None, None)));
    assert!(is_missing(set_parent(&c, &other.id, Some("tdo_none"), CLI)));
    assert!(is_validation(set_parent(&c, &other.id, Some(&k.id), CLI)));
    assert!(is_validation(set_parent(
        &c,
        &other.id,
        Some(&other.id),
        CLI
    )));
    assert!(is_validation(set_parent(&c, &p.id, Some(&other.id), CLI)));
    let late = top(&c, "late", 1, None);
    assert!(is_validation(set_parent(&c, &late.id, Some(&p.id), CLI)));
    assert!(raw(&c, &late).parent_id.is_none());

    set_parent(&c, &other.id, Some(&p.id), CLI).unwrap();
    let agenda = day_agenda(&c, &local_today()).unwrap();
    assert_eq!(titles(&agenda.planned), ["p"]);
    assert_eq!(agenda.planned[0].child_total_count, 2);
    let count = ops(&c);
    set_parent(&c, &other.id, Some(&p.id), CLI).unwrap();
    assert_eq!(ops(&c), count);

    // 提成顶层：跟随日期的写成当时的日期
    move_todo(&c, &p.id, Some(&day(3)), CLI).unwrap();
    let promoted = set_parent(&c, &k.id, None, CLI).unwrap();
    assert!(promoted.parent_id.is_none() && promoted.schedule.end.is_some());
    assert_eq!(promoted.schedule, Schedule::due_on(&day(3)));
    set_parent(&c, &other.id, None, CLI).unwrap();
    set_parent(&c, &p.id, Some(&k.id), CLI).unwrap();
}

#[test]
fn moving_parent_shifts_own_days_only() {
    let c = db();
    let p = top(&c, "p", 5, None);
    let follow = child(&c, &p, "follow", None, None);
    let own = child(&c, &p, "own", Some(3), at("20:00"));
    let count = ops(&c);
    move_todo(&c, &p.id, Some(&day(2)), CLI).unwrap();
    assert_eq!(ops(&c), count + 2, "跟随的子任务不产生变更");
    assert_eq!(raw(&c, &own).schedule, on_day(Some(0), before("20:00")));
    assert_eq!(
        get_todo(&c, &follow.id).unwrap().parent_id,
        raw(&c, &follow).parent_id
    );
    assert_eq!(
        show(&c, &follow.id).unwrap().view.effective,
        Schedule::due_on(&day(2))
    );

    let back = move_todo(&c, &own.id, None, CLI).unwrap();
    assert!(
        back.schedule == before("20:00").unwrap()
            && show(&c, &own.id).unwrap().view.effective == on_day(Some(2), before("20:00"))
    );
    let count = ops(&c);
    move_todo(&c, &own.id, None, CLI).unwrap();
    assert_eq!(ops(&c), count);

    let again = move_todo(&c, &own.id, Some(&day(2)), CLI).unwrap();
    assert_eq!(again.schedule, on_day(Some(2), before("20:00")));
    assert_eq!(
        move_todo(&c, &p.id, None, CLI).unwrap().schedule,
        Schedule::default()
    );
}

#[test]
fn completing_parent_cascades_and_reopen_reverts_only_that_batch() {
    let c = db();
    let p = top(&c, "p", 0, None);
    let first = child(&c, &p, "first", None, None);
    let second = child(&c, &p, "second", None, None);
    set_done(&c, &first.id, true, None, CLI).unwrap();
    assert!(!done(&c, &p));
    let count = ops(&c);
    set_done(&c, &p.id, true, None, CLI).unwrap();
    assert_eq!(ops(&c), count + 2);
    assert!(done(&c, &p) && done(&c, &first) && done(&c, &second));
    assert_eq!(raw(&c, &second).completed_at, raw(&c, &p).completed_at);
    set_done(&c, &p.id, false, None, CLI).unwrap();
    assert!(!done(&c, &p) && done(&c, &first) && !done(&c, &second));
    set_done(&c, &second.id, true, None, CLI).unwrap();
    assert!(!done(&c, &p), "子任务全部完成不自动完成父任务");
    let logs = list_activity(&c, 100, None).unwrap();
    assert_eq!(logs.len(), ops(&c), "每条变更各有一条活动记录");
}

#[test]
fn open_child_reopens_done_parent() {
    let c = db();
    let p = top(&c, "p", 0, None);
    let k = child(&c, &p, "k", None, None);
    let gone = child(&c, &p, "gone", None, None);
    set_deleted(&c, &gone.id, true, CLI).unwrap();
    let other = top(&c, "other", 0, None);
    let finish = || set_done(&c, &p.id, true, None, CLI).unwrap();

    finish();
    set_done(&c, &k.id, false, None, CLI).unwrap();
    assert!(!done(&c, &p));
    finish();
    child(&c, &p, "new", None, None);
    assert!(!done(&c, &p) && done(&c, &k), "其余子任务不变");
    finish();
    set_parent(&c, &other.id, Some(&p.id), CLI).unwrap();
    assert!(!done(&c, &p));
    finish();
    set_deleted(&c, &gone.id, false, CLI).unwrap();
    assert!(!done(&c, &p));
    finish();
    edit(
        &c,
        &k.id,
        &EditTodo {
            title: Some("改名".into()),
            ..Default::default()
        },
        None,
        CLI,
    )
    .unwrap();
    assert!(done(&c, &p));
}

#[test]
fn deleting_parent_hides_children_until_restored() {
    let c = db();
    let p = top(&c, "p", 0, None);
    let k = child(&c, &p, "k", None, None);
    let single = child(&c, &p, "single", None, None);
    set_done(&c, &k.id, true, None, CLI).unwrap();
    set_deleted(&c, &single.id, true, CLI).unwrap();
    let link = attach_link(&c, &k.id, "https://example.com", None, CLI).unwrap();
    let count = ops(&c);
    set_deleted(&c, &p.id, true, CLI).unwrap();
    assert_eq!(ops(&c), count + 1);
    assert!(raw(&c, &k).deleted_at.is_none());
    assert_eq!(day_agenda(&c, &local_today()).unwrap().total_count, 0);
    assert_eq!(heatmap(&c, 20).unwrap().total_done, 0);
    assert!(list_range(&c, None, None).unwrap().is_empty());
    assert!(is_missing(show(&c, &k.id)));
    assert!(is_missing(set_done(&c, &k.id, false, None, CLI)));
    assert!(is_missing(set_deleted(&c, &k.id, true, CLI)));
    assert!(is_missing(detach(&c, &link.id, CLI)));
    assert!(is_missing(reorder_attachment(&c, &link.id, 1., CLI)));
    assert_eq!(ops(&c), count + 1);
    for id in [&k.id, &single.id] {
        let r = set_deleted(&c, id, false, CLI);
        assert!(matches!(r, Err(CoreError::Conflict(_))));
    }
    set_deleted(&c, &p.id, false, CLI).unwrap();
    assert_eq!(titles(&show(&c, &p.id).unwrap().view.children), ["k"]);
    assert_eq!(heatmap(&c, 20).unwrap().total_done, 1);
}

#[test]
fn batch_with_invalid_child_rolls_back() {
    let c = db();
    let p = top(&c, "p", 0, None);
    set_done(&c, &p.id, true, None, CLI).unwrap();
    let (count, logs) = (ops(&c), list_activity(&c, 100, None).unwrap().len());
    let kid = |on| CreateTodoInput {
        parent_id: Some(p.id.clone()),
        ..draft("k", on, None)
    };
    assert!(create_batch(&c, &[kid(None), kid(Some(1))], CLI).is_err());
    assert!(done(&c, &p), "连带的重开也一起回滚");
    assert_eq!(ops(&c), count);
    assert_eq!(list_activity(&c, 100, None).unwrap().len(), logs);
}

/// 设计稿总览：1 条顺延（子任务 3/4），6 条当日计划，其中 4 条完成。
#[test]
fn agenda_counts_match_design_example() {
    let c = db();
    let p = top(&c, "回复导师邮件", -2, None);
    attach_link(&c, &p.id, "https://example.com", None, CLI).unwrap();
    let removed = attach_link(&c, &p.id, "https://example.org", None, CLI).unwrap();
    detach(&c, &removed.id, CLI).unwrap();
    child(&c, &p, "发出邮件", None, None);
    for title in ["查空档", "写草稿", "附初稿"] {
        let k = child(&c, &p, title, None, None);
        set_done(&c, &k.id, true, None, CLI).unwrap();
    }
    // 新加的未完成子任务应排到最前
    let last = child(&c, &p, "临时", None, None);
    set_deleted(&c, &last.id, true, CLI).unwrap();
    top(&c, "财管", 0, at("20:00"));
    top(&c, "结论", 0, at("16:30"));
    for title in ["体检", "电话", "晨跑", "报销"] {
        let t = top(&c, title, 0, None);
        set_done(&c, &t.id, true, None, CLI).unwrap();
    }
    let a = day_agenda(&c, &local_today()).unwrap();
    assert_eq!((a.done_count, a.total_count), (4, 7));
    assert_eq!(titles(&a.planned)[..2], ["结论", "财管"]);
    let v = &a.carried[0];
    assert_eq!((v.child_done_count, v.child_total_count), (3, 4));
    assert_eq!((v.link_count, v.image_count, v.overdue_days), (1, 0, 2));
    assert_eq!(titles(&v.children)[0], "发出邮件");
    assert_eq!(
        v.children.iter().filter(|k| k.is_overdue).count(),
        1,
        "未完成子任务按跟随的时间判断"
    );
    let month = month_summary(&c, &local_today()[..7]).unwrap();
    let today = month.iter().find(|d| d.day == local_today()).unwrap();
    assert_eq!(
        (today.planned_count, today.done_count, today.carried_count),
        (6, 4, 1)
    );
    assert_eq!(list_range(&c, None, None).unwrap().len(), 7);
    assert_eq!(heatmap(&c, 1).unwrap().total_done, 7, "热力图含子任务");
}

#[test]
fn child_due_counts_parent_as_one_item() {
    let c = db();
    let p = top(&c, "p", 5, None);
    let due = child(&c, &p, "due", Some(0), None);
    let also = child(&c, &p, "also", Some(0), None);
    let agenda = |offset| day_agenda(&c, &day(offset)).unwrap();
    let counts = |offset| {
        let a = agenda(offset);
        (a.child_due.len(), a.done_count, a.total_count)
    };
    assert_eq!(titles(&agenda(0).child_due), ["p"]);
    assert_eq!(counts(0), (1, 0, 1), "两个子任务也只算一件");
    assert_eq!(counts(1), (0, 0, 0));
    set_done(&c, &also.id, true, None, CLI).unwrap();
    assert_eq!(counts(0), (1, 0, 1));
    set_done(&c, &due.id, true, None, CLI).unwrap();
    assert_eq!(counts(0), (1, 1, 1), "当天到期的都做完即算完成");
    assert!(!done(&c, &p));

    // 早就到期的：未完成时算在今天，补完后仍留在今天
    set_done(&c, &due.id, false, None, CLI).unwrap();
    set_deleted(&c, &also.id, true, CLI).unwrap();
    move_todo(&c, &due.id, Some(&day(-3)), CLI).unwrap();
    let late = &agenda(0).child_due[0].children[0];
    assert!(late.is_overdue && late.overdue_days == 3);
    assert_eq!((counts(0), counts(-3)), ((1, 0, 1), (1, 0, 1)));
    set_done(&c, &due.id, true, None, CLI).unwrap();
    assert_eq!(counts(0), (1, 1, 1));

    // 跟随父任务的、以后的子任务都不影响今天
    child(&c, &p, "follow", None, None);
    child(&c, &p, "tomorrow", Some(1), None);
    assert_eq!((counts(0), counts(1)), ((1, 1, 1), (1, 0, 1)));
    // 直接勾选父任务，已经算进当天的不会消失
    set_done(&c, &p.id, true, None, CLI).unwrap();
    assert_eq!((counts(0), counts(1)), ((1, 1, 1), (1, 1, 1)));
    set_done(&c, &p.id, false, None, CLI).unwrap();
    // 范围列表按父任务日期筛选；父任务当天只算一次
    assert!(list_range(&c, Some(&day(0)), Some(&day(2)))
        .unwrap()
        .is_empty());
    assert_eq!(counts(5), (0, 0, 1));
    assert_eq!(titles(&agenda(5).planned), ["p"]);
}

#[test]
fn heatmap_window_and_streak() {
    let map = |days: &[(&str, usize)]| -> BTreeMap<String, usize> {
        days.iter().map(|(d, n)| (d.to_string(), *n)).collect()
    };
    // 2026-01-03 是周六
    let today = "2026-01-03";
    let h = todo_view::heatmap(&map(&[]), 20, today).unwrap();
    assert_eq!((h.from.as_str(), h.to.as_str()), ("2025-08-18", today));
    assert_eq!(h.days.len(), 19 * 7 + 6);
    assert_eq!((h.total_done, h.streak_days), (0, 0));
    let h = todo_view::heatmap(
        &map(&[
            ("2025-12-28", 9),
            ("2025-12-30", 1),
            ("2025-12-31", 2),
            ("2026-01-01", 1),
            ("2026-01-02", 3),
        ]),
        1,
        today,
    )
    .unwrap();
    assert_eq!(h.from, "2025-12-29");
    assert_eq!((h.total_done, h.streak_days), (7, 4), "今天没有就从昨天算");
    let full: BTreeMap<_, _> = (0..10).map(|n| (add_days(today, -n).unwrap(), 1)).collect();
    let h = todo_view::heatmap(&full, 1, today).unwrap();
    assert_eq!((h.total_done, h.streak_days), (6, 10), "可以超出窗口");
    let broken = map(&[("2026-01-03", 1), ("2026-01-01", 1)]);
    assert_eq!(
        todo_view::heatmap(&broken, 1, today).unwrap().streak_days,
        1
    );
    let monday = todo_view::heatmap(&full, 1, "2026-01-05").unwrap();
    assert_eq!(monday.days.len(), 1);
    for weeks in [0, 54] {
        assert!(todo_view::heatmap(&full, weeks, today).is_err());
    }
    assert!(todo_view::heatmap(&full, 53, today).is_ok());
}

fn op(n: i64, id: &str, patch: Value) -> SyncOp {
    let device_id = format!("dev_{}", n % 2);
    SyncOp {
        op_id: format!("op_{n}"),
        hlc: Hlc(format!("{n:013}:00000:{device_id}")),
        device_id,
        entity_type: "todo".into(),
        entity_id: id.into(),
        patch,
        created_at: chrono::DateTime::from_timestamp_millis(n).unwrap(),
        server_seq: Some(n),
    }
}

/// 对全部到达顺序各回放一遍，返回一致的最终视图。
fn replay_all(ops: &[SyncOp]) -> Value {
    fn permute(ops: &mut Vec<SyncOp>, i: usize, want: &mut Option<Value>) {
        if i == ops.len() {
            let c = db();
            for op in ops.iter() {
                apply_remote_ops(&c, std::slice::from_ref(op)).unwrap();
            }
            let mut rows = list_range(&c, None, None).unwrap();
            rows.extend(undated(&c).unwrap());
            let got = json!(rows);
            assert_eq!(want.get_or_insert_with(|| got.clone()), &got);
            return;
        }
        for j in i..ops.len() {
            ops.swap(i, j);
            permute(ops, i + 1, want);
            ops.swap(i, j);
        }
    }
    let mut want = None;
    permute(&mut ops.to_vec(), 0, &mut want);
    want.unwrap()
}

fn create(n: i64, id: &str, on: Option<&str>, parent: Option<&str>) -> SyncOp {
    let mut patch = json!({"title":id,"notes":"","planned_day":on,"sort_order":0.0,"deleted":false,
        "completion":{"status":"open","completed_at":null,"completed_day":null}});
    if let Some(p) = parent {
        patch["parent_id"] = json!(p);
    }
    op(n, id, patch)
}

#[test]
fn fields_merge_independently_in_any_order() {
    let v = replay_all(&[
        create(1, "tdo_a", Some("2026-01-01"), None),
        op(2, "tdo_a", json!({"title":"新标题"})),
        op(3, "tdo_a", json!({"time":{"kind":"at","value":"09:00"}})),
        op(
            4,
            "tdo_a",
            json!({"time":{"kind":"before","value":"15:00"}}),
        ),
        op(
            5,
            "tdo_a",
            json!({"completion":{"status":"done","completed_at":"2026-01-01T00:00:00Z","completed_day":"2026-01-01"}}),
        ),
    ]);
    assert_eq!(v[0]["title"], "新标题");
    assert_eq!(
        v[0]["schedule"]["end"],
        json!({"day":"2026-01-01","time":"15:00"})
    );
    assert_eq!(v[0]["status"], "done");
}

#[test]
fn child_may_arrive_first_and_is_clamped_when_later() {
    let v = replay_all(&[
        create(1, "tdo_p", Some("2026-01-05"), None),
        create(2, "tdo_k", None, Some("tdo_p")),
        op(
            3,
            "tdo_k",
            json!({"planned_day":"2026-01-05","time":{"kind":"at","value":"20:00"}}),
        ),
        op(
            4,
            "tdo_p",
            json!({"planned_day":"2026-01-02","time":{"kind":"at","value":"10:00"}}),
        ),
    ]);
    assert_eq!(v.as_array().unwrap().len(), 1);
    let k = &v[0]["children"][0];
    assert_eq!(k["effective"]["end"]["day"], "2026-01-02");
    assert_eq!(k["effective"]["end"]["time"], "10:00");
    assert_eq!(k["effective_from"], "parent");
    assert_eq!(k["is_overdue"], false, "自己的日期没过，不算逾期");
}

#[test]
fn two_levels_and_cycles_stay_visible() {
    let day = Some("2026-01-01");
    let names = |v: &Value| -> Vec<(String, u64)> {
        let mut rows: Vec<_> = v
            .as_array()
            .unwrap()
            .iter()
            .map(|t| {
                (
                    t["id"].as_str().unwrap().to_owned(),
                    t["child_total_count"].as_u64().unwrap(),
                )
            })
            .collect();
        rows.sort();
        rows
    };
    let cycle = replay_all(&[
        create(1, "tdo_x", day, None),
        create(2, "tdo_y", day, None),
        op(3, "tdo_x", json!({"parent_id":"tdo_y"})),
        op(4, "tdo_y", json!({"parent_id":"tdo_x"})),
    ]);
    assert_eq!(names(&cycle), [("tdo_x".into(), 0), ("tdo_y".into(), 0)]);
    let chain = replay_all(&[
        create(1, "tdo_x", day, Some("tdo_y")),
        create(2, "tdo_y", day, Some("tdo_z")),
        create(3, "tdo_z", day, None),
    ]);
    assert_eq!(names(&chain), [("tdo_x".into(), 0), ("tdo_z".into(), 1)]);
    let orphan = replay_all(&[create(1, "tdo_x", None, Some("tdo_lost"))]);
    assert_eq!(names(&orphan), [("tdo_x".into(), 0)]);
    assert_eq!(
        orphan[0]["schedule"],
        json!(Schedule::default()),
        "占位日期不再对外暴露"
    );
}

#[test]
fn invalid_remote_fields_are_skipped_individually() {
    let c = db();
    let bad = [
        json!({"time":{"kind":"at","value":"25:00"},"parent_id":"att_x","notes":"ok1"}),
        json!({"time":{"kind":"later","value":"1"},"parent_id":"tdo_a","notes":"ok2"}),
    ];
    apply_remote_ops(&c, &[create(1, "tdo_a", Some("2026-01-01"), None)]).unwrap();
    for (n, patch) in bad.into_iter().enumerate() {
        apply_remote_ops(&c, &[op(n as i64 + 2, "tdo_a", patch)]).unwrap();
    }
    let t = todo_repo::get(&c, "tdo_a").unwrap().unwrap();
    assert_eq!(t.notes, "ok2");
    assert!(t.schedule == Schedule::on("2026-01-01") && t.parent_id.is_none());
    let clocks = sync_repo::clocks(&c, "tdo_a").unwrap();
    assert!(!clocks.contains_key("time") && !clocks.contains_key("parent_id"));
}

#[test]
fn clamped_child_is_not_overdue_and_earlier_group_sorts_by_time() {
    let c = db();
    let p = top(&c, "p", -1, None);
    let k = child(&c, &p, "k", None, None);
    // 模拟并发改期后，子任务自己的日期晚于父任务
    let mut late = raw(&c, &k);
    late.schedule = Schedule::on(&day(1));
    todo_repo::save(&c, &todo_repo::TodoRow(late)).unwrap();
    let agenda = day_agenda(&c, &local_today()).unwrap();
    let v = &agenda.carried[0].children[0];
    assert_eq!(
        (v.effective.clone(), v.is_overdue),
        (Schedule::due_on(&day(-1)), false)
    );

    for (title, on, time) in [("old-20", -3, at("20:00")), ("new-09", -2, at("09:00"))] {
        let t = top(&c, title, on, time);
        set_done(&c, &t.id, true, None, CLI).unwrap();
    }
    let agenda = day_agenda(&c, &local_today()).unwrap();
    assert_eq!(titles(&agenda.completed_earlier), ["new-09", "old-20"]);
}
