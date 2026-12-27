import type { PointerEvent as ReactPointerEvent } from "react";
import { lockAxis, LOCK_DISTANCE, velocityOf, type Axis, type PanSample } from "./gesture";

export interface PanHandlers {
  /** 方向定下来时调用一次；返回 false 表示这个方向不归自己管，手势到此为止 */
  onLock: (axis: Axis) => boolean;
  /** 从方向定下来起算的位移 */
  onMove: (dx: number, dy: number) => void;
  onEnd: (dx: number, dy: number, velocity: { x: number; y: number }) => void;
  /** 系统收走了指针（来电、浏览器接管滚动） */
  onCancel: () => void;
}

/** 从一次 pointerdown 开始跟踪拖动。真的拖起来之后，松手补发的 click 会被拦掉。返回中止函数。 */
export function trackPan(start: ReactPointerEvent<HTMLElement>, handlers: PanHandlers): () => void {
  if (!start.isPrimary || start.button !== 0) return () => {};
  const { pointerId } = start;
  const samples: PanSample[] = [{ t: start.timeStamp, x: start.clientX, y: start.clientY }];
  let origin = samples[0];
  let axis: Axis | null = null;
  const live = new AbortController();
  const options = { signal: live.signal };

  window.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointerId) return;
    const sample = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    samples.push(sample);
    if (!axis) {
      axis = lockAxis(sample.x - origin.x, sample.y - origin.y);
      if (!axis) return;
      if (!handlers.onLock(axis)) {
        live.abort();
        return;
      }
      // 只扣掉定方向用掉的那几像素，快速滑动时一次就移动很远，不能整段丢掉
      const used = LOCK_DISTANCE / Math.hypot(sample.x - origin.x, sample.y - origin.y);
      origin = {
        t: origin.t,
        x: origin.x + (sample.x - origin.x) * used,
        y: origin.y + (sample.y - origin.y) * used,
      };
    }
    handlers.onMove(sample.x - origin.x, sample.y - origin.y);
  }, options);

  window.addEventListener("pointerup", (e) => {
    if (e.pointerId !== pointerId) return;
    live.abort();
    if (!axis) return;
    swallowNextClick();
    handlers.onEnd(e.clientX - origin.x, e.clientY - origin.y, velocityOf(samples, e.timeStamp));
  }, options);

  window.addEventListener("pointercancel", (e) => {
    if (e.pointerId !== pointerId) return;
    live.abort();
    if (axis) handlers.onCancel();
  }, options);

  return () => live.abort();
}

function swallowNextClick() {
  const guard = new AbortController();
  window.addEventListener("click", (e) => {
    guard.abort();
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { capture: true, signal: guard.signal });
  window.setTimeout(() => guard.abort(), 60);
}
