mod extended;
use super::{
    decode,
    navigation::{self, detail, url},
    QueryOutcome, Refs,
};
use crate::{
    kind::EventState,
    logical_day, preferences,
    repeat::Window,
    schedule,
    special_day::SpecialDayView,
    special_day_service,
    stats::DayBand,
    stats_service::{self, StatsReport, StatsScope, WeekStart},
    tag_service, todo_service,
    todo_view::{self, TodoView},
    CoreResult,
};
use dashboard_domain::{
    id_prefix, new_id, ResultCard, ResultHeadline, ResultRow, TodoKind, TodoStatus,
};
pub(super) use extended::*;
use rusqlite::Connection;
use serde_json::{json, Value};

use super::write::{kind_name, time_text};

fn status(v: &TodoView) -> &'static str {
    match v.event_state {
        Some(EventState::Upcoming) => "未开始",
        Some(EventState::Ongoing) => "进行中",
        Some(EventState::Ended) => "已结束",
        None if v.todo.status == TodoStatus::Done => "已完成",
        None if v.is_overdue => "已逾期",
        None => "未完成",
    }
}
fn summary(v: &TodoView) -> String {
    format!(
        "{} · {} · {}",
        kind_name(v.todo.kind),
        time_text(&v.effective),
        status(v)
    )
}
fn todo_data(v: &TodoView) -> Value {
    json!({"kind":v.todo.kind,"color":v.todo.color,"reminders":v.todo.reminders,"remind_times":v.remind_times,"event_state":v.event_state,"is_overdue":v.is_overdue})
}
pub(super) struct Results {
    card: ResultCard,
    targets: Vec<(String, Option<dashboard_domain::RepeatSpec>)>,
    stats: Option<StatsReport>,
    extra: Value,
    child_ids: Vec<String>,
    row_details: Vec<Value>,
}
impl Results {
    fn new(title: String, url: String) -> Self {
        Self {
            card: ResultCard {
                result_id: new_id(id_prefix::ASSISTANT_RESULT),
                action: String::new(),
                title,
                headline: None,
                rows: vec![],
                total: None,
                more: 0,
                url: Some(url),
            },
            targets: vec![],
            stats: None,
            extra: json!({}),
            child_ids: vec![],
            row_details: vec![],
        }
    }
    fn push(
        &mut self,
        path: &str,
        id: String,
        title: String,
        text: String,
        repeat: Option<dashboard_domain::RepeatSpec>,
    ) {
        if self.card.rows.len() >= 20 {
            self.card.more += 1;
            return;
        }
        self.card.rows.push(ResultRow {
            title,
            tag: None,
            text: Some(text),
            url: Some(detail(path, &id)),
        });
        self.targets.push((id, repeat));
    }
    fn todo(&mut self, v: TodoView) {
        if v.todo.status == TodoStatus::Open {
            let spec = v.todo.repeat_spec();
            let text = summary(&v);
            self.add_details(&v);
            self.push("todo", v.todo.id, v.todo.title, text, Some(spec));
        }
    }
    fn add_details(&mut self, v: &TodoView) {
        if self.card.rows.len() < 20 {
            // 安排中可能穿插特殊日，按卡片行号对齐模型数据。
            self.row_details.resize(self.card.rows.len(), Value::Null);
            self.row_details.push(todo_data(v));
        }
    }
    fn special(&mut self, v: SpecialDayView) {
        self.push(
            "days",
            v.special_day.id,
            v.special_day.name,
            v.occurrence.day,
            None,
        );
    }
    pub(super) fn card(mut self, name: &str) -> ResultCard {
        self.card.action = name.into();
        self.card
    }
    pub(super) fn finish(
        mut self,
        name: &str,
        refs: &mut Refs,
        enabled: bool,
    ) -> CoreResult<QueryOutcome> {
        let for_model = if !enabled && name == "todo.list" {
            "附带近期待办已关闭。请告诉用户，没有把待办内容发给你，无法归类。".into()
        } else if !enabled
            && !matches!(
                name,
                "stats.summary" | "settings.get" | "sync.status" | "capabilities.list"
            )
        {
            "已向用户展示查询结果。附带近期待办已关闭，不能读取内容。".into()
        } else {
            let rows = self
                .card
                .rows
                .iter()
                .enumerate()
                .map(|(i, row)| {
                    let mut v = json!({"title":row.title,"text":row.text});
                    if name == "todo.list" {
                        if row.title.chars().count() > 60 {
                            v["title"] = json!(format!(
                                "{}…",
                                row.title.chars().take(59).collect::<String>()
                            ));
                        }
                        if let Some(tag) = &row.tag {
                            v["tag"] = json!(tag);
                        }
                    }
                    if let Some(extra) = self.row_details.get(i).and_then(Value::as_object) {
                        for (k, value) in extra {
                            v[k] = value.clone();
                        }
                    }
                    if let Some((id, spec)) = self.targets.get(i) {
                        if let Some(spec) = spec {
                            super::write::repeat_args(&mut v, spec);
                        }
                        v["code"] = json!(refs.register(id));
                    }
                    v
                })
                .collect::<Vec<_>>();
            let mut output = json!({"title":self.card.title,"headline":self.card.headline,"rows":rows,"more":self.card.more});
            if let Some(total) = self.card.total {
                output["total"] = json!(total);
            }
            if let Some(report) = &self.stats {
                add_stats(&mut output, report, enabled)?;
            }
            for (i, id) in self.child_ids.iter().enumerate() {
                self.extra["children"][i]["code"] = json!(refs.register(id));
            }
            if let Some(map) = self.extra.as_object() {
                for (k, v) in map {
                    output[k] = v.clone();
                }
            }
            output.to_string()
        };
        if name == "todo.list" {
            self.card.rows.clear();
        }
        Ok(QueryOutcome {
            for_model,
            card: self.card(name),
        })
    }
}

fn add_stats(out: &mut Value, report: &StatsReport, enabled: bool) -> CoreResult<()> {
    const WEEK: [&str; 7] = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    let year = report.scope == StatsScope::Year;
    let elapsed = report.series.iter().filter(|p| !p.is_future);
    let max = elapsed
        .clone()
        .map(|p| p.done_count)
        .max()
        .unwrap_or_default();
    let mut series = vec![];
    let mut busiest = vec![];
    for p in elapsed {
        let row = if year {
            json!({"month":p.key,"done":p.done_count})
        } else {
            let weekday = WEEK[logical_day::weekday_index(&p.key)? as usize];
            json!({"day":p.key,"weekday":weekday,"done":p.done_count})
        };
        if max > 0 && p.done_count == max {
            busiest.push(row.clone());
        }
        let mut row = row;
        row["event_count"] = json!(p.event_count);
        series.push(row);
    }
    out[if year { "by_month" } else { "by_day" }] = Value::Array(series);
    out["busiest"] = if busiest.is_empty() {
        Value::Null
    } else {
        Value::Array(busiest)
    };
    out["event_count"] = json!(report.event_count);
    out["average"] = json!(report.average_done);
    out["average_unit"] = json!(if year { "月均" } else { "日均" });
    out["busiest_band"] = json!(report.busiest_band.map(|b| match b {
        DayBand::Early => "早上",
        DayBand::Morning => "上午",
        DayBand::Afternoon => "下午",
        DayBand::Evening => "晚上",
    }));
    out["active_days"] = json!(report.active_days);
    out["current_streak"] = json!(report.current_streak);
    out["longest_streak"] = json!(report.longest_streak);
    if enabled {
        out["tags"] = Value::Array(
            report
                .tags
                .iter()
                .take(10)
                .map(|t| json!({"name":t.name,"done":t.done_count,"percent":t.percent}))
                .collect(),
        );
    }
    if year {
        out["best_day"] = json!(report
            .records
            .best_day
            .as_ref()
            .map(|d| json!({"day":d.day,"done":d.done_count})));
        out["best_month"] = json!(report
            .records
            .best_month
            .as_ref()
            .map(|m| json!({"month":m.month,"done":m.done_count})));
    }
    Ok(())
}

pub(super) fn stats(c: &Connection, today: &str, a: &Value) -> CoreResult<Results> {
    let scope = a["scope"].as_str().unwrap_or("week");
    let start = if preferences::get(c)?["week_start"] == 6 {
        WeekStart::Sunday
    } else {
        WeekStart::Monday
    };
    let report = stats_service::report_on(
        c,
        decode(&json!(scope))?,
        a["rolling"] == true,
        a["anchor"].as_str(),
        Some(start),
        today,
    )?;
    let mut out = Results::new(
        if report.rolling || a.get("anchor").is_some() {
            format!("{} 至 {} 统计", report.from, report.to)
        } else {
            format!("{}统计", navigation::scope(scope))
        },
        url("stats", &[("scope", Some(scope))]),
    );
    out.card.headline = Some(ResultHeadline {
        value: report.done_count.to_string(),
        unit: "件已完成".into(),
    });
    for (title, n) in [
        ("按时", report.on_time_count),
        ("顺延完成", report.late_count),
        ("未完成", report.open_count),
    ] {
        out.card.rows.push(ResultRow {
            tag: None,
            title: title.into(),
            text: Some(format!("{n} 件")),
            url: None,
        });
    }
    if report.event_count > 0 {
        out.info("已结束日程", format!("{} 件", report.event_count));
    }
    out.stats = Some(report);
    Ok(out)
}
pub(super) fn list(c: &Connection, today: &str, args: &Value) -> CoreResult<Results> {
    let kind = args
        .get("kind")
        .map(decode)
        .transpose()?
        .unwrap_or(TodoKind::Todo);
    let filter = args["tag"].as_str().map(str::trim);
    let scope = args["scope"]
        .as_str()
        .unwrap_or(if filter.is_some() || kind == TodoKind::Event {
            "all"
        } else {
            "untagged"
        });
    if scope == "untagged" && filter.is_some() {
        return Err(super::invalid("按标签查询请去掉 untagged"));
    }
    let all = scope != "untagged";
    let offset = args
        .get("offset")
        .map(decode::<usize>)
        .transpose()?
        .unwrap_or(0);
    let tags = tag_service::list(c)?;
    let rows = dashboard_storage::todo_repo::open_roots(c)?;
    let mut views = Vec::new();
    for node in todo_service::family_nodes(c, rows, Window::Current, today)? {
        if node.todo.status != TodoStatus::Open || node.todo.kind != kind {
            continue;
        }
        let tag = node
            .todo
            .tag_id
            .as_ref()
            .and_then(|id| tags.iter().find(|t| t.id == *id));
        if filter.is_some_and(|name| tag.is_none_or(|t| t.name != name)) {
            continue;
        }
        let v = todo_view::project(&node, today)?;
        if v.event_state == Some(EventState::Ended) {
            continue;
        }
        if match scope {
            "undated" => schedule::dates(&v.todo.schedule).is_none(),
            "overdue" => v.is_overdue,
            "untagged" => tag.is_none(),
            _ => true,
        } {
            views.push((v, tag));
        }
    }
    views.sort_by(|(a, _), (b, _)| {
        let a_day = schedule::dates(&a.effective).map(|d| d.0);
        let b_day = schedule::dates(&b.effective).map(|d| d.0);
        (a_day.is_none(), a_day)
            .cmp(&(b_day.is_none(), b_day))
            .then_with(|| todo_view::order(a, b, None))
    });
    let total = views.len();
    let title = match (all, total) {
        (true, 0) => "没有未完成的待办",
        (false, 0) => "没有需要归类的待办",
        (true, _) => "未完成待办",
        (false, _) => "待归类",
    };
    let title = match scope {
        "overdue" => "逾期待办",
        "undated" => "没有日期的待办",
        _ => title,
    };
    let title = if kind == TodoKind::Event {
        "未结束日程"
    } else {
        title
    };
    let mut out = Results::new(title.into(), url("todo", &[]));
    out.card.total = Some(total);
    out.card.headline = Some(ResultHeadline {
        value: total.to_string(),
        unit: if kind == TodoKind::Event {
            "件未结束"
        } else if all {
            "件未完成"
        } else {
            "件还没有标签"
        }
        .into(),
    });
    out.card.more = total.saturating_sub(offset).saturating_sub(30);
    for (v, tag) in views.into_iter().skip(offset).take(30) {
        let spec = v.todo.repeat_spec();
        out.row_details.push(todo_data(&v));
        let text = summary(&v);
        out.card.rows.push(ResultRow {
            title: v.todo.title,
            text: Some(text),
            tag: tag.map(|t| t.name.clone()),
            url: Some(detail("todo", &v.todo.id)),
        });
        out.targets.push((v.todo.id, Some(spec)));
    }
    Ok(out)
}

pub(super) fn search(c: &Connection, today: &str, a: &Value) -> CoreResult<Results> {
    let q = a["q"].as_str().unwrap_or_default().trim();
    let mut out = Results::new(format!("搜索「{q}」"), url("todo", &[("q", Some(q))]));
    for v in todo_service::search_all(c, &q.to_lowercase(), today)? {
        out.todo(v);
    }
    Ok(out)
}
fn range(a: &Value) -> CoreResult<(&str, &str)> {
    let start = a["day"].as_str().unwrap_or_default();
    let end = a["to"].as_str().unwrap_or(start);
    if !(0..31).contains(&logical_day::days_between(start, end)?) {
        return Err(super::invalid("结束日不能早于开始日，含首尾最多 31 天"));
    }
    Ok((start, end))
}
pub(super) fn agenda(c: &Connection, today: &str, a: &Value) -> CoreResult<Results> {
    let (day, to) = range(a)?;
    let mut out = Results::new(
        if day == to {
            format!("{day} 安排")
        } else {
            format!("{day} 至 {to} 安排")
        },
        url("calendar", &[("day", Some(day))]),
    );
    let (nodes, special) = todo_service::calendar_rows(c, day, to, today)?;
    for d in logical_day::days_inclusive(day, to)? {
        let agenda = todo_view::day_agenda(&nodes, &d, today)?;
        for v in agenda
            .planned
            .into_iter()
            .chain(agenda.carried)
            .chain(agenda.child_due)
        {
            out.add_details(&v);
            let text = summary(&v);
            let spec = v.todo.repeat_spec();
            out.push(
                "todo",
                v.todo.id,
                v.todo.title,
                format!("{d} · {text}"),
                Some(spec),
            );
        }
        for v in crate::special_day::occurring_on(&special, &d, today)? {
            out.special(v);
        }
    }
    Ok(out)
}
pub(super) fn upcoming(c: &Connection, today: &str, a: &Value) -> CoreResult<Results> {
    let past = a["past"] == true;
    let mut out = Results::new(
        if past {
            "已过去的特殊日"
        } else {
            "最近的特殊日"
        }
        .into(),
        url("days", &[]),
    );
    let mut rows = special_day_service::list_on(c, today)?;
    rows.retain(|v| v.is_past == past);
    rows.sort_by_key(|v| v.occurrence.days_until.abs());
    for v in rows {
        out.special(v);
    }
    Ok(out)
}
