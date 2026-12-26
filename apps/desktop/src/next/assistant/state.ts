import type {
  CommitResult,
  Draft,
  SessionSummary,
  Transcript,
} from "./client";
import type { Release } from "./gesture";

/** 草稿卡片所处的阶段。只有 committed 表示已经写入。 */
export type DraftPhase = "pending" | "committing" | "committed" | "undoing";
export interface DraftState {
  draft: Draft;
  /** 用户取消勾选的条目 */
  excluded: string[];
  phase: DraftPhase;
  commit?: CommitResult;
  /** 确认后消息文字会换成「加好了。」，撤销时用它还原 */
  proposal_text?: string;
  /** 上一次确认或撤销没成功 */
  failed?: boolean;
}

export type Message =
  | { id: string; role: "user"; text: string }
  | AssistantMessage;

export interface AssistantMessage {
  id: string;
  role: "assistant";
  text: string;
  /** thinking 还没有任何内容；streaming 正在出字 */
  status: "thinking" | "streaming" | "done" | "error";
  draft?: DraftState;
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

export type Surface = "closed" | "chat" | "history";
export interface AssistantState {
  surface: Surface;
  composer: string;
  session_id: string | null;
  messages: Message[];
  voice: VoiceState | null;
  /** null 表示正在加载 */
  sessions: SessionSummary[] | null;
  /** 输入框上方的一行提示，如没有麦克风权限 */
  notice: string | null;
  /** 请输入框获得一次焦点（再改改、语音转编辑），聚焦后由输入框清掉 */
  focus: boolean;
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
};
