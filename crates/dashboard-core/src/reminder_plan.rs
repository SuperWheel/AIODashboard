use crate::{logical_day::parse_day, preferences, schedule::clock_minute, special_day, CoreResult};
use chrono::{Datelike, Days, NaiveDateTime};
use dashboard_domain::{SpecialDay, SpecialDayKind, SpecialDayRepeat};
use dashboard_storage::{special_day_repo, with_snapshot};
use rusqlite::Connection;
use serde::Serialize;

const LIMIT: usize = 100;
const WINDOW: Days = Days::new(30);
const FORMAT: &str = "%Y-%m-%dT%H:%M";

#[derive(Clone)]
pub struct Candidate {
    pub kind: &'static str,
    pub id: String,
    pub occurrence: String,
    pub at: NaiveDateTime,
    pub title: String,
    pub body: String,
    pub link: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Item {
    pub key: String,
    pub at: String,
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
                title: d.name.clone(),
                body: body(d.kind, year - start.year(), r.days_before),
                link: format!("aiolist://days/{}", d.id),
            });
        }
    }
}

// 023 合并后在这里加入待办和日程各次的 remind_times，避免重复计算触发时间。
fn collect_candidates(c: &Connection, now: NaiveDateTime) -> CoreResult<Vec<Candidate>> {
    let mut items = Vec::new();
    for d in special_day_repo::list(c, false)? {
        special_candidates(d, now, &mut items);
    }
    Ok(items)
}

pub fn current_plan(c: &Connection, now: NaiveDateTime) -> CoreResult<Plan> {
    with_snapshot(c, |tx| {
        let show_title = preferences::current(tx)?["reminder_show_title"] == true;
        Ok(Plan {
            show_title,
            items: build(collect_candidates(tx, now)?, now),
        })
    })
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
