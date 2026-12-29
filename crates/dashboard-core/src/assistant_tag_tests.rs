use crate::{
    actions, assistant_service as svc, context_service::local_today, fixtures, list_activity,
    tag_service as tags, todo_service as todos, CoreError,
};
use dashboard_domain::{Actor, AssistantDraft, AssistantSource, Schedule, Tag, Todo, UndoItem};
use dashboard_storage::{sync_repo, tag_repo, todo_repo};
use rusqlite::Connection;
use serde_json::{json, Value};

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&c).unwrap();
    c
}
fn tag(c: &Connection, name: &str) -> Tag {
    tags::create(c, name, "#4c97d8", Actor::User).unwrap()
}
fn add(c: &Connection, title: &str) -> Todo {
    todos::create(
        c,
        &todos::CreateTodoInput {
            title: title.into(),
            schedule: Schedule::on(&local_today()),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap()
}
fn run(c: &Connection, action: &str, args: Value) -> Value {
    actions::run(c, action, args, Actor::Cli).unwrap()
}
fn refs(c: &Connection) -> actions::Refs {
    actions::new_refs(&svc::todo_brief(c).unwrap())
}
fn create(name: &str) -> Value {
    json!({"action":"todo.create","args":{"title":"任务","tag":name}})
}
fn update(code: &str, name: &str) -> Value {
    json!({"action":"todo.update","args":{"target":code,"tag":name}})
}
fn draft(c: &Connection, rows: Vec<Value>) -> AssistantDraft {
    let turn = svc::start_turn(c, None, "归类", AssistantSource::Typed).unwrap();
    let svc::Proposal::Card(d) = svc::propose(c, &refs(c), json!({"actions":rows}))
        .unwrap()
        .proposal
    else {
        panic!()
    };
    svc::save_reply(c, &turn.message_id, "确认", Some(d), vec![], None)
        .unwrap()
        .draft
        .unwrap()
}
fn ids(d: &AssistantDraft) -> Vec<String> {
    d.payload
        .items()
        .iter()
        .map(|i| i.item_id.clone())
        .collect()
}
fn commit(c: &Connection, d: &AssistantDraft) -> String {
    svc::confirm(c, &d.draft_id, &ids(d)).unwrap().commit_id
}
fn get(c: &Connection, t: &Todo) -> Todo {
    todos::get_todo(c, &t.id).unwrap()
}

#[test]
fn t1_create_existing_tag() {
    let c = db();
    let a = tag(&c, "Work");
    let d = draft(&c, vec![create(" work ")]);
    let i = &d.payload.items()[0];
    assert_eq!(i.args["tag"], "Work");
    assert!(i.tag.is_none());
    assert!(i.url.as_ref().unwrap().contains(&format!("tag={}", a.id)));
    assert_eq!(
        json!(i.fields.iter().find(|f| f.key == "tag").unwrap()),
        json!({
            "key":"tag","type":"tag","label":"标签","value":{"id":a.id,"name":"Work","color":a.color,"is_new":false},
            "text":"Work","before":null,"before_text":"没有标签"
        })
    );
    commit(&c, &d);
    let direct = run(&c, "todo.create", create(" work ")["args"].clone());
    assert_eq!(direct["tag_id"], a.id);
    let rows = todo_repo::search(&c, "任务").unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|t| t.tag_id.as_ref() == Some(&a.id)));
    let d = draft(
        &c,
        vec![json!({"action":"todo.create","args":{"title":"空","tag":null}})],
    );
    assert!(d.payload.items()[0].fields.iter().all(|f| f.key != "tag"));
}

#[test]
fn t2_edit_clear_and_child() {
    let c = db();
    let t = add(&c, "原");
    let a = tag(&c, "甲");
    commit(&c, &draft(&c, vec![update("t1", "甲")]));
    assert_eq!(get(&c, &t).tag_id, Some(a.id.clone()));
    assert!(svc::propose(&c, &refs(&c), json!({"actions":[update("t1","甲")]})).is_err());
    let d = draft(
        &c,
        vec![
            json!({"action":"todo.update","args":{"target":"t1","tag":"乙","title":"改","schedule":null}}),
        ],
    );
    assert_eq!(d.payload.items()[0].before["tag"], a.id);
    commit(&c, &d);
    let next = get(&c, &t);
    assert_eq!(next.title, "改");
    assert_eq!(next.schedule, Schedule::default());
    assert_eq!(next.tag_id, Some(tags::list(&c).unwrap()[1].id.clone()));
    run(
        &c,
        "todo.update",
        json!({"target":t.id,"schedule":Schedule::on(&local_today())}),
    );
    let d = draft(
        &c,
        vec![json!({"action":"todo.update","args":{"target":"t1","tag":null}})],
    );
    let f = &d.payload.items()[0].fields[0];
    assert_eq!(f.before["name"], "乙");
    assert_eq!(f.before_text.as_deref(), Some("乙"));
    assert_eq!(f.text, "没有标签");
    assert!(f.value.is_null());
    commit(&c, &d);
    assert!(get(&c, &t).tag_id.is_none());
    let child = todos::create(
        &c,
        &todos::CreateTodoInput {
            title: "子".into(),
            parent_id: Some(t.id),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    run(&c, "todo.update", json!({"target":child.id,"tag":"甲"}));
    assert_eq!(get(&c, &child).tag_id, Some(a.id));
}

#[test]
fn t3_match_and_validate_names() {
    let c = db();
    let first = tag(&c, "ABC");
    let exact = tag(&c, "abc");
    let mut duplicate = exact.clone();
    duplicate.id = "tag_duplicate".into();
    duplicate.sort_order = 1.;
    tag_repo::save(&c, &duplicate).unwrap();
    for (name, id) in [(" abc ", exact.id), ("AbC", first.id)] {
        assert_eq!(
            run(&c, "todo.create", create(name)["args"].clone())["tag_id"],
            id
        );
    }
    for bad in [
        json!(" "),
        json!("字".repeat(21)),
        json!(" tag_123"),
        json!(4),
    ] {
        assert!(matches!(
            actions::run(
                &c,
                "todo.create",
                json!({"title":"一","tag":bad}),
                Actor::Cli
            ),
            Err(CoreError::Validation(_))
        ));
    }
}

#[test]
fn t4_new_tags_selection_colors_and_limit() {
    let c = db();
    tag(&c, "旧");
    let mut rows: Vec<_> = ["New", "NEW", "二", "三", "四", "五", "六"]
        .map(create)
        .into();
    let d = draft(&c, rows.clone());
    assert_eq!(tags::list(&c).unwrap().len(), 1);
    let items = d.payload.items();
    assert_eq!(items[1].args["tag"], "New");
    assert!(!items[0].url.as_ref().unwrap().contains("tag="));
    assert_eq!(items[0].fields[2].text, "New（新标签）");
    assert_eq!(items[0].fields[2].value, items[1].fields[2].value);
    for (i, color) in [
        "#C7772B", "#6A4FBE", "#C4588F", "#A3912C", "#109E94", "#4C97D8",
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(items[i + 1].fields[2].value["color"], *color);
    }
    rows.push(create("七"));
    assert!(
        matches!(svc::propose(&c,&refs(&c),json!({"actions":rows})),Err(CoreError::Validation(s)) if s.contains("已有标签"))
    );
    let a = tag(&c, "二");
    svc::confirm(&c, &d.draft_id, &ids(&d)[..3]).unwrap();
    let tags = tags::list(&c).unwrap();
    assert_eq!(tags.len(), 3);
    let todos = todo_repo::search(&c, "").unwrap();
    assert_eq!(
        todos
            .iter()
            .filter(|t| t.tag_id.as_ref() == Some(&a.id))
            .count(),
        1
    );
    assert_eq!(
        todos
            .iter()
            .filter(|t| t.tag_id.as_ref() == Some(&tags[2].id))
            .count(),
        2
    );
}

#[test]
fn t5_batch_atomic_audit_snapshot() {
    let c = db();
    for i in 0..30 {
        add(&c, &format!("任务{i}"));
    }
    let rows: Vec<_> = (1..=30).map(|i| update(&format!("t{i}"), "批量")).collect();
    let d = draft(&c, rows);
    let last = d.payload.items()[29].target_id.as_deref().unwrap();
    todos::set_done(&c, last, true, None, Actor::User).unwrap();
    fixtures::observe_snapshots(&c);
    assert!(matches!(
        svc::confirm(&c, &d.draft_id, &ids(&d)),
        Err(CoreError::Conflict(_))
    ));
    assert_eq!(fixtures::refreshes(&c), 0);
    assert!(tags::list(&c).unwrap().is_empty());
    assert!(todo_repo::search(&c, "")
        .unwrap()
        .iter()
        .all(|t| t.tag_id.is_none()));
    todos::set_done(&c, last, false, None, Actor::User).unwrap();
    let before = fixtures::refreshes(&c);
    let id = commit(&c, &d);
    assert_eq!(fixtures::refreshes(&c), before + 1);
    assert!(todo_repo::search(&c, "")
        .unwrap()
        .iter()
        .all(|t| t.tag_id.is_some()));
    let a = tags::list(&c).unwrap().remove(0);
    let clocks = sync_repo::clocks(&c, &a.id).unwrap();
    svc::undo(&c, &id).unwrap();
    assert_eq!(fixtures::refreshes(&c), before + 2);
    assert!(tags::list(&c).unwrap().is_empty());
    assert_ne!(
        clocks["deleted"],
        sync_repo::clocks(&c, &a.id).unwrap()["deleted"]
    );
    let logs = list_activity(&c, 62, None).unwrap();
    assert_eq!(logs.len(), 62);
    assert!(logs.iter().all(|l| l.detail["draft_id"] == d.draft_id));
    assert!(logs.iter().any(|l| l.action == "tag.create"));
    assert!(logs.iter().any(|l| l.action == "tag.delete"));
}

#[test]
fn t6_undo_independent_fields() {
    let c = db();
    let t = add(&c, "旧标题");
    let old = tag(&c, "旧");
    run(&c, "todo.update", json!({"target":t.id,"tag":"旧"}));
    let id = commit(&c, &draft(&c, vec![update("t1", "新")]));
    svc::undo(&c, &id).unwrap();
    assert_eq!(get(&c, &t).tag_id, Some(old.id.clone()));
    assert_eq!(tags::list(&c).unwrap().len(), 1);
    let d = draft(
        &c,
        vec![
            json!({"action":"todo.update","args":{"target":"t1","tag":"新","title":"新标题","schedule":null}}),
        ],
    );
    let id = commit(&c, &d);
    for name in ["别的", "新"] {
        run(&c, "todo.update", json!({"target":t.id,"tag":name}));
    }
    assert_eq!(svc::undo(&c, &id).unwrap().kept[0].reason, "标签已被修改");
    let next = get(&c, &t);
    assert_eq!(next.title, t.title);
    assert_eq!(next.schedule, Schedule::due_on(&local_today()));
    assert_ne!(next.tag_id, Some(old.id.clone()));
    let id = commit(&c, &draft(&c, vec![update("t1", "旧")]));
    tags::set_deleted(&c, next.tag_id.as_ref().unwrap(), true, Actor::User).unwrap();
    assert_eq!(
        svc::undo(&c, &id).unwrap().kept[0].reason,
        "原来的标签已删除"
    );
    assert_eq!(get(&c, &t).tag_id, Some(old.id));
}

#[test]
fn t6_shared_tag_cleanup() {
    for mode in ["删除", "改过", "子任务", "已完成"] {
        let c = db();
        let a = add(&c, "甲");
        add(&c, "乙");
        let d = draft(
            &c,
            vec![update("t1", "新"), update("t2", "新"), create("新")],
        );
        let id = commit(&c, &d);
        let new = tags::list(&c).unwrap().remove(0);
        match mode {
            "删除" => {
                todos::set_deleted(
                    &c,
                    d.payload.items()[0].target_id.as_ref().unwrap(),
                    true,
                    Actor::User,
                )
                .unwrap();
            }
            "改过" => {
                tags::edit(
                    &c,
                    &new.id,
                    &tags::EditTag {
                        name: Some("改".into()),
                        ..Default::default()
                    },
                    Actor::User,
                )
                .unwrap();
            }
            _ => {
                let other = todos::create(
                    &c,
                    &todos::CreateTodoInput {
                        title: "其他".into(),
                        parent_id: (mode == "子任务").then_some(a.id),
                        tag_id: Some(new.id.clone()),
                        ..Default::default()
                    },
                    Actor::User,
                )
                .unwrap();
                if mode == "已完成" {
                    todos::set_done(&c, &other.id, true, None, Actor::User).unwrap();
                }
            }
        }
        svc::undo(&c, &id).unwrap();
        assert_eq!(tags::list(&c).unwrap().is_empty(), mode == "删除");
    }
}

#[test]
fn t7_conflict_rolls_back() {
    for mode in ["换", "删", "改名", "原标签改名"] {
        let c = db();
        let t = add(&c, "甲");
        let old = tag(&c, "原");
        let new = tag(&c, "目标");
        run(&c, "todo.update", json!({"target":t.id,"tag":"原"}));
        let d = draft(&c, vec![create("不能留下"), update("t1", "目标")]);
        match mode {
            "换" => {
                run(&c, "todo.update", json!({"target":t.id,"tag":null}));
            }
            "删" => {
                tags::set_deleted(&c, &new.id, true, Actor::User).unwrap();
            }
            _ => {
                tags::edit(
                    &c,
                    if mode == "改名" { &new.id } else { &old.id },
                    &tags::EditTag {
                        name: Some("改".into()),
                        ..Default::default()
                    },
                    Actor::User,
                )
                .unwrap();
            }
        }
        assert!(
            matches!(svc::confirm(&c,&d.draft_id,&ids(&d)),Err(CoreError::Conflict(s)) if s.contains("重新提议"))
        );
        assert_eq!(todo_repo::search(&c, "").unwrap().len(), 1);
        assert!(!tags::list(&c).unwrap().iter().any(|a| a.name == "不能留下"));
    }
}

#[test]
fn t8_list_page_and_codes() {
    let c = db();
    let mut r = refs(&c);
    let list = |r: &mut actions::Refs, args| actions::query(&c, r, "todo.list", args).unwrap();
    assert!(list(&mut r, json!({})).for_model.contains("没有"));
    let long = "长".repeat(70);
    let t = run(
        &c,
        "todo.create",
        json!({"title":long,"schedule":Schedule::on("2000-01-01"),"tag":"删"}),
    );
    tags::set_deleted(&c, t["tag_id"].as_str().unwrap(), true, Actor::User).unwrap();
    let parent = add(&c, "今天");
    todos::create(
        &c,
        &todos::CreateTodoInput {
            title: "子".into(),
            parent_id: Some(parent.id),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    run(&c, "todo.create", json!({"title":"有标签","tag":"旧"}));
    let done = add(&c, "完成");
    todos::set_done(&c, &done.id, true, None, Actor::User).unwrap();
    for i in 0..30 {
        run(&c, "todo.create", json!({"title":format!("无日期{i}")}));
    }
    let before = c.total_changes();
    let out = list(&mut r, json!({}));
    assert!(out.card.rows.is_empty());
    let h = out.card.headline.unwrap();
    assert_eq!((h.value.as_str(), h.unit.as_str()), ("32", "件还没有标签"));
    assert!(!out.for_model.contains(t["id"].as_str().unwrap()));
    assert!(!out.for_model.contains("tag_"));
    let v: Value = serde_json::from_str(&out.for_model).unwrap();
    assert_eq!(v["total"], 32);
    assert_eq!(v["more"], 2);
    assert_eq!(v["rows"].as_array().unwrap().len(), 30);
    let first = &v["rows"][0];
    assert!(first["title"].as_str().unwrap().ends_with('…'));
    assert!(first["title"].as_str().unwrap().chars().count() <= 60);
    assert!(first.get("tag").is_none());
    assert!(first["text"].as_str().unwrap().contains("2000"));
    assert_eq!(v["rows"][1]["title"], "今天");
    let code = first["code"].as_str().unwrap();
    let (p, _, _) = actions::prepare(&c, &r, json!({"actions":[update(code,"旧")]})).unwrap();
    assert_eq!(p.items()[0].before["tag"], Value::Null);
    let all = run(&c, "todo.list", json!({"scope":"all","offset":30}));
    assert_eq!(all["total"], 33);
    assert_eq!(all["rows"].as_array().unwrap().len(), 3);
    assert_eq!(all["more"], 0);
    for bad in [
        json!({"scope":"done"}),
        json!({"offset":-1}),
        json!({"offset":0.5}),
        json!({"offset":"1"}),
        json!({"offset":null}),
    ] {
        assert!(matches!(
            actions::query(&c, &mut r, "todo.list", bad),
            Err(CoreError::Validation(_))
        ));
    }
    assert_eq!(c.total_changes(), before);
    let turn = svc::start_turn(&c, None, "整理", AssistantSource::Typed).unwrap();
    let svc::Proposal::Card(d) = svc::propose(&c, &r, json!({"actions":[update(code,"旧")]}))
        .unwrap()
        .proposal
    else {
        panic!()
    };
    let d = svc::save_reply(&c, &turn.message_id, "确认", Some(d), vec![], None)
        .unwrap()
        .draft
        .unwrap();
    commit(&c, &d);
    assert!(todos::get_todo(&c, t["id"].as_str().unwrap())
        .unwrap()
        .tag_id
        .is_some());
}

#[test]
fn t9_private_list() {
    let c = db();
    let a = tag(&c, "私密标签");
    let t = add(&c, "私密标题");
    run(&c, "todo.update", json!({"target":t.id,"tag":a.name}));
    let mut r = refs(&c);
    svc::set_include_todos(&c, false).unwrap();
    let brief = json!(svc::todo_brief(&c).unwrap());
    assert!(brief.get("tags").is_none());
    assert!(!brief.to_string().contains("私密"));
    let out = actions::query(&c, &mut r, "todo.list", json!({"scope":"all"})).unwrap();
    assert!(out.card.rows.is_empty());
    assert!(out.for_model.contains("没有把待办内容"));
    assert!(!out.for_model.contains("私密") && !out.for_model.contains("t1"));
    let d = draft(&c, vec![create("私密标签")]);
    commit(&c, &d);
    assert_eq!(todo_repo::search(&c, "任务").unwrap()[0].tag_id, Some(a.id));
}

#[test]
fn t10_session_revision_legacy() {
    let c = db();
    add(&c, "甲");
    let d = draft(&c, vec![update("t1", "类别")]);
    let rev = svc::prepare_revision(&c, &d.draft_id, &ids(&d), &refs(&c)).unwrap();
    assert_eq!(
        rev.draft["actions"][0]["args"],
        json!({"target":"t1","tag":"类别"})
    );
    commit(&c, &d);
    assert_eq!(
        svc::list_sessions(&c, 1).unwrap()[0].tags[0].label,
        "已归类"
    );
    let legacy: UndoItem =
        serde_json::from_value(json!({"item_id":"i","entity_id":"e","written_at":{},"clocks":{}}))
            .unwrap();
    assert_eq!(legacy.entity_id, "e");
    let old = draft(
        &c,
        vec![json!({"action":"todo.update","args":{"target":"t1","title":"改名"}})],
    );
    assert!(old.payload.items()[0].args.get("tag").is_none());
    let id = commit(&c, &old);
    assert!(svc::undo(&c, &id).unwrap().kept.is_empty());
}

#[test]
fn t11_brief_tag_limit_and_order() {
    let c = db();
    let t = add(&c, "甲");
    let deleted = tag(&c, "删除");
    tags::set_deleted(&c, &deleted.id, true, Actor::User).unwrap();
    for i in 0..51 {
        tag(&c, &format!("标签{i}"));
    }
    run(&c, "todo.update", json!({"target":t.id,"tag":"标签50"}));
    let brief = svc::todo_brief(&c).unwrap();
    let v = json!(&brief);
    assert_eq!(
        v["tags"],
        json!((0..50).map(|i| format!("标签{i}")).collect::<Vec<_>>())
    );
    assert_eq!(v["items"][0]["tag"], "标签50");
    let id = tags::list(&c).unwrap()[50].id.clone();
    tags::edit(
        &c,
        &id,
        &tags::EditTag {
            sort_order: Some(-1.),
            ..Default::default()
        },
        Actor::User,
    )
    .unwrap();
    assert_ne!(brief, svc::todo_brief(&c).unwrap());
}

fn with_deleted_tag(c: &Connection) -> Todo {
    let t = add(c, "原标签已失效");
    let a = tag(c, "失效");
    run(c, "todo.update", json!({"target":t.id,"tag":a.name}));
    tags::set_deleted(c, &a.id, true, Actor::User).unwrap();
    assert_eq!(
        todo_repo::get(c, &t.id).unwrap().unwrap().tag_id,
        Some(a.id)
    );
    t
}

#[test]
fn c1_deleted_before_draft_undo() {
    for batch in [false, true] {
        let c = db();
        let t = with_deleted_tag(&c);
        let mut rows = vec![update("t1", "归类")];
        if batch {
            add(&c, "第二条");
            rows.push(update("t2", "归类"));
        }
        let d = draft(&c, rows);
        let item = d
            .payload
            .items()
            .iter()
            .find(|i| i.target_id.as_ref() == Some(&t.id))
            .unwrap();
        assert_eq!(item.fields[0].before, Value::Null);
        assert_eq!(item.before.get("tag"), Some(&Value::Null));
        let id = commit(&c, &d);
        assert!(get(&c, &t).tag_id.is_some());
        assert!(svc::undo(&c, &id).unwrap().kept.is_empty());
        assert!(todo_repo::search(&c, "")
            .unwrap()
            .iter()
            .all(|t| t.tag_id.is_none()));
        assert!(tags::list(&c).unwrap().is_empty());
    }
}

#[test]
fn c2_deleted_tag_clear_is_noop() {
    let c = db();
    let t = with_deleted_tag(&c);
    let before = c.total_changes();
    let clear = json!({"action":"todo.update","args":{"target":"t1","tag":null}});
    assert!(matches!(
        svc::propose(&c, &refs(&c), json!({"actions":[clear]})),
        Err(CoreError::Validation(_))
    ));
    assert!(matches!(
        actions::run(
            &c,
            "todo.update",
            json!({"target":t.id,"tag":null}),
            Actor::Cli
        ),
        Err(CoreError::Validation(_))
    ));
    assert_eq!(before, c.total_changes());
}

#[test]
fn c3_all_headline_is_numeric() {
    let c = db();
    add(&c, "待办");
    let out = actions::query(&c, &mut refs(&c), "todo.list", json!({"scope":"all"})).unwrap();
    assert_eq!(
        json!(out.card.headline),
        json!({"value":"1","unit":"件未完成"})
    );
}

#[test]
fn c4_list_beyond_search_page() {
    let c = db();
    let mut t = add(&c, "含 % _ 符号");
    for n in 1..105 {
        t.id = format!("tdo_{n}");
        todo_repo::save(&c, &todo_repo::TodoRow(t.clone())).unwrap();
    }
    let removed = add(&c, "已删除");
    todos::set_deleted(&c, &removed.id, true, Actor::User).unwrap();
    assert_eq!(todo_repo::search(&c, "").unwrap().len(), 105);
    let out = run(&c, "todo.list", json!({"offset":100}));
    assert_eq!(out["total"], 105);
    assert_eq!(out["rows"].as_array().unwrap().len(), 5);
}

#[test]
fn c1_undo_uses_visible_before_even_with_stale_id() {
    let c = db();
    let t = with_deleted_tag(&c);
    let raw = todo_repo::get(&c, &t.id).unwrap().unwrap();
    let d = draft(&c, vec![update("t1", "新")]);
    let mut row = d.payload.items()[0].clone();
    assert!(row.fields[0].before.is_null());
    // 模拟卡片显示无标签、内部仍留有失效编号的撤销记录。
    row.before["tag"] = json!(raw.tag_id);
    let id = commit(&c, &d);
    let record = dashboard_storage::assistant_repo::commit(&c, &id)
        .unwrap()
        .unwrap();
    let reason = todos::write(&c, |tx| {
        actions::undo(tx, &row, &record.undo[0], Actor::Ai.into())
    })
    .unwrap();
    assert_eq!(reason, None);
    assert!(todo_repo::get(&c, &t.id).unwrap().unwrap().tag_id.is_none());
}
