//! 按日待办命令。所有 ID 解析、校验、排序和写入均由 core 完成。
use std::path::PathBuf;

use clap::Subcommand;
use dashboard_core::{
    context_service::local_today,
    todo_service::{self as service, CreateTodoInput},
    todo_view::{DayAgenda, TodoView},
    CoreError, CoreResult,
};
use dashboard_domain::{Todo, TodoAttachment, TodoStatus};
use serde_json::json;

use crate::{actor, read_stdin_json, util, Out};

#[derive(Subcommand)]
pub enum TodoCmd {
    /// 添加一条待办，或用 --stdin 批量创建
    Add {
        #[arg(value_name="TITLE", conflicts_with_all=["title","stdin"])]
        positional: Option<String>,
        #[arg(long)]
        title: Option<String>,
        /// 计划日 YYYY-MM-DD，默认今天
        #[arg(long)]
        day: Option<String>,
        #[arg(long)]
        notes: Option<String>,
        /// http/https 链接，可重复
        #[arg(long = "link")]
        links: Vec<String>,
        /// 读取 JSON 数组，每项含 title，可选 planned_day、notes、links
        #[arg(long,conflicts_with_all=["title","day","notes","links"])]
        stdin: bool,
    },
    /// 默认列出今天三组日程，也可筛选逾期或计划日范围（含端点）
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
    /// 完成待办
    Done { id: String },
    /// 取消完成
    Reopen { id: String },
    /// 改期
    Move {
        id: String,
        #[arg(long)]
        day: String,
    },
    /// 修改标题、备注或排序值
    Edit {
        id: String,
        #[arg(long)]
        title: Option<String>,
        #[arg(long)]
        notes: Option<String>,
        #[arg(long, allow_negative_numbers = true)]
        sort_order: Option<f64>,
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
    },
    /// 移除指定附件（传附件 ID 或唯一后缀）
    Detach { attachment_id: String },
    /// 迁入启用中的一次性任务并归档原任务
    ImportOnceTasks {
        #[arg(long)]
        dry_run: bool,
    },
}

fn line(t: &Todo) -> String {
    let mark = if t.status == TodoStatus::Done {
        "x"
    } else {
        " "
    };
    format!("[{mark}] {}  {}  {}", t.planned_day, t.id, t.title)
}

fn todo(t: Todo) -> Out {
    Out {
        text: line(&t),
        data: json!(t),
    }
}

fn rows(items: &[TodoView]) -> String {
    items
        .iter()
        .map(|v| {
            let mut text = line(&v.todo);
            if v.carried_forward {
                text.push_str("（未完成，已顺延）");
            } else if v.is_overdue {
                text.push_str(&format!("（逾期 {} 天）", v.overdue_days));
            }
            text
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub(super) fn agenda_text(agenda: &DayAgenda) -> String {
    format!(
        "{} 当日计划\n{}\n顺延而来\n{}\n当日完成的早先待办\n{}",
        agenda.day,
        rows(&agenda.planned),
        rows(&agenda.carried),
        rows(&agenda.completed_earlier)
    )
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

pub(super) fn run(cmd: TodoCmd) -> CoreResult<Out> {
    let conn = util::open_conn()?;
    let actor = actor();
    Ok(match cmd {
        TodoCmd::Add { stdin: true, .. } => {
            let batch: Vec<CreateTodoInput> = serde_json::from_value(read_stdin_json()?)
                .map_err(|e| CoreError::Validation(format!("待办 JSON 数组无效: {e}")))?;
            let items = service::create_batch(&conn, &batch, actor)?;
            Out {
                text: items.iter().map(line).collect::<Vec<_>>().join("\n"),
                data: json!(items),
            }
        }
        TodoCmd::Add {
            title,
            positional,
            day,
            notes,
            links,
            ..
        } => {
            let input = CreateTodoInput {
                title: title
                    .or(positional)
                    .ok_or_else(|| CoreError::Validation("缺少标题或 --stdin".into()))?,
                planned_day: day,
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
            let mut text = line(&detail.view.todo);
            text.push_str(&format!("\n{}", detail.view.todo.notes));
            for a in &detail.attachments {
                text.push_str(&format!("\n{}", attachment_line(a)));
            }
            Out {
                text,
                data: json!(detail),
            }
        }
        TodoCmd::Done { id } => todo(service::set_done(&conn, &id, true, actor)?),
        TodoCmd::Reopen { id } => todo(service::set_done(&conn, &id, false, actor)?),
        TodoCmd::Move { id, day } => todo(service::move_todo(&conn, &id, &day, actor)?),
        TodoCmd::Edit {
            id,
            title,
            notes,
            sort_order,
        } => todo(service::edit_todo(
            &conn,
            &id,
            title.as_deref(),
            notes.as_deref(),
            sort_order,
            actor,
        )?),
        TodoCmd::Delete { id } => todo(service::set_deleted(&conn, &id, true, actor)?),
        TodoCmd::Restore { id } => todo(service::set_deleted(&conn, &id, false, actor)?),
        TodoCmd::AttachLink { id, url, title } => attachment(service::attach_link(
            &conn,
            &id,
            &url,
            title.as_deref(),
            actor,
        )?),
        TodoCmd::AttachImage { id, file } => attachment(service::attach_image(
            &conn,
            &id,
            &dashboard_storage::default_data_dir(),
            &file,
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
