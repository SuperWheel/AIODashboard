import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { useReducedMotion, type PagerIndicator } from "../motion";
import { underlineCenter } from "./navigation";
import type { StatsPeriod } from "./types";

export type PeriodIndicator = PagerIndicator;

export const PeriodRow = forwardRef<PeriodIndicator, {
  periods: StatsPeriod[];
  index: number;
  onChange: (key: string) => void;
}>(function PeriodRow({ periods, index, onChange }, ref) {
  const row = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const centers = useRef<number[]>([]);
  const bounds = useRef<{ left: number; right: number }[]>([]);
  const scroll = useRef(0);
  const current = useRef(index);
  const from = useRef<number>();
  const fraction = useRef(0);
  const reduced = useReducedMotion();

  function transform(offset: number) {
    const x = underlineCenter(centers.current, current.current, offset, from.current);
    return `translate3d(${x}px, 0, 0)`;
  }
  function move(offset: number) {
    fraction.current = offset;
    if (!offset) from.current = undefined;
    if (line.current && centers.current.length) {
      line.current.style.transform = transform(offset);
    }
  }
  useImperativeHandle(ref, () => ({
    move,
    track: () => [line.current, offset => ({ transform: transform(offset) })],
  }));
  function reveal(instant: boolean) {
    const limit = bounds.current[current.current];
    if (!limit) return;
    const left = Math.max(limit.right, Math.min(limit.left, scroll.current));
    if (left !== scroll.current) row.current?.scrollTo({ left, behavior: instant ? "instant" : "smooth" });
  }

  useLayoutEffect(() => {
    const root = row.current!;
    const buttons = Array.from(root.querySelectorAll("button"));
    // 只在初次布局和尺寸变化时读取。offset 不含全局按压反馈的缩放。
    function measure() {
      const width = root.clientWidth;
      const boxes = buttons.map(button => ({ x: button.offsetLeft, width: button.offsetWidth }));
      scroll.current = root.scrollLeft;
      centers.current = boxes.map(box => box.x + box.width / 2);
      bounds.current = boxes.map(box => ({ left: box.x - 6, right: box.x + box.width + 44 - width }));
      move(fraction.current);
    }
    measure();
    reveal(true);
    const observer = new ResizeObserver(measure);
    buttons.forEach(button => observer.observe(button));
    observer.observe(root);
    return () => observer.disconnect();
  }, [periods]);

  useLayoutEffect(() => {
    if (current.current === index) return;
    from.current = current.current;
    current.current = index;
    if (reduced) move(0);
    // scrollTo 本身也可能刷新布局，避开松手的同步提交。
    const frame = requestAnimationFrame(() => reveal(reduced));
    return () => cancelAnimationFrame(frame);
  }, [index, reduced]);

  const fade = "linear-gradient(to right, #000 calc(100% - 44px), transparent)";
  return (
    <div
      ref={row}
      onScroll={event => { scroll.current = event.currentTarget.scrollLeft; }}
      role="group"
      aria-label="选择时间段"
      className="nx-scroll relative -mt-[4px] -mr-[22px] -mb-[6px] flex h-[44px] flex-none gap-[22px] overflow-x-auto overscroll-x-contain pr-[44px] pl-[6px]"
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      <span ref={line} aria-hidden="true" className="mo-glide-underline pointer-events-none absolute inset-y-0 left-0 w-0" />
      {periods.map(({ key, label }, i) => (
        <button
          key={key}
          type="button"
          aria-pressed={i === index}
          onClick={() => onChange(key)}
          className={`nx-num relative h-[44px] flex-none text-[15px] whitespace-nowrap -outline-offset-2! ${
            i === index ? "font-bold text-[var(--aci)]" : "font-medium text-[var(--nx-ink-3)]"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
});
