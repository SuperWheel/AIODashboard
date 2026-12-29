/** 助手这一轮做了什么：思考、工具、回答。形状与 Rust 的 process_log 一致，见 openspec 017。 */
export interface ToolCall {
  call_id: string;
  label: string;
  detail?: string;
  result?: string;
  status: "running" | "done" | "failed";
}

export interface ProcessStep {
  step_id: string;
  kind: "thinking" | "tools" | "answer";
  status: "running" | "done" | "failed" | "stopped";
  elapsed_ms: number;
  /** 只有思考有，而且要服务返回了内容 */
  text?: string;
  truncated?: boolean;
  calls?: ToolCall[];
  /** 明细只留前 50 条，次数照实记 */
  call_count?: number;
}

export interface Process {
  version: 1;
  status: "completed" | "stopped";
  elapsed_ms: number;
  steps: ProcessStep[];
}

export type ProcessEvent =
  | { type: "step"; step: ProcessStep }
  | { type: "thinking"; step_id: string; delta: string }
  | { type: "process"; steps: ProcessStep[]; process?: Process };

/** at 是收到它的时刻，进行中的秒数从这里接着走 */
export type StepState = ProcessStep & { at: number };

export interface ProcessState {
  status: "running" | "completed" | "stopped" | "failed";
  startedAt: number;
  elapsed_ms: number;
  steps: StepState[];
}

export const startProcess = (now: number): ProcessState => ({
  status: "running",
  startedAt: now,
  elapsed_ms: 0,
  steps: [],
});

/** 先说了句话又去查资料时，回答比工具先出现，但它始终显示在最后 */
const answerLast = (steps: StepState[]) => [
  ...steps.filter((s) => s.kind !== "answer"),
  ...steps.filter((s) => s.kind === "answer"),
];

export function applyProcess(state: ProcessState, event: ProcessEvent, now: number): ProcessState {
  if (event.type === "process") {
    return {
      ...state,
      steps: answerLast(event.steps.map((step) => ({ ...step, at: now }))),
      ...(event.process && { status: event.process.status, elapsed_ms: event.process.elapsed_ms }),
    };
  }
  const id = event.type === "step" ? event.step.step_id : event.step_id;
  const old = state.steps.find((s) => s.step_id === id);
  if (event.type === "thinking") {
    if (!old) return state;
    const next = { ...old, text: (old.text ?? "") + event.delta };
    return { ...state, steps: state.steps.map((s) => (s === old ? next : s)) };
  }
  // 步骤事件不带思考全文，沿用已经拼好的
  const next: StepState = { ...event.step, text: event.step.text ?? old?.text, at: now };
  const steps = old ? state.steps.map((s) => (s === old ? next : s)) : [...state.steps, next];
  return { ...state, steps: answerLast(steps) };
}

/** 重开会话时还原。0.0.3.1 之前的回复没有记录，不补造；读不懂的版本也当作没有 */
export function restoreProcess(stored: Process | null | undefined): ProcessState | undefined {
  if (stored?.version !== 1) return undefined;
  return applyProcess(startProcess(0), { type: "process", steps: stored.steps, process: stored }, 0);
}

/** 连着几次写出来一模一样的合成一行，times 是次数。中间隔着别的就不合 */
export function mergeCalls(calls: ToolCall[]): { call: ToolCall; times: number }[] {
  const rows: { call: ToolCall; times: number }[] = [];
  for (const call of calls) {
    const last = rows[rows.length - 1];
    const same = last && (["label", "detail", "result"] as const).every((key) => (last.call[key] || "") === (call[key] || ""));
    if (same) last.times += 1;
    else rows.push({ call, times: 1 });
  }
  return rows;
}

/** 停下时有没有值得留的内容。只等了一会儿不算 */
export const processHasContent = (state: ProcessState | undefined) =>
  !!state?.steps.some((s) => s.text || s.calls?.length);

export const stepElapsed = (step: StepState, now: number) =>
  step.elapsed_ms + (step.status === "running" ? Math.max(0, now - step.at) : 0);

/** 停止或断开后收不到最后一份 process，由界面自己收尾 */
export function settleProcess(state: ProcessState, status: Exclude<ProcessState["status"], "running">, now: number): ProcessState {
  if (state.status !== "running") return state;
  return {
    ...state,
    status,
    elapsed_ms: now - state.startedAt,
    steps: state.steps.map((step) =>
      step.status === "running"
        ? {
            ...step,
            status: status === "completed" ? "done" : status,
            elapsed_ms: stepElapsed(step, now),
            calls: step.calls?.map((c) => (c.status === "running" ? { ...c, status: status === "completed" ? "done" : "failed" } : c)),
          }
        : step
    ),
  };
}

export function formatElapsed(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (!minutes) return `${seconds} 秒`;
  return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
}

interface Frames {
  request(run: () => void): number;
  cancel(id: number): void;
}

/** 思考内容来得很密，一帧最多交出一次。其他事件处理之前要先 flush，保持先后次序。 */
export function createThinkingBuffer(
  onFlush: (step_id: string, delta: string) => void,
  frames: Frames = { request: (run) => requestAnimationFrame(run), cancel: (id) => cancelAnimationFrame(id) }
) {
  let step = "";
  let text = "";
  let frame: number | null = null;
  const take = () => {
    if (frame !== null) frames.cancel(frame);
    frame = null;
    const out = text;
    text = "";
    return out;
  };
  const flush = () => {
    const out = take();
    if (out) onFlush(step, out);
  };
  return {
    push(step_id: string, delta: string) {
      if (step_id !== step) flush();
      step = step_id;
      text += delta;
      frame ??= frames.request(() => {
        frame = null;
        flush();
      });
    },
    flush,
    drop: () => void take(),
  };
}
