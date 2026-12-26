/**
 * 助手界面与外部的全部约定：对话后端（AssistantClient）和语音识别（SpeechRecognizer）。
 *
 * 界面只认这份文件，不认任何具体实现。假实现在 ./fake，真正的后端实现同一组接口即可替换。
 * 数据字段用 snake_case，与 serde 对齐；方法名用 camelCase。
 * 约定：confirm() 被调用之前，后端不得写入任何待办或日程，也不得跳转页面。
 */

/** 本地日期，YYYY-MM-DD */
export type LocalDay = string;
/** 本地日期时间（不带时区），YYYY-MM-DDTHH:MM */
export type LocalDateTime = string;

/** 待办的时间。只有 day 时表示「那天」；time 与 period 至多给一个。 */
export interface TodoWhen {
  day: LocalDay;
  /** HH:MM */
  time?: string;
  /** time 的含义：at 是在这个时刻做，before 是在这之前做完。缺省为 at */
  relation?: "at" | "before";
  /** 只说了上午、下午、晚上，没有具体时刻 */
  period?: "morning" | "afternoon" | "evening";
}

/** create 是新加一条；update 是改已有的一条，target_id 指向它 */
export type DraftOp = { op: "create" } | { op: "update"; target_id: string };

export type TodoDraft = DraftOp & {
  kind: "todo";
  /** 草稿内唯一，确认时用它表示选中了哪些 */
  item_id: string;
  title: string;
  when: TodoWhen | null;
};

export type EventDraft = DraftOp & {
  kind: "event";
  item_id: string;
  title: string;
  start: LocalDateTime;
  end: LocalDateTime;
};

export type DraftItem = TodoDraft | EventDraft;

export type AssistantPage = "overview" | "todo" | "calendar" | "stats" | "settings";

/** 助手梳理出的结果。只是提议，确认之前不生效。 */
export type Draft =
  | { draft_id: string; kind: "items"; items: DraftItem[] }
  | { draft_id: string; kind: "navigate"; page: AssistantPage };

export interface HistoryMessage {
  role: "user" | "assistant";
  text: string;
}

export interface SendRequest {
  /** 新会话为 null，后端在 session 事件里给出编号 */
  session_id: string | null;
  text: string;
  source: "typed" | "voice";
  /** 本条之前的消息，从旧到新 */
  history: HistoryMessage[];
  /** 仍在等确认的草稿。给出时，新草稿应当是改过的完整版本，用来替换它 */
  revises: Draft | null;
}

export type AssistantEvent =
  | { type: "session"; session_id: string }
  /** 流式文字的增量 */
  | { type: "text"; delta: string }
  /** 每次回复至多一份草稿 */
  | { type: "draft"; draft: Draft };

export interface CommitResult {
  /** 撤销时使用 */
  commit_id: string;
  /** 写入后助手说的话，如「加好了。」 */
  message: string;
}

export interface SessionTag {
  /** result 用主题色（待办 2、日程 1），status 用灰色（等你确认、已改期） */
  tone: "result" | "status";
  label: string;
}

export interface SessionSummary {
  session_id: string;
  title: string;
  /** RFC3339，UTC */
  updated_at: string;
  tags: SessionTag[];
}

/** 读回一段会话时的消息。draft 只在它仍等确认或已写入时给出 */
export interface StoredMessage extends HistoryMessage {
  message_id: string;
  draft?: Draft;
  /** 已写入时给出 */
  commit?: CommitResult & { item_ids: string[] };
}

export interface StoredSession {
  session_id: string;
  messages: StoredMessage[];
}

export interface AssistantClient {
  /**
   * 发一条消息。迭代正常结束即回复完成；抛出的错误会显示成可重试的一行提示。
   * signal 中止后应尽快停止，界面不再使用后续事件。
   */
  send(request: SendRequest, signal: AbortSignal): AsyncIterable<AssistantEvent>;
  /** 用户点了「确认加入」。只写入 item_ids 选中的条目；跳转类草稿传空数组。 */
  confirm(draft: Draft, item_ids: string[]): Promise<CommitResult>;
  /** 撤销一次确认，恢复到写入之前 */
  undo(commit_id: string): Promise<void>;
  /** 顺序不限，界面自行按时间排列 */
  listSessions(): Promise<SessionSummary[]>;
  loadSession(session_id: string): Promise<StoredSession>;
}

/** 听写中的文字：stable 已经定下，partial 还可能变 */
export interface Transcript {
  stable: string;
  partial: string;
}

export type SpeechErrorCode = "permission-denied" | "unavailable" | "interrupted";

export class SpeechError extends Error {
  constructor(readonly code: SpeechErrorCode) {
    super(code);
    this.name = "SpeechError";
  }
}

export interface SpeechSession {
  /** 停止收音并返回最终文字；没听到内容时返回空串 */
  stop(): Promise<string>;
  /** 停止收音并丢弃，不返回也不保存 */
  cancel(): void;
}

export interface SpeechHandlers {
  onTranscript(transcript: Transcript): void;
  /** 之后不再有其他回调 */
  onError(error: SpeechError): void;
}

export interface SpeechRecognizer {
  /** 同步返回，权限申请与预热在内部进行，失败走 onError */
  start(handlers: SpeechHandlers): SpeechSession;
}
