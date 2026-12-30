use super::*;
use crate::{context_service::fixed_day, tag_service};
use dashboard_storage::{assistant_repo, occurrence_repo};
const TODAY: &str = "2026-12-28";

fn run(c: &Connection, name: &str, args: Value) -> Value {
    actions::run(c, name, args, Actor::Cli).unwrap()
}
fn query(c: &Connection, r: &mut actions::Refs, name: &str, args: Value) -> Value {
    let out = actions::query(c, r, name, args).unwrap();
    for prefix in ["tdo_", "tag_", "spd_", "att_"] {
        assert!(!out.for_model.contains(prefix), "{name}");
    }
    serde_json::from_str(&out.for_model).unwrap()
}
fn save(c: &Connection, r: &actions::Refs, data: Value) -> AssistantDraft {
    let Proposal::Card(d) = assistant_service::propose(c, r, data).unwrap().proposal else {
        panic!()
    };
    let m = start_turn(c, None, "提议", AssistantSource::Typed).unwrap();
    save_reply(c, &m.message_id, "确认", Some(d), vec![], None)
        .unwrap()
        .draft
        .unwrap()
}
fn field<'a>(d: &'a AssistantDraft, key: &str) -> &'a dashboard_domain::CardField {
    d.payload.items()[0]
        .fields
        .iter()
        .find(|f| f.key == key)
        .unwrap()
}
#[test]
fn t1_create_reminder() {
    let c = db();
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"上课","schedule":{"start":{"day":day(0),"time":"10:00"}},"reminders":[60]}),
        ),
    );
    let f = field(&d, "reminders");
    assert_eq!(
        (&*f.label, &*f.text, &*f.field_type),
        ("提醒", "提前 1 小时", "choice")
    );
    assert!(d.payload.items()[0]
        .url
        .as_ref()
        .unwrap()
        .contains("remind=60"));
    let a = commit(&c, &d);
    let t = created(&c).pop().unwrap();
    assert_eq!(t.reminders, [60]);
    assert!(todo::show(&c, &t.id)
        .unwrap()
        .view
        .remind_times
        .into_iter()
        .next()
        .unwrap()
        .ends_with("09:00"));
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert!(todo::show(&c, &t.id).is_err());
}
#[test]
fn t2_t4_details_stale_clear_and_partial_undo() {
    for key in ["reminders", "location", "notes"] {
        let c = db();
        let t = todo::create(
            &c,
            &CreateTodoInput {
                title: "上课".into(),
                schedule: Schedule::on(&day(0)),
                reminders: Some(Some(vec![0])),
                ..Default::default()
            },
            Actor::User,
        )
        .unwrap();
        run(&c, "todo.update", json!({"target":t.id,"reminders":null}));
        let data = one(
            "todo.update",
            json!({"target":"t1","reminders":[0],"location":"教室","notes":"书"}),
        );
        let d = propose(&c, None, data.clone());
        assert_eq!(field(&d, "notes").before_text.as_deref(), Some("没有备注"));
        assert_eq!(
            field(&d, "location").before_text.as_deref(),
            Some("没有地点")
        );
        assert!(field(&d, "reminders").text.starts_with("准时"));
        let other = if key == "reminders" {
            json!([15])
        } else {
            json!("别处")
        };
        run(&c, "todo.update", json!({"target":t.id,key:other}));
        assert!(matches!(
            confirm(&c, &d.draft_id, &ids(&d)),
            Err(CoreError::Conflict(_))
        ));
        let d = propose(&c, None, data);
        let a = commit(&c, &d);
        assert_eq!(list_sessions(&c, 1).unwrap()[0].tags[0].label, "已修改");
        let clear = propose(
            &c,
            None,
            one(
                "todo.update",
                json!({"target":"t1","reminders":null,"notes":null,"location":null}),
            ),
        );
        assert_eq!(field(&clear, "reminders").text, "不提醒");
        let b = commit(&c, &clear);
        let get = || todo::get_todo(&c, &t.id).unwrap();
        assert_eq!(
            (
                get().reminders.first().copied(),
                get().notes,
                get().location
            ),
            (None, String::new(), String::new())
        );
        assert!(undo(&c, &b).unwrap().kept.is_empty());
        assert_eq!(
            (
                get().reminders.first().copied(),
                get().notes,
                get().location
            ),
            (Some(0), "书".into(), "教室".into())
        );
        assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
        let d = propose(
            &c,
            None,
            one(
                "todo.update",
                json!({"target":"t1","reminders":[30],"location":"操场","notes":"跑"}),
            ),
        );
        let a = commit(&c, &d);
        run(&c, "todo.update", json!({"target":t.id,key:other}));
        assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
        let mut expected = json!({"reminders":[0],"location":"教室","notes":"书"});
        expected[key] = other;
        for k in ["reminders", "location", "notes"] {
            let t = get();
            let actual = json!(t)[k].clone();
            assert_eq!(actual, expected[k]);
        }
    }
}
#[test]
fn t3_reminder_validation() {
    let c = db();
    for v in [
        json!(-1),
        json!(crate::schedule::REMIND_MAX + 1),
        json!(0.5),
        json!("1"),
        json!(false),
    ] {
        assert!(!valid(
            &c,
            one(
                "todo.create",
                json!({"title":"x","schedule":Schedule::due_on(TODAY),"reminders":[v]})
            )
        ));
    }
    for (v, text) in [
        (7, "提前 7 分钟"),
        (95, "提前 95 分钟"),
        (20_160, "提前 14 天"),
    ] {
        let d = propose(
            &c,
            None,
            one(
                "todo.create",
                json!({"title":"x","schedule":Schedule::due_on(TODAY),"reminders":[v]}),
            ),
        );
        assert!(field(&d, "reminders").text.starts_with(text));
    }
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"x","schedule":Schedule::due_on(TODAY),"reminders":[1440]}),
        ),
    );
    assert_eq!(field(&d, "reminders").text, "提前 1 天（当天 09:00 起算）");
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"x","reminders":[0],"schedule":{"start":{"day":day(0),"time":"09:00"},"end":{"day":day(0),"time":"10:00"}}}),
        ),
    );
    assert_eq!(field(&d, "reminders").text, "准时");
}
#[test]
fn t5_family_and_parent() {
    for mode in 0..4 {
        let c = db();
        let d = propose(
            &c,
            None,
            one(
                "todo.create",
                json!({"title":"父","links":["https://example.org/a"],"children":["子"],"schedule":Schedule::on(&day(0))}),
            ),
        );
        let a = commit(&c, &d);
        let t = created(&c).into_iter().find(|t| t.title == "父").unwrap();
        let detail = todo::show(&c, &t.id).unwrap();
        let child = &detail.view.children[0].todo.id;
        let link = &detail.attachments[0].id;
        match mode {
            1 => {
                add(&c, "新增", 0, Some(&t.id));
            }
            2 => rename(&c, child, "新名称"),
            3 => {
                todo::reorder_attachment(&c, link, 2., Actor::User).unwrap();
            }
            _ => {}
        }
        assert_eq!(undo(&c, &a).unwrap().kept.is_empty(), mode == 0);
        assert_eq!(todo::show(&c, &t.id).is_err(), mode == 0);
        assert_eq!(todo::show(&c, child).is_err(), mode == 0);
        assert_eq!(
            dashboard_storage::attachment_repo::list(&c, &t.id)
                .unwrap()
                .is_empty(),
            mode == 0
        );
    }
    let c = db();
    let p = add(&c, "父", 0, None);
    let d = propose(
        &c,
        None,
        one(
            "todo.create",
            json!({"title":"子","parent":"t1","schedule":{"start":{"time":"09:00"}}}),
        ),
    );
    assert_eq!(field(&d, "parent").text, "父");
    assert!(
        !json!(prepare_revision(&c, &d.draft_id, &ids(&d), &refs(&c)).unwrap())
            .to_string()
            .contains(&p.id)
    );
    commit(&c, &d);
    assert_eq!(todo::show(&c, &p.id).unwrap().view.children.len(), 1);
    assert!(!valid(
        &c,
        one(
            "todo.create",
            json!({"title":"子","parent":"t1","children":["孙"]})
        )
    ));
}
#[test]
fn t6_links_repeat() {
    let _guard = fixed_day(TODAY);
    let c = db();
    let t = run(
        &c,
        "todo.create",
        json!({"title":"课","schedule":Schedule::on(TODAY),"repeat":"daily","reminders":[0],"links":["https://example.org/old"]}),
    );
    let id = t["id"].as_str().unwrap();
    todo::set_done(&c, id, true, None, Actor::User).unwrap();
    let old = occurrence_repo::get(&c, id, TODAY).unwrap().unwrap();
    let d = propose(
        &c,
        None,
        one(
            "todo.update",
            json!({"target":"t1","reminders":[10],"add_links":["https://example.org/new"]}),
        ),
    );
    let a = commit(&c, &d);
    assert_eq!(todo::get_todo(&c, id).unwrap().reminders, [10]);
    assert_eq!(occurrence_repo::get(&c, id, TODAY).unwrap().unwrap(), old);
    todo::attach_link(&c, id, "https://example.org/later", None, Actor::User).unwrap();
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    let detail = todo::show(&c, id).unwrap();
    assert_eq!(detail.attachments.len(), 2);
    assert!(detail
        .attachments
        .iter()
        .all(|v| !v.meta.url.as_ref().unwrap().ends_with("new")));
    assert_eq!(detail.view.todo.reminders, [0]);
}
#[test]
fn t7_reopen_preserves_timestamp() {
    let _guard = fixed_day(TODAY);
    for repeat in ["none", "daily"] {
        let c = db();
        let t = run(
            &c,
            "todo.create",
            json!({"title":"课","schedule":Schedule::on(TODAY),"repeat":repeat,"tag":"学习","children":["子"]}),
        );
        let id = t["id"].as_str().unwrap();
        let old = todo::set_done(&c, id, true, None, Actor::User)
            .unwrap()
            .todo;
        let mut r = refs(&c);
        let rows = query(
            &c,
            &mut r,
            "stats.completed",
            json!({"day":TODAY,"to":TODAY,"tag":"学习"}),
        );
        let code = &rows["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["title"] == "课")
            .unwrap()["code"];
        assert!(code.is_string());
        let mut args = json!({"target":code});
        if repeat == "daily" {
            assert!(
                assistant_service::propose(&c, &r, one("todo.reopen", args.clone()))
                    .unwrap_err()
                    .to_string()
                    .contains("day")
            );
            args["day"] = json!(TODAY);
        }
        let d = save(&c, &r, one("todo.reopen", args));
        let a = commit(&c, &d);
        assert!(crate::stats_service::completed(&c, TODAY, TODAY)
            .unwrap()
            .is_empty());
        assert!(undo(&c, &a).unwrap().kept.is_empty());
        assert_eq!(
            crate::stats_service::completed(&c, TODAY, TODAY)
                .unwrap()
                .len(),
            2
        );
        let restored = if repeat == "daily" {
            occurrence_repo::get(&c, id, TODAY)
                .unwrap()
                .map(|v| v.completed_at)
        } else {
            todo::get_todo(&c, id).unwrap().completed_at
        };
        assert_eq!(restored, old.completed_at);
    }
}
#[test]
fn t8_special_defaults_home_and_undo() {
    let c = db();
    for (kind, text) in [
        ("birthday", "提前 1 天、当天 09:00"),
        ("anniversary", "当天 09:00"),
        ("countdown", "提前 3 天、当天 09:00"),
    ] {
        let d = propose(&c, None, json!({"actions":[special(kind)]}));
        assert_eq!(field(&d, "reminders").text, text);
        let a = commit(&c, &d);
        assert!(!days::list(&c).unwrap()[0].special_day.reminders.is_empty());
        undo(&c, &a).unwrap();
    }
    let mut ids = vec![];
    for n in 1..=6 {
        let t = run(
            &c,
            "special_day.create",
            json!({"kind":"birthday","name":format!("日{n}"),"day":day(n),"color":"藤紫","notes":"旧","reminders":null}),
        );
        assert_eq!(t["color"], "#6A4FBE");
        assert_eq!(t["reminders"], json!([]));
        ids.push(t["id"].as_str().unwrap().to_owned());
    }
    days::set_home(&c, &ids[..4], Actor::User).unwrap();
    let mut r = refs(&c);
    query(&c, &mut r, "special_day.upcoming", json!({}));
    let code = r.code(&ids[4]).unwrap();
    let args = json!({"target":code,"day":day(7),"name":"改","notes":null,"repeat":"none","reminders":[{"days_before":1,"time":"07:00"},{"days_before":0,"time":"09:00"}],"color":"#ab12cd","home":true});
    let d = save(&c, &r, one("special_day.update", args.clone()));
    assert_eq!(field(&d, "color").text, "#AB12CD");
    assert_eq!(field(&d, "reminders").text, "提前 1 天 07:00、当天 09:00");
    let old = days::show(&c, &ids[4]).unwrap().special_day;
    let a = commit(&c, &d);
    let v = days::show(&c, &ids[4]).unwrap();
    assert_eq!(v.home_position, Some(5));
    assert_eq!(v.special_day.notes, "");
    assert_eq!(v.special_day.reminders.len(), 2);
    assert!(actions::run(
        &c,
        "special_day.update",
        json!({"target":ids[5],"home":true}),
        Actor::Cli
    )
    .is_err());
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    let restored = days::show(&c, &ids[4]).unwrap().special_day;
    for key in [
        "name",
        "day",
        "repeat",
        "reminders",
        "notes",
        "color",
        "home_rank",
    ] {
        assert_eq!(json!(restored)[key], json!(old)[key]);
    }
    let call = action("special_day.update", args);
    assert!(assistant_service::propose(&c, &r, json!({"actions":[call,call]})).is_err());
    assert!(assistant_service::propose(
        &c,
        &r,
        one("todo.update", json!({"target":code,"notes":"错"}))
    )
    .is_err());
    add(&c, "错", 0, None);
    assert!(!valid(
        &c,
        one("special_day.update", json!({"target":"t1","name":"错"}))
    ));
}
#[test]
fn t9_tag_and_settings() {
    let c = db();
    let d = propose(
        &c,
        None,
        json!({"actions":[action("tag.create",json!({"name":"运动","color":"青绿"})), action("todo.create",json!({"title":"跑","tag":"运动"})),action("settings.update",json!({"hold_to_talk":false}))]}),
    );
    let a = commit(&c, &d);
    let tags = || tag_service::list(&c).unwrap();
    assert_eq!(tags().len(), 1);
    assert_eq!(tags()[0].color, "#109E94");
    assert_eq!(created(&c)[0].tag_id.as_ref(), Some(&tags()[0].id));
    assert_eq!(preferences::current(&c).unwrap()["hold_to_talk"], false);
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert!(tags().is_empty());
    assert_eq!(preferences::current(&c).unwrap()["hold_to_talk"], true);
    let d = propose(&c, None, one("tag.create", json!({"name":"旅行"})));
    let a = commit(&c, &d);
    assert!(!valid(&c, one("tag.create", json!({"name":"旅行"}))));
    run(&c, "todo.create", json!({"title":"去","tag":"旅行"}));
    assert!(undo(&c, &a).unwrap().kept[0].reason.contains("待办"));
    run(&c, "tag.create", json!({"name":"学习"}));
    assert!(!valid(
        &c,
        one("tag.update", json!({"tag":"旅行","name":"学习"}))
    ));
    let call = action(
        "tag.update",
        json!({"tag":"旅行","name":"出游","color":"玫红"}),
    );
    assert!(!valid(&c, json!({"actions":[call,call]})));
    let d = propose(&c, None, json!({"actions":[call]}));
    let a = commit(&c, &d);
    assert!(tags()
        .iter()
        .any(|t| t.name == "出游" && t.color == "#C4588F"));
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert!(tags().iter().any(|t| t.name == "旅行"));
}
#[test]
fn t11_old_card_and_undo_json() {
    let c = db();
    let m = start_turn(&c, None, "旧", AssistantSource::Typed).unwrap();
    let reply = save_reply(&c, &m.message_id, "确认", None, vec![], None).unwrap();
    let d:AssistantDraft=serde_json::from_value(json!({"draft_id":"old","session_id":m.session_id,"message_id":reply.message_id,"kind":"items","template":"single","items":[{"item_id":"i","object":"特殊日","verb":"新建","action":"special_day.create","title":"旧","fields":[],"args":{"name":"旧","kind":"birthday","repeat":"yearly","day":day(1)},"before":{}}],"status":"pending","settled_item_ids":[],"created_at":m.created_at})).unwrap();
    assistant_repo::insert_draft(&c, &d).unwrap();
    let a = commit(&c, &d);
    assert!(days::list(&c).unwrap()[0].special_day.reminders.is_empty());
    let rec = assistant_repo::commit(&c, &a).unwrap().unwrap();
    assert!(json!(rec.undo[0]).get("created_ids").is_none());
    assert!(undo(&c, &a).unwrap().kept.is_empty());
    assert!(days::list(&c).unwrap().is_empty());
}
#[path = "assistant_query_tests.rs"]
mod queries;

#[path = "assistant_split_tests.rs"]
mod split;
