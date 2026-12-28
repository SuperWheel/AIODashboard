import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { useReducedMotion } from "./MotionRoot";
import { advanceClock } from "./physics";
import { countAt } from "./stats";
import { useInViewOnce, type RevealOptions } from "./useInViewOnce";
import "./stats.css";

const COUNT_MS = 600;

function writeDigits(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text;
}

export type CountUpProps = Omit<ComponentPropsWithoutRef<"span">, "children"> & RevealOptions & {
  value: number;
  format?: (value: number) => string;
};

/** 从上次显示的数字滚到目标，例如 <CountUp value={4} format={n => n.toFixed(1)} />。 */
export function CountUp({ value, format, playKey, inView, className = "", ...props }: CountUpProps) {
  const root = useRef<HTMLSpanElement>(null);
  const digits = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const visible = useInViewOnce(root, !!inView && !reduced, playKey);
  const shown = useRef(0);
  const previous = useRef(playKey);
  const precision = String(value).split(".")[1]?.length ?? 0;
  const render = format ?? ((n: number) => n.toFixed(precision));
  const final = render(value);
  const formatter = useRef(render);
  useLayoutEffect(() => {
    formatter.current = render;
    if (digits.current) writeDigits(digits.current, render(shown.current));
  });
  useLayoutEffect(() => {
    const el = digits.current;
    if (!el || !visible) return;
    // 目标没变时，重播已完成的计数才从零开始。
    const replay = previous.current !== playKey && shown.current === value;
    previous.current = playKey;
    const from = replay || !Number.isFinite(shown.current) ? 0 : shown.current;
    function show(n: number) {
      shown.current = n;
      writeDigits(el!, formatter.current(n));
    }
    if (reduced || from === value || !Number.isFinite(value)) return show(value);
    show(from);
    let clock: ReturnType<typeof advanceClock> | undefined;
    let frame: number;
    function tick(now: number) {
      clock = advanceClock(clock, now);
      const t = clock.elapsed / COUNT_MS;
      if (t >= 1) return show(value);
      show(countAt(from, value, t));
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [visible, reduced, value, playKey]);

  return (
    <span {...props} ref={root} className={"mo-count " + className}>
      <span className="mo-count-final">{final}</span>
      <span aria-hidden="true" ref={digits} className="mo-count-digits" />
    </span>
  );
}
