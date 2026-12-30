use super::*;
#[test]
fn t10_queries() {
    let _g = fixed_day(TODAY);
    let c = db();
    let t = run(
        &c,
        "todo.create",
        json!({"title":"私密","schedule":Schedule::due_on(TODAY),"notes":"密".repeat(5000),"reminders":[60],"location":"楼","tag":"标签甲","children":["小事"]}),
    );
    todo::attach_link(
        &c,
        t["id"].as_str().unwrap(),
        "https://example.org",
        "资料".into(),
        Actor::User,
    )
    .unwrap();
    run(
        &c,
        "todo.create",
        json!({"title":"重复","repeat":"daily","schedule":Schedule::on(TODAY)}),
    );
    run(&c, "todo.create", json!({"title":"没有日期"}));
    add(&c, "逾期", -2, None);
    run(
        &c,
        "special_day.create",
        json!({"name":"过去","day":day(-1),"kind":"countdown","notes":"很早"}),
    );
    let mut r = refs(&c);
    let list = query(&c, &mut r, "todo.list", json!({"tag":"标签甲","offset":0}));
    assert_eq!(list["total"], 1);
    let code = list["rows"][0]["code"].clone();
    let show = query(&c, &mut r, "todo.show", json!({"target":code}));
    for s in [
        "reminders",
        "60",
        "notes",
        "截断",
        "楼",
        "小事",
        "status",
        "资料",
        "https://example.org",
        "image_count",
    ] {
        assert!(show.to_string().contains(s), "{s}");
    }
    let children = todo::show(&c, t["id"].as_str().unwrap())
        .unwrap()
        .view
        .children;
    let child = run(&c, "todo.show", json!({"target":children[0].todo.id}));
    assert!(child["rows"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["title"] == "父任务" && row["text"] == "私密"));
    assert_eq!(
        query(&c, &mut r, "todo.list", json!({"scope":"overdue"}))["total"],
        1
    );
    assert_eq!(
        query(&c, &mut r, "todo.list", json!({"scope":"undated"}))["total"],
        1
    );
    let past = query(&c, &mut r, "special_day.upcoming", json!({"past":true}));
    let sp = past["rows"][0]["code"].clone();
    assert!(query(&c, &mut r, "special_day.show", json!({"target":sp}))
        .to_string()
        .contains("很早"));
    let agenda = query(&c, &mut r, "day.agenda", json!({"day":TODAY,"to":day(30)}));
    assert_eq!(agenda["rows"].as_array().unwrap().len(), 20);
    assert!(agenda["more"].as_u64().unwrap() >= 11);
    assert!(agenda.to_string().contains(&day(2)));
    let stats = query(&c, &mut r, "stats.summary", json!({"anchor":day(-7)}));
    assert!(!stats["title"].as_str().unwrap().contains("本周"));
    assert!(query(&c, &mut r, "stats.summary", json!({"rolling":true}))
        .to_string()
        .contains(&day(-6)));
    assert!(query(&c, &mut r, "tag.list", json!({}))
        .to_string()
        .contains("标签甲"));
    for (name, args) in [
        ("todo.show", json!({"target":sp})),
        ("special_day.show", json!({"target":code})),
        ("todo.list", json!({"tag":false})),
        ("todo.list", json!({"scope":"other"})),
        ("day.agenda", json!({"day":TODAY,"to":day(31)})),
        ("special_day.upcoming", json!({"past":0})),
        ("stats.summary", json!({"anchor":"错"})),
        ("stats.summary", json!({"rolling":true,"anchor":TODAY})),
        ("stats.completed", json!({"day":TODAY,"to":day(31)})),
        ("stats.completed", json!({"day":TODAY,"tag":12})),
        ("stats.completed", json!({"day":"错"})),
    ] {
        assert!(actions::query(&c, &mut r, name, args).is_err(), "{name}");
    }
    set_include_todos(&c, false).unwrap();
    for (name, args) in [
        ("todo.show", json!({"target":code})),
        ("special_day.show", json!({"target":sp})),
        ("stats.completed", json!({"day":TODAY})),
        ("tag.list", json!({})),
        ("todo.list", json!({"tag":"标签甲"})),
    ] {
        match actions::query(&c, &mut r, name, args) {
            Ok(out) => {
                assert!(out.for_model.contains("已关闭"));
                assert!(!out.for_model.contains("标签甲"));
            }
            Err(CoreError::Validation(reason)) if name.ends_with(".show") => {
                assert!(reason.contains("开启附带近期待办"));
            }
            other => panic!("{name} 的隐私检查结果异常 {other:?}"),
        }
    }
    settings_repo::set(&c, "sync.last_error", "https://example.org/test-token").unwrap();
    for name in [
        "settings.get",
        "sync.status",
        "capabilities.list",
        "stats.summary",
    ] {
        let out = query(&c, &mut r, name, json!({})).to_string();
        assert!(!out.contains("example.org") && !out.contains("test-token"));
        if name == "capabilities.list" {
            for a in actions::catalog() {
                assert!(out.contains(a.label), "{}", a.name);
            }
            use actions::exceptions::{exceptions, Layer};
            for e in exceptions().iter().filter(|e| e.layer == Layer::Assistant) {
                assert!(
                    out.contains(e.title) && out.contains(e.reason),
                    "{}",
                    e.title
                );
            }
            assert!(!out.contains("只保存提醒设置") && !out.contains("到点弹出通知"));
            assert!(out.contains("查看接下来的提醒"));
        }
        if name == "settings.get" {
            assert!(out.contains("主题色") && !out.contains("assistant_host"));
        }
    }
}
#[test]
fn actions_system_calendar_edit_rejects_injected_confirmation_and_scope() {
    let c = db();
    let r = refs(&c);
    for key in [
        "guests_confirmed",
        "guestsConfirmed",
        "scope",
        "repeat",
        "event_id",
    ] {
        let mut args = json!({"target":"c1","title":"会议"});
        args[key] = json!(true);
        assert!(actions::prepare(&c, &r, one("system_calendar.edit", args)).is_err());
    }
}

#[test]
fn t12_every_write_parameter_has_a_sample_and_field() {
    let _g = fixed_day(TODAY);
    let c = db();
    add(&c, "待办", 0, None);
    let t = run(
        &c,
        "todo.create",
        json!({"title":"重复","schedule":Schedule::on(TODAY),"repeat":"daily"}),
    );
    todo::set_done(&c, t["id"].as_str().unwrap(), true, None, Actor::User).unwrap();
    run(&c, "tag.create", json!({"name":"旧"}));
    run(
        &c,
        "special_day.create",
        special("birthday")["args"].clone(),
    );
    let mut r = refs(&c);
    let done =
        query(&c, &mut r, "stats.completed", json!({"day":TODAY}))["rows"][0]["code"].clone();
    let sp = query(&c, &mut r, "special_day.upcoming", json!({}))["rows"][0]["code"].clone();
    let samples = json!({
 "todo.create":[{"title":"会","kind":"event","schedule":{"start":{"day":TODAY,"time":"15:00"}},"color":"青玉"},{"title":"甲","schedule":Schedule::on(TODAY),"repeat":"daily","tag":"新","notes":"备","location":"楼","reminders":[1],"remind_alarm":true,"children":["步骤"],"links":["https://example.org"]},{"title":"子","parent":"t1"},{"title":"例会","schedule":Schedule::on(TODAY),"repeat":"weekly","repeat_interval":2,"repeat_weekdays":[3,7]}],
 "todo.update":[{"target":"t1","kind":"event","color":"青玉"},{"target":"t1","title":"改","schedule":Schedule::on(&day(1)),"repeat":"weekly","tag":"新","notes":"备","location":"楼","reminders":[1],"remind_alarm":true,"add_links":["https://example.org"]},{"target":"t1","repeat":"weekly","repeat_interval":2,"repeat_weekdays":[3,7]}],
 "todo.complete":[{"target":"t1"}],"todo.reopen":[{"target":done,"day":TODAY}],
 "special_day.create":[{"kind":"birthday","name":"生","day":TODAY,"repeat":"yearly","reminders":[],"color":"暖金","notes":"备"}],
 "special_day.update":[{"target":sp,"name":"改","day":TODAY,"repeat":"none","reminders":null,"color":"藤紫","notes":"备","home":false}],
 "settings.update":[{"theme":"dark","accent":"blue","week_start":6,"late_reminder":false,"hold_to_talk":false,"reminder_show_title":true}],
 "tag.create":[{"name":"标签","color":"琥珀"}],"tag.update":[{"tag":"旧","name":"改","color":"藤紫"}]});
    for a in actions::catalog().iter().filter(|a| a.category == "write") {
        // 手机动作需使用内存里的日程凭据，样例和卡片字段由 t8_t9_t10_calendar_cards 检查。
        if a.name == "system_calendar.edit" {
            assert_eq!(a.parameters["required"], json!(["target"]));
            let props = a.parameters["properties"].as_object().unwrap();
            assert_eq!(props.len(), 5);
            for key in ["target", "title", "location", "schedule", "reminders"] {
                assert!(props.contains_key(key));
            }
            continue;
        }
        if a.name.starts_with("system_calendar.") {
            assert_eq!(a.parameters["required"], json!(["targets"]));
            assert_eq!(a.parameters["properties"].as_object().unwrap().len(), 1);
            continue;
        }
        let examples = samples[&a.name]
            .as_array()
            .unwrap_or_else(|| panic!("请补 {} 样例", a.name));
        for k in a.parameters["properties"].as_object().unwrap().keys() {
            let args = examples
                .iter()
                .find(|e| e.get(k).is_some())
                .unwrap_or_else(|| panic!("请补 {}.{k} 样例", a.name));
            let (p, _, _) = actions::prepare(&c, &r, one(&a.name, args.clone())).unwrap();
            let key = match k.as_str() {
                "add_links" => "links",
                "repeat_interval" | "repeat_weekdays" => {
                    assert_eq!(p.items()[0].args[k], args[k]);
                    assert!(p.items()[0]
                        .fields
                        .iter()
                        .any(|f| f.key == "repeat" && f.text == "每 2 周 · 周三、周日"));
                    "repeat"
                }
                key => key,
            };
            assert!(
                k == "target" || p.items()[0].fields.iter().any(|f| f.key == key),
                "{}.{} 缺少卡片字段",
                a.name,
                k
            );
        }
    }
}

#[test]
fn panel_details_and_invalid_inputs() {
    let c = db();
    let tag = run(&c, "tag.create", json!({"name":"学习","color":"#abcdee"}));
    let todo = run(
        &c,
        "open.new",
        json!({"type":"todo","tag":"学习","schedule":Schedule::due_on(TODAY),"reminders":[0],"notes":"书 & 笔","location":"一楼","links":["https://example.org/a?b=1&c=2","https://example.org/b"],"children":["甲","乙"]}),
    );
    let special = run(
        &c,
        "open.new",
        json!({"type":"special_day","color":"暖金","notes":"备","reminders":[{"days_before":0,"time":"19:30"},{"days_before":2,"time":"08:00"}]}),
    );
    let pairs = |value: &Value, key: &str| {
        url::Url::parse(value["url"].as_str().unwrap())
            .unwrap()
            .query_pairs()
            .filter(|(k, _)| k == key)
            .map(|(_, v)| v.to_string())
            .collect::<Vec<_>>()
    };
    assert_eq!(pairs(&todo, "tag"), [tag["id"].as_str().unwrap()]);
    assert_eq!(pairs(&todo, "remind"), ["0"]);
    assert_eq!(pairs(&todo, "notes"), ["书 & 笔"]);
    assert_eq!(pairs(&todo, "location"), ["一楼"]);
    assert_eq!(pairs(&todo, "child"), ["甲", "乙"]);
    assert_eq!(
        pairs(&todo, "link"),
        ["https://example.org/a?b=1&c=2", "https://example.org/b"]
    );
    assert_eq!(pairs(&special, "remind"), ["2@08:00", "0@19:30"]);
    assert_eq!(pairs(&special, "color"), ["#C08424"]);
    let none = run(
        &c,
        "open.new",
        json!({"type":"special_day","reminders":null}),
    );
    assert_eq!(pairs(&none, "remind"), ["none"]);
    for a in [
        json!({"type":"todo","links":["file:///tmp/a"]}),
        json!({"type":"todo","children":[null]}),
        json!({"type":"todo","location":"a\nb"}),
        json!({"type":"special_day","color":"青绿"}),
        json!({"type":"special_day","reminders":[[0,"00:00"]]}),
        json!({"type":"special_day","reminders":[{"days_before":1,"time":"24:00"}]}),
    ] {
        assert!(!valid(&c, one("open.new", a)));
    }
}

#[test]
fn stale_rolls_back_and_undo_preserves_independent_changes() {
    let c = db();
    let t = add(&c, "原", 0, None);
    let sp = run(
        &c,
        "special_day.create",
        special("birthday")["args"].clone(),
    );
    let mut r = refs(&c);
    let code = query(&c, &mut r, "special_day.upcoming", json!({}))["rows"][0]["code"].clone();
    let data = json!({"actions":[action("todo.update",json!({"target":"t1","add_links":["https://example.org/a"]})),action("special_day.update",json!({"target":code,"notes":"卡片","color":"藤紫"}))]});
    let d = save(&c, &r, data.clone());
    let patch = |text: &str| {
        run(
            &c,
            "special_day.update",
            json!({"target":sp["id"],"notes":text}),
        )
    };
    patch("外部");
    assert!(matches!(
        confirm(&c, &d.draft_id, &ids(&d)),
        Err(CoreError::Conflict(_))
    ));
    assert!(todo::show(&c, &t.id).unwrap().attachments.is_empty());
    let d = save(&c, &r, data);
    let a = commit(&c, &d);
    patch("后来");
    assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
    let day = days::show(&c, sp["id"].as_str().unwrap())
        .unwrap()
        .special_day;
    assert_eq!(day.notes, "后来");
    assert_eq!(day.color, sp["color"]);
    let tag = run(&c, "tag.create", json!({"name":"旧","color":"琥珀"}));
    let d = propose(
        &c,
        None,
        one("tag.update", json!({"tag":"旧","name":"新","color":"湖蓝"})),
    );
    let a = commit(&c, &d);
    run(&c, "tag.update", json!({"tag":"新","name":"用户"}));
    assert_eq!(undo(&c, &a).unwrap().kept.len(), 1);
    let after = tag_service::list(&c).unwrap().pop().unwrap();
    assert_eq!(after.name, "用户");
    assert_eq!(after.color, tag["color"]);
}
