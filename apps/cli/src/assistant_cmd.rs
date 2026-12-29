use crate::{util, Out};
use clap::Subcommand;
use dashboard_core::{assistant_service, CoreResult};
use dashboard_domain::{DraftPayload, MessageRole, ProcessStatus};
use serde_json::json;

#[derive(Subcommand)]
pub enum AssistantCmd {
    /// 查看当前服务、模型和思考强度
    Model,
    /// 按最近更新时间列出会话
    Sessions {
        #[arg(long, default_value_t = 20, value_name = "N")]
        limit: usize,
    },
    /// 查看会话消息、草稿和确认结果
    Show { id: String },
}

pub(super) fn run(cmd: AssistantCmd) -> CoreResult<Out> {
    match cmd {
        AssistantCmd::Model => {
            let settings = dashboard_assistant::FileSettings::new(
                dashboard_storage::default_data_dir().join("assistant"),
            );
            let data = settings.current_model()?;
            Ok(Out {
                text: format!("{data:#}"),
                data,
            })
        }
        AssistantCmd::Sessions { limit } => {
            let c = util::open_conn()?;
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
            let c = util::open_conn()?;
            let s = assistant_service::session_metadata(&c, &id)?;
            let mut lines = vec![format!("{}  {}", s.session_id, s.title)];
            for m in &s.messages {
                let role = match m.role {
                    MessageRole::User => "你",
                    MessageRole::Assistant => "助手",
                };
                let text = if m.text.trim().is_empty()
                    && m.process
                        .as_ref()
                        .is_some_and(|p| p.status == ProcessStatus::Stopped)
                {
                    "已停止"
                } else {
                    &m.text
                };
                lines.push(format!("{role}  {text}"));
                for a in &m.attachments {
                    lines.push(format!("  {}  {} B", a.name, a.size_bytes));
                }
                for result in &m.results {
                    lines.push(format!("  {}", result.title));
                    if let Some(h) = &result.headline {
                        lines.push(format!("  {} {}", h.value, h.unit));
                    }
                    for row in &result.rows {
                        lines.push(format!(
                            "  {}  {}",
                            row.title,
                            row.text.as_deref().unwrap_or("")
                        ));
                    }
                    if result.more > 0 {
                        lines.push(format!("  另有 {} 条", result.more));
                    }
                }
                let Some(d) = &m.draft else { continue };
                let status = if m.commit.is_some() {
                    "已确认"
                } else {
                    "等你确认"
                };
                match &d.payload {
                    DraftPayload::Link {
                        label, url, detail, ..
                    } => lines.push(format!(
                        "  {label} {}  {url}",
                        detail.as_deref().unwrap_or("")
                    )),
                    DraftPayload::Blocked {
                        title,
                        reason,
                        url,
                        label,
                        ..
                    } => lines.push(format!(
                        "  {} {reason}  {label}  {url}",
                        title.as_deref().unwrap_or("")
                    )),
                    DraftPayload::Items { items, .. } => {
                        lines.push(format!("  {status}  {}", d.draft_id));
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
                            lines.push(format!(
                                "  [{label}] {}{} {}",
                                item.verb, item.object, item.title
                            ));
                            for f in &item.fields {
                                let before = f
                                    .before_text
                                    .as_ref()
                                    .map(|t| format!("{t} → "))
                                    .unwrap_or_default();
                                lines.push(format!("    {}  {before}{}", f.label, f.text));
                            }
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
