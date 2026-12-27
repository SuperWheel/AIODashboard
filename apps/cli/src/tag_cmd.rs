//! 待办标签命令。
use crate::{actor, util, Out};
use clap::Subcommand;
use dashboard_core::{tag_service as service, CoreResult};
use dashboard_domain::Tag;
use serde_json::json;

#[derive(Subcommand)]
pub enum TagCmd {
    /// 列出未删除的标签
    List,
    /// 新建标签，例如 tag add 学习 --color '#336699'
    Add {
        #[arg(
            required_unless_present = "name",
            conflicts_with = "name",
            value_name = "NAME"
        )]
        positional: Option<String>,
        #[arg(long)]
        name: Option<String>,
        #[arg(long, value_name = "#RRGGBB")]
        color: String,
    },
    /// 修改名称、颜色或排序值
    #[command(group(clap::ArgGroup::new("patch").required(true).multiple(true).args(["name", "color", "sort_order"])))]
    Edit {
        id: String,
        #[arg(long)]
        name: Option<String>,
        #[arg(long, value_name = "#RRGGBB")]
        color: Option<String>,
        #[arg(long, allow_negative_numbers = true)]
        sort_order: Option<f64>,
    },
    /// 软删除标签
    Delete { id: String },
    /// 恢复已删除的标签
    Restore { id: String },
}

fn line(t: &Tag) -> String {
    let state = if t.deleted_at.is_some() {
        "（已删除）"
    } else {
        ""
    };
    format!("{}  {}  {}{state}", t.id, t.color, t.name)
}

pub(super) fn run(cmd: TagCmd) -> CoreResult<Out> {
    let c = util::open_conn()?;
    let resolve = |id: &str| service::resolve_id(&c, id);
    let tag = match cmd {
        TagCmd::List => {
            let tags = service::list(&c)?;
            return Ok(Out {
                text: tags.iter().map(line).collect::<Vec<_>>().join("\n"),
                data: json!(tags),
            });
        }
        TagCmd::Add {
            positional,
            name,
            color,
        } => service::create(
            &c,
            &name.or(positional).unwrap_or_default(),
            &color,
            actor(),
        )?,
        TagCmd::Edit {
            id,
            name,
            color,
            sort_order,
        } => {
            let patch = service::EditTag {
                name,
                color,
                sort_order,
            };
            service::edit(&c, &resolve(&id)?, &patch, actor())?
        }
        TagCmd::Delete { id } => service::set_deleted(&c, &resolve(&id)?, true, actor())?,
        TagCmd::Restore { id } => service::set_deleted(&c, &resolve(&id)?, false, actor())?,
    };
    Ok(Out {
        text: line(&tag),
        data: json!(tag),
    })
}
