use super::*;
#[test]
fn t13_reminder_round_trip_and_prompt() {
    let f = fixture(None);
    f.service();
    let events=f.turn(None,vec![Tool("propose".into(),json!({"actions":[{"action":"todo.create","args":{"title":"早课","schedule":{"start":{"day":"2026-12-31","time":"09:00"}},"remind_minutes":60}}]}))]);
    let prompt = f.last().1;
    for s in [
        "remind_minutes",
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
    assert_eq!(read()[0].todo.remind_minutes, Some(60));
    assert!(svc::undo(&f.c, &a.commit_id).unwrap().kept.is_empty());
    assert!(read().is_empty());
}
