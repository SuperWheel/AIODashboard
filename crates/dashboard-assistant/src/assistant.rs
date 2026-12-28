use crate::{engine::lock, *};
use dashboard_core::{
    actions::{self, Refs},
    assistant_draft::TodoBrief,
    assistant_service::{self as svc, Proposal},
    CoreError, CoreResult,
};
use dashboard_domain::{AssistantDraft, AssistantSource, ResultCard};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashMap, sync::Mutex, time::Instant};

#[derive(Deserialize)]
pub struct SendRequest {
    pub session_id: Option<String>,
    pub text: String,
    pub source: AssistantSource,
    pub revises: Option<RevisionRequest>,
}
#[derive(Deserialize)]
pub struct RevisionRequest {
    pub draft_id: String,
    pub item_ids: Vec<String>,
}
#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AssistantEvent {
    Session {
        session_id: String,
    },
    Text {
        delta: String,
    },
    Reset,
    Result {
        result: ResultCard,
    },
    Draft {
        draft: AssistantDraft,
    },
    Navigate {
        url: String,
        label: String,
    },
    Done,
    #[serde(untagged)]
    Stream(ProcessEvent),
}

fn emit_process(emit: &mut dyn FnMut(AssistantEvent), events: Vec<ProcessEvent>) {
    for event in events {
        emit(AssistantEvent::Stream(event));
    }
}
#[derive(Debug, Serialize)]
pub struct AssistantError {
    pub code: ErrorCode,
    pub message: String,
}
impl From<ErrorCode> for AssistantError {
    fn from(code: ErrorCode) -> Self {
        Self {
            code,
            message: code.message().into(),
        }
    }
}
impl From<EngineError> for AssistantError {
    fn from(e: EngineError) -> Self {
        Self {
            code: e.code(),
            message: e.message().into(),
        }
    }
}
impl From<CoreError> for AssistantError {
    fn from(e: CoreError) -> Self {
        match e {
            CoreError::NotFound(_) | CoreError::Conflict(_) => ErrorCode::Conflict,
            CoreError::Validation(_) | CoreError::PermissionDenied(_) => ErrorCode::Invalid,
            _ => ErrorCode::Unknown,
        }
        .into()
    }
}

type Reply<T = ()> = Result<T, AssistantError>;
struct Context {
    session: String,
    route: (String, Option<ApiProtocol>, String, String),
    brief: TodoBrief,
    refs: Refs,
    engine_id: String,
}
#[derive(Default)]
struct Activity {
    number: u64,
    active: bool,
    session: Option<String>,
    // 本轮成功或主动停止后清空，仅失败时留给下一次发送核对。
    message_id: Option<String>,
}

pub struct Assistant {
    pub models: ModelService,
    open: Box<dyn Fn() -> CoreResult<Connection> + Send + Sync>,
    // 一轮独占代号表。停止只碰独立的小锁，不等模型。
    context: Mutex<Option<Context>>,
    activity: Mutex<Activity>,
}
impl Assistant {
    pub fn new(
        models: ModelService,
        open: impl Fn() -> CoreResult<Connection> + Send + Sync + 'static,
    ) -> Self {
        Self {
            models,
            open: Box::new(open),
            context: Mutex::default(),
            activity: Mutex::default(),
        }
    }
    pub fn connection(&self) -> CoreResult<Connection> {
        (self.open)()
    }
    fn spec(&self) -> Reply<LaunchSpec> {
        Ok(self.models.launch_spec(
            actions::tool_specs()
                .into_iter()
                .map(|t| ToolSpec {
                    name: t.name,
                    description: t.description,
                    parameters: t.parameters,
                })
                .collect(),
        )?)
    }
    pub fn warm(&self) -> Reply {
        self.models.engine.warm(&self.spec()?).map_err(Into::into)
    }
    /// 确认或撤销后待办变了，旧会话已作废。趁用户还没说下一句，先换好引擎。
    pub fn refresh(&self) -> Reply {
        let Ok(mut ctx) = self.context.try_lock() else {
            return Ok(());
        };
        let c = self.connection()?;
        let Some(old) = ctx.as_ref() else {
            return Ok(());
        };
        if old.brief == svc::todo_brief(&c)? {
            return Ok(());
        }
        self.forget(&mut ctx);
        drop(ctx);
        self.warm()
    }
    fn stop(&self, a: &mut Activity) {
        if a.active {
            a.active = false;
            a.message_id = None;
            self.models.engine.cancel()
        }
    }
    pub fn cancel(&self) {
        self.stop(&mut lock(&self.activity))
    }
    pub fn shutdown(&self) {
        self.cancel();
        self.models.engine.shutdown()
    }
    fn forget(&self, ctx: &mut Option<Context>) {
        if let Some(old) = ctx.take() {
            self.models.engine.forget(&old.engine_id)
        }
    }
    pub fn delete_session(&self, id: &str) -> Reply {
        self.remove(Some(id))
    }
    pub fn clear_sessions(&self) -> Reply {
        self.remove(None)
    }
    fn remove(&self, id: Option<&str>) -> Reply {
        {
            let mut a = lock(&self.activity);
            if id.is_none() || a.session.as_deref() == id {
                self.stop(&mut a)
            }
        }
        let mut ctx = lock(&self.context);
        if id.is_none() || ctx.as_ref().map(|s| s.session.as_str()) == id {
            self.forget(&mut ctx)
        }
        let c = self.connection()?;
        match id {
            Some(id) => svc::delete_session(&c, id)?,
            None => svc::clear_sessions(&c)?,
        }
        Ok(())
    }
    fn check(&self, n: u64) -> Reply {
        let a = lock(&self.activity);
        if a.active && a.number == n {
            Ok(())
        } else {
            Err(ErrorCode::Stopped.into())
        }
    }
    pub fn send(&self, request: SendRequest, emit: &mut dyn FnMut(AssistantEvent)) -> Reply {
        let start = Instant::now();
        let n = {
            let mut a = lock(&self.activity);
            self.stop(&mut a);
            a.number += 1;
            a.active = true;
            a.session = request.session_id.clone();
            a.number
        };
        let mut ctx = lock(&self.context);
        self.check(n)?;
        // 同一批事件中，前一条的接收方也可能停止本轮。
        let mut emit = |event| {
            if self.check(n).is_ok() {
                emit(event);
            }
        };
        let result = self.spec().and_then(|spec| {
            let mut log = ProcessLog::new(start, spec.thinking.is_some());
            let result = self.run(n, request, &mut emit, &mut ctx, spec, &mut log);
            if let Err(err) = &result {
                if err.code != ErrorCode::Stopped && !log.is_empty() {
                    emit_process(&mut emit, log.fail(Instant::now()));
                }
            }
            result
        });
        if let Err(error) = &result {
            let mut a = lock(&self.activity);
            let stopped = a.number != n || !a.active;
            if a.number == n {
                a.active = false;
                if error.code == ErrorCode::Stopped {
                    a.message_id = None;
                }
            }
            drop(a);
            self.forget(&mut ctx);
            if stopped {
                return Err(ErrorCode::Stopped.into());
            }
        }
        result
    }
    fn run(
        &self,
        n: u64,
        request: SendRequest,
        emit: &mut dyn FnMut(AssistantEvent),
        ctx: &mut Option<Context>,
        spec: LaunchSpec,
        log: &mut ProcessLog,
    ) -> Reply {
        self.check(n)?;
        self.models.engine.warm(&spec)?;
        self.check(n)?;
        let c = self.connection()?;
        let failed = lock(&self.activity).message_id.clone();
        let user = svc::start_or_retry_turn(
            &c,
            request.session_id.as_deref(),
            &request.text,
            request.source,
            failed.as_deref(),
        )?;
        let id = &user.session_id;
        {
            let mut a = lock(&self.activity);
            if !a.active || a.number != n {
                return Err(ErrorCode::Stopped.into());
            }
            a.session = Some(id.clone());
            a.message_id = Some(user.message_id.clone());
        }
        emit(AssistantEvent::Session {
            session_id: id.clone(),
        });
        self.check(n)?;
        if let Some(r) = &request.revises {
            if !svc::load_session(&c, id)?
                .messages
                .iter()
                .any(|m| m.draft.as_ref().is_some_and(|d| d.draft_id == r.draft_id))
            {
                return Err(ErrorCode::Conflict.into());
            }
        }
        let route = (
            spec.service_id.clone(),
            spec.protocol,
            spec.base_url.clone(),
            spec.model.clone(),
        );
        let mut output = Output::default();
        let outcome = loop {
            let brief = svc::todo_brief(&c)?;
            if ctx
                .as_ref()
                .is_some_and(|s| s.session != *id || s.route != route || s.brief != brief)
            {
                self.forget(ctx)
            }
            let resume = ctx.is_some();
            let state = ctx.get_or_insert_with(|| Context {
                session: id.clone(),
                route: route.clone(),
                refs: actions::new_refs(&brief),
                brief,
                engine_id: uuid::Uuid::now_v7().to_string(),
            });
            let session = EngineSession {
                id: state.engine_id.clone(),
                resume,
            };
            let revision = request
                .revises
                .as_ref()
                .map(|r| svc::prepare_revision(&c, &r.draft_id, &r.item_ids, &state.refs))
                .transpose()?;
            let message = prompt::build(&c, id, &state.brief, resume, revision, &request.text)?;
            let mut handler = Handler {
                assistant: self,
                n,
                c: &c,
                refs: &mut state.refs,
                output: &mut output,
                log,
                emit,
            };
            self.check(n)?;
            match self
                .models
                .engine
                .turn(&spec, &session, &message, &mut handler)
            {
                Err(EngineError::SessionLost) if resume => {
                    self.check(n)?;
                    handler.reset();
                    emit_process(handler.emit, handler.log.restart(Instant::now()));
                    output.results.clear();
                    output.proposal = None;
                    output.rejected = 0;
                    self.forget(ctx);
                }
                result => break result,
            }
        };
        let mut a = lock(&self.activity);
        if !a.active || a.number != n || outcome.is_err_and(|e| e.code() == ErrorCode::Stopped) {
            drop(a);
            // cancel 已清掉重试标记。仍持有 context，下一轮写入和删除都在本轮之后。
            let (_, mut process) = log.finish(true, Instant::now());
            // 一批事件可能在上一步结束时就被叫停，下一步或首段思考还没显示。
            process.steps.retain_mut(|step| {
                let Some(&shown) = output.shown.get(&step.step_id) else {
                    return false;
                };
                if !shown {
                    step.text = None;
                    step.truncated = false;
                }
                true
            });
            if !output.text.is_empty() || !output.results.is_empty() || process.has_content() {
                let _ = svc::save_reply(
                    &c,
                    &user.message_id,
                    &output.text,
                    None,
                    output.results,
                    Some(process),
                );
            }
            return Err(ErrorCode::Stopped.into());
        }
        if outcome == Err(EngineError::Service(ErrorCode::KeyRejected)) {
            drop(a);
            return Err(self.models.chat_rejection(spec).into());
        }
        outcome?;
        let (draft, navigation) = match output.proposal {
            Some(Proposal::Navigate { url, label }) => {
                output.text = format!("已打开{label}");
                (None, Some(AssistantEvent::Navigate { url, label }))
            }
            Some(Proposal::Card(d)) => (Some(d), None),
            None if output.text.trim().is_empty() && output.results.is_empty() => {
                return Err(ErrorCode::Incompatible.into())
            }
            None => (None, None),
        };
        // 写入失败时仍要用未收尾的步骤发出 failed。
        let (events, process) = log.clone().finish(false, Instant::now());
        let saved = svc::save_reply(
            &c,
            &user.message_id,
            &output.text,
            draft,
            output.results,
            Some(process),
        )?;
        a.message_id = None;
        drop(a);
        if let Some(draft) = saved.draft {
            emit(AssistantEvent::Draft { draft })
        }
        if let Some(event) = navigation {
            emit(event)
        }
        emit_process(emit, events);
        self.check(n)?;
        emit(AssistantEvent::Done);
        let mut a = lock(&self.activity);
        if a.number == n {
            a.active = false;
        }
        Ok(())
    }
}

#[derive(Default)]
struct Output {
    text: String,
    results: Vec<ResultCard>,
    proposal: Option<Proposal>,
    rejected: usize,
    calls: u64,
    // 已发出的步骤，以及该步是否已发过思考文字。
    shown: HashMap<String, bool>,
}
struct Handler<'a> {
    assistant: &'a Assistant,
    n: u64,
    c: &'a Connection,
    refs: &'a mut Refs,
    output: &'a mut Output,
    log: &'a mut ProcessLog,
    emit: &'a mut dyn FnMut(AssistantEvent),
}
impl Handler<'_> {
    fn record(&mut self, change: impl FnOnce(&mut ProcessLog, Instant) -> Vec<ProcessEvent>) {
        if self.stopped() {
            return;
        }
        for event in change(self.log, Instant::now()) {
            if self.stopped() {
                break;
            }
            match &event {
                ProcessEvent::Step { step } => {
                    self.output.shown.entry(step.step_id.clone()).or_default();
                }
                ProcessEvent::Thinking { step_id, .. } => {
                    if let Some(shown) = self.output.shown.get_mut(step_id) {
                        *shown = true;
                    }
                }
                ProcessEvent::Process { .. } => {}
            }
            (self.emit)(AssistantEvent::Stream(event));
        }
    }
}
impl TurnHandler for Handler<'_> {
    fn stopped(&self) -> bool {
        self.assistant.check(self.n).is_err()
    }
    fn attempt(&mut self, step: u64) {
        self.record(|log, now| log.attempt(step, now));
    }
    fn thinking(&mut self, delta: &str) {
        self.record(|log, now| log.thinking(delta, now));
    }
    fn text_started(&mut self) {
        self.record(ProcessLog::text);
    }
    fn tool_draft(&mut self, name: &str) {
        self.record(|log, now| log.tool_draft(name, now));
    }
    fn text(&mut self, delta: &str) {
        if !delta.is_empty() {
            self.text_started();
            self.replay(delta);
        }
    }
    fn replay(&mut self, delta: &str) {
        if self.stopped() || delta.is_empty() {
            return;
        }
        self.output.text.push_str(delta);
        (self.emit)(AssistantEvent::Text {
            delta: delta.into(),
        })
    }
    fn reset(&mut self) {
        if self.stopped() {
            return;
        }
        self.output.text.clear();
        (self.emit)(AssistantEvent::Reset)
    }
    fn tool(&mut self, name: &str, args: Value) -> ToolReply {
        let end = ToolReply {
            text: "本轮结束".into(),
            error: false,
            conclude: true,
        };
        if self.stopped() {
            return end;
        }
        self.output.calls += 1;
        let id = format!("c{}", self.output.calls);
        let action = args["action"].as_str().unwrap_or_default();
        let label = match name {
            "query" => action_label(action).unwrap_or_else(|| tool_label(name)),
            _ => tool_label(name),
        };
        self.record(|log, now| log.tool_started(&id, name, label, now));
        if self.stopped() || self.output.proposal.is_some() || self.output.rejected >= 3 {
            self.record(|log, now| log.tool_finished(&id, false, None, None, now));
            return end;
        }
        let err = match name {
            "query" => match actions::query(self.c, self.refs, action, args["args"].clone()) {
                Ok(q) => {
                    if self.stopped() {
                        return end;
                    }
                    let (detail, result) = result_summary(&q.card);
                    self.output.results.push(q.card.clone());
                    (self.emit)(AssistantEvent::Result { result: q.card });
                    self.record(|log, now| log.tool_finished(&id, true, detail, result, now));
                    return ToolReply {
                        text: q.for_model,
                        error: false,
                        conclude: false,
                    };
                }
                Err(e) => e,
            },
            "propose" => match svc::propose(self.c, self.refs, args) {
                Ok(p) => {
                    self.record(|log, now| log.tool_finished(&id, true, None, None, now));
                    if let Some(s) = p.say.filter(|s| !self.output.text.contains(s)) {
                        self.text(&s)
                    }
                    self.output.proposal = Some(p.proposal);
                    return end;
                }
                Err(e) => {
                    self.output.rejected += 1;
                    e
                }
            },
            _ => CoreError::Validation("只能使用 query 和 propose".into()),
        };
        self.record(|log, now| log.tool_finished(&id, false, None, None, now));
        if self.output.rejected >= 3 {
            self.text("没能整理好这张卡片，请换个说法再试。");
            return end;
        }
        let text = match err {
            CoreError::Validation(reason) | CoreError::Conflict(reason) => reason,
            e => AssistantError::from(e).message,
        };
        ToolReply {
            text,
            error: true,
            conclude: false,
        }
    }
}
#[cfg(test)]
#[path = "assistant_tests.rs"]
mod tests;
