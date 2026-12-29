use super::{invalid, Refs};
use crate::{
    schedule, special_day, special_day_service, sync_merge::todo_title, todo_service, CoreError,
    CoreResult,
};
use dashboard_domain::{DraftPayload, Schedule};
use rusqlite::Connection;
use serde_json::Value;
use url::form_urlencoded::Serializer;

pub(super) fn section(key: &str) -> &'static str {
    match key {
        "model" => "模型服务",
        "system" => "系统连接",
        "sync" => "同步",
        "appearance" => "外观",
        "data" => "数据",
        _ => "设置",
    }
}
pub(super) fn scope(key: &str) -> &'static str {
    match key {
        "year" => "本年",
        "month" => "本月",
        _ => "本周",
    }
}
pub(super) fn url(path: &str, pairs: &[(&str, Option<&str>)]) -> String {
    let mut s = Serializer::new(String::new());
    for (k, v) in pairs {
        if let Some(v) = v {
            s.append_pair(k, v);
        }
    }
    let query = s.finish();
    if query.is_empty() {
        format!("aiolist://{path}")
    } else {
        format!("aiolist://{path}?{query}")
    }
}
pub(super) fn detail(path: &str, id: &str) -> String {
    let id: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();
    format!("aiolist://{path}/{id}")
}
fn link(url: String, label: &str, detail: Option<String>) -> DraftPayload {
    DraftPayload::Link {
        template: "link".into(),
        url,
        label: label.into(),
        detail,
    }
}
fn only(args: &Value, keys: &[&str]) -> CoreResult<()> {
    if let Some(key) = args
        .as_object()
        .and_then(|m| m.keys().find(|k| !keys.contains(&k.as_str())))
    {
        return Err(invalid(format!(
            "此页面不接受 {key}，可用参数为 {}",
            keys.join("、")
        )));
    }
    Ok(())
}
pub(super) fn page(c: &Connection, refs: Option<&Refs>, a: &Value) -> CoreResult<DraftPayload> {
    let page = a["page"].as_str().unwrap_or_default();
    if let Some(t) = a["target"].as_str() {
        only(a, &["page", "target"])?;
        let id = match refs {
            Some(r) => r.resolve(c, t)?,
            None => t,
        };
        // 本机查找错误带有真实 ID，不能回传给模型。
        let lookup_error = |e| match e {
            CoreError::NotFound(_) | CoreError::Validation(_) if refs.is_some() => {
                invalid("代号已失效或与页面不匹配，请重新查询")
            }
            other => other,
        };
        return match page {
            "todo" => {
                let v = todo_service::show(c, id).map_err(lookup_error)?.view;
                if refs.is_some() && v.todo.id != id {
                    return Err(invalid("待办代号已失效"));
                }
                Ok(link(
                    detail(page, &v.todo.id),
                    &v.todo.title,
                    Some(super::write::time_text(&v.effective)),
                ))
            }
            "days" => {
                let v = special_day_service::show(c, id)
                    .map_err(lookup_error)?
                    .special_day;
                if refs.is_some() && v.id != id {
                    return Err(invalid("特殊日代号已失效"));
                }
                Ok(link(detail(page, &v.id), &v.name, Some(v.day)))
            }
            _ => Err(invalid("只有 todo 和 days 支持 target")),
        };
    }
    let (label, key) = match page {
        "overview" => ("总览", ""),
        "todo" => ("待办", "q"),
        "days" => ("特殊日", ""),
        "calendar" => ("日历", "day"),
        "stats" => ("统计", "scope"),
        "settings" => ("设置", "section"),
        _ => return Err(invalid("页面不存在")),
    };
    only(a, &["page", key])?;
    let Some(value) = a[key].as_str() else {
        return Ok(link(url(page, &[]), label, None));
    };
    if key == "section" {
        return Ok(link(detail(page, value), section(value), None));
    }
    if key == "day" {
        schedule::validate_day(value)?;
    }
    let subtitle = if key == "scope" { scope(value) } else { value };
    Ok(link(
        url(page, &[(key, Some(value))]),
        &format!("{label} · {subtitle}"),
        None,
    ))
}
pub(super) fn new_todo(
    title: Option<&str>,
    s: &Schedule,
    tag: Option<&str>,
    args: &Value,
    spec: &dashboard_domain::RepeatSpec,
) -> String {
    let point = |day: &Option<String>, time: &Option<String>| {
        day.as_ref().map(|d| match time {
            Some(t) => format!("{d}T{t}"),
            None => d.clone(),
        })
    };
    let start = s.start.as_ref().and_then(|p| point(&p.day, &p.time));
    let end = s.end.as_ref().and_then(|p| point(&p.day, &p.time));
    let event = args["kind"] == "event";
    let repeat = serde_json::json!(spec.repeat);
    let interval = (spec.interval != 1).then(|| spec.interval.to_string());
    let mut address = url(
        if event { "new/event" } else { "new/todo" },
        &[
            ("title", title),
            ("start", start.as_deref()),
            (if event { "end" } else { "due" }, end.as_deref()),
            ("all_day", s.all_day.then_some("1")),
            ("color", args["color"].as_str()),
            ("tag", tag),
            ("repeat", repeat.as_str().filter(|r| *r != "none")),
            ("repeat_interval", interval.as_deref()),
        ],
    );
    if !spec.weekdays.is_empty() {
        address.push_str("&repeat_weekdays=");
        address.push_str(
            &spec
                .weekdays
                .iter()
                .map(u8::to_string)
                .collect::<Vec<_>>()
                .join(","),
        );
    }
    let mut extra = Serializer::new(String::new());
    if let Some(values) = args["reminders"].as_array().filter(|v| !v.is_empty()) {
        extra.append_pair(
            "remind",
            &values
                .iter()
                .map(Value::to_string)
                .collect::<Vec<_>>()
                .join(","),
        );
    }
    for (key, param) in [("links", "link"), ("children", "child")] {
        for v in args[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            extra.append_pair(param, v);
        }
    }
    for k in ["location", "notes"] {
        if let Some(v) = args[k].as_str() {
            extra.append_pair(k, v);
        }
    }
    append(address, extra.finish())
}
fn append(mut base: String, extra: String) -> String {
    if !extra.is_empty() {
        base.push(if base.contains('?') { '&' } else { '?' });
        base.push_str(&extra);
    }
    base
}
pub(super) fn new_special(a: &Value) -> String {
    let base = url(
        "new/special-day",
        &[
            ("kind", a["kind"].as_str()),
            ("name", a["name"].as_str().map(str::trim)),
            ("day", a["day"].as_str()),
            ("repeat", a["repeat"].as_str()),
            ("color", a["color"].as_str()),
            ("notes", a["notes"].as_str()),
        ],
    );
    let mut extra = Serializer::new(String::new());
    if let Some(values) = a["reminders"].as_array() {
        if values.is_empty() {
            extra.append_pair("remind", "none");
        }
        for v in values {
            extra.append_pair(
                "remind",
                &format!(
                    "{}@{}",
                    v["days_before"],
                    v["time"].as_str().unwrap_or_default()
                ),
            );
        }
    }
    append(base, extra.finish())
}
pub(super) fn new_panel(c: &Connection, _: Option<&Refs>, a: &Value) -> CoreResult<DraftPayload> {
    let mut args = a.clone();
    let a = &mut args;
    if a["type"] == "todo" || a["type"] == "event" {
        if a["type"] == "event" {
            if a.get("kind").is_some() && a["kind"] != "event" {
                return Err(invalid("日程面板的 kind 只能是 event"));
            }
            a["kind"] = serde_json::json!("event");
        }
        super::write::normalize_todo(a)?;
        only(
            a,
            &[
                "type",
                "title",
                "schedule",
                "repeat",
                "repeat_interval",
                "repeat_weekdays",
                "location",
                "notes",
                "kind",
                "color",
                "reminders",
                "children",
                "links",
                "tag",
            ],
        )?;
        let title = a["title"].as_str().map(todo_title).transpose()?;
        let s = super::write::create_schedule(a, true)?;
        let mut spec = super::write::new_rule(a)?;
        let (spec, s) = if s == Schedule::default() {
            // 空面板尚无起点，保留单选的周几，待保存时再定位。
            crate::repeat::validate_spec(&spec)?;
            spec.weekdays.sort_unstable();
            spec.weekdays.dedup();
            (spec, s)
        } else {
            crate::repeat::normalize(spec, s, false)?
        };
        let tag = a["tag"]
            .as_str()
            .map(|name| {
                crate::tag_service::list(c)?
                    .into_iter()
                    .find(|t| t.name.to_lowercase() == name.trim().to_lowercase())
                    .map(|t| t.id)
                    .ok_or_else(|| invalid("面板只能预填已有标签，请查 tag.list"))
            })
            .transpose()?;
        Ok(link(
            new_todo(title.as_deref(), &s, tag.as_deref(), a, &spec),
            title.as_deref().unwrap_or(if a["kind"] == "event" {
                "新建日程"
            } else {
                "新建待办"
            }),
            (s != Schedule::default()).then(|| super::write::time_text(&s)),
        ))
    } else {
        only(
            a,
            &[
                "type",
                "kind",
                "name",
                "day",
                "repeat",
                "reminders",
                "color",
                "notes",
            ],
        )?;
        if matches!(a["kind"].as_str(), Some("todo" | "event")) {
            return Err(invalid("请选择特殊日类型"));
        }
        super::write::normalize_special(a)?;
        if !matches!(a["repeat"].as_str(), None | Some("yearly" | "none")) {
            return Err(invalid("特殊日只能选择每年重复或不重复"));
        }
        let title = a["name"].as_str().map(special_day::name).transpose()?;
        if let Some(d) = a["day"].as_str() {
            schedule::validate_day(d)?;
        }
        Ok(link(
            new_special(a),
            title.as_deref().unwrap_or("新建特殊日"),
            a["day"].as_str().map(str::to_owned),
        ))
    }
}
