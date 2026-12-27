import {
  useCallback, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { useReducedMotion } from "./MotionRoot";
import { atRowEnd, pullDistance } from "./pull";
import { DURATION } from "./tokens";
import { useDrag } from "./useDrag";
import { useSpringValue } from "./useSpring";
import "./calendar.css";

export type PullRowProps = ComponentPropsWithoutRef<"div"> & {
  onPullEnd(): void;
  threshold?: number;
  renderHint?(armed: boolean): ReactNode;
};

/** 原生横滚到末端后再拉一次，松手打开全部。
 * <PullRow onPullEnd={openAll}>{cards}</PullRow>
 */
export function PullRow({
  children, onPullEnd, renderHint, threshold: requested = 56, className = "", style, ...props
}: PullRowProps) {
  const threshold = Math.max(1, requested);
  const reduced = useReducedMotion();
  const scroll = useRef<HTMLDivElement | null>(null);
  const state = useRef({ left: 0, max: 0, touch: false, vibrated: false, active: false });
  const [offset, setOffset] = useState(0);
  const [armed, setArmed] = useState(false);
  const spring = useSpringValue(0, setOffset);
  const pendingWheel = useRef(0);
  const lastWheel = useRef(-Infinity);
  const onEnd = useRef(onPullEnd);
  useLayoutEffect(() => { onEnd.current = onPullEnd; });

  const pull = useCallback((distance: number) => {
    const result = pullDistance(distance, threshold);
    spring.set(result.offset);
    setArmed(result.armed);
    if (result.armed && !state.current.vibrated) {
      state.current.vibrated = true;
      navigator.vibrate?.(10);
    }
    return result.armed;
  }, [spring, threshold]);

  const release = useCallback((open: boolean) => {
    state.current.active = false;
    setArmed(false);
    spring.to(0);
    if (open) onEnd.current();
  }, [spring]);

  const bind = useDrag({
    axis: "x",
    canStart(event) {
      const el = scroll.current!;
      const max = el.scrollWidth - el.clientWidth;
      const touch = event.pointerType === "touch";
      Object.assign(state.current, { left: el.scrollLeft, max, touch });
      return !touch || atRowEnd(el.scrollLeft, max);
    },
    shouldClaim({ dx }) {
      const { touch, left, max } = state.current;
      return !touch || (dx < 0 && atRowEnd(left, max));
    },
    onStart() {
      clearTimeout(pendingWheel.current);
      const drag = state.current;
      drag.active = true;
      drag.vibrated = false;
      drag.left += spring.get();
      spring.stop();
    },
    onMove({ offset: dx }) {
      const { left, max, touch } = state.current;
      if (!touch) scroll.current!.scrollLeft = Math.min(max, left - dx);
      pull(left - dx - max);
    },
    onEnd({ cancelled, offset: dx }) {
      if (scroll.current?.isConnected) {
        const { left, max } = state.current;
        release(!cancelled && pullDistance(left - dx - max, threshold).armed);
      }
    },
  });
  const ref = useCallback((el: HTMLDivElement | null) => {
    scroll.current = el;
    bind(el);
  }, [bind]);

  useLayoutEffect(() => {
    const el = scroll.current!;
    let distance = 0;
    let atEndOnStart = false;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || state.current.active) return;
      const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      if (!dx || (!event.shiftKey && Math.abs(dx) <= Math.abs(event.deltaY))) return;
      const fresh = event.timeStamp - lastWheel.current > DURATION.fast;
      lastWheel.current = event.timeStamp;
      if (fresh) {
        atEndOnStart = atRowEnd(el.scrollLeft, el.scrollWidth - el.clientWidth);
        distance = spring.get();
        state.current.vibrated = false;
      }
      if (!atEndOnStart || (dx < 0 && !distance)) return;
      event.preventDefault();
      distance = Math.max(0, distance + dx * (event.deltaMode === 1 ? 16 : 1));
      const open = pull(distance);
      clearTimeout(pendingWheel.current);
      pendingWheel.current = window.setTimeout(() => {
        distance = 0;
        release(open);
      }, DURATION.fast);
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      clearTimeout(pendingWheel.current);
    };
  }, [pull, release, spring]);

  return (
    <div className="mo-pull" data-reduced={reduced || undefined}>
      <div ref={ref} className="mo-pull-scroll" onDragStart={e => e.preventDefault()}>
        <div {...props} className={"mo-pull-track " + className}
          style={{ ...style, ...(offset && { transform: `translateX(${-offset}px)` }) }}>
          {children}
        </div>
      </div>
      <button type="button" className="mo-pull-hint" aria-label="查看全部特殊日"
        data-armed={armed || undefined}
        style={{ right: Math.min(0, 56 * (offset / pullDistance(threshold, threshold).offset - 1)) }} onClick={onPullEnd}>
        {renderHint ? renderHint(armed) : <>
          <span className="mo-pull-arrow">
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4 10h11m-5-5 5 5-5 5" stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <span>{armed ? "松手查看" : <>继续拉<br />查看全部</>}</span>
        </>}
      </button>
    </div>
  );
}
