use crate::{todo_cmd::schedule_text, util, Out};
use clap::Subcommand;
use dashboard_core::{assistant_draft::page_name, assistant_service, CoreResult};
use dashboard_domain::{DraftOp, DraftPayload, MessageRole};
use serde_json::json;

#[derive(Subcommand)]
pub enum AssistantCmd {
    /// 按最近更新时间列出会话
    Sessions {
        #[arg(long, default_value_t = 20, value_name = "N")]
        limit: usize,
    },
    /// 查看会话消息、草稿和确认结果
    Show { id: String },
}

pub(super) fn run(cmd: AssistantCmd) -> CoreResult<Out> {
    let c = util::open_conn()?;
    match cmd {
        AssistantCmd::Sessions { limit } => {
            let sessions = assistant_service::list_sessions(&c, limit)?;
            let text = sessions
                .iter()
                .map(|s| {
                    let tags = s
                        .tags
                        .iter()
                        .map(|t| t.label.as_str())
                        .collect::<Vec<_>>()
                        .join(" · ");
                    format!(
                        "{}  {}  {}  {}",
                        s.session_id,
                        s.updated_at.to_rfc3339(),
                        s.title,
                        tags
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
            Ok(Out {
                text,
                data: json!(sessions),
            })
        }
        AssistantCmd::Show { id } => {
            let s = assistant_service::load_session(&c, &id)?;
            let mut lines = vec![format!("{}  {}", s.session_id, s.title)];
            for m in &s.messages {
                let role = match m.role {
                    MessageRole::User => "你",
                    MessageRole::Assistant => "助手",
                };
                lines.push(format!("{role}  {}", m.text));
                let Some(d) = &m.draft else { continue };
                let status = if m.commit.is_some() {
                    "已确认"
                } else {
                    "等你确认"
                };
                lines.push(format!("  {status}  {}", d.draft_id));
                match &d.payload {
                    DraftPayload::Navigate { page } => {
                        lines.push(format!("  打开{}", page_name(*page)))
                    }
                    DraftPayload::Items { items } => {
                        for item in items {
                            let label = if d.settled_item_ids.contains(&item.item_id) {
                                "已保留"
                            } else if m
                                .commit
                                .as_ref()
                                .is_some_and(|a| !a.item_ids.contains(&item.item_id))
                            {
                                "未勾选"
                            } else {
                                status
                            };
                            let op = match &item.op {
                                DraftOp::Create => "新增".into(),
                                DraftOp::Update { before, .. } => format!(
                                    "修改 {}（{}）→",
                                    before.title,
                                    schedule_text(&before.schedule, false)
                                ),
                            };
                            lines.push(format!(
                                "  [{label}] {op} {}（{}）",
                                item.title,
                                schedule_text(&item.schedule, false)
                            ));
                        }
                    }
                }
            }
            Ok(Out {
                text: lines.join("\n"),
                data: json!(s),
            })
        }
    }
}
