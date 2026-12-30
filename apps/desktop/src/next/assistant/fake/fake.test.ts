import { afterEach, describe, expect, it, vi } from "vitest";
import {
  scheduleOf, SpeechError, type AssistantClient, type AssistantEvent, type CardField, type Draft, type ItemsDraft, type SendRequest,
} from "../client";
import { parseLink } from "../../links/parse";
import { dueAt } from "../../model/schedule";
import { createFakeClient } from "./fakeClient";
import { createFakeSpeech } from "./fakeSpeech";
import { fakeTodo, memoryStore } from "./store";

const sample = "明天下午三点跟导师开会，开会前把开题报告改完，另外周五上午去体检";
const edit = "把体检改到周六上午，顺便提醒我带上体检单";
const now = () => new Date(2026, 11, 25, 0, 20);
const client = () => createFakeClient({ now, delay: async () => {} });

function request(text: string, session_id: string | null = null, revises: SendRequest["revises"] = null): SendRequest {
  return { text, session_id, revises, source: "typed" };
}
const all = (draft: ItemsDraft) => ({ draft_id: draft.draft_id, item_ids: draft.items.map((i) => i.item_id) });

async function send(api: AssistantClient, req: SendRequest) {
  let id = req.session_id;
  let text = "";
  const events: AssistantEvent[] = [];
  let draft: Draft | undefined;
  for await (const event of api.send(req, new AbortController().signal)) {
    events.push(event);
    if (event.type === "session") id = event.session_id;
    if (event.type === "text") text += event.delta;
    if (event.type === "draft") draft = event.draft;
  }
  if (!id) throw new Error("缺少会话编号");
  return { id, draft, text, events };
}

async function items(api: AssistantClient, req: SendRequest) {
  const reply = await send(api, req);
  if (reply.draft?.kind !== "items") throw new Error("缺少条目草稿");
  return { ...reply, draft: reply.draft };
}
const lines = (draft: ItemsDraft) =>
  draft.items.map((i) => [i.verb, i.title, i.fields.find((f) => f.type === "schedule" || f.type === "day")?.text ?? null]);

afterEach(() => vi.useRealTimers());

describe("createFakeClient", () => {
  it("周五说周五取下一周，确认时只写选中项，撤销后恢复", async () => {
    const api = client();
    const { id, text, draft } = await items(api, request(sample));
    expect(text).toBe("帮你梳理好了，看看对不对。");
    expect(draft.template).toBe("list");
    expect(lines(draft)).toEqual([
      ["新建", "改完开题报告", "明天 15:00 到期"],
      ["新建", "去体检", "1月1日到期"],
      ["新建", "和导师开会", "明天 15:00–16:00"],
    ]);
    expect(api.written()).toEqual([]);
    const summary = async () => (await api.listSessions()).find((s) => s.session_id === id);
    const tags = [{ label: "待办 2", tone: "result" }, { label: "日程 1", tone: "result" }];
    expect(await summary()).toMatchObject({
      title: "开题报告、体检和导师会议",
      tags: [...tags, { label: "等你确认", tone: "status" }],
    });
    const selected = [draft.items[1].item_id];
    const commit = await api.confirm(draft.draft_id, selected);
    expect(commit).toMatchObject({ message: "加好了。", item_ids: selected });
    expect(api.written()).toEqual([draft.items[1]]);
    expect((await summary())?.tags).toEqual(tags);
    expect((await api.loadSession(id)).messages).toMatchObject([
      { role: "user", text: sample },
      { role: "assistant", text, draft, commit },
    ]);
    expect(await api.undo(commit.commit_id)).toEqual({ kept: [] });
    expect(api.written()).toEqual([]);
    await expect(api.undo(commit.commit_id)).rejects.toMatchObject({ code: "invalid" });
  });

  it("改草稿只带还勾着的条目，读回时只有新草稿，旧卡片不能再确认", async () => {
    const api = client();
    const first = await items(api, request("导师开题"));
    const [report, exam] = first.draft.items;
    const revises = { draft_id: first.draft.draft_id, item_ids: [report.item_id, exam.item_id] };
    const { draft, text } = await items(api, request(edit, first.id, revises));
    expect(text).toBe("改好了，再看一眼。");
    expect(lines(draft)).toEqual([
      ["新建", "改完开题报告", "明天 15:00 到期"],
      ["新建", "去体检", "明天到期"],
      ["新建", "带上体检单", null],
    ]);
    const { messages } = await api.loadSession(first.id);
    expect(messages.map((m) => m.draft).filter(Boolean)).toEqual([draft]);
    await expect(api.confirm(first.draft.draft_id, [report.item_id])).rejects.toMatchObject({ code: "conflict" });
    expect(api.written()).toEqual([]);
  });

  it("改到晚上十一点时会议跨日，待办改期后还是一个到期时间", async () => {
    const api = client();
    const { id } = await send(api, request("整理成待办"));
    const meeting = await items(api, request(sample, id));
    const { draft } = await items(api, request("把导师开会改到周天晚上十一点，开题报告改到周天上午九点", id, all(meeting.draft)));
    expect(scheduleOf(draft.items[2])).toMatchObject({
      start: { day: "2026-12-27", time: "23:00" }, end: { day: "2026-12-28", time: "00:00" },
    });
    expect(scheduleOf(draft.items[0])).toEqual({ start: null, end: { day: "2026-12-27", time: "09:00" }, all_day: false });
  });

  it("确认后再改期是修改原来那条，写着改前改后，撤销恢复原值", async () => {
    const api = client();
    const { draft, id } = await items(api, request(sample));
    await api.confirm(draft.draft_id, all(draft).item_ids);
    const { draft: changed } = await items(api, request("体检改到周六下午两点，再加带上体检单", id));
    const target_id = draft.items[1].item_id;
    expect(changed.items).toMatchObject([
      { verb: "修改", target_id, title: "去体检", fields: [{ text: "明天 14:00 到期", before_text: "1月1日到期" }] },
      { verb: "新建", title: "带上体检单", target_id: null },
    ]);
    const commit = await api.confirm(changed.draft_id, all(changed).item_ids);
    await api.undo(commit.commit_id);
    const again = await items(api, request("体检改到周天", id));
    expect(again.draft.items[0].fields[0].before_text).toBe("1月1日到期");
  });

  it("确认之后又改过的那条撤销时保留，并说明原因", async () => {
    const store = memoryStore();
    const api = createFakeClient({ now, delay: async () => {}, store });
    const { draft } = await items(api, request("买牛奶，买面包"));
    const commit = await api.confirm(draft.draft_id, all(draft).item_ids);
    const later = await items(api, request("牛奶改到明天"));
    await api.confirm(later.draft.draft_id, all(later.draft).item_ids);
    expect(await api.undo(commit.commit_id)).toEqual({
      kept: [{ item_id: draft.items[0].item_id, title: "买牛奶", reason: "之后又改过了" }],
    });
    expect((await store.todos()).map((t) => t.title)).toEqual(["买牛奶"]);
  });

  it("按标点切分，去掉连接词和时间", async () => {
    const { draft } = await items(client(), request("去体检，，另外今天上午买菜。还有明天下午3点取件；然后后天晚上散步、\n看书"));
    expect(lines(draft)).toEqual([
      ["新建", "去体检", null], ["新建", "买菜", "今天到期"], ["新建", "取件", "明天 15:00 到期"],
      ["新建", "散步", "后天到期"], ["新建", "看书", null],
    ]);
  });

  it("一句话里混着新建、改期和生日，出一张清单卡", async () => {
    const api = createFakeClient({
      now, delay: async () => {},
      store: memoryStore([fakeTodo("exam", "去体检", dueAt("2026-12-26"))]),
    });
    const { draft } = await items(api, request("明天下午三点跟导师开会，体检改到周天上午，再记一下妈妈 31 号生日"));
    expect(draft.items.map((i) => [i.object, i.verb, i.title, i.tag ?? null])).toEqual([
      ["日程", "新建", "和导师开会", null], ["待办", "修改", "去体检", null], ["特殊日", "新建", "妈妈生日", "生日"],
    ]);
  });

  it("说清起止的是日程：时间、湖蓝都写在卡片上；C7 没说提醒就没有那一行，确认后不提醒", async () => {
    const store = memoryStore();
    const api = createFakeClient({ now, delay: async () => {}, store });
    const { draft } = await items(api, request("明天下午三点到四点开评审会"));
    expect(draft).toMatchObject({ template: "single", items: [{ object: "日程", verb: "新建", title: "开评审会" }] });
    expect(draft.items[0].fields.map((f) => [f.label, f.text])).toEqual([
      ["标题", "开评审会"], ["时间", "明天 15:00–16:00"], ["颜色", "湖蓝"],
    ]);
    await api.confirm(draft.draft_id, all(draft).item_ids);
    expect(await store.todos()).toMatchObject([{ kind: "event", title: "开评审会", reminders: [], color: "#4C97D8" }]);
  });

  it("换类型和改提醒写着改前改后，撤销恢复原值", async () => {
    const report = fakeTodo("report", "交报告", dueAt("2026-12-26", "15:00"), [0]);
    const store = memoryStore([report]);
    const api = createFakeClient({ now, delay: async () => {}, store });
    const { draft, id } = await items(api, request("把交报告改成日程"));
    expect(draft.items).toMatchObject([{ object: "待办", verb: "修改", target_id: "report", fields: [
      { label: "类型", text: "日程", before_text: "待办" },
      { label: "时间", text: "明天 15:00–16:00", before_text: "明天 15:00 到期" },
      { label: "颜色", text: "湖蓝" },
    ] }]);
    const commit = await api.confirm(draft.draft_id, all(draft).item_ids);
    expect(await store.todos()).toMatchObject([{ kind: "event", title: "交报告", reminders: [0] }]);
    await api.undo(commit.commit_id);
    expect(await store.todos()).toEqual([report]);

    const remind = await items(api, request("交报告提前 15 分钟和 1 天提醒我", id));
    expect(remind.draft.items[0].fields).toMatchObject([
      { label: "提醒", value: [15, 1440], text: "提前 15 分钟、提前 1 天", before_text: "准时" },
    ]);
  });

  const remind = (fields: CardField[]) => fields.find((f) => f.label === "提醒");

  it.each([
    ["明天下午三点交报告", "交报告", undefined],
    ["别忘了明天下午三点交报告", "别忘了交报告", undefined],
    ["明天下午三点提醒我交报告", "交报告", [0]],
    ["明天下午三点交报告，到点叫我", "交报告", [0]],
    ["明天下午三点交报告，别忘了提醒我", "交报告", [0]],
    ["明天下午三点交报告，提前 15 分钟提醒", "交报告", [15]],
    ["明天下午三点交报告提前半小时提醒我", "交报告", [30]],
    ["明天下午三点交报告，不用提醒", "交报告", []],
    ["明天下午三点交报告不提醒", "交报告", []],
    ["明天下午三点交报告不需要提醒", "交报告", []],
    ["明天下午三点交报告，取消提醒", "交报告", []],
    ["提醒我买牛奶", "买牛奶", undefined],
  ])("C7 新建时的提醒：%s", async (said, title, reminders) => {
    const store = memoryStore();
    const api = createFakeClient({ now, delay: async () => {}, store });
    const { draft } = await items(api, request(said));
    expect(draft.items).toMatchObject([{ verb: "新建", title }]);
    const [item] = draft.items;
    expect(remind(item.fields)?.value).toEqual(reminders);
    if (reminders?.length === 0) expect(remind(item.fields)?.text).toBe("不提醒");
    // 「打开面板」带过去的也一样
    const link = parseLink(item.url!);
    expect(link && "reminders" in link ? link.reminders : []).toEqual(reminders ?? []);
    await api.confirm(draft.draft_id, all(draft).item_ids);
    expect(await store.todos()).toMatchObject([{ title, reminders: reminders ?? [] }]);
  });

  it.each(["取消明天交报告的提醒", "交报告不用提醒了", "把交报告的提醒取消"])("C7 对已有待办清空提醒：%s", async (said) => {
    const report = fakeTodo("report", "交报告", dueAt("2026-12-26", "15:00"), [0]);
    const store = memoryStore([report]);
    const api = createFakeClient({ now, delay: async () => {}, store });
    const { draft } = await items(api, request(said));
    expect(draft.items).toMatchObject([
      { verb: "修改", target_id: "report", fields: [{ label: "提醒", value: [], text: "不提醒", before_text: "准时" }] },
    ]);
    const commit = await api.confirm(draft.draft_id, all(draft).item_ids);
    expect(await store.todos()).toEqual([{ ...report, reminders: [] }]);
    await api.undo(commit.commit_id);
    expect(await store.todos()).toEqual([report]);
  });

  it("C7 改期不动提醒：草稿里说过的留着，已有的卡片上不写", async () => {
    const store = memoryStore([fakeTodo("exam", "去体检", dueAt("2026-12-26"), [0])]);
    const api = createFakeClient({ now, delay: async () => {}, store });
    const { draft, id } = await items(api, request("明天下午三点交报告，提前 15 分钟提醒"));
    const moved = await items(api, request("报告改到后天，体检改到周天", id, all(draft)));
    expect(moved.draft.items.map((i) => remind(i.fields)?.value)).toEqual([[15], undefined]);
    await api.confirm(moved.draft.draft_id, all(moved.draft).item_ids);
    expect((await store.todos()).map((t) => t.reminders)).toEqual([[0], [15]]);
  });

  it("单个生日、设置修改各出一张单项卡", async () => {
    const birthday = await items(client(), request("妈妈 12 月 31 号生日，提前一天提醒我"));
    expect(birthday.draft).toMatchObject({ template: "single", items: [{ title: "妈妈生日", tag: "生日" }] });
    expect(birthday.draft.items[0].fields.map((f) => f.text)).toContain("提前 1 天 9:00");
    const setting = await items(client(), request("主题色换成湖蓝"));
    expect(setting.draft.items[0]).toMatchObject({
      object: "设置", verb: "修改", fields: [{ key: "accent", value: "#2F7FD8", before_text: "翠绿", text: "湖蓝" }],
    });
  });

  it("明说打开的直接给去处，要找的给跳转卡，代办不了的说明原因", async () => {
    const direct = await send(client(), request("打开本月的统计"));
    expect(direct.draft).toBeUndefined();
    expect(direct.events).toContainEqual({ type: "navigate", url: "aiolist://stats?scope=month", label: "统计 · 本月" });
    const own = await send(client(), request("我想自己填一个倒数日"));
    expect(own.draft).toMatchObject({ kind: "link", url: "aiolist://new/special-day?kind=countdown" });
    const key = await send(client(), request("帮我把模型密钥换成新的"));
    expect(key.draft).toMatchObject({ kind: "blocked", url: "aiolist://settings/model" });
  });

  it("查询给结果卡，不出要确认的卡片", async () => {
    const { draft, events } = await send(client(), request("这周我完成了多少"));
    expect(draft).toBeUndefined();
    expect(events).toContainEqual(expect.objectContaining({
      type: "result", result: expect.objectContaining({ headline: { value: "12", unit: "件已完成" }, url: "aiolist://stats?scope=week" }),
    }));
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
    await expect(stream.next()).rejects.toMatchObject({ code: "unreachable" });
    const { draft } = await items(api, request(prompt, first.value.session_id));
    expect(draft.items).toMatchObject([{ title: prompt }]);
    await expect(send(api, request(prompt))).rejects.toMatchObject({ code: "unreachable" });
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
    const result = await api.confirm(last.draft.draft_id, [last.draft.items[0].item_id]);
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
    await expect(api.loadSession("unknown")).rejects.toMatchObject({ code: "invalid" });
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
