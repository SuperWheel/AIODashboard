use crate::{util, Out};
use clap::Subcommand;
use dashboard_core::{connectors, reminder_plan, CoreResult};
use serde_json::{json, Value};

#[derive(Subcommand)]
pub enum ConnectorCmd {
    List,
    Show { name: String },
    Links,
}
#[derive(Subcommand)]
pub enum ReminderCmd {
    Upcoming {
        #[arg(long)]
        limit: Option<usize>,
    },
}

fn out(data: Value) -> Out {
    Out {
        text: format!("{data:#}"),
        data,
    }
}
pub fn connector(cmd: ConnectorCmd) -> CoreResult<Out> {
    let c = util::open_conn()?;
    Ok(out(match cmd {
        ConnectorCmd::List => json!(connectors::list(&c, None, &connectors::registry())?),
        ConnectorCmd::Show { name } => json!(connectors::show(&c, None, &name)?),
        ConnectorCmd::Links => connectors::links(&c)?,
    }))
}
pub fn reminder(ReminderCmd::Upcoming { limit }: ReminderCmd) -> CoreResult<Out> {
    Ok(out(json!(reminder_plan::upcoming(
        &util::open_conn()?,
        None,
        limit
    )?)))
}
