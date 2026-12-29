import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronTurn, Collapse } from "../motion";
import { formatElapsed, mergeCalls, stepElapsed, type ProcessState, type StepState, type ToolCall } from "./process";
import "./process.css";

const PATHS = {
  think: ["M12 3.5c.6 4.5 3.5 7.400 8.5 8.500-5 1.100-7.900 4-8.5 8.500-.6-4.500-3.500-7.400-8.5-8.500 5-1.100 7.900-4 8.500-8.500z"],
  tool: ["M5 8l4 4-4 4", "M12.5 16H19"],
  check: ["M5 12.5l4.500 4.500L19 7.500"],
  down: ["M6 9l6 6 6-6"],
} as const;

function Glyph({ name, size, weight }: { name: keyof typeof PATHS; size: number; weight: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" className="flex-none">
      {PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

const Spinner = () => (
  <svg aria-hidden="true" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={2.6} strokeLinecap="round" className="as-spin flex-none">
    <circle cx="12" cy="12" r="8" opacity="0.22" />
    <path d="M12 4a8 8 0 0 1 8 8" />
  </svg>
);

/** 正在出字的位置。跟在最后一个字后面，不能换到下一行单独占着 */
export const Caret = ({ height }: { height: number }) => (
  <span aria-hidden="true" className="ml-[1px] inline-block w-[2px] rounded-[1px] bg-[var(--as-ac)] align-[-3px]" style={{ height }} />
);

const Turn = ({ open }: { open: boolean }) => (
  <ChevronTurn open={open} className="text-[#9AA0AB]"><Glyph name="down" size={14} weight={2.4} /></ChevronTurn>
);

function Seconds({ step }: { step: StepState }) {
  const [now, setNow] = useState(() => performance.now());
  const running = step.status === "running";
  useEffect(() => {
    if (!running) return;
    setNow(performance.now());
    const timer = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, [running, step.at]);
  return <span className="as-num flex-none text-[13px] text-[#8A909C]">· {formatElapsed(stepElapsed(step, now))}</span>;
}

function Thought({ text, live, truncated }: { text: string; live: boolean; truncated?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const edges = () => {
    const el = box.current;
    if (!el) return;
    el.toggleAttribute("data-above", el.scrollTop > 1);
    el.toggleAttribute("data-below", el.scrollHeight - el.clientHeight - el.scrollTop > 1);
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    edges();
  }, [text, live]);
  return (
    <div ref={box} onScroll={edges} data-live={live || undefined} className="as-thought mt-[4px]">
      <p className="m-0 break-words whitespace-pre-wrap">
        {text}
        {live && <Caret height={16} />}
      </p>
      {truncated && <p className="m-0 text-[13px] text-[#8A909C]">后面的没有保存</p>}
    </div>
  );
}

function Calls({ calls, count }: { calls: ToolCall[]; count: number }) {
  return (
    <div className="mt-[4px] text-[14px] leading-[21px] text-[rgb(74_82_98/0.64)]">
      {mergeCalls(calls).map(({ call, times }) => (
        <p key={call.call_id} className="m-0 break-words">
          <span className="text-[#4A5262]">{call.label}</span>
          {call.detail && ` · ${call.detail}`}
          {call.result && <> · <span className="as-num">{call.result}</span></>}
          {times > 1 && <span className="as-num"> ×{times}</span>}
        </p>
      ))}
      {count > calls.length && <p className="m-0">另外 {count - calls.length} 次没有记录</p>}
    </div>
  );
}

const countOf = (step: StepState) => step.call_count ?? step.calls?.length ?? 0;
/** 几个工具同时在做时，写最后开始的那个 */
const currentCall = (step: StepState) => step.calls?.filter((c) => c.status === "running").pop();

function titleOf(step: StepState, finished: boolean): string {
  const thinking = step.kind === "thinking";
  if (step.status === "running") return thinking ? "正在思考" : `正在${currentCall(step)?.label ?? "查询"}`;
  if (step.status !== "done") return thinking ? "思考中断" : "工具中断";
  if (finished) return thinking ? "思考" : "调用工具";
  return thinking ? "已思考" : `已调用 ${countOf(step)} 个工具`;
}

function Rail({ children, line }: { children: ReactNode; line: boolean }) {
  return (
    <div className="flex w-[24px] flex-none flex-col items-center">
      {children}
      {line && <span aria-hidden="true" className="my-[4px] w-[1.5px] flex-1 rounded-[1px] bg-[rgb(20_24_33/0.09)]" />}
    </div>
  );
}

function StepRow({ step, line, finished }: { step: StepState; line: boolean; finished: boolean }) {
  const running = step.status === "running";
  // 生成中做完就收起，整轮结束后点开则全部展开。两个阶段各记各的
  const [picked, setPicked] = useState<{ finished: boolean; open: boolean } | null>(null);
  const open = picked?.finished === finished ? picked.open : finished;
  const thinking = step.kind === "thinking";
  const expandable = !running && (thinking ? !!step.text : countOf(step) > 0);
  const live = running && thinking;
  const detail = running && !thinking ? currentCall(step)?.detail : undefined;
  const head = (
    <>
      <span className={`flex-none font-semibold ${running ? "text-[#141821]" : "text-[#4A5262]"}`}>{titleOf(step, finished)}</span>
      {running && !thinking
        ? detail && <span className="min-w-0 truncate leading-[1.4] text-[rgb(74_82_98/0.64)]">· {detail}</span>
        : <Seconds step={step} />}
    </>
  );
  const row = "flex h-[24px] max-w-full items-center gap-[6px] text-[14px] leading-none";
  return (
    <div className="flex gap-[10px]">
      <Rail line={line}>
        <span aria-hidden="true" className="as-node" data-running={running || undefined}>
          {running ? <Spinner /> : <Glyph name={thinking ? "think" : "tool"} size={13} weight={thinking ? 2.2 : 2.4} />}
        </span>
      </Rail>
      <div className={`min-w-0 flex-1 ${line ? "pb-[12px]" : ""}`}>
        {expandable ? (
          // 一行只有 24px 高，上下各多 6px 好点
          <button type="button" aria-expanded={open} onClick={() => setPicked({ finished, open: !open })}
            className={`${row} relative border-0 bg-transparent p-0 after:absolute after:-inset-x-[8px] after:-inset-y-[6px]`}>
            {head}
            <Turn open={open} />
          </button>
        ) : (
          <div className={row}>{head}</div>
        )}
        {thinking ? (
          <Collapse open={!!step.text && (live || open)}>
            <Thought text={step.text ?? ""} live={live} truncated={step.truncated} />
          </Collapse>
        ) : (
          <Collapse open={expandable && open}>
            <Calls calls={step.calls ?? []} count={countOf(step)} />
          </Collapse>
        )}
      </div>
    </div>
  );
}

/**
 * 助手这一轮的过程。children 画回答那一行，参数是要放在回答下面的「回答 · N 秒」。
 * 对话区是会朗读新内容的 log，过程这块关掉朗读，只报步骤的变化，不逐字念思考。
 */
export function ProcessView({ process, children, defaultOpen = false }: {
  process: ProcessState;
  children?(after: ReactNode): ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const { status, elapsed_ms } = process;
  const steps = process.steps.filter((s) => s.kind !== "answer");
  const answer = process.steps.find((s) => s.kind === "answer");
  const finished = status === "completed" || status === "stopped";
  // 直接回答的没有过程可看；停下的总要说一声
  const headed = finished && (steps.length > 0 || status === "stopped");
  const expandable = steps.length > 0 || (!!answer && !!children);
  const current = steps.find((s) => s.status === "running");
  if (!steps.length && !headed && !children) return null;
  const head = (
    <>
      <span className="flex w-[24px] items-center justify-center text-[var(--as-aci)]">
        {status === "stopped"
          ? <span aria-hidden="true" className="size-[9px] rounded-[2.5px] bg-current" />
          : <Glyph name="check" size={14} weight={2.8} />}
      </span>
      <span>{status === "stopped" ? "已停止" : "已完成"} · 用时 <span className="as-num">{formatElapsed(elapsed_ms)}</span></span>
    </>
  );
  const headRow = "as-fade relative mb-[8px] ml-[6px] flex h-[28px] items-center gap-[6px] text-[13px] leading-none font-semibold text-[#646B78]";
  return (
    <div>
      {current && <span role="status" className="sr-only">{titleOf(current, false)}</span>}
      {headed && (expandable ? (
        <button type="button" data-part aria-expanded={open} onClick={() => setOpen(!open)}
          className={`${headRow} border-0 bg-transparent p-0 after:absolute after:-inset-[8px]`}>
          {head}
          <Turn open={open} />
        </button>
      ) : (
        <div data-part className={headRow}>{head}</div>
      ))}
      {steps.length > 0 && (
        <section data-part aria-live="off" aria-label={status === "running" ? "助手正在做什么" : "助手做了什么"} className="px-[6px]">
          <Collapse open={!finished || open}>
            {steps.map((step, i) => (
              <StepRow key={step.step_id} step={step} finished={finished} line={i < steps.length - 1 || !!children} />
            ))}
          </Collapse>
        </section>
      )}
      {children?.(answer && headed && (
        <Collapse open={open}>
          <p className="as-num mt-[6px] mb-0 text-[13px] leading-none text-[#8A909C]">回答 · {formatElapsed(answer.elapsed_ms)}</p>
        </Collapse>
      ))}
    </div>
  );
}
