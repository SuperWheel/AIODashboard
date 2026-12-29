import {
  createContext, useCallback, useContext, useMemo, useRef, type ComponentPropsWithoutRef,
} from "react";
import { useReducedMotion } from "./MotionRoot";
import {
  EDGE_FADE_FRAMES, EDGE_FADE_RANGE, PIN_DURATION, pinFrames, pinInert, pinProgress, pinRange, pinTime, type PinPose,
} from "./pin";
import { DURATION, EASE } from "./tokens";
import "./pin.css";

export type { PinPose } from "./pin";

export type PinHeaderProps = ComponentPropsWithoutRef<"header"> & {
  /** 置顶后有几行：1 行玻璃高 102px，2 行 146px（以 --nx-top = 56px 计） */
  rows?: 1 | 2;
};

export type PinPartProps = ComponentPropsWithoutRef<"div"> & {
  as?: "div" | "span";
  from?: PinPose;
  to?: PinPose;
  range?: [number, number];
  origin?: string;
  /** out：置顶后让位；in：置顶后才出现。决定何时 inert */
  swap?: "in" | "out";
};

declare const ScrollTimeline: new (options: { source: Element; axis: "block" }) => AnimationTimeline;

type Part = {
  el: HTMLElement;
  frames: Keyframe[];
  start: number;
  end: number;
  swap?: PinPartProps["swap"];
  animation?: Animation;
};

// 每个滚动区共用一条时间线。子节点的 ref 先到，等滚动区接上再一起启动。
export function createPin() {
  const parts = new Set<Part>();
  const paused = new Set<Part>();
  let source: Element | null = null;
  let timeline: AnimationTimeline | undefined;
  let observer: ResizeObserver | undefined;
  let value = 0;

  function sync() {
    if (!source) return;
    const previous = value;
    value = pinProgress(source.scrollTop);
    if (value === previous) return;
    for (const part of paused) {
      const time = pinTime(value, part.start, part.end);
      if (part.animation && time !== pinTime(previous, part.start, part.end)) part.animation.currentTime = time;
    }
    // 内容变短到不能滚动时时间线会失效，动画却停在最后的值上。全部重新开始，页头和滚动区的淡出才会回到起点。
    // 有时间线时没有暂停动画，不会和上面的 paused 重复。
    if (timeline && !value && source.scrollHeight <= source.clientHeight) {
      for (const part of parts) {
        part.animation?.cancel();
        start(part);
      }
    }
    if (pinInert("out", previous) === pinInert("out", value)) return;
    for (const { el, swap } of parts) {
      if (swap) el.toggleAttribute("inert", pinInert(swap, value));
    }
  }

  function start(part: Part) {
    const { el, frames, start, end, swap } = part;
    // 滚动区自己的 inert 归调用方管
    if (el !== source) el.toggleAttribute("inert", !!swap && pinInert(swap, value));
    if (!frames.length || !el.animate) return;
    if (timeline) {
      part.animation = el.animate(frames, { timeline, fill: "both", ...pinRange(start, end) });
      return;
    }
    part.animation = el.animate(frames, { duration: PIN_DURATION, fill: "both" });
    part.animation.pause();
    part.animation.currentTime = pinTime(value, start, end);
    paused.add(part);
  }

  function connect(next: Element | null) {
    source?.removeEventListener("scroll", sync);
    observer?.disconnect();
    for (const part of parts) part.animation?.cancel();
    paused.clear();
    source = next;
    if (!source) return;
    timeline = typeof ScrollTimeline === "function" ? new ScrollTimeline({ source, axis: "block" }) : undefined;
    value = pinProgress(source.scrollTop);
    for (const part of parts) start(part);
    source.addEventListener("scroll", sync, { passive: true });
    // 常驻页从 display:none 恢复时，滚动位置可能恢复却没有 scroll 事件。
    observer = new ResizeObserver(sync);
    observer.observe(source);
  }

  function attach(header: HTMLElement | null) {
    const parent = header?.parentElement;
    connect(parent?.closest(".nx-scroll") ?? parent ?? null);
  }

  function add(part: Part) {
    if (source) {
      // 中途挂载时，滚动事件可能还在排队。
      sync();
      start(part);
    }
    parts.add(part);
    return () => {
      part.animation?.cancel();
      paused.delete(part);
      parts.delete(part);
    };
  }

  return { attach, connect, add };
}

/** 滚动区离开顶部后，用 --mo-edge-fade 从 0 到 1 驱动它自己的顶边蒙版。返回清理函数。 */
export function bindEdgeFade(scroller: HTMLElement) {
  const pin = createPin();
  const [start, end] = EDGE_FADE_RANGE;
  pin.add({ el: scroller, frames: EDGE_FADE_FRAMES, start, end });
  pin.connect(scroller);
  return () => pin.connect(null);
}

const Pin = createContext<ReturnType<typeof createPin> | null>(null);

// 只看补齐后的值，调用方每次写新的对象和数组也不会重绑。
function usePinRef(
  fromOpacity: number, toOpacity: number, fromTransform?: string, toTransform?: string,
  [start, end]: [number, number] = [0, 1], swap?: PinPartProps["swap"],
) {
  const pin = useContext(Pin);
  const remove = useRef<() => void>();
  return useCallback((el: HTMLElement | null) => {
    remove.current?.();
    remove.current = undefined;
    if (!el || !pin) return;
    const from: Keyframe = {};
    const to: Keyframe = {};
    if (fromOpacity !== toOpacity) {
      from.opacity = fromOpacity;
      to.opacity = toOpacity;
    }
    if (fromTransform !== toTransform) {
      from.transform = fromTransform;
      to.transform = toTransform;
    }
    const frames = Object.keys(from).length ? [from, to] : [];
    remove.current = pin.add({ el, frames, start, end, swap });
  }, [pin, fromOpacity, toOpacity, fromTransform, toTransform, start, end, swap]);
}

function GlassLayer({ layer }: { layer: "a" | "b" | "c" }) {
  const ref = usePinRef(0, 1);
  return <div ref={ref} aria-hidden="true" className={"mo-pin-layer mo-pin-" + layer} style={{ opacity: 0 }} />;
}

/** 滚动容器里的页头。 */
export function PinHeader({ rows = 1, className = "", children, ...props }: PinHeaderProps): JSX.Element {
  const pin = useMemo(createPin, []);
  const reduced = useReducedMotion();
  return (
    <Pin.Provider value={pin}>
      <header {...props} ref={pin.attach} className={"mo-pin-header " + className}>
        <div aria-hidden="true" className="mo-pin-glass" style={{
          transform: `translateY(${rows === 2 ? 44 : 0}px)`,
          transition: reduced ? "none" : `transform ${DURATION.base}ms ${EASE.out}`,
        }}>
          <GlassLayer layer="a" />
          <GlassLayer layer="b" />
          <GlassLayer layer="c" />
        </div>
        {children}
      </header>
    </Pin.Provider>
  );
}

/** 页头里跟着进度变形的一块。只能放在 PinHeader 里，可以嵌套。 */
export function PinPart({
  as: Tag = "div", from, to, range, origin = "left center", swap, className = "", style, ...props
}: PinPartProps): JSX.Element {
  const [first, last] = pinFrames(from, to);
  const ref = usePinRef(first.opacity, last.opacity, first.transform, last.transform, range, swap);
  // React 只声明初态。相同的属性在重渲染时不会覆盖滚动中切换的 inert。
  return (
    <Tag {...props} ref={ref} className={"mo-pin-part " + className} {...(swap === "in" ? { inert: "" } : {})}
      style={{ ...style, transformOrigin: origin, ...first }} />
  );
}
