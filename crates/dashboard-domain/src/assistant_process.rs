use serde::{Deserialize, Serialize};

pub const PROCESS_VERSION: u8 = 1;
pub const PROCESS_TEXT_LIMIT: usize = 8000;
pub const PROCESS_CALL_LIMIT: usize = 50;
const FIELD_LIMIT: usize = 200;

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

// 回退组合表情后也不补入后文，保证所有步骤合起来始终是原文前缀。
fn append_limited(text: &mut String, delta: &str, used: &mut usize, limit: usize) -> bool {
    for ch in delta.chars() {
        if *used >= limit {
            trim_cluster(text, ch);
            return true;
        }
        text.push(ch);
        *used += 1;
    }
    false
}

impl ProcessStep {
    pub fn append_thinking(&mut self, delta: &str, used: &mut usize) {
        if delta.is_empty() {
            return;
        }
        let text = self.text.get_or_insert_with(String::new);
        self.truncated |= append_limited(text, delta, used, PROCESS_TEXT_LIMIT);
        if text.is_empty() {
            self.text = None;
        }
    }
}

impl ToolCall {
    pub fn limit_fields(&mut self) {
        for field in [
            Some(&mut self.label),
            self.detail.as_mut(),
            self.result.as_mut(),
        ]
        .into_iter()
        .flatten()
        {
            if field.len() > FIELD_LIMIT {
                let original = std::mem::take(field);
                append_limited(field, &original, &mut 0, FIELD_LIMIT);
            }
        }
    }
}

impl Process {
    pub fn has_content(&self) -> bool {
        self.steps.iter().any(|step| {
            step.text.as_ref().is_some_and(|text| !text.is_empty())
                || !step.calls.is_empty()
                || step.call_count > 0
        })
    }

    pub fn limited(mut self) -> Self {
        self.version = PROCESS_VERSION;
        let mut used = 0;
        for step in &mut self.steps {
            if step.status == StepStatus::Running {
                step.status = match self.status {
                    ProcessStatus::Completed => StepStatus::Done,
                    ProcessStatus::Stopped => StepStatus::Stopped,
                };
            }
            if let Some(text) = step.text.take() {
                if step.kind == StepKind::Thinking {
                    step.append_thinking(&text, &mut used);
                }
            }
            if step.kind != StepKind::Tools {
                step.calls.clear();
                step.call_count = 0;
                continue;
            }
            let count = u32::try_from(step.calls.len()).unwrap_or(u32::MAX);
            step.call_count = step.call_count.max(count);
            step.calls.truncate(PROCESS_CALL_LIMIT);
            for call in &mut step.calls {
                call.limit_fields();
                if call.status == CallStatus::Running {
                    call.status = CallStatus::Failed;
                }
            }
        }
        self
    }

    pub fn decode(raw: Option<&str>) -> Option<Self> {
        let value: serde_json::Value = serde_json::from_str(raw?).ok()?;
        // serde 也能按字段顺序从数组构造结构体，存档只接受对象。
        for step in value.get("steps")?.as_array()? {
            let fields = step.as_object()?;
            if let Some(calls) = fields.get("calls") {
                if calls.as_array()?.iter().any(|c| !c.is_object()) {
                    return None;
                }
            }
        }
        let process: Self = serde_json::from_value(value).ok()?;
        (process.version == PROCESS_VERSION).then(|| process.limited())
    }
}

#[cfg(test)]
#[path = "assistant_process_tests.rs"]
mod tests;
