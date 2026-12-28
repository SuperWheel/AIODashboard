use super::*;
use dashboard_core::{tag_service as tags, todo_service as todos};

#[test]
fn t11_prompt_refresh_on_tag_change() {
    let f = fixture(None);
    let id = f.chat(None);
    tags::create(&f.c, "学习</标签表>", "#123456", Actor::User).unwrap();
    f.chat(Some(&id));
    let (session, prompt) = f.last();
    assert!(!session.resume);
    assert!(prompt.contains(r#"<标签表>["学习\u003c/标签表\u003e"]</标签表>"#));
    assert!(prompt.contains("todo.list") && prompt.contains("没把握"));
    svc::set_include_todos(&f.c, false).unwrap();
    f.chat(Some(&id));
    let (session, prompt) = f.last();
    assert!(!session.resume && !prompt.contains("<标签表>") && !prompt.contains("学习"));
}

#[test]
fn t18_card_reply_rules() {
    let f = fixture(None);
    f.chat(None);
    let prompt = f.last().1;
    assert!(
        prompt.contains("一两句话")
            && prompt.contains("不重复")
            && prompt.contains("列表要短")
            && prompt.contains("不用多级标题")
    );
}

fn send(f: &Fixture, text: &str, events: Vec<FakeEvent>) -> Vec<AssistantEvent> {
    if !events.is_empty() {
        f.fake.push(events);
    }
    let mut out = vec![];
    f.app
        .send(request(None, text), &mut |e| out.push(e))
        .unwrap();
    out
}
fn confirm(f: &Fixture, d: &AssistantDraft) -> String {
    let ids: Vec<_> = d
        .payload
        .items()
        .iter()
        .map(|i| i.item_id.clone())
        .collect();
    svc::confirm(&f.c, &d.draft_id, &ids).unwrap().commit_id
}
fn check_create(f: &Fixture, events: Vec<FakeEvent>) {
    let a = tags::create(&f.c, "运动", "#123456", Actor::User).unwrap();
    let expected = if events.is_empty() {
        "session step step step step step step text draft step process done"
    } else {
        "session step step step text draft step process done"
    };
    let events = check_sequence(send(f, "记下周末游泳", events), expected);
    let [AssistantEvent::Session { .. }, AssistantEvent::Text { .. }, AssistantEvent::Draft { draft }, AssistantEvent::Done] =
        events.as_slice()
    else {
        panic!("{events:?}")
    };
    assert_eq!(draft.payload.items()[0].args["tag"], "运动");
    assert!(todos::search(&f.c, "游泳", None).unwrap().is_empty());
    confirm(f, draft);
    let list = todos::search(&f.c, "游泳", None).unwrap();
    assert_eq!(list[0].todo.tag_id.as_ref(), Some(&a.id));
}
fn check_batch(f: &Fixture, events: Vec<FakeEvent>) {
    let before = tags::list(&f.c).unwrap();
    let rows = ["练琴", "读谱"].map(|title| {
        actions::run(&f.c, "todo.create", json!({"title":title}), Actor::User).unwrap()
    });
    let expected = if events.is_empty() {
        "session step step step step result step step step step step step step text draft step process done"
    } else {
        "session step result step step step step text draft step process done"
    };
    let events = send(f, "帮我给练琴和读谱归类", events);
    // check_sequence 会移除过程事件，先保留查询结束时的明细。
    let query = events.windows(2).find_map(|pair| match pair {
        [AssistantEvent::Result { .. }, AssistantEvent::Stream(ProcessEvent::Step { step })] => {
            step.calls.first().cloned()
        }
        _ => None,
    });
    let events = check_sequence(events, expected);
    let [AssistantEvent::Session { .. }, AssistantEvent::Result { result }, AssistantEvent::Text { .. }, AssistantEvent::Draft { draft }, AssistantEvent::Done] =
        events.as_slice()
    else {
        panic!("{events:?}")
    };
    assert_eq!(result.action, "todo.list");
    assert!(result.rows.is_empty());
    let query = query.unwrap();
    assert_eq!(query.label, "查看待办");
    let headline = result.headline.as_ref().unwrap();
    assert_eq!(headline.value, "2");
    assert_eq!(
        query.result,
        Some(format!("{} {}", headline.value, headline.unit))
    );
    assert_eq!(draft.payload.items().len(), 2);
    assert_eq!(tags::list(&f.c).unwrap(), before);
    let id = confirm(f, draft);
    let music = tags::list(&f.c)
        .unwrap()
        .into_iter()
        .find(|a| a.name == "音乐")
        .unwrap();
    let read = |t: &Value| {
        todos::get_todo(&f.c, t["id"].as_str().unwrap())
            .unwrap()
            .tag_id
    };
    assert!(rows.iter().all(|t| read(t).as_ref() == Some(&music.id)));
    assert!(svc::undo(&f.c, &id).unwrap().kept.is_empty());
    assert!(rows.iter().all(|t| read(t).is_none()));
    assert_eq!(tags::list(&f.c).unwrap(), before);
}

#[test]
fn t12_create_with_tag() {
    check_create(
        &fixture(None),
        vec![Tool(
            "propose".into(),
            json!({"actions":[{"action":"todo.create","args":{"title":"游泳","tag":"运动"}}],"say":"请确认"}),
        )],
    );
}

#[test]
fn t13_batch_confirm_undo() {
    let actions = ["s1", "s2"]
        .map(|target| json!({"action":"todo.update","args":{"target":target,"tag":"音乐"}}));
    check_batch(
        &fixture(None),
        vec![
            Tool("query".into(), json!({"action":"todo.list","args":{}})),
            Tool("propose".into(), json!({"actions":actions,"say":"请确认"})),
        ],
    );
}

#[test]
fn t14_real_create_and_batch() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let f = fixture(Some(Arc::new(engine)));
    check_create(&f, vec![]);
    check_batch(&f, vec![]);
    f.app.shutdown();
}
