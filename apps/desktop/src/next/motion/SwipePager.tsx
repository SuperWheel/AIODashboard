import {
  useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type Key, type ReactNode,
} from "react";
import { clamp, snapTarget } from "./physics";
import { pageHeight, pageOffset } from "./calendarStage";
import { useDrag } from "./useDrag";
import { useSpringValue } from "./useSpring";
import "./calendar.css";

export type SwipePagerProps = Omit<ComponentPropsWithoutRef<"div">, "children"> & {
  pageKey: Key;
  prev: ReactNode;
  current: ReactNode;
  next: ReactNode;
  onPrev(): void;
  onNext(): void;
  canPrev?: boolean;
  canNext?: boolean;
  gap?: number;
  canStart?(event: PointerEvent): boolean;
  shouldClaim?(start: PointerEvent, move: PointerEvent): boolean;
  onSwipeStart?(): void;
  onOffset?(fraction: number): void;
  direction?: "prev" | "next" | -1 | 1;
};

/** 横向翻页，换页时父组件同步更新 pageKey。
 * <SwipePager pageKey={month} prev={a} current={b} next={c} onPrev={back} onNext={forward} />
 */
export function SwipePager({
  pageKey, prev, current, next, onPrev, onNext, canPrev = true, canNext = true,
  canStart, shouldClaim, onSwipeStart, onOffset, direction, gap = 10, className = "", style, ...props
}: SwipePagerProps) {
  const track = useRef<HTMLDivElement>(null);
  const last = useRef({ pageKey, current });
  const dragState = useRef({ active: false, start: 0, step: 0, speed: 0 });
  const [released, setReleased] = useState(0);
  const [x, setX] = useState(0);
  const [sliding, setSliding] = useState(false);
  const [outgoing, setOutgoing] = useState<{ side: number; node: ReactNode }>();
  const [sizes, setSizes] = useState({ stride: 1, center: 0, prev: 0, next: 0 });
  const spring = useSpringValue(0, value => {
    setX(value);
    onOffset?.(value / stride());
  });
  const stride = () => Math.max(1, (track.current?.offsetWidth ?? 0) + gap);

  useLayoutEffect(() => {
    const old = last.current;
    last.current = { pageKey, current };
    if (old.pageKey === pageKey && !dragState.current.step) return;
    const state = dragState.current;
    const step = state.step || (direction === "next" || direction === 1 ? 1 : direction ? -1 : 0);
    const speed = state.step ? state.speed : spring.velocity();
    state.active = false;
    state.step = 0;
    if (old.pageKey !== pageKey) {
      // 松手就请求换页，在同一帧把原页放到相邻槽位，平移量换算到新原点。
      const offset = step ? clamp(spring.get() + step * stride(), -stride(), stride()) : 0;
      spring.set(offset);
      setOutgoing(step ? { side: -step, node: old.current } : undefined);
    }
    setSliding(true);
    spring.to(0, { velocity: step ? speed : 0, onRest() {
      setSliding(false);
      setOutgoing(undefined);
    } });
  }, [current, direction, pageKey, released, spring, gap]);

  useLayoutEffect(() => {
    if (!sliding) return;
    const [before, center, after] = Array.from(track.current!.children) as HTMLElement[];
    const measure = () => setSizes({
      stride: stride(), center: center.offsetHeight, prev: before.offsetHeight, next: after.offsetHeight,
    });
    measure();
    const observer = new ResizeObserver(measure);
    for (const child of [before, center, after]) observer.observe(child);
    return () => observer.disconnect();
  }, [sliding, gap, pageKey, outgoing]);

  const height = sliding && pageHeight(x, sizes.stride, sizes.center, sizes.prev, sizes.next);

  const origin = useRef<PointerEvent>();
  const drag = useDrag({
    axis: "x",
    canStart(event) {
      if (canStart?.(event) === false) return false;
      if (shouldClaim) origin.current = event;
      return true;
    },
    shouldClaim: ({ event }) => !origin.current || shouldClaim?.(origin.current, event) !== false,
    onStart() {
      onSwipeStart?.();
      spring.stop();
      Object.assign(dragState.current, { active: true, start: spring.get() });
      setSliding(true);
    },
    onMove({ offset }) {
      const { active, start } = dragState.current;
      if (active) spring.set(pageOffset(start + offset, stride(), canPrev, canNext));
    },
    onEnd({ velocity, cancelled }) {
      const state = dragState.current;
      if (!state.active || !track.current?.isConnected) return;
      state.active = false;
      const width = stride();
      const step = cancelled ? 0 : 1 - snapTarget(spring.get(), velocity, [-width, 0, width], 1);
      state.speed = clamp(velocity, -width * 7, width * 7);
      if ((step > 0 && canNext) || (step < 0 && canPrev)) {
        state.step = step;
        setReleased(n => n + 1);
        if (step > 0) onNext();
        else onPrev();
      } else {
        spring.to(0, { velocity: state.speed, onRest() {
          setSliding(false);
          setOutgoing(undefined);
        } });
      }
    },
  });

  return (
    <div {...props} ref={drag} className={"mo-pager " + className} style={{ ...style, ...(height && { height }) }}>
      <div ref={track} className="mo-pager-track" style={{ transform: x ? `translateX(${x}px)` : undefined }}>
        <div className="mo-pager-side" style={{ right: `calc(100% + ${gap}px)` }} {...{ inert: "" }}>
          {sliding && (outgoing?.side === -1 ? outgoing.node : canPrev && prev)}
        </div>
        <div className="mo-pager-center">{current}</div>
        <div className="mo-pager-side" style={{ left: `calc(100% + ${gap}px)` }} {...{ inert: "" }}>
          {sliding && (outgoing?.side === 1 ? outgoing.node : canNext && next)}
        </div>
      </div>
    </div>
  );
}
