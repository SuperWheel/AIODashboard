import {
  useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { clamp, snapTarget } from "./physics";
import { dragStage, stageHeights, stageLayout, type CalendarView } from "./calendarStage";
import { useReducedMotion } from "./MotionRoot";
import { bindEdgeFade } from "./PinHeader";
import { DURATION } from "./tokens";
import { useDrag } from "./useDrag";
import { useSpringValue } from "./useSpring";
import "./calendar.css";

export type { CalendarView } from "./calendarStage";
export type SnapCalendarProps = Omit<ComponentPropsWithoutRef<"div">, "view"> & {
  view: CalendarView;
  onViewChange(view: CalendarView): void;
  weekIndex: number;
  rowHeight?: number;
  fullHeight?: number;
  header: ReactNode;
  month: ReactNode;
  footer?: ReactNode;
  bodyClassName?: string;
} & (
  | { full: ReactNode; morph?: never }
  | { full?: never; morph: {
    style(p: number): Record<`--${string}`, string | number>;
    isSettled(p: number): boolean;
  } }
);

const stages: CalendarView[] = ["week", "month", "full"];
const titles = ["周历", "月历", "整月"];
const controls = "button, a[href], [tabindex], input, select, textarea, [contenteditable]";

// 周历复用整个月的节点。只恢复自己标记过的控件，保留调用方已有的 inert。
function limitTabStops(grid: HTMLElement, clip: HTMLElement) {
  const bounds = clip.getBoundingClientRect();
  for (const item of grid.querySelectorAll<HTMLElement>(controls)) {
    if (item.closest(".mo-pager-side")) continue;
    const rect = item.getBoundingClientRect();
    const center = rect.y + rect.height / 2;
    if (center < bounds.top || center >= bounds.bottom) {
      if (!item.hasAttribute("inert")) {
        item.dataset.moClipped = "";
        item.setAttribute("inert", "");
      }
    } else if ("moClipped" in item.dataset) {
      item.removeAttribute("inert");
      delete item.dataset.moClipped;
    }
  }
}

/** 上下拖动切换周历、月历和整月。
 * <SnapCalendar view={view} onViewChange={setView} weekIndex={3} header={days} month={grid} full={big}>{list}</SnapCalendar>
 */
export function SnapCalendar({
  view, onViewChange, weekIndex, rowHeight = 48, fullHeight, header, month, full, morph, footer,
  bodyClassName = "", className = "", children, style, ...props
}: SnapCalendarProps) {
  const card = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const index = stages.indexOf(view);
  const [p, setP] = useState(index);
  const reduced = useReducedMotion();
  const spring = useSpringValue(index, setP);
  const [metrics, setMetrics] = useState({ monthHeight: 0, chromeHeight: 0, available: 0 });
  const sizes = { ...metrics, weekIndex, rowHeight, fullHeight: fullHeight ?? metrics.available };
  const layout = stageLayout(p, sizes);
  const [, monthHeight, expanded] = stageHeights(sizes);
  const fullActive = !morph && layout.fullOpacity >= 0.5;
  // 共享网格展开后所有行都可见，避免每帧逐格读取布局。
  const clipHeight = morph ? Math.min(layout.cardHeight, monthHeight) : layout.cardHeight;
  const gesture = useRef({ fromList: false, top: true, height: 0, index, active: false });
  const [released, setReleased] = useState(0);
  const speed = useRef<number>();

  useLayoutEffect(() => {
    const el = card.current!;
    const outer = el.parentElement!;
    const compact = grid.current!;
    function measure() {
      const css = getComputedStyle(el);
      const chromeHeight = el.firstElementChild!.clientHeight + el.lastElementChild!.clientHeight +
        parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) +
        parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth);
      const monthHeight = compact.getBoundingClientRect().height;
      const available = outer.clientHeight;
      setMetrics(old => old.chromeHeight === chromeHeight && old.monthHeight === monthHeight &&
        old.available === available ? old : { chromeHeight, monthHeight, available });
    }
    measure();
    const observer = new ResizeObserver(measure);
    for (const node of [outer, compact, el.firstElementChild!, el.lastElementChild!]) observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const compact = grid.current!;
    const viewport = clip.current!;
    const update = () => limitTabStops(compact, viewport);
    update();
    const observer = new MutationObserver(update);
    observer.observe(compact, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [clipHeight, layout.monthOffset, month]);

  useLayoutEffect(() => {
    gesture.current.active = false;
    spring.to(index, { velocity: speed.current });
    speed.current = undefined;
  }, [index, released, spring]);

  useLayoutEffect(() => {
    if (view === "month") list.current!.scrollTop = 0;
  }, [view]);

  useLayoutEffect(() => bindEdgeFade(list.current!), []);

  const drag = useDrag({
    axis: "y",
    canStart(event) {
      const state = gesture.current;
      state.fromList = list.current!.contains(event.target as Node);
      state.top = list.current!.scrollTop <= 0;
      return true;
    },
    shouldClaim({ dy }) {
      const { fromList, top } = gesture.current;
      return !fromList || (dy > 0 ? top : index === 1);
    },
    onStart() {
      spring.stop();
      Object.assign(gesture.current, { height: stageLayout(spring.get(), sizes).cardHeight, index, active: true });
    },
    onMove({ offset }) {
      const state = gesture.current;
      if (state.active) spring.set(dragStage(state.height + offset, sizes, state.index));
    },
    onEnd({ velocity, cancelled }) {
      const state = gesture.current;
      if (!state.active || !card.current?.isConnected) return;
      state.active = false;
      const points = stageHeights(sizes);
      const height = stageLayout(spring.get(), sizes).cardHeight;
      const target = cancelled ? index : snapTarget(height, velocity, points, state.index);
      const segment = height < points[1] ? 0 : 1;
      speed.current = clamp(velocity / (points[segment + 1] - points[segment]), -9, 9);
      setReleased(n => n + 1);
      if (target !== index) onViewChange(stages[target]);
    },
  });

  const lastWheel = useRef(-Infinity);
  useLayoutEffect(() => {
    const root = card.current!.parentElement!;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const forward = event.deltaY > 0;
      const inList = list.current!.contains(event.target as Node);
      const continued = event.timeStamp - lastWheel.current < DURATION.fast;
      if (inList && !continued && (forward ? index === 0 : list.current!.scrollTop > 0)) return;
      event.preventDefault();
      lastWheel.current = event.timeStamp;
      if (continued || gesture.current.active) return;
      const target = clamp(index + (forward ? -1 : 1), 0, 2);
      if (target !== index) onViewChange(stages[target]);
    }
    root.addEventListener("wheel", wheel, { passive: false });
    return () => root.removeEventListener("wheel", wheel);
  }, [index, onViewChange]);

  const moving = p !== index;
  const y = moving ? layout.listOffset : 0;
  const listTop = moving ? monthHeight : layout.cardHeight;
  // 只改绝对定位玻璃卡片的高度，不缩放圆角。裁切在内部，清单位移和淡出在同级。
  return (
    <div ref={drag} className="mo-calendar">
      <div {...props} ref={card} className={"mo-calendar-card " + className}
        style={{ ...style, ...morph?.style(p), height: layout.cardHeight }} data-view={view}
        data-settled={morph?.isSettled(p) || undefined}
        data-reduced={morph && reduced || undefined}
        data-morph={morph && p > 1 ? (p >= 2 ? "full" : "partial") : undefined}>
        <div className="mo-calendar-fixed">{header}</div>
        <div ref={clip} className="mo-calendar-clip" data-moving={moving || undefined}>
          <div ref={grid} {...(fullActive ? { inert: "" } : {})} className="mo-calendar-compact"
            style={{
              top: moving ? 0 : layout.monthOffset,
              transform: moving && layout.monthOffset ? `translateY(${layout.monthOffset}px)` : undefined,
              opacity: !morph && layout.monthOpacity > 0 && layout.monthOpacity < 1 ? layout.monthOpacity : undefined,
              visibility: morph || layout.monthOpacity ? undefined : "hidden",
            }}>{month}</div>
          {!morph && <div {...(!fullActive ? { inert: "" } : {})} className="mo-calendar-full"
            style={{
              height: expanded - metrics.chromeHeight,
              opacity: layout.fullOpacity > 0 && layout.fullOpacity < 1 ? layout.fullOpacity : undefined,
              visibility: layout.fullOpacity ? undefined : "hidden",
            }}>{full}</div>}
        </div>
        <div className="mo-calendar-fixed mo-calendar-footer">
          {footer}
          <button type="button" className="mo-calendar-handle" aria-label={titles[index] + "，切换视图"}
            onClick={() => onViewChange(stages[(index + 2) % 3])}
            onKeyDown={e => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              const next = clamp(index + (e.key === "ArrowUp" ? -1 : 1), 0, 2);
              if (next !== index) onViewChange(stages[next]);
            }} />
        </div>
      </div>
      <div ref={list} className={"mo-calendar-list " + bodyClassName}
        {...(view === "full" || !layout.listOpacity ? { inert: "" } : {})}
        style={{
          top: listTop, height: `max(0px, calc(100% - ${layout.cardHeight}px))`,
          transform: y ? `translateY(${y}px)` : undefined,
          visibility: layout.listOpacity ? undefined : "hidden",
          opacity: layout.listOpacity > 0 && layout.listOpacity < 1 ? layout.listOpacity : undefined,
          touchAction: index === 1 ? "pan-x" : undefined,
        }}>{children}</div>
    </div>
  );
}
