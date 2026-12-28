#[cfg(test)]
#[path = "process_log_tests.rs"]
mod tests;

use crate::tool_label;
pub use dashboard_domain::{
    CallStatus, Process, ProcessStatus, ProcessStep, StepKind, StepStatus, ToolCall,
};
use dashboard_domain::{PROCESS_CALL_LIMIT, PROCESS_VERSION};
use serde::Serialize;
use serde_json::Value;
use std::time::Instant;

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
}

impl EngineEvent {
    pub fn parse(method: &str, params: &Value) -> Option<Self> {
        use EngineEventKind::*;
        let kind = match method {
            "aio/think" => Think(params["text"].as_str()?.into()),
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

    pub(crate) fn is_empty(&self) -> bool {
        self.state.steps.is_empty()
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
            step.append_thinking(delta, &mut self.state.used);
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
        if slot < PROCESS_CALL_LIMIT {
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
            call.limit_fields();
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
                call.limit_fields();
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
            version: PROCESS_VERSION,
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
