import type {
  Attachment,
  AttachmentCapability,
  CommitResult,
  Draft,
  RecentPhoto,
  Recipient,
  ResultCard,
  SessionSummary,
  Transcript,
  UndoResult,
} from "./client";
import type { Release } from "./gesture";
import type { ProcessState } from "./process";

/** 要确认的卡片所处的阶段。只有 committed 表示已经写入；跳转卡和代办不了卡一直是 pending。 */
export type DraftPhase = "pending" | "committing" | "committed" | "undoing";
export interface DraftState {
  draft: Draft;
  /** 用户取消勾选的条目 */
  excluded: string[];
  phase: DraftPhase;
  commit?: CommitResult;
  /** 确认后消息文字会换成「加好了。」，撤销时用它还原 */
  proposal_text?: string;
  /** 上一次确认或撤销没成功的原因 */
  failed?: string;
  /** 撤销时没能还原的条目 */
  kept?: UndoResult["kept"];
}

export type Message =
  | { id: string; role: "user"; text: string; attachments?: Attachment[] }
  | AssistantMessage;

export interface AssistantMessage {
  id: string;
  role: "assistant";
  text: string;
  /** thinking 还没有任何内容；streaming 正在出字 */
  status: "thinking" | "streaming" | "done" | "error";
  /** 查询结果，一次回复里可能有几张 */
  results: ResultCard[];
  draft?: DraftState;
  /** 已经直接跳过去了，显示成一行「已打开统计」 */
  opened?: { url: string; label: string };
  /** 思考和工具的过程；以前的回复没有 */
  process?: ProcessState;
  /** 没成功的原因，以及能去哪里解决 */
  error?: { text: string; fix?: { label: string; url: string } };
}

/** 最后一条回复还没结束 */
export function isReplying(messages: Message[]): boolean {
  const last = messages[messages.length - 1];
  return last?.role === "assistant" && (last.status === "thinking" || last.status === "streaming");
}

/** orb 是在总览长按小球；composer 是在对话里长按输入框 */
export type VoiceOrigin = "orb" | "composer";
export interface VoiceState {
  origin: VoiceOrigin;
  transcript: Transcript;
  /** 毫秒时间戳，用来算录音时长 */
  started_at: number;
  /** 上滑的距离，向上为负 */
  dy: number;
  release: Release;
  /** 已松手，在等最终文字 */
  finishing: boolean;
}

/** 输入框里还没发出去的附件。photo_id 是从「最近的照片」里选的那一张 */
export type PendingAttachment = { key: string; kind: Attachment["kind"]; name: string; photo_id?: string } & (
  | { status: "processing" }
  | { status: "ready"; attachment: Attachment }
  | { status: "failed"; error: string }
);

/** 正在问用户同不同意把附件发给这个服务。同意后接着做原来的事 */
export interface ConsentAsk {
  service: string;
  then: { type: "send"; source: "typed" | "voice" } | { type: "retry"; id: string };
  busy: boolean;
}

/** 输入框上方的一行提示。有 fix 的后面跟一个按钮，等用户处理，不会自己消失 */
export type Notice = string | { text: string; fix: { label: string; url: string } };

export type Surface = "closed" | "chat" | "history";
export interface AssistantState {
  /** 说的话会发给谁；没读到时不写 */
  recipient?: Recipient;
  surface: Surface;
  composer: string;
  session_id: string | null;
  messages: Message[];
  voice: VoiceState | null;
  /** null 表示正在加载 */
  sessions: SessionSummary[] | null;
  /** 输入框上方的一行提示，如没有麦克风权限 */
  notice: Notice | null;
  /** 请输入框获得一次焦点（再改改、语音转编辑），聚焦后由输入框清掉 */
  focus: boolean;
  /** 加号菜单打开着 */
  menu: boolean;
  attachments: PendingAttachment[];
  /** 服务名、同意过没有、最多带几个；还没读到，或后端没有附件功能时为 null */
  capability: AttachmentCapability | null;
  /** 菜单里「最近的照片」。空的是没有那一行：没有照片、用户不让看，或后端没有这个功能 */
  photos: RecentPhoto[] | "loading";
  asking: ConsentAsk | null;
}

export const INITIAL_STATE: AssistantState = {
  surface: "closed",
  composer: "",
  session_id: null,
  messages: [],
  voice: null,
  sessions: null,
  notice: null,
  focus: false,
  menu: false,
  attachments: [],
  capability: null,
  photos: [],
  asking: null,
};
