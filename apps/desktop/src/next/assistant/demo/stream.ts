import type { AssistantEvent } from "../client";
import type { ProcessStep, ToolCall } from "../process";

/** 画板 GlassStream* 的内容 */
export const STREAM_QUESTION = "这周我完成了几件事？哪天做得最多？";
const THOUGHT =
  "用户想知道这周完成了多少件，还要找出完成最多的一天。这周是 12 月 21 日到 27 日。要先查这一周已经完成的待办，再按完成的日期分到每一天，数一下哪天最多；如果有两天并列，要一起说。今天是周六，周日还没到，回答时说明";
const ANSWER = "这周你完成了 **9 件**，周三最多，有 4 件。周日还没到，今天完成的 1 件已经算进去了。";

const step = (step_id: string, kind: ProcessStep["kind"], over: Partial<ProcessStep> = {}): ProcessStep => ({
  step_id, kind, status: "running", elapsed_ms: 0, ...over,
});

/** 按画板停在某一刻；stream-live 照真实快慢从头放到尾 */
export async function* playStream(board: string, signal: AbortSignal): AsyncGenerator<AssistantEvent> {
  const live = board === "stream-live";
  const wait = (ms: number) => (live ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());
  const hold = () => new Promise<never>(() => {});
  const cut = (text: string, size: number) => text.match(new RegExp(`.{1,${size}}`, "gsu")) ?? [];
  const call: ToolCall = { call_id: "c", label: "查询待办", detail: "这周已完成", status: "running" };

  yield { type: "session", session_id: "stream" };
  await wait(900);
  yield { type: "step", step: step("think", "thinking", { elapsed_ms: live ? 0 : 6000 }) };
  for (const delta of cut(THOUGHT, 2)) {
    await wait(50);
    if (signal.aborted) return;
    yield { type: "thinking", step_id: "think", delta };
  }
  if (board === "GlassStreamThink" || board === "GlassStreamStopped") await hold();
  const thought = step("think", "thinking", { status: "done", elapsed_ms: 8000 });
  yield { type: "step", step: thought };
  yield { type: "step", step: step("tool", "tools", { calls: [{ call_id: "c", label: "查询", status: "running" }], call_count: 1 }) };
  await wait(600);
  yield { type: "step", step: step("tool", "tools", { calls: [call], call_count: 1 }) };
  if (board === "GlassStreamTool") await hold();
  await wait(900);
  const tool = step("tool", "tools", { status: "done", elapsed_ms: 1000, calls: [{ ...call, result: "9 条", status: "done" }], call_count: 1 });
  yield { type: "step", step: tool };
  await wait(1200);
  yield { type: "step", step: step("answer", "answer") };
  for (const [i, delta] of cut(ANSWER, 2).entries()) {
    await wait(60);
    if (signal.aborted) return;
    if (board === "GlassStreamAnswer" && i === 9) await hold();
    yield { type: "text", delta };
  }
  const steps = [{ ...thought, text: `${THOUGHT}周日的数字是空的。` }, tool, step("answer", "answer", { status: "done", elapsed_ms: 3000 })];
  yield { type: "process", steps, process: { version: 1, status: "completed", elapsed_ms: 12_000, steps } };
}
