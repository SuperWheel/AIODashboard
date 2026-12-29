import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProcessView } from "./ProcessView";
import { restoreProcess, type ProcessState, type StepState } from "./process";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const thinking = (over: Partial<StepState> = {}): StepState => ({
  step_id: "s1", kind: "thinking", status: "done", elapsed_ms: 8000, text: "先查这周", at: 0, ...over,
});
const tools = (over: Partial<StepState> = {}): StepState => ({
  step_id: "s2", kind: "tools", status: "done", elapsed_ms: 900, call_count: 1, at: 0,
  calls: [{ call_id: "c1", label: "查看统计", detail: "本周统计", result: "9 件已完成", status: "done" }],
  ...over,
});
const answer: StepState = { step_id: "s3", kind: "answer", status: "done", elapsed_ms: 3000, at: 0 };

function render(steps: StepState[], status: ProcessState["status"], text?: string, open = false) {
  const state: ProcessState = { status, startedAt: 0, elapsed_ms: 12_000, steps };
  const html = renderToStaticMarkup(
    <ProcessView process={state} defaultOpen={open}>{text ? (after) => <><p>{text}</p>{after}</> : undefined}</ProcessView>
  );
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() };
}

describe("进行中", () => {
  it("思考：显示文字，不能点开", () => {
    const { html, text } = render([thinking({ status: "running" })], "running");
    expect(text).toContain("正在思考");
    expect(text).toContain("先查这周");
    expect(html).not.toContain("<button");
  });

  it("想完收成一行，可以点开", () => {
    const { html, text } = render([thinking(), tools({ status: "running" })], "running");
    expect(text).toContain("已思考 · 8 秒");
    expect(text).not.toContain("先查这周");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('aria-expanded="false"');
  });

  it("服务没有返回思考内容：只有用时，没有箭头", () => {
    const { html, text } = render([thinking({ text: undefined })], "running");
    expect(text).toContain("已思考 · 8 秒");
    expect(html).not.toContain("<button");
  });

  it("工具：参数没写完只说在查询，写完带上查什么", () => {
    const draft = tools({ status: "running", calls: [{ call_id: "d", label: "查询", status: "running" }] });
    expect(render([draft], "running").text).toContain("正在查询");
    const named = tools({
      status: "running",
      calls: [{ call_id: "c", label: "查看统计", detail: "本周统计", status: "running" }],
    });
    expect(render([named], "running").text).toContain("正在查看统计 · 本周统计");
  });

  it("工具做完写次数", () => {
    expect(render([tools({ call_count: 2 })], "running").text).toContain("已调用 2 个工具 · 1 秒");
  });
});

describe("结束后", () => {
  it("直接回答的没有过程可看，不加那一行", () => {
    expect(render([answer], "completed", "你好").text).toBe("你好");
  });

  it("停下时只有回答也写明已停止", () => {
    expect(render([answer], "stopped", "这周你").text).toBe("已停止 · 用时 12 秒 这周你");
  });

  it("停下时什么步骤也没有：说一声，不能点开", () => {
    const { text, html } = render([], "stopped");
    expect(text).toBe("已停止 · 用时 12 秒");
    expect(html).not.toContain("<button");
  });

  it("收成一行，下面是回答", () => {
    const { text, html } = render([thinking(), tools(), answer], "completed", "这周 9 件");
    expect(text).toBe("已完成 · 用时 12 秒 这周 9 件");
    expect(html).toContain('aria-expanded="false"');
  });

  it("点开后各步带内容和用时，回答下面有回答用时", () => {
    const { text } = render([thinking(), tools(), answer], "completed", "这周 9 件", true);
    expect(text).toBe(
      "已完成 · 用时 12 秒 思考 · 8 秒 先查这周 调用工具 · 1 秒 查看统计 · 本周统计 · 9 件已完成 这周 9 件 回答 · 3 秒"
    );
  });

  it("停止、截断、超出 50 次都照实写", () => {
    const { text } = render([thinking({ truncated: true }), tools({ call_count: 53 })], "stopped", undefined, true);
    expect(text).toContain("已停止 · 用时 12 秒");
    expect(text).toContain("后面的没有保存");
    expect(text).toContain("另外 52 次没有记录");
  });

  it("连着几行一样的查询合成一行，写次数", () => {
    const calls = Array.from({ length: 7 }, (_, i) => ({ call_id: String(i), label: "查询", status: "failed" as const }));
    const { text } = render([tools({ calls, call_count: 9 })], "stopped", undefined, true);
    expect(text).toMatch(/查询 ×7 另外 2 次没有记录$/);
    expect(text.match(/查询/g)).toHaveLength(1);
    expect(render([tools()], "completed", "好", true).text).not.toContain("×");
  });

  it("重开会话：点开和刚完成时一样", () => {
    const steps = [thinking(), tools(), answer].map(({ at: _, ...rest }) => rest);
    const restored = restoreProcess({ version: 1, status: "completed", elapsed_ms: 12_000, steps })!;
    expect(render(restored.steps, restored.status, "这周 9 件", true).text).toBe(
      render([thinking(), tools(), answer], "completed", "这周 9 件", true).text
    );
  });

  it("失败：过程留在屏幕上，没有完成那一行", () => {
    const { text } = render([thinking({ status: "failed" })], "failed", "连不上服务");
    expect(text).toContain("思考中断");
    expect(text).not.toContain("用时");
    expect(text).toContain("连不上服务");
  });

  it("没有任何步骤时只剩回答", () => {
    expect(render([], "completed", "你好").text).toBe("你好");
    expect(render([], "running").html).toBe("");
  });
});
