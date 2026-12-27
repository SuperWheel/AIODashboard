import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Presence } from "../motion";
import { BlockedCard, ItemsCard, JumpCard, ResultView } from "./Cards";
import type { Recipient } from "./client";
import type { AssistantController } from "./controller";
import { fitCount } from "./layout";
import { OrbAvatar } from "./Orb";
import { linkLabel } from "./format";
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

export function Intro({ grow, recipient, onPick }: { grow: number; recipient?: Recipient; onPick(text: string): void }) {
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
        {recipient && (
          <p className="mt-[8px] mb-0 text-[13px] leading-[1.5] text-[#646B78]">
            你说的话{recipient.todos && "，还有近期待办的标题和日期，"}会发给「{recipient.service}」。
          </p>
        )}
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

/** 头像旁的那一行。出卡片时模型可以不说话，这时按卡片补一句。 */
function lineOf({ text, status, draft, results, opened }: AssistantMessage, now: Date): string {
  if (opened) return `已打开${linkLabel(opened, now)}。`;
  if (text || status !== "done") return text;
  if (draft?.draft.kind === "items") return "梳理好了，看看对不对。";
  if (draft?.draft.kind === "link") return "点一下就能过去。";
  if (draft?.draft.kind === "blocked") return "这件事我代办不了。";
  // 卡片被后来的替换掉了，这一条又没有别的话
  return results.length > 0 ? "" : "这张卡片后来重新梳理过。";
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
  const { id, status, draft, results, error } = message;
  const items = draft?.draft.kind === "items" ? draft : null;
  const locked = replying && items?.phase === "pending";
  const text = lineOf(message, now);
  const action = "-my-[10px] px-[8px] py-[10px] font-semibold text-[var(--as-aci)]";
  return (
    <>
      {(text || error || status === "thinking" || !results.length) && <div className="flex items-start gap-[8px] px-[6px] pt-[2px]">
        <OrbAvatar size={24} />
        {status === "thinking" ? (
          <Thinking />
        ) : (
          <div className="flex min-w-0 flex-col gap-[4px] text-[16px] leading-[1.45]">
            {text && <p className="m-0 break-words whitespace-pre-wrap select-text">{text}</p>}
            {error && (
              <p role="alert" className="m-0">
                {error.text}
                {error.fix && (
                  <button type="button" onClick={() => controller.follow(error.fix!.url)} className={action}>
                    {error.fix.label}
                  </button>
                )}
                {last && (
                  <button type="button" onClick={() => controller.retry(id)} className={action}>
                    重试
                  </button>
                )}
              </p>
            )}
          </div>
        )}
      </div>}
      {results.map((result) => (
        <Presence key={result.result_id} open appear preset="rise" className="flex-none">
          <ResultView result={result} now={now} titled={!text || results.length > 1} onFollow={controller.follow} />
        </Presence>
      ))}
      {draft && (
        <Presence key={draft.draft.draft_id} open appear preset="rise" className="flex-none">
          {draft.draft.kind === "link" ? (
            <JumpCard draft={draft.draft} now={now} onFollow={controller.follow} />
          ) : draft.draft.kind === "blocked" ? (
            <BlockedCard draft={draft.draft} onFollow={controller.follow} />
          ) : (
            // React 18 的类型里还没有 inert
            <div {...(locked ? { inert: "" } : {})} style={{ opacity: locked && !last ? 0.55 : 1, transition: "opacity 160ms ease" }}>
              <ItemsCard
                state={draft}
                now={now}
                undoable={undoable}
                onToggle={(item) => controller.toggleItem(id, item)}
                onRevise={controller.revise}
                onConfirm={() => void controller.confirm(id)}
                onUndo={() => void controller.undo(id)}
                onFollow={controller.follow}
              />
            </div>
          )}
        </Presence>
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
