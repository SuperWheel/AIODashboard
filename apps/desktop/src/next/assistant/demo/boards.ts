import type { SpeechRecognizer, Transcript } from "../client";
import { createAssistantController } from "../controller";
import { dueAt } from "../../model/schedule";
import { createFakeClient } from "../fake/fakeClient";
import { fakeTodo, memoryStore, type FakeTodo } from "../fake/store";
import { DAILY, EVERYTHING } from "./markdown";
import { STREAM_QUESTION, playStream } from "./stream";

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
  GlassAgentCardList: "清单卡",
  GlassAgentCardItem: "单项卡 · 新建",
  GlassAgentCardEdit: "单项卡 · 修改",
  "card-event": "单项卡 · 新建日程",
  "card-kind": "单项卡 · 换类型",
  "card-remind": "单项卡 · 改提醒",
  GlassAgentCardJump: "跳转卡",
  GlassAgentCardResult: "结果卡",
  GlassAgentCardBlocked: "代办不了卡",
  kept: "撤销时有没还原的",
  "offline": "没连上",
  markdown: "Markdown 回复",
  "markdown-all": "Markdown 各种写法",
  "markdown-stream": "Markdown 逐字出现",
  GlassStreamThink: "过程 · 思考中",
  GlassStreamTool: "过程 · 查询中",
  GlassStreamAnswer: "过程 · 出字中",
  GlassStreamDone: "过程 · 完成",
  GlassStreamStopped: "过程 · 停下",
  "stream-live": "过程 · 从头放一遍",
} as const;
export type Board = keyof typeof BOARDS;

/** 渲染图拍下的时刻 */
export const BOARD_NOW = new Date(2026, 11, 26, 19, 24);

const FIRST = "明天下午三点跟导师开会，开会前把开题报告改完，另外周五上午去体检";
/** 五种卡片：依次说这几句 */
const SAID: Partial<Record<Board, string[]>> = {
  GlassAgentCardList: ["明天下午三点跟导师开会，体检改到周六上午，再记一下妈妈 31 号生日"],
  GlassAgentCardItem: ["妈妈 12 月 31 号生日，提前一天提醒我"],
  GlassAgentCardEdit: ["以后每周从周日开始，主题色换成湖蓝"],
  "card-event": ["明天下午三点到四点开评审会"],
  "card-kind": ["把开题报告改成日程"],
  "card-remind": ["开题报告提前 15 分钟和 1 天提醒我"],
  GlassAgentCardJump: ["打开本月的统计", "带我去看开题报告那条", "我想自己填一个倒数日"],
  GlassAgentCardResult: ["这周我完成了多少", "找一下跟体检有关的"],
  GlassAgentCardBlocked: ["帮我把模型密钥换成新的"],
  offline: ["断网了吗"],
};
const TODOS: FakeTodo[] = [
  fakeTodo("report", "改完开题报告", dueAt("2026-12-27", "15:00"), [0]),
  fakeTodo("exam", "去体检", dueAt("2027-01-01")),
  fakeTodo("exam-report", "取体检报告", dueAt("2027-01-05")),
];
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

export async function openBoard(board: Board) {
  let frozen = false;
  const said = SAID[board];
  const store = memoryStore(said || board === "kept" ? TODOS : []);
  const client = createFakeClient({
    now: () => BOARD_NOW,
    store,
    delay: () => (frozen ? new Promise(() => {}) : Promise.resolve()),
  });
  let transcript: Transcript = { stable: "", partial: "" };
  const speech: SpeechRecognizer = {
    start(handlers) {
      setTimeout(() => handlers.onTranscript(transcript));
      return { stop: async () => transcript.stable + transcript.partial, cancel() {} };
    },
  };
  if (board.startsWith("markdown")) {
    client.send = async function* () {
      yield { type: "session", session_id: "markdown" };
      if (board !== "markdown-stream") {
        yield { type: "text", delta: board === "markdown" ? DAILY : EVERYTHING };
        return;
      }
      for (const delta of EVERYTHING) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        yield { type: "text", delta };
      }
    };
  }
  if (/stream-live|GlassStream/.test(board)) client.send = (_, signal) => playStream(board, signal);
  const controller = createAssistantController({ client, speech, onOpen: () => true });
  const talk = async () => {
    controller.suggest(FIRST);
    await settle();
  };
  const card = () => {
    const { messages } = controller.getState();
    return messages[messages.length - 1].id;
  };

  if (said) {
    controller.open();
    for (const text of said) {
      controller.suggest(text);
      await settle();
      controller.open();
    }
    return { client, controller };
  }

  switch (board) {
    case "markdown":
    case "markdown-all":
    case "markdown-stream":
      controller.open();
      controller.suggest("**今天**有什么待办");
      await settle();
      break;
    case "kept": {
      controller.suggest("去体检改到周六上午，买牛奶，买面包");
      await settle();
      const id = card();
      await controller.confirm(id);
      // 确认之后又在别处改了这一条
      const draft = controller.getState().messages.flatMap((m) => (m.role === "assistant" && m.draft?.draft.kind === "items" ? m.draft.draft.items : []));
      await store.write({ ...draft[0], title: "体检", fields: [] });
      await controller.undo(id);
      break;
    }
    case "GlassStreamThink":
    case "GlassStreamTool":
    case "GlassStreamAnswer":
    case "GlassStreamDone":
    case "GlassStreamStopped":
    case "stream-live":
      controller.open();
      controller.suggest(STREAM_QUESTION);
      await settle();
      if (board === "GlassStreamStopped") controller.stop();
      break;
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
