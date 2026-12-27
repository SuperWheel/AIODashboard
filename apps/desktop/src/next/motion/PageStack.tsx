import { useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { stackFrames } from "./pages";
import { clamp, snapTarget } from "./physics";
import { DURATION, EASE } from "./tokens";
import { useDrag } from "./useDrag";
import { usePresence } from "./usePresence";
import "./pages.css";

const BACK_EDGE = 24;

export type PageStackProps = ComponentPropsWithoutRef<"div"> & {
  open: boolean;
  base: ReactNode;
  onBack?: () => void;
};

/** 在常驻页面和底栏上推入子页。例：<PageStack base={home} open={open} onBack={close}>{days}</PageStack> */
export function PageStack({ open, base, onBack, children, className = "", ...props }: PageStackProps) {
  const { mounted, children: retained, onExitComplete } = usePresence(open, children);
  const reduced = useReducedMotion();
  const back = useRef<HTMLDivElement>(null);
  const front = useRef<HTMLDivElement | null>(null);
  const running = useRef<MotionHandle[]>([]);
  const previous = useRef(open);
  const drag = useRef<{ start: number; width: number }>();

  const settle = useCallback((show: boolean, from: number) => {
    const page = front.current;
    const under = back.current;
    if (!page || !under) return;
    const start = stackFrames(from);
    const end = stackFrames(show ? 0 : 1);
    const timing = { duration: reduced ? 0 : DURATION.push, easing: EASE.emphasized };
    const motion = animateTo(page, [start.front, end.front], timing);
    running.current = [motion, animateTo(under, [start.back, end.back], timing)];
    void motion.finished.then(completed => {
      if (running.current[0] !== motion) return;
      running.current = [];
      if (completed && !show) flushSync(onExitComplete);
    });
  }, [reduced, onExitComplete]);

  const bind = useDrag({
    axis: "x", enabled: open && !!onBack,
    canStart: event => {
      const page = front.current;
      return !!page && event.clientX - page.getBoundingClientRect().left <= BACK_EDGE;
    },
    shouldClaim: ({ dx }) => dx > 0,
    onStart() {
      const page = front.current!;
      const rect = page.getBoundingClientRect();
      const width = Math.max(rect.width, 1);
      const start = clamp((rect.left - page.parentElement!.getBoundingClientRect().left) / width);
      drag.current = { start, width };
      running.current.forEach(handle => handle.cancel());
      running.current = [];
    },
    onMove({ offset }) {
      if (!drag.current || !front.current || !back.current) return;
      const { start, width } = drag.current;
      const frames = stackFrames(clamp(start + offset / width));
      back.current.classList.add("mo-stack-drag");
      front.current.style.setProperty("--mo-front-x", frames.front.translate);
      back.current.style.setProperty("--mo-back-x", frames.back.translate);
      back.current.style.setProperty("--mo-back-alpha", String(frames.back.opacity));
    },
    onEnd({ offset, velocity, cancelled }) {
      if (!drag.current) return;
      const { start, width } = drag.current;
      drag.current = undefined;
      const position = clamp(start + offset / width);
      front.current?.style.removeProperty("--mo-front-x");
      back.current?.classList.remove("mo-stack-drag");
      back.current?.style.removeProperty("--mo-back-x");
      back.current?.style.removeProperty("--mo-back-alpha");
      // 若父级没有接受返回，子页仍回到打开位置。接受时由受控更新接管。
      if (front.current && back.current) settle(open, position);
      if (!cancelled && snapTarget(position * width, velocity, [0, width]) === 1) onBack?.();
    },
  });
  const attach = useCallback((el: HTMLDivElement | null) => {
    bind(el);
    front.current = el;
  }, [bind]);

  useLayoutEffect(() => {
    if (open !== previous.current || (reduced && running.current.length)) {
      settle(open, open ? 1 : 0);
    }
    previous.current = open;
  }, [open, reduced, settle]);
  useLayoutEffect(() => () => running.current.forEach(handle => handle.cancel()), []);

  return (
    <>
      <div ref={back} className="mo-page mo-stack-base" {...(mounted ? { inert: "" } : {})}
        data-covered={open || undefined}>
        {base}
      </div>
      {mounted && (
        <div {...props} ref={attach} className={"mo-page mo-stack-child " + className} data-back={!!onBack || undefined}
          {...(!open ? { inert: "" } : {})}>
          {retained}
        </div>
      )}
    </>
  );
}
