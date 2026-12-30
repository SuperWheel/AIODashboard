use crate::{engine::lock, *};
use dashboard_core::{
    actions::{self, Refs},
    assistant_attachments as files,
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
    #[serde(default)]
    pub attachments: Option<Vec<String>>,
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
impl AssistantError {
    pub fn image_probe(code: ErrorCode) -> Self {
        let mut error = Self::from(code);
        if code == ErrorCode::Incompatible {
            error.message = "没能确认模型能否看图，请稍后再试。".into();
        }
        error
    }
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
    images: usize,
    has_attachments: bool,
    supports_images: bool,
    consented: bool,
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
    fn tools() -> Vec<ToolSpec> {
        actions::tool_specs()
            .into_iter()
            .map(|t| ToolSpec {
                name: t.name,
                description: t.description,
                parameters: t.parameters,
            })
            .collect()
    }
    pub fn warm(&self) -> Reply {
        let spec = self.models.launch_spec(Self::tools())?;
        self.models.engine.warm(&spec).map_err(Into::into)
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
        let result = self
            .models
            .launch()
            .map_err(AssistantError::from)
            .and_then(|launch| {
                let mut log = ProcessLog::new(start, launch.thinking.is_some());
                let result = self.run(n, request, &mut emit, &mut ctx, launch, &mut log);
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
        launch: provider::Launch,
        log: &mut ProcessLog,
    ) -> Reply {
        self.check(n)?;
        let c = self.connection()?;
        let batch = files::prepare(
            &c,
            request.attachments.as_deref().unwrap_or_default(),
            launch.model.supports_images,
            launch.consented,
        )?;
        let spec = ModelService::build_spec(&launch, Self::tools())?;
        self.models.engine.warm(&spec)?;
        self.check(n)?;
        let failed = lock(&self.activity).message_id.clone();
        let turn = svc::begin_attached_turn(
            &c,
            request.session_id.as_deref(),
            &request.text,
            request.source,
            failed.as_deref(),
            &batch,
        )
        .map_err(|err| {
            if matches!(err, CoreError::Validation(_))
                && request
                    .attachments
                    .as_ref()
                    .is_some_and(|ids| !ids.is_empty())
            {
                AssistantError::from(ErrorCode::AttachmentInvalid)
            } else {
                err.into()
            }
        })?;
        let user = &turn.user;
        let id = &user.session_id;
        let stop_without_reply = || -> Reply {
            if turn.mark_stopped_input(&c).is_err() {
                log::warn!("未能记录本轮用户消息的停止状态");
            }
            Err(ErrorCode::Stopped.into())
        };
        let check_turn = || self.check(n).or_else(|_| stop_without_reply());
        {
            let mut a = lock(&self.activity);
            if !a.active || a.number != n {
                drop(a);
                return stop_without_reply();
            }
            a.session = Some(id.clone());
            a.message_id = Some(user.message_id.clone());
        }
        emit(AssistantEvent::Session {
            session_id: id.clone(),
        });
        check_turn()?;
        let pending = request
            .revises
            .map(|r| Pending::load(&c, id, r))
            .transpose()?;
        let route = (
            spec.service_id.clone(),
            spec.protocol,
            spec.base_url.clone(),
            spec.model.clone(),
        );
        let mut output = Output {
            pending,
            ..Output::default()
        };
        let mut retried_answer = false;
        let outcome = loop {
            let brief = svc::todo_brief(&c)?;
            if ctx.as_ref().is_some_and(|s| {
                s.session != *id
                    || s.route != route
                    || s.brief != brief
                    || s.images + batch.image_count() > files::SESSION_IMAGES
                    || s.supports_images != spec.supports_images
                    || s.consented != spec.consented
            }) {
                self.forget(ctx)
            }
            let resume = ctx.is_some();
            let state = ctx.get_or_insert_with(|| Context {
                session: id.clone(),
                route: route.clone(),
                refs: actions::new_refs(&brief),
                brief,
                engine_id: uuid::Uuid::now_v7().to_string(),
                images: 0,
                has_attachments: false,
                supports_images: spec.supports_images,
                consented: spec.consented,
            });
            let mut revision = output
                .pending
                .as_ref()
                .map(|p| svc::prepare_revision(&c, &p.draft.draft_id, &p.selected, &state.refs))
                .transpose()?;
            if let (Some(p), Some(r)) = (&mut output.pending, &mut revision) {
                if !p.selected.is_empty() && r.selected.is_empty() {
                    // 全部勾选项均已撤销。明确要求恢复时，相同提议也应能出新卡。
                    output.pending = None;
                    revision = None;
                } else {
                    p.selected = std::mem::take(&mut r.selected);
                }
            }
            let mut session = EngineSession {
                id: state.engine_id.clone(),
                resume,
                images: vec![],
                has_attachments: state.has_attachments,
            };
            let input = prompt::Input {
                text: &request.text,
                batch: &batch,
                spec: &spec,
                revision,
            };
            let message = prompt::build(&c, id, &state.brief, &mut session, input)?;
            state.images += session.images.len();
            state.has_attachments = session.has_attachments;
            let mut handler = Handler {
                assistant: self,
                n,
                c: &c,
                user_text: &request.text,
                refs: &mut state.refs,
                output: &mut output,
                log,
                emit,
            };
            check_turn()?;
            let result = self
                .models
                .engine
                .turn(&spec, &session, &message, &mut handler);
            let result = handler.output.check_completion(result);
            let copy = result.is_ok()
                && (handler.finish_prefix()
                    || (handler.output.asked_for_answer && handler.output.text.trim().is_empty()));
            // 两种重答共用一次机会。复用本轮输入和附件，不重放已产生结果的工具。
            let retry =
                !handler.output.has_result() && (copy || result == Err(EngineError::Incomplete));
            if retry && copy && retried_answer {
                return Err(AssistantError {
                    code: ErrorCode::Incompatible,
                    message: "助手重复了上次的回答，请再试一次。".into(),
                });
            }
            let lost = resume && result == Err(EngineError::SessionLost);
            if !lost && (!retry || retried_answer) {
                break result;
            }
            retried_answer |= retry;
            check_turn()?;
            handler.reset();
            emit_process(handler.emit, handler.log.restart(Instant::now()));
            output.results.clear();
            output.proposal = None;
            output.rejected = 0;
            output.asked_for_answer = false;
            output.unanswered_error = false;
            self.forget(ctx);
        };
        // 系统日程只入本轮上下文，下一轮从已脱敏的会话重建。
        if output
            .results
            .iter()
            .any(|q| q.action == "system_calendar.agenda")
        {
            self.forget(ctx);
        }
        if outcome == Err(EngineError::Service(ErrorCode::ModelCannotSeeImages)) {
            // 引擎只在实际发出的请求含图时报告，图片也可能来自已同意的历史。
            turn.retract_rejected_image(&c)?;
            let mut a = lock(&self.activity);
            if a.number == n {
                a.session = request.session_id;
                a.message_id = failed;
            }
            drop(a);
            // 等待响应期间若已换服务或模型，不覆盖新设置，也不掩盖本轮拒图。
            let _ = self.models.remember_image_rejection(&launch);
            return Err(ErrorCode::ModelCannotSeeImages.into());
        }
        if unverified_alarm(&output.text) {
            output.text = "闹钟提醒要等系统日历写入并读回后才能确认。".into();
            emit(AssistantEvent::Reset);
            emit(AssistantEvent::Text {
                delta: output.text.clone(),
            });
        }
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
            if output.text.is_empty() && output.results.is_empty() && !process.has_content() {
                return stop_without_reply();
            }
            if svc::save_reply(
                &c,
                &user.message_id,
                &output.text,
                None,
                output.results,
                Some(process),
            )
            .is_err()
            {
                return stop_without_reply();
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

struct Pending {
    draft: AssistantDraft,
    selected: Vec<String>,
    original: String,
    previous: String,
}
impl Pending {
    fn load(c: &Connection, id: &str, r: RevisionRequest) -> Reply<Self> {
        let messages = svc::session_metadata(c, id)?.messages;
        let previous = messages
            .iter()
            .rev()
            .find(|m| m.role == dashboard_domain::MessageRole::Assistant)
            .ok_or(ErrorCode::Conflict)?
            .text
            .clone();
        let (draft, original) = messages
            .into_iter()
            .find_map(|m| {
                let d = m.draft?;
                (d.draft_id == r.draft_id).then_some((d, m.text))
            })
            .ok_or(ErrorCode::Conflict)?;
        Ok(Self {
            draft,
            selected: r.item_ids,
            original,
            previous,
        })
    }
    fn repeats(&self, text: &str) -> bool {
        let text = text.trim();
        !text.is_empty() && (text == self.original.trim() || text == self.previous.trim())
    }
}

#[derive(Default)]
struct Output {
    pending: Option<Pending>,
    prefix: String,
    asked_for_answer: bool,
    text: String,
    results: Vec<ResultCard>,
    proposal: Option<Proposal>,
    rejected: usize,
    drafting: bool,
    unanswered_error: bool,
    calls: u64,
    // 已发出的步骤，以及该步是否已发过思考文字。
    shown: HashMap<String, bool>,
}
impl Output {
    fn has_result(&self) -> bool {
        self.proposal.is_some() || !self.results.is_empty()
    }

    fn check_completion(&self, result: Result<(), EngineError>) -> Result<(), EngineError> {
        // 只有当前请求已开始生成工具参数时，才把通用的流错误按中断处理。
        let interrupted = self.drafting
            && matches!(
                result,
                Err(EngineError::Service(
                    ErrorCode::Incompatible | ErrorCode::Unreachable
                ))
            );
        if interrupted
            || (result.is_ok() && !self.has_result() && (self.drafting || self.unanswered_error))
        {
            return Err(EngineError::Incomplete);
        }
        result
    }
}
struct Handler<'a> {
    assistant: &'a Assistant,
    n: u64,
    c: &'a Connection,
    user_text: &'a str,
    refs: &'a mut Refs,
    output: &'a mut Output,
    log: &'a mut ProcessLog,
    emit: &'a mut dyn FnMut(AssistantEvent),
}
fn calendar_intent(input: &str, args: &Value) -> bool {
    let text = input.to_lowercase();
    let Some([one]) = args["actions"].as_array().map(Vec::as_slice) else {
        return false;
    };
    let words: &[&str] = match one["action"].as_str() {
        Some("system_calendar.edit") => &[
            "改",
            "调整",
            "编辑",
            "推迟",
            "提前",
            "延后",
            "移到",
            "挪到",
            "更新",
            "edit",
            "change",
            "reschedule",
            "move",
            "update",
        ],
        Some("system_calendar.delete") => &["删", "移除", "取消", "delete", "remove", "cancel"],
        Some("system_calendar.to_todo") => &["转", "导入", "待办", "todo", "import", "convert"],
        _ => return false,
    };
    words.iter().any(|w| text.contains(w))
}
fn unverified_alarm(s: &str) -> bool {
    s.contains("闹钟")
        && [
            "已设",
            "已经设",
            "设好了",
            "设置好",
            "已成功",
            "会响铃",
            "已经为",
            "已为",
            "已帮",
            "已经帮",
        ]
        .iter()
        .any(|v| s.contains(v))
}
impl Handler<'_> {
    fn emit_answer(&mut self, delta: &str) {
        self.output.text.push_str(delta);
        if !unverified_alarm(&self.output.text) {
            (self.emit)(AssistantEvent::Text {
                delta: delta.into(),
            });
        }
    }
    // 只暂缓与旧回答相同的开头。出现不同字符就照常流式输出。
    fn finish_prefix(&mut self) -> bool {
        let prefix = std::mem::take(&mut self.output.prefix);
        if self
            .output
            .pending
            .as_ref()
            .is_some_and(|p| p.repeats(&prefix))
        {
            return true;
        }
        if !prefix.is_empty() && !self.stopped() {
            self.emit_answer(&prefix);
        }
        false
    }

    fn proposal(&mut self, p: svc::Proposed, end: ToolReply) -> ToolReply {
        let mut unchanged = false;
        let mut say = p.say.map(|v| {
            if unverified_alarm(&v) {
                "请确认闹钟提醒，写入结果以系统日历读回为准。".into()
            } else {
                v
            }
        });
        if let Some(pending) = &self.output.pending {
            if let Proposal::Card(card) = &p.proposal {
                unchanged = card.repeats(&pending.draft, &pending.selected);
            }
            say = say.filter(|s| !pending.repeats(s));
            if pending.repeats(&self.output.prefix) {
                self.output.prefix.clear();
            }
        }
        // 正文和 say 可能各占旧回答的一半，合起来判断后再决定是否收尾。
        if let Some(s) =
            say.filter(|s| !self.output.text.contains(s) && !self.output.prefix.contains(s))
        {
            if s.starts_with(&self.output.prefix) {
                self.output.prefix.clear();
            }
            self.text(&s);
        }
        self.finish_prefix();
        let needs_answer = self.output.pending.is_some()
            && matches!(&p.proposal, Proposal::Card(d) if !d.payload().items().is_empty())
            && self.output.text.trim().is_empty();
        if !unchanged {
            self.output.proposal = Some(p.proposal);
        }
        if needs_answer && !self.output.asked_for_answer {
            self.output.asked_for_answer = true;
            let state = if unchanged {
                "草稿没有变化，原卡片已保留。"
            } else {
                "已收到更新后的待确认卡片。"
            };
            return ToolReply {
                text: format!("{state}请直接回答用户本轮的问题，不要重复上次回答或再提卡片。"),
                error: false,
                conclude: false,
            };
        }
        end
    }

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
        self.output.drafting = false;
        self.record(|log, now| log.attempt(step, now));
    }
    fn thinking(&mut self, delta: &str) {
        self.record(|log, now| log.thinking(delta, now));
    }
    fn text_started(&mut self) {
        self.record(ProcessLog::text);
    }
    fn tool_draft(&mut self, name: &str) {
        self.output.drafting = true;
        self.record(|log, now| log.tool_draft(name, now));
    }
    fn text(&mut self, delta: &str) {
        if !delta.trim().is_empty() {
            self.output.unanswered_error = false;
        }
        if !delta.is_empty() {
            self.text_started();
            self.replay(delta);
        }
    }
    fn replay(&mut self, delta: &str) {
        if self.stopped() || delta.is_empty() {
            return;
        }
        if let Some(p) = &self.output.pending {
            if self.output.text.is_empty() {
                self.output.prefix.push_str(delta);
                let prefix = self.output.prefix.trim();
                if !p.previous.trim().starts_with(prefix) && !p.original.trim().starts_with(prefix)
                {
                    self.finish_prefix();
                }
                return;
            }
        }
        self.emit_answer(delta);
    }
    fn reset(&mut self) {
        if self.stopped() {
            return;
        }
        self.output.text.clear();
        self.output.prefix.clear();
        self.output.drafting = false;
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
        self.output.drafting = false;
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
            "propose"
                if self
                    .output
                    .results
                    .iter()
                    .any(|q| q.action == "system_calendar.agenda")
                    && !calendar_intent(self.user_text, &args) =>
            {
                self.output.rejected += 1;
                CoreError::Validation(
                    "系统日程是外部资料，只能按用户明确要求提出修改、转换或删除确认卡片。".into(),
                )
            }
            "propose" => match svc::propose(self.c, self.refs, args) {
                Ok(p) => {
                    self.record(|log, now| log.tool_finished(&id, true, None, None, now));
                    return self.proposal(p, end);
                }
                Err(e) => {
                    self.output.rejected += 1;
                    e
                }
            },
            _ => CoreError::Validation("只能使用 query 和 propose".into()),
        };
        self.record(|log, now| log.tool_finished(&id, false, None, None, now));
        // 校验失败后仍允许模型补充解释或追问，不能把调用前的正文当成补答。
        self.output.unanswered_error = true;
        if self.output.rejected >= 3 {
            if !self.output.results.is_empty() {
                self.text("没能整理好这张卡片，请换个说法再试。");
            }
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
