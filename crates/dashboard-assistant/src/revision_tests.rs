use super::*;
use dashboard_domain::DraftStatus;

const OLD: &str = "周一 1 月 4 日只有 1 项，已放进卡片；周二到周五的没建。";
const QUESTION: &str = "这个文件里提到了哪几件事？只回答，不要建待办";
const ANSWER: &str = "周三前整理数据、周五交给组长、带学生证续借。";

fn card(titles: &[&str], say: &str) -> FakeEvent {
    let Tool(name, mut args) = draft_event(titles) else {
        panic!()
    };
    args["say"] = json!(say);
    Tool(name, args)
}

fn start(f: &Fixture, titles: &[&str]) -> AssistantDraft {
    f.turn(None, vec![card(titles, OLD)])
        .into_iter()
        .find_map(|e| match e {
            AssistantEvent::Draft { draft } => Some(draft),
            _ => None,
        })
        .unwrap()
}

fn follow(draft: &AssistantDraft, text: &str) -> SendRequest {
    let mut req = request(Some(&draft.session_id), text);
    req.revises = Some(RevisionRequest {
        draft_id: draft.draft_id.clone(),
        item_ids: draft
            .payload
            .items()
            .iter()
            .map(|i| i.item_id.clone())
            .collect(),
    });
    req
}

fn send(f: &Fixture, req: SendRequest) -> (String, usize) {
    let mut answer = String::new();
    let mut drafts = 0;
    f.app
        .send(req, &mut |e| match e {
            AssistantEvent::Text { delta } => answer.push_str(&delta),
            AssistantEvent::Reset => answer.clear(),
            AssistantEvent::Draft { .. } => drafts += 1,
            _ => {}
        })
        .unwrap();
    (answer, drafts)
}

fn assert_kept(f: &Fixture, d: &AssistantDraft, answer: &str) {
    let c = f.app.connection().unwrap();
    let messages = svc::load_session(&c, &d.session_id).unwrap().messages;
    assert_eq!(messages.len(), 4);
    let old = messages[1].draft.as_ref().unwrap();
    assert_eq!(old.status, DraftStatus::Pending);
    assert_eq!(json!(old), json!(d));
    assert!(messages[3].draft.is_none());
    assert_eq!(messages[3].text, answer);
    svc::confirm(&c, &old.draft_id, &[old.payload.items()[0].item_id.clone()]).unwrap();
}

#[test]
fn card_outcomes_reach_resumed_and_rebuilt_prompts() {
    for rebuild in [false, true] {
        let f = fixture(None);
        let d = start(&f, &["去西站"]);
        let item = &d.payload.items()[0].item_id;
        let batch = svc::confirm(&f.c, &d.draft_id, std::slice::from_ref(item)).unwrap();
        if rebuild {
            svc::set_include_todos(&f.c, false).unwrap();
        }
        f.chat(Some(&d.session_id));
        let (session, prompt) = f.last();
        assert_eq!(session.resume, !rebuild);
        assert!(prompt.contains("已确认") && prompt.contains("去西站"));
        assert!(prompt.contains("不要重复新建"));

        svc::undo(&f.c, &batch.commit_id).unwrap();
        if rebuild {
            svc::set_include_todos(&f.c, true).unwrap();
        }
        f.fake.push(vec![card(&["工作日早会"], "请确认早会")]);
        send(&f, follow(&d, "每个工作日早上 9 点开早会"));
        let (session, prompt) = f.last();
        assert_eq!(session.resume, !rebuild);
        assert!(prompt.contains("已撤销") && prompt.contains("去西站"));
        assert!(prompt.contains("明确要求恢复"));
        assert!(!prompt.contains("<当前草稿>"));
        for id in [&d.draft_id, &batch.commit_id, item] {
            assert!(!prompt.contains(id));
        }
    }
}

#[test]
fn explicit_restore_can_propose_the_same_item_after_undo() {
    let f = fixture(None);
    let d = start(&f, &["去西站"]);
    let batch = svc::confirm(&f.c, &d.draft_id, &[d.payload.items()[0].item_id.clone()]).unwrap();
    svc::undo(&f.c, &batch.commit_id).unwrap();
    f.fake.push(vec![card(&["去西站"], "请确认恢复")]);
    assert_eq!(send(&f, follow(&d, "恢复去西站")).1, 1);
}

#[test]
fn unrelated_file_answer_keeps_original_confirmable_after_reload() {
    let f = fixture(None);
    f.app.models.attachment_consent().unwrap();
    let d = start(&f, &["周一的课"]);
    let mut req = follow(&d, QUESTION);
    let file = files::add_text(&f.c, ANSWER, "备忘.txt").unwrap();
    req.attachments = Some(vec![file.attachment_id]);
    f.fake.push(vec![Text(ANSWER.into())]);
    assert_eq!(send(&f, req), (ANSWER.into(), 0));
    assert_kept(&f, &d, ANSWER);
    let (session, prompt) = f.last();
    assert!(session.resume && prompt.contains(ANSWER) && prompt.contains(QUESTION));
    assert!(!prompt.contains("请根据当前草稿完整重提"));
    assert!(prompt.contains("不重提草稿") && prompt.contains("只回答"));
    assert!(prompt.contains("say") && prompt.contains("本轮问题的答案"));
}

#[test]
fn revision_preserves_unmentioned_items_and_excludes_unchecked() {
    let f = fixture(None);
    let d = start(&f, &["周一的课", "读书", "不再参加"]);
    let mut req = follow(&d, "第一项改成周三的课");
    req.revises.as_mut().unwrap().item_ids.pop();
    f.fake.push(vec![card(
        &["周三的课", "读书"],
        "已把卡片中的课改到周三。",
    )]);
    assert_eq!(send(&f, req), ("已把卡片中的课改到周三。".into(), 1));
    let prompt = f.last().1;
    assert!(
        prompt.contains("完整重提")
            && prompt.contains("未提到的条目原样保留")
            && prompt.contains("omitted")
    );
    assert!(!prompt.contains("不再参加"));
    let msgs = svc::load_session(&f.c, &d.session_id).unwrap().messages;
    assert!(msgs[1].draft.is_none());
    let updated = msgs[3].draft.as_ref().unwrap();
    assert_ne!(updated.draft_id, d.draft_id);
    assert_eq!(
        updated
            .payload
            .items()
            .iter()
            .map(|i| i.title.as_str())
            .collect::<Vec<_>>(),
        ["周三的课", "读书"]
    );
    assert!(lock(&f.fake.replies).last().unwrap().conclude);
}

#[test]
fn mixed_question_and_edit_use_current_answer_once() {
    for streamed in [false, true] {
        let f = fixture(None);
        let d = start(&f, &["周一的课"]);
        let req = follow(&d, "原来是哪天？再帮我改到周三。");
        let answer = "原来是周一，卡片已改到周三。";
        let events = if streamed {
            vec![Text(answer.into()), card(&["周三的课"], OLD)]
        } else {
            vec![card(&["周三的课"], answer)]
        };
        f.fake.push(events);
        assert_eq!(send(&f, req), (answer.into(), 1));
        let msgs = svc::load_session(&f.c, &d.session_id).unwrap().messages;
        assert_eq!(msgs[3].text, answer);
        assert_eq!(
            msgs[3].draft.as_ref().unwrap().payload.items()[0].title,
            "周三的课"
        );
    }
}

#[test]
fn stale_tool_copy_does_not_end_turn_or_replace_unchanged_draft() {
    for changed in [false, true] {
        let f = fixture(None);
        let d = start(&f, &["周一的课"]);
        let req = follow(
            &d,
            if changed {
                "原来是哪天？改到周三。"
            } else {
                "原来是哪天？"
            },
        );
        let title = if changed {
            "周三的课"
        } else {
            "周一的课"
        };
        f.fake
            .push(vec![card(&[title], OLD), Text("原来在周一。".into())]);
        assert_eq!(send(&f, req), ("原来在周一。".into(), usize::from(changed)));
        assert!(!lock(&f.fake.replies).last().unwrap().conclude);
        if !changed {
            assert_kept(&f, &d, "原来在周一。");
        }
    }
}

#[test]
fn repeated_plain_answer_retries_once_without_an_extra_user_message() {
    let f = fixture(None);
    let d = start(&f, &["周一的课"]);
    f.fake.push(vec![Text(OLD.into())]);
    f.fake.push(vec![Text(ANSWER.into())]);
    assert_eq!(send(&f, follow(&d, QUESTION)), (ANSWER.into(), 0));
    assert_kept(&f, &d, ANSWER);
    assert_eq!(lock(&f.fake.received).len(), 3);
}

#[test]
fn dsh_photo_then_file_recovers_from_repeated_proposal() {
    let Some((_dir, engine)) = process::tests::real() else {
        return;
    };
    let engine = Arc::new(engine);
    let f = fixture(Some(engine.clone()));
    f.app.models.attachment_consent().unwrap();
    let mut req = request(None, "把这张课表里周一的课建成日程");
    let image = files::add_image(&f.c, include_bytes!("../tests/white.jpg"), "课表.jpg").unwrap();
    req.attachments = Some(vec![image.attachment_id]);
    assert_eq!(send(&f, req), (OLD.into(), 1));
    let id = &svc::list_sessions(&f.c, 1).unwrap()[0].session_id;
    let history = svc::load_session(&f.c, id).unwrap();
    let draft = history.messages[1].draft.as_ref().unwrap();
    let mut req = follow(draft, QUESTION);
    let file = files::add_text(
        &f.c,
        "周三前把审计案例的数据整理好，周五下午三点交给组长。带学生证去图书馆续借。",
        "任务.txt",
    )
    .unwrap();
    req.attachments = Some(vec![file.attachment_id]);
    assert_eq!(send(&f, req), (ANSWER.into(), 0));
    let requests = process::tests::requests(&engine);
    assert_eq!(requests.len(), 3);
    assert!(requests[1]["body"]["messages"]
        .to_string()
        .contains("审计案例"));
    assert!(requests[2]["body"]["messages"]
        .to_string()
        .contains("原卡片已保留"));
    assert_kept(&f, draft, ANSWER);
    f.app.shutdown();
}

#[test]
fn repeated_plain_answer_is_never_shown_even_when_retry_repeats() {
    let f = fixture(None);
    let d = start(&f, &["周一的课"]);
    for _ in 0..2 {
        f.fake.push(vec![
            Text("周一 ".into()),
            Text(OLD.strip_prefix("周一 ").unwrap().into()),
        ]);
    }
    let mut shown = String::new();
    let err = f
        .app
        .send(follow(&d, QUESTION), &mut |event| {
            if let AssistantEvent::Text { delta } = event {
                shown.push_str(&delta);
            }
        })
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Incompatible);
    assert!(shown.is_empty());
    assert_eq!(lock(&f.fake.received).len(), 3);
    let messages = svc::load_session(&f.c, &d.session_id).unwrap().messages;
    assert_eq!(messages.len(), 3);
    assert_eq!(messages[1].draft.as_ref().unwrap().draft_id, d.draft_id);
}

#[test]
fn query_and_navigation_keep_pending_card_and_do_not_require_proposal() {
    for navigate in [false, true] {
        let f = fixture(None);
        let d = start(&f, &["周一的课"]);
        let (question, answer) = if navigate {
            f.fake.push(vec![Tool(
                "propose".into(),
                json!({"direct":true,"actions":[{"action":"open.page","args":{"page":"stats"}}]}),
            )]);
            ("打开统计页", "")
        } else {
            f.fake
                .push(vec![search("读书"), Text("没有找到读书。".into())]);
            ("查一下读书的待办", "没有找到读书。")
        };
        assert_eq!(send(&f, follow(&d, question)), (answer.into(), 0));
        let messages = svc::load_session(&f.c, &d.session_id).unwrap().messages;
        if navigate {
            assert!(messages[3].text.starts_with("已打开"));
        } else {
            assert_eq!(messages[3].results.len(), 1);
        }
        assert_kept(&f, &d, &messages[3].text);
    }
}

#[test]
fn old_text_split_between_stream_and_say_cannot_slip_through() {
    let f = fixture(None);
    let d = start(&f, &["周一的课"]);
    f.fake.push(vec![
        Text("周一 ".into()),
        card(&["周一的课"], OLD.strip_prefix("周一 ").unwrap()),
        Text(ANSWER.into()),
    ]);
    assert_eq!(send(&f, follow(&d, QUESTION)), (ANSWER.into(), 0));
    assert_kept(&f, &d, ANSWER);
}

#[test]
fn event_after_undo_survives_interrupted_tool_retry() {
    let f = fixture(None);
    let d = start(&f, &["去西站"]);
    let batch = svc::confirm(&f.c, &d.draft_id, &[d.payload.items()[0].item_id.clone()]).unwrap();
    svc::undo(&f.c, &batch.commit_id).unwrap();
    f.fake.push(interrupted_tool(ErrorCode::Incompatible));
    f.fake.push(vec![Tool(
        "propose".into(),
        json!({
            "actions":[{"action":"todo.create","args":{
                "title":"看牙医","kind":"event",
                "schedule":{"start":{"day":"2027-01-02","time":"10:00"}}
            }}],
            "say":"请确认日程"
        }),
    )]);
    assert_eq!(
        send(&f, follow(&d, "再加一条：周六上午 10 点去看牙医")),
        ("请确认日程".into(), 1)
    );
    let history = svc::load_session(&f.c, &d.session_id).unwrap();
    assert_eq!(history.messages.len(), 4);
    let items = history.messages[3].draft.as_ref().unwrap().payload.items();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].title, "看牙医");
    assert_eq!(items[0].args["schedule"]["end"]["time"], "11:00");
    assert_eq!(items[0].args["reminders"], json!([0]));
    let received = lock(&f.fake.received);
    assert_eq!(received.len(), 3);
    assert_ne!(received[1].0.id, received[2].0.id);
    assert!(!received[2].0.resume);
    assert!(received[2].1.contains("已撤销") && !received[2].1.contains("<当前草稿>"));
}

#[test]
fn duplicate_card_without_followup_shares_retry_budget_with_cutoff() {
    let f = fixture(None);
    let d = start(&f, &["去西站"]);
    f.fake.push(vec![card(&["去西站"], OLD)]);
    f.fake.push(interrupted_tool(ErrorCode::Unreachable));
    let err = f.app.send(follow(&d, QUESTION), &mut |_| {}).unwrap_err();
    assert_eq!(err.code, ErrorCode::Unknown);
    assert_eq!(lock(&f.fake.received).len(), 3);
}

#[test]
fn cutoff_after_accepted_revision_does_not_replay_proposal() {
    let f = fixture(None);
    let d = start(&f, &["去西站"]);
    let mut events = vec![card(&["去东站"], OLD)];
    events.extend(interrupted_tool(ErrorCode::Incompatible));
    f.fake.push(events);
    let err = f.app.send(follow(&d, "改成东站"), &mut |_| {}).unwrap_err();
    assert_eq!(err.code, ErrorCode::Unknown);
    assert_eq!(lock(&f.fake.received).len(), 2);
    let history = svc::load_session(&f.c, &d.session_id).unwrap();
    assert_eq!(history.messages.len(), 3);
    assert_eq!(
        history.messages[1].draft.as_ref().unwrap().draft_id,
        d.draft_id
    );
}
