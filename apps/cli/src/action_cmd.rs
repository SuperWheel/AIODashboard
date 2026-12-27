use crate::{actor, util, Out};
use clap::Subcommand;
use dashboard_core::{actions, CoreError, CoreResult};
use serde_json::json;

#[derive(Subcommand)]
pub enum ActionCmd {
    /// 列出动作与参数
    List,
    /// 直接执行。target 填完整 ID 或唯一后缀
    Run {
        name: String,
        #[arg(long, default_value = "{}", value_name = "JSON")]
        args: String,
    },
}

pub(super) fn run(cmd: ActionCmd) -> CoreResult<Out> {
    match cmd {
        ActionCmd::List => {
            let list = actions::catalog();
            Ok(Out {
                data: json!(list),
                text: list
                    .iter()
                    .map(|a| format!("{}  {}  {}", a.name, a.category, a.description))
                    .collect::<Vec<_>>()
                    .join("\n"),
            })
        }
        ActionCmd::Run { name, args } => {
            let args = serde_json::from_str(&args)
                .map_err(|e| CoreError::Validation(format!("--args 需要 JSON 对象：{e}")))?;
            let data = actions::run(&util::open_conn()?, &name, args, actor())?;
            let text = data["url"]
                .as_str()
                .filter(|_| data.get("rows").is_none())
                .map(str::to_owned)
                .unwrap_or_else(|| format!("{data:#}"));
            Ok(Out { text, data })
        }
    }
}
