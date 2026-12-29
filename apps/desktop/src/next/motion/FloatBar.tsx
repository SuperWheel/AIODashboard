import {
  createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { animateTo, type MotionHandle } from "./animate";
import { countDirection, countPulse, floatDistance, floatEntry, widthScale } from "./float";
import { useReducedMotion } from "./MotionRoot";
import { DURATION, EASE } from "./tokens";
import { usePresence } from "./usePresence";
import "./float.css";

const EXIT_MS = 180;
const SINK = 40;
const EXIT_SCALE = 0.94;
const Pulse = createContext<RefObject<HTMLDivElement> | null>(null);

function moveBar(el: HTMLElement, open: boolean, reduced: boolean, fresh: boolean) {
  const css = fresh ? null : getComputedStyle(el);
  const opacity = css?.opacity ?? 0;
  if (reduced) {
    return animateTo(el, [{ opacity }, { opacity: open ? 1 : 0 }], { duration: DURATION.reducedFade });
  }

  // animateTo 只接管首帧，反向时后面的弹簧帧也要从当前画面算。
  const transform = css?.transform ?? "none";
  const matrix = transform === "none" ? null : new DOMMatrixReadOnly(transform);
  if (!open) {
    const y = (matrix?.m42 ?? 0) + SINK;
    const scale = Math.min(matrix?.a ?? 1, EXIT_SCALE);
    return animateTo(el, [
      { opacity, transform }, { opacity: 0, transform: `translateY(${y}px) scale(${scale})` },
    ], { duration: EXIT_MS, easing: EASE.in });
  }

  const y = fresh
    ? floatDistance(el.getBoundingClientRect().top, el.closest("[data-next-shell]")?.getBoundingClientRect().bottom ?? window.innerHeight)
    : matrix?.m42 ?? 0;
  const { frames, duration } = floatEntry(y, fresh ? undefined : matrix?.a ?? 1);
  const keys: Keyframe[] = frames.map(f => ({
    offset: f.offset, transform: `translateY(${f.y}px) scale(${f.scale})`,
  }));
  keys[0].opacity = opacity;
  const offset = DURATION.reducedFade / duration;
  keys.splice(frames.findIndex(f => f.offset >= offset), 0, { offset, opacity: 1 });
  return animateTo(el, keys, { duration });
}

export type FloatBarProps = { open: boolean; className?: string; children: ReactNode };

export function FloatBar({ open, className = "", children }: FloatBarProps) {
  const { mounted, children: content, onExitComplete } = usePresence(open, children);
  const reduced = useReducedMotion();
  const node = useRef<HTMLDivElement>(null);
  const running = useRef<MotionHandle>();
  const shown = useRef(false);

  useLayoutEffect(() => {
    const el = node.current;
    if (!el || (open === shown.current && !running.current)) return;
    const animation = moveBar(el, open, reduced, open && !shown.current && !running.current);
    shown.current = open;
    running.current = animation;
    void animation.finished.then(completed => {
      if (running.current !== animation) return;
      running.current = undefined;
      if (completed && !open) flushSync(onExitComplete);
    });
  }, [open, reduced, onExitComplete]);
  useLayoutEffect(() => () => {
    running.current?.cancel();
    running.current = undefined;
    shown.current = false;
  }, []);

  if (!mounted) return null;
  return (
    <div ref={node} className={"mo-float " + className} {...(!open ? { inert: "" } : {})}>
      <FloatContent>{content}</FloatContent>
    </div>
  );
}

function FloatContent({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const pulse = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const width = useRef<number>();
  const running = useRef<MotionHandle>();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // 用布局宽度做 FLIP，不把外层进场缩放算进来。
    const css = getComputedStyle(el);
    const next = parseFloat(css.width);
    const previous = width.current;
    width.current = next;
    if (reduced) running.current?.cancel();
    else if (previous !== undefined && previous !== next) {
      const from = widthScale(previous, next, parseFloat(css.scale) || 1);
      running.current?.cancel();
      running.current = animateTo(el, [{ scale: from + " 1" }, { scale: "1 1" }],
        { duration: DURATION.base, easing: EASE.out });
    }
  }, [children, reduced]);
  useLayoutEffect(() => () => running.current?.cancel(), []);

  return (
    <Pulse.Provider value={pulse}>
      <div ref={box}><div ref={pulse}>{children}</div></div>
    </Pulse.Provider>
  );
}

type Digits = { current: number; previous?: number };
export type FloatCountProps = { value: number };

export function FloatCount({ value }: FloatCountProps) {
  const [digits, setDigits] = useState<Digits>({ current: value });
  if (digits.current !== value) setDigits({ current: value, previous: digits.current });
  const reduced = useReducedMotion();
  const pulse = useContext(Pulse);
  const incoming = useRef<HTMLSpanElement>(null);
  const outgoing = useRef<HTMLSpanElement>(null);
  const running = useRef<MotionHandle[]>([]);
  const previous = digits.previous;

  useLayoutEffect(() => {
    if (previous === undefined || !incoming.current || !outgoing.current) return;
    const direction = countDirection(previous, value);
    const hidden = (sign: number) => ({
      opacity: 0, ...(!reduced && { transform: `translateY(${sign}em)` }),
    });
    const timing = { duration: reduced ? DURATION.reducedFade : DURATION.base, easing: EASE.out };
    const enter = animateTo(incoming.current, [hidden(direction), {}], timing);
    const leave = animateTo(outgoing.current, [{}, hidden(-direction)], timing);
    const active = [enter, leave];
    if (!reduced && pulse?.current) {
      const frames: Keyframe[] = countPulse.scales.map(scale => ({ scale }));
      frames[0].easing = EASE.out;
      frames[1].offset = countPulse.peak;
      active.push(animateTo(pulse.current, frames, { duration: countPulse.duration }));
    }
    running.current.forEach(handle => handle.cancel());
    running.current = active;
    void leave.finished.then(completed => {
      if (completed && running.current === active) flushSync(() => setDigits({ current: value }));
    });
  }, [value, previous, pulse, reduced]);
  useLayoutEffect(() => () => {
    running.current.forEach(handle => handle.cancel());
    running.current = [];
  }, []);

  return (
    <span className="mo-float-count nx-num font-extrabold">
      {previous !== undefined && <span key={previous} ref={outgoing} aria-hidden="true">{previous}</span>}
      <span key={value} ref={incoming}>{value}</span>
    </span>
  );
}
