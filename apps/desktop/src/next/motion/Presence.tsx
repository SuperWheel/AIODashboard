import { createElement, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type HTMLAttributes } from "react";
import { flushSync } from "react-dom";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { usePresence } from "./usePresence";
import { DURATION, EASE, PAGE_SHIFT } from "./tokens";
import "./motion.css";

const presets = {
  fade: {},
  rise: { translate: "0 12px" },
  scale: { scale: 0.96 },
  "slide-left": { translate: "-" + PAGE_SHIFT + "px 0" },
  "slide-right": { translate: PAGE_SHIFT + "px 0" },
};

export type PresencePreset = keyof typeof presets;
export type PresenceProps<T extends keyof HTMLElementTagNameMap = "div"> = {
  open: boolean;
  preset?: PresencePreset;
  appear?: boolean;
  as?: T;
} & Omit<ComponentPropsWithoutRef<T>, "open" | "as">;

export function Presence<T extends keyof HTMLElementTagNameMap = "div">({
  open, preset = "fade", appear = false, as, ...rest
}: PresenceProps<T>) {
  const { className, style, children, ...props } = rest as HTMLAttributes<HTMLElement>;
  const { mounted, children: content, onExitComplete } = usePresence(open, children);
  const reduced = useReducedMotion();
  const node = useRef<HTMLElement>(null);
  const running = useRef<MotionHandle>();
  const previous = useRef(appear ? false : open);

  useLayoutEffect(() => {
    const el = node.current;
    const changed = previous.current !== open;
    previous.current = open;
    if (!el || (!changed && !running.current)) return;
    const hidden = { opacity: 0, ...(!reduced && presets[preset]) };
    // 空帧对应元素本身的样式，包括调用方提供的透明度和定位。
    const animation = animateTo(el, open ? [hidden, {}] : [{}, hidden], {
      duration: reduced ? DURATION.reducedFade : open ? DURATION.base : DURATION.fast,
      easing: open ? EASE.out : EASE.in,
    });
    running.current = animation;
    void animation.finished.then(completed => {
      if (running.current !== animation) return;
      running.current = undefined;
      // WAAPI 已释放透明度，须在浏览器下一次绘制前卸载。
      if (completed && !open) flushSync(onExitComplete);
    });
  }, [open, reduced, preset, as, onExitComplete]);
  useLayoutEffect(() => () => running.current?.cancel(), []);

  if (!mounted) return null;
  return createElement(as ?? "div", {
    ...props, ref: node,
    className: "mo-presence " + (className ?? ""),
    style: open ? style : { ...style, pointerEvents: "none" },
    ...(!open ? { inert: "" } : {}),
  }, content);
}
