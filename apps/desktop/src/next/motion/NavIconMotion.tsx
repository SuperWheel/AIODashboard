import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { EASE } from "./tokens";

const ICON_MS = 180;
export type NavIconMotionProps = ComponentPropsWithoutRef<"span"> & { active: boolean };

/** 图标跟随按钮颜色，仅选中时轻弹。例：<NavIconMotion active={current}>{icon}</NavIconMotion> */
export function NavIconMotion({ active, style, ...props }: NavIconMotionProps) {
  const reduced = useReducedMotion();
  const node = useRef<HTMLSpanElement>(null);
  const previous = useRef(active);
  const running = useRef<MotionHandle>();
  useLayoutEffect(() => {
    const start = active && !previous.current;
    previous.current = active;
    if (reduced) running.current?.cancel();
    else if (start && node.current) {
      running.current = animateTo(node.current, [
        { scale: 0.82, easing: EASE.out }, { scale: 1.035, offset: 0.68 }, {},
      ], { duration: ICON_MS });
    }
  }, [active, reduced]);
  useLayoutEffect(() => () => running.current?.cancel(), []);

  return <span ref={node} {...props} style={{
    display: "inline-flex", color: "inherit",
    transition: reduced ? "none" : "color " + ICON_MS + "ms " + EASE.out, ...style,
  }} />;
}
