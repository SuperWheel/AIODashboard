import { useCallback, useLayoutEffect, useRef } from "react";
import { dragPhase, dragVelocity, type DragAxis, type DragPhase, type DragSample } from "./gesture";
import { DURATION } from "./tokens";
import "./motion.css";

export type DragMove = { offset: number; delta: number; velocity: number; event: PointerEvent };
export type DragEnd = { offset: number; velocity: number; cancelled: boolean };

export type DragOptions = {
  axis: DragAxis;
  enabled?: boolean;
  /** 大树可跳过 .mo-dragging * 的样式切换，仍拦截 selectstart。 */
  dragClass?: boolean;
  slop?: number;
  canStart?(event: PointerEvent): boolean;
  shouldClaim?(data: { dx: number; dy: number; event: PointerEvent }): boolean;
  onStart?(event: PointerEvent): void;
  onMove?(data: DragMove): void;
  onEnd?(data: DragEnd): void;
};

// 松手可能立即卸载原节点，拦截器要活到补发的点击。
function guardClick() {
  const guard = new AbortController();
  const options = { capture: true, signal: guard.signal };
  const clear = () => guard.abort();
  window.addEventListener("pointerdown", clear, options);
  window.addEventListener("click", event => {
    if (event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    clear();
  }, options);
  window.setTimeout(clear, DURATION.clickGuard);
}

function listen(el: HTMLElement, options: () => DragOptions) {
  const binding = new AbortController();
  let cancel: (() => void) | undefined;
  let touchMove: ((event: TouchEvent) => void) | undefined;

  function down(start: PointerEvent) {
    if (!start.isPrimary || start.button !== 0 || cancel) return;
    if (!(start.target instanceof Element) ||
        start.target.closest('[data-no-drag], input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    const { axis, slop, canStart, dragClass = true } = options();
    if (canStart?.(start) === false) return;

    const { pointerId, clientX, clientY } = start;
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    let phase: DragPhase = dragPhase("idle", axis, 0, 0);
    const samples: DragSample[] = [{ position: 0, time: start.timeStamp }];
    let offset = 0;

    function sample(event: PointerEvent) {
      offset = axis === "x" ? event.clientX - clientX : event.clientY - clientY;
      samples.push({ position: offset, time: event.timeStamp });
      while (samples[0].time < event.timeStamp - DURATION.velocityWindow) samples.shift();
      return dragVelocity(samples);
    }

    function end(cancelled: boolean, up?: PointerEvent) {
      if (controller.signal.aborted) return;
      controller.abort();
      cancel = undefined;
      touchMove = undefined;
      if (phase !== "claimed") return;
      if (dragClass) el.classList.remove("mo-dragging");
      if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
      if (!cancelled) guardClick();
      const velocity = up ? sample(up) : 0;
      options().onEnd?.({ offset, velocity, cancelled });
    }

    function move(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      const dx = event.clientX - clientX;
      const dy = event.clientY - clientY;
      const previous = phase;
      phase = dragPhase(phase, axis, dx, dy, slop, () =>
        options().shouldClaim?.({ dx, dy, event }) ?? true);
      if (phase === "abandoned") return end(true);
      const last = previous === "pending" ? 0 : offset;
      const velocity = sample(event);
      if (phase !== "claimed") return;
      if (previous === "pending") {
        try {
          el.setPointerCapture(pointerId);
        } catch {
          // WebView 可能已取消这个指针。
          phase = "abandoned";
          return end(true);
        }
        if (dragClass) el.classList.add("mo-dragging");
        options().onStart?.(start);
      }
      if (controller.signal.aborted) return;
      options().onMove?.({ offset, delta: offset - last, velocity, event });
    }

    cancel = () => end(true);
    touchMove = event => {
      if (start.pointerType !== "touch" || event.touches.length !== 1) return;
      // 部分 WebView 的首个 touchmove 早于 pointermove。
      if (phase === "pending") {
        const touch = event.touches[0];
        move(new PointerEvent("pointermove", {
          pointerId, pointerType: "touch", isPrimary: true, buttons: 1,
          clientX: touch.clientX, clientY: touch.clientY,
        }));
      }
      if (phase === "claimed" && event.cancelable) event.preventDefault();
    };
    window.addEventListener("pointermove", move, capture);
    window.addEventListener("pointerup", event => {
      if (event.pointerId === pointerId) end(false, event);
    }, capture);
    window.addEventListener("pointercancel", event => {
      if (event.pointerId === pointerId) end(true);
    }, capture);
    el.addEventListener("lostpointercapture", event => {
      if (event.target === el && event.pointerId === pointerId) end(true);
    }, capture);
    // 不能放在捕获阶段，否则行内元素失焦也会取消拖动。
    window.addEventListener("blur", cancel, { signal: controller.signal });
    el.addEventListener("selectstart", event => event.preventDefault(), capture);
  }

  const capture = { capture: true, signal: binding.signal };
  el.addEventListener("pointerdown", down, capture);
  el.addEventListener("touchmove", event => touchMove?.(event), { ...capture, passive: false });
  return () => {
    binding.abort();
    cancel?.();
  };
}

/** 横拖在目标上设 touchAction: "pan-y"，纵拖设 "pan-x"，保留垂直于拖动方向的原生滚动。 */
export function useDrag(options: DragOptions) {
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const cleanup = useRef<() => void>();
  const { enabled = true, axis } = options;
  return useCallback((el: HTMLElement | null) => {
    cleanup.current?.();
    cleanup.current = el && enabled ? listen(el, () => latest.current) : undefined;
  }, [enabled, axis]);
}
