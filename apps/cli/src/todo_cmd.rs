//! 待办与日程命令。所有 ID 解析、校验、排序和写入均由 core 完成。
use std::path::PathBuf;

use clap::{Args, Subcommand};
use dashboard_core::{
    blob_store,
    context_service::local_now,
    kind::{event_state, EventState},
    tag_service,
    todo_service::{self as service, CreateChildInput, CreateTodoInput, EditTodo},
    todo_view::{self, DayAgenda, TodoView},
    CoreError, CoreResult,
};
use dashboard_domain::{
    Schedule, ScheduleEnd, ScheduleStart, Todo, TodoAttachment, TodoKind, TodoRepeat, TodoStatus,
};
use serde_json::json;

use crate::{actor, read_stdin_json, util, Out};

#[derive(Args)]
#[group(id = "fields", multiple = true)]
pub struct TodoFields {
    /// 重复规则：none、daily、weekly、monthly、yearly
    #[arg(long,value_parser=parse_repeat)]
    repeat: Option<TodoRepeat>,
    /// 重复间隔，默认 1
    #[arg(long, value_name = "1-99")]
    repeat_interval: Option<u8>,
    /// 每周选周几，周一为 1，周日为 7，工作日填 1,2,3,4,5
    #[arg(long, value_name = "1-7,逗号分隔", value_delimiter = ',')]
    repeat_weekdays: Option<Vec<u8>>,
    /// 类型。新建时由起止日期推断，编辑时可换类型
    #[arg(long, value_name = "todo|event", value_parser = parse_kind)]
    kind: Option<TodoKind>,
    /// 待办到期时间，子任务可只写 HH:MM。与 --start、--end、--all-day 互斥
    #[arg(long, value_name = "YYYY-MM-DD[THH:MM]", conflicts_with_all = ["start", "end", "all_day"])]
    due: Option<String>,
    /// 日程开始时间。兼容旧脚本，待办只给 --start 时按到期处理，不再支持 /morning 等时段
    #[arg(long, value_name = "YYYY-MM-DD[THH:MM]")]
    start: Option<String>,
    /// 日程结束时间，只写 HH:MM 时沿用开始日。日程省略结束时默认一小时，全天默认同一天
    #[arg(long, value_name = "YYYY-MM-DD[THH:MM]")]
    end: Option<String>,
    /// 全天日程，日期不带钟点
    #[arg(long)]
    all_day: bool,
    /// 日程颜色，可用暖金、玫红、藤紫、湖蓝、青玉、石墨或 '#RRGGBB'
    #[arg(long, value_name = "名称或#RRGGBB")]
    color: Option<String>,
    #[arg(long)]
    location: Option<String>,
    /// 新建默认不提醒，编辑时省略不改。提前 0–527040 分钟，0 表示准时，只有日期按当天 09:00 起算。可重复传入或用逗号分隔，去重后最多 5 个
    #[arg(
        long,
        value_name = "分钟,…",
        value_delimiter = ',',
        allow_negative_numbers = true
    )]
    remind: Option<Vec<i64>>,
    /// 新建时不提醒，编辑时清空已有提醒并关闭闹钟。与 --remind 互斥
    #[arg(long, conflicts_with = "remind")]
    no_remind: bool,
    /// 使用系统日历闹钟提醒，传 false 可关闭。新建有日期且只开闹钟时准时提醒
    #[arg(long,num_args=0..=1,default_missing_value="true")]
    remind_alarm: Option<bool>,
    #[arg(long, value_name = "名称或ID")]
    tag: Option<String>,
}

fn parse_repeat(s: &str) -> Result<TodoRepeat, &'static str> {
    serde_json::from_value(json!(s))
        .map_err(|_| "重复规则应为 none、daily、weekly、monthly 或 yearly")
}

fn parse_kind(s: &str) -> Result<TodoKind, &'static str> {
    match s {
        "todo" => Ok(TodoKind::Todo),
        "event" => Ok(TodoKind::Event),
        _ => Err("类型应为 todo 或 event"),
    }
}

// 仅转换命令行的颜色别名，色值校验和大小写规范化由 core 负责。
fn event_color(value: String) -> String {
    match value.as_str() {
        "暖金" => "#C08424",
        "玫红" => "#C4588F",
        "藤紫" => "#6A4FBE",
        "湖蓝" => "#4C97D8",
        "青玉" => "#087F5B",
        "石墨" => "#5F6875",
        _ => return value,
    }
    .into()
}

fn parse_start(value: &str) -> CoreResult<ScheduleStart> {
    let point = parse_end(value, None)?;
    Ok(ScheduleStart {
        day: point.day,
        time: point.time,
        period: None,
    })
}

fn parse_end(value: &str, start_day: Option<&str>) -> CoreResult<ScheduleEnd> {
    if value.contains('/') || matches!(value, "morning" | "afternoon" | "evening") {
        return Err(CoreError::Validation(
            "时段已经去掉，请只填日期或写具体钟点，如 --due 2026-12-30T09:00 或 --kind event --start 2026-12-30T09:00".into(),
        ));
    }
    let (day, time) = if let Some((day, time)) = value.split_once('T') {
        (Some(day), Some(time))
    } else if value.contains(':') {
        (start_day, Some(value))
    } else {
        (Some(value), None)
    };
    Ok(ScheduleEnd {
        day: day.map(str::to_owned),
        time: time.map(str::to_owned),
    })
}

impl TodoFields {
    fn schedule(&self) -> CoreResult<Option<Schedule>> {
        let start = self.start.as_deref().map(parse_start).transpose()?;
        let day = start.as_ref().and_then(|s| s.day.as_deref());
        let end = self
            .due
            .as_deref()
            .or(self.end.as_deref())
            .map(|v| parse_end(v, day))
            .transpose()?;
        if start.is_none() && end.is_none() && !self.all_day {
            return Ok(None);
        }
        Ok(Some(Schedule {
            start,
            end,
            all_day: self.all_day,
        }))
    }

    fn reminders(&mut self) -> Option<Option<Vec<i64>>> {
        if self.no_remind {
            Some(None)
        } else {
            self.remind.take().map(Some)
        }
    }
}

fn read_batch() -> CoreResult<Vec<CreateTodoInput>> {
    let input = read_stdin_json()?;
    for item in input.as_array().into_iter().flatten() {
        if item.get("remind_minutes").is_some() {
            return Err(CoreError::Validation(
                "remind_minutes 已改为 reminders，请传分钟数组，如 [0,15]，不提醒传 []".into(),
            ));
        }
        if item.get("period").is_some() || item.pointer("/schedule/start/period").is_some() {
            return Err(CoreError::Validation(
                "period 时段已经去掉，请只填 day 或用 time 填具体钟点，如 09:00".into(),
            ));
        }
    }
    let mut batch: Vec<CreateTodoInput> = serde_json::from_value(input)
        .map_err(|e| CoreError::Validation(format!("待办和日程 JSON 数组无效: {e}")))?;
    for item in &mut batch {
        item.color = item.color.take().map(event_color);
    }
    Ok(batch)
}

#[derive(Subcommand)]
pub enum TodoCmd {
    /// 添加待办或日程。省略 --kind 时，起止都有日期且无父子任务的为日程，其余为待办。用 --stdin 批量创建
    Add {
        #[arg(value_name="TITLE", conflicts_with_all=["title","stdin"])]
        positional: Option<String>,
        #[arg(long)]
        title: Option<String>,
        #[command(flatten)]
        fields: TodoFields,
        #[arg(long, value_name = "ID")]
        parent: Option<String>,
        #[arg(long)]
        notes: Option<String>,
        /// http/https 链接，可重复
        #[arg(long = "link")]
        links: Vec<String>,
        /// 子任务标题，可重复
        #[arg(long = "child", value_name = "标题", conflicts_with_all = ["stdin", "parent"])]
        children: Vec<String>,
        /// 读取 JSON 数组，每项含 title，可选 kind、schedule、color、reminders（分钟数组，默认不提醒）、remind_alarm、repeat、repeat_interval、repeat_weekdays、location、tag_id、parent_id、notes、links、children
        #[arg(long, conflicts_with_all = ["title", "fields", "parent", "notes", "links"])]
        stdin: bool,
    },
    /// 默认列出今天的待办和日程，也可按日期范围筛选（含端点）
    List {
        /// 只列指定类型，省略时两种都列
        #[arg(long, value_name = "todo|event", value_parser = parse_kind)]
        kind: Option<TodoKind>,
        /// 列出没有日期且未完成的顶层待办
        #[arg(long, conflicts_with_all = ["day", "from", "to", "overdue"])]
        undated: bool,
        #[arg(long,conflicts_with_all=["from","to","overdue"])]
        day: Option<String>,
        /// 只列已逾期的待办，含今天过了到期钟点的
        #[arg(long,conflicts_with_all=["from","to"])]
        overdue: bool,
        #[arg(long)]
        from: Option<String>,
        #[arg(long)]
        to: Option<String>,
        #[arg(long, value_name = "名称或ID")]
        tag: Option<String>,
    },
    /// 按日汇总待办和日程，含起止日，最多 124 天
    Summary {
        #[arg(long, value_name = "YYYY-MM-DD")]
        from: String,
        #[arg(long, value_name = "YYYY-MM-DD")]
        to: String,
    },
    /// 搜索标题、备注或地点
    Search {
        #[arg(value_name = "文字")]
        query: String,
        /// 缺省 50，最多 200
        #[arg(long)]
        limit: Option<usize>,
    },
    /// 查看详情及附件
    Show { id: String },
    /// 按完成日统计待办和子任务，日程按结束日计入
    Heatmap {
        #[arg(long, default_value_t = 20)]
        weeks: u32,
    },
    /// 完成待办
    Done {
        id: String,
        #[arg(long, value_name = "YYYY-MM-DD")]
        occurrence: Option<String>,
    },
    /// 取消完成
    Reopen {
        id: String,
        #[arg(long, value_name = "YYYY-MM-DD")]
        occurrence: Option<String>,
    },
    /// 改期
    #[command(group(clap::ArgGroup::new("target").required(true).args(["day", "follow_parent", "no_date"])))]
    Move {
        id: String,
        #[arg(long, value_name = "YYYY-MM-DD")]
        day: Option<String>,
        /// 清除子任务自己的日期，恢复跟随父任务
        #[arg(long)]
        follow_parent: bool,
        /// 清除日期
        #[arg(long)]
        no_date: bool,
    },
    /// 修改待办或日程，任一时间参数都会替换整个时间安排。变更父任务请单独执行
    #[command(group(clap::ArgGroup::new("reparent").args(["parent", "no_parent"]).conflicts_with_all(["fields","title","notes","sort_order","no_schedule","no_tag","occurrence"])))]
    Edit {
        id: String,
        #[arg(long, value_name = "YYYY-MM-DD")]
        occurrence: Option<String>,
        #[arg(long)]
        title: Option<String>,
        #[arg(long)]
        notes: Option<String>,
        #[arg(long, allow_negative_numbers = true)]
        sort_order: Option<f64>,
        #[command(flatten)]
        fields: TodoFields,
        /// 清除待办的到期时间，日程不能清除
        #[arg(long, conflicts_with_all = ["due","start","end","all_day"])]
        no_schedule: bool,
        #[arg(long, conflicts_with = "tag")]
        no_tag: bool,
        #[arg(long, value_name = "ID")]
        parent: Option<String>,
        /// 提成顶层待办
        #[arg(long)]
        no_parent: bool,
    },
    /// 软删除
    Delete { id: String },
    /// 恢复已删除待办
    Restore { id: String },
    /// 批量软删除
    DeleteMany {
        #[arg(required = true, value_name = "ID")]
        ids: Vec<String>,
    },
    /// 批量恢复
    RestoreMany {
        #[arg(required = true, value_name = "ID")]
        ids: Vec<String>,
    },
    /// 添加链接附件
    AttachLink {
        id: String,
        #[arg(long)]
        url: String,
        #[arg(long)]
        title: Option<String>,
    },
    /// 添加本地图片（PNG、JPEG、GIF、WebP，最大 10 MB）
    AttachImage {
        id: String,
        #[arg(long, alias = "path")]
        file: PathBuf,
        #[arg(long)]
        title: Option<String>,
    },
    /// 调整附件顺序（传附件 ID 或唯一后缀）
    MoveAttachment {
        attachment_id: String,
        #[arg(long, allow_negative_numbers = true)]
        sort_order: f64,
    },
    /// 将图片附件导出为新文件（传附件 ID 或唯一后缀）
    ExportImage {
        attachment_id: String,
        #[arg(long)]
        out: PathBuf,
    },
    /// 移除指定附件（传附件 ID 或唯一后缀）
    Detach { attachment_id: String },
    /// 迁入启用中的一次性任务并归档原任务
    ImportOnceTasks {
        #[arg(long)]
        dry_run: bool,
    },
}

use dashboard_core::schedule::schedule_text;

fn line(t: &Todo, schedule: &Schedule, overdue: Option<i64>, state: Option<EventState>) -> String {
    let mut text = if t.kind == TodoKind::Event {
        // 删除回显或写后回读失败时没有 TodoView，仍由 core 判定日程状态。
        let label = match state.or_else(|| event_state(t.kind, schedule, &local_now())) {
            Some(EventState::Upcoming) => "未开始",
            Some(EventState::Ongoing) => "进行中",
            Some(EventState::Ended) => "已结束",
            None => "状态未知",
        };
        format!("日程【{label}】{}", schedule_text(schedule, false))
    } else {
        let mark = if t.status == TodoStatus::Done {
            "x"
        } else {
            " "
        };
        let due = match &schedule.end {
            Some(end) => {
                let point = [end.day.as_deref(), end.time.as_deref()]
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>()
                    .join(" ");
                format!("{point} 到期")
            }
            None => "没有日期".into(),
        };
        format!("[{mark}] {due}")
    };
    if t.repeat != TodoRepeat::None {
        text.push_str("  ");
        text.push_str(&dashboard_core::repeat::text(&t.repeat_spec()));
    }
    if overdue == Some(0) {
        text.push_str("（已逾期）");
    } else if let Some(days) = overdue {
        text.push_str(&format!("（延期 {days} 天）"));
    }
    if !t.location.is_empty() {
        text.push_str(&format!("  地点 {}", t.location));
    }
    if !t.reminders.is_empty() {
        let labels = t
            .reminders
            .iter()
            .map(|&minutes| match minutes {
                0 => "准时".to_owned(),
                n if n % 1440 == 0 => format!("提前 {} 天", n / 1440),
                n => format!("提前 {n} 分钟"),
            })
            .collect::<Vec<_>>();
        text.push_str(&format!("  提醒 {}", labels.join("、")));
    }
    if let Some(tag) = &t.tag_id {
        text.push_str(&format!("  标签 {tag}"));
    }
    format!("{text}  {}  {}", t.id, t.title)
}

pub(super) fn view_line(v: &TodoView) -> String {
    line(
        &v.todo,
        &v.effective,
        v.is_overdue.then_some(v.overdue_days),
        v.event_state,
    )
}

fn view_text(v: &TodoView) -> String {
    let mut text = view_line(v);
    if v.carried_forward {
        text.push_str("（未完成，已顺延）");
    }
    if v.child_total_count > 0 {
        text.push_str(&format!(
            "（{}/{}）",
            v.child_done_count, v.child_total_count
        ));
    }
    for child in &v.children {
        text.push_str("\n  ");
        text.push_str(&view_text(child));
    }
    text
}

fn rows(items: &[TodoView]) -> String {
    items.iter().map(view_text).collect::<Vec<_>>().join("\n")
}

pub(super) fn agenda_text(agenda: &DayAgenda) -> String {
    let mut text = format!(
        "{} 当日计划（已完成 {}/{}）\n{}\n顺延而来\n{}\n当日完成的早先待办\n{}",
        agenda.day,
        agenda.done_count,
        agenda.total_count,
        rows(&agenda.planned),
        rows(&agenda.carried),
        rows(&agenda.completed_earlier)
    );
    if !agenda.child_due.is_empty() {
        text.push_str("\n子任务到期\n");
        text.push_str(&rows(&agenda.child_due));
    }
    if !agenda.special_days.is_empty() {
        text.push_str("\n特殊日\n");
        text.push_str(&crate::special_day_cmd::rows(&agenda.special_days));
    }
    text
}

fn attachment_line(a: &TodoAttachment) -> String {
    let m = &a.meta;
    format!(
        "{}  {}  {}",
        a.id,
        m.title.as_deref().unwrap_or_default(),
        m.url
            .as_deref()
            .or(m.blob_sha256.as_deref())
            .unwrap_or_default()
    )
}

fn attachment(a: TodoAttachment) -> Out {
    Out {
        text: attachment_line(&a),
        data: json!(a),
    }
}

pub(super) fn run(cmd: TodoCmd, json_mode: bool) -> CoreResult<Out> {
    let conn = util::open_conn()?;
    let actor = actor();
    let tag_id = |value: Option<String>| {
        value
            .map(|v| tag_service::resolve_active(&conn, &v))
            .transpose()
    };
    // 仅文本回显需要回读生效时间、逾期和子任务。
    let written_text = |t: &Todo| {
        if json_mode {
            return String::new();
        }
        if t.deleted_at.is_some() {
            return line(t, &t.schedule, None, None);
        }
        // 写入已提交，回读失败时仍输出写入结果。
        service::show(&conn, &t.id)
            .map(|detail| view_text(&detail.view))
            .unwrap_or_else(|_| line(t, &t.schedule, None, None))
    };
    let todo = |t: Todo| Out {
        text: written_text(&t),
        data: json!(t),
    };
    let set_done = |id: &str, done: bool, occurrence: Option<String>| -> CoreResult<Out> {
        let result = service::set_done(&conn, id, done, occurrence.as_deref(), actor.clone())?;
        let mut text = if result.occurrence_day.is_some() {
            line(&result.todo, &result.todo.schedule, None, None)
        } else {
            written_text(&result.todo)
        };
        if let Some(next) = &result.next_day {
            text.push_str(&format!("  下一次 {next}"));
        }
        Ok(Out {
            text,
            data: json!(result),
        })
    };
    let set_deleted_many = |ids: &[String], deleted| -> CoreResult<Out> {
        let items = service::set_deleted_many(&conn, ids, deleted, actor.clone())?;
        let state = if deleted { "已删除" } else { "已恢复" };
        Ok(Out {
            text: items
                .iter()
                .map(|t| format!("{state}  {}  {}", t.id, t.title))
                .collect::<Vec<_>>()
                .join("\n"),
            data: json!(items),
        })
    };
    Ok(match cmd {
        TodoCmd::Add { stdin: true, .. } => {
            let batch = read_batch()?;
            let items = service::create_batch(&conn, &batch, actor)?;
            Out {
                text: items
                    .iter()
                    .map(written_text)
                    .collect::<Vec<_>>()
                    .join("\n"),
                data: json!(items),
            }
        }
        TodoCmd::Add {
            title,
            positional,
            mut fields,
            parent,
            notes,
            links,
            children,
            ..
        } => {
            let input = CreateTodoInput {
                title: title
                    .or(positional)
                    .ok_or_else(|| CoreError::Validation("缺少标题或 --stdin".into()))?,
                schedule: fields.schedule()?.unwrap_or_default(),
                reminders: fields.reminders(),
                remind_alarm: fields.remind_alarm.unwrap_or(false),
                kind: fields.kind,
                color: fields.color.map(event_color),
                repeat: fields.repeat.unwrap_or_default(),
                repeat_interval: fields.repeat_interval.unwrap_or(1),
                repeat_weekdays: fields.repeat_weekdays.unwrap_or_default(),
                location: fields.location.unwrap_or_default(),
                tag_id: tag_id(fields.tag)?,
                children: children
                    .into_iter()
                    .map(|title| CreateChildInput { title })
                    .collect(),
                parent_id: parent,
                notes: notes.unwrap_or_default(),
                links,
            };
            todo(service::create(&conn, &input, actor)?)
        }
        TodoCmd::List {
            kind,
            day,
            overdue,
            undated,
            from,
            to,
            tag,
        } => {
            let tag = tag_id(tag)?;
            if undated || overdue || from.is_some() || to.is_some() {
                let mut items = if undated {
                    service::undated(&conn)?
                } else if overdue {
                    service::overdue(&conn)?
                } else {
                    service::list_range_kind(&conn, from.as_deref(), to.as_deref(), kind)?
                };
                if let Some(kind) = kind.filter(|_| undated || overdue) {
                    todo_view::retain_kind(&mut items, kind);
                }
                if let Some(tag) = tag {
                    todo_view::retain_tag(&mut items, &tag);
                }
                Out {
                    text: rows(&items),
                    data: json!(items),
                }
            } else {
                let now = local_now();
                let mut agenda = service::day_agenda(&conn, day.as_deref().unwrap_or(&now.day))?;
                if let Some(kind) = kind {
                    agenda.retain_kind(kind, &now);
                }
                if let Some(tag) = tag {
                    agenda.retain_tag(&tag, &now);
                }
                Out {
                    text: agenda_text(&agenda),
                    data: json!(agenda),
                }
            }
        }
        TodoCmd::Summary { from, to } => {
            let days = service::range_summary(&conn, &from, &to)?;
            Out {
                text: days
                    .iter()
                    .map(|d| {
                        format!(
                            "{}  共 {} 件  待办完成 {}/{}  日程已结束 {}/{}  顺延 {}  特殊日 {}",
                            d.day,
                            d.total_count,
                            d.done_count - d.ended_event_count,
                            d.planned_count - d.event_count,
                            d.ended_event_count,
                            d.event_count,
                            d.carried_count,
                            d.special_days.len()
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"),
                data: json!(days),
            }
        }
        TodoCmd::Search { query, limit } => {
            let items = service::search(&conn, &query, limit)?;
            Out {
                text: items.iter().map(view_line).collect::<Vec<_>>().join("\n"),
                data: json!(items),
            }
        }
        TodoCmd::Show { id } => {
            let detail = service::show(&conn, &id)?;
            let mut text = view_text(&detail.view);
            if !detail.view.todo.notes.is_empty() {
                text.push_str(&format!("\n{}", detail.view.todo.notes));
            }
            for a in &detail.attachments {
                text.push_str(&format!("\n{}", attachment_line(a)));
            }
            Out {
                text,
                data: json!(detail),
            }
        }
        TodoCmd::Heatmap { weeks } => {
            let map = service::heatmap(&conn, weeks)?;
            let mut text = format!(
                "{} 至 {} 合计完成 {} 条，连续 {} 天",
                map.from, map.to, map.total_done, map.streak_days
            );
            for day in map.days.iter().filter(|d| d.done_count > 0) {
                text.push_str(&format!(
                    "\n{}  {}（含日程 {}）",
                    day.day, day.done_count, day.event_count
                ));
            }
            Out {
                text,
                data: json!(map),
            }
        }
        TodoCmd::Done { id, occurrence } => set_done(&id, true, occurrence)?,
        TodoCmd::Reopen { id, occurrence } => set_done(&id, false, occurrence)?,
        TodoCmd::Move { id, day, .. } => {
            todo(service::move_todo(&conn, &id, day.as_deref(), actor)?)
        }
        TodoCmd::Edit {
            id,
            occurrence,
            title,
            notes,
            sort_order,
            mut fields,
            no_schedule,
            no_tag,
            parent,
            no_parent,
        } => {
            if parent.is_some() || no_parent {
                return Ok(todo(service::set_parent(
                    &conn,
                    &id,
                    parent.as_deref(),
                    actor,
                )?));
            }
            let input = EditTodo {
                repeat: fields.repeat,
                title,
                notes: notes.map(Some),
                sort_order,
                schedule: if no_schedule {
                    Some(None)
                } else {
                    fields.schedule()?.map(Some)
                },
                reminders: fields.reminders(),
                remind_alarm: fields.remind_alarm,
                kind: fields.kind,
                color: fields.color.map(event_color),
                repeat_interval: fields.repeat_interval,
                repeat_weekdays: fields.repeat_weekdays,
                location: fields.location.map(Some),
                tag_id: if no_tag {
                    Some(None)
                } else {
                    tag_id(fields.tag)?.map(Some)
                },
            };
            todo(service::edit(
                &conn,
                &id,
                &input,
                occurrence.as_deref(),
                actor,
            )?)
        }
        TodoCmd::Delete { id } => todo(service::set_deleted(&conn, &id, true, actor)?),
        TodoCmd::Restore { id } => todo(service::set_deleted(&conn, &id, false, actor)?),
        TodoCmd::DeleteMany { ids } => set_deleted_many(&ids, true)?,
        TodoCmd::RestoreMany { ids } => set_deleted_many(&ids, false)?,
        TodoCmd::AttachLink { id, url, title } => attachment(service::attach_link(
            &conn,
            &id,
            &url,
            title.as_deref(),
            actor,
        )?),
        TodoCmd::AttachImage { id, file, title } => attachment(service::attach_image(
            &conn,
            &id,
            &dashboard_storage::default_data_dir(),
            &file,
            title.as_deref(),
            actor,
        )?),
        TodoCmd::MoveAttachment {
            attachment_id,
            sort_order,
        } => attachment(service::reorder_attachment(
            &conn,
            &attachment_id,
            sort_order,
            actor,
        )?),
        TodoCmd::ExportImage { attachment_id, out } => {
            let (bytes, sha256) = blob_store::export_image(
                &conn,
                &dashboard_storage::default_data_dir(),
                &attachment_id,
                &out,
            )?;
            Out {
                text: format!("{}  {bytes} B  {sha256}", out.display()),
                data: json!({"path":out.to_string_lossy(),"bytes":bytes,"sha256":sha256}),
            }
        }
        TodoCmd::Detach { attachment_id } => {
            attachment(service::detach(&conn, &attachment_id, actor)?)
        }
        TodoCmd::ImportOnceTasks { dry_run } => {
            let report = service::import_once_tasks(&conn, dry_run, actor)?;
            let verb = if dry_run { "预计迁入" } else { "已迁入" };
            Out {
                text: format!(
                    "{verb} {} 条一次性任务\n{}",
                    report.task_ids.len(),
                    report.task_ids.join("\n")
                ),
                data: json!(report),
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn i5_parse_start_rejects_period() {
        let day = "2026-12-28";
        assert_eq!(Some(parse_start(day).unwrap()), Schedule::on(day).start);
        let timed = parse_start("2026-12-28T15:00").unwrap();
        assert_eq!(timed.day.as_deref(), Some(day));
        assert_eq!(timed.time.as_deref(), Some("15:00"));
        assert!(parse_start("2026-12-28/evening").is_err());
        let clock = parse_start("09:00").unwrap();
        assert_eq!(clock.day, None);
        assert_eq!(clock.time.as_deref(), Some("09:00"));
        assert!(parse_start("morning").is_err());
        assert!(parse_start("2026-12-28/noon").is_err());
    }

    #[test]
    fn parse_end_only_clock_uses_start_day() {
        let day = Some("2026-12-28");
        let end = parse_end("16:00", day).unwrap();
        assert_eq!(end.day.as_deref(), day);
        assert_eq!(end.time.as_deref(), Some("16:00"));
        assert_eq!(parse_end("16:00", None).unwrap().day, None);
        assert_eq!(
            parse_end("2026-12-29", day).unwrap().day.as_deref(),
            Some("2026-12-29")
        );
        assert_eq!(
            parse_end("2026-12-29T16:00", day).unwrap(),
            parse_end("16:00", Some("2026-12-29")).unwrap()
        );
    }
}
