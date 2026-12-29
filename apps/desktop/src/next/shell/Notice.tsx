import { useEffect, useState } from "react";
import { Presence } from "../motion";

const EVENT = "nx-notice";
const SHOW_MS = 4000;
/** 带按钮的要留出看清和点到的时间 */
const ACTION_MS = 8000;

export interface NoticeAction {
  label: string;
  run: () => void;
}
interface Message {
  text: string;
  action?: NoticeAction;
}

/** 底栏上方的一行提示，可以带一个按钮。WKWebView 不支持 alert，失败只能自己画出来。 */
export function showNotice(text: string, action?: NoticeAction): void {
  window.dispatchEvent(new CustomEvent<Message>(EVENT, { detail: { text, action } }));
}

/** 收起还没消失的那一句；已经换成别的就不动。 */
export function hideNotice(text: string): void {
  window.dispatchEvent(new CustomEvent<Message>(EVENT + "-hide", { detail: { text } }));
}

export function NoticeBody({ text, action, onDone }: Message & { onDone: () => void }) {
  return (
    <>
      <span className="min-w-0 py-2.5">{text}</span>
      {action && (
        <button
          type="button"
          onClick={() => {
            onDone();
            action.run();
          }}
          className="min-h-[44px] flex-none rounded-[18px] px-[12px] text-[14px] font-bold text-[var(--aci)] -outline-offset-2!"
        >
          {action.label}
        </button>
      )}
    </>
  );
}

export default function Notice() {
  const [message, setMessage] = useState<Message | null>(null);

  useEffect(() => {
    let timer = 0;
    const on = (e: Event) => {
      const next = (e as CustomEvent<Message>).detail;
      setMessage(next);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMessage(null), next.action ? ACTION_MS : SHOW_MS);
    };
    const off = (e: Event) => {
      const { text } = (e as CustomEvent<Message>).detail;
      setMessage((now) => (now?.text === text ? null : now));
    };
    window.addEventListener(EVENT, on);
    window.addEventListener(EVENT + "-hide", off);
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener(EVENT + "-hide", off);
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div
      role="status"
      data-keyboard-lift
      className="pointer-events-none absolute inset-x-[22px] bottom-[calc(var(--nx-nav-h)+16px)] z-50 flex justify-center"
    >
      <Presence
        as="span"
        open={!!message}
        preset="rise"
        className={`nx-soft-glass flex items-center rounded-[18px] text-[14px] leading-[1.4] ${message?.action ? "pointer-events-auto pr-1 pl-4" : "px-4"}`}
      >
        {message && <NoticeBody {...message} onDone={() => setMessage(null)} />}
      </Presence>
    </div>
  );
}
