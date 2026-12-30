use crate::{
    context_service::LocalNow,
    system_sync::{self, Key, SystemCalendarWriter},
    todo_service, todo_view,
};
use crate::{logical_day::parse_day, preferences, schedule::clock_minute, special_day, CoreResult};
use chrono::{Datelike, Days, NaiveDateTime, Timelike};
use dashboard_domain::{SpecialDay, SpecialDayKind, SpecialDayRepeat, TodoKind};
use dashboard_storage::{special_day_repo, with_snapshot};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::BTreeSet;

const LIMIT: usize = 100;
const WINDOW_DAYS: u64 = 30;
const WINDOW: Days = Days::new(WINDOW_DAYS);
const FORMAT: &str = "%Y-%m-%dT%H:%M";

#[derive(Clone)]
pub struct Candidate {
    pub kind: &'static str,
    pub id: String,
    pub occurrence: String,
    pub at: NaiveDateTime,
    pub alarm: bool,
    pub title: String,
    pub body: String,
    pub link: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Item {
    pub key: String,
    pub at: String,
    pub alarm: bool,
    pub title: String,
    pub body: String,
    pub link: String,
}

#[derive(Serialize)]
pub struct Plan {
    pub show_title: bool,
    pub items: Vec<Item>,
}

pub fn build(candidates: Vec<Candidate>, now: NaiveDateTime) -> Vec<Item> {
    let end = now.checked_add_days(WINDOW).unwrap_or(NaiveDateTime::MAX);
    let mut more = false;
    let mut items = Vec::new();
    for c in candidates {
        if c.at <= now {
            continue;
        }
        if c.at > end {
            more = true;
            continue;
        }
        let at = c.at.format(FORMAT).to_string();
        // 同一次的多个提醒以触发时刻区分，改标题或调整输入次序不应重登记。
        let key = format!("{}:{}:{}:{at}", c.kind, c.id, c.occurrence);
        items.push(Item {
            key,
            at,
            alarm: c.alarm,
            title: c.title,
            body: c.body,
            link: c.link,
        });
    }
    items.sort_by(|a, b| (&a.at, &a.key).cmp(&(&b.at, &b.key)));
    items.dedup_by(|a, b| a.key == b.key);
    if more || items.len() > LIMIT {
        items.truncate(LIMIT);
        let at = items
            .get(LIMIT - 1)
            .map(|i| i.at.clone())
            .unwrap_or_else(|| end.format(FORMAT).to_string());
        items.push(Item {
            key: format!("renew:{at}"),
            at,
            alarm: false,
            title: "打开一次 AIOlist，后面的提醒才会继续".into(),
            body: String::new(),
            link: "aiolist://home".into(),
        });
    }
    items
}

fn body(kind: SpecialDayKind, years: i32, before: i64) -> String {
    if before > 0 {
        return format!("还有 {before} 天");
    }
    match kind {
        SpecialDayKind::Birthday if years > 0 => format!("今天是 {years} 岁生日"),
        SpecialDayKind::Birthday => "今天是生日".into(),
        SpecialDayKind::Anniversary if years > 0 => format!("今天是 {years} 周年纪念日"),
        SpecialDayKind::Anniversary => "今天是纪念日".into(),
        SpecialDayKind::Countdown => "就是今天".into(),
    }
}

fn special_candidates(d: SpecialDay, now: NaiveDateTime, items: &mut Vec<Candidate>) {
    if d.reminders.is_empty() || d.name.trim().is_empty() {
        return;
    }
    let Ok(start) = parse_day(&d.day) else {
        return;
    };
    let yearly = d.repeat == SpecialDayRepeat::Yearly;
    let first = if yearly {
        now.year().max(start.year())
    } else {
        start.year()
    };
    // 年度提醒最多提前 30 天。窗口跨年时还要多看一年，才能判断是否需要续排。
    let last = if yearly {
        now.checked_add_days(WINDOW)
            .unwrap_or(now)
            .year()
            .max(first)
            + 1
    } else {
        first
    };
    for year in first..=last {
        let Some(day) = special_day::anniversary(start, year) else {
            continue;
        };
        for r in &d.reminders {
            let Some(minute) = clock_minute(&r.time) else {
                continue;
            };
            let Ok(days) = u64::try_from(r.days_before) else {
                continue;
            };
            let Some(at) = day
                .checked_sub_days(Days::new(days))
                .and_then(|day| day.and_hms_opt(minute / 60, minute % 60, 0))
            else {
                continue;
            };
            items.push(Candidate {
                kind: "special_day",
                id: d.id.clone(),
                occurrence: day.to_string(),
                at,
                alarm: false,
                title: d.name.clone(),
                body: body(d.kind, year - start.year(), r.days_before),
                link: format!("aiolist://days/{}", d.id),
            });
        }
    }
}

fn todo_candidates(
    view: &todo_view::TodoView,
    verified: &BTreeSet<Key>,
    items: &mut Vec<Candidate>,
) {
    if !verified.contains(&Key::todo(&view.todo.id)) {
        // 先在本次的全部时刻中选定，避免窗口截断后提前响。
        let alarm_at = if view.todo.kind == TodoKind::Todo && view.todo.remind_alarm {
            view.remind_times.iter().max()
        } else {
            None
        };
        for text in &view.remind_times {
            let Ok(at) = NaiveDateTime::parse_from_str(text, FORMAT) else {
                continue;
            };
            let occurrence = view
                .occurrence
                .as_ref()
                .map(|o| o.day.clone())
                .unwrap_or_default();
            items.push(Candidate {
                kind: "todo",
                id: view.todo.id.clone(),
                occurrence,
                at,
                alarm: alarm_at == Some(text),
                title: view.todo.title.clone(),
                body: String::new(),
                link: format!("aiolist://todo/{}", view.todo.id),
            });
        }
    }
    for child in &view.children {
        todo_candidates(child, verified, items);
    }
}

fn collect_candidates(
    c: &Connection,
    now: NaiveDateTime,
    verified: &BTreeSet<Key>,
) -> CoreResult<Vec<Candidate>> {
    let mut items = Vec::new();
    let local = LocalNow {
        day: now.date().to_string(),
        minute: now.hour() * 60 + now.minute(),
    };
    // 只展开本机实际用到的最大提前量，保留远期单次条目用于续排提示。
    let rows = dashboard_storage::todo_repo::reminder_rows(c)?;
    let advance = rows
        .iter()
        .flat_map(|r| r.reminders.iter())
        .max()
        .copied()
        .unwrap_or(0)
        .clamp(0, crate::schedule::REMIND_MAX) as u64;
    let end = now
        .checked_add_days(Days::new(WINDOW_DAYS + 1 + advance / 1440))
        .unwrap_or(NaiveDateTime::MAX)
        .date()
        .to_string();
    let nodes = todo_service::family_nodes(
        c,
        rows,
        crate::repeat::Window::Calendar(&local.day, &end),
        &local,
    )?;
    for node in nodes {
        todo_candidates(&todo_view::project(&node, &local)?, verified, &mut items);
    }
    for d in special_day_repo::list(c, false)? {
        if !verified.contains(&Key {
            kind: "special_day".into(),
            id: d.id.clone(),
        }) {
            special_candidates(d, now, &mut items);
        }
    }
    Ok(items)
}

pub fn current_plan(c: &Connection, now: NaiveDateTime) -> CoreResult<Plan> {
    plan(c, now, &BTreeSet::new())
}

/// 平台读取一律在本机快照事务之外。没有写出授权、读取失败时保留本机提醒。
pub fn current_plan_with_calendar(
    c: &Connection,
    now: NaiveDateTime,
    phone: &dyn SystemCalendarWriter,
) -> CoreResult<Plan> {
    let verified = system_sync::verified_reminders(c, phone).unwrap_or_default();
    plan(c, now, &verified)
}

fn plan(c: &Connection, now: NaiveDateTime, verified: &BTreeSet<Key>) -> CoreResult<Plan> {
    with_snapshot(c, |tx| {
        let show_title = preferences::current(tx)?["reminder_show_title"] == true;
        Ok(Plan {
            show_title,
            items: build(collect_candidates(tx, now, verified)?, now),
        })
    })
}

pub fn upcoming(
    c: &Connection,
    phone: Option<&dyn SystemCalendarWriter>,
    limit: Option<usize>,
) -> CoreResult<Vec<Item>> {
    let limit = limit.unwrap_or(20);
    if !(1..=LIMIT).contains(&limit) {
        return Err(crate::CoreError::Validation("limit 应为 1 到 100".into()));
    }
    let now = chrono::Local::now().naive_local();
    let plan = match phone {
        Some(p) => current_plan_with_calendar(c, now, p)?,
        None => current_plan(c, now)?,
    };
    Ok(plan
        .items
        .into_iter()
        .filter(|i| !i.key.starts_with("renew:"))
        .take(limit)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{snapshot, special_day_service as days};
    use chrono::Duration;
    use dashboard_domain::Actor;
    use serde_json::json;

    fn time(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").unwrap()
    }

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        dashboard_storage::migrate(&c).unwrap();
        c
    }

    #[test]
    fn t42_alarm_only_on_last_time_of_each_enabled_todo_occurrence() {
        let c = db();
        let inputs = serde_json::from_value::<Vec<todo_service::CreateTodoInput>>(json!([
            {"title":"重复","repeat":"weekly","schedule":{"end":{"day":"2027-01-01","time":"12:00"}},"reminders":[5,60],"remind_alarm":true},
            {"title":"日程","kind":"event","schedule":{"start":{"day":"2027-01-02","time":"12:00"}},"reminders":[0],"remind_alarm":true},
            {"title":"普通","schedule":{"end":{"day":"2027-01-03","time":"12:00"}},"reminders":[0]},
            {"title":"跨窗口","schedule":{"end":{"day":"2027-01-31","time":"12:00"}},"reminders":[60,0],"remind_alarm":true}
        ])).unwrap();
        let rows = todo_service::create_batch(&c, &inputs, Actor::User).unwrap();
        let now = time("2027-01-01T11:30");
        let plan = current_plan(&c, now).unwrap();
        assert_eq!(
            plan.items[0].key,
            format!("todo:{}:2027-01-01:2027-01-01T11:55", rows[0].id)
        );
        let items = serde_json::to_value(&plan.items).unwrap();
        let mut alarms = Vec::new();
        for item in items.as_array().unwrap() {
            assert!(item["alarm"].is_boolean());
            if item["alarm"] == true {
                assert_eq!(item["title"], "重复");
                alarms.push(item["at"].as_str().unwrap());
            }
        }
        assert_eq!(
            alarms,
            [
                "2027-01-01T11:55",
                "2027-01-08T11:55",
                "2027-01-15T11:55",
                "2027-01-22T11:55",
                "2027-01-29T11:55"
            ]
        );
        for title in ["日程", "普通", "跨窗口"] {
            assert!(plan.items.iter().any(|v| v.title == title));
        }
        assert!(plan.items.last().unwrap().key.starts_with("renew:"));
    }

    #[test]
    fn t54_t56_023_multiple_reminders_repeats_and_done() {
        let c = db();
        let inputs=serde_json::from_value::<Vec<todo_service::CreateTodoInput>>(json!([
            {"title":"待办","schedule":{"end":{"day":"2027-01-03","time":"18:00"}},"reminders":[15,0]},
            {"title":"日程","kind":"event","schedule":{"start":{"day":"2027-01-02","time":"12:00"}},"reminders":[60,0]},
            {"title":"重复","repeat":"daily","schedule":{"end":{"day":"2027-01-01"}},"reminders":[15,0]},
            {"title":"跨年提前","schedule":{"end":{"day":"2028-01-02"}},"reminders":[527040]},
            {"title":"重复日程","kind":"event","repeat":"weekly","schedule":{"start":{"day":"2027-01-01","time":"10:00"}},"reminders":[30,0]}
        ])).unwrap();
        let rows = todo_service::create_batch(&c, &inputs, Actor::User).unwrap();
        let now = time("2027-01-01T08:50");
        let times = |name: &str| {
            current_plan(&c, now)
                .unwrap()
                .items
                .into_iter()
                .filter(|v| v.title == name)
                .map(|v| v.at)
                .collect::<Vec<_>>()
        };
        assert_eq!(times("待办"), ["2027-01-03T17:45", "2027-01-03T18:00"]);
        assert_eq!(times("日程"), ["2027-01-02T11:00", "2027-01-02T12:00"]);
        assert_eq!(times("重复").len(), 60);
        assert_eq!(times("重复日程").len(), 10);
        assert_eq!(times("跨年提前"), ["2027-01-01T09:00"]);
        todo_service::set_done(&c, &rows[2].id, true, Some("2027-01-01"), Actor::User).unwrap();
        assert_eq!(times("重复")[0], "2027-01-02T08:45");
        todo_service::set_deleted(&c, &rows[1].id, true, Actor::User).unwrap();
        assert!(times("日程").is_empty());
        todo_service::move_todo(&c, &rows[0].id, Some("2027-01-05"), Actor::User).unwrap();
        assert_eq!(times("待办"), ["2027-01-05T17:45", "2027-01-05T18:00"]);
    }

    #[test]
    fn t54_special_days_multiple_reminders_deletion_and_leap_years() {
        let c = db();
        let mut ids = Vec::new();
        for (kind, day) in [
            ("birthday", "2024-02-29"),
            ("anniversary", "2025-02-28"),
            ("countdown", "2027-03-01"),
        ] {
            let input = serde_json::from_value(json!({
                "name":kind,"kind":kind,"day":day,
                "reminders":[{"days_before":3,"time":"08:00"},{"days_before":0,"time":"09:00"}]
            }))
            .unwrap();
            ids.push(days::create(&c, &input, Actor::User).unwrap().id);
        }
        let now = time("2027-02-20T10:00");
        let plan = current_plan(&c, now).unwrap();
        assert!(!plan.show_title);
        assert_eq!(plan.items.len(), 7);
        assert!(plan.items.iter().all(|v| !v.alarm));
        let birthday: Vec<_> = plan
            .items
            .iter()
            .filter(|i| i.title == "birthday")
            .collect();
        assert_eq!(birthday.len(), 2);
        assert_eq!(birthday[0].body, "还有 3 天");
        assert_eq!(birthday[1].body, "今天是 3 岁生日");
        assert_eq!(birthday[1].at, "2027-02-28T09:00");
        assert_eq!(birthday[1].link, format!("aiolist://days/{}", ids[0]));
        assert_ne!(birthday[0].key, birthday[1].key);
        assert!(plan.items.iter().any(|i| i.body == "今天是 2 周年纪念日"));
        assert!(plan.items.iter().any(|i| i.title == "countdown"));
        days::set_deleted(&c, &ids[1..], true, Actor::User).unwrap();
        let next = current_plan(&c, time("2028-02-01T10:00")).unwrap();
        assert_eq!(next.items.len(), 3);
        assert_eq!(next.items[1].at, "2028-02-29T09:00");
        assert_ne!(birthday[1].key, next.items[1].key);
        let after = current_plan(&c, time("2028-02-29T09:00")).unwrap();
        assert_eq!(after.items.len(), 1);
        assert_eq!(after.items[0].link, "aiolist://home");
    }

    fn candidate(at: NaiveDateTime, id: &str) -> Candidate {
        Candidate {
            kind: "special_day",
            id: id.into(),
            occurrence: "2026-04-01".into(),
            at,
            alarm: false,
            title: "标题".into(),
            body: "今天".into(),
            link: format!("aiolist://days/{id}"),
        }
    }

    #[test]
    fn t54_cutoffs_are_exclusive_now_inclusive_day_30_and_warn_only_if_needed() {
        let now = time("2026-03-01T09:00");
        let end = now + Duration::days(30);
        let mut input = vec![
            candidate(now, "now"),
            candidate(now - Duration::minutes(1), "old"),
            candidate(end, "end"),
        ];
        let items = build(input.clone(), now);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].at, "2026-03-31T09:00");
        input.push(candidate(end + Duration::minutes(1), "later"));
        let items = build(input, now);
        assert_eq!(items.len(), 2);
        assert_eq!(items[1].title, "打开一次 AIOlist，后面的提醒才会继续");
        assert_eq!(items[1].link, "aiolist://home");
        assert_eq!(items[1].at, items[0].at);
        let many = (1..=101)
            .map(|i| candidate(now + Duration::minutes(i), "same"))
            .collect();
        let items = build(many, now);
        assert_eq!(items.len(), 101);
        assert_eq!(items[99].at, "2026-03-01T10:40");
        assert_eq!(items[100].at, items[99].at);
        assert_eq!(items[100].link, "aiolist://home");
    }

    #[test]
    fn t56_order_independent_keys_identify_occurrences_and_times() {
        let now = time("2026-03-20T12:00");
        let at = now + Duration::minutes(5);
        let a = candidate(at, "a");
        let mut b = a.clone();
        b.occurrence = "2026-04-02".into();
        let mut input = vec![
            b,
            a.clone(),
            candidate(at, "b"),
            a,
            candidate(at + Duration::minutes(1), "a"),
        ];
        let result = build(input.clone(), now);
        assert_eq!(result.len(), 4);
        assert!(result[..3].windows(2).all(|w| w[0].key < w[1].key));
        input.reverse();
        assert_eq!(build(input.clone(), now), result);
        input[0].title = "改名".into();
        let changed = build(input, now);
        assert_eq!(changed[..3], result[..3]);
        assert_eq!(changed[3].key, result[3].key);
        assert_ne!(changed[3].title, result[3].title);
    }

    #[test]
    fn preference_change_notifies_once_and_callback_cannot_break_refresh() {
        let c = db();
        let thread = std::thread::current().id();
        let count = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = count.clone();
        assert!(snapshot::on_change(move || {
            if std::thread::current().id() == thread {
                seen.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                panic!("模拟回调失败");
            }
        }));
        assert!(!snapshot::on_change(|| {}));
        assert_eq!(
            preferences::options("reminder_show_title"),
            json!([false, true])
        );
        assert_eq!(
            preferences::current(&c).unwrap()["reminder_show_title"],
            false
        );
        let updated =
            preferences::set(&c, json!({"reminder_show_title":true}), Actor::User).unwrap();
        assert_eq!(count.load(std::sync::atomic::Ordering::Relaxed), 1);
        assert_eq!(updated["reminder_show_title"], true);
        assert_eq!(preferences::get(&c).unwrap()["reminder_show_title"], true);
        assert_eq!(
            preferences::current(&c).unwrap()["reminder_show_title"],
            true
        );
        assert!(
            current_plan(&c, time("2026-01-01T00:00"))
                .unwrap()
                .show_title
        );
        let updated =
            preferences::set(&c, json!({"reminder_show_title":false}), Actor::User).unwrap();
        assert_eq!(updated["reminder_show_title"], false);
        assert_eq!(preferences::get(&c).unwrap()["reminder_show_title"], false);
        assert!(
            !current_plan(&c, time("2026-01-01T00:00"))
                .unwrap()
                .show_title
        );
        assert!(preferences::set(&c, json!({"reminder_show_title":1}), Actor::User).is_err());
    }
}
