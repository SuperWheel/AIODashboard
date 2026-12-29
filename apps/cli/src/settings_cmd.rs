use crate::{actor, util, Out};
use clap::Subcommand;
use dashboard_core::{preferences, CoreError, CoreResult};
use serde_json::{json, Value};

#[derive(Subcommand)]
pub enum SettingsCmd {
    /// 查看当前设置，含默认值
    Get,
    /// 修改一项或多项设置
    Set {
        #[arg(long)]
        theme: Option<String>,
        #[arg(long)]
        accent: Option<String>,
        #[arg(long, allow_negative_numbers = true)]
        week_start: Option<i64>,
        #[arg(long)]
        late_reminder: Option<bool>,
        #[arg(long)]
        reminder_show_title: Option<bool>,
        #[arg(long)]
        hold_to_talk: Option<bool>,
        #[arg(long)]
        assistant_host: Option<String>,
    },
}

pub(super) fn run(cmd: SettingsCmd) -> CoreResult<Out> {
    let conn = util::open_conn()?;
    if let SettingsCmd::Set {
        theme,
        accent,
        week_start,
        late_reminder,
        reminder_show_title,
        hold_to_talk,
        assistant_host,
    } = cmd
    {
        let patch: serde_json::Map<_, _> = [
            ("theme", json!(theme)),
            ("accent", json!(accent)),
            ("week_start", json!(week_start)),
            ("late_reminder", json!(late_reminder)),
            ("reminder_show_title", json!(reminder_show_title)),
            ("hold_to_talk", json!(hold_to_talk)),
            ("assistant_host", json!(assistant_host)),
        ]
        .into_iter()
        .filter(|(_, v)| !v.is_null())
        .map(|(k, v)| (k.to_owned(), v))
        .collect();
        if patch.is_empty() {
            return Err(CoreError::Validation("请至少指定一项设置".into()));
        }
        preferences::set(&conn, Value::Object(patch), actor())?;
    }
    let data = preferences::current(&conn)?;
    Ok(Out {
        text: format!("{data:#}"),
        data,
    })
}
