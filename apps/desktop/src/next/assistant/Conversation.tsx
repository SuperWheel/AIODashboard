import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AssistantController } from "./controller";
import { DraftCard } from "./DraftCard";
import { fitCount } from "./layout";
import { OrbAvatar } from "./Orb";
import type { AssistantMessage, Message } from "./state";

/** 从下往上依次浮现。序号只在出现时取一次，之后来新消息不会让旧消息重播。 */
function Rise({ order, className, children }: { order: number; className: string; children: ReactNode }) {
  const [index] = useState(() => Math.min(order, 8));
  return (
    <div className={`as-rise ${className}`} style={{ "--i": index } as React.CSSProperties}>
      {children}
    </div>
  );
}

const SUGGESTIONS = ["整理成待办", "建一个日程", "打开统计页"];
const SUGGESTION_GAP = 9;

function Suggestions({ onPick }: { onPick(text: string): void }) {
  const row = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(SUGGESTIONS.length);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const widths = Array.from(el.children, (child) => (child as HTMLElement).offsetWidth);
      setShown(fitCount(widths, el.clientWidth, SUGGESTION_GAP));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={row} className="flex pt-[4px]" style={{ gap: SUGGESTION_GAP }}>
      {SUGGESTIONS.map((text, i) => (
        <button
          key={text}
          type="button"
          onClick={() => onPick(text)}
          className="as-glass flex h-[44px] flex-none items-center rounded-[22px] px-[16px] text-[15px] whitespace-nowrap"
          style={i < shown ? undefined : { visibility: "hidden" }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function Intro({ grow, onPick }: { grow: number; onPick(text: string): void }) {
  return (
    <div
      className="pointer-events-none absolute right-[22px] left-[22px] flex flex-col gap-[12px] *:pointer-events-auto"
      style={{ bottom: 106 + grow }}
    >
      <Rise order={3} className="self-start">
        <OrbAvatar size={32} />
      </Rise>
      <Rise order={2} className="">
        <h2 className="m-0 text-[24px] leading-[1.25] font-bold">想到什么，直接告诉我</h2>
      </Rise>
      <Rise order={1} className="">
        <p className="m-0 text-[15px] leading-[1.55] text-[#4A5262]">
          我会整理成待办或日程，也能带你去任意页面。动手之前都会先让你确认。
        </p>
      </Rise>
      <Rise order={0} className="">
        <Suggestions onPick={onPick} />
      </Rise>
    </div>
  );
}

function Thinking() {
  return (
    <span role="img" aria-label="助手正在想" className="flex h-[24px] items-center gap-[5px]">
      {[0, 0.2, 0.4].map((delay) => (
        <span
          key={delay}
          className="size-[7px] rounded-full bg-[#8A919E]"
          style={{ animation: `as-dot 1.2s ease-in-out ${delay}s infinite` }}
        />
      ))}
    </span>
  );
}

function Reply({
  message,
  last,
  replying,
  undoable,
  now,
  controller,
}: {
  message: AssistantMessage;
  last: boolean;
  /** 助手正在回复。等确认的卡片可能马上被替换，这时不能操作 */
  replying: boolean;
  undoable: boolean;
  now: Date;
  controller: AssistantController;
}) {
  const { id, status, text, draft } = message;
  const locked = replying && draft?.phase === "pending";
  return (
    <>
      <div className="flex items-start gap-[8px] px-[6px] pt-[2px]">
        <OrbAvatar size={24} />
        {status === "thinking" ? (
          <Thinking />
        ) : status === "error" ? (
          <p className="m-0 text-[16px] leading-[1.45]">
            没连上助手。
            {last && (
              <button
                type="button"
                onClick={() => controller.retry(id)}
                className="-my-[10px] px-[8px] py-[10px] font-semibold text-[var(--as-aci)]"
              >
                重试
              </button>
            )}
          </p>
        ) : (
          <p className="m-0 min-w-0 text-[16px] leading-[1.45] break-words whitespace-pre-wrap select-text">
            {text}
          </p>
        )}
      </div>
      {draft && (
        <Rise order={0} className="flex-none">
          {/* React 18 的类型里还没有 inert */}
          <div {...(locked ? { inert: "" } : {})} style={{ opacity: locked && !last ? 0.55 : 1, transition: "opacity 160ms ease" }}>
            <DraftCard
              state={draft}
              now={now}
              undoable={undoable}
              onToggle={(item) => controller.toggleItem(id, item)}
              onRevise={controller.revise}
              onConfirm={() => void controller.confirm(id)}
              onUndo={() => void controller.undo(id)}
            />
          </div>
        </Rise>
      )}
    </>
  );
}

export function Conversation({
  messages,
  grow,
  now,
  controller,
}: {
  messages: Message[];
  /** 输入框比一行高出多少，底部多留这么多 */
  grow: number;
  now: Date;
  controller: AssistantController;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  /** 用户往上翻时不把他拽回底部；自己发了新消息则回到底部 */
  const stick = useRef(true);
  const count = useRef(0);
  const last = messages[messages.length - 1];
  const replying =
    last?.role === "assistant" && (last.status === "thinking" || last.status === "streaming");

  const latestItems = messages.reduce(
    (found, m, i) => (m.role === "assistant" && m.draft?.draft.kind === "items" ? i : found),
    -1
  );

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (messages.length !== count.current) stick.current = true;
    count.current = messages.length;
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, grow]);

  const mask = "linear-gradient(180deg, transparent 0, #000 70px)";
  return (
    <div
      ref={scroller}
      role="log"
      aria-label="和助手的对话"
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="as-scroll absolute inset-x-0 top-[96px] bottom-[60px] overflow-y-auto overscroll-contain"
      style={{ WebkitMaskImage: mask, maskImage: mask }}
    >
      <div
        className="flex min-h-full flex-col justify-end gap-[12px] px-[16px] pt-[70px]"
        style={{ paddingBottom: 40 + grow }}
        onClick={(e) => {
          if (e.target === e.currentTarget) controller.close();
        }}
      >
        {messages.map((m, i) => (
          <Rise
            key={m.id}
            order={messages.length - 1 - i}
            className={m.role === "user" ? "max-w-[80%] self-end" : "flex flex-col gap-[12px]"}
          >
            {m.role === "user" ? (
              <div
                className="rounded-[20px_20px_6px_20px] border border-white/90 px-[15px] py-[11px] text-[16px] leading-[1.5] break-words whitespace-pre-wrap select-text"
                style={{ background: "color-mix(in srgb, var(--as-ac) 15%, #fff)" }}
              >
                {m.text}
              </div>
            ) : (
              <Reply
                message={m}
                last={m.id === last.id}
                replying={replying}
                undoable={i >= latestItems}
                now={now}
                controller={controller}
              />
            )}
          </Rise>
        ))}
      </div>
    </div>
  );
}
