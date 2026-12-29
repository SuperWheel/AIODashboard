import {
  useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type Key, type ReactNode, type RefObject,
} from "react";
import { advanceClock, clamp, snapTarget, springAt } from "./physics";
import { pageHeight, pageOffset } from "./calendarStage";
import { useDrag } from "./useDrag";
import { useReducedMotion } from "./MotionRoot";
import { DURATION, SPRING } from "./tokens";
import { createSpringAnimation, useSpringValue } from "./useSpring";
import "./calendar.css";

type PagerBase = Omit<ComponentPropsWithoutRef<"div">, "children"> & {
  pageKey: Key;
  onPrev(): void;
  onNext(): void;
  canStart?(event: PointerEvent): boolean;
  shouldClaim?(start: PointerEvent, move: PointerEvent): boolean;
  onSwipeStart?(): void;
};

type WindowProps = PagerBase & {
  prev: ReactNode;
  current: ReactNode;
  next: ReactNode;
  canPrev?: boolean;
  canNext?: boolean;
  gap?: number;
  direction?: "prev" | "next" | -1 | 1;
};

export type PagerIndicator = {
  move(fraction: number): void;
  track(): [Element | null, (fraction: number) => Keyframe];
};

type RetainedProps = PagerBase & {
  pages: readonly { key: Key; node: ReactNode }[];
  indicator?: RefObject<PagerIndicator>;
  scrollRef?: RefObject<HTMLElement>;
  onMotionStart?(): void;
  onSettled?(): void;
};

export type SwipePagerProps = WindowProps | RetainedProps;

function useClaim(canStart: PagerBase["canStart"], shouldClaim: PagerBase["shouldClaim"]) {
  const origin = useRef<PointerEvent>();
  return {
    canStart(event: PointerEvent) {
      if (canStart?.(event) === false) return false;
      origin.current = event;
      return true;
    },
    shouldClaim: ({ event }: { event: PointerEvent }) =>
      !origin.current || shouldClaim?.(origin.current, event) !== false,
  };
}

/** 横向翻页，换页时父组件同步更新 pageKey。
 * <SwipePager pageKey={month} prev={a} current={b} next={c} onPrev={back} onNext={forward} />
 */
export function SwipePager(props: SwipePagerProps) {
  return "pages" in props ? <RetainedPager {...props} /> : <WindowPager {...props} />;
}

// 日历按需挂两侧，保留跨月时 4～6 行的高度插值。
function WindowPager({
  pageKey, prev, current, next, onPrev, onNext, canPrev = true, canNext = true,
  canStart, shouldClaim, onSwipeStart, direction, gap = 10, className = "", style, ...props
}: WindowProps) {
  const track = useRef<HTMLDivElement>(null);
  const last = useRef({ pageKey, current });
  const dragState = useRef({ active: false, start: 0, step: 0, speed: 0 });
  const [released, setReleased] = useState(0);
  const [x, setX] = useState(0);
  const [sliding, setSliding] = useState(false);
  const [outgoing, setOutgoing] = useState<{ side: number; node: ReactNode }>();
  const [sizes, setSizes] = useState({ stride: 1, center: 0, prev: 0, next: 0 });
  const spring = useSpringValue(0, setX);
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

  const claim = useClaim(canStart, shouldClaim);
  const drag = useDrag({
    axis: "x",
    ...claim,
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

const translate = (x: number) => `translate3d(${x * 100}%, 0, 0)`;

// 下一帧再读滚动范围，避免松手时强制布局。只回收新页容不下的部分。
function scrollBack(root: HTMLElement, shrink: number, height: number, fit: () => void) {
  let frame = requestAnimationFrame(tick);
  let clock: ReturnType<typeof advanceClock> | undefined;
  let start = 0, limit = 0, expected = 0;
  let quietUntil = 0;
  let events: AbortController | undefined;
  const job = {
    height, ready: false,
    cancel() { cancelAnimationFrame(frame); events?.abort(); },
  };

  function pause() {
    cancelAnimationFrame(frame);
    clock = undefined;
    job.ready = false;
  }
  function resume() {
    pause();
    frame = requestAnimationFrame(tick);
  }
  function finish() {
    // 横向还没停稳时，新的触摸仍然可以打断收高。
    job.ready = true;
    fit();
  }
  function tick(now: number) {
    const top = root.scrollTop;
    if (clock && Math.abs(top - expected) > 1) {
      // 原生惯性滚动仍在进行，等它停下再从当前位置算。
      clock = undefined;
      quietUntil = now + DURATION.velocityWindow;
    }
    if (!clock) {
      start = expected = top;
      limit = Math.max(0, root.scrollHeight - root.clientHeight - shrink);
      if (top <= limit) return finish();
      if (!events) {
        events = new AbortController();
        const options = { passive: true, signal: events.signal };
        root.addEventListener("touchstart", pause, options);
        root.addEventListener("touchmove", pause, options);
        root.addEventListener("touchend", resume, options);
        root.addEventListener("touchcancel", resume, options);
        root.addEventListener("wheel", resume, options);
      }
    }
    clock = advanceClock(clock, now);
    if (now < quietUntil) clock.elapsed = 0;
    if (clock.elapsed) {
      const { value } = springAt(SPRING.snappy, start, limit, 0, clock.elapsed / 1000);
      expected = Math.max(limit, value);
      root.scrollTop = expected;
      if (expected === limit) return finish();
    }
    frame = requestAnimationFrame(tick);
  }
  return job;
}

// 有限页用数据键固定父节点。以页宽为单位，松手后轨道和下划线共用合成动画。
function RetainedPager({
  pageKey, pages, onPrev, onNext, canStart, shouldClaim, onSwipeStart, indicator, scrollRef,
  onMotionStart, onSettled, className = "", ...props
}: RetainedProps) {
  const track = useRef<HTMLDivElement>(null);
  const [spring] = useState(() => createSpringAnimation(0));
  const reduced = useReducedMotion();
  const index = pages.findIndex(page => page.key === pageKey);
  const last = useRef(pageKey);
  const origin = useRef(index).current;
  const shield = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const pending = useRef<ReturnType<typeof scrollBack>>();
  const applied = useRef(0);
  const heights = useRef(new WeakMap<Element, number>());
  const observer = useRef<ResizeObserver>();
  const state = useRef({ active: false, start: 0, width: 1, moving: false, reduced });
  const [settled, setSettled] = useState(pageKey);
  const [jump, setJump] = useState<Key>();
  const claim = useClaim(canStart, shouldClaim);

  function cancelScroll() {
    pending.current?.cancel();
    pending.current = undefined;
  }

  // 横向弹簧和纵向回收都结束才收高，迟到的报告也走同一路径。
  function fit() {
    const el = track.current;
    const height = target.current && heights.current.get(target.current);
    if (pending.current && (pending.current.height !== height || state.current.reduced)) cancelScroll();
    if (!el || !height || state.current.active || applied.current === height) return;
    const root = scrollRef?.current;
    const shrink = applied.current - height;
    if (root && shrink > 0 && !state.current.reduced && !pending.current) {
      pending.current = scrollBack(root, shrink, height, fit);
    }
    if (state.current.moving || (pending.current && !pending.current.ready)) return;
    cancelScroll();
    applied.current = height;
    el.style.height = height + "px";
  }

  useLayoutEffect(() => {
    const resize = new ResizeObserver(entries => {
      for (const entry of entries) {
        // 槽位等宽，观察它们即可；给轨道写高度不会触发自身的观察回调。
        const box = entry.borderBoxSize?.[0];
        const width = box?.inlineSize ?? (entry.target as HTMLElement).offsetWidth;
        if (width) state.current.width = width;
        heights.current.set(entry.target, box?.blockSize ?? entry.contentRect.height);
      }
      fit();
    });
    observer.current = resize;
    return () => {
      resize.disconnect();
      heights.current = new WeakMap();
    };
  }, []);

  useLayoutEffect(() => {
    // 空闲时新挂进来的邻页也要预先量好。
    for (const child of Array.from(track.current!.children)) {
      if (heights.current.has(child)) continue;
      heights.current.set(child, 0);
      observer.current?.observe(child, { box: "border-box" });
    }
  }, [pages]);

  useLayoutEffect(() => {
    if (!state.current.moving && shield.current) shield.current.style.pointerEvents = "none";
  }, [settled]);

  function begin() {
    cancelScroll();
    // 只切换一个空兄弟节点的命中，不改整页继承的 pointer-events。
    if (shield.current) shield.current.style.pointerEvents = "auto";
    if (!state.current.moving) onMotionStart?.();
    state.current.moving = true;
  }

  function settle() {
    fit();
    const line = indicator?.current;
    spring.to(0, SPRING.snappy, reduced, [
      [track.current, x => ({ transform: translate(origin - index + x) })],
      ...(line ? [line.track()] : []),
    ], () => {
      if (track.current) track.current.style.transform = origin === index ? "" : translate(origin - index);
      if (shield.current && settled === pageKey) shield.current.style.pointerEvents = "none";
      line?.move(0);
      state.current.moving = false;
      fit();
      setJump(undefined);
      setSettled(pageKey);
      onSettled?.();
    });
  }

  useLayoutEffect(() => {
    state.current.reduced = reduced;
    const old = last.current;
    if (old === pageKey) {
      if (reduced && state.current.moving && !state.current.active) settle();
      else if (reduced && pending.current) fit();
      return;
    }
    last.current = pageKey;
    state.current.active = false;
    const from = pages.findIndex(page => page.key === old);
    const step = from < 0 ? 0 : Math.sign(index - from);
    const { value, velocity } = spring.stop();
    begin();
    // 隔项点选也只走一屏，旧页临时占据目标旁边的位置。
    setJump(Math.abs(index - from) > 1 && step ? old : undefined);
    spring.set(step ? clamp(value + step, -1, 1) : 0, velocity);
    settle();
  }, [pageKey, reduced]);

  useLayoutEffect(() => () => {
    spring.stop();
    cancelScroll();
    if (state.current.moving) onSettled?.();
  }, [spring]);

  const drag = useDrag({
    axis: "x",
    ...claim,
    dragClass: false,
    onStart() {
      const { value } = spring.stop();
      Object.assign(state.current, { active: true, start: value });
      begin();
      onSwipeStart?.();
    },
    onMove({ offset }) {
      const { active, start, width } = state.current;
      if (!active || !track.current) return;
      const x = pageOffset(start + offset / width, 1, index > 0, index < pages.length - 1);
      spring.set(x);
      track.current.style.transform = translate(origin - index + x);
      indicator?.current?.move(x);
    },
    onEnd({ velocity, cancelled }) {
      if (!state.current.active || !track.current?.isConnected) return;
      state.current.active = false;
      const { value } = spring.stop();
      const speed = velocity / state.current.width;
      const step = cancelled ? 0 : 1 - snapTarget(value, speed, [-1, 0, 1], 1);
      spring.set(value, clamp(speed, -7, 7));
      if (step > 0 && index < pages.length - 1) onNext();
      else if (step < 0 && index > 0) onPrev();
      else settle();
    },
  });

  const from = pages.findIndex(page => page.key === jump);
  const neighbor = index + Math.sign(from - index);
  return (
    <div {...props} ref={drag} className={"mo-pager mo-pager-retained " + className}
      onClickCapture={event => {
        if (state.current.moving) {
          event.preventDefault();
          event.stopPropagation();
        } else props.onClickCapture?.(event);
      }}
      onKeyDownCapture={event => {
        if (state.current.moving) event.stopPropagation();
        else props.onKeyDownCapture?.(event);
      }}>
      <div ref={track} className="mo-pager-track">
        {pages.map(({ key, node }, i) => {
          if (!node && Math.abs(i - origin) > 1) return null;
          const slot = from < 0 ? i : i === from ? neighbor : i === neighbor ? from : i;
          const side = key !== settled;
          // 初始页负责首帧撑高。相邻翻页只平移轨道，不移动槽位。
          return (
            <div key={key} ref={key === pageKey ? target : undefined} className={side ? "mo-pager-side" : "mo-pager-center"}
              {...(side ? { inert: "", "aria-hidden": true } : {})}
              style={{ position: i === origin ? "relative" : "absolute", top: 0, left: (slot - origin) * 100 + "%" }}>
              {node}
            </div>
          );
        })}
      </div>
      <div ref={shield} className="mo-pager-shield" aria-hidden="true" style={{ pointerEvents: "none" }} />
    </div>
  );
}
