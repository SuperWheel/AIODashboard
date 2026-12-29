import { Channel, invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantEvent, SendRequest } from "../client";
import { tauriAssistantClient as client } from "./client";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));

const call = vi.mocked(invoke);
const request: SendRequest = { session_id: null, text: "你好", source: "typed", revises: null };
const text = (delta: string): AssistantEvent => ({ type: "text", delta });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 接住 assistant_send，由测试决定什么时候来事件、什么时候返回 */
function backend() {
  let finish!: () => void;
  let fail!: (error: unknown) => void;
  let channel!: Channel<unknown>;
  call.mockImplementation((command, args) => {
    if (command !== "assistant_send") return Promise.resolve();
    channel = (args as { onEvent: Channel<unknown> }).onEvent;
    return new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
  });
  return { push: (event: unknown) => channel.onmessage(event), finish: () => finish(), fail: (e: unknown) => fail(e) };
}

function collect(signal = new AbortController().signal) {
  const events: AssistantEvent[] = [];
  const done = (async () => {
    for await (const event of client.send(request, signal)) events.push(event);
  })();
  return { events, done };
}

describe("tauriAssistantClient", () => {
  beforeEach(() => {
    call.mockReset();
  });

  it("命令名和参数与后端约定一致", async () => {
    call.mockResolvedValue(undefined);
    await client.confirm("d", ["a"]);
    await client.undo("c");
    await client.listSessions();
    await client.loadSession("s");
    client.warm?.();
    expect(call.mock.calls).toStrictEqual([
      ["assistant_confirm", { draftId: "d", itemIds: ["a"] }],
      ["assistant_undo", { commitId: "c" }],
      ["assistant_sessions"],
      ["assistant_session_load", { sessionId: "s" }],
      ["assistant_warm"],
    ]);
  });

  it("命令先返回、事件后到也不漏，收到 done 就结束", async () => {
    const b = backend();
    const { events, done } = collect();
    await tick();
    expect(call).toHaveBeenCalledWith("assistant_send", { request, onEvent: expect.any(Channel) });
    b.push(text("好"));
    b.finish();
    await tick();
    b.push(text("的"));
    b.push({ type: "done" });
    await done;
    expect(events).toEqual([text("好"), text("的")]);
  });

  it("返回后一直没等到 done，给出已到的再说没收完整；还有事件来就接着等", async () => {
    vi.useFakeTimers();
    const b = backend();
    const { events, done } = collect();
    const outcome = done.then(() => "成功", (e) => e);
    await vi.advanceTimersByTimeAsync(0);
    b.push(text("好"));
    b.finish();
    await vi.advanceTimersByTimeAsync(4000);
    b.push(text("的"));
    await vi.advanceTimersByTimeAsync(4000);
    expect(events).toEqual([text("好"), text("的")]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await outcome).toMatchObject({ code: "unknown", message: expect.stringContaining("没有收完整") });
    vi.useRealTimers();
  });

  it("还没发出去就被取消的，不会再叫停一次", async () => {
    const b = backend();
    const first = new AbortController();
    const one = collect(first.signal);
    await tick();
    first.abort();
    const second = new AbortController();
    const two = collect(second.signal);
    second.abort();
    await Promise.all([one.done, two.done]);
    const count = (name: string) => call.mock.calls.filter(([command]) => command === name).length;
    expect([count("assistant_send"), count("assistant_cancel")]).toEqual([1, 1]);
    const three = collect();
    await tick();
    expect(count("assistant_send")).toBe(2);
    b.push({ type: "done" });
    b.finish();
    await three.done;
  });

  it("说明发给谁，用的是选中的服务和附带待办的开关", async () => {
    call.mockImplementation(async (command) =>
      command === "assistant_include_todos_get" ? false : { service_id: "b", services: [{ id: "a", name: "甲" }, { id: "b", name: "乙" }] });
    expect(await client.recipient!()).toEqual({ service: "乙", todos: false });
  });

  it("已到的事件先给出，再抛出后端的错误", async () => {
    const b = backend();
    const { events, done } = collect();
    await tick();
    b.push(text("好"));
    b.fail({ code: "timeout", message: "等太久了" });
    await expect(done).rejects.toEqual({ code: "timeout", message: "等太久了" });
    expect(events).toEqual([text("好")]);
  });

  it("中止时叫停后端并立刻结束，下一条等它停完再发", async () => {
    const b = backend();
    const abort = new AbortController();
    const first = collect(abort.signal);
    await tick();
    let stopped!: () => void;
    const send = call.getMockImplementation()!;
    call.mockImplementation((command, args) =>
      command === "assistant_cancel" ? new Promise<void>((resolve) => { stopped = resolve; }) : send(command, args),
    );
    abort.abort();
    await first.done;
    b.push(text("迟到的"));
    expect(first.events).toEqual([]);
    const sends = () => call.mock.calls.filter(([command]) => command === "assistant_send").length;
    const second = collect();
    await tick();
    expect(sends()).toBe(1);
    stopped();
    await tick();
    expect(sends()).toBe(2);
    b.push({ type: "done" });
    b.finish();
    await second.done;
  });
});

it("附件命令保留字节和编号，透传后端错误", async () => {
  call.mockReset();
  const api = client.attachments!;
  const bytes = new Uint8Array([255, 216, 0]);
  await api.capability();
  await api.probe();
  await api.consent();
  await api.addImage(bytes, "a.jpg");
  await api.addText("内容", "a.txt");
  call.mockResolvedValueOnce([255, 216, 0]);
  expect(await api.read("a")).toStrictEqual(bytes);
  const error = { code: "attachment_invalid", message: "附件不可用。" };
  call.mockRejectedValueOnce(error);
  await expect(api.remove("a")).rejects.toEqual(error);
  expect(call.mock.calls).toStrictEqual([
    ["assistant_attachment_capability"],
    ["assistant_attachment_probe"],
    ["assistant_attachment_consent"],
    ["assistant_attachment_add_image", { bytes, name: "a.jpg" }],
    ["assistant_attachment_add_text", { text: "内容", name: "a.txt" }],
    ["assistant_attachment_read", { attachmentId: "a" }],
    ["assistant_attachment_remove", { attachmentId: "a" }],
  ]);
});

it("非安卓不提供最近照片接口", () => {
  expect(client.attachments?.recentPhotos).toBeUndefined();
  expect(client.attachments?.readPhoto).toBeUndefined();
});

it("安卓按上限取最近照片，拒绝原样返回，按字符串编号取 JPEG 字节", async () => {
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14)" });
  vi.resetModules();
  try {
    const api = (await import("./client")).tauriAssistantClient.attachments!;
    call.mockReset();
    const denied = { access: "denied", photos: [] };
    const photoId = "9007199254740993";
    const granted = { access: "granted", photos: [{ photo_id: photoId, thumbnail: "data:image/jpeg;base64,/9g=", width: 3, height: 4 }] };
    call.mockResolvedValueOnce(denied).mockResolvedValueOnce(granted).mockResolvedValueOnce({ jpeg: "/9g=" });
    expect(await api.recentPhotos!(12)).toEqual(denied);
    expect(await api.recentPhotos!(4)).toEqual(granted);
    expect(await api.readPhoto!(photoId)).toEqual(new Uint8Array([255, 216]));
    expect(call.mock.calls).toEqual([
      ["assistant_attachment_recent_photos", { limit: 12 }],
      ["assistant_attachment_recent_photos", { limit: 4 }],
      ["assistant_attachment_read_photo", { photoId }],
    ]);
    const error = { code: "attachment_invalid", message: "照片已不可用，请重新选择。" };
    call.mockRejectedValueOnce(error);
    await expect(api.readPhoto!("../1")).rejects.toEqual(error);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
