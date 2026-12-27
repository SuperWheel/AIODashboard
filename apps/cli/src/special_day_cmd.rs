//! 特殊日命令。编号解析、日期计算和校验由 core 处理。
use crate::{actor, util, Out};
use clap::{Args, Subcommand};
use dashboard_core::{
    special_day::SpecialDayView,
    special_day_service::{self as service, CreateSpecialDayInput, EditSpecialDay},
    CoreError, CoreResult,
};
use dashboard_domain::{SpecialDay, SpecialDayKind, SpecialDayReminder, SpecialDayRepeat};
use serde_json::json;

#[derive(Args)]
pub struct Fields {
    #[arg(long)]
    notes: Option<String>,
    #[arg(long, value_name = "#RRGGBB")]
    color: Option<String>,
    #[arg(long, value_name = "yearly|none", value_parser = parse_repeat)]
    repeat: Option<SpecialDayRepeat>,
    /// 提前天数和提醒时刻，可重复，例如 --remind 1@09:00
    #[arg(long, value_name = "DAYS@HH:MM", allow_hyphen_values = true)]
    remind: Vec<String>,
}

#[derive(Subcommand)]
pub enum SpecialDayCmd {
    /// 按手动顺序列出特殊日
    List,
    /// 按首页卡片次序列出特殊日
    Home,
    /// 查看详情
    Show { id: String },
    /// 新建特殊日
    Add {
        #[arg(
            required_unless_present = "name",
            conflicts_with = "name",
            value_name = "NAME"
        )]
        positional: Option<String>,
        #[arg(long)]
        name: Option<String>,
        #[arg(long, value_name = "birthday|anniversary|countdown", value_parser = parse_kind)]
        kind: SpecialDayKind,
        #[arg(long, value_name = "YYYY-MM-DD")]
        day: String,
        #[command(flatten)]
        fields: Fields,
    },
    /// 修改特殊日，传入提醒时替换原有提醒
    #[command(group(clap::ArgGroup::new("patch").required(true).multiple(true).args(["name","day","notes","color","repeat","remind","no_remind"])))]
    Edit {
        id: String,
        #[arg(long)]
        name: Option<String>,
        #[arg(long, value_name = "YYYY-MM-DD")]
        day: Option<String>,
        #[command(flatten)]
        fields: Fields,
        /// 清空提醒
        #[arg(long, conflicts_with = "remind")]
        no_remind: bool,
    },
    /// 按给定次序排列，未列出的排在后面
    Reorder {
        #[arg(required = true, value_name = "ID")]
        ids: Vec<String>,
    },
    /// 按次序选择首页卡片，不传编号时恢复默认
    SetHome {
        #[arg(value_name = "ID")]
        ids: Vec<String>,
    },
    /// 批量软删除
    Delete {
        #[arg(required = true, value_name = "ID")]
        ids: Vec<String>,
    },
    /// 批量恢复
    Restore {
        #[arg(required = true, value_name = "ID")]
        ids: Vec<String>,
    },
}

fn parse_kind(value: &str) -> Result<SpecialDayKind, &'static str> {
    match value {
        "birthday" => Ok(SpecialDayKind::Birthday),
        "anniversary" => Ok(SpecialDayKind::Anniversary),
        "countdown" => Ok(SpecialDayKind::Countdown),
        _ => Err("类型应为 birthday、anniversary 或 countdown"),
    }
}

fn parse_repeat(value: &str) -> Result<SpecialDayRepeat, &'static str> {
    match value {
        "yearly" => Ok(SpecialDayRepeat::Yearly),
        "none" => Ok(SpecialDayRepeat::None),
        _ => Err("重复方式应为 yearly 或 none"),
    }
}

fn parse_remind(value: &str) -> CoreResult<SpecialDayReminder> {
    let invalid = || CoreError::Validation("提醒格式应为 提前天数@HH:MM，例如 1@09:00".into());
    let (days, time) = value.split_once('@').ok_or_else(invalid)?;
    if !matches!(
        time.as_bytes(),
        [b'0'..=b'9', b'0'..=b'9', b':', b'0'..=b'9', b'0'..=b'9']
    ) {
        return Err(invalid());
    }
    Ok(SpecialDayReminder {
        days_before: days.parse().map_err(|_| invalid())?,
        time: time.into(),
    })
}

fn reminders(values: &[String]) -> CoreResult<Vec<SpecialDayReminder>> {
    values.iter().map(|s| parse_remind(s)).collect()
}

fn line(view: &SpecialDayView) -> String {
    let d = &view.special_day;
    let occurrence = &view.occurrence;
    let distance = match occurrence.days_until {
        0 => "今天".into(),
        n if n < 0 => format!("已过 {} 天", -n),
        n => format!("还有 {n} 天"),
    };
    let years = match (d.kind, occurrence.years) {
        (SpecialDayKind::Birthday, Some(n)) => format!("  {n} 岁"),
        (SpecialDayKind::Anniversary, Some(n)) => format!("  {n} 周年"),
        _ => String::new(),
    };
    let home = match view.home_position {
        Some(n) => format!("首页第 {n} 张"),
        None => "不在首页".into(),
    };
    format!(
        "{}  {}  {}（{distance}）{years}  {home}",
        d.id, d.name, occurrence.day
    )
}

pub(super) fn rows(views: &[SpecialDayView]) -> String {
    views.iter().map(line).collect::<Vec<_>>().join("\n")
}

fn views_out(views: Vec<SpecialDayView>) -> Out {
    Out {
        text: rows(&views),
        data: json!(views),
    }
}

pub(super) fn run(cmd: SpecialDayCmd, json_mode: bool) -> CoreResult<Out> {
    let c = util::open_conn()?;
    let written_text = |d: &SpecialDay| {
        if json_mode {
            return String::new();
        }
        if d.deleted_at.is_some() {
            return format!("{}  {}（已删除）", d.id, d.name);
        }
        // 写入已提交，回读失败时仍回显原行。
        service::show(&c, &d.id)
            .map(|v| line(&v))
            .unwrap_or_else(|_| format!("{}  {}  {}", d.id, d.name, d.day))
    };
    let set_deleted = |ids: &[String], deleted| {
        let items = service::set_deleted(&c, ids, deleted, actor())?;
        Ok(Out {
            text: items
                .iter()
                .map(written_text)
                .collect::<Vec<_>>()
                .join("\n"),
            data: json!(items),
        })
    };
    let item = match cmd {
        SpecialDayCmd::List => return Ok(views_out(service::list(&c)?)),
        SpecialDayCmd::Home => return Ok(views_out(service::home(&c)?)),
        SpecialDayCmd::Show { id } => {
            let view = service::show(&c, &id)?;
            let mut text = line(&view);
            if !view.special_day.notes.is_empty() {
                text.push_str(&format!("\n{}", view.special_day.notes));
            }
            if let Some(at) = &view.next_remind_at {
                text.push_str(&format!("\n下次提醒 {at}"));
            }
            return Ok(Out {
                text,
                data: json!(view),
            });
        }
        SpecialDayCmd::Add {
            positional,
            name,
            kind,
            day,
            fields,
        } => {
            let input = CreateSpecialDayInput {
                kind,
                name: name.or(positional).unwrap_or_default(),
                day,
                notes: fields.notes.unwrap_or_default(),
                color: fields.color,
                repeat: fields.repeat,
                reminders: reminders(&fields.remind)?,
            };
            service::create(&c, &input, actor())?
        }
        SpecialDayCmd::Edit {
            id,
            name,
            day,
            fields,
            no_remind,
        } => {
            let patch = EditSpecialDay {
                name,
                day,
                notes: fields.notes,
                color: fields.color,
                repeat: fields.repeat,
                reminders: (no_remind || !fields.remind.is_empty())
                    .then(|| reminders(&fields.remind))
                    .transpose()?,
            };
            service::edit(&c, &id, &patch, actor())?
        }
        SpecialDayCmd::Reorder { ids } => {
            return Ok(views_out(service::reorder(&c, &ids, actor())?))
        }
        SpecialDayCmd::SetHome { ids } => {
            return Ok(views_out(service::set_home(&c, &ids, actor())?))
        }
        SpecialDayCmd::Delete { ids } => return set_deleted(&ids, true),
        SpecialDayCmd::Restore { ids } => return set_deleted(&ids, false),
    };
    Ok(Out {
        text: written_text(&item),
        data: json!(item),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_remind_format_leaves_ranges_to_core() {
        for (value, days, time) in [
            ("1@09:00", 1, "09:00"),
            ("31@24:60", 31, "24:60"),
            ("-1@08:30", -1, "08:30"),
        ] {
            let parsed = parse_remind(value).unwrap();
            assert_eq!(parsed.days_before, days);
            assert_eq!(parsed.time, time);
        }
        for invalid in [
            "09:00", "@09:00", "x@09:00", "1@", "1@9:00", "1@09:xx", "1@09:00@",
        ] {
            assert!(parse_remind(invalid).is_err(), "{invalid}");
        }
    }
}
