import { useLayoutEffect, useRef, type ReactNode } from "react";
import { animateTo, DURATION, EASE, useReducedMotion, type MotionHandle } from "../motion";
import type { StatsReport } from "./types";

export function ReportPane({ children, placeholder, report }: {
  children: ReactNode;
  placeholder: number;
  report?: StatsReport;
}) {
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef<{ height: number; empty: boolean }>();
  const running = useRef<MotionHandle>();
  const reduced = useReducedMotion();
  const empty = !children;
  useLayoutEffect(() => {
    const el = root.current!;
    const before = previous.current;
    const height = empty ? placeholder : el.firstElementChild!.getBoundingClientRect().height;
    previous.current = { height, empty };
    if (reduced || empty) {
      running.current?.cancel();
      return;
    }
    if (!before?.height || (!before.empty && before.height === height)) return;
    // 只有从占位切到内容才淡入，缓存刷新只平滑调整高度。
    el.toggleAttribute("data-resizing", before.height !== height);
    const animation = animateTo(el, [
      { height: before.height + "px", opacity: before.empty ? 0 : 1 },
      { height: height + "px", opacity: 1 },
    ], { duration: DURATION.base, easing: EASE.out });
    running.current = animation;
    void animation.finished.then(() => {
      // 被打断的旧动画不能提前解除新过渡的裁切。
      if (running.current !== animation) return;
      running.current = undefined;
      el.removeAttribute("data-resizing");
    });
  }, [empty, placeholder, report, reduced]);
  useLayoutEffect(() => () => running.current?.cancel(), []);
  return (
    <div ref={root} className="stats-pane" style={{ height: empty ? placeholder : undefined }}>
      <div className="flex flex-col gap-[18px]">{children}</div>
    </div>
  );
}
