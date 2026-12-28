import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type Key } from "react";
import { flushSync } from "react-dom";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { DURATION, EASE } from "./tokens";
import { usePresence } from "./usePresence";
import "./pages.css";

const SWAP_DISTANCE = 10;
export type SwapViewProps = ComponentPropsWithoutRef<"div"> & {
  swapKey: Key;
  direction: -1 | 0 | 1;
  axis: "x" | "y";
  distance?: number;
};

type Views = { current: Key; outgoing?: Key };

/** 用旧内容垫住换页时的高度。例：<SwapView swapKey={day} axis="x" direction={1}>{list}</SwapView> */
export function SwapView({ swapKey, ...props }: SwapViewProps) {
  const [views, setViews] = useState<Views>({ current: swapKey });
  if (views.current !== swapKey) setViews({ current: swapKey, outgoing: views.current });
  const root = useRef<HTMLDivElement>(null);
  const height = useRef<MotionHandle>();
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    if (reduced) {
      height.current?.cancel();
      el.style.removeProperty("overflow-y");
      return;
    }
    if (el.childElementCount !== 2) return;
    const outgoing = el.firstElementChild!;
    const incoming = el.lastElementChild!;
    let target = incoming.getBoundingClientRect().height;

    function resize(container: HTMLElement, from: number, to: number) {
      if (from === to && !height.current) return;
      // 只裁高度，卡片两侧的投影在过渡中照常画
      container.style.overflowY = "clip";
      const animation = animateTo(container, [{ height: from + "px" }, { height: to + "px" }],
        { duration: DURATION.base, easing: EASE.out });
      height.current = animation;
      void animation.finished.then(() => {
        if (height.current !== animation) return;
        height.current = undefined;
        container.style.removeProperty("overflow-y");
      });
    }

    resize(el, outgoing.getBoundingClientRect().height, target);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const next = incoming.getBoundingClientRect().height;
      if (height.current && target !== next) resize(el, target, next);
      target = next;
    });
    observer.observe(incoming);
    return () => observer.disconnect();
  }, [swapKey, reduced]);
  useLayoutEffect(() => () => height.current?.cancel(), []);

  const { current, outgoing } = views;
  const keys = outgoing === undefined ? [current] : [outgoing, current];
  return (
    <div ref={root} className="mo-swap">
      {keys.map(key => (
        <SwapLayer key={typeof key + "-" + key} {...props} active={key === current}
          appear={outgoing !== undefined} onDone={() => setViews(v =>
            v.outgoing === key ? { current: v.current } : v)} />
      ))}
    </div>
  );
}

function SwapLayer({
  active, appear, onDone, axis, direction, distance = SWAP_DISTANCE, children, className = "", ...props
}: Omit<SwapViewProps, "swapKey"> & { active: boolean; appear: boolean; onDone: () => void }) {
  const node = useRef<HTMLDivElement>(null);
  const running = useRef<MotionHandle>();
  const previous = useRef(appear ? false : active);
  const reduced = useReducedMotion();
  const { children: retained } = usePresence(active, children);

  useLayoutEffect(() => {
    const el = node.current;
    const changed = previous.current !== active;
    previous.current = active;
    if (!el || (!changed && !(reduced && running.current))) return;
    const shift = distance * direction + "px";
    const enter = { opacity: 0, translate: axis === "x" ? shift + " 0" : "0 " + shift };
    const frames = active ? [enter, {}] : [{}, { opacity: 0, translate: getComputedStyle(el).translate }];
    const animation = animateTo(el, frames, {
      duration: reduced ? 0 : active ? DURATION.base : DURATION.press, easing: EASE.out,
    });
    running.current = animation;
    void animation.finished.then(completed => {
      if (running.current !== animation) return;
      running.current = undefined;
      if (completed && !active) flushSync(onDone);
    });
  });
  useLayoutEffect(() => () => {
    running.current?.cancel();
    // 严格模式重装时允许新层再次进场。
    previous.current = appear ? false : active;
  }, []);

  return (
    <div {...props} ref={node} className={"mo-swap-layer " + className}
      {...(!active ? { inert: "", "data-leaving": "" } : {})}>
      {retained}
    </div>
  );
}
