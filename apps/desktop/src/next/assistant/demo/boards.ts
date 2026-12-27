import type { SpeechRecognizer, Transcript } from "../client";
import { createAssistantController } from "../controller";
import { createFakeClient } from "../fake/fakeClient";

/** 停在某块画板的状态，用来与 docs/design 里的渲染图逐张对照 */
export const BOARDS = {
  GlassHome: "收起",
  GlassAgentVoice: "长按小球",
  GlassAgentOpen: "点开",
  GlassAgentConfirm: "等你确认",
  GlassAgentVoiceInline: "对话里听写",
  GlassAgentVoiceSwipe: "上滑（未选方向）",
  "swipe-cancel": "上滑取消高亮",
  "swipe-edit": "上滑编辑高亮",
  GlassAgentVoiceSent: "发送后在想",
  GlassAgentHistory: "以前的会话",
} as const;
export type Board = keyof typeof BOARDS;

/** 渲染图拍下的时刻 */
export const BOARD_NOW = new Date(2026, 11, 26, 19, 24);

const FIRST = "明天下午三点跟导师开会，开会前把开题报告改完，另外周五上午去体检";
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

export async function openBoard(board: Board) {
  let frozen = false;
  const client = createFakeClient({
    now: () => BOARD_NOW,
    delay: () => (frozen ? new Promise(() => {}) : Promise.resolve()),
  });
  let transcript: Transcript = { stable: "", partial: "" };
  const speech: SpeechRecognizer = {
    start(handlers) {
      setTimeout(() => handlers.onTranscript(transcript));
      return { stop: async () => transcript.stable + transcript.partial, cancel() {} };
    },
  };
  const controller = createAssistantController({ client, speech, onNavigate() {} });
  const talk = async () => {
    controller.suggest(FIRST);
    await settle();
  };
  const card = () => {
    const { messages } = controller.getState();
    return messages[messages.length - 1].id;
  };

  switch (board) {
    case "GlassHome":
      break;
    case "GlassAgentOpen":
      controller.open();
      break;
    case "GlassAgentVoice":
      transcript = { stable: "明天下午三点跟导师开会，", partial: "开会前把开题报告" };
      controller.startVoice("orb");
      break;
    case "GlassAgentConfirm":
      await talk();
      controller.setComposer("体检改到周六上午");
      break;
    case "GlassAgentHistory":
      await talk();
      await controller.toggleHistory();
      break;
    case "GlassAgentVoiceSent":
      await talk();
      await controller.confirm(card());
      frozen = true;
      controller.suggest("把体检改到周六上午，顺便提醒我带上体检单");
      break;
    default:
      await talk();
      await controller.confirm(card());
      transcript =
        board === "GlassAgentVoiceInline"
          ? { stable: "把体检改到周六上午，", partial: "顺便提醒我带" }
          : { stable: "把体检改到周六上午，顺便提醒我带上体检单", partial: "" };
      controller.startVoice("composer");
      // 画板画的是已经鼓起、还没有高亮的一刻，正好是判定线以内的最高处
      if (board === "GlassAgentVoiceSwipe") controller.dragVoice(0, -39.9);
      if (board === "swipe-cancel") controller.dragVoice(-60, -90);
      if (board === "swipe-edit") controller.dragVoice(60, -90);
  }
  return { client, controller };
}
