import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "../motion";
import { underlineCenter } from "./navigation";
import type { StatsPeriod } from "./types";

export type PeriodIndicator = { move(offset: number): void };

export const PeriodRow = forwardRef<PeriodIndicator, {
  periods: StatsPeriod[];
  index: number;
  onChange: (key: string) => void;
}>(function PeriodRow({ periods, index, onChange }, ref) {
  const row = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const centers = useRef<number[]>([]);
  const previous = useRef(index);
  const from = useRef<number>();
  const fraction = useRef(0);
  const reduced = useReducedMotion();

  function move(offset: number) {
    fraction.current = offset;
    if (!offset) from.current = undefined;
    if (line.current && centers.current.length) {
      line.current.style.left = underlineCenter(centers.current, index, offset, from.current) + "px";
    }
  }
  useImperativeHandle(ref, () => ({ move }));
  useLayoutEffect(() => {
    const root = row.current!;
    const buttons = Array.from(root.querySelectorAll("button"));
    const initial = centers.current.length === 0;
    if (previous.current !== index) {
      from.current = previous.current;
      previous.current = index;
    }
    function measure() {
      // offset 不含全局按钮按压反馈的缩放。
      centers.current = buttons.map(button => button.offsetLeft + button.offsetWidth / 2);
    }
    measure();
    if (initial || reduced) move(0);
    const button = buttons[index];
    const left = button.offsetLeft - 6;
    const right = button.offsetLeft + button.offsetWidth + 44 - root.clientWidth;
    const target = Math.max(right, Math.min(left, root.scrollLeft));
    if (target !== root.scrollLeft) {
      root.scrollTo({ left: target, behavior: reduced || initial ? "instant" : "smooth" });
    }
    const observer = new ResizeObserver(() => {
      measure();
      move(fraction.current);
    });
    buttons.forEach(button => observer.observe(button));
    observer.observe(root);
    return () => observer.disconnect();
  }, [periods, index, reduced]);

  const fade = "linear-gradient(to right, #000 calc(100% - 44px), transparent)";
  return (
    <div
      ref={row}
      role="group"
      aria-label="选择时间段"
      className="nx-scroll relative -mt-[4px] -mr-[22px] -mb-[6px] flex h-[44px] flex-none gap-[22px] overflow-x-auto overscroll-x-contain pr-[44px] pl-[6px]"
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      <span ref={line} aria-hidden="true" className="mo-glide-underline pointer-events-none absolute inset-y-0 w-0" />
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
