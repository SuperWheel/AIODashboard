use super::{Note, Series, Skip, SystemEntry, Time};
use crate::repeat;
use chrono::{Datelike, NaiveDate};
use dashboard_domain::{RepeatSpec, Schedule, TodoRepeat};
use std::collections::BTreeMap;

const DAYS: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

impl Series {
    pub(super) fn rule(&self) -> Result<repeat::Rule, Skip> {
        repeat::Rule::new(
            self.spec.clone(),
            &Schedule::on(&self.anchor.to_string()),
            false,
        )
        .ok()
        .flatten()
        .ok_or(Skip::InvalidRepeat)
    }

    pub(super) fn rule_at(&self, time: Time) -> Result<repeat::Rule, Skip> {
        if matches!(time, Time::Special { .. })
            && (self.spec.repeat != TodoRepeat::Yearly || self.spec.interval != 1)
        {
            return Err(Skip::InvalidRepeat);
        }
        let first = time.start().ok_or(Skip::Undated)?;
        let rule = self.rule()?;
        if first < self.anchor || !rule.contains(first) {
            return Err(Skip::InvalidRepeat);
        }
        Ok(rule)
    }

    pub(super) fn encode(&self, time: Time, notes: &mut Vec<Note>) -> Result<String, Skip> {
        let rule = self.rule_at(time)?;
        let n = self.spec.interval;
        let day = self.anchor.day();
        Ok(match self.spec.repeat {
            TodoRepeat::Daily => format!("FREQ=DAILY;INTERVAL={n}"),
            TodoRepeat::Weekly => {
                let mut days = rule.spec().weekdays;
                if days.is_empty() {
                    days.push(self.anchor.weekday().number_from_monday() as u8);
                }
                let names = days
                    .iter()
                    .map(|d| DAYS[usize::from(*d) - 1])
                    .collect::<Vec<_>>()
                    .join(",");
                format!("FREQ=WEEKLY;INTERVAL={n};WKST=MO;BYDAY={names}")
            }
            TodoRepeat::Monthly => {
                if matches!(day, 29 | 30) {
                    notes.push(Note::FebruaryGap);
                }
                let md = if day == 31 { -1 } else { day as i32 };
                format!("FREQ=MONTHLY;INTERVAL={n};BYMONTHDAY={md}")
            }
            TodoRepeat::Yearly => {
                let leap = if (self.anchor.month(), day) == (2, 29) {
                    ";BYMONTH=2;BYMONTHDAY=-1"
                } else {
                    ""
                };
                format!("FREQ=YEARLY;INTERVAL={n}{leap}")
            }
            TodoRepeat::None => return Err(Skip::InvalidRepeat),
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnsupportedRule;

fn weekday(s: &str) -> Result<u8, UnsupportedRule> {
    DAYS.iter()
        .position(|&v| v == s)
        .map(|n| n as u8 + 1)
        .ok_or(UnsupportedRule)
}

// 起点提示只能解释等价规则，不能覆盖系统明确写出的限制条件。
pub fn parse_rrule(
    entry: &SystemEntry,
    first: NaiveDate,
    prior: Option<&Series>,
) -> Result<Option<Series>, UnsupportedRule> {
    if [
        &entry.rdate,
        &entry.exdate,
        &entry.exrule,
        &entry.original_id,
    ]
    .iter()
    .any(|s| s.as_deref().is_some_and(|s| !s.is_empty()))
        || entry.original_begin.is_some()
    {
        return Err(UnsupportedRule);
    }
    let Some(raw) = entry.rrule.as_deref().filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let raw = raw.trim().to_ascii_uppercase();
    let mut fields = BTreeMap::new();
    for part in raw.strip_prefix("RRULE:").unwrap_or(&raw).split(';') {
        let (k, v) = part.split_once('=').ok_or(UnsupportedRule)?;
        if fields.insert(k, v).is_some() {
            return Err(UnsupportedRule);
        }
    }
    let interval = fields
        .remove("INTERVAL")
        .unwrap_or("1")
        .parse::<u8>()
        .map_err(|_| UnsupportedRule)?;
    if !(1..=99).contains(&interval) {
        return Err(UnsupportedRule);
    }
    let wkst = weekday(fields.remove("WKST").unwrap_or("MO"))?;
    let mut weekdays = vec![];
    let mut anchor = first;
    let freq = fields.remove("FREQ").ok_or(UnsupportedRule)?;
    let repeat = match freq {
        "DAILY" => TodoRepeat::Daily,
        "WEEKLY" => {
            if interval > 1 && wkst != 1 {
                return Err(UnsupportedRule);
            }
            if let Some(v) = fields.remove("BYDAY") {
                weekdays = v.split(',').map(weekday).collect::<Result<_, _>>()?;
                weekdays.sort_unstable();
                weekdays.dedup();
                if !weekdays.contains(&(first.weekday().number_from_monday() as u8)) {
                    return Err(UnsupportedRule);
                }
                if weekdays.len() == 1 {
                    weekdays.clear();
                }
            }
            TodoRepeat::Weekly
        }
        "MONTHLY" => {
            let day = match fields.remove("BYMONTHDAY") {
                Some(v) => v.parse::<i32>().map_err(|_| UnsupportedRule)?,
                None => first.day() as i32,
            };
            // 正的 31 在短月跳过，负的 1 才是每月最后一天。
            let target = match day {
                -1 => 31,
                1..=30 => day as u32,
                _ => return Err(UnsupportedRule),
            };
            if first.day() != target {
                anchor = prior
                    .filter(|p| p.anchor.day() == target)
                    .ok_or(UnsupportedRule)?
                    .anchor;
            }
            TodoRepeat::Monthly
        }
        "YEARLY" => {
            if fields.contains_key("BYMONTHDAY") && !fields.contains_key("BYMONTH") {
                return Err(UnsupportedRule);
            }
            let month = fields
                .remove("BYMONTH")
                .map(str::parse::<u32>)
                .transpose()
                .map_err(|_| UnsupportedRule)?
                .unwrap_or(first.month());
            let day = fields
                .remove("BYMONTHDAY")
                .map(str::parse::<i32>)
                .transpose()
                .map_err(|_| UnsupportedRule)?
                .unwrap_or(first.day() as i32);
            if month != first.month() {
                return Err(UnsupportedRule);
            }
            if month == 2 && day == -1 {
                if first.day() != 29 {
                    anchor = prior
                        .filter(|p| p.anchor.month() == 2 && p.anchor.day() == 29)
                        .ok_or(UnsupportedRule)?
                        .anchor;
                }
            } else if day != first.day() as i32 || (month == 2 && day == 29) {
                return Err(UnsupportedRule);
            }
            TodoRepeat::Yearly
        }
        _ => return Err(UnsupportedRule),
    };
    if !fields.is_empty() {
        return Err(UnsupportedRule);
    }
    let spec = RepeatSpec {
        repeat,
        interval,
        weekdays,
    };
    if let Some(p) = prior.filter(|p| p.spec == spec && p.rule().is_ok_and(|r| r.contains(first))) {
        let compatible = match repeat {
            TodoRepeat::Monthly => p.anchor.day() == anchor.day(),
            TodoRepeat::Yearly => {
                (p.anchor.month(), p.anchor.day()) == (anchor.month(), anchor.day())
            }
            _ => true,
        };
        if compatible {
            return Ok(Some(p.clone()));
        }
    }
    let series = Series { spec, anchor };
    if !series.rule().is_ok_and(|r| r.contains(first)) {
        return Err(UnsupportedRule);
    }
    Ok(Some(series))
}
