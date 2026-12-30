//! 特殊日桌面接口。
use crate::{actor, conn, todo_commands::message, R};
use dashboard_core::{
    special_day::SpecialDayView,
    special_day_service::{self as service, CreateSpecialDayInput, EditSpecialDay},
};
use dashboard_domain::{SpecialDay, SpecialDayKind, SpecialDayReminder, SpecialDayRepeat};
use serde::Deserialize;

// 入参用 camelCase，也可直接传回视图里的提醒。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Reminder {
    #[serde(alias = "days_before")]
    days_before: i64,
    time: String,
}

fn reminders(values: Vec<Reminder>) -> Vec<SpecialDayReminder> {
    values
        .into_iter()
        .map(|r| SpecialDayReminder {
            days_before: r.days_before,
            time: r.time,
        })
        .collect()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateParams {
    kind: SpecialDayKind,
    name: String,
    day: String,
    #[serde(default)]
    notes: String,
    color: Option<String>,
    repeat: Option<SpecialDayRepeat>,
    #[serde(default)]
    reminders: Vec<Reminder>,
}

impl From<CreateParams> for CreateSpecialDayInput {
    fn from(p: CreateParams) -> Self {
        Self {
            kind: p.kind,
            name: p.name,
            day: p.day,
            notes: p.notes,
            color: p.color,
            repeat: p.repeat,
            reminders: reminders(p.reminders),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct EditPatch {
    name: Option<String>,
    day: Option<String>,
    notes: Option<String>,
    color: Option<String>,
    repeat: Option<SpecialDayRepeat>,
    reminders: Option<Vec<Reminder>>,
}

impl From<EditPatch> for EditSpecialDay {
    fn from(p: EditPatch) -> Self {
        Self {
            name: p.name,
            day: p.day,
            notes: p.notes,
            color: p.color,
            repeat: p.repeat,
            reminders: p.reminders.map(reminders),
        }
    }
}

#[tauri::command]
pub(crate) fn special_day_list() -> R<Vec<SpecialDayView>> {
    service::list(&conn()?).map_err(message)
}

#[tauri::command]
pub(crate) fn special_day_home() -> R<Vec<SpecialDayView>> {
    service::home(&conn()?).map_err(message)
}

#[tauri::command]
pub(crate) fn special_day_show(id: String) -> R<SpecialDayView> {
    service::show(&conn()?, &id).map_err(message)
}

#[tauri::command]
pub(crate) fn special_day_create(params: CreateParams) -> R<SpecialDay> {
    service::create(&conn()?, &params.into(), actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn special_day_edit(id: String, patch: EditPatch) -> R<SpecialDay> {
    service::edit(&conn()?, &id, &patch.into(), actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn special_day_reorder(ids: Vec<String>) -> R<Vec<SpecialDayView>> {
    service::reorder(&conn()?, &ids, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn special_day_set_home(ids: Vec<String>) -> R<Vec<SpecialDayView>> {
    service::set_home(&conn()?, &ids, actor()).map_err(message)
}

#[tauri::command]
pub(crate) fn special_day_set_deleted(ids: Vec<String>, deleted: bool) -> R<Vec<SpecialDay>> {
    service::set_deleted(&conn()?, &ids, deleted, actor()).map_err(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use dashboard_core::{special_day::SpecialDayOccurrence, todo_view::DayAgenda};
    use serde_json::{from_value, json};

    #[test]
    fn special_day_create_camel_case_and_defaults() {
        let params: CreateParams = from_value(json!({
            "kind":"birthday", "name":"小林", "day":"2000-12-30",
            "notes":"蛋糕", "color":"#AB12FF", "repeat":"yearly",
            "reminders":[{"daysBefore":1,"time":"09:00"}]
        }))
        .unwrap();
        let input: CreateSpecialDayInput = params.into();
        assert_eq!(input.kind, SpecialDayKind::Birthday);
        assert_eq!(input.name, "小林");
        assert_eq!(input.day, "2000-12-30");
        assert_eq!(input.notes, "蛋糕");
        assert_eq!(input.color.as_deref(), Some("#AB12FF"));
        assert_eq!(input.repeat, Some(SpecialDayRepeat::Yearly));
        assert_eq!(
            input.reminders,
            [SpecialDayReminder {
                days_before: 1,
                time: "09:00".into()
            }]
        );

        let minimal: CreateParams = from_value(json!({
            "kind":"countdown", "name":"考试", "day":"2027-01-01"
        }))
        .unwrap();
        let input: CreateSpecialDayInput = minimal.into();
        assert!(input.notes.is_empty() && input.reminders.is_empty());
        assert!(input.color.is_none() && input.repeat.is_none());
    }

    #[test]
    fn special_day_edit_camel_case_missing_and_clear() {
        let patch = |value| EditSpecialDay::from(from_value::<EditPatch>(value).unwrap());
        let renamed = patch(json!({"name":"改名"}));
        assert_eq!(renamed.name.as_deref(), Some("改名"));
        assert!(renamed.reminders.is_none());
        assert_eq!(patch(json!({"reminders":[]})).reminders, Some(vec![]));
        for key in ["daysBefore", "days_before"] {
            let edited = patch(json!({
                "day":"2027-01-01", "notes":"", "color":"#001122", "repeat":"none",
                "reminders":[{(key):2,"time":"10:30"}]
            }));
            assert_eq!(edited.day.as_deref(), Some("2027-01-01"));
            assert_eq!(edited.notes.as_deref(), Some(""));
            assert_eq!(edited.color.as_deref(), Some("#001122"));
            assert_eq!(edited.repeat, Some(SpecialDayRepeat::None));
            assert_eq!(
                edited.reminders.unwrap(),
                [SpecialDayReminder {
                    days_before: 2,
                    time: "10:30".into()
                }]
            );
        }
        assert!(from_value::<EditPatch>(json!({"kind":"anniversary"})).is_err());
    }

    #[test]
    fn special_day_response_matches_typescript() {
        let mut expected = json!({
            "id":"spd_1", "kind":"anniversary", "name":"入职", "notes":"", "day":"2020-12-30",
            "color":"#C08424", "repeat":"yearly", "reminders":[{"days_before":1,"time":"09:00"}],
            "sort_order":1.0, "home_rank":null, "created_at":"2026-12-27T00:00:00Z",
            "updated_at":"2026-12-27T00:00:00Z", "deleted_at":null
        });
        let special_day: SpecialDay = from_value(expected.clone()).unwrap();
        assert_eq!(json!(special_day), expected);
        let view = SpecialDayView {
            source: "aiolist",
            source_readonly: false,
            special_day,
            occurrence: SpecialDayOccurrence {
                day: "2026-12-30".into(),
                days_until: 3,
                years: Some(6),
            },
            elapsed_days: Some(2188),
            is_past: false,
            home_position: Some(1),
            next_remind_at: Some("2026-12-29T09:00".into()),
        };
        expected["source"] = json!("aiolist");
        expected["source_readonly"] = json!(false);
        expected["occurrence"] = json!({"day":"2026-12-30","days_until":3,"years":6});
        expected["elapsed_days"] = json!(2188);
        expected["is_past"] = json!(false);
        expected["home_position"] = json!(1);
        expected["next_remind_at"] = json!("2026-12-29T09:00");
        assert_eq!(json!(view), expected);
        let agenda = DayAgenda {
            special_days: vec![view],
            ..Default::default()
        };
        assert_eq!(json!(agenda)["special_days"], json!([expected]));
    }
}
