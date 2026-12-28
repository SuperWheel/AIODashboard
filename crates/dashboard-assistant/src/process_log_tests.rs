use super::*;
use crate::{action_label, result_summary, tool_label};
use dashboard_domain::{ResultCard, ResultHeadline};
use serde_json::{json, to_value};
use std::time::Duration;

fn clock(enabled: bool) -> (ProcessLog, impl Fn(u64) -> Instant) {
    let start = Instant::now();
    (ProcessLog::new(start, enabled), move |ms| {
        start + Duration::from_millis(ms)
    })
}

fn check(events: &[ProcessEvent], id: &str, status: StepStatus, ms: u64) {
    let step = events
        .iter()
        .find_map(|e| match e {
            ProcessEvent::Step { step } if step.step_id == id => Some(step),
            _ => None,
        })
        .unwrap();
    assert_eq!((step.status, step.elapsed_ms), (status, ms));
    assert!(step.text.is_none());
}

use StepStatus::{Done, Running};

#[test]
fn thinking_answer_wire_format() {
    let (mut log, t) = clock(true);
    let first = log.attempt(1, t(6));
    assert_eq!(
        to_value(first).unwrap(),
        json!([{"type":"step","step":{
            "step_id":"s1","kind":"thinking","status":"running","elapsed_ms":0
        }}])
    );
    assert!(log.thinking("", t(8)).is_empty());
    assert_eq!(
        to_value(log.thinking("想", t(9))).unwrap(),
        json!([
            {"type":"thinking","step_id":"s1","delta":"想"}
        ])
    );
    let events = log.text(t(20));
    check(&events, "s1", Done, 14);
    check(&events, "s2", Running, 0);
    assert!(log.text(t(25)).is_empty());
    let (events, p) = log.finish(false, t(30));
    assert_eq!(
        to_value(&p).unwrap(),
        json!({"version":1,"status":"completed","elapsed_ms":30,"steps":[
            {"step_id":"s1","kind":"thinking","status":"done","elapsed_ms":14,"text":"想"},
            {"step_id":"s2","kind":"answer","status":"done","elapsed_ms":10}
        ]})
    );
    assert_eq!(
        to_value(events.last()).unwrap(),
        json!({"type":"process","steps":p.steps,"process":p})
    );
    assert_eq!(
        serde_json::from_value::<Process>(to_value(&p).unwrap()).unwrap(),
        p
    );
}

#[test]
fn alternating_thoughts_and_tools() {
    let (mut log, t) = clock(true);
    log.attempt(1, t(5));
    log.thinking("先", t(7));
    let e = log.tool_draft("query", t(11));
    check(&e, "s1", Done, 6);
    check(&e, "s2", Running, 0);
    let e = log.tool_started("a", "query", "搜索待办", t(14));
    check(&e, "s2", Running, 3);
    let e = log.tool_finished("a", true, Some("上周".into()), Some("3 条".into()), t(21));
    check(&e, "s2", Done, 10);
    check(&log.attempt(2, t(25)), "s3", Running, 0);
    log.thinking("再", t(30));
    check(&log.text(t(40)), "s3", Done, 15);
    let (_, p) = log.finish(false, t(50));
    assert_eq!(p.steps.len(), 4);
    assert_eq!(p.steps[3].elapsed_ms, 10);
    assert_eq!(
        to_value(&p.steps[1]).unwrap(),
        json!({
            "step_id":"s2","kind":"tools","status":"done","elapsed_ms":10,"call_count":1,
            "calls":[{"call_id":"a","label":"搜索待办","detail":"上周","result":"3 条","status":"done"}]
        })
    );
}

#[test]
fn consecutive_queries_merge_until_thought() {
    let (mut log, t) = clock(false);
    log.attempt(1, t(0));
    log.tool_started("a", "query", "查看统计", t(1));
    check(
        &log.tool_finished("a", false, None, Some("错误".into()), t(4)),
        "s1",
        Done,
        3,
    );
    assert!(log.attempt(2, t(5)).is_empty());
    check(&log.tool_draft("query", t(10)), "s1", Running, 3);
    log.tool_started("b", "query", "查看安排", t(12));
    check(
        &log.tool_finished("b", true, None, None, t(18)),
        "s1",
        Done,
        11,
    );
    check(&log.thinking("想", t(19)), "s2", Running, 0);
    check(&log.tool_draft("query", t(28)), "s2", Done, 9);
    let (_, p) = log.finish(false, t(30));
    assert_eq!(p.steps.len(), 3);
    assert_eq!(p.steps[0].call_count, 2);
    assert_eq!(p.steps[0].calls[0].result.as_deref(), Some("没查到"));
    assert_eq!(p.steps[2].elapsed_ms, 2);
}

#[test]
fn answer_is_last_and_accumulates_only_active_time() {
    let (mut log, t) = clock(false);
    log.text(t(5));
    check(&log.tool_started("a", "query", "查询", t(8)), "s1", Done, 3);
    check(
        &log.tool_finished("a", true, None, None, t(15)),
        "s2",
        Done,
        7,
    );
    check(&log.text(t(20)), "s1", Running, 3);
    check(&log.thinking("补充", t(22)), "s1", Done, 5);
    check(&log.text(t(29)), "s3", Done, 7);
    let (_, p) = log.finish(false, t(33));
    assert_eq!(
        p.steps
            .iter()
            .map(|s| s.step_id.as_str())
            .collect::<Vec<_>>(),
        ["s2", "s3", "s1"]
    );
    assert_eq!(p.steps[2].elapsed_ms, 9);
}

#[test]
fn rejected_card_can_be_replaced_without_answer() {
    let (mut log, t) = clock(false);
    log.tool_draft("propose", t(1));
    log.tool_started("a", "propose", "整理卡片", t(2));
    let e = log.tool_finished("a", false, Some("原文".into()), Some("原文".into()), t(8));
    check(&e, "s1", Done, 7);
    assert!(!to_value(e).unwrap().to_string().contains("原文"));
    log.tool_started("b", "propose", "整理卡片", t(11));
    check(
        &log.tool_finished("b", true, None, None, t(13)),
        "s1",
        Done,
        9,
    );
    let (_, p) = log.finish(false, t(16));
    assert_eq!(p.steps.len(), 1);
    assert_eq!(p.steps[0].calls[0].result.as_deref(), Some("重新整理"));
    assert_eq!(p.steps[0].calls[0].status, CallStatus::Failed);
}

#[test]
fn no_reasoning_or_unexpected_reasoning() {
    for enabled in [true, false] {
        let (mut log, t) = clock(enabled);
        log.attempt(1, t(4));
        log.text(t(12));
        let (_, p) = log.finish(false, t(12));
        assert_eq!(p.steps.len(), 1 + usize::from(enabled));
        assert!(p.steps[0].text.is_none());
        assert_eq!(p.steps[0].elapsed_ms, if enabled { 8 } else { 0 });
    }
    let (mut log, t) = clock(false);
    log.attempt(1, t(3));
    check(&log.thinking("意外", t(9)), "s1", Running, 6);
    check(&log.text(t(11)), "s1", Done, 8);
}

#[test]
fn retry_restores_steps_and_character_budget() {
    let (mut log, t) = clock(true);
    log.attempt(1, t(0));
    log.thinking("留", t(2));
    log.tool_started("a", "query", "查询", t(4));
    log.tool_finished("a", true, None, None, t(8));
    log.attempt(2, t(10));
    log.thinking(&"废".repeat(8000), t(11));
    log.text(t(12));
    log.tool_draft("propose", t(13));
    let e = log.attempt(2, t(14));
    let reset = to_value(&e[0]).unwrap();
    assert_eq!(reset["type"], "process");
    assert!(reset.get("process").is_none());
    assert_eq!(reset["steps"].as_array().unwrap().len(), 2);
    assert_eq!(reset["steps"][0]["text"], "留");
    check(&e, "s6", Running, 0);
    log.thinking("重试", t(15));
    let (_, p) = log.finish(false, t(20));
    assert_eq!(p.elapsed_ms, 20);
    assert_eq!(p.steps[2].text.as_deref(), Some("重试"));
    assert_eq!(p.steps[2].elapsed_ms, 6);
}

#[test]
fn restart_clears_snapshot_but_keeps_clock_and_ids() {
    let (mut log, t) = clock(true);
    log.attempt(1, t(5));
    log.text(t(10));
    assert_eq!(
        to_value(log.restart(t(11))).unwrap(),
        json!([{"type":"process","steps":[]}])
    );
    let e = log.attempt(1, t(20));
    assert_eq!(e.len(), 1);
    check(&e, "s3", Running, 0);
    let (_, p) = log.finish(false, t(20));
    assert_eq!(
        (p.elapsed_ms, p.steps.len(), p.steps[0].elapsed_ms),
        (20, 1, 0)
    );
}

#[test]
fn message_budget_and_split_emoji() {
    for (prefix, extra) in [
        ("中", "文"),
        ("👩", "🏽‍💻"),
        ("👩‍", "💻"),
        ("🇨", "🇳"),
        ("❤", "️"),
        ("e", "\u{301}"),
    ] {
        let (mut log, t) = clock(true);
        log.attempt(1, t(0));
        log.thinking("首", t(1));
        log.text(t(2));
        let head = "字".repeat(7999 - prefix.chars().count());
        log.thinking(&head, t(3));
        log.thinking(prefix, t(4));
        let (_, exact) = log.clone().finish(false, t(5));
        assert!(!exact.steps[1].truncated);
        assert_eq!(exact.steps[1].text.as_ref().unwrap().chars().count(), 7999);
        let e = log.thinking(extra, t(6));
        assert!(e.contains(&ProcessEvent::Thinking {
            step_id: "s3".into(),
            delta: extra.into()
        }));
        log.thinking("尾", t(7));
        let (_, p) = log.finish(false, t(8));
        assert!(p.steps[1].truncated);
        let expected = if prefix == "中" { head + "中" } else { head };
        assert_eq!(p.steps[1].text.as_ref().unwrap(), &expected);
    }
}

#[test]
fn parallel_calls_match_in_order_even_over_limit() {
    let (mut log, t) = clock(false);
    for i in 0..52 {
        log.tool_draft(if i == 0 { "propose" } else { "query" }, t(i));
    }
    for i in 1..52 {
        log.tool_started(&i.to_string(), "query", "查看安排", t(60 + i));
    }
    log.tool_started("0", "propose", "整理卡片", t(112));
    for i in 0..51 {
        check(
            &log.tool_finished(&i.to_string(), true, None, None, t(120 + i)),
            "s1",
            Running,
            120 + i,
        );
    }
    check(
        &log.tool_finished("51", true, None, None, t(180)),
        "s1",
        Done,
        180,
    );
    let (_, p) = log.finish(false, t(200));
    let step = &p.steps[0];
    assert_eq!(
        (step.calls.len(), step.call_count, step.elapsed_ms),
        (50, 52, 180)
    );
    for (i, call) in step.calls.iter().enumerate() {
        assert_eq!(call.call_id, i.to_string());
        assert_eq!(call.status, CallStatus::Done);
    }
}

#[test]
fn failed_and_stopped_steps() {
    let (mut log, t) = clock(false);
    log.tool_draft("query", t(5));
    let mut failed = log.clone();
    let (e, p) = log.finish(true, t(13));
    assert_eq!(p.status, ProcessStatus::Stopped);
    assert_eq!(p.steps[0].status, StepStatus::Stopped);
    assert_eq!(p.steps[0].elapsed_ms, 8);
    assert_eq!(p.steps[0].calls[0].status, CallStatus::Failed);
    assert_eq!(to_value(e.last()).unwrap()["process"], to_value(p).unwrap());
    let events = failed.fail(t(15));
    let last = to_value(events.last()).unwrap();
    assert_eq!(last["steps"][0]["status"], "failed");
    assert_eq!(last["steps"][0]["elapsed_ms"], 10);
    assert!(last.get("process").is_none());
}

#[test]
fn engine_events_require_typed_attempt_and_payload() {
    let p = json!({"session":"s","step":1,"turn":2,"attempt":"a"});
    for field in ["session", "step", "turn", "attempt"] {
        let mut bad = p.clone();
        bad.as_object_mut().unwrap().remove(field);
        assert!(EngineEvent::parse("aio/progress", &bad).is_none());
        bad[field] = json!(true);
        assert!(EngineEvent::parse("aio/progress", &bad).is_none());
    }
    let mut params = p;
    assert_eq!(
        EngineEvent::parse("aio/progress", &params).unwrap().kind,
        EngineEventKind::Progress
    );
    assert!(EngineEvent::parse("aio/think", &params).is_none());
    assert!(EngineEvent::parse("aio/phase", &params).is_none());
    params["text"] = json!(4);
    assert!(EngineEvent::parse("aio/think", &params).is_none());
    params["text"] = json!("想");
    let e = EngineEvent::parse("aio/think", &params).unwrap();
    assert_eq!((&*e.session, e.step, e.turn, &*e.attempt), ("s", 1, 2, "a"));
    assert_eq!(e.kind, EngineEventKind::Think("想".into()));
    params["kind"] = json!("text");
    assert_eq!(
        EngineEvent::parse("aio/phase", &params).unwrap().kind,
        EngineEventKind::Text
    );
    params["kind"] = json!("tool");
    for bad in [json!(null), json!(1), json!("other")] {
        params["name"] = bad;
        assert!(EngineEvent::parse("aio/phase", &params).is_none());
    }
    params["name"] = json!("query");
    assert_eq!(
        EngineEvent::parse("aio/phase", &params).unwrap().kind,
        EngineEventKind::Tool("query".into())
    );
    assert!(EngineEvent::parse("aio/start", &params).is_none());
}

#[test]
fn labels_cover_catalog_and_summarize_results() {
    for action in dashboard_core::actions::catalog() {
        let label = action_label(&action.name).unwrap();
        assert!(!label.trim().is_empty() && !label.chars().any(|c| c.is_ascii_alphabetic()));
    }
    assert_eq!(action_label("stats.summary"), Some("查看统计"));
    assert_eq!(action_label("unknown"), None);
    assert_eq!(tool_label("query"), "查询");
    assert_eq!(tool_label("propose"), "整理卡片");
    let mut card: ResultCard = serde_json::from_value(json!({
        "result_id":"a","action":"stats.summary","title":"昨天","rows":[{"title":"待办"}],"more":5
    }))
    .unwrap();
    assert_eq!(
        result_summary(&card),
        (Some("昨天".into()), Some("6 条".into()))
    );
    card.headline = Some(ResultHeadline {
        value: "9".into(),
        unit: "件已完成".into(),
    });
    assert_eq!(
        result_summary(&card),
        (Some("昨天".into()), Some("9 件已完成".into()))
    );
}

#[test]
fn resume_answer_emits_running_step() {
    let (mut log, t) = clock(false);
    log.attempt(1, t(0));
    check(&log.text(t(3)), "s1", Running, 0);
    check(&log.attempt(2, t(8)), "s1", Done, 5);
    check(&log.text(t(12)), "s1", Running, 5);
    let (_, p) = log.finish(false, t(18));
    assert_eq!(p.steps[0].elapsed_ms, 11);
}

#[test]
fn resume_thinking_emits_running_step() {
    let (mut log, t) = clock(true);
    log.attempt(1, t(3));
    log.thinking("前", t(4));
    let events = log.attempt(2, t(8));
    check(&events[..1], "s1", Done, 5);
    check(&events[1..], "s1", Running, 5);
    check(&log.text(t(15)), "s1", Done, 12);
}

#[test]
fn resume_tools_consumes_attempt_start() {
    let (mut log, t) = clock(false);
    log.attempt(1, t(0));
    log.tool_started("a", "query", "查询", t(1));
    check(
        &log.tool_finished("a", true, None, None, t(3)),
        "s1",
        Done,
        2,
    );
    log.attempt(2, t(10));
    check(
        &log.tool_started("b", "query", "查询", t(15)),
        "s1",
        Running,
        2,
    );
    check(
        &log.tool_finished("b", true, None, None, t(20)),
        "s1",
        Done,
        7,
    );
    check(&log.thinking("后", t(30)), "s2", Running, 0);
    check(&log.text(t(32)), "s2", Done, 2);
}

#[test]
fn finish_matches_domain_storage_for_completed_and_stopped_turns() {
    for stopped in [false, true] {
        let (mut log, t) = clock(true);
        log.attempt(1, t(1));
        log.thinking(&"思".repeat(7999), t(2));
        log.thinking("👩", t(3));
        log.thinking("🏽‍💻", t(4));
        log.tool_started("a", "query", "查看统计", t(5));
        if !stopped {
            log.tool_finished("a", true, Some("昨天".into()), Some("5 条".into()), t(6));
            log.text(t(7));
        }
        let (events, p): (_, dashboard_domain::Process) = log.finish(stopped, t(8));
        assert_eq!(p.clone().limited(), p);
        assert_eq!(
            Process::decode(Some(&serde_json::to_string(&p).unwrap())),
            Some(p.clone())
        );
        assert_eq!(
            to_value(events.last()).unwrap()["process"],
            to_value(p).unwrap()
        );
    }
}

#[test]
fn finish_and_storage_agree_on_long_tool_fields() {
    let (mut log, t) = clock(false);
    let long = "字".repeat(199) + "🇨🇳";
    log.tool_started("a", "query", &long, t(1));
    log.tool_finished("a", true, Some(long.clone()), Some(long), t(2));
    let (events, p) = log.finish(false, t(3));
    let call = &p.steps[0].calls[0];
    assert_eq!(call.label, "字".repeat(199));
    assert_eq!(call.result.as_ref(), Some(&call.label));
    assert_eq!(call.detail.as_ref(), Some(&call.label));
    assert_eq!(p.clone().limited(), p);
    assert_eq!(
        to_value(events.last()).unwrap()["steps"],
        to_value(p.steps).unwrap()
    );
}
