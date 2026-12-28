import {
  Children, useCallback, useId, useLayoutEffect, useRef, type ComponentPropsWithoutRef,
} from "react";
import { animateTo } from "./animate";
import { nearestIndex, registerScrub, SCRUB_HOLD_MS, type ChartPoint } from "./stats";
import { DURATION, EASE, SPRING } from "./tokens";
import { useDrag } from "./useDrag";
import { useReveal, type RevealOptions } from "./useInViewOnce";
import { useSpringValue } from "./useSpring";

const CHART_MS = 700;
type GroupProps = ComponentPropsWithoutRef<"g">;

export type ChartRevealProps = Omit<GroupProps, "width" | "height" | "x" | "y"> & RevealOptions & {
  width: number; height: number; x?: number; y?: number;
};

/** 只包曲线和面积，例如 <ChartReveal width={312} height={128}>{paths}</ChartReveal>。 */
export function ChartReveal({
  width, height, x = 0, y = 0, children, playKey, inView, ...props
}: ChartRevealProps) {
  const id = "mo-line-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const group = useRef<SVGGElement>(null);
  const rect = useRef<SVGRectElement>(null);
  const { hidden, revealing } = useReveal(group, { playKey, inView }, Children.toArray(children).length > 0,
    () => animateTo(rect.current!, [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
      { duration: CHART_MS, easing: EASE.inOut }));

  return (
    <g {...props} ref={group}>
      <defs>
        <clipPath id={id}>
          <rect ref={rect} x={x} y={y} width={width} height={height} style={{ transformOrigin: x + "px 0" }} />
        </clipPath>
      </defs>
      <g visibility={hidden ? "hidden" : undefined} clipPath={revealing && !hidden ? `url(#${id})` : undefined}>
        {children}
      </g>
    </g>
  );
}

export type DrawPathProps = ComponentPropsWithoutRef<"path"> & RevealOptions & { d: string };

/** 单独沿线描边，例如 <DrawPath d={line} stroke="currentColor" />。 */
export function DrawPath({ d, playKey, inView, ...props }: DrawPathProps) {
  const path = useRef<SVGPathElement>(null);
  const { hidden, revealing } = useReveal(path, { playKey, inView }, !!d,
    () => animateTo(path.current!, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
      { duration: CHART_MS, easing: EASE.inOut }));
  return (
    <path fill="none" strokeLinecap="round" strokeLinejoin="round" {...props} d={d} ref={path}
      pathLength={1} strokeDasharray={revealing ? "1 1" : props.strokeDasharray}
      visibility={hidden ? "hidden" : props.visibility} />
  );
}

export type AreaFadeProps = GroupProps & RevealOptions;

/** 淡入面积，例如 <AreaFade><path d={area} /></AreaFade>。 */
export function AreaFade({ playKey, inView, children, ...props }: AreaFadeProps) {
  const group = useRef<SVGGElement>(null);
  const { hidden } = useReveal(group, { playKey, inView }, Children.toArray(children).length > 0,
    () => animateTo(group.current!, [{ opacity: 0 }, {}], { duration: DURATION.slow, easing: EASE.out }));
  return <g {...props} ref={group} visibility={hidden ? "hidden" : props.visibility}>{children}</g>;
}

export type ChartCursorProps = Omit<GroupProps, "x" | "y"> & ChartPoint & {
  active: boolean; top?: number; bottom?: number;
};

/** 在选中点之间跟随，例如 <ChartCursor active={held} x={x} y={y} bottom={128} />。 */
export function ChartCursor({ active, x, y, top = 0, bottom, ...props }: ChartCursorProps) {
  const line = useRef<SVGLineElement>(null);
  const dot = useRef<SVGCircleElement>(null);
  const last = useRef(false);
  const horizontal = useSpringValue(x, value => {
    line.current?.setAttribute("x1", String(value));
    line.current?.setAttribute("x2", String(value));
    dot.current?.setAttribute("cx", String(value));
  });
  const vertical = useSpringValue(y, value => dot.current?.setAttribute("cy", String(value)));
  useLayoutEffect(() => {
    if (active && last.current) {
      horizontal.to(x, { spring: SPRING.press });
      vertical.to(y, { spring: SPRING.press });
    } else {
      horizontal.set(x);
      vertical.set(y);
    }
    last.current = active;
  }, [active, x, y, horizontal, vertical]);

  if (!active) return null;
  return (
    <g aria-hidden="true" pointerEvents="none" color="var(--aci, #04704e)" {...props}>
      <line ref={line} y1={top} y2={bottom ?? "100%"} stroke="currentColor" strokeWidth={1.2}
        strokeDasharray="3 3" strokeOpacity={0.55} />
      <circle ref={dot} r={5} fill="currentColor" stroke="white" strokeWidth={2} />
    </g>
  );
}

export type ChartScrubOptions = {
  points: readonly (number | { x: number })[];
  onIndex(index: number | null, tap?: boolean): void;
  deferTouch?: boolean;
  keepOnRelease?: boolean;
};

/** 坐标使用内层 SVG 的用户单位，例如 <div {...useChartScrub({ points, onIndex })}>{svg}</div>。 */
export function useChartScrub({ points, onIndex, keepOnRelease, deferTouch }: ChartScrubOptions) {
  const container = useRef<HTMLElement | null>(null);
  const latest = useRef({ onIndex, keepOnRelease });
  useLayoutEffect(() => { latest.current = { onIndex, keepOnRelease }; });
  const pending = useRef<AbortController>();
  const gesture = useRef<ReturnType<typeof registerScrub>>();

  function pick(event: PointerEvent, tap = false) {
    const el = container.current;
    if (!el) return;
    const matrix = el.querySelector("svg")?.getScreenCTM();
    const x = matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()).x
      : event.clientX - el.getBoundingClientRect().left;
    const index = nearestIndex(points, x);
    if (index >= 0) latest.current.onIndex(index, tap);
  }

  const drag = useDrag({
    axis: "x",
    canStart(event) {
      if (!points.length) return false;
      // useDrag 只在横向接管后报告结束，原地按住也要能松手收起。
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      const options = { capture: true, signal: controller.signal };
      const delayed = deferTouch && event.pointerType === "touch";
      const decide = deferTouch ? registerScrub(event) : undefined;
      gesture.current = decide;
      if (delayed && decide) {
        // 纵向放弃时 useDrag 不回调 onEnd，计时器也必须作废。
        let last = event;
        window.addEventListener("pointermove", move => {
          if (move.pointerId !== event.pointerId) return;
          last = move;
          decide(move);
        }, options);
        const timer = window.setTimeout(() => {
          if (decide() === "chart") pick(last);
        }, SCRUB_HOLD_MS);
        controller.signal.addEventListener("abort", () => window.clearTimeout(timer));
      } else pick(event);
      const release = (up: PointerEvent | Event) => {
        if (up instanceof PointerEvent && up.pointerId !== event.pointerId) return;
        controller.abort();
        if (delayed && decide && up instanceof PointerEvent && up.type === "pointerup") {
          const result = decide(up);
          if (result === "pending" || result === "chart") pick(up, result === "pending");
        }
        if (!latest.current.keepOnRelease || up.type !== "pointerup") latest.current.onIndex(null);
      };
      window.addEventListener("pointerup", release, options);
      window.addEventListener("pointercancel", release, options);
      window.addEventListener("blur", release, options);
      return true;
    },
    shouldClaim: ({ event }) => !gesture.current || gesture.current(event) === "chart",
    onMove: ({ event }) => pick(event),
    onEnd({ cancelled }) {
      if (cancelled && pending.current && !pending.current.signal.aborted) {
        pending.current.abort();
        onIndex(null);
      }
    },
  });
  const ref = useCallback((el: HTMLElement | null) => {
    pending.current?.abort();
    container.current = el;
    drag(el);
  }, [drag]);
  return { ref, style: { touchAction: "pan-y", userSelect: "none", WebkitTouchCallout: "none" } as const };
}
