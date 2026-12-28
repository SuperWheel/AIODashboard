#[cfg(test)]
#[path = "process_log_tests.rs"]
mod tests;

use crate::tool_label;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Instant;

const TEXT_LIMIT: usize = 8000;
const CALL_LIMIT: usize = 50;

#[derive(Debug, Copy, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepKind {
    Thinking,
    Tools,
    Answer,
}

#[derive(Debug, Copy, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepStatus {
    Running,
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Copy, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CallStatus {
    Running,
    Done,
    Failed,
}

#[derive(Debug, Copy, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProcessStatus {
    Completed,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub call_id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<String>,
    pub status: CallStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProcessStep {
    pub step_id: String,
    pub kind: StepKind,
    pub status: StepStatus,
    pub elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub calls: Vec<ToolCall>,
    #[serde(default, skip_serializing_if = "zero")]
    pub call_count: u32,
}

fn zero(n: &u32) -> bool {
    *n == 0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Process {
    pub version: u8,
    pub status: ProcessStatus,
    pub elapsed_ms: u64,
    pub steps: Vec<ProcessStep>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ProcessEvent {
    Step {
        step: ProcessStep,
    },
    Thinking {
        step_id: String,
        delta: String,
    },
    Process {
        steps: Vec<ProcessStep>,
        #[serde(skip_serializing_if = "Option::is_none")]
        process: Option<Process>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EngineEvent {
    pub session: String,
    pub turn: u64,
    pub step: u64,
    pub attempt: String,
    pub kind: EngineEventKind,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineEventKind {
    Think(String),
    Text,
    Tool(String),
    Progress,
}

impl EngineEvent {
    pub fn parse(method: &str, params: &Value) -> Option<Self> {
        use EngineEventKind::*;
        let kind = match method {
            "aio/think" => Think(params["text"].as_str()?.into()),
            "aio/progress" => Progress,
            "aio/phase" => match params["kind"].as_str()? {
                "text" => Text,
                "tool" => match params["name"].as_str()? {
                    name @ ("query" | "propose") => Tool(name.into()),
                    _ => return None,
                },
                _ => return None,
            },
            _ => return None,
        };
        Some(Self {
            session: params["session"].as_str()?.into(),
            turn: params["turn"].as_u64()?,
            step: params["step"].as_u64()?,
            attempt: params["attempt"].as_str()?.into(),
            kind,
        })
    }
}

// 超过明细上限的调用也要等待结果，故单独跟踪尚未结束的调用。
#[derive(Debug, Clone)]
struct Pending {
    step: usize,
    slot: usize,
    name: String,
    id: Option<String>,
}

#[derive(Debug, Clone, Default)]
struct State {
    steps: Vec<ProcessStep>,
    current: Option<usize>,
    pending: Vec<Pending>,
    used: usize,
}

#[derive(Debug, Clone)]
pub struct ProcessLog {
    start: Instant,
    thinking_enabled: bool,
    next_id: u64,
    since: Instant,
    attempt_start: Option<Instant>,
    state: State,
    snapshot: Option<(u64, State)>,
}

fn millis(start: Instant, now: Instant) -> u64 {
    now.saturating_duration_since(start).as_millis() as u64
}

impl ProcessLog {
    pub fn new(now: Instant, thinking_enabled: bool) -> Self {
        Self {
            start: now,
            thinking_enabled,
            next_id: 1,
            since: now,
            attempt_start: None,
            state: State::default(),
            snapshot: None,
        }
    }

    fn update(&self, index: usize, now: Instant) -> ProcessEvent {
        let mut step = self.state.steps[index].clone();
        step.text = None;
        if step.status == StepStatus::Running {
            step.elapsed_ms += millis(self.since, now);
        }
        ProcessEvent::Step { step }
    }

    fn close(&mut self, status: StepStatus, now: Instant, events: &mut Vec<ProcessEvent>) {
        let Some(i) = self.state.current else { return };
        let step = &mut self.state.steps[i];
        if step.status == StepStatus::Running {
            step.status = status;
            step.elapsed_ms += millis(self.since, now);
            events.push(self.update(i, now));
        }
    }

    fn begin(&mut self, kind: StepKind, now: Instant, events: &mut Vec<ProcessEvent>) -> usize {
        let same = self
            .state
            .current
            .filter(|&i| self.state.steps[i].kind == kind);
        if let Some(i) = same {
            if self.state.steps[i].status == StepStatus::Running {
                return i;
            }
        }
        self.close(StepStatus::Done, now, events);
        let start = self.attempt_start.take();
        self.since = if kind == StepKind::Thinking {
            start.unwrap_or(now)
        } else {
            now
        };
        let steps = &mut self.state.steps;
        // 回答固定在末尾，所有非回答步骤的下标都保持稳定。
        let has_answer = steps.last().is_some_and(|s| s.kind == StepKind::Answer);
        let i = same.unwrap_or(steps.len() - usize::from(has_answer));
        if same.is_some() || (kind == StepKind::Answer && has_answer) {
            steps[i].status = StepStatus::Running;
        } else {
            steps.insert(
                i,
                ProcessStep {
                    step_id: format!("s{}", self.next_id),
                    kind,
                    status: StepStatus::Running,
                    elapsed_ms: 0,
                    text: None,
                    truncated: false,
                    calls: Vec::new(),
                    call_count: 0,
                },
            );
            self.next_id += 1;
        }
        self.state.current = Some(i);
        if kind != StepKind::Tools {
            events.push(self.update(i, now));
        }
        i
    }

    pub fn attempt(&mut self, engine_step: u64, now: Instant) -> Vec<ProcessEvent> {
        let mut events = Vec::new();
        match &self.snapshot {
            Some((step, saved)) if *step == engine_step => {
                self.state = saved.clone();
                events.push(self.replace(None));
            }
            _ => {
                self.close(StepStatus::Done, now, &mut events);
                self.snapshot = Some((engine_step, self.state.clone()));
            }
        }
        self.attempt_start = Some(now);
        if self.thinking_enabled {
            self.begin(StepKind::Thinking, now, &mut events);
        }
        events
    }

    pub fn thinking(&mut self, delta: &str, now: Instant) -> Vec<ProcessEvent> {
        let mut events = Vec::new();
        if delta.is_empty() {
            return events;
        }
        let i = self.begin(StepKind::Thinking, now, &mut events);
        let step = &mut self.state.steps[i];
        if !step.truncated {
            let text = step.text.get_or_insert_with(String::new);
            let mut chars = delta.chars();
            while self.state.used < TEXT_LIMIT {
                let Some(ch) = chars.next() else { break };
                text.push(ch);
                self.state.used += 1;
            }
            if let Some(next) = chars.next() {
                trim_cluster(text, next);
                step.truncated = true;
                if text.is_empty() {
                    step.text = None;
                }
            }
        }
        events.push(ProcessEvent::Thinking {
            step_id: step.step_id.clone(),
            delta: delta.into(),
        });
        events
    }

    pub fn text(&mut self, now: Instant) -> Vec<ProcessEvent> {
        let mut events = Vec::new();
        self.begin(StepKind::Answer, now, &mut events);
        events
    }

    fn add_call(&mut self, name: &str, now: Instant, events: &mut Vec<ProcessEvent>) -> usize {
        let i = self.begin(StepKind::Tools, now, events);
        let step = &mut self.state.steps[i];
        let slot = step.calls.len();
        step.call_count += 1;
        if slot < CALL_LIMIT {
            step.calls.push(ToolCall {
                call_id: format!("{}-draft-{}", step.step_id, step.call_count),
                label: tool_label(name).into(),
                detail: None,
                result: None,
                status: CallStatus::Running,
            });
        }
        self.state.pending.push(Pending {
            step: i,
            slot,
            name: name.into(),
            id: None,
        });
        self.state.pending.len() - 1
    }

    pub fn tool_draft(&mut self, name: &str, now: Instant) -> Vec<ProcessEvent> {
        let mut events = Vec::new();
        let index = self.add_call(name, now, &mut events);
        events.push(self.update(self.state.pending[index].step, now));
        events
    }

    pub fn tool_started(
        &mut self,
        call_id: &str,
        name: &str,
        label: &str,
        now: Instant,
    ) -> Vec<ProcessEvent> {
        let mut events = Vec::new();
        let index = self
            .state
            .pending
            .iter()
            .position(|p| p.name == name && p.id.is_none())
            .unwrap_or_else(|| self.add_call(name, now, &mut events));
        let pending = &mut self.state.pending[index];
        pending.id = Some(call_id.into());
        let i = pending.step;
        if let Some(call) = self.state.steps[i].calls.get_mut(pending.slot) {
            call.call_id = call_id.into();
            call.label = label.into();
        }
        events.push(self.update(i, now));
        events
    }

    pub fn tool_finished(
        &mut self,
        call_id: &str,
        ok: bool,
        detail: Option<String>,
        result: Option<String>,
        now: Instant,
    ) -> Vec<ProcessEvent> {
        let mut events = Vec::new();
        let Some(index) = self
            .state
            .pending
            .iter()
            .position(|p| p.id.as_deref() == Some(call_id))
        else {
            return events;
        };
        let pending = self.state.pending.remove(index);
        let i = pending.step;
        if let Some(call) = self.state.steps[i].calls.get_mut(pending.slot) {
            if ok {
                call.status = CallStatus::Done;
                call.detail = detail;
                call.result = result;
            } else {
                call.status = CallStatus::Failed;
                call.result = Some(
                    if pending.name == "propose" {
                        "重新整理"
                    } else {
                        "没查到"
                    }
                    .into(),
                );
            }
        }
        if self.state.current == Some(i) && !self.state.pending.iter().any(|p| p.step == i) {
            self.close(StepStatus::Done, now, &mut events);
        } else {
            events.push(self.update(i, now));
        }
        events
    }

    fn replace(&self, process: Option<Process>) -> ProcessEvent {
        ProcessEvent::Process {
            steps: self.state.steps.clone(),
            process,
        }
    }

    pub fn restart(&mut self, now: Instant) -> Vec<ProcessEvent> {
        self.state = State::default();
        self.snapshot = None;
        self.attempt_start = None;
        self.since = now;
        vec![self.replace(None)]
    }

    fn settle(&mut self, status: StepStatus, now: Instant) -> Vec<ProcessEvent> {
        let mut events = Vec::new();
        for pending in self.state.pending.drain(..) {
            if let Some(call) = self.state.steps[pending.step].calls.get_mut(pending.slot) {
                call.status = if status == StepStatus::Done {
                    CallStatus::Done
                } else {
                    CallStatus::Failed
                };
            }
        }
        self.close(status, now, &mut events);
        events
    }

    pub fn finish(&mut self, stopped: bool, now: Instant) -> (Vec<ProcessEvent>, Process) {
        let mut events = self.settle(
            if stopped {
                StepStatus::Stopped
            } else {
                StepStatus::Done
            },
            now,
        );
        let process = Process {
            version: 1,
            status: if stopped {
                ProcessStatus::Stopped
            } else {
                ProcessStatus::Completed
            },
            elapsed_ms: millis(self.start, now),
            steps: self.state.steps.clone(),
        };
        events.push(self.replace(Some(process.clone())));
        (events, process)
    }

    pub fn fail(&mut self, now: Instant) -> Vec<ProcessEvent> {
        let mut events = self.settle(StepStatus::Failed, now);
        events.push(self.replace(None));
        events
    }
}

// 只在溢出时回看末尾，兼顾分片跨过肤色、变体、旗帜和零宽连接符的情况。
fn trim_cluster(text: &mut String, next: char) {
    fn regional(c: char) -> bool {
        matches!(c, '🇦'..='🇿')
    }
    fn extends(c: char) -> bool {
        matches!(c as u32, 0x300..=0x36f | 0x1ab0..=0x1aff | 0x1dc0..=0x1dff |
            0x20d0..=0x20ff | 0xfe00..=0xfe0f | 0xfe20..=0xfe2f | 0x1f3fb..=0x1f3ff |
            0xe0020..=0xe007f | 0xe0100..=0xe01ef)
    }
    const JOIN: char = '\u{200d}';
    if regional(next) && text.chars().rev().take_while(|&c| regional(c)).count() % 2 == 1 {
        text.pop();
    } else if extends(next) || next == JOIN || text.ends_with(JOIN) {
        loop {
            if text.ends_with(JOIN) {
                text.pop();
            }
            while text.ends_with(extends) {
                text.pop();
            }
            text.pop();
            if !text.ends_with(JOIN) {
                break;
            }
        }
    }
}
