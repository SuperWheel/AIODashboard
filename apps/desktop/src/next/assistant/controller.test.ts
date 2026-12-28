import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SpeechError,
  type AssistantClient,
  type AssistantEvent,
  type CardItem,
  type Draft,
  type SendRequest,
  type SpeechHandlers,
  type SpeechRecognizer,
} from "./client";
import { createAssistantController } from "./controller";
import { sendError } from "./errors";
import type { ProcessStep } from "./process";
import type { AssistantMessage } from "./state";

const item = (item_id: string, title: string): CardItem =>
  ({ item_id, title, action: "todo.create", object: "待办", verb: "新建", target_id: null, fields: [] });
const DRAFT: Draft = {
  draft_id: "d1",
  kind: "items",
  template: "list",
  settled_item_ids: [],
  items: [item("a", "改完开题报告"), item("b", "去体检")],
};
const LINK: Draft = { draft_id: "n", kind: "link", url: "aiolist://todo/t1", label: "去体检" };

/** 每次 send 由测试手动推进，用来卡在「正在想」「正在出字」这些中间状态 */
function setup() {
  const requests: SendRequest[] = [];
  const replies: { push(e: AssistantEvent): void; end(): void; fail(error?: unknown): void }[] = [];
  const client: AssistantClient = {
    async *send(request) {
      requests.push(request);
      const queue: (AssistantEvent | "end" | { fail: unknown })[] = [];
      let wake = () => {};
      const add = (e: AssistantEvent | "end" | { fail: unknown }) => {
        queue.push(e);
        wake();
      };
      replies.push({ push: add, end: () => add("end"), fail: (error = new Error("offline")) => add({ fail: error }) });
      for (;;) {
        while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
        const e = queue.shift()!;
        if (e === "end") return;
        if ("fail" in e) throw e.fail;
        yield e;
      }
    },
    confirm: vi.fn(async (_: string, item_ids: string[]) => ({ commit_id: "c1", item_ids, message: "加好了。" })),
    undo: vi.fn(async () => ({ kept: [] })),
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
  const onOpen = vi.fn((_: string) => true);
  const onDataChanged = vi.fn();
  const c = createAssistantController({ client, speech, onOpen, onDataChanged });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const lastReply = () => {
    const { messages } = c.getState();
    return messages[messages.length - 1] as AssistantMessage;
  };
  return { c, client, requests, replies, speech, session, onOpen, onDataChanged, tick, lastReply, handlers: () => handlers };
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

  it("点建议不会清掉没发出的文字", () => {
    const t = setup();
    t.c.setComposer("写了一半");
    t.c.suggest("建一个日程");
    expect(t.c.getState().composer).toBe("写了一半");
  });

  it("先到草稿后被打断，草稿留着", async () => {
    const t = setup();
    t.c.suggest("整理");
    await t.tick();
    t.replies[0].push({ type: "draft", draft: DRAFT });
    await t.tick();
    t.c.suggest("再改");
    await t.tick();
    expect(t.requests[1].revises).toMatchObject({ draft_id: "d1" });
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
    expect(t.requests[1]).toMatchObject({ text: "你好", revises: null });
    expect(t.c.getState().messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("发送失败和重试都不让输入框重新获得焦点", async () => {
    const t = setup();
    const focused: boolean[] = [];
    t.c.subscribe(() => focused.push(t.c.getState().focus));
    t.c.setComposer("你好");
    t.c.submit();
    await t.tick();
    t.replies[0].fail();
    await t.tick();
    t.c.retry(t.lastReply().id);
    await t.tick();
    expect(t.requests).toHaveLength(2);
    expect(focused).not.toContain(true);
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
    expect(t.client.confirm).toHaveBeenCalledWith("d1", ["a"]);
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
    expect(t.lastReply().draft).toMatchObject({ phase: "pending", failed: "没写进去，再试一次" });
    vi.mocked(t.client.confirm).mockRejectedValueOnce({ code: "conflict", message: "这条待办已经被改过了。" });
    await t.c.confirm(t.id);
    expect(t.lastReply().draft).toMatchObject({ phase: "pending", failed: "这条待办已经被改过了。" });
  });

  it("再改：带上没被去掉的条目，新草稿替换旧卡片，期间旧卡片不能确认", async () => {
    const t = await withDraft();
    t.c.toggleItem(t.id, "a");
    t.c.revise();
    expect(t.c.getState().focus).toBe(true);
    t.c.suggest("体检改到周六");
    await t.tick();
    expect(t.requests[1].session_id).toBe("s1");
    expect(t.requests[1].revises).toEqual({ draft_id: "d1", item_ids: ["b"] });
    await t.c.confirm(t.id);
    expect(t.client.confirm).not.toHaveBeenCalled();
    t.replies[1].push({ type: "draft", draft: { ...DRAFT, draft_id: "d2" } });
    t.replies[1].end();
    await t.tick();
    const drafts = t.c.getState().messages.flatMap((m) => (m.role === "assistant" && m.draft ? [m.draft.draft.draft_id] : []));
    expect(drafts).toEqual(["d2"]);
  });

  it("后面又梳理过新结果时，旧的不能再单独撤销", async () => {
    const t = await withDraft();
    await t.c.confirm(t.id);
    t.c.suggest("体检改到周六");
    await t.tick();
    await t.c.undo(t.id);
    expect(t.c.getState().notice).toBe("等这次整理完再撤销");
    t.replies[1].push({ type: "draft", draft: { ...DRAFT, draft_id: "d2" } });
    t.replies[1].end();
    await t.tick();
    await t.c.undo(t.id);
    expect(t.client.undo).not.toHaveBeenCalled();
  });

  it("等确认时去别的页面，卡片还在", async () => {
    const t = await withDraft();
    t.c.suggest("打开统计页");
    await t.tick();
    t.replies[1].push({ type: "draft", draft: LINK });
    t.replies[1].end();
    await t.tick();
    const drafts = t.c.getState().messages.flatMap((m) => (m.role === "assistant" && m.draft ? [m.draft.draft.draft_id] : []));
    expect(drafts).toEqual(["d1", "n"]);
  });

  it("写入途中又发消息：等写入落定再发，不带已经写入的草稿", async () => {
    const t = await withDraft();
    let finish!: () => void;
    vi.mocked(t.client.confirm).mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ commit_id: "c1", item_ids: ["a", "b"], message: "加好了。" })))
    );
    const confirming = t.c.confirm(t.id);
    t.c.suggest("再加一条");
    await t.tick();
    expect(t.requests).toHaveLength(1);
    finish();
    await confirming;
    await t.tick();
    expect(t.requests[1].revises).toBeNull();
  });

  it("外壳刷新出错不影响写入结果，不会让人再点一次", async () => {
    const t = await withDraft();
    t.onDataChanged.mockImplementationOnce(() => {
      throw new Error("shell");
    });
    await expect(t.c.confirm(t.id)).rejects.toThrow("shell");
    expect(t.lastReply().draft).toMatchObject({ phase: "committed" });
  });

  it("撤销时没能还原的条目留着原因，不能再勾选；一条都没还原就仍是已加入", async () => {
    const t = await withDraft();
    await t.c.confirm(t.id);
    const kept = [{ item_id: "a", title: "改完开题报告", reason: "之后又改过了" }];
    vi.mocked(t.client.undo).mockResolvedValueOnce({ kept });
    await t.c.undo(t.id);
    expect(t.lastReply().draft).toMatchObject({ phase: "pending", kept, draft: { settled_item_ids: ["a"] } });
    t.c.toggleItem(t.id, "a");
    await t.c.confirm(t.id);
    expect(t.client.confirm).toHaveBeenLastCalledWith("d1", ["b"]);
    vi.mocked(t.client.undo).mockResolvedValueOnce({ kept: [{ item_id: "b", title: "去体检", reason: "之后又改过了" }] });
    await t.c.undo(t.id);
    expect(t.lastReply()).toMatchObject({ text: "加好了。", draft: { phase: "committed", commit: undefined } });
    await t.c.undo(t.id);
    expect(t.client.undo).toHaveBeenCalledTimes(2);
  });
});

describe("带路", () => {
  async function reply(t: ReturnType<typeof setup>, ...events: AssistantEvent[]) {
    t.c.suggest("去个地方");
    await t.tick();
    const { push, end } = t.replies[t.replies.length - 1];
    events.forEach(push);
    end();
    await t.tick();
  }
  const navigate: AssistantEvent = { type: "navigate", url: "aiolist://stats", label: "统计" };

  it("明说打开的，回复结束后直接过去，对话里留一行", async () => {
    const t = setup();
    await reply(t, { type: "text", delta: "好" }, navigate);
    expect(t.onOpen).toHaveBeenCalledWith("aiolist://stats");
    expect(t.c.getState().surface).toBe("closed");
    expect(t.lastReply()).toMatchObject({ status: "done", opened: { label: "统计" } });
    expect(t.lastReply().draft).toBeUndefined();
  });

  it("已经收起或正在说话时不把人带走，改成一张跳转卡", async () => {
    for (const away of ["close", "voice"] as const) {
      const t = setup();
      t.c.suggest("打开统计");
      await t.tick();
      if (away === "close") t.c.close();
      else t.c.startVoice("composer");
      t.replies[0].push(navigate);
      t.replies[0].end();
      await t.tick();
      expect(t.onOpen).not.toHaveBeenCalled();
      expect(t.lastReply().draft).toMatchObject({ draft: { kind: "link", url: "aiolist://stats" } });
    }
  });

  it("跳转卡点了才走，走之后收起；认不出来的留在原处提示", async () => {
    const t = setup();
    await reply(t, { type: "draft", draft: LINK });
    expect(t.onOpen).not.toHaveBeenCalled();
    t.onOpen.mockReturnValueOnce(false);
    t.c.follow("aiolist://nowhere");
    expect(t.c.getState()).toMatchObject({ surface: "chat", notice: "这个位置打不开" });
    t.c.follow("aiolist://todo/t1");
    expect(t.c.getState()).toMatchObject({ surface: "closed", notice: null });
    expect(t.client.confirm).not.toHaveBeenCalled();
  });

  it("只带路的卡片可以有好几张，下一句也不把它们带给后端", async () => {
    const t = setup();
    await reply(t, { type: "draft", draft: LINK });
    await reply(t, { type: "draft", draft: { ...LINK, draft_id: "n2" } });
    expect(t.requests[1].revises).toBeNull();
    expect(t.c.getState().messages.filter((m) => m.role === "assistant" && m.draft)).toHaveLength(2);
  });
});

describe("结果与出错", () => {
  it("结果按编号更新；引擎重试时清掉已显示的字", async () => {
    const t = setup();
    t.c.suggest("找体检");
    await t.tick();
    const result = { result_id: "r", action: "todo.search", title: "搜索", rows: [], more: 0, url: null };
    t.replies[0].push({ type: "text", delta: "写了一半" });
    t.replies[0].push({ type: "result", result });
    t.replies[0].push({ type: "result", result: { ...result, more: 3 } });
    t.replies[0].push({ type: "reset" });
    await t.tick();
    expect(t.lastReply()).toMatchObject({ text: "", status: "thinking", results: [{ more: 3 }] });
    t.replies[0].end();
    await t.tick();
    expect(t.lastReply().status).toBe("done");
  });

  it("后端写好的原因照着显示，没密钥时给去处；用户自己停的不提示", async () => {
    const t = setup();
    t.c.suggest("你好");
    await t.tick();
    t.replies[0].fail({ code: "no_key", message: "还没有填密钥。" });
    await t.tick();
    expect(t.lastReply().error).toEqual({ text: "还没有填密钥。", fix: { label: "去填密钥", url: "aiolist://settings/model" } });
    t.c.retry(t.lastReply().id);
    await t.tick();
    t.replies[1].fail({ code: "stopped", message: "停了" });
    await t.tick();
    expect(t.c.getState().messages.map((m) => m.role)).toEqual(["user"]);
  });

  it("服务接受密钥但拒绝模型时去换模型，密钥无效时才去换密钥", () => {
    const url = "aiolist://settings/model";
    const rejected = "服务接受了密钥，但拒绝了这个模型的请求，可能是它背后的账号失效了。换一个模型试试。";
    expect(sendError({ code: "model_rejected", message: rejected })).toEqual({ text: rejected, fix: { label: "去换模型", url } });
    expect(sendError({ code: "key_rejected", message: "密钥无效，请检查后再试。" })).toEqual({
      text: "密钥无效，请检查后再试。",
      fix: { label: "去换密钥", url },
    });
  });

  it("什么都没回也算没成功，可以重试", async () => {
    const t = setup();
    t.c.suggest("你好");
    await t.tick();
    t.replies[0].end();
    await t.tick();
    expect(t.lastReply()).toMatchObject({ status: "error", error: { text: "没连上助手。" } });
  });
});

describe("过程", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** 思考按帧交出：帧由测试推进 */
  async function talk() {
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => (frames[id - 1] = () => {}));
    const t = setup();
    t.c.suggest("这周完成了几件");
    await t.tick();
    const r = t.replies[0];
    r.push({ type: "session", session_id: "s1" });
    return { ...t, r, frame: () => frames.splice(0).forEach((run) => run()) };
  }
  const thinking = (over: Partial<ProcessStep> = {}): ProcessStep => ({ step_id: "a", kind: "thinking", status: "running", elapsed_ms: 0, ...over });
  const text = (m: AssistantMessage) => m.process?.steps.map((s) => s.text);

  it("思考一帧交一次；下一步来之前先交完", async () => {
    const t = await talk();
    t.r.push({ type: "step", step: thinking() });
    t.r.push({ type: "thinking", step_id: "a", delta: "先" });
    t.r.push({ type: "thinking", step_id: "a", delta: "查" });
    await t.tick();
    expect(text(t.lastReply())).toEqual([undefined]);
    t.frame();
    expect(text(t.lastReply())).toEqual(["先查"]);
    t.r.push({ type: "thinking", step_id: "a", delta: "这周" });
    t.r.push({ type: "step", step: thinking({ status: "done", elapsed_ms: 900 }) });
    await t.tick();
    expect(t.lastReply().process!.steps[0]).toMatchObject({ status: "done", text: "先查这周", elapsed_ms: 900 });
    expect(t.lastReply().status).toBe("thinking");
  });

  it("自动重试：作废的思考不会再冒出来", async () => {
    const t = await talk();
    t.r.push({ type: "step", step: thinking() });
    t.r.push({ type: "thinking", step_id: "a", delta: "作废的" });
    t.r.push({ type: "process", steps: [] });
    t.r.push({ type: "step", step: thinking({ step_id: "b" }) });
    await t.tick();
    t.frame();
    expect(text(t.lastReply())).toEqual([undefined]);
  });

  it("结束时换成后端给的用时；没给也不会一直转", async () => {
    const t = await talk();
    const steps = [thinking({ status: "done", text: "想", elapsed_ms: 8000 })];
    t.r.push({ type: "text", delta: "9 件" });
    t.r.push({ type: "process", steps, process: { version: 1, status: "completed", elapsed_ms: 12_000, steps } });
    t.r.end();
    await t.tick();
    expect(t.lastReply()).toMatchObject({ status: "done", process: { status: "completed", elapsed_ms: 12_000 } });

    t.c.suggest("再查一次");
    await t.tick();
    t.replies[1].push({ type: "step", step: thinking() });
    t.replies[1].push({ type: "text", delta: "好" });
    t.replies[1].end();
    await t.tick();
    expect(t.lastReply().process).toMatchObject({ status: "completed", steps: [{ status: "done" }] });
  });

  it("停止：已经出来的思考和文字都留下，之后的内容不再进来", async () => {
    const t = await talk();
    t.r.push({ type: "step", step: thinking() });
    t.r.push({ type: "thinking", step_id: "a", delta: "想到一半" });
    await t.tick();
    t.c.stop();
    expect(t.lastReply()).toMatchObject({
      status: "done", text: "", process: { status: "stopped", steps: [{ status: "stopped", text: "想到一半" }] },
    });
    t.r.push({ type: "text", delta: "迟到" });
    await t.tick();
    t.frame();
    expect(t.lastReply()).toMatchObject({ text: "", process: { status: "stopped", steps: [{ text: "想到一半" }] } });
  });

  it("停止时什么都没出来就不留空的一条；没在回复时停止不起作用", async () => {
    const t = await talk();
    t.r.push({ type: "step", step: thinking() });
    await t.tick();
    t.c.stop();
    const { messages } = t.c.getState();
    expect(messages).toHaveLength(1);
    t.c.stop();
    expect(t.c.getState().messages).toBe(messages);
  });

  it("出错和只有思考没有回答：过程留着，可以重试", async () => {
    const t = await talk();
    t.r.push({ type: "step", step: thinking() });
    t.r.push({ type: "thinking", step_id: "a", delta: "想" });
    t.r.fail();
    await t.tick();
    expect(t.lastReply()).toMatchObject({ status: "error", process: { status: "failed", steps: [{ status: "failed", text: "想" }] } });
    t.c.retry(t.lastReply().id);
    await t.tick();
    expect(t.lastReply().process!.steps).toEqual([]);
    t.replies[1].push({ type: "step", step: thinking() });
    t.replies[1].push({ type: "thinking", step_id: "a", delta: "想" });
    t.replies[1].end();
    await t.tick();
    expect(t.lastReply()).toMatchObject({ status: "error", process: { status: "failed" } });
  });

  it("不认识的事件忽略，不会跳转", async () => {
    const t = await talk();
    t.c.open();
    t.r.push({ type: "later", url: "aiolist://stats", label: "统计" } as never);
    t.r.push({ type: "text", delta: "好" });
    t.r.end();
    await t.tick();
    expect(t.onOpen).not.toHaveBeenCalled();
    expect(t.lastReply()).toMatchObject({ status: "done", text: "好" });
    expect(t.lastReply().opened ?? t.lastReply().draft).toBeUndefined();
  });

  it("重开会话还原过程；以前的回复没有", async () => {
    const t = setup();
    const steps = [thinking({ status: "stopped", text: "想", elapsed_ms: 2000 })];
    vi.mocked(t.client.loadSession).mockResolvedValueOnce({
      session_id: "old",
      messages: [
        { message_id: "1", role: "assistant", text: "旧的", results: [] },
        { message_id: "2", role: "assistant", text: "", results: [], process: { version: 1, status: "stopped", elapsed_ms: 2000, steps } },
      ],
    });
    await t.c.pickSession("old");
    const [before, after] = t.c.getState().messages as AssistantMessage[];
    expect(before.process).toBeUndefined();
    expect(after.process).toMatchObject({ status: "stopped", elapsed_ms: 2000, steps: [{ text: "想" }] });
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
    expect(t.c.getState()).toMatchObject({ voice: null, composer: "把体检改到周六", focus: true });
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

  it("听写时看不见的卡片不能被确认或改动", async () => {
    const t = await withDraft();
    t.c.startVoice("composer");
    t.c.toggleItem(t.id, "a");
    await t.c.confirm(t.id);
    expect(t.client.confirm).not.toHaveBeenCalled();
    expect(t.lastReply().draft).toMatchObject({ phase: "pending", excluded: [] });
  });

  it("识别器在 start 里同步报错也能退出", () => {
    const t = setup();
    t.speech.start.mockImplementationOnce((h) => {
      h.onError(new SpeechError("unavailable"));
      return t.session;
    });
    t.c.startVoice("orb");
    expect(t.c.getState()).toMatchObject({ voice: null, notice: "现在用不了语音，先打字吧" });
    t.c.startVoice("composer");
    expect(t.c.getState().voice).not.toBeNull();
  });

  it("上一次录音迟到的结果不会混进下一次，即使识别器复用同一个对象", async () => {
    const t = await withDraft();
    let finish!: (text: string) => void;
    t.session.stop.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    t.c.startVoice("composer");
    t.c.releaseVoice();
    t.c.close();
    t.c.startVoice("composer");
    finish("第一次的话");
    await t.tick();
    expect(t.requests).toHaveLength(1);
    expect(t.c.getState().voice).not.toBeNull();
  });

  it("录音后新开会话，录到的话不会发过去", async () => {
    const t = await withDraft();
    t.c.startVoice("composer");
    t.c.releaseVoice();
    t.c.newSession();
    await t.tick();
    expect(t.requests).toHaveLength(1);
    expect(t.c.getState().messages).toEqual([]);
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
        { message_id: "1", role: "user", text: "安排", results: [] },
        {
          message_id: "2",
          role: "assistant",
          text: "加好了。",
          results: [],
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

  it("会话还没读完就回去聊了，读完也不会把人拽走", async () => {
    for (const leave of ["back", "close", "send", "follow"] as const) {
      const t = await withDraft();
      await t.c.toggleHistory();
      let finish!: () => void;
      vi.mocked(t.client.loadSession).mockImplementationOnce(
        (session_id) => new Promise((resolve) => (finish = () => resolve({ session_id, messages: [] })))
      );
      const picking = t.c.pickSession("slow");
      await t.tick();
      if (leave === "send") t.c.suggest("继续");
      else if (leave === "follow") t.c.follow("aiolist://new/todo");
      else t.c[leave]();
      finish();
      await picking;
      expect(t.c.getState().session_id).toBe("s1");
    }
  });

  it("切走再回来，去掉的条目还是去掉的", async () => {
    const t = await withDraft();
    t.c.toggleItem(t.id, "b");
    await t.c.pickSession("other");
    vi.mocked(t.client.loadSession).mockResolvedValueOnce({
      session_id: "s1",
      messages: [{ message_id: "1", role: "assistant", text: "好", results: [], draft: DRAFT }],
    });
    await t.c.pickSession("s1");
    await t.c.confirm(t.lastReply().id);
    expect(t.client.confirm).toHaveBeenCalledWith("d1", ["a"]);
  });

  it("写入途中切会话，等写入落定才去读", async () => {
    const t = await withDraft();
    let finish!: () => void;
    vi.mocked(t.client.confirm).mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ commit_id: "c1", item_ids: ["a", "b"], message: "加好了。" })))
    );
    const confirming = t.c.confirm(t.id);
    const picking = t.c.pickSession("other");
    await t.tick();
    expect(t.client.loadSession).not.toHaveBeenCalled();
    finish();
    await Promise.all([confirming, picking]);
    expect(t.c.getState().session_id).toBe("other");
  });

  it("先后读两次列表，以后一次为准", async () => {
    const t = setup();
    let finish!: () => void;
    const session = (session_id: string) => ({ session_id, title: "", updated_at: "", tags: [] });
    vi.mocked(t.client.listSessions)
      .mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve([session("旧")]))))
      .mockResolvedValueOnce([session("新")]);
    const first = t.c.toggleHistory();
    await t.c.toggleHistory();
    await t.c.toggleHistory();
    finish();
    await first;
    expect(t.c.getState().sessions?.[0].session_id).toBe("新");
  });
});

it("回复里的网址：打不开时说一声，没有人接手就由链接自己跳转", async () => {
  const onBrowse = vi.fn((_: string): Promise<void> | null => Promise.reject(new Error("没有浏览器")));
  const c = createAssistantController({ client: {} as AssistantClient, speech: {} as SpeechRecognizer, onOpen: () => true, onBrowse });
  expect(c.browse("https://a.test/")).toBe(true);
  await vi.waitFor(() => expect(c.getState().notice).toBe("没能打开这个网址"));
  onBrowse.mockReturnValue(null);
  expect(c.browse("http://a.test/")).toBe(false);
});
