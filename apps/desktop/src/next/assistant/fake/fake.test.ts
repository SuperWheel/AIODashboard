import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechError, type AssistantClient, type Draft, type SendRequest } from "../client";
import { createFakeClient } from "./fakeClient";
import { createFakeSpeech } from "./fakeSpeech";

const sample = "明天下午三点跟导师开会，开会前把开题报告改完，另外周五上午去体检";
const edit = "把体检改到周六上午，顺便提醒我带上体检单";
const now = () => new Date(2026, 11, 25, 0, 20);
const client = () => createFakeClient({ now, delay: async () => {} });

function request(text: string, session_id: string | null = null, revises: Draft | null = null): SendRequest {
  return { text, session_id, revises, source: "typed", history: [] };
}

async function send(api: AssistantClient, req: SendRequest) {
  let id = req.session_id;
  let text = "";
  let draft: Draft | undefined;
  for await (const event of api.send(req, new AbortController().signal)) {
    if (event.type === "session") id = event.session_id;
    if (event.type === "text") text += event.delta;
    if (event.type === "draft") draft = event.draft;
  }
  if (!id) throw new Error("缺少会话编号");
  return { id, draft, text };
}

async function items(api: AssistantClient, req: SendRequest) {
  const reply = await send(api, req);
  if (reply.draft?.kind !== "items") throw new Error("缺少条目草稿");
  return { ...reply, draft: reply.draft };
}

afterEach(() => vi.useRealTimers());

describe("createFakeClient", () => {
  it("周五说周五取下一周，确认时只写选中项，撤销后恢复", async () => {
    const api = client();
    const { id, text, draft } = await items(api, request(sample));
    expect(text).toBe("帮你梳理好了，看看对不对。");
    expect(draft.items).toMatchObject([
      { kind: "todo", title: "改完开题报告", when: { day: "2026-12-26", time: "15:00", relation: "before" } },
      { kind: "todo", title: "去体检", when: { day: "2027-01-01", period: "morning" } },
      { kind: "event", title: "和导师开会", start: "2026-12-26T15:00", end: "2026-12-26T16:00" },
    ]);
    expect(api.written()).toEqual([]);
    const summary = async () => (await api.listSessions()).find(s => s.session_id === id);
    const tags = [{ label: "待办 2", tone: "result" }, { label: "日程 1", tone: "result" }];
    expect(await summary()).toMatchObject({
      title: "开题报告、体检和导师会议",
      tags: [...tags, { label: "等你确认", tone: "status" }],
    });
    const selected = [draft.items[1].item_id];
    const commit = await api.confirm(draft, selected);
    expect(commit.message).toBe("加好了。");
    expect(api.written()).toEqual([draft.items[1]]);
    expect((await summary())?.tags).toEqual(tags);
    expect((await api.loadSession(id)).messages).toMatchObject([
      { role: "user", text: sample },
      { role: "assistant", text, draft, commit: { ...commit, item_ids: selected } },
    ]);
    await api.undo(commit.commit_id);
    expect(api.written()).toEqual([]);
    await expect(api.undo(commit.commit_id)).rejects.toThrow();
  });

  it("改草稿保留所有条目，读回时只有新草稿", async () => {
    const api = client();
    const first = await items(api, request("导师开题"));
    const { draft, text } = await items(api, request(edit, first.id, first.draft));
    expect(text).toBe("改好了，再看一眼。");
    expect(draft.draft_id).not.toBe(first.draft.draft_id);
    const when = { day: "2026-12-26", period: "morning" };
    expect(draft.items).toMatchObject([
      first.draft.items[0], { op: "create", title: "去体检", when }, first.draft.items[2],
      { op: "create", title: "带上体检单", when },
    ]);
    const { messages } = await api.loadSession(first.id);
    expect(messages.map(m => m.draft).filter(Boolean)).toEqual([draft]);
    await expect(api.confirm(first.draft, [first.draft.items[0].item_id])).rejects.toThrow();
    expect(api.written()).toEqual([]);
  });

  it("从引导语进入示例，改到晚上十一点时会议跨日", async () => {
    const api = client();
    const { id } = await send(api, request("整理成待办"));
    const meeting = await items(api, request(sample, id));
    const { draft } = await items(api, request("把导师开会改到周天晚上十一点", id, meeting.draft));
    expect(draft.items[2]).toMatchObject({
      op: "create", start: "2026-12-27T23:00", end: "2026-12-28T00:00",
    });
    expect((await api.listSessions()).find(s => s.session_id === id)?.title).toBe("开题报告、体检和导师会议");
  });

  it("补充一句待办也保留未确认的原条目", async () => {
    const api = client();
    const first = await items(api, request("买牛奶"));
    const { draft } = await items(api, request("还有明天取快递", first.id, first.draft));
    expect(draft.items).toMatchObject([
      first.draft.items[0], { op: "create", title: "取快递", when: { day: "2026-12-26" } },
    ]);
  });

  it("确认后的修改只发更新和新增，撤销恢复原值且保留其他会话的写入", async () => {
    const api = client();
    const { draft, id } = await items(api, request(sample));
    await api.confirm(draft, draft.items.map(i => i.item_id));
    const { draft: changed } = await items(api, request("体检改到周六下午两点，再加带上体检单", id));
    const when = { day: "2026-12-26", time: "14:00" };
    const target_id = draft.items[1].item_id;
    expect(changed.items).toMatchObject([
      { op: "update", target_id, title: "去体检", when },
      { op: "create", title: "带上体检单", when },
    ]);
    expect(api.written()).toEqual(draft.items);
    const commit = await api.confirm(changed, changed.items.map(i => i.item_id));
    expect(api.written()).toMatchObject([
      draft.items[0], { item_id: target_id, when }, draft.items[2], changed.items[1],
    ]);
    const other = await items(api, request("去体检"));
    await api.confirm(other.draft, [other.draft.items[0].item_id]);
    await api.undo(commit.commit_id);
    expect(api.written()).toEqual([...draft.items, other.draft.items[0]]);
  });

  it("去体检不跳转，按标点切分，去掉连接词和时间", async () => {
    const { draft } = await items(client(), request("去体检，，另外今天上午买菜。还有明天下午3点取件；然后后天晚上散步、\n看书"));
    expect(draft.items).toMatchObject([
      { title: "去体检", when: null },
      { title: "买菜", when: { day: "2026-12-25", period: "morning" } },
      { title: "取件", when: { day: "2026-12-26", time: "15:00" } },
      { title: "散步", when: { day: "2026-12-27", period: "evening" } },
      { title: "看书", when: null },
    ]);
  });

  it("跳转也需确认，确认后展示打开状态，支持撤销", async () => {
    const api = client();
    const { id, draft, text } = await send(api, request("带我去统计页"));
    expect(text).toBe("这就带你去统计页，点一下打开。");
    if (draft?.kind !== "navigate") throw new Error("缺少跳转草稿");
    expect(api.visited()).toEqual([]);
    const result = await api.confirm(draft, []);
    expect(result.message).toBe("打开了统计。");
    expect(api.visited()).toEqual(["stats"]);
    expect((await api.listSessions()).find(s => s.session_id === id)?.tags)
      .toEqual([{ tone: "status", label: "打开了统计" }]);
    await api.undo(result.commit_id);
    expect(api.visited()).toEqual([]);
  });

  it.each([
    ["整理成待办", "好，把要做的事一口气说给我听，我来分。"],
    ["建一个日程", "好，什么时候、和谁、做什么？"],
  ])("%s 只有文字", async (prompt, reply) => {
    const { text, draft } = await send(client(), request(prompt));
    expect(text).toBe(reply);
    expect(draft).toBeUndefined();
  });

  it("断网只在同一会话原样重发时恢复，重试走普通待办", async () => {
    const api = client();
    const prompt = "断网打开统计";
    const stream = api.send(request(prompt), new AbortController().signal)[Symbol.asyncIterator]();
    const first = await stream.next();
    if (first.done || first.value.type !== "session") throw new Error("没有新会话");
    await expect(stream.next()).rejects.toThrow();
    const { draft } = await items(api, request(prompt, first.value.session_id));
    expect(draft.items).toMatchObject([{ title: prompt }]);
    await expect(send(api, request(prompt))).rejects.toThrow();
  });

  it("思考、流式文字、草稿、确认和撤销依次进行", async () => {
    const waits: number[] = [];
    const api = createFakeClient({ now, delay: async ms => { waits.push(ms); } });
    const events = [];
    for await (const event of api.send(request("去体检"), new AbortController().signal)) {
      events.push(event);
    }
    expect(events[0].type).toBe("session");
    const deltas = events.slice(1, -1);
    for (const delta of deltas) expect(delta).toMatchObject({ type: "text", delta: /^.{1,3}$/ });
    const last = events[events.length - 1];
    if (last.type !== "draft" || last.draft.kind !== "items") throw new Error("缺少条目草稿");
    const result = await api.confirm(last.draft, [last.draft.items[0].item_id]);
    await api.undo(result.commit_id);
    expect(waits).toEqual([900, ...deltas.slice(1).map(() => 45), 350, 250]);
  });

  it("中止会立即结束未完成的等待，即使注入的 delay 一直不返回", async () => {
    const api = createFakeClient({ delay: () => new Promise(() => {}) });
    const controller = new AbortController();
    const stream = api.send(request(sample), controller.signal)[Symbol.asyncIterator]();
    await stream.next();
    const pending = stream.next();
    controller.abort();
    expect((await pending).done).toBe(true);
  });

  it("先等 900ms 再分段输出，流式中止取消定时器且不再给草稿", async () => {
    vi.useFakeTimers();
    const api = createFakeClient({ now });
    const controller = new AbortController();
    const stream = api.send(request(sample), controller.signal)[Symbol.asyncIterator]();
    await stream.next();
    const first = stream.next();
    await vi.advanceTimersByTimeAsync(900);
    expect((await first).value).toMatchObject({ type: "text", delta: /^.{1,3}$/ });
    const next = stream.next();
    controller.abort();
    expect((await next).done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("旧会话用本地时间，凌晨不会推到昨日", async () => {
    const api = client();
    const summaries = await api.listSessions();
    expect(summaries).toHaveLength(4);
    for (const s of summaries) {
      const { messages } = await api.loadSession(s.session_id);
      expect(messages.length).toBeGreaterThanOrEqual(2);
      expect(messages.length).toBeLessThanOrEqual(4);
    }
    expect(summaries).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "CPA 12 月复习安排", tags: [
        { tone: "result", label: "待办 9" }, { tone: "result", label: "日程 4" },
      ] }),
      expect.objectContaining({ title: "把周三的例会挪到周四", updated_at: new Date(2026, 11, 24, 10, 40).toISOString() }),
      expect.objectContaining({ title: "周末采购清单", updated_at: new Date(2026, 11, 24, 21, 15).toISOString() }),
      expect.objectContaining({ title: "带我去统计页", updated_at: new Date(2026, 11, 25).toISOString() }),
    ]));
    await expect(api.loadSession("unknown")).rejects.toThrow();
  });
});

describe("createFakeSpeech", () => {
  it("能看到画板中间状态，整句结束后全部稳定，第二次换成改期", async () => {
    vi.useFakeTimers();
    const speech = createFakeSpeech();
    const handlers = { onTranscript: vi.fn(), onError: vi.fn() };
    speech.start(handlers);
    await vi.runAllTimersAsync();
    expect(handlers.onTranscript).toHaveBeenCalledWith({
      stable: "明天下午三点跟导师开会，", partial: "开会前把开题报告",
    });
    expect(handlers.onTranscript).toHaveBeenLastCalledWith({ stable: sample, partial: "" });
    speech.start(handlers);
    await vi.runAllTimersAsync();
    expect(handlers.onTranscript).toHaveBeenLastCalledWith({ stable: edit, partial: "" });
  });

  it("松手瞬间截断，重复停止也只返回已听到的部分", async () => {
    vi.useFakeTimers();
    const speech = createFakeSpeech({ script: () => "明天去，后天回", stepMs: 10 });
    const handlers = { onTranscript: vi.fn(), onError: vi.fn() };
    const session = speech.start(handlers);
    vi.advanceTimersByTime(20);
    const result = session.stop();
    const again = session.stop();
    vi.advanceTimersByTime(120);
    expect(await result).toBe("明天去");
    expect(await again).toBe("明天去");
    expect(handlers.onTranscript).toHaveBeenCalledTimes(2);
    const empty = speech.start(handlers).stop();
    vi.advanceTimersByTime(120);
    expect(await empty).toBe("");
  });

  it("取消后无回调，错误异步给出且也能取消", async () => {
    vi.useFakeTimers();
    const handlers = { onTranscript: vi.fn(), onError: vi.fn() };
    const session = createFakeSpeech().start(handlers);
    session.cancel();
    session.cancel();
    const speech = createFakeSpeech({ fail: () => "permission-denied" });
    speech.start(handlers).cancel();
    speech.start(handlers);
    expect(handlers.onError).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(handlers.onTranscript).not.toHaveBeenCalled();
    expect(handlers.onError).toHaveBeenCalledTimes(1);
    expect(handlers.onError).toHaveBeenCalledWith(new SpeechError("permission-denied"));
  });
});
