use super::{
    decode,
    navigation::{self, detail, url},
    QueryOutcome, Refs,
};
use crate::{
    preferences,
    schedule::schedule_text,
    special_day::SpecialDayView,
    special_day_service,
    stats_service::{self, WeekStart},
    todo_service,
    todo_view::TodoView,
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
    pub(super) fn finish(self, name: &str, refs: &mut Refs, enabled: bool) -> QueryOutcome {
        let for_model = if !enabled && self.card.headline.is_none() {
            "已向用户展示查询结果。附带近期待办已关闭，不能读取内容。".into()
        } else {
            let rows = self
                .card
                .rows
                .iter()
                .enumerate()
                .map(|(i, row)| {
                    let mut v = json!({"title":row.title,"text":row.text});
                    if let Some(id) = self.ids.get(i) {
                        v["code"] = json!(refs.register(id));
                    }
                    v
                })
                .collect::<Vec<_>>();
            json!({"title":self.card.title,"headline":self.card.headline,"rows":rows,"more":self.card.more}).to_string()
        };
        QueryOutcome {
            for_model,
            card: self.card(name),
        }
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
            title: title.into(),
            text: Some(format!("{n} 件")),
            url: None,
        });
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
