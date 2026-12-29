/**
 * 助手界面与外部的全部约定：对话后端（AssistantClient）和语音识别（SpeechRecognizer）。
 *
 * 界面只认这份文件。真实实现在 ./tauri，示例实现在 ./fake。
 * 字段与后端一致（snake_case），文字由后端写好，界面照着画，不为某个功能单独写卡片。
 * 约定：confirm() 被调用之前，后端不得写入任何内容。
 */
import type { Schedule } from "../api/types";
import type { Process, ProcessEvent } from "./process";

/** 应用内地址，见 next/links */
export type AppUrl = string;

export interface CardField {
  key: string;
  label: string;
  /** schedule 的 value 是 Schedule，color 的 value 和 before 是 #RRGGBB，tag 的是 CardTag 或 null，其余只看 text */
  type: "text" | "schedule" | "day" | "choice" | "color" | "tag";
  value: unknown;
  text: string;
  before: unknown;
  /** 有值就显示「改前 → 改后」 */
  before_text: string | null;
}

/** 待办的标签。is_new 是现在还没有、确认后才创建的 */
export interface CardTag {
  id: string | null;
  name: string;
  color: string;
  is_new: boolean;
}

/** 一个要写入的对象。 */
export interface CardItem {
  /** 卡片内唯一，确认时用它表示选中了哪些 */
  item_id: string;
  /** 如 todo.create */
  action: string;
  /** 待办、特殊日、设置…… */
  object: string;
  /** 新建、修改、完成…… */
  verb: string;
  title: string;
  target_id: string | null;
  fields: CardField[];
  /** 标题旁的小标签，如「生日」 */
  tag?: string | null;
  /** 「打开面板」「打开设置」去哪里 */
  url?: AppUrl | null;
}

/** 要用户确认才写入的卡片。template 是后端建议的样子，数据完全一样 */
export interface ItemsDraft {
  draft_id: string;
  kind: "items";
  template: "list" | "single";
  /** 从以前的会话读回来时用：committed 又没有 commit，是撤销时一条都没能还原 */
  status?: "pending" | "superseded" | "committed";
  items: CardItem[];
  /** 撤销时没能还原的条目，不能再勾选 */
  settled_item_ids: string[];
}
/** 跳转卡：点了就跳，不确认 */
export interface LinkDraft {
  draft_id: string;
  kind: "link";
  url: AppUrl;
  /** 去的是什么，如「改完开题报告」「统计 · 本月」 */
  label: string;
  detail?: string | null;
}
/** 代办不了：说明原因，带用户去自己做 */
export interface BlockedDraft {
  draft_id: string;
  kind: "blocked";
  title?: string | null;
  reason: string;
  url: AppUrl;
  label: string;
}
export type Draft = ItemsDraft | LinkDraft | BlockedDraft;

/** 结果卡，只看不确认。 */
export interface ResultCard {
  result_id: string;
  action: string;
  title: string;
  /** 统计类的大数字，如 12 和「件已完成」 */
  headline?: { value: string; unit: string } | null;
  rows: { title: string; text: string | null; url: AppUrl | null }[];
  /** 没列出的条数 */
  more: number;
  /** 「去看看」 */
  url: AppUrl | null;
}

/** 随消息一起发的图片或文本文件。内容不在这里，图片用 readAttachment 取 */
export interface Attachment {
  attachment_id: string;
  kind: "image" | "text";
  /** 文件名；拍的照片没有名字时由后端起，如「图片 1」 */
  name: string;
  mime: string;
  size_bytes: number;
  width?: number | null;
  height?: number | null;
  /** 重开旧会话时文件已经不在了 */
  missing?: boolean;
}

export interface RecentPhoto {
  photo_id: string;
  /** 小图，data:image/jpeg;base64,…，长边约 256 像素 */
  thumbnail: string;
  width: number;
  height: number;
}

export interface RecentPhotos {
  access: "granted" | "denied";
  photos: RecentPhoto[];
}

/** 当前模型能不能看图。unknown 是服务没说、也没检查过 */
export interface AttachmentCapability {
  images: "yes" | "no" | "unknown";
  /** 界面上写的服务名和模型名 */
  service: string;
  model: string;
  /** 用户已经同意把图片和文件发给这个服务 */
  consented: boolean;
  /** 一条消息最多带几张图、几个文件 */
  max_images: number;
  max_files: number;
}

export interface SendRequest {
  /** 新会话为 null，后端在 session 事件里给出编号 */
  session_id: string | null;
  text: string;
  source: "typed" | "voice";
  /** 仍在等确认的卡片，item_ids 只含还勾选着的。给出时，新草稿应当是改过的完整版本 */
  revises: { draft_id: string; item_ids: string[] } | null;
  /** 附件编号，按显示顺序。不带时和以前完全一样 */
  attachments?: string[];
}

export type AssistantEvent =
  | { type: "session"; session_id: string }
  /** 流式文字的增量 */
  | { type: "text"; delta: string }
  /** 引擎重试了，这一轮已显示的文字作废 */
  | { type: "reset" }
  /** 一次回复里可能有多张 */
  | { type: "result"; result: ResultCard }
  /** 每次回复至多一张 */
  | { type: "draft"; draft: Draft }
  /** 用户明说要打开，回复结束后直接跳 */
  | { type: "navigate"; url: AppUrl; label: string }
  /** 思考和工具的进展。整轮结束前给一份完整的过程 */
  | ProcessEvent;

/** 后端抛出的错误，message 可以直接显示。 */
export interface AssistantError {
  code: string;
  message: string;
}

export interface CommitResult {
  /** 撤销时使用 */
  commit_id: string;
  item_ids: string[];
  /** 写入后助手说的话，如「加好了。」 */
  message: string;
}

/** 撤销时没能还原的条目，比如之后又被用户改过 */
export interface UndoResult {
  kept: { item_id: string; title: string; reason: string }[];
}

/** result 是做成了什么（绿色），status 是其他状态（灰色） */
export interface SessionTag {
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

export interface StoredMessage {
  message_id: string;
  role: "user" | "assistant";
  text: string;
  results: ResultCard[];
  /** 只在它仍等确认或已写入时给出 */
  draft?: Draft;
  /** 已写入时给出 */
  commit?: CommitResult;
  /** 助手这一轮做了什么。0.0.3.1 之前的回复没有 */
  process?: Process | null;
  /** 用户这条消息带的图片和文件 */
  attachments?: Attachment[];
}

export interface StoredSession {
  session_id: string;
  messages: StoredMessage[];
}

export interface Recipient {
  service: string;
  todos: boolean;
}

export interface AssistantClient {
  /** 你说的话会发给谁、带不带近期待办，写在空对话里。示例后端什么也不发，没有这个方法 */
  recipient?(): Promise<Recipient>;
  /** 点开小球时调用，后端可以提前启动。失败不必报 */
  warm?(): void;
  /**
   * 发一条消息。迭代正常结束即回复完成；抛出的错误会显示成一行提示，见 AssistantError。
   * signal 中止后应尽快停止，界面不再使用后续事件。
   */
  send(request: SendRequest, signal: AbortSignal): AsyncIterable<AssistantEvent>;
  /** 用户点了「确认」。只写入 item_ids 选中的条目，后端只认 draft_id 对应的那份内容 */
  confirm(draft_id: string, item_ids: string[]): Promise<CommitResult>;
  /** 撤销一次确认，恢复到写入之前 */
  undo(commit_id: string): Promise<UndoResult>;
  /** 顺序不限，界面自行按时间排列 */
  listSessions(): Promise<SessionSummary[]>;
  loadSession(session_id: string): Promise<StoredSession>;
  /**
   * 附件。后端没有这组方法时，加号菜单里不出现拍照、相册和文件。
   * 出错时抛 AssistantError，code 见下，message 可以直接显示：
   * attachment_invalid（坏文件或类型不对）、attachment_too_large、attachment_too_many、
   * attachments_need_consent（发送时还没同意）、model_cannot_see_images（发送时模型看不了图或没检查过）。
   */
  attachments?: {
    capability(): Promise<AttachmentCapability>;
    /** 发一张很小的纯色图问颜色，看模型能不能看图。界面不直接调用：没测过的模型在发送带图的消息时由后端自动检查 */
    probe(): Promise<{ images: "yes" | "no" }>;
    /** 记下用户同意把图片和文件发给当前服务 */
    consent(): Promise<void>;
    /** bytes 必须是界面已经缩小并重画过的 JPEG：长边不超过 2048 像素、不超过 768 KB、不带拍摄信息 */
    addImage(bytes: Uint8Array, name: string): Promise<Attachment>;
    /** 文本类文件（txt、md、csv、json、ics），text 是界面解码后的文字 */
    addText(text: string, name: string): Promise<Attachment>;
    /** 选了又不要的。已经随消息发出的不能删 */
    remove(attachment_id: string): Promise<void>;
    /** 图片内容，用来显示缩略图 */
    read(attachment_id: string): Promise<Uint8Array>;
    /**
     * 菜单里「最近的照片」那一行，按拍摄时间从新到旧。没有这个方法时不显示那一行。
     * 第一次调用会让系统问用户要不要允许访问照片；用户不允许时 access 是 denied、photos 为空，之后不再问。
     */
    recentPhotos?(limit: number): Promise<RecentPhotos>;
    /** 取一张最近的照片，已经摆正方向、缩到长边 2048 像素以内的 JPEG；界面再走一遍 addImage 前的处理 */
    readPhoto?(photo_id: string): Promise<Uint8Array>;
  };
}

/** 条目的时间安排；不是待办，或没有时间时为 null */
export function scheduleOf(item: CardItem): Schedule | null {
  const field = item.fields.find((f) => f.type === "schedule");
  return (field?.value as Schedule | null | undefined) ?? null;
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
