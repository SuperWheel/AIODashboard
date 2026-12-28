use super::*;
use serde_json::{json, Value};

fn fixture() -> Value {
    json!({"version":1,"status":"completed","elapsed_ms":15,"steps":[
        {"step_id":"s1","kind":"thinking","status":"done","elapsed_ms":4,"text":"先查"},
        {"step_id":"s2","kind":"tools","status":"done","elapsed_ms":6,"call_count":1,
         "calls":[{"call_id":"a","label":"查询","status":"done"}]},
        {"step_id":"s3","kind":"answer","status":"done","elapsed_ms":5}
    ]})
}

fn limited(value: Value) -> Process {
    let p: Process = serde_json::from_value(value).unwrap();
    let p = p.limited();
    assert_eq!(p.clone().limited(), p);
    p
}

#[test]
fn wire_format_round_trip() {
    let value = fixture();
    let p = Process::decode(Some(&value.to_string())).unwrap();
    assert_eq!(serde_json::to_value(&p).unwrap(), value);
    assert_eq!(
        Process::decode(Some(&serde_json::to_string(&p).unwrap())),
        Some(p)
    );
}

#[test]
fn decode_rejects_wrong_version_and_shape() {
    assert!(Process::decode(None).is_none());
    for raw in ["", "{", "null", "{}", r#"[1,"completed",0,[]]"#] {
        assert!(Process::decode(Some(raw)).is_none());
    }
    for (path, bad) in [
        ("/version", json!(2)),
        ("/version", json!(0)),
        ("/version", json!("1")),
        ("/status", json!("running")),
        ("/steps", json!({})),
        (
            "/steps/0",
            json!(["s", "thinking", "done", 0, null, false, [], 0]),
        ),
        ("/steps/0/kind", json!("other")),
        ("/steps/0/elapsed_ms", json!(-1)),
        ("/steps/1/calls/0", json!(["a", "查询", null, null, "done"])),
        ("/steps/1/calls/0/label", json!(42)),
    ] {
        let mut value = fixture();
        *value.pointer_mut(path).unwrap() = bad;
        assert!(
            Process::decode(Some(&value.to_string())).is_none(),
            "{path}"
        );
    }
}

#[test]
fn decode_accepts_extensions_and_limits_content() {
    let mut value = fixture();
    value["future"] = json!(true);
    value["steps"][0]["future"] = json!(true);
    value["steps"][0]["text"] = json!("中".repeat(8001));
    value["steps"][1]["calls"][0]["future"] = json!(true);
    value["steps"][1]["calls"][0]["status"] = json!("running");
    let p = Process::decode(Some(&value.to_string())).unwrap();
    assert_eq!(p, limited(value));
    assert!(p.steps[0].truncated);
    assert_eq!(p.steps[1].calls[0].status, CallStatus::Failed);
}

#[test]
fn thinking_limit_exact_and_over() {
    for length in [8000, 8001] {
        let mut value = fixture();
        value["steps"][0]["text"] = json!("字".repeat(length));
        let p = limited(value);
        assert_eq!(p.steps[0].text, Some("字".repeat(8000)));
        assert_eq!(p.steps[0].truncated, length > 8000);
    }
}

#[test]
fn budget_spans_steps_and_preserves_truncation() {
    let mut value = fixture();
    let thought = value["steps"][0].clone();
    value["steps"][0]["text"] = json!("字".repeat(7999));
    value["steps"][0]["truncated"] = json!(true);
    let steps = value["steps"].as_array_mut().unwrap();
    steps.extend([thought.clone(), thought.clone(), thought]);
    steps[5].as_object_mut().unwrap().remove("text");
    let p = limited(value);
    assert!(p.steps[0].truncated);
    assert_eq!(p.steps[3].text.as_deref(), Some("先"));
    assert!(p.steps[3].truncated);
    assert!(p.steps[4].text.is_none() && p.steps[4].truncated);
    assert!(p.steps[5].text.is_none() && !p.steps[5].truncated);
}

#[test]
fn emoji_at_each_possible_cut_and_no_backfill() {
    for emoji in ["👍🏽", "👨‍👩‍👧‍👦", "🇨🇳", "👩🏽‍💻"] {
        for n in 1..emoji.chars().count() {
            let mut value = fixture();
            let prefix = "前".repeat(8000 - n);
            value["steps"][0]["text"] = json!(format!("{prefix}{emoji}"));
            value["steps"][2]["kind"] = json!("thinking");
            value["steps"][2]["text"] = json!("后");
            let p = limited(value);
            assert_eq!(p.steps[0].text.as_ref(), Some(&prefix));
            assert!(p.steps[0].truncated);
            assert!(p.steps[2].text.is_none() && p.steps[2].truncated);
        }
    }
}

#[test]
fn call_count_precedes_truncation_and_fields_are_independently_bounded() {
    let mut value = fixture();
    let tool = &mut value["steps"][1];
    let mut call = tool["calls"][0].clone();
    let head = "字".repeat(199);
    call["label"] = json!(format!("{head}👍🏽"));
    call["detail"] = json!(format!("{head}🇨🇳"));
    call["result"] = json!(format!("{head}👨‍👩‍👧‍👦"));
    tool["calls"] = json!(vec![call; 51]);
    tool["calls"][49]["call_id"] = json!("50");
    tool["calls"][49]["label"] = json!("中".repeat(201));
    let mut second = tool.clone();
    second["call_count"] = json!(99);
    value["steps"][2] = second;
    let p = limited(value);
    assert_eq!(p.steps[1].call_count, 51);
    assert_eq!(p.steps[2].call_count, 99);
    for step in &p.steps[1..] {
        assert_eq!(step.calls.len(), 50);
        assert_eq!(step.calls[49].call_id, "50");
        assert_eq!(step.calls[49].label, "中".repeat(200));
        let c = &step.calls[0];
        assert_eq!(c.label, head);
        assert_eq!(c.detail.as_ref(), Some(&head));
        assert_eq!(c.result.as_ref(), Some(&head));
    }
}

#[test]
fn normalizes_version_status_and_kind_specific_fields() {
    for (status, expected) in [
        ("completed", StepStatus::Done),
        ("stopped", StepStatus::Stopped),
    ] {
        let mut value = fixture();
        value["version"] = json!(9);
        value["status"] = json!(status);
        let calls = value["steps"][1]["calls"].clone();
        for step in value["steps"].as_array_mut().unwrap() {
            step["text"] = json!("字");
            step["calls"] = calls.clone();
            step["call_count"] = json!(7);
            step["status"] = json!("running");
        }
        value["steps"][1]["calls"][0]["status"] = json!("running");
        value["steps"][2]["status"] = json!("failed");
        let p = limited(value);
        assert_eq!(p.version, 1);
        assert_eq!(p.steps[0].status, expected);
        assert_eq!(p.steps[1].status, expected);
        assert_eq!(p.steps[2].status, StepStatus::Failed);
        assert_eq!(p.steps[1].calls[0].status, CallStatus::Failed);
        for i in [0, 2] {
            assert!(p.steps[i].calls.is_empty());
            assert_eq!(p.steps[i].call_count, 0);
        }
        assert_eq!(p.steps[0].text.as_deref(), Some("字"));
        assert!(p.steps[1].text.is_none() && p.steps[2].text.is_none());
    }
}

#[test]
fn has_content_ignores_timing_and_answer_but_counts_text_calls_or_total() {
    let mut p = limited(fixture());
    let mut steps = std::mem::take(&mut p.steps);
    assert!(!p.has_content());
    p.steps.push(steps.remove(2));
    assert!(!p.has_content());
    p.steps.push(steps.remove(0));
    assert!(p.has_content());
    p.steps[1].text = Some(String::new());
    assert!(!p.has_content());
    p.steps[1].text = None;
    p.steps[1].truncated = true;
    assert!(!p.has_content());
    p.steps.push(steps.remove(0));
    p.steps[2].call_count = 0;
    assert!(p.has_content());
    p.steps[2].calls.clear();
    assert!(!p.has_content());
    p.steps[2].call_count = 1;
    assert!(p.has_content());
}
