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

  it("后端不发 done 时，返回后稍等片刻也会结束", async () => {
    const b = backend();
    const { events, done } = collect();
    await tick();
    b.push(text("好"));
    b.finish();
    await done;
    expect(events).toEqual([text("好")]);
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
