import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** 限高的滚动区：下面还有内容时底部渐隐，右边画一根滚动条提示位置。手机系统自带的滚动条平时看不见。 */
export default function ScrollBox({
  label,
  height,
  showLast,
  children,
}: {
  label: string;
  height: number;
  /** 每加一就滚到最下面 */
  showLast: number;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  /** 新加的那行是慢慢撑开的，撑开期间一直贴着底边；手一碰清单就不再跟 */
  const follow = useRef(false);
  const release = () => { follow.current = false; };
  const [bar, setBar] = useState({ top: 0, size: 0, more: false });

  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const overflow = scrollHeight - clientHeight;
    if (overflow <= 1) return setBar({ top: 0, size: 0, more: false });
    const track = clientHeight - 12;
    const size = Math.max(28, (track * clientHeight) / scrollHeight);
    setBar({
      size,
      top: 6 + ((track - size) * scrollTop) / overflow,
      more: scrollTop < overflow - 1,
    });
  }, []);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
      measure();
    });
    observer.observe(el);
    // 滚动区到达限高后，只有里面的清单还会随行高变化。
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [measure]);

  useLayoutEffect(() => {
    if (showLast > 0) follow.current = true;
  }, [showLast]);

  return (
    <div className="relative flex-none">
      <div
        ref={box}
        role="list"
        aria-label={label}
        tabIndex={-1}
        onScroll={measure}
        onPointerDownCapture={release}
        onWheelCapture={release}
        onKeyDownCapture={release}
        className="nx-scroll overflow-y-auto outline-none!"
        style={{ maxHeight: height }}
      >
        {children}
      </div>
      {bar.more && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[34px] bg-linear-to-b from-white/0 to-white"
        />
      )}
      {bar.size > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-[4px] w-[4px] rounded-[2px] bg-[rgb(20_24_33/0.16)]"
          style={{ top: bar.top, height: bar.size }}
        />
      )}
    </div>
  );
}
