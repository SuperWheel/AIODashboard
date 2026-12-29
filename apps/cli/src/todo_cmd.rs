//! 待办与日程命令。所有 ID 解析、校验、排序和写入均由 core 完成。
use std::path::PathBuf;

use clap::{Args, Subcommand};
use dashboard_core::{
    blob_store,
    context_service::local_now,
    tag_service,
    todo_service::{self as service, CreateChildInput, CreateTodoInput, EditTodo},
    todo_view::{self, DayAgenda, TodoView},
    CoreError, CoreResult,
};
use dashboard_domain::{
    DayPeriod, Schedule, ScheduleEnd, ScheduleStart, Todo, TodoAttachment, TodoRepeat, TodoStatus,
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
    /// 开始日期，可加 T15:00 或 /morning、/afternoon、/evening。子任务可只写时刻或时段
    #[arg(long, value_name = "START", value_parser = parse_start)]
    start: Option<ScheduleStart>,
    /// 结束日期，可加 T16:00。只写 16:00 时沿用开始日
    #[arg(long, value_name = "END")]
    end: Option<String>,
    /// 全天，日期不带时刻
    #[arg(long)]
    all_day: bool,
    #[arg(long)]
    location: Option<String>,
    /// 提前几分钟提醒，0 表示到点
    #[arg(long, value_name = "MINUTES", allow_negative_numbers = true)]
    remind: Option<i64>,
    #[arg(long, value_name = "名称或ID")]
    tag: Option<String>,
}

fn parse_repeat(s: &str) -> Result<TodoRepeat, &'static str> {
    serde_json::from_value(json!(s))
        .map_err(|_| "重复规则应为 none、daily、weekly、monthly 或 yearly")
}

fn parse_start(value: &str) -> Result<ScheduleStart, &'static str> {
    let mut start = ScheduleStart::default();
    if let Some((day, time)) = value.split_once('T') {
        start.day = Some(day.into());
        start.time = Some(time.into());
    } else if value.contains('/') || matches!(value, "morning" | "afternoon" | "evening") {
        let period = if let Some((day, period)) = value.split_once('/') {
            start.day = Some(day.into());
            period
        } else {
            value
        };
        start.period = Some(match period {
            "morning" => DayPeriod::Morning,
            "afternoon" => DayPeriod::Afternoon,
            "evening" => DayPeriod::Evening,
            _ => return Err("时段应为 morning、afternoon 或 evening"),
        });
    } else if value.contains(':') {
        start.time = Some(value.into());
    } else {
        start.day = Some(value.into());
    }
    Ok(start)
}

fn parse_end(value: &str, start_day: Option<&str>) -> ScheduleEnd {
    let (day, time) = if let Some((day, time)) = value.split_once('T') {
        (Some(day), Some(time))
    } else if value.contains(':') {
        (start_day, Some(value))
    } else {
        (Some(value), None)
    };
    ScheduleEnd {
        day: day.map(str::to_owned),
        time: time.map(str::to_owned),
    }
}

impl TodoFields {
    fn schedule(&self) -> Option<Schedule> {
        if self.start.is_none() && self.end.is_none() && !self.all_day {
            return None;
        }
        let day = self.start.as_ref().and_then(|s| s.day.as_deref());
        Some(Schedule {
            start: self.start.clone(),
            end: self.end.as_deref().map(|v| parse_end(v, day)),
            all_day: self.all_day,
        })
    }
}

#[derive(Subcommand)]
pub enum TodoCmd {
    /// 添加待办，默认没有日期。用 --stdin 批量创建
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
        /// 读取 JSON 数组，每项含 title，可选 schedule、repeat、repeat_interval、repeat_weekdays、location、remind_minutes、tag_id、parent_id、notes、links、children
        #[arg(long, conflicts_with_all = ["title", "fields", "parent", "notes", "links"])]
        stdin: bool,
    },
    /// 默认列出今天的待办，也可筛选逾期或计划日范围（含端点）
    List {
        /// 列出没有日期且未完成的顶层待办
        #[arg(long, conflicts_with_all = ["day", "from", "to", "overdue"])]
        undated: bool,
        #[arg(long,conflicts_with_all=["from","to","overdue"])]
        day: Option<String>,
        #[arg(long,conflicts_with_all=["from","to"])]
        overdue: bool,
        #[arg(long)]
        from: Option<String>,
        #[arg(long)]
        to: Option<String>,
        #[arg(long, value_name = "名称或ID")]
        tag: Option<String>,
    },
    /// 按日汇总待办，含起止日，最多 124 天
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
    /// 按完成日统计待办和子任务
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
    /// 修改待办，任一时间参数都会替换整个时间安排。变更父任务请单独执行
    #[command(group(clap::ArgGroup::new("reparent").args(["parent", "no_parent"]).conflicts_with_all(["fields","title","notes","sort_order","no_schedule","no_remind","no_tag","occurrence"])))]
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
        /// 清除整个时间安排
        #[arg(long, conflicts_with_all = ["start","end","all_day"])]
        no_schedule: bool,
        #[arg(long, conflicts_with = "remind")]
        no_remind: bool,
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

fn line(t: &Todo, schedule: &Schedule, overdue: Option<i64>) -> String {
    let mark = if t.status == TodoStatus::Done {
        "x"
    } else {
        " "
    };
    let mut text = format!(
        "[{mark}] {}",
        schedule_text(schedule, overdue.is_some_and(|d| d > 0))
    );
    if t.repeat != TodoRepeat::None {
        text.push_str("  ");
        text.push_str(&dashboard_core::repeat::text(&t.repeat_spec()));
    }
    if overdue == Some(0) {
        text.push_str("（今天已逾期）");
    } else if let Some(days) = overdue {
        text.push_str(&format!("（逾期 {days} 天）"));
    }
    if !t.location.is_empty() {
        text.push_str(&format!("  地点 {}", t.location));
    }
    for minutes in &t.reminders {
        text.push_str(&format!("  提前 {minutes} 分钟提醒"));
    }
    if let Some(tag) = &t.tag_id {
        text.push_str(&format!("  标签 {tag}"));
    }
    format!("{text}  {}  {}", t.id, t.title)
}

pub(super) fn view_line(v: &TodoView) -> String {
    let text = line(
        &v.todo,
        &v.effective,
        v.is_overdue.then_some(v.overdue_days),
    );
    use dashboard_core::kind::EventState;
    match v.event_state {
        None => text,
        Some(state) => format!(
            "【{}】{}",
            match state {
                EventState::Upcoming => "未开始",
                EventState::Ongoing => "进行中",
                EventState::Ended => "已结束",
            },
            text.trim_start_matches("[ ] ")
        ),
    }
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
            return line(t, &t.schedule, None);
        }
        // 写入已提交，回读失败时仍输出写入结果。
        service::show(&conn, &t.id)
            .map(|detail| view_text(&detail.view))
            .unwrap_or_else(|_| line(t, &t.schedule, None))
    };
    let todo = |t: Todo| Out {
        text: written_text(&t),
        data: json!(t),
    };
    let set_done = |id: &str, done: bool, occurrence: Option<String>| -> CoreResult<Out> {
        let result = service::set_done(&conn, id, done, occurrence.as_deref(), actor.clone())?;
        let mut text = if result.occurrence_day.is_some() {
            line(&result.todo, &result.todo.schedule, None)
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
            let batch: Vec<CreateTodoInput> = serde_json::from_value(read_stdin_json()?)
                .map_err(|e| CoreError::Validation(format!("待办 JSON 数组无效: {e}")))?;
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
            fields,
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
                schedule: fields.schedule().unwrap_or_default(),
                repeat: fields.repeat.unwrap_or_default(),
                repeat_interval: fields.repeat_interval.unwrap_or(1),
                repeat_weekdays: fields.repeat_weekdays.unwrap_or_default(),
                location: fields.location.unwrap_or_default(),
                kind: None,
                color: None,
                reminders: fields.remind.map(|n| Some(vec![n])),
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
                    service::list_range(&conn, from.as_deref(), to.as_deref())?
                };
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
                text.push_str(&format!("\n{}  {}", day.day, day.done_count));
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
            fields,
            no_schedule,
            no_remind,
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
                    fields.schedule().map(Some)
                },
                repeat_interval: fields.repeat_interval,
                repeat_weekdays: fields.repeat_weekdays,
                location: fields.location.map(Some),
                kind: None,
                color: None,
                reminders: if no_remind {
                    Some(None)
                } else {
                    fields.remind.map(|n| Some(vec![n]))
                },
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
    fn parse_start_date_clock_and_period() {
        let day = "2026-12-28";
        assert_eq!(Some(parse_start(day).unwrap()), Schedule::on(day).start);
        let timed = parse_start("2026-12-28T15:00").unwrap();
        assert_eq!(timed.day.as_deref(), Some(day));
        assert_eq!(timed.time.as_deref(), Some("15:00"));
        let period = parse_start("2026-12-28/evening").unwrap();
        assert_eq!(period.day.as_deref(), Some(day));
        assert_eq!(period.period, Some(DayPeriod::Evening));
        let clock = parse_start("09:00").unwrap();
        assert_eq!(clock.day, None);
        assert_eq!(clock.time.as_deref(), Some("09:00"));
        assert_eq!(
            parse_start("morning").unwrap().period,
            Some(DayPeriod::Morning)
        );
        assert!(parse_start("2026-12-28/noon").is_err());
    }

    #[test]
    fn parse_end_only_clock_uses_start_day() {
        let day = Some("2026-12-28");
        let end = parse_end("16:00", day);
        assert_eq!(end.day.as_deref(), day);
        assert_eq!(end.time.as_deref(), Some("16:00"));
        assert_eq!(parse_end("16:00", None).day, None);
        assert_eq!(
            parse_end("2026-12-29", day).day.as_deref(),
            Some("2026-12-29")
        );
        assert_eq!(
            parse_end("2026-12-29T16:00", day),
            parse_end("16:00", Some("2026-12-29"))
        );
    }
}
