import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLongPress } from "../home/useLongPress";
import { Presence } from "../motion";
import { BlockedCard, ItemsCard, JumpCard, ResultView } from "./Cards";
import type { Recipient } from "./client";
import type { AssistantController } from "./controller";
import { copyText } from "./copyText";
import { fitCount } from "./layout";
import { Markdown } from "./Markdown";
import { parseMarkdown, plainText } from "./parseMarkdown";
import { MessageAttachments } from "./MessageAttachments";
import { MessageMenu } from "./MessageMenu";
import { ProcessView } from "./ProcessView";
import { OrbAvatar } from "./Orb";
import { linkLabel } from "./format";
import { groupResults } from "./groupResults";
import { isReplying, type AssistantMessage, type Message } from "./state";
import { useTextSelection } from "./useTextSelection";

/**
 * 从下往上依次浮现。序号只在出现时取一次，之后来新消息不会让旧消息重播。
 * keep：先留着这一层，等全部浮现完再撤。别的还在动时撤，重画赶不上，整张卡片会消失一两帧。
 */
function Rise({ order, keep, className, children }: { order: number; keep?: boolean; className: string; children: ReactNode }) {
  const [index] = useState(order);
  return (
    <div
      className={index <= 8 ? `as-rise ${keep ? "as-keep " : ""}${className}` : className}
      style={{ "--i": index } as React.CSSProperties}
    >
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

export function Intro({ introRef, grow, recipient, onPick }: {
  introRef: RefObject<HTMLDivElement>;
  grow: number;
  recipient?: Recipient;
  onPick(text: string): void;
}) {
  return (
    <div
      ref={introRef}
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
function lineOf({ text, status, draft, results, opened, process }: AssistantMessage, now: Date): string {
  if (opened) return `已打开${linkLabel(opened, now)}。`;
  if (text || status !== "done") return text;
  if (draft?.draft.kind === "items") return "梳理好了，看看对不对。";
  if (draft?.draft.kind === "link") return "点一下就能过去。";
  if (draft?.draft.kind === "blocked") return "这件事我代办不了。";
  // 停下时还没说话，上面那行「已停止」就够了
  if (process?.status === "stopped") return "";
  // 卡片被后来的替换掉了，这一条又没有别的话
  return results.length > 0 ? "" : "这张卡片后来重新梳理过。";
}

/** 长按一条消息的文字之后的事：菜单开着的是哪条，正在选字的是哪条 */
interface Holding {
  held: string | null;
  selecting: string | null;
  onHold(message_id: string, anchor: HTMLElement): void;
  onSelectEnd(): void;
}

/** 能长按的一段：自己发的气泡，或助手回复的那一行。卡片不在里面。 */
function Holdable({
  id,
  holding,
  anchor,
  text,
  className,
  children,
}: {
  id: string;
  holding: Holding;
  /** 菜单对着谁弹出 */
  anchor: RefObject<HTMLElement>;
  /** 「选择文本」选中的那一段 */
  text: RefObject<HTMLElement>;
  className: string;
  children: ReactNode;
}) {
  const press = useLongPress(() => {
    if (anchor.current) holding.onHold(id, anchor.current);
  });
  const selecting = holding.selecting === id;
  useTextSelection(selecting, text, holding.onSelectEnd);
  return (
    <div
      // 选字时长按归系统
      {...(selecting ? {} : press)}
      data-part
      data-held={holding.held === id || undefined}
      data-selecting={selecting || undefined}
      className={`as-msg ${className}`}
    >
      {children}
    </div>
  );
}

function UserBubble({ message, holding, read }: {
  message: Extract<Message, { role: "user" }>;
  holding: Holding;
  read: AssistantController["readAttachment"];
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  return (
    <div ref={anchor}>
      <Holdable id={message.id} holding={holding} anchor={anchor} text={text} className="">
        <div
          className="as-bubble rounded-[20px_20px_6px_20px] border border-white/90 px-[15px] py-[11px] text-[16px] leading-[1.5] break-words whitespace-pre-wrap"
          style={{ background: "color-mix(in srgb, var(--as-ac) 15%, #fff)" }}
        >
          {message.attachments && <MessageAttachments attachments={message.attachments} read={read} />}
          {message.text && <div ref={text}>{message.text}</div>}
        </div>
      </Holdable>
    </div>
  );
}

/** 复制出去的内容：界面上看到的那几句，不带按钮，也不带 Markdown 符号 */
export function messageText(message: Message, now: Date): string {
  if (message.role === "user") return message.text;
  const line = lineOf(message, now);
  const said = line === message.text ? plainText(parseMarkdown(line, message.status === "streaming")) : line;
  return [said, message.error?.text].filter(Boolean).join("\n");
}

function Reply({
  message,
  last,
  still,
  replying,
  undoable,
  now,
  controller,
  holding,
}: {
  message: AssistantMessage;
  last: boolean;
  /** 打开会话时就在的，已有的卡片跟着整条消息浮现 */
  still: boolean;
  /** 助手正在回复。等确认的卡片可能马上被替换，这时不能操作 */
  replying: boolean;
  undoable: boolean;
  now: Date;
  controller: AssistantController;
  holding: Holding;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  // 只有打开时就在的卡片不单独浮现，后来出的照常
  const [settled] = useState(() => new Set(still ? [...groupResults(message.results).map((g) => g.kind), message.draft?.draft.draft_id] : []));
  const words = useRef<HTMLDivElement>(null);
  const { id, status, draft, results, error } = message;
  const groups = useMemo(() => groupResults(results), [results]);
  const items = draft?.draft.kind === "items" ? draft : null;
  const locked = replying && items?.phase === "pending";
  const text = lineOf(message, now);
  const action = "select-none -my-[10px] px-[8px] py-[10px] font-semibold text-[var(--as-aci)]";
  const { process } = message;
  const steps = process?.steps ?? [];
  // 有过程时头像在连线的末端，和上面的节点对齐
  const row = `flex items-start px-[6px] ${steps.length ? "gap-[10px]" : "gap-[8px] pt-[2px]"}`;
  const waiting = status === "thinking" && !text && !steps.some((step) => step.status === "running");
  const spoken = status !== "thinking" && (text || error || (!results.length && process?.status !== "stopped"));
  const answer = waiting
    ? () => (
        <div data-part className={row}>
          <OrbAvatar size={24} />
          <Thinking />
        </div>
      )
    : spoken
      ? (after: ReactNode) => (
          <Holdable id={id} holding={holding} anchor={anchor} text={words} className={`as-reply-line relative ${row}`}>
            {/* 菜单的左边对着文字，不对着头像 */}
            <span ref={anchor} aria-hidden="true" className="pointer-events-none absolute -inset-y-[8px] left-[34px] w-0" />
            <OrbAvatar size={24} />
            <div className="min-w-0 flex-1">
              <div ref={words} className="flex min-w-0 flex-col gap-[4px] text-[16px] leading-[1.45]">
                {/* 界面自己补的那句不是模型写的，照原样显示 */}
                {text && (text === message.text ? (
                  <Markdown source={text} open={status === "streaming" || process?.status === "stopped"} caret={steps.some((step) => step.kind === "answer" && step.status === "running")} onBrowse={controller.browse} />
                ) : (
                  <p className="m-0 break-words whitespace-pre-wrap">{text}</p>
                ))}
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
              {after}
            </div>
          </Holdable>
        )
      : undefined;
  return (
    <>
      {steps.length || process?.status === "stopped"
        ? <ProcessView process={process!}>{answer}</ProcessView>
        : answer?.(null)}
      {groups.map((group) => (
        <Presence key={group.kind} data-part open appear={!settled.has(group.kind)} preset="rise" className="flex-none">
          <ResultView results={group.results} now={now} titled={!text || groups.length > 1} onFollow={controller.follow} />
        </Presence>
      ))}
      {draft && (
        <Presence key={draft.draft.draft_id} data-part open appear={!settled.has(draft.draft.draft_id)} preset="rise" className="flex-none">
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
  const replying = isReplying(messages);
  // 打开会话时已有的消息
  const [opened] = useState(() => new Set(messages.map((m) => m.id)));
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    // 最后一条 680 毫秒浮现完，再留一点空当
    const timer = setTimeout(() => setEntering(false), 1000);
    return () => clearTimeout(timer);
  }, []);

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

  // 重进会话时，屏外和超过一屏的消息直接显示，避免给长正文单独分配动画层。
  useLayoutEffect(() => {
    const log = scroller.current;
    const list = log?.firstElementChild;
    if (!log || !list) return;
    const height = log.clientHeight;
    const top = log.scrollTop;
    const rows = Array.from(list.querySelectorAll<HTMLElement>(":scope > .as-rise"));
    const skip = rows.filter(row => row.offsetHeight > height || row.offsetTop + row.offsetHeight <= top);
    for (const row of skip) {
      row.style.animation = "none";
      row.style.willChange = "auto";
    }
  }, []);

  // 步骤展开收起有动画，高度在两次消息之间也会变。回复结束后不跟，免得点开旧过程时画面跑掉
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!replying || !el?.firstElementChild) return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [replying]);

  const [held, setHeld] = useState<string | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const heldMessage = messages.find((m) => m.id === held);
  const holding: Holding = {
    held,
    selecting,
    onHold(id, element) {
      const target = messages.find((m) => m.id === id);
      if (!target || !messageText(target, now)) return;
      anchor.current = element;
      // 键盘先收起来，菜单关掉时才不会把焦点还给输入框、又弹出键盘
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setHeld(id);
    },
    onSelectEnd: () => setSelecting(null),
  };
  const closeMenu = () => setHeld(null);
  async function copy() {
    closeMenu();
    if (heldMessage && !(await copyText(messageText(heldMessage, now)))) controller.notify("没能复制，可以用「选择文本」再试");
  }

  const mask = "linear-gradient(180deg, transparent 0, #000 70px)";
  return (
    <>
      <div
        className="as-log-clip absolute inset-x-0 top-[96px] bottom-[60px] overflow-clip"
        style={{ WebkitMaskImage: mask, maskImage: mask }}
      >
        <div
          ref={scroller}
          role="log"
          aria-label="和助手的对话"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
          data-menu={held !== null || undefined}
          className="as-log as-scroll absolute inset-0 overflow-y-auto overscroll-contain"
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
                keep={entering && opened.has(m.id)}
                className={m.role === "user" ? "max-w-[80%] self-end" : "flex flex-col gap-[12px]"}
              >
                {m.role === "user" ? (
                  <UserBubble message={m} holding={holding} read={controller.readAttachment} />
                ) : (
                  <Reply
                    message={m}
                    last={m.id === last.id}
                    still={opened.has(m.id)}
                    replying={replying}
                    undoable={i >= latestItems}
                    now={now}
                    controller={controller}
                    holding={holding}
                  />
                )}
              </Rise>
            ))}
          </div>
        </div>
      </div>
      <MessageMenu
        open={heldMessage !== undefined}
        anchor={anchor}
        side={heldMessage?.role ?? "assistant"}
        onCopy={() => void copy()}
        onSelect={() => {
          closeMenu();
          setSelecting(held);
        }}
        onClose={closeMenu}
      />
    </>
  );
}
