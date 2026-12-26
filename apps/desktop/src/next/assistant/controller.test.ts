import { describe, expect, it, vi } from "vitest";
import {
  SpeechError,
  type AssistantClient,
  type AssistantEvent,
  type Draft,
  type SendRequest,
  type SpeechHandlers,
} from "./client";
import { createAssistantController } from "./controller";
import type { AssistantMessage } from "./state";

const DRAFT: Draft = {
  draft_id: "d1",
  kind: "items",
  items: [
    { op: "create", kind: "todo", item_id: "a", title: "改完开题报告", when: null },
    { op: "create", kind: "todo", item_id: "b", title: "去体检", when: null },
  ],
};

/** 每次 send 由测试手动推进，用来卡在「正在想」「正在出字」这些中间状态 */
function setup() {
  const requests: SendRequest[] = [];
  const replies: { push(e: AssistantEvent): void; end(): void; fail(): void }[] = [];
  const client: AssistantClient = {
    async *send(request) {
      requests.push(request);
      const queue: (AssistantEvent | "end" | "fail")[] = [];
      let wake = () => {};
      const add = (e: AssistantEvent | "end" | "fail") => {
        queue.push(e);
        wake();
      };
      replies.push({ push: add, end: () => add("end"), fail: () => add("fail") });
      for (;;) {
        while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
        const e = queue.shift()!;
        if (e === "end") return;
        if (e === "fail") throw new Error("offline");
        yield e;
      }
    },
    confirm: vi.fn(async () => ({ commit_id: "c1", message: "加好了。" })),
    undo: vi.fn(async () => {}),
    listSessions: vi.fn(async () => []),
    loadSession: vi.fn(async (session_id: string) => ({ session_id, messages: [] })),
  };
  let handlers!: SpeechHandlers;
  const session = { stop: vi.fn(async () => "把体检改到周六"), cancel: vi.fn() };
  const speech = {
    start: vi.fn((h: SpeechHandlers) => {
      handlers = h;
      return session;
    }),
  };
  const onNavigate = vi.fn();
  const onDataChanged = vi.fn();
  const c = createAssistantController({ client, speech, onNavigate, onDataChanged });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const lastReply = () => {
    const { messages } = c.getState();
    return messages[messages.length - 1] as AssistantMessage;
  };
  return { c, client, requests, replies, speech, session, onNavigate, onDataChanged, tick, lastReply, handlers: () => handlers };
}

/** 走到「等你确认」 */
async function withDraft() {
  const t = setup();
  t.c.open();
  t.c.setComposer("开题报告和体检");
  t.c.submit();
  await t.tick();
  t.replies[0].push({ type: "session", session_id: "s1" });
  t.replies[0].push({ type: "text", delta: "帮你梳理好了。" });
  t.replies[0].push({ type: "draft", draft: DRAFT });
  t.replies[0].end();
  await t.tick();
  return { ...t, id: t.lastReply().id };
}

describe("对话", () => {
  it("想、出字、出草稿依次出现，确认之前不写入", async () => {
    const t = setup();
    t.c.setComposer("  整理一下 ");
    t.c.submit();
    expect(t.c.getState()).toMatchObject({ surface: "chat", composer: "" });
    expect(t.lastReply().status).toBe("thinking");
    await t.tick();
    t.replies[0].push({ type: "text", delta: "好" });
    await t.tick();
    expect(t.lastReply()).toMatchObject({ status: "streaming", text: "好" });
    t.replies[0].push({ type: "draft", draft: DRAFT });
    t.replies[0].end();
    await t.tick();
    expect(t.lastReply()).toMatchObject({ status: "done", draft: { phase: "pending" } });
    expect(t.client.confirm).not.toHaveBeenCalled();
  });

  it("空白内容不发送", () => {
    const t = setup();
    t.c.setComposer("  ");
    t.c.submit();
    expect(t.c.getState().messages).toEqual([]);
  });

  it("失败后可以重试，用户的消息不重复", async () => {
    const t = setup();
    t.c.suggest("你好");
    await t.tick();
    t.replies[0].fail();
    await t.tick();
    expect(t.lastReply().status).toBe("error");
    t.c.retry(t.lastReply().id);
    await t.tick();
    expect(t.requests[1]).toMatchObject({ text: "你好", history: [] });
    expect(t.c.getState().messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("回复中途又发一条：旧回复停下，之后的内容不再进来", async () => {
    const t = setup();
    t.c.suggest("第一条");
    await t.tick();
    t.c.suggest("第二条");
    await t.tick();
    t.replies[0].push({ type: "text", delta: "迟到的" });
    await t.tick();
    expect(t.c.getState().messages.map((m) => m.text)).toEqual(["第一条", "第二条", ""]);
  });

  it("收起不打断回复", async () => {
    const t = setup();
    t.c.suggest("你好");
    await t.tick();
    t.c.close();
    t.replies[0].push({ type: "text", delta: "在" });
    t.replies[0].end();
    await t.tick();
    expect(t.lastReply()).toMatchObject({ status: "done", text: "在" });
  });
});

describe("确认卡片", () => {
  it("只写入勾选的，写入后可以撤销回等确认", async () => {
    const t = await withDraft();
    t.c.toggleItem(t.id, "b");
    await t.c.confirm(t.id);
    expect(t.client.confirm).toHaveBeenCalledWith(DRAFT, ["a"]);
    expect(t.lastReply()).toMatchObject({ text: "加好了。", draft: { phase: "committed" } });
    expect(t.onDataChanged).toHaveBeenCalledTimes(1);
    await t.c.undo(t.id);
    expect(t.onDataChanged).toHaveBeenCalledTimes(2);
    expect(t.client.undo).toHaveBeenCalledWith("c1");
    expect(t.lastReply()).toMatchObject({ text: "帮你梳理好了。", draft: { phase: "pending" } });
  });

  it("一条都没勾时不提交；连点两次只提交一次", async () => {
    const t = await withDraft();
    t.c.toggleItem(t.id, "a");
    t.c.toggleItem(t.id, "b");
    await t.c.confirm(t.id);
    expect(t.client.confirm).not.toHaveBeenCalled();
    t.c.toggleItem(t.id, "a");
    await Promise.all([t.c.confirm(t.id), t.c.confirm(t.id)]);
    expect(t.client.confirm).toHaveBeenCalledTimes(1);
  });

  it("写入失败时卡片还在，可以再点", async () => {
    const t = await withDraft();
    vi.mocked(t.client.confirm).mockRejectedValueOnce(new Error("offline"));
    await t.c.confirm(t.id);
    expect(t.lastReply().draft).toMatchObject({ phase: "pending", failed: true });
  });

  it("再改：带上没被去掉的条目，新草稿替换旧卡片，期间旧卡片不能确认", async () => {
    const t = await withDraft();
    t.c.toggleItem(t.id, "a");
    t.c.revise();
    expect(t.c.getState().focus).toBe(1);
    t.c.suggest("体检改到周六");
    await t.tick();
    expect(t.requests[1].session_id).toBe("s1");
    expect(t.requests[1].revises).toMatchObject({ draft_id: "d1", items: [{ item_id: "b" }] });
    await t.c.confirm(t.id);
    expect(t.client.confirm).not.toHaveBeenCalled();
    t.replies[1].push({ type: "draft", draft: { ...DRAFT, draft_id: "d2" } });
    t.replies[1].end();
    await t.tick();
    const drafts = t.c.getState().messages.flatMap((m) => (m.role === "assistant" && m.draft ? [m.draft.draft.draft_id] : []));
    expect(drafts).toEqual(["d2"]);
  });

  it("后面已经有新草稿时，撤销旧的不会再多出一张等确认的卡片", async () => {
    const t = await withDraft();
    await t.c.confirm(t.id);
    t.c.suggest("体检改到周六");
    await t.tick();
    t.replies[1].push({ type: "draft", draft: { ...DRAFT, draft_id: "d2" } });
    t.replies[1].end();
    await t.tick();
    await t.c.undo(t.id);
    const phases = t.c
      .getState()
      .messages.flatMap((m) => (m.role === "assistant" && m.draft ? [m.draft.phase] : []));
    expect(phases).toEqual(["pending"]);
  });

  it("跳转也要点了才走，走之后收起", async () => {
    const t = setup();
    t.c.suggest("打开统计页");
    await t.tick();
    t.replies[0].push({ type: "draft", draft: { draft_id: "n", kind: "navigate", page: "stats" } });
    t.replies[0].end();
    await t.tick();
    expect(t.onNavigate).not.toHaveBeenCalled();
    await t.c.confirm(t.lastReply().id);
    expect(t.onNavigate).toHaveBeenCalledWith("stats");
    expect(t.c.getState().surface).toBe("closed");
  });
});

describe("语音", () => {
  it("没有对话时长按小球是整屏语音，松开后进入对话并发送", async () => {
    const t = setup();
    t.c.startVoice("orb");
    expect(t.c.getState()).toMatchObject({ surface: "closed", voice: { origin: "orb" } });
    t.handlers().onTranscript({ stable: "把体检", partial: "改到" });
    expect(t.c.getState().voice?.transcript.partial).toBe("改到");
    t.c.releaseVoice();
    await t.tick();
    expect(t.c.getState()).toMatchObject({ surface: "chat", voice: null });
    expect(t.requests[0]).toMatchObject({ text: "把体检改到周六", source: "voice" });
  });

  it("已有对话时长按小球改走对话里的听写", async () => {
    const t = await withDraft();
    t.c.close();
    t.c.startVoice("orb");
    expect(t.c.getState()).toMatchObject({ surface: "chat", voice: { origin: "composer" } });
  });

  it("往左上滑取消：丢掉录音，什么都不发", async () => {
    const t = await withDraft();
    t.c.startVoice("composer");
    t.c.dragVoice(-60, -90);
    expect(t.c.getState().voice?.release).toBe("cancel");
    t.c.releaseVoice();
    await t.tick();
    expect(t.session.cancel).toHaveBeenCalled();
    expect(t.session.stop).not.toHaveBeenCalled();
    expect(t.c.getState()).toMatchObject({ voice: null, composer: "" });
    expect(t.requests).toHaveLength(1);
  });

  it("往右上滑编辑：文字进输入框，不发送", async () => {
    const t = await withDraft();
    t.c.startVoice("composer");
    t.c.dragVoice(60, -90);
    t.c.releaseVoice();
    await t.tick();
    expect(t.c.getState()).toMatchObject({ voice: null, composer: "把体检改到周六", focus: 1 });
    expect(t.requests).toHaveLength(1);
  });

  it("系统打断时保留文字，不替用户发送", async () => {
    const t = await withDraft();
    t.c.startVoice("composer");
    t.c.interruptVoice();
    await t.tick();
    expect(t.c.getState().composer).toBe("把体检改到周六");
    expect(t.requests).toHaveLength(1);
  });

  it("没说话、没权限时回到对话并提示，之后的松手不起作用", async () => {
    const t = await withDraft();
    t.session.stop.mockResolvedValueOnce("");
    t.c.startVoice("composer");
    t.c.releaseVoice();
    await t.tick();
    expect(t.c.getState()).toMatchObject({ voice: null, notice: "没听到内容，再按住说一次" });
    t.c.startVoice("composer");
    t.handlers().onError(new SpeechError("permission-denied"));
    t.c.releaseVoice();
    await t.tick();
    expect(t.c.getState()).toMatchObject({ voice: null, notice: "没有麦克风权限，先打字吧" });
    expect(t.requests).toHaveLength(1);
  });

  it("等最终文字时关掉，迟到的结果不再发送", async () => {
    const t = setup();
    t.c.startVoice("orb");
    t.c.releaseVoice();
    t.c.close();
    await t.tick();
    expect(t.requests).toHaveLength(0);
    expect(t.c.getState().surface).toBe("closed");
  });
});

describe("会话与返回", () => {
  it("返回一层一层退，收起后交还给外壳", async () => {
    const t = setup();
    t.c.open();
    await t.c.toggleHistory();
    expect(t.c.back()).toBe(true);
    expect(t.c.getState().surface).toBe("chat");
    expect(t.c.back()).toBe(true);
    expect(t.c.back()).toBe(false);
  });

  it("读回会话时，已写入的只算当时选中的条目", async () => {
    const t = setup();
    vi.mocked(t.client.loadSession).mockResolvedValueOnce({
      session_id: "s9",
      messages: [
        { message_id: "1", role: "user", text: "安排" },
        {
          message_id: "2",
          role: "assistant",
          text: "加好了。",
          draft: DRAFT,
          commit: { commit_id: "c", message: "加好了。", item_ids: ["a"] },
        },
      ],
    });
    await t.c.pickSession("s9");
    expect(t.lastReply().draft).toMatchObject({ phase: "committed", excluded: ["b"] });
    t.c.newSession();
    expect(t.c.getState()).toMatchObject({ session_id: null, messages: [], surface: "chat" });
  });

  it("连点两段会话，以后点的为准", async () => {
    const t = setup();
    let slow!: () => void;
    vi.mocked(t.client.loadSession).mockImplementationOnce(
      (session_id) => new Promise((resolve) => (slow = () => resolve({ session_id, messages: [] })))
    );
    const first = t.c.pickSession("old");
    await t.c.pickSession("new");
    slow();
    await first;
    expect(t.c.getState().session_id).toBe("new");
  });
});
