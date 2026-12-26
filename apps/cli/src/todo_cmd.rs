//! 按日待办命令。所有 ID 解析、校验、排序和写入均由 core 完成。
use std::path::PathBuf;

use clap::{Args, Subcommand};
use dashboard_core::{
    context_service::local_today,
    todo_service::{self as service, CreateTodoInput, EditTodo},
    todo_view::{DayAgenda, TodoView},
    CoreError, CoreResult,
};
use dashboard_domain::{DayPeriod, Todo, TodoAttachment, TodoStatus, TodoTime};
use serde_json::json;

use crate::{actor, read_stdin_json, util, Out};

#[derive(Args)]
#[group(id = "time", multiple = false)]
pub struct TimeArgs {
    #[arg(long, value_name = "HH:MM")]
    at: Option<String>,
    #[arg(long, value_name = "HH:MM")]
    before: Option<String>,
    #[arg(long, value_name = "morning|afternoon|evening", value_parser = parse_period)]
    period: Option<DayPeriod>,
}

fn parse_period(value: &str) -> Result<DayPeriod, &'static str> {
    match value {
        "morning" => Ok(DayPeriod::Morning),
        "afternoon" => Ok(DayPeriod::Afternoon),
        "evening" => Ok(DayPeriod::Evening),
        _ => Err("时段应为 morning、afternoon 或 evening"),
    }
}

impl TimeArgs {
    fn into_time(self) -> Option<TodoTime> {
        self.at
            .map(TodoTime::At)
            .or_else(|| self.before.map(TodoTime::Before))
            .or_else(|| self.period.map(TodoTime::Period))
    }
}

#[derive(Subcommand)]
pub enum TodoCmd {
    /// 添加一条待办，或用 --stdin 批量创建
    Add {
        #[arg(value_name="TITLE", conflicts_with_all=["title","stdin"])]
        positional: Option<String>,
        #[arg(long)]
        title: Option<String>,
        /// 计划日 YYYY-MM-DD，默认今天，子任务默认跟随父任务
        #[arg(long)]
        day: Option<String>,
        #[command(flatten)]
        time: TimeArgs,
        #[arg(long, value_name = "ID")]
        parent: Option<String>,
        #[arg(long)]
        notes: Option<String>,
        /// http/https 链接，可重复
        #[arg(long = "link")]
        links: Vec<String>,
        /// 读取 JSON 数组，每项含 title，可选 planned_day、time（kind、value）、parent_id、notes、links
        #[arg(long, conflicts_with_all = ["title", "day", "time", "parent", "notes", "links"])]
        stdin: bool,
    },
    /// 默认列出今天的待办，也可筛选逾期或计划日范围（含端点）
    List {
        #[arg(long,conflicts_with_all=["from","to","overdue"])]
        day: Option<String>,
        #[arg(long,conflicts_with_all=["from","to"])]
        overdue: bool,
        #[arg(long)]
        from: Option<String>,
        #[arg(long)]
        to: Option<String>,
    },
    /// 查看详情及附件
    Show { id: String },
    /// 按完成日统计待办和子任务
    Heatmap {
        #[arg(long, default_value_t = 20)]
        weeks: u32,
    },
    /// 完成待办
    Done { id: String },
    /// 取消完成
    Reopen { id: String },
    /// 改期
    #[command(group(clap::ArgGroup::new("target").required(true).args(["day", "follow_parent"])))]
    Move {
        id: String,
        #[arg(long, value_name = "YYYY-MM-DD")]
        day: Option<String>,
        /// 清除子任务自己的日期，恢复跟随父任务
        #[arg(long)]
        follow_parent: bool,
    },
    /// 修改标题、备注、时间、父任务或排序值
    Edit {
        id: String,
        #[arg(long)]
        title: Option<String>,
        #[arg(long)]
        notes: Option<String>,
        #[arg(long, allow_negative_numbers = true)]
        sort_order: Option<f64>,
        #[command(flatten)]
        time: TimeArgs,
        #[arg(long, conflicts_with = "time")]
        no_time: bool,
        #[arg(long, value_name = "ID", conflicts_with = "no_parent")]
        parent: Option<String>,
        /// 提成顶层待办
        #[arg(long)]
        no_parent: bool,
    },
    /// 软删除
    Delete { id: String },
    /// 恢复已删除待办
    Restore { id: String },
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
    /// 移除指定附件（传附件 ID 或唯一后缀）
    Detach { attachment_id: String },
    /// 迁入启用中的一次性任务并归档原任务
    ImportOnceTasks {
        #[arg(long)]
        dry_run: bool,
    },
}

fn time_text(time: &TodoTime) -> String {
    match time {
        TodoTime::At(value) => value.clone(),
        TodoTime::Before(value) => format!("{value} 前"),
        TodoTime::Period(DayPeriod::Morning) => "上午".into(),
        TodoTime::Period(DayPeriod::Afternoon) => "下午".into(),
        TodoTime::Period(DayPeriod::Evening) => "晚上".into(),
    }
}

fn line(t: &Todo, overdue: Option<i64>) -> String {
    let mark = if t.status == TodoStatus::Done {
        "x"
    } else {
        " "
    };
    let mut text = format!("[{mark}] {}", t.planned_day);
    if let Some(days) = overdue {
        text.push_str(&format!("（逾期 {days} 天）"));
    } else if let Some(time) = &t.time {
        text.push_str(&format!(" {}", time_text(time)));
    }
    format!("{text}  {}  {}", t.id, t.title)
}

fn view_text(v: &TodoView) -> String {
    let mut text = line(&v.todo, v.is_overdue.then_some(v.overdue_days));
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
    // 写入返回原行。仅文本回显需要回读生效时间、逾期和子任务。
    let written_text = |t: &Todo| {
        if json_mode {
            return String::new();
        }
        if t.deleted_at.is_some() {
            return line(t, None);
        }
        // 写入已提交，回读失败时仍输出写入结果。
        service::show(&conn, &t.id)
            .map(|detail| view_text(&detail.view))
            .unwrap_or_else(|_| line(t, None))
    };
    let todo = |t: Todo| Out {
        text: written_text(&t),
        data: json!(t),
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
            day,
            time,
            parent,
            notes,
            links,
            ..
        } => {
            let input = CreateTodoInput {
                title: title
                    .or(positional)
                    .ok_or_else(|| CoreError::Validation("缺少标题或 --stdin".into()))?,
                planned_day: day,
                time: time.into_time(),
                parent_id: parent,
                notes: notes.unwrap_or_default(),
                links,
            };
            todo(service::create_todo(&conn, &input, actor)?)
        }
        TodoCmd::List {
            day,
            overdue,
            from,
            to,
        } => {
            if overdue || from.is_some() || to.is_some() {
                let items = if overdue {
                    service::day_agenda(&conn, &local_today())?.carried
                } else {
                    service::list_range(&conn, from.as_deref(), to.as_deref())?
                };
                Out {
                    text: rows(&items),
                    data: json!(items),
                }
            } else {
                let agenda = service::day_agenda(&conn, &day.unwrap_or_else(local_today))?;
                Out {
                    text: agenda_text(&agenda),
                    data: json!(agenda),
                }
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
        TodoCmd::Done { id } => todo(service::set_done(&conn, &id, true, actor)?),
        TodoCmd::Reopen { id } => todo(service::set_done(&conn, &id, false, actor)?),
        TodoCmd::Move { id, day, .. } => todo(match day {
            Some(day) => service::move_todo(&conn, &id, &day, actor)?,
            None => service::follow_parent_day(&conn, &id, actor)?,
        }),
        TodoCmd::Edit {
            id,
            title,
            notes,
            sort_order,
            time,
            no_time,
            parent,
            no_parent,
        } => {
            let input = EditTodo {
                title,
                notes,
                sort_order,
                time: if no_time {
                    Some(None)
                } else {
                    time.into_time().map(Some)
                },
                parent_id: if no_parent {
                    Some(None)
                } else {
                    parent.map(Some)
                },
            };
            todo(service::edit(&conn, &id, &input, actor)?)
        }
        TodoCmd::Delete { id } => todo(service::set_deleted(&conn, &id, true, actor)?),
        TodoCmd::Restore { id } => todo(service::set_deleted(&conn, &id, false, actor)?),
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
