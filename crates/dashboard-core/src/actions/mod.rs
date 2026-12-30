//! 工具、命令行与确认流程共用动作清单。
pub(crate) mod calendar;
pub mod exceptions;
pub use calendar::install_calendar;
mod labels;
mod navigation;
mod read;
mod write;

use crate::{
    assistant_draft::TodoBrief, assistant_service, context_service::local_today, preferences,
    sync_merge::Author, todo_service, CoreError, CoreResult,
};
pub use assistant_service::{Proposal, Proposed};
use dashboard_domain::{Actor, CardItem, DraftPayload, ResultCard, UndoItem};
use dashboard_storage::with_snapshot;
pub use labels::action_label;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::LazyLock};

#[derive(Debug, Clone)]
pub struct Refs {
    pub today: String,
    pub enabled: bool,
    codes: HashMap<String, String>,
    next: usize,
    events: HashMap<String, calendar::EventRef>,
}
pub fn new_refs(brief: &TodoBrief) -> Refs {
    Refs {
        today: brief.today.clone(),
        enabled: brief.enabled,
        codes: brief
            .items
            .iter()
            .filter(|_| brief.enabled)
            .map(|i| (i.code.clone(), i.id.clone()))
            .collect(),
        next: 1,
        events: HashMap::new(),
    }
}
impl Refs {
    pub(crate) fn code(&self, id: &str) -> Option<&str> {
        self.codes
            .iter()
            .find(|(_, v)| v.as_str() == id)
            .map(|(k, _)| k.as_str())
    }
    fn register(&mut self, id: &str) -> String {
        if let Some(code) = self.code(id) {
            return code.into();
        }
        let code = format!("s{}", self.next);
        self.next += 1;
        self.codes.insert(code.clone(), id.into());
        code
    }
    pub(crate) fn enabled_now(&self, c: &Connection) -> CoreResult<bool> {
        Ok(self.enabled && self.today == local_today() && assistant_service::include_todos(c)?)
    }
    fn resolve(&self, c: &Connection, target: &str) -> CoreResult<&str> {
        if !self.enabled_now(c)? {
            return Err(invalid("请开启附带近期待办并刷新清单"));
        }
        self.codes
            .get(target)
            .map(String::as_str)
            .ok_or_else(|| invalid("target 只能用清单或查询返回的代号，如 t1、s1"))
    }
}

fn invalid(s: impl Into<String>) -> CoreError {
    CoreError::Validation(s.into())
}
fn decode<T: serde::de::DeserializeOwned>(v: &Value) -> CoreResult<T> {
    serde_json::from_value(v.clone()).map_err(|e| invalid(format!("参数格式不正确：{e}")))
}

#[derive(Debug, Clone, Serialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

#[derive(Debug)]
pub struct QueryOutcome {
    pub for_model: String,
    pub card: ResultCard,
}

type Prepare = fn(&Connection, &str, Value, &mut write::NewTags) -> CoreResult<CardItem>;
type Apply = fn(&Connection, &CardItem, Author<'_>) -> CoreResult<(Value, UndoItem)>;
type Undo = fn(&Connection, &CardItem, &UndoItem, Author<'_>) -> CoreResult<Option<String>>;

#[derive(Clone, Copy)]
enum Handler {
    Calendar,
    PhoneQuery,
    Write(Prepare, Apply, Undo),
    Read(fn(&Connection, &str, &Value) -> CoreResult<read::Results>),
    Link(fn(&Connection, Option<&Refs>, &Value) -> CoreResult<DraftPayload>),
    /// 标题、说明、地址、按钮文字
    Blocked(&'static str, &'static str, &'static str, &'static str),
}
#[derive(Serialize)]
pub struct Action {
    pub name: String,
    pub label: &'static str,
    pub description: String,
    pub parameters: Value,
    pub category: &'static str,
    #[serde(skip)]
    handler: Handler,
}
fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})
}
static ACTIONS: LazyLock<Vec<Action>> = LazyLock::new(|| {
    use Handler::*;
    let mut list = vec![];
    let mut add =
        |name: &str, description: &str, properties: Value, required: &[&str], handler: Handler| {
            let category = match handler {
                Write(..) | Calendar => "write",
                Read(_) | PhoneQuery => "read",
                Link(_) => "link",
                Blocked(..) => "sensitive",
            };
            list.push(Action {
                name: name.into(),
                label: action_label(name).unwrap_or_default(),
                description: description.into(),
                parameters: object(properties, required),
                category,
                handler,
            });
        };
    let text = json!({"type":"string","minLength":1});
    let day = json!({"type":"string","format":"date"});
    let scope = json!({"type":"string","enum":["week","month","year"]});
    let kind = json!({"type":"string","enum":["birthday","anniversary","countdown"]});
    let repeat = json!({"type":"string","enum":["yearly","none"]});
    let todo_repeat = json!({"type":"string","enum":["none","daily","weekly","monthly","yearly"]});
    let interval =
        json!({"type":"integer","minimum":1,"maximum":99,"description":"重复间隔，默认 1"});
    let weekdays = json!({"type":"array","items":{"type":"integer","minimum":1,"maximum":7},"description":"仅 weekly，周一为 1、周日为 7，工作日填 [1,2,3,4,5]，空数组跟随第一天"});
    let time = json!({"type":["string","null"],"pattern":"^([01][0-9]|2[0-3]):[0-5][0-9]$"});
    let date = json!({"type":["string","null"],"format":"date"});
    let todo_kind = json!({"type":"string","enum":["todo","event"]});
    let mut start = object(json!({"day":date,"time":time}), &[]);
    let mut end = object(json!({"day":date,"time":time}), &[]);
    start["type"] = json!(["object", "null"]);
    end["type"] = start["type"].clone();
    let mut schedule = object(
        json!({"start":start,"end":end,"all_day":{"type":"boolean"}}),
        &[],
    );
    schedule["type"] = json!(["object", "null"]);
    let tag = json!({"type":["string","null"],"minLength":1,"maxLength":20,"description":"标签名称，不能用编号"});
    let nullable = json!({"type":["string","null"],"minLength":1});
    let tag_name = json!({"type":"string","minLength":1,"maxLength":20});
    let remind = json!({"type":["array","null"],"maxItems":5,"items":{"type":"integer","minimum":0,"maximum":crate::schedule::REMIND_MAX},"description":"提前分钟，最多 5 个，0 准时。新建省略不提醒，修改省略不改，[] 或 null 清空"});
    let strings = json!({"type":"array","items":text,"minItems":1});
    let reminders = json!({"type":["array","null"],"maxItems":5,"items":object(json!({"days_before":{"type":"integer","minimum":0,"maximum":30},"time":{"type":"string","pattern":"^([01][0-9]|2[0-3]):[0-5][0-9]$"}}), &["days_before","time"])});
    let boolean = json!({"type":"boolean"});
    let color = json!({"type":"string","description":"颜色中文名或 #RRGGBB"});
    add(
        "connector.list",
        "查看连接和开启状态",
        json!({}),
        &[],
        PhoneQuery,
    );
    add(
        "system_calendar.agenda",
        "查询系统日程 {day,to?} 最多 31 天。日程代号用于修改、转换或删除。",
        json!({"day":day,"to":day}),
        &["day"],
        PhoneQuery,
    );
    add(
        "reminder.upcoming",
        "接下来会弹的提醒 {limit?}",
        json!({"limit":{"type":"integer","minimum":1,"maximum":100}}),
        &[],
        PhoneQuery,
    );
    for (name, description) in [
        (
            "system_calendar.export",
            "把日程或特殊日写进系统日历 {targets:日程或特殊日代号数组}",
        ),
        ("system_calendar.to_todo", "转成待办 {targets:日程代号数组}"),
        (
            "system_calendar.delete",
            "删除系统日程 {targets:日程代号数组}，重复时只删本次",
        ),
    ] {
        add(
            name,
            description,
            json!({"targets":strings}),
            &["targets"],
            Calendar,
        );
    }
    add(
        "system_calendar.edit",
        "修改系统日程 {target:日程代号,title?,location?,schedule?,reminders?}，重复时只改本次",
        json!({"target":text,"title":{"type":"string","minLength":1,"maxLength":500},"location":nullable,"schedule":schedule,"reminders":remind}),
        &["target"],
        Calendar,
    );
    let create = Write(write::todo, write::apply_todo, write::undo_todo);
    add(
        "todo.create",
        "新建待办或新建日程 {title, kind?:todo|event, color?:日程颜色, schedule?, repeat?:none|daily|weekly|monthly|yearly, repeat_interval?:1–99, repeat_weekdays?:周一至周日用 1–7 的数组, tag?:标签名, reminders?:提前分钟数组（省略不提醒，[] 或 null 明确关闭）, remind_alarm?:布尔, notes?, location?, links?:[网址], children?:[子任务标题], parent?:父任务代号}，parent 和 children 互斥，重复时给出第一次的日期，工作日用 weekly 加 [1,2,3,4,5]",
        json!({"title":text,"schedule":schedule,"repeat":todo_repeat,"repeat_interval":interval,"repeat_weekdays":weekdays,"tag":tag,"kind":todo_kind,"color":color,"reminders":remind,"remind_alarm":boolean,"notes":text,"location":text,"links":strings,"children":strings,"parent":text}),
        &["title"],
        create,
    );
    add(
        "todo.update",
        "修改待办或日程，可把待办改成日程或改回待办、设多个提醒 {target, kind?:todo|event, color?:日程颜色, title?, schedule?, repeat?:none|daily|weekly|monthly|yearly, repeat_interval?:1–99, repeat_weekdays?:周一至周日用 1–7 的数组, tag?:标签名, reminders?:提前分钟数组（省略不改，[] 或 null 清空）, remind_alarm?:布尔, notes?, location?, add_links?:[网址]}，省略不改，null 清除时间、标签、备注或地点，none 停止重复，改时间影响以后每一次。给 repeat 替换整个规则，单给间隔或周几只改该项。工作日用 weekly 加 [1,2,3,4,5]",
        json!({"target":text,"title":text,"schedule":schedule,"repeat":todo_repeat,"repeat_interval":interval,"repeat_weekdays":weekdays,"tag":tag,"kind":todo_kind,"color":color,"reminders":remind,"remind_alarm":boolean,"notes":nullable,"location":nullable,"add_links":strings}),
        &["target"],
        create,
    );
    add(
        "todo.complete",
        "完成待办 {target}，重复待办只完成今天该做的那次，不能连带完成子任务",
        json!({"target":text}),
        &["target"],
        create,
    );
    add(
        "todo.reopen",
        "取消完成 {target, day?}，从 stats.completed 取代号，重复待办必填该次计划日 day",
        json!({"target":text,"day":day}),
        &["target"],
        create,
    );
    let special = Write(write::special, write::apply_special, write::undo_special);
    add(
        "special_day.create",
        "新建特殊日 {kind:birthday|anniversary|countdown, name, day, repeat?:yearly|none, reminders?:[{days_before,time:HH:MM}], color?, notes?}，省略提醒用默认，[] 或 null 不提醒",
        json!({"kind":kind,"name":text,"day":day,"repeat":repeat,"reminders":reminders,"color":color,"notes":text}),
        &["kind", "name", "day"],
        special,
    );
    add("special_day.update","修改特殊日 {target,name?,day?,repeat?:yearly|none,reminders?:[{days_before,time:HH:MM}],color?,notes?,home?:布尔}，null 清除备注或提醒，[] 不提醒",json!({"target":text,"name":text,"day":day,"repeat":repeat,"reminders":reminders,"color":color,"notes":nullable,"home":boolean}),&["target"],special);
    let tags = Write(write::tag, write::apply_tag_action, write::undo_tag);
    add(
        "tag.create",
        "新建标签 {name,color?}，不能重名",
        json!({"name":tag_name,"color":color}),
        &["name"],
        tags,
    );
    add(
        "tag.update",
        "修改标签 {tag:现在的名称,name?,color?}",
        json!({"tag":tag_name,"name":tag_name,"color":color}),
        &["tag"],
        tags,
    );
    let mut prefs = json!({});
    for key in [
        "theme",
        "accent",
        "week_start",
        "late_reminder",
        "reminder_show_title",
        "hold_to_talk",
    ] {
        prefs[key] = json!({"enum":preferences::options(key)});
    }
    add(
        "settings.update",
        concat!(
            "修改设置，至少一项 {theme?:light|dark|system, accent?:green|blue|amber|graphite, ",
            "week_start?:0周一或6周日, late_reminder?:布尔, reminder_show_title?:布尔, hold_to_talk?:布尔（长按小球说话）}"
        ),
        prefs,
        &[],
        Write(write::settings, write::apply_settings, write::undo_settings),
    );
    add(
        "open.page",
        concat!(
            "打开页面 {page:overview|todo|calendar|stats|days|settings}，",
            "todo 可加 q 或 target，days 可加 target，calendar 可加 day，",
            "stats 可加 scope:week|month|year，settings 可加 section:model|sync|appearance|data|system"
        ),
        json!({
            "page":{"enum":["overview","todo","calendar","stats","days","settings"]},
            "q":text,"target":text,"day":day,"scope":scope,
            "section":{"enum":["model","sync","appearance","data","system"]}
        }),
        &["page"],
        Link(navigation::page),
    );
    add(
        "open.new",
        concat!("打开新建面板不保存 {type:todo|event,title?,color?,schedule?,repeat?:none|daily|weekly|monthly|yearly,repeat_interval?:1–99,repeat_weekdays?:周一至周日用 1–7 的数组,tag?,reminders?:提前分钟数组,notes?,location?,links?,children?}，工作日用 weekly 加 [1,2,3,4,5]。或 ",
                "{type:special_day,kind?:birthday|anniversary|countdown,name?,day?,repeat?:yearly|none,reminders?,color?,notes?}，参数同新建"),
        json!({
            "type":{"enum":["todo","event","special_day"]},"title":text,"schedule":schedule,
            "kind":{"enum":["todo","event","birthday","anniversary","countdown"]},"name":text,"day":day,"repeat":todo_repeat,"repeat_interval":interval,"repeat_weekdays":weekdays,"tag":tag_name,"notes":text,"location":text,"links":strings,"children":strings,"reminders":{"anyOf":[remind,reminders]},"color":color
        }),
        &["type"],
        Link(navigation::new_panel),
    );
    add(
        "stats.summary",
        "统计摘要 {scope?:week|month|year,anchor?:日期,rolling?:布尔}，滚动窗口与 anchor 互斥，默认本周。可查哪天或哪个月完成最多、标签分布和连续天数。",
        json!({"scope":scope,"anchor":day,"rolling":boolean}),
        &[],
        Read(read::stats),
    );
    add(
        "todo.list",
        "列未完成的顶层待办或未结束的日程 {kind?:todo|event（默认 todo）, scope?:untagged|all|overdue|undated, tag?:标签名, offset?:从0起的整数}，给 tag 或 kind=event 默认 all，否则默认只列没有标签的，最多30条，total 为总数，more 为剩余条数",
        json!({"kind":todo_kind,"scope":{"type":"string","enum":["untagged","all","overdue","undated"]},"tag":tag_name,"offset":{"type":"integer","minimum":0,"default":0}}),
        &[],
        Read(read::list),
    );
    add(
        "todo.search",
        "搜未完成待办和日程 {q:关键词}",
        json!({"q":text}),
        &["q"],
        Read(read::search),
    );
    add(
        "day.agenda",
        "待办、日程和特殊日 {day:YYYY-MM-DD,to?:结束日}，含首尾最多 31 天",
        json!({"day":day,"to":day}),
        &["day"],
        Read(read::agenda),
    );
    add(
        "special_day.upcoming",
        "最近的特殊日 {past?:布尔}，true 查已过去的",
        json!({"past":boolean}),
        &[],
        Read(read::upcoming),
    );
    add(
        "todo.show",
        "待办或日程详情 {target:代号}，含子任务代号和链接",
        json!({"target":text}),
        &["target"],
        Read(read::todo_show),
    );
    add(
        "special_day.show",
        "特殊日详情 {target:代号}",
        json!({"target":text}),
        &["target"],
        Read(read::special_show),
    );
    add(
        "stats.completed",
        "已完成待办、已结束日程和代号 {day,to?,tag?:标签名}，含首尾最多 31 天，重复待办另列计划日",
        json!({"day":day,"to":day,"tag":tag_name}),
        &["day"],
        Read(read::completed),
    );
    add(
        "tag.list",
        "查看所有标签 {}",
        json!({}),
        &[],
        Read(read::tags),
    );
    add(
        "settings.get",
        "查看当前设置 {}",
        json!({}),
        &[],
        Read(read::settings),
    );
    add(
        "sync.status",
        "查看同步状态 {}",
        json!({}),
        &[],
        Read(read::sync),
    );
    add(
        "capabilities.list",
        "查看能做的事和做不了的原因 {}",
        json!({}),
        &[],
        Read(read::capabilities),
    );
    add(
        "model_key.manage",
        "管理模型密钥 {}，只提示",
        json!({}),
        &[],
        Blocked(
            "密钥只能你自己填",
            "请到模型服务页管理密钥，不要在对话中发送密钥。",
            "aiolist://settings/model",
            "模型服务",
        ),
    );
    add(
        "sync_account.manage",
        "管理同步账号 {}，只提示",
        json!({}),
        &[],
        Blocked(
            "同步账号需要你本人管理",
            "请到同步设置中查看或更改。",
            "aiolist://settings/sync",
            "同步",
        ),
    );
    add(
        "data.clear",
        "清空或批量删除数据 {}，只提示",
        json!({}),
        &[],
        Blocked(
            "清空数据需要你本人操作",
            "应用里还没有一键清空，可以到待办页自己删除。",
            "aiolist://todo",
            "待办",
        ),
    );
    list
});
pub fn catalog() -> &'static [Action] {
    &ACTIONS
}

fn find(name: &str) -> CoreResult<&'static Action> {
    catalog()
        .iter()
        .find(|a| a.name == name)
        .ok_or_else(|| invalid(format!("未知动作 {name}，请使用清单里的名称")))
}

impl Action {
    fn check(&self, args: &Value) -> CoreResult<()> {
        if matches!(
            self.name.as_str(),
            "todo.create" | "todo.update" | "open.new"
        ) {
            if args["schedule"]["start"].get("period").is_some() {
                return Err(invalid("时段已经去掉，请填写具体钟点"));
            }
            if args.get("remind_minutes").is_some() {
                return Err(invalid(
                    "remind_minutes 已去掉，请用 reminders 提前分钟数组",
                ));
            }
        }
        check_value(&self.name, args, &self.parameters)
    }
}
fn check_value(k: &str, v: &Value, rule: &Value) -> CoreResult<()> {
    if let Some(values) = rule["enum"].as_array() {
        if !values.contains(v) {
            return Err(invalid(format!("{k} 请从 {} 中选择", rule["enum"])));
        }
    }
    let kind = &rule["type"];
    let accepts = |s: &str| kind == s || kind.as_array().is_some_and(|a| a.iter().any(|x| x == s));
    if kind.is_null() || v.is_null() && accepts("null") {
        return Ok(());
    }
    if accepts("object") {
        let map = v
            .as_object()
            .ok_or_else(|| invalid(format!("{k} 请传键值对象")))?;
        if let Some(keys) = rule["required"].as_array() {
            for key in keys.iter().filter_map(Value::as_str) {
                if !map.contains_key(key) {
                    return Err(invalid(format!("{k} 缺少参数 {key}，请补全")));
                }
            }
        }
        for (key, value) in map {
            let prop = rule["properties"]
                .get(key)
                .ok_or_else(|| invalid(format!("{k} 不接受参数 {key}，请移除")))?;
            if k == "open.new" && key == "reminders" {
                let special = usize::from(v["type"] == "special_day");
                check_value(key, value, &prop["anyOf"][special])?;
            } else {
                check_value(key, value, prop)?;
            }
        }
    } else if accepts("integer") {
        let min = rule["minimum"].as_i64().unwrap_or_default();
        let max = rule["maximum"].as_i64().unwrap_or(i64::MAX);
        if v.as_i64().is_none_or(|n| !(min..=max).contains(&n)) {
            return Err(invalid(format!("{k} 请填 {min}–{max} 的整数")));
        }
    } else if accepts("boolean") && !v.is_boolean() {
        return Err(invalid(format!("{k} 请传 true 或 false")));
    } else if accepts("array") {
        let values = v
            .as_array()
            .ok_or_else(|| invalid(format!("{k} 请传数组")))?;
        if values.is_empty() && rule["minItems"] == 1 {
            return Err(invalid(format!("{k} 请至少填一项")));
        }
        for x in values {
            check_value(k, x, &rule["items"])?;
        }
    } else if accepts("string") {
        let s = v
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| invalid(format!("{k} 请传非空文字")))?;
        if let Some(max) = rule["maxLength"].as_u64() {
            if s.trim().chars().count() as u64 > max {
                return Err(invalid(format!("{k} 请缩短到 {max} 字以内")));
            }
        }
        if rule["format"] == "date" {
            crate::schedule::validate_day(s)?;
        }
    }
    Ok(())
}

const PROPOSE: &str = concat!(
    "提出 1–30 个写入动作，或单个跳转或敏感动作。不能混合。say 可写卡片上方一句话。",
    "仅用户明确要求打开时 direct=true。target 只用 t1、s1 等代号。日期 YYYY-MM-DD。",
    "parent 也用代号。待办和日程仅用户明确要求才填 reminders，没提就省略。要提醒或闹钟但没说提前多久填 [0]，取消填 []。可设多个提醒，如 [0,15,1440]，0 准时，最多 5 个 0–527040 的整数。链接用 http 或 https。特殊日提醒 [] 或 null 为不提醒。",
    "颜色用 #RRGGBB，日程和特殊日也可填暖金、玫红、藤紫、湖蓝、青玉、石墨，标签可填湖蓝、琥珀、藤紫、玫红、橄榄、青绿。",
    "tag 填一个标签名称（1–20 字），优先用已有标签，一张卡片最多 6 个新标签。归类时每条 todo.update 只填 target 和 tag。",
    r#"schedule 示例 {"start":{"day":"2026-12-31","time":"09:00"},"end":{"day":"2026-12-31","time":"10:00"}}"#,
    "，日期和时间都没提才省略 schedule。待办到期填 schedule.end，「某天前」只填 schedule.end.day，日程只说了开始时间就只填 start，全天日程加 all_day:true 且不填时刻。日程不用勾。"
);

fn tool(query: bool) -> ToolSpec {
    let (name, intro) = if query {
        ("query", "查询用户已有的内容，返回代号供后续使用。新建、修改、打开页面用 propose。日期 YYYY-MM-DD。")
    } else {
        ("propose", PROPOSE)
    };
    let mut description = intro.to_owned();
    let mut names = vec![];
    for a in catalog()
        .iter()
        .filter(|a| matches!(a.handler, Handler::Read(_) | Handler::PhoneQuery) == query)
    {
        description.push_str(&format!("\n{} {}", a.name, a.description));
        names.push(&a.name);
    }
    let call = object(
        json!({"action":{"type":"string","enum":names},"args":{"type":"object"}}),
        &["action", "args"],
    );
    let parameters = if query {
        call
    } else {
        object(
            json!({
                "actions":{"type":"array","minItems":1,"maxItems":30,"items":call},
                "say":{"type":"string"},"direct":{"type":"boolean"}
            }),
            &["actions"],
        )
    };
    ToolSpec {
        name: name.into(),
        description,
        parameters,
    }
}

pub fn tool_specs() -> Vec<ToolSpec> {
    vec![tool(true), tool(false)]
}

pub fn action_tool_specs() -> Vec<ToolSpec> {
    let mut list = catalog()
        .iter()
        .map(|a| ToolSpec {
            name: a.name.replace('.', "_"),
            description: a.description.clone(),
            parameters: a.parameters.clone(),
        })
        .collect::<Vec<_>>();
    list.push(ToolSpec {
        name: "say".into(),
        description: "回复用户 {text}".into(),
        parameters: object(json!({"text":{"type":"string"}}), &["text"]),
    });
    list
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Call {
    action: String,
    args: Value,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    actions: Vec<Call>,
    say: Option<String>,
    #[serde(default)]
    direct: bool,
}

pub(crate) fn prepare(
    c: &Connection,
    refs: &Refs,
    data: Value,
) -> CoreResult<(DraftPayload, Option<String>, bool)> {
    if !data.is_object()
        || data["actions"]
            .as_array()
            .is_some_and(|a| a.iter().any(|v| !v.is_object()))
    {
        return Err(invalid("请传 {actions:[{action,args}]}"));
    }
    let Request {
        actions,
        say,
        direct,
    } = decode(&data)?;
    let n = actions.len();
    if !(1..=30).contains(&n) {
        return Err(invalid("请提出 1–30 个动作"));
    }
    let mut items = vec![];
    let mut new_tags = vec![];
    for Call { action, args } in actions {
        let a = find(&action)?;
        a.check(&args)?;
        match a.handler {
            Handler::Read(_) | Handler::PhoneQuery => return Err(invalid("查询动作请使用 query")),
            Handler::Write(f, ..) => {
                items.push(prepare_write(c, Some(refs), a, f, args, &mut new_tags)?)
            }
            _ if n != 1 => {
                return Err(invalid(
                    "跳转和敏感动作必须单独提出，混合时请只保留写入动作",
                ))
            }
            Handler::Calendar => {
                return Ok((calendar::prepare(c, refs, &action, &args)?, None, false))
            }
            Handler::Link(f) => return Ok((f(c, Some(refs), &args)?, say, direct)),
            Handler::Blocked(title, reason, url, label) => {
                return Ok((
                    DraftPayload::Blocked {
                        template: "blocked".into(),
                        title: Some(title.into()),
                        reason: reason.into(),
                        url: url.into(),
                        label: label.into(),
                    },
                    say,
                    false,
                ))
            }
        }
    }
    crate::assistant_draft::check_items(&items)?;
    Ok((
        DraftPayload::Items {
            template: if n == 1 { "single" } else { "list" }.into(),
            items,
        },
        say,
        false,
    ))
}
fn prepare_write(
    c: &Connection,
    refs: Option<&Refs>,
    a: &Action,
    f: Prepare,
    mut args: Value,
    new_tags: &mut write::NewTags,
) -> CoreResult<CardItem> {
    resolve_targets(c, refs, &a.name, &mut args)?;
    f(c, &a.name, args, new_tags)
}

fn resolve_targets(
    c: &Connection,
    refs: Option<&Refs>,
    action: &str,
    args: &mut Value,
) -> CoreResult<()> {
    for key in ["target", "parent"] {
        let Some(target) = args[key].as_str() else {
            continue;
        };
        let input = match refs {
            Some(r) => r.resolve(c, target)?,
            None => target,
        };
        let result = if action.starts_with("special_day.") {
            crate::special_day_service::show(c, input).map(|v| v.special_day.id)
        } else {
            todo_service::get_todo(c, input).map(|t| t.id)
        };
        let id = match result {
            Ok(id) if refs.is_none() || id == input => id,
            Err(e) if refs.is_none() => return Err(e),
            _ => {
                return Err(invalid(
                    "代号已失效或对象类型不符，请重新查询对应待办或特殊日",
                ))
            }
        };
        args[key] = json!(id);
    }
    Ok(())
}
pub(crate) fn apply(
    c: &Connection,
    item: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    let a = find(&item.action)?;
    // 只在读回本机已保存的卡片时迁移。模型提交的新参数先经过 prepare 的严格检查。
    let migrated = write::legacy_card(item)?;
    let item = migrated.as_ref().unwrap_or(item);
    a.check(&item.args)?;
    match a.handler {
        Handler::Write(_, f, _) => f(c, item, author),
        _ => Err(invalid("只能确认写入动作")),
    }
}
pub(crate) fn undo(
    c: &Connection,
    item: &CardItem,
    record: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let migrated = write::legacy_card(item)?;
    let item = migrated.as_ref().unwrap_or(item);
    match find(&item.action)?.handler {
        Handler::Write(_, _, f) => f(c, item, record, author),
        _ => Err(invalid("只能撤销写入动作")),
    }
}

pub fn query(
    c: &Connection,
    refs: &mut Refs,
    action: &str,
    args: Value,
) -> CoreResult<QueryOutcome> {
    let a = find(action)?;
    a.check(&args)?;
    if matches!(a.handler, Handler::PhoneQuery) {
        return calendar::query(c, refs, action, &args);
    }
    let Handler::Read(f) = a.handler else {
        return Err(invalid("query 只能查询，其他动作请使用 propose"));
    };
    with_snapshot(c, |tx| {
        let mut args = args;
        resolve_targets(tx, Some(refs), action, &mut args)?;
        let results = f(tx, &refs.today, &args)?;
        let enabled = refs.enabled_now(tx)?;
        results.finish(action, refs, enabled)
    })
}
pub fn run(c: &Connection, name: &str, args: Value, actor: Actor) -> CoreResult<Value> {
    let a = find(name)?;
    a.check(&args)?;
    match a.handler {
        Handler::Write(f, ..) => todo_service::write(c, |tx| {
            let item = prepare_write(tx, None, a, f, args, &mut vec![])?;
            Ok(apply(tx, &item, actor.into())?.0)
        }),
        Handler::Read(f) => {
            with_snapshot(c, |tx| Ok(json!(f(tx, &local_today(), &args)?.card(name))))
        }
        Handler::Link(f) => match f(c, None, &args)? {
            DraftPayload::Link { url, .. } => Ok(json!({"url":url})),
            _ => Err(invalid("无法跳转")),
        },
        Handler::Calendar => Err(CoreError::PermissionDenied("需要本人在手机上确认".into())),
        Handler::PhoneQuery => Ok(json!(
            calendar::query(
                c,
                &mut new_refs(&assistant_service::todo_brief(c)?),
                name,
                &args
            )?
            .card
        )),
        Handler::Blocked(title, ..) => Err(CoreError::PermissionDenied(title.into())),
    }
}
