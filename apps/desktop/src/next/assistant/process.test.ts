import { describe, expect, it, vi } from "vitest";
import {
  applyProcess,
  createThinkingBuffer,
  formatElapsed,
  mergeCalls,
  processHasContent,
  restoreProcess,
  settleProcess,
  startProcess,
  stepElapsed,
  type ProcessEvent,
  type ProcessStep,
  type ToolCall,
} from "./process";

const step = (over: Partial<ProcessStep> = {}): ProcessStep => ({
  step_id: "s1",
  kind: "thinking",
  status: "running",
  elapsed_ms: 0,
  ...over,
});
const play = (...events: ProcessEvent[]) =>
  events.reduce((state, event, i) => applyProcess(state, event, i * 1000), startProcess(0));

describe("用时", () => {
  it("取整秒，不足一秒算一秒，满一分钟分开写", () => {
    expect([0, 300, 1499, 8400, 59_600, 60_000, 65_000].map(formatElapsed)).toEqual([
      "1 秒", "1 秒", "1 秒", "8 秒", "1 分", "1 分", "1 分 5 秒",
    ]);
  });

  it("进行中自己走，结束后只认 Rust 给的数", () => {
    const running = play({ type: "step", step: step({ elapsed_ms: 2000 }) }).steps[0];
    expect(stepElapsed(running, 3500)).toBe(5500);
    const done = play({ type: "step", step: step({ status: "done", elapsed_ms: 2000 }) }).steps[0];
    expect(stepElapsed(done, 99_000)).toBe(2000);
  });
});

describe("重复的工具行", () => {
  const call = (label: string, over: Partial<ToolCall> = {}): ToolCall => ({ call_id: label, label, status: "done", ...over });
  const merged = (...calls: ToolCall[]) => mergeCalls(calls).map(({ call: c, times }) => [c.label, c.detail, c.result, times]);

  it("连着写得一样的合成一行并记次数，状态不同也算一样", () => {
    expect(merged(call("查询"), call("查询", { status: "failed" }), call("查询", { detail: "" }))).toEqual([["查询", undefined, undefined, 3]]);
  });

  it("查的内容或结果不同就分开，中间隔着别的也不合", () => {
    expect(merged(
      call("查询", { detail: "今天" }), call("查询", { detail: "今天", result: "3 条" }), call("查询"), call("整理卡片"), call("查询"),
    ).map((row) => row[3])).toEqual([1, 1, 1, 1, 1]);
    expect(merged()).toEqual([]);
  });
});

describe("过程事件", () => {
  it("思考文字追加到对应的步骤，之后的步骤事件不会把它清掉", () => {
    const state = play(
      { type: "step", step: step() },
      { type: "thinking", step_id: "s1", delta: "先查" },
      { type: "thinking", step_id: "s1", delta: "这周" },
      { type: "step", step: step({ status: "done", elapsed_ms: 8000 }) }
    );
    expect(state.steps).toHaveLength(1);
    expect(state.steps[0]).toMatchObject({ text: "先查这周", status: "done", elapsed_ms: 8000 });
  });

  it("不认识的步骤编号不影响现有内容", () => {
    const before = play({ type: "step", step: step() });
    expect(applyProcess(before, { type: "thinking", step_id: "s9", delta: "x" }, 0)).toBe(before);
  });

  it("回答始终排在最后", () => {
    const state = play(
      { type: "step", step: step({ step_id: "s1", kind: "answer" }) },
      { type: "step", step: step({ step_id: "s2", kind: "tools" }) }
    );
    expect(state.steps.map((s) => s.kind)).toEqual(["tools", "answer"]);
  });

  it("重试时整份替换，作废的思考不留下", () => {
    const state = play(
      { type: "step", step: step() },
      { type: "thinking", step_id: "s1", delta: "作废" },
      { type: "process", steps: [] },
      { type: "step", step: step({ step_id: "s2" }) },
      { type: "thinking", step_id: "s2", delta: "重来" }
    );
    expect(state.steps.map((s) => s.text)).toEqual(["重来"]);
    expect(state.status).toBe("running");
  });

  it("最后一份带总用时和完成状态", () => {
    const steps = [step({ status: "done", elapsed_ms: 8000, text: "想好了" })];
    const state = play({
      type: "process",
      steps,
      process: { version: 1, status: "completed", elapsed_ms: 12_000, steps },
    });
    expect(state).toMatchObject({ status: "completed", elapsed_ms: 12_000 });
    expect(state.steps[0].text).toBe("想好了");
  });
});

describe("界面自己收尾", () => {
  it("停止后收不到最后一份，用本地时间补齐", () => {
    const state = settleProcess(play({ type: "step", step: step({ elapsed_ms: 500 }) }), "stopped", 4000);
    expect(state).toMatchObject({ status: "stopped", elapsed_ms: 4000 });
    expect(state.steps[0]).toMatchObject({ status: "stopped", elapsed_ms: 4500 });
  });

  it("没做完的工具一起停下", () => {
    const calls = [{ call_id: "c1", label: "查看统计", status: "running" as const }];
    const state = settleProcess(play({ type: "step", step: step({ kind: "tools", calls }) }), "failed", 1000);
    expect(state.steps[0].calls?.[0].status).toBe("failed");
  });

  it("已经结束的不再改", () => {
    const steps: ProcessStep[] = [];
    const done = play({ type: "process", steps, process: { version: 1, status: "completed", elapsed_ms: 9, steps } });
    expect(settleProcess(done, "stopped", 5000)).toBe(done);
  });
});

describe("从会话记录还原", () => {
  const steps = [
    step({ status: "done", elapsed_ms: 8000, text: "想好了" }),
    step({ step_id: "s2", kind: "answer", status: "done", elapsed_ms: 3000 }),
  ];

  it("和刚完成时一样", () => {
    const live = play({ type: "process", steps, process: { version: 1, status: "completed", elapsed_ms: 12_000, steps } });
    const strip = ({ steps, status, elapsed_ms }: NonNullable<ReturnType<typeof restoreProcess>>) => ({
      status, elapsed_ms, steps: steps.map(({ at: _, ...rest }) => rest),
    });
    const stored = restoreProcess({ version: 1, status: "completed", elapsed_ms: 12_000, steps });
    expect(strip(stored!)).toEqual(strip(live));
  });

  it("停下的仍是停下", () => {
    expect(restoreProcess({ version: 1, status: "stopped", elapsed_ms: 5000, steps })?.status).toBe("stopped");
  });

  it("旧会话没有记录，或者版本读不懂，都当作没有", () => {
    expect(restoreProcess(undefined)).toBeUndefined();
    expect(restoreProcess(null)).toBeUndefined();
    expect(restoreProcess({ version: 2, status: "completed", elapsed_ms: 1, steps: [] } as never)).toBeUndefined();
  });
});

describe("停下时留不留", () => {
  it("有思考内容或调过工具才算有东西", () => {
    expect(processHasContent(play({ type: "step", step: step() }))).toBe(false);
    expect(processHasContent(play({ type: "step", step: step({ text: "想" }) }))).toBe(true);
    const calls = [{ call_id: "c", label: "查询", status: "done" as const }];
    expect(processHasContent(play({ type: "step", step: step({ kind: "tools", calls }) }))).toBe(true);
    expect(processHasContent(undefined)).toBe(false);
  });
});

describe("思考内容按帧合并", () => {
  function setup() {
    const frames: (() => void)[] = [];
    const cancel = vi.fn();
    const flush = vi.fn();
    const buffer = createThinkingBuffer(flush, { request: (run) => frames.push(run), cancel });
    return { frames, cancel, flush, buffer };
  }

  it("一帧里来 2000 段只更新一次，字不丢", () => {
    const { frames, flush, buffer } = setup();
    for (let i = 0; i < 2000; i++) buffer.push("s1", "字");
    expect(flush).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    frames[0]();
    expect(flush).toHaveBeenCalledExactlyOnceWith("s1", "字".repeat(2000));
  });

  it("换步骤时先交出上一步的", () => {
    const { frames, flush, buffer } = setup();
    buffer.push("s1", "甲");
    buffer.push("s2", "乙");
    expect(flush).toHaveBeenLastCalledWith("s1", "甲");
    frames[frames.length - 1]();
    expect(flush).toHaveBeenLastCalledWith("s2", "乙");
  });

  it("别的事件到来前能立刻交出，之后那一帧不重复交", () => {
    const { flush, cancel, buffer } = setup();
    buffer.push("s1", "甲");
    buffer.flush();
    buffer.flush();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("作废时丢掉没交出的", () => {
    const { flush, buffer } = setup();
    buffer.push("s1", "甲");
    buffer.drop();
    buffer.flush();
    expect(flush).not.toHaveBeenCalled();
  });
});
