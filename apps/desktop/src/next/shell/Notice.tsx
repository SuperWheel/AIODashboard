import { useEffect, useState } from "react";
import { Presence } from "../motion";

const EVENT = "nx-notice";

/** 底栏上方的一行提示。WKWebView 不支持 alert，失败只能自己画出来。 */
export function showNotice(text: string): void {
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: text }));
}

export default function Notice() {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    let timer = 0;
    const on = (e: Event) => {
      setText((e as CustomEvent<string>).detail);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setText(null), 4000);
    };
    window.addEventListener(EVENT, on);
    return () => {
      window.removeEventListener(EVENT, on);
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
        open={!!text}
        preset="rise"
        className="nx-soft-glass rounded-[18px] px-4 py-2.5 text-[14px] leading-[1.4]"
      >
        {text}
      </Presence>
    </div>
  );
}
