import {
  useCallback, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { clamp, lerp, mix, springKeyframes } from "./physics";
import { bounceVelocity, dragRow, glidePlan, glideProgress, PULL_THRESHOLD } from "./pull";
import { DURATION, EASE, SPRING } from "./tokens";
import { useDrag } from "./useDrag";
import { useSpringValue } from "./useSpring";
import "./pull.css";

const HINT_SCALE = 0.7;
const HINT_POP = springKeyframes(SPRING.press, 0, 1);
const VIBRATE_MS = 10;
const WHEEL_LINE = 16;
const FRAME_MS = 1000 / 60;

export type PullRowProps = ComponentPropsWithoutRef<"div"> & {
  onPullEnd(): void;
  threshold?: number;
  renderHint?(armed: boolean): ReactNode;
};

function useHint(armed: boolean, reduced: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  const playing = useRef<MotionHandle>();
  const previous = useRef(armed);
  useLayoutEffect(() => () => {
    playing.current?.cancel();
    playing.current = undefined;
  }, [reduced]);

  useLayoutEffect(() => {
    const el = button.current;
    if (!el || previous.current === armed) return;
    previous.current = armed;
    if (el.matches(":focus-visible")) return;
    const css = playing.current && getComputedStyle(el);
    const opacity = css ? Number(css.opacity) : Number(!armed);
    const scale = css ? parseFloat(css.scale) || 1 : armed ? HINT_SCALE : 1;
    const animation = armed && !reduced
      ? animateTo(el, HINT_POP.values.map(t => ({
        scale: lerp(scale, 1, t), opacity: mix(opacity, 1, t),
      })), { duration: HINT_POP.duration })
      : animateTo(el, [{ opacity, ...(!reduced && { scale }) }, { opacity: Number(armed) }],
        { duration: reduced ? DURATION.reducedFade : DURATION.fast, easing: EASE.out });
    playing.current = animation;
    void animation.finished.then(() => {
      if (playing.current === animation) playing.current = undefined;
    });
  }, [armed, reduced]);
  return button;
}

/** 一次横拖可越过末端，只有手指拉够距离才打开全部。 */
export function PullRow({
  children, onPullEnd, renderHint, threshold = PULL_THRESHOLD, className = "", ...props
}: PullRowProps) {
  const reduced = useReducedMotion();
  const viewport = useRef<HTMLDivElement | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const glide = useRef<MotionHandle>();
  const pending = useRef<AbortController>();
  const drag = useRef({ active: false, start: 0, max: 0, armed: false, vibrated: false, blockClick: false });
  const [armed, setArmed] = useState(false);
  const hint = useHint(armed, reduced);
  const spring = useSpringValue(0, extra => {
    if (track.current) track.current.style.translate = extra ? `${-extra}px` : "";
  });

  // 静止位置交给 scrollLeft，只有滑行和越界临时平移。
  const stop = useCallback(() => {
    const el = viewport.current!;
    if (glide.current) {
      const x = parseFloat(getComputedStyle(track.current!).translate) || 0;
      glide.current.cancel();
      glide.current = undefined;
      el.scrollLeft -= x;
    }
    spring.stop();
    return el.scrollLeft + spring.get();
  }, [spring]);

  function settle(position: number, velocity: number) {
    const el = viewport.current!;
    const { max } = drag.current;
    const { end, duration, impact } = glidePlan(position, reduced ? 0 : velocity, max);
    const extra = spring.get();
    const bounce = () => {
      el.scrollLeft = end;
      const outward = extra * velocity > 0 ? velocity : impact;
      spring.to(0, { velocity: bounceVelocity(outward, extra), spring: SPRING.gentle });
    };
    if (!duration) return bounce();

    const count = Math.ceil(duration / FRAME_MS);
    const distance = end - el.scrollLeft;
    const frames = Array.from({ length: count + 1 }, (_, i) => ({
      translate: `${-distance * glideProgress(duration * i / count, duration)}px`,
    }));
    const animation = animateTo(track.current!, frames, { duration });
    glide.current = animation;
    void animation.finished.then(done => {
      if (!done || glide.current !== animation) return;
      glide.current = undefined;
      bounce();
    });
  }

  function move(dx: number) {
    const state = drag.current;
    const result = dragRow(state.start, dx, state.max, state.armed, threshold);
    const left = clamp(result.position, 0, state.max);
    viewport.current!.scrollLeft = left;
    spring.set(result.position - left);
    if (result.armed !== state.armed) {
      state.armed = result.armed;
      setArmed(result.armed);
      if (state.armed && !state.vibrated) {
        state.vibrated = true;
        navigator.vibrate?.(VIBRATE_MS);
      }
    }
    return result.position;
  }

  const bind = useDrag({
    axis: "x",
    canStart(event) {
      const state = drag.current;
      state.blockClick = !!glide.current || !!spring.get() || !!spring.velocity();
      state.start = stop();
      if (state.blockClick) event.preventDefault();
      // useDrag 未认领的轻触或竖滑没有 onEnd，也要把按住的回弹放开。
      if (spring.get()) {
        const controller = new AbortController();
        pending.current = controller;
        const resume = (up: Event) => {
          if ("pointerId" in up && up.pointerId !== event.pointerId) return;
          controller.abort();
          spring.to(0, { spring: SPRING.gentle });
        };
        for (const type of ["pointerup", "pointercancel", "blur"]) {
          window.addEventListener(type, resume, { capture: true, signal: controller.signal });
        }
      }
      return true;
    },
    onStart() {
      pending.current?.abort();
      Object.assign(drag.current, { active: true, armed: false, vibrated: false });
    },
    onMove({ offset }) {
      move(offset);
    },
    onEnd({ offset, velocity, cancelled }) {
      const state = drag.current;
      state.active = false;
      if (!viewport.current?.isConnected) return;
      const position = cancelled ? stop() : move(offset);
      const open = !cancelled && state.armed;
      state.armed = false;
      setArmed(false);
      settle(position, cancelled ? 0 : -velocity);
      if (open) onPullEnd();
    },
  });
  const ref = useCallback((el: HTMLDivElement | null) => {
    viewport.current = el;
    bind(el);
  }, [bind]);

  useLayoutEffect(() => {
    if (reduced && glide.current) stop();
  }, [reduced, stop]);

  useLayoutEffect(() => {
    const el = viewport.current!;
    const row = track.current!;
    function measure() {
      const max = Math.max(0, row.offsetWidth - el.clientWidth);
      if (max === drag.current.max) return;
      stop();
      drag.current.max = max;
      if (!drag.current.active) spring.set(0);
      el.scrollLeft = Math.min(max, el.scrollLeft);
    }
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || drag.current.active) return;
      const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      if (!dx || (!event.shiftKey && Math.abs(dx) <= Math.abs(event.deltaY))) return;
      event.preventDefault();
      // 触控板的惯性和手指增量无法区分，滚轮只滚动。
      const unit = event.deltaMode === 1 ? WHEEL_LINE : event.deltaMode === 2 ? el.clientWidth : 1;
      const left = stop();
      const max = drag.current.max;
      const next = clamp(left + dx * unit, Math.min(left, 0), Math.max(left, max));
      const bounded = clamp(next, 0, max);
      el.scrollLeft = bounded;
      spring.set(next - bounded);
      if (next !== bounded) spring.to(0, { spring: SPRING.gentle });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(row);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", wheel);
      pending.current?.abort();
      glide.current?.cancel();
      glide.current = undefined;
    };
  }, [spring, stop]);

  return (
    <div className="mo-pullrow">
      <div ref={ref} className="mo-pullrow-viewport" onDragStart={e => e.preventDefault()}
        onClickCapture={e => {
          if (e.detail && drag.current.blockClick) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onFocus={e => {
          if (!e.target.matches(":focus-visible")) return;
          stop();
          spring.set(0);
          e.target.scrollIntoView({ block: "nearest", inline: "nearest" });
        }}>
        <div {...props} ref={track} className={"mo-pullrow-track " + className}>
          {children}
        </div>
      </div>
      <button ref={hint} type="button" data-press="none" className="mo-pullrow-hint"
        aria-label="查看全部特殊日" data-armed={armed || undefined} onClick={onPullEnd}>
        {renderHint ? renderHint(armed) : <>
          <span className="nx-day-round mo-pullrow-round">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5.5 12h13M13 6.5l5.5 5.5-5.5 5.5" stroke="currentColor" fill="none"
                strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span>继续拉<br />查看全部</span>
        </>}
      </button>
    </div>
  );
}
