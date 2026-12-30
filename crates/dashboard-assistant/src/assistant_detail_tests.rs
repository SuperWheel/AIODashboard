use super::*;
#[test]
fn t13_reminder_round_trip_and_prompt() {
    let f = fixture(None);
    f.service();
    let events=f.turn(None,vec![Tool("propose".into(),json!({"actions":[{"action":"todo.create","args":{"title":"早课","schedule":{"start":{"day":"2026-12-31","time":"09:00"}},"reminders":[60]}}]}))]);
    let prompt = f.last().1;
    for s in [
        "reminders",
        "几点",
        "通知",
        "children",
        "capabilities.list",
        "<当前模型>",
        "abc",
        "thinking",
    ] {
        assert!(prompt.contains(s), "{s}");
    }
    assert!(!prompt.contains(KEY) && !prompt.contains("example.test"));
    let draft = events
        .iter()
        .find_map(|e| {
            if let AssistantEvent::Draft { draft } = e {
                Some(draft)
            } else {
                None
            }
        })
        .unwrap();
    let a = svc::confirm(
        &f.c,
        &draft.draft_id,
        &[draft.payload.items()[0].item_id.clone()],
    )
    .unwrap();
    let read = || dashboard_core::todo_service::search(&f.c, "早课", None).unwrap();
    assert_eq!(read()[0].todo.reminders, [60]);
    assert!(svc::undo(&f.c, &a.commit_id).unwrap().kept.is_empty());
    assert!(read().is_empty());
}

#[test]
fn j10_prompt_and_action_contract() {
    let f = fixture(None);
    f.chat(None);
    let prompt = f.last().1;
    for phrase in [
        "待办和日程怎么选",
        "日程不用勾",
        "只说了开始时间",
        "schedule.end",
        "reminders",
    ] {
        assert!(prompt.contains(phrase), "{phrase}");
    }
    let tools = dashboard_core::actions::tool_specs();
    assert_eq!(
        tools.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
        ["query", "propose"]
    );
    for old in ["period", "remind_minutes"] {
        assert!(!prompt.contains(old));
        assert!(!json!(tools).to_string().contains(old));
        assert!(!json!(dashboard_core::actions::catalog())
            .to_string()
            .contains(old));
    }
}

#[test]
fn j11_fake_engine_event_and_due() {
    let f = fixture(None);
    let days = svc::date_table().unwrap();
    let tomorrow = &days[1].day;
    let friday = &days.iter().find(|d| d.weekday == "星期五").unwrap().day;
    for (text, title, kind, schedule) in [
        (
            "明天三点到四点开会",
            "开会",
            "event",
            json!({"start":{"day":tomorrow,"time":"15:00"},"end":{"day":tomorrow,"time":"16:00"}}),
        ),
        (
            "周五前交报告",
            "交报告",
            "todo",
            json!({"end":{"day":friday}}),
        ),
    ] {
        f.fake.push(vec![Tool("propose".into(),json!({"actions":[{"action":"todo.create","args":{"title":title,"kind":kind,"schedule":schedule}}]}))]);
        let mut draft = None;
        f.app
            .send(request(None, text), &mut |e| {
                if let AssistantEvent::Draft { draft: d } = e {
                    draft = Some(d)
                }
            })
            .unwrap();
        let d = draft.unwrap();
        let read = || dashboard_core::todo_service::search(&f.c, title, None).unwrap();
        assert!(read().is_empty());
        svc::confirm(
            &f.c,
            &d.draft_id,
            std::slice::from_ref(&d.payload.items()[0].item_id),
        )
        .unwrap();
        let t = &read()[0].todo;
        assert_eq!(json!(t.kind), kind);
        assert_eq!(json!(t.schedule)["end"]["day"], schedule["end"]["day"]);
        assert_eq!(
            json!(t.schedule)["start"]["time"],
            schedule["start"]["time"]
        );
        assert_eq!(json!(t.schedule)["end"]["time"], schedule["end"]["time"]);
    }
}

#[test]
fn r025_b7_prompt_requires_explicit_reminder_intent() {
    let f = fixture(None);
    f.chat(None);
    let prompt = f.last().1;
    let (rules, _) = prompt.split_once("<今天>").unwrap();
    for phrase in [
        "明确要求才填 reminders",
        "没提就省略",
        "取消填 []",
        "没说提前多久填 [0]",
        "remind_alarm=true",
        "同时填 reminders",
        "提醒我",
        "到点叫我",
        "别忘了提醒",
        "设个闹钟",
        "记一下",
        "别忘了买菜",
        "明天三点开会",
        "只改其他字段时省略 reminders",
    ] {
        assert!(rules.contains(phrase), "{phrase}");
    }
    assert!(!rules.contains("新建有日期默认准时"));
}
