use super::*;
use crate::actions::{
    catalog,
    exceptions::{exceptions, Layer},
};

impl Results {
    pub(super) fn info(&mut self, title: impl Into<String>, text: impl Into<String>) {
        if self.card.rows.len() >= 20 {
            self.card.more += 1;
            return;
        }
        self.card.rows.push(ResultRow {
            title: title.into(),
            text: Some(text.into()),
            tag: None,
            url: None,
        });
    }
}
fn notes(s: &str) -> String {
    if s.chars().count() > 500 {
        format!("{}…（备注已截断）", s.chars().take(500).collect::<String>())
    } else {
        s.into()
    }
}
pub(in crate::actions) fn todo_show(c: &Connection, _: &str, a: &Value) -> CoreResult<Results> {
    let d = todo_service::show(c, a["target"].as_str().unwrap_or_default())?;
    let v = d.view;
    let t = &v.todo;
    let tag = tag_service::list(c)?
        .into_iter()
        .find(|g| Some(&g.id) == t.tag_id.as_ref())
        .map(|g| g.name);
    let mut out = Results::new(t.title.clone(), detail("todo", &t.id));
    let comments = notes(&t.notes);
    out.info("类型", format!("{} · {}", kind_name(t.kind), status(&v)));
    out.info(
        if t.kind == TodoKind::Todo {
            "到期"
        } else {
            "时间"
        },
        time_text(&v.effective),
    );
    if let Some(color) = &t.color {
        out.info(
            "颜色",
            super::super::write::display("color", &json!(color), false)?.text,
        );
    }
    out.info(
        "提醒",
        crate::actions::write::reminder(&json!(t.reminders), &v.effective),
    );
    let spec = t.repeat_spec();
    out.info("重复", crate::repeat::text(&spec));
    out.info("地点", &t.location);
    out.info("备注", &comments);
    out.info("标签", tag.as_deref().unwrap_or("没有标签"));
    out.info("图片", format!("{} 张", v.image_count));
    let parent = match &t.parent_id {
        Some(id) => Some(todo_service::get_todo(c, id)?.title),
        None => None,
    };
    if let Some(title) = &parent {
        out.info("父任务", title);
    }
    let mut children = vec![];
    for child in v.children {
        let mut data = todo_data(&child);
        let t = child.todo;
        out.info(
            &t.title,
            if t.status == TodoStatus::Done {
                "子任务 · 已完成"
            } else {
                "子任务 · 未完成"
            },
        );
        out.child_ids.push(t.id);
        data["title"] = json!(t.title);
        data["status"] = json!(t.status);
        children.push(data);
    }
    let mut links = vec![];
    for link in d.attachments {
        if let Some(url) = link.meta.url {
            out.info(link.meta.title.as_deref().unwrap_or("链接"), &url);
            links.push(json!({"title":link.meta.title,"url":url}));
        }
    }
    out.extra = json!({"status":t.status,"schedule":v.effective,"kind":t.kind,"color":t.color,"reminders":t.reminders,"remind_times":v.remind_times,"event_state":v.event_state,"is_overdue":v.is_overdue,"notes":comments,"location":t.location,"tag":tag,"parent":parent,"children":children,"links":links,"image_count":v.image_count});
    crate::actions::write::repeat_args(&mut out.extra, &spec);
    Ok(out)
}
pub(in crate::actions) fn special_show(c: &Connection, _: &str, a: &Value) -> CoreResult<Results> {
    let v = special_day_service::show(c, a["target"].as_str().unwrap_or_default())?;
    let d = v.special_day;
    let mut out = Results::new(d.name.clone(), detail("days", &d.id));
    out.extra = json!({"kind":d.kind,"name":d.name,"day":d.day,"repeat":d.repeat,"reminders":d.reminders,"color":d.color,"notes":notes(&d.notes),"home":v.home_position.is_some(),"occurrence":v.occurrence});
    for key in [
        "kind",
        "day",
        "repeat",
        "reminders",
        "color",
        "notes",
        "home",
    ] {
        let f = crate::actions::write::display(key, &out.extra[key], false)?;
        out.info(f.label, f.text);
    }
    Ok(out)
}
pub(in crate::actions) fn completed(c: &Connection, today: &str, a: &Value) -> CoreResult<Results> {
    let (day, to) = range(a)?;
    let mut out = Results::new(format!("{day} 至 {to} 已完成"), url("stats", &[]));
    let tags = tag_service::list(c)?;
    for row in stats_service::completed_on(c, day, to, today)? {
        let tag = tags
            .iter()
            .find(|t| Some(&t.id) == row.tag_id.as_ref())
            .map(|t| &t.name);
        if a["tag"]
            .as_str()
            .is_some_and(|name| tag.map(String::as_str) != Some(name.trim()))
        {
            continue;
        }
        let planned = row
            .occurrence_day
            .as_ref()
            .map(|d| format!(" · 计划日 {d}"))
            .unwrap_or_default();
        if out.card.rows.len() < 20 {
            let t = todo_service::get_todo(c, &row.id)?;
            // 这里是历史完成项，不能用重复系列「下一次」的状态和提醒时刻。
            out.row_details.push(json!({"completed_day":row.completed_day,"occurrence_day":row.occurrence_day,"tag":tag,
                "kind":row.kind,"event_state":(row.kind==TodoKind::Event).then_some("ended"),"color":t.color,"reminders":t.reminders,"remind_times":[]}));
        }
        out.push(
            "todo",
            row.id,
            row.title,
            format!(
                "{} · {} {}{planned}",
                if row.kind == TodoKind::Event {
                    "日程 · 已结束"
                } else {
                    "待办 · 已完成"
                },
                row.completed_day,
                row.completed_time
            ),
            None,
        );
    }
    Ok(out)
}
pub(in crate::actions) fn tags(c: &Connection, _: &str, _: &Value) -> CoreResult<Results> {
    let mut out = Results::new("标签".into(), url("todo", &[]));
    for tag in tag_service::list(c)? {
        out.info(tag.name, tag.color);
    }
    Ok(out)
}
pub(in crate::actions) fn settings(c: &Connection, _: &str, _: &Value) -> CoreResult<Results> {
    let mut out = Results::new("当前设置".into(), url("settings", &[]));
    let mut current = preferences::current(c)?;
    if let Some(map) = current.as_object_mut() {
        // 助手目前只在本机运行，存着的取值不起作用，说出来会误导。
        map.remove("assistant_host");
        for (k, v) in map {
            let f = crate::actions::write::preference_field(k, v);
            out.info(f.label, f.text);
        }
    }
    out.extra = json!({"settings":current});
    Ok(out)
}
pub(in crate::actions) fn sync(c: &Connection, _: &str, _: &Value) -> CoreResult<Results> {
    let mut out = Results::new("同步状态".into(), url("settings/sync", &[]));
    let s = crate::sync_service::status(c)?;
    out.info("待同步", format!("{} 项", s.pending_count));
    out.info(
        "上次成功",
        s.last_success_at.as_deref().unwrap_or("暂无记录"),
    );
    out.info(
        "上次错误",
        if s.last_error.is_some() {
            "同步失败，请查看同步设置"
        } else {
            "无"
        },
    );
    out.extra = json!({"pending_count":s.pending_count,"last_success_at":s.last_success_at,"has_error":s.last_error.is_some()});
    Ok(out)
}
pub(in crate::actions) fn capabilities(_: &Connection, _: &str, _: &Value) -> CoreResult<Results> {
    let mut out = Results::new("助手能力".into(), String::new());
    out.card.url = None;
    for (category, label) in [
        ("write", "能做 · 提议后由你确认"),
        ("read", "能做 · 查询"),
        ("link", "能做 · 打开面板"),
        ("sensitive", "只能引导你操作"),
    ] {
        out.info(
            label,
            catalog()
                .iter()
                .filter(|a| a.category == category)
                .map(|a| a.label)
                .collect::<Vec<_>>()
                .join("、"),
        );
    }
    // 要让用户一次看全，不受结果卡 20 行的限制。
    for e in exceptions().iter().filter(|e| e.layer == Layer::Assistant) {
        out.card.rows.push(ResultRow {
            title: format!("做不了：{}", e.title),
            text: Some(e.reason.into()),
            tag: None,
            url: None,
        });
    }
    Ok(out)
}
