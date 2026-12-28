use super::{
    decode,
    navigation::{self, detail, url},
    QueryOutcome, Refs,
};
use crate::{
    preferences,
    schedule::{self, schedule_text},
    special_day::SpecialDayView,
    special_day_service,
    stats_service::{self, WeekStart},
    tag_service, todo_service,
    todo_view::{self, TodoView},
    CoreResult,
};
use dashboard_domain::{id_prefix, new_id, ResultCard, ResultHeadline, ResultRow, TodoStatus};
use rusqlite::Connection;
use serde_json::{json, Value};

pub(super) struct Results {
    card: ResultCard,
    ids: Vec<String>,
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
            ids: vec![],
        }
    }
    fn push(&mut self, path: &str, id: String, title: String, text: String) {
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
        self.ids.push(id);
    }
    fn todo(&mut self, v: TodoView) {
        if v.todo.status == TodoStatus::Open {
            self.push(
                "todo",
                v.todo.id,
                v.todo.title,
                schedule_text(&v.effective, false),
            );
        }
    }
    fn special(&mut self, v: SpecialDayView) {
        self.push(
            "days",
            v.special_day.id,
            v.special_day.name,
            v.occurrence.day,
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
        } else if !enabled && name != "stats.summary" {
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
                    if let Some(id) = self.ids.get(i) {
                        v["code"] = json!(refs.register(id));
                    }
                    v
                })
                .collect::<Vec<_>>();
            let mut output = json!({"title":self.card.title,"headline":self.card.headline,"rows":rows,"more":self.card.more});
            if let Some(total) = self.card.total {
                output["total"] = json!(total);
            }
            output.to_string()
        };
        if name == "todo.list" {
            self.card.rows.clear();
            self.card.more = 0;
        }
        Ok(QueryOutcome {
            for_model,
            card: self.card(name),
        })
    }
}

pub(super) fn stats(c: &Connection, today: &str, a: &Value) -> CoreResult<Results> {
    let scope = a["scope"].as_str().unwrap_or("week");
    let start = if preferences::get(c)?["week_start"] == 6 {
        WeekStart::Sunday
    } else {
        WeekStart::Monday
    };
    let report =
        stats_service::report_on(c, decode(&json!(scope))?, false, None, Some(start), today)?;
    let mut out = Results::new(
        format!("{}统计", navigation::scope(scope)),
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
    Ok(out)
}
pub(super) fn list(c: &Connection, today: &str, args: &Value) -> CoreResult<Results> {
    let all = args["scope"] == "all";
    let offset = args
        .get("offset")
        .map(decode::<usize>)
        .transpose()?
        .unwrap_or(0);
    let tags = tag_service::list(c)?;
    let rows = dashboard_storage::todo_repo::open_roots(c)?;
    let mut views = Vec::new();
    for node in todo_service::family_nodes(c, rows)? {
        let tag = node
            .todo
            .tag_id
            .as_ref()
            .and_then(|id| tags.iter().find(|t| t.id == *id));
        if all || tag.is_none() {
            views.push((todo_view::project(&node, today)?, tag));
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
    let mut out = Results::new(title.into(), url("todo", &[]));
    out.card.total = Some(total);
    out.card.headline = Some(ResultHeadline {
        value: total.to_string(),
        unit: if all {
            "件未完成"
        } else {
            "件还没有标签"
        }
        .into(),
    });
    out.card.more = total.saturating_sub(offset).saturating_sub(30);
    for (v, tag) in views.into_iter().skip(offset).take(30) {
        out.card.rows.push(ResultRow {
            title: v.todo.title,
            text: Some(schedule_text(&v.effective, false)),
            tag: tag.map(|t| t.name.clone()),
            url: Some(detail("todo", &v.todo.id)),
        });
        out.ids.push(v.todo.id);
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
pub(super) fn agenda(c: &Connection, today: &str, a: &Value) -> CoreResult<Results> {
    let day = a["day"].as_str().unwrap_or_default();
    let mut out = Results::new(
        format!("{day} 安排"),
        url("calendar", &[("day", Some(day))]),
    );
    let agenda = todo_service::agenda_on(c, day, today)?;
    for v in agenda
        .planned
        .into_iter()
        .chain(agenda.carried)
        .chain(agenda.child_due)
    {
        out.todo(v);
    }
    for v in agenda.special_days {
        out.special(v);
    }
    Ok(out)
}
pub(super) fn upcoming(c: &Connection, today: &str, _: &Value) -> CoreResult<Results> {
    let mut out = Results::new("最近的特殊日".into(), url("days", &[]));
    let mut rows = special_day_service::list_on(c, today)?;
    rows.retain(|v| !v.is_past);
    rows.sort_by_key(|v| v.occurrence.days_until);
    for v in rows {
        out.special(v);
    }
    Ok(out)
}
