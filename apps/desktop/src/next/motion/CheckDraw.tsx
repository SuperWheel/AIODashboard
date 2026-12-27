import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { DURATION, EASE } from "./tokens";
import "./list.css";

const CHECK_MS = 200;
const sizes = { card: 22, sub: 20, detail: 24 };
const borders = { theme: "var(--nx-box)", late: "var(--nx-late-box)", danger: "#C64F3F" };

export type CheckDrawProps = Omit<ComponentPropsWithoutRef<"span">, "children"> & {
  checked: boolean;
  size?: keyof typeof sizes;
  round?: boolean;
  tone?: keyof typeof borders;
};

/** 放进原有的勾选按钮中。例：<CheckDraw checked={done} size="sub" /> */
export function CheckDraw({ checked, size = "card", tone = "theme", round, style, ...props }: CheckDrawProps) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(checked);
  const pop = useRef<MotionHandle>();
  const side = sizes[size];
  const timing = reduced ? "0ms" : `${checked ? CHECK_MS : DURATION.fast}ms ${EASE.out}`;
  useLayoutEffect(() => {
    const changed = checked !== previous.current;
    previous.current = checked;
    if (reduced) pop.current?.cancel();
    else if (ref.current && changed) {
      pop.current = animateTo(ref.current, [{ scale: 1 }, { scale: checked ? 1.07 : 0.96 }, { scale: 1 }],
        { duration: checked ? CHECK_MS : DURATION.fast, easing: EASE.out });
    }
  }, [checked, reduced]);
  useLayoutEffect(() => () => pop.current?.cancel(), []);

  return (
    <span {...props} ref={ref} aria-hidden="true" style={{
      display: "inline-grid", placeItems: "center", boxSizing: "border-box", flex: "none",
      width: side, height: side, borderRadius: round ? "50%" : side / 2 - 4,
      border: "2px solid", borderColor: checked ? "transparent" : borders[tone],
      backgroundColor: checked
        ? tone === "danger" ? borders.danger : "color-mix(in srgb, var(--ac) 40%, white)"
        : size === "detail" ? "rgb(255 255 255 / .85)" : "white",
      transition: `background-color ${timing}, border-color ${timing}`, ...style,
    }}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.2"
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" strokeDasharray="1 1"
          strokeDashoffset={checked ? 0 : 1} style={{ transition: `stroke-dashoffset ${timing}` }} />
      </svg>
    </span>
  );
}

export type DoneFadeProps = ComponentPropsWithoutRef<"div"> & { done: boolean };

/** 平滑切换行内已有的完成配色。例：<DoneFade done={done}>{title}</DoneFade> */
export function DoneFade({ done, className = "", ...props }: DoneFadeProps) {
  const reduced = useReducedMotion();
  return <div {...props} data-done={done} className={(reduced ? "mo-done " : "mo-done mo-done-ease ") + className} />;
}
